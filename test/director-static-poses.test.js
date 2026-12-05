import assert from "node:assert/strict";
import test from "node:test";
import { Ray, Vector3 } from "three";
import { DIRECTOR_ACTOR_POSES, DIRECTOR_BODY_PROFILES } from "../src/director-resources.js";
import { loadDirectorRig } from "../test-support/director-rig.js";

const sides = ["left", "right"];
const down = new Vector3(0, -1, 0);
const position = (object) => object.getWorldPosition(new Vector3());

// Probe the actual skinned vertices. Joint pivots alone cannot tell whether
// a finger is inside a thigh or the top of the trailing foot touches the floor.
function skinProbes(mesh, bone) {
  const weights = mesh.geometry.getAttribute("skinWeight");
  const joints = mesh.geometry.getAttribute("skinIndex");
  const groups = {};
  for (const side of sides) {
    for (const part of ["Thigh", "Calf", "Foot", "Hand"]) {
      const key = side + part;
      const bones = new Set([bone(key)]);
      if (part === "Foot" || part === "Hand") bone(key).traverse((child) => bones.add(child));
      groups[key] = new Set();
      for (let i = 0; i < weights.count; i++) {
        let influence = 0;
        for (let j = 0; j < 4; j++) {
          if (bones.has(mesh.skeleton.bones[joints.getComponent(i, j)]))
            influence += weights.getComponent(i, j);
        }
        if (influence > 0.55) groups[key].add(i);
      }
      assert.ok(groups[key].size > 10, key);
    }
  }
  const vertex = (i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
  const points = (group) => Array.from(groups[group], vertex);
  function lapGap(side) {
    const leg = new Map([...groups[side + "Thigh"], ...groups[side + "Calf"]].map((i) => [i, vertex(i)]));
    const indices = mesh.geometry.index;
    const triangles = [];
    for (let i = 0; i < indices.count; i += 3) {
      const triangle = [0, 1, 2].map((j) => leg.get(indices.getX(i + j)));
      if (triangle.every(Boolean)) triangles.push(triangle);
    }
    const ray = new Ray(new Vector3(), down), hit = new Vector3();
    let clearance = Infinity;
    for (const hand of points(side + "Hand")) {
      ray.origin.set(hand.x, 3, hand.z);
      for (const [a, b, c] of triangles) {
        if (ray.intersectTriangle(a, b, c, false, hit))
          clearance = Math.min(clearance, hand.y - hit.y);
      }
    }
    return clearance;
  }
  return { points, lapGap };
}

function observeHand(bone, side) {
  const hand = bone(side + "Hand");
  const finger = (number) => hand.children.find((child) => child.name.includes("_Finger" + number + "_"));
  const tip = (number) => position(finger(number).children[0].children[0].children[0]);
  const wrist = position(hand), middle = position(finger(2));
  const digits = middle.clone().sub(wrist).normalize();
  const palm = digits.clone().cross(position(finger(1)).sub(position(finger(4)))).normalize();
  if (side === "right") palm.negate();
  return { wrist, middle, tip, finger, digits, palm, elbow: position(bone(side + "Forearm")) };
}

test("all catalogued static poses on the production skeleton in five body profiles", async (t) => {
  const { rig, runtime, scene, rest, placementGroup, apply } = await loadDirectorRig();
  const bone = (name) => rest.get(rig.DIRECTOR_ACTOR_BONES[name]).object;
  const skin = skinProbes(scene.getObjectByProperty("isSkinnedMesh", true), bone);
  for (const { id: poseId, label } of DIRECTOR_ACTOR_POSES) {
    await t.test(label, () => {
      for (const { id: bodyType } of DIRECTOR_BODY_PROFILES) {
        const check = (ok, msg) => assert.ok(ok, bodyType + "/" + poseId + ": " + msg);
        apply({ poseId: "stand", bodyType });
        const localGaze = new Vector3(0, 0, 1).transformDirection(bone("head").matrixWorld.clone().invert());
        const description = apply({ poseId, bodyType });
        const bounds = runtime.directorActorLocalBounds(scene);
        const bottom = (scene.position.y + bounds.min.y) * placementGroup.scale.y;
        check(Math.abs(bottom) < 0.003, "skinned support height " + bottom);
        const hip = position(bone("pelvis")), head = position(bone("head"));
        const gaze = localGaze.transformDirection(bone("head").matrixWorld);
        const left = observeHand(bone, "left"), right = observeHand(bone, "right");
        const hands = [left, right];
        if (poseId === "stand" || poseId === "stand-talk" || poseId === "point" || poseId === "wave" || poseId === "kneel") {
          const relaxed = poseId === "stand" ? hands : [poseId === "wave" || poseId === "point" ? left : right];
          for (const hand of relaxed) {
            check(hand.palm.x * -Math.sign(hand.wrist.x) > .75, "relaxed palm faces thigh");
            check(hand.digits.y < -.70, "relaxed fingers point down");
          }
        }
        if (poseId === "stand-talk" || poseId === "sit-talk") {
          check(left.wrist.y > hip.y + .18 && left.wrist.z > hip.z + .12, "raised conversational hand");
          check(left.wrist.y > right.wrist.y + .1, "gesture distinct from resting hand");
        }
        if (["sit", "sit-talk", "sit-read"].includes(poseId)) {
          const knee = position(bone("leftCalf")), ankle = position(bone("leftFoot"));
          check(knee.z > hip.z + .23 && knee.y > ankle.y + .24, "seated thigh and shin");
          for (const side of poseId === "sit" ? sides : poseId === "sit-talk" ? ["right"] : []) {
            const gap = skin.lapGap(side);
            check(gap >= -.003 && gap <= .012, side + " hand-to-thigh skin gap " + gap);
            check((side === "left" ? left : right).palm.y < -.8, "palm rests down");
          }
        }
        if (poseId === "read" || poseId === "sit-read") {
          check(gaze.y < -.23 && hands.every((hand) => hand.middle.z > hip.z + .13 && hand.palm.y > .5), "look down at both upturned palms");
          check(left.tip(2).x - right.tip(2).x > .06, "reading hands remain separated");
        }
        if (poseId === "walk") {
          const first = rig.describeDirectorActor({ poseId, bodyType, motionPhase: 0, motion: "walk" });
          assert.deepEqual(description.boneAdjustments, first.boneAdjustments);
          assert.deepEqual(description.root.motionOffsetM, first.root.motionOffsetM);
          check(Math.abs(position(bone("leftFoot")).z - position(bone("rightFoot")).z) > .18, "stride separation");
        }
        if (poseId === "arms-crossed") {
          check(left.middle.x < -.005 && right.middle.x > .005, "both arms cross midline");
          const midline = ({ elbow, middle }) => elbow.clone().lerp(middle, -elbow.x / (middle.x - elbow.x));
          check(midline(right).y - midline(left).y > .045, "forearms layer at the crossing");
        }
        if (poseId === "point") {
          const index = right.tip(1).sub(position(right.finger(1))).normalize();
          const folded = right.tip(2).sub(position(right.finger(2))).normalize();
          check(index.z > .76 && folded.z < .12 && right.wrist.z > hip.z + .28, "forward index, folded other fingers");
        }
        if (poseId === "kneel") {
          const knee = position(bone("rightCalf"));
          const kneeSkin = [...skin.points("rightThigh"), ...skin.points("rightCalf")].filter((point) => point.distanceTo(knee) < .11);
          for (const region of [kneeSkin, skin.points("leftFoot"), skin.points("rightFoot")]) {
            check(Math.abs(Math.min(...region.map((point) => point.y))) < .003, "front sole, rear knee and rear foot contact");
          }
        }
        if (poseId === "hands-on-hips") {
          for (const hand of hands) {
            check(hand.palm.x * -Math.sign(hand.middle.x) > .7, "palm points inward");
            check(Math.abs(hand.elbow.x) > Math.abs(hand.middle.x) + .05, "elbow outside waist");
            check(hand.middle.y > hip.y && hand.middle.y < hip.y + .25, "hand at waist height");
          }
        }
        if (poseId === "wave") check(Math.abs(right.middle.y - head.y) < .23 && right.palm.z > .64, "open palm by head");
        if (poseId === "hands-up") check(hands.every((hand) => hand.wrist.y > head.y + .18 && hand.palm.z > .65), "both palms overhead and forward");
        if (poseId === "crouch") {
          check(hip.y < .62 && left.middle.z > position(bone("leftCalf")).z + .025 && gaze.y > -.4, "lowered hips, hands counterbalance, gaze ahead");
        }
        if (poseId === "lean") {
          check(head.z > hip.z + .10 && gaze.z > .92 && gaze.y > -.09, "upper body leans, eyes ahead");
          check(Math.abs(position(bone("leftFoot")).z - hip.z) < .10, "feet support upper body");
        }
        if (poseId === "look-back") check(gaze.z < -.025 && Math.abs(gaze.x) > .9, "face turns beyond shoulder");
      }
    });
  }
});
