import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { DIRECTOR_BODY_PROFILES } from "../src/director-resources.js";
import { loadDirectorRig } from "../test-support/director-rig.js";

const sides = ["left", "right"];
const position = (bone) => bone.getWorldPosition(new Vector3());
const peak = (values) => values.indexOf(Math.max(...values));

// Project the actual rigid shells, including the fingers. A gap on any one
// axis proves separation, even when the hand overlaps the hip in a side view.
function shellProbes(mesh, bone) {
  const axes = [
    new Vector3(1, 0, 0),
    new Vector3(0, 1, 0),
    new Vector3(0, 0, 1),
  ];
  for (const normal of axes.slice()) {
    const diagonal = new Vector3(1, 1, 1).sub(normal).normalize();
    for (let i = 0; i < 6; i++)
      axes.push(diagonal.clone().applyAxisAngle(normal, (i * Math.PI) / 6));
  }
  const joints = mesh.geometry.getAttribute("skinIndex");
  const indices = new Map();
  for (let i = 0; i < joints.count; i++) {
    const joint = mesh.skeleton.bones[joints.getX(i)];
    if (!indices.has(joint)) indices.set(joint, []);
    indices.get(joint).push(i);
  }
  const parts = new Map();
  const point = new Vector3();
  return (name) => {
    if (!parts.has(name)) {
      const ids = [];
      const add = (joint) => ids.push(...(indices.get(joint) ?? []));
      if (name.endsWith("Hand")) bone(name).traverse(add);
      else add(bone(name));
      assert.ok(ids.length > 0, name);
      parts.set(name, ids);
    }
    const spans = axes.map(() => [Infinity, -Infinity]);
    for (const i of parts.get(name)) {
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
      for (let j = 0; j < axes.length; j++) {
        const value = point.dot(axes[j]);
        spans[j][0] = Math.min(spans[j][0], value);
        spans[j][1] = Math.max(spans[j][1], value);
      }
    }
    return spans;
  };
}

test("arms follow through, clear the body and respond to pace on the production rig", async () => {
  const { rig, scene, apply } = await loadDirectorRig();
  const bone = (name) => scene.getObjectByName(rig.DIRECTOR_ACTOR_BONES[name]);
  const hull = shellProbes(
    scene.getObjectByProperty("isSkinnedMesh", true),
    bone,
  );
  for (const {
    id: bodyType,
    defaultHeightM: heightM,
  } of DIRECTOR_BODY_PROFILES) {
    for (const [motion, speeds] of [
      ["walk", [0.55, 1.05, 1.6]],
      ["run", [0.8, 1.8, 2.7, 4.2]],
    ]) {
      let previousArc = 0;
      let previousFlexion = 0;
      for (const motionSpeedMps of speeds) {
        const label = `${bodyType} ${motion} ${motionSpeedMps} m/s`;
        const swing = [],
          flexion = [],
          lateral = [];
        for (let i = 0; i < 60; i++) {
          apply({
            bodyType,
            heightM,
            motion,
            motionSpeedMps,
            motionPhase: i / 60,
          });
          const shoulder = position(bone("leftArm"));
          const elbow = position(bone("leftForearm"));
          const wrist = position(bone("leftHand"));
          const upper = elbow.clone().sub(shoulder);
          swing.push(Math.atan2(upper.z, -upper.y));
          flexion.push(upper.angleTo(wrist.clone().sub(elbow)));
          lateral.push(wrist.x - shoulder.x);
          if (i % 3) continue;
          const body = ["pelvis", "torso", "leftThigh", "rightThigh"].map(hull);
          for (const side of sides) {
            for (const part of ["Forearm", "Hand"]) {
              const limb = hull(side + part);
              for (const other of body) {
                const clear = limb.some(
                  ([min, max], j) => min > other[j][1] || max < other[j][0],
                );
                assert.ok(
                  clear,
                  `${label} ${side}${part} clearance at sample ${i}`,
                );
              }
            }
          }
        }
        const front = peak(swing);
        const back = swing.indexOf(Math.min(...swing));
        assert.ok(
          lateral[back] - lateral[front] > 0.02 * heightM,
          label + " inward arc",
        );
        const lag = peak(flexion) - front;
        assert.ok(lag > 0 && lag < 10, label + " elbow follows the upper arm");
        const arc = swing[front] - swing[back];
        assert.ok(arc > previousArc, label + " arm swing increases with speed");
        assert.ok(
          Math.max(...flexion) > previousFlexion,
          label + " elbow flexion increases with speed",
        );
        previousArc = arc;
        previousFlexion = Math.max(...flexion);
      }
    }
  }
});

test("running curls the fingers loosely and blends out a pointing gesture", async () => {
  const { rig, scene, apply } = await loadDirectorRig();
  for (const side of sides) {
    const wrist = scene.getObjectByName(
      rig.DIRECTOR_ACTOR_BONES[side + "Hand"],
    );
    const middle = wrist.children.find((joint) =>
      joint.name.includes("_Finger2_"),
    );
    const tip = middle.children[0].children[0].children[0];
    const reach = () => position(wrist).distanceTo(position(tip));
    const motionPhase = side === "left" ? 0.5 : 0;
    apply({ motion: "walk", motionPhase, motionSpeedMps: 1.05 });
    const relaxed = reach();
    apply({ motion: "run", motionPhase, motionSpeedMps: 2.7 });
    assert.ok(reach() < relaxed * 0.85 && reach() > relaxed * 0.6);
  }
  const run = {
    poseId: "point",
    motion: "run",
    motionPhase: 0,
    motionSpeedMps: 2.7,
  };
  const start = apply({ ...run, motionWeight: 0 }).controls;
  const midway = apply({ ...run, motionWeight: 0.5 }).controls;
  const end = apply({ ...run, motionWeight: 1 }).controls;
  assert.equal(end["rightIndex.curl"], end["rightFingers.curl"]);
  for (const channel of ["rightIndex.curl", "rightFingers.curl"]) {
    assert.equal(midway[channel], (start[channel] + end[channel]) / 2);
  }
});
