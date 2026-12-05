import test from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { DIRECTOR_BODY_PROFILES } from "../src/director-resources.js";
import { loadDirectorRig } from "../test-support/director-rig.js";

test("gait calibration was measured from the packaged Drama mannequin", async () => {
  const [calibration, asset] = await Promise.all([
    readFile(
      new URL(
        "../web/director/lib/actor-gait-calibration.json",
        import.meta.url,
      ),
      "utf8",
    ).then(JSON.parse),
    readFile(
      new URL("../public/models/director/drama-mannequin.glb", import.meta.url),
    ),
  ]);
  assert.equal(
    calibration.assetSha256,
    createHash("sha256").update(asset).digest("hex"),
  );
  for (const { id } of DIRECTOR_BODY_PROFILES) {
    for (const side of ["left", "right"]) {
      const chain = calibration.profiles[id].chains[side + "Leg"];
      assert.ok(
        chain.solePoints.length >= 4,
        id + "/" + side + ": measured shoe envelope",
      );
    }
  }
});

test("all static pose support offsets stay in sync with the fitted mesh", async () => {
  const { scene, runtime, apply, placementGroup } = await loadDirectorRig();
  const data = JSON.parse(await readFile(new URL("../web/director/lib/actor-gait-calibration.json", import.meta.url), "utf8"));
  for (const [bodyType, profile] of Object.entries(data.profiles)) {
    for (const [poseId, measured] of Object.entries(profile.poseGroundOffsetsM)) {
      // The walk preset is the first moving frame; start/stop uses the stand
      // pose for its reference, just like the runtime's grounding contract.
      const reference = poseId === "walk" ? "stand" : poseId;
      apply({ bodyType, poseId: reference, heightM: data.referenceHeightM });
      const actual = -runtime.directorActorLocalBounds(scene).min.y * placementGroup.scale.y;
      assert.ok(Math.abs(actual - measured) < 0.0001, bodyType + "/" + poseId + ": rebuild the motion calibration after fitting a static pose");
    }
  }
});

const world = (object) => object.getWorldPosition(new Vector3());
const degrees = (rad) => (rad * 180) / Math.PI;
const sides = ["left", "right"];
const sampleCount = 50;

function footVertices(scene, foot) {
  const bones = new Set();
  foot.traverse((bone) => bones.add(bone));
  const probes = [];
  scene.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const ids = mesh.geometry.getAttribute("skinIndex");
    const weights = mesh.geometry.getAttribute("skinWeight");
    for (let i = 0; i < ids.count; i++) {
      let influence = 0;
      for (let j = 0; j < 4; j++)
        if (bones.has(mesh.skeleton.bones[ids.getComponent(i, j)]))
          influence += weights.getComponent(i, j);
      if (influence >= 0.9)
        probes.push(() =>
          mesh
            .getVertexPosition(i, new Vector3())
            .applyMatrix4(mesh.matrixWorld),
        );
    }
  });
  assert.ok(probes.length > 3, "The rig must have measurable skinned shoes");
  return () => probes.map((read) => read());
}

// Find the heel and forefoot on each actual body profile in its standing pose.
function soleMarkers(points) {
  const floor = Math.min(...points.map((p) => p.y));
  const bottom = points
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.y < floor + 0.022);
  const minZ = Math.min(...bottom.map(({ p }) => p.z)),
    maxZ = Math.max(...bottom.map(({ p }) => p.z));
  const reach = (maxZ - minZ) * 0.2;
  const lowest = (items) => items.reduce((a, b) => (a.p.y < b.p.y ? a : b)).i;
  return {
    heel: lowest(bottom.filter(({ p }) => p.z < minZ + reach)),
    toe: lowest(bottom.filter(({ p }) => p.z > maxZ - reach)),
  };
}

function correlation(pairs) {
  const mean = (axis) =>
    pairs.reduce((sum, p) => sum + p[axis], 0) / pairs.length;
  const x = mean(0),
    y = mean(1);
  let xy = 0,
    xx = 0,
    yy = 0;
  for (const [a, b] of pairs) {
    xy += (a - x) * (b - y);
    xx += (a - x) ** 2;
    yy += (b - y) ** 2;
  }
  return xy / Math.sqrt(xx * yy);
}

test("walk and run lean toward +Z with a steady forward gaze on every body profile", async () => {
  const { rig, scene, apply } = await loadDirectorRig();
  const bone = (name) => scene.getObjectByName(rig.DIRECTOR_ACTOR_BONES[name]);
  const pelvis = bone("pelvis");
  const shoulders = [bone("leftArm"), bone("rightArm")];
  const head = bone("head");

  for (const { id: bodyType, defaultHeightM: heightM } of DIRECTOR_BODY_PROFILES) {
    const actor = { bodyType, heightM, poseId: "stand" };
    apply(actor);
    // The GLB has no eye tracking. Express the neutral actor's forward axis in
    // the local frame of its head bone so we can measure where the face points.
    const faceForward = new Vector3(0, 0, 1).transformDirection(head.matrixWorld.clone().invert());
    let previousMean = -Infinity;
    let normalWalkMean;
    for (const [motion, speeds] of [
      ["walk", [0.55, 1.05, 1.6]],
      ["run", [1.8, 2.7, 4.2]],
    ]) {
      const [lower, upper] = motion === "walk" ? [0, 12] : [5, 25];
      for (const motionSpeedMps of speeds) {
        let pitchSum = 0;
        for (let i = 0; i < sampleCount; i++) {
          const motionPhase = i / sampleCount;
          apply({ ...actor, motion, motionSpeedMps, motionPhase });
          const trunk = world(shoulders[0]).lerp(world(shoulders[1]), 0.5).sub(world(pelvis));
          const pitch = degrees(Math.atan2(trunk.z, trunk.y));
          const gaze = faceForward.clone().transformDirection(head.matrixWorld);
          const gazePitch = degrees(Math.atan2(gaze.y, Math.hypot(gaze.x, gaze.z)));
          const sample = `${bodyType}/${motion}/${motionSpeedMps} m/s/phase ${motionPhase}`;
          assert.ok(pitch > lower && pitch < upper, `${sample}: trunk pitch ${pitch.toFixed(2)}°`);
          assert.ok(gaze.z > 0.96 && Math.abs(gazePitch) < 8, `${sample}: gaze pitch ${gazePitch.toFixed(2)}°, forward ${gaze.z.toFixed(3)}`);
          pitchSum += pitch;
        }
        const meanPitch = pitchSum / sampleCount;
        assert.ok(meanPitch > previousMean,
          `${bodyType}/${motion}/${motionSpeedMps} m/s: faster gait should lean further forward`);
        previousMean = meanPitch;
        if (motionSpeedMps === 1.05) normalWalkMean = meanPitch;
        if (motionSpeedMps === 2.7)
          assert.ok(meanPitch > normalWalkMean + 3,
            `${bodyType}: typical run ${meanPitch.toFixed(2)}°, walk ${normalWalkMean.toFixed(2)}°`);
      }
    }
  }
});

test("kneel and lean blend through both ends of walk and run without sinking or cancelling flight", async () => {
  const { runtime, scene, apply, placementGroup } = await loadDirectorRig();
  for (const {
    id: bodyType,
    defaultHeightM: heightM,
  } of DIRECTOR_BODY_PROFILES) {
    for (const poseId of ["kneel", "lean"])
      for (const motion of ["walk", "run"]) {
        for (const motionPhase of [0.1, 0.43])
          for (const motionWeight of [0.01, 0.5, 0.99]) {
            const description = apply({
              bodyType,
              heightM,
              poseId,
              motion,
              motionPhase,
              motionWeight,
            });
            const floor =
              (runtime.directorActorLocalBounds(scene).min.y +
                scene.position.y) *
              placementGroup.scale.y;
            const feet = description.locomotion.feet;
            const expected =
              motionWeight *
              Math.min(feet.left.soleHeightM, feet.right.soleHeightM);
            assert.ok(
              Math.abs(floor - expected) < 0.002,
              `${bodyType}/${poseId}/${motion}/${motionWeight}: floor ${floor}, expected ${expected}`,
            );
          }
      }
  }
});

test("actual GLB shoes roll and stay planted, with forward knees, opposite arm swing and run flight", async () => {
  const { rig, scene, apply } = await loadDirectorRig();
  const limbs = sides.map((side) => {
    const joint = (key) =>
      scene.getObjectByName(rig.DIRECTOR_ACTOR_BONES[side + key]);
    return {
      side,
      hip: joint("Thigh"),
      knee: joint("Calf"),
      ankle: joint("Foot"),
      shoulder: joint("Arm"),
      wrist: joint("Hand"),
      readSole: footVertices(scene, joint("Foot")),
    };
  });
  for (const {
    id: bodyType,
    defaultHeightM: heightM,
  } of DIRECTOR_BODY_PROFILES) {
    apply({ bodyType, heightM, poseId: "stand" });
    const markers = limbs.map((limb) => soleMarkers(limb.readSole()));
    for (const [motion, speeds] of [
      ["walk", [0.55, 1.05, 1.6]],
      ["run", [1.8, 2.7, 4.2]],
    ]) {
      for (const speed of speeds) {
        const label = bodyType + "/" + motion + "/" + speed;
        const settings = {
          bodyType,
          heightM,
          poseId: "stand",
          motion,
          motionSpeedMps: speed,
        };
        const last = [],
          pitches = [[], []],
          flexions = [[], []],
          swing = [[], []];
        let flight = 0;
        for (let i = 0; i < sampleCount; i++) {
          const phase = i / sampleCount;
          const { locomotion } = apply({ ...settings, motionPhase: phase });
          const pathZ = phase * locomotion.strideM;
          const floor = [];
          for (const [index, limb] of limbs.entries()) {
            const contact = locomotion.feet[limb.side].contact;
            const points = limb.readSole();
            const lowest = points.reduce(
              (lo, p, k) => (p.y < points[lo].y ? k : lo),
              0,
            );
            floor.push(points[lowest].y);
            assert.ok(
              Math.abs(
                points[lowest].y - locomotion.feet[limb.side].soleHeightM,
              ) < 0.002,
              label + ": sole height",
            );
            if (contact && last[index]?.contact) {
              // Follow the vertex that was touching the ground in the previous
              // sample, not the ankle, which must move as the heel peels up.
              const p = points[last[index].lowest];
              assert.ok(
                Math.hypot(p.x - last[index].x, p.z + pathZ - last[index].z) <
                  heightM * 0.004,
                label + ": sliding support surface",
              );
            }
            last[index] = {
              contact,
              lowest,
              x: points[lowest].x,
              z: points[lowest].z + pathZ,
            };
            const sole = points[markers[index].toe]
              .clone()
              .sub(points[markers[index].heel]);
            const pitch = degrees(Math.atan2(sole.y, sole.z));
            pitches[index].push(pitch);
            const footPhase = (phase + index * 0.5) % 1;
            if (footPhase < 0.001)
              assert.ok(pitch > 5, label + ": heel lands before toes");
            if (contact && footPhase > locomotion.stanceFraction * 0.92)
              assert.ok(pitch < -15, label + ": heel rises during push-off");
            const hip = world(limb.hip),
              knee = world(limb.knee),
              ankle = world(limb.ankle);
            const upper = knee.clone().sub(hip),
              lower = ankle.clone().sub(knee);
            flexions[index].push(degrees(upper.angleTo(lower)));
            const axis = ankle.clone().sub(hip).normalize();
            const kneePole = upper
              .clone()
              .addScaledVector(axis, -upper.dot(axis))
              .normalize();
            assert.ok(kneePole.z > 0.5, label + ": knee bends forward");
            swing[index].push([
              world(limb.wrist).z - world(limb.shoulder).z,
              ankle.z - hip.z,
            ]);
          }
          flight = Math.max(flight, Math.min(...floor));
        }
        for (const index of [0, 1]) {
          assert.ok(
            Math.max(...pitches[index]) > 5 &&
              Math.min(...pitches[index]) < -20,
            label + ": heel strike and toe-off",
          );
          assert.ok(
            Math.max(...flexions[index]) - Math.min(...flexions[index]) > 20,
            label + ": loaded and swinging knee",
          );
          assert.ok(
            correlation(swing[index]) < -0.65,
            label + ": contralateral arm swing",
          );
        }
        if (motion === "walk")
          assert.ok(flight < 0.002, label + ": continuous support");
        else assert.ok(flight > heightM * 0.005, label + ": airborne interval");
        const first = apply({ ...settings, motionPhase: 0 });
        assert.deepEqual(
          apply({ ...settings, motionPhase: 1 }).boneAdjustments,
          first.boneAdjustments,
          label + ": repeatable cycle",
        );
        if (speed === 2.7) {
          const stepsPerMinute = (120 * speed) / first.locomotion.strideM;
          assert.ok(
            stepsPerMinute > 140 && stepsPerMinute < 235,
            label + ": running cadence",
          );
        }
      }
    }
  }
});
