import assert from "node:assert/strict";
import test from "node:test";
import { Group, MathUtils, Vector3 } from "three";
import {
  loadDirectorModules,
  loadDirectorRig,
} from "../test-support/director-rig.js";
import {
  createDirectorElement,
  createDirectorShot,
  vec3,
} from "../src/director-default.js";
import { DIRECTOR_BODY_PROFILES } from "../src/director-resources.js";

const [stage] = await loadDirectorModules([
  "/web/director/lib/director-model.ts",
]);
const fps = 24;
const endFrames = { walk: 96, run: 42 };

function pathFixture(motion, path = "straight") {
  const actor = createDirectorElement("actor", 0);
  const shot = createDirectorShot(0);
  shot.actorTracks = [
    {
      elementId: actor.id,
      motion,
      startFrame: 0,
      endFrame: endFrames[motion],
      orientToPath: true,
      interpolation: path === "smooth" ? "smooth" : "linear",
      points:
        path === "straight"
          ? [vec3(), vec3(0, 0, 4)]
          : [vec3(), vec3(0, 0, 2), vec3(2, 0, 2)],
    },
  ];
  return { actor, shot };
}

// Measure the skinned shoe in the scene, including the path's translation and
// rotation. Ankle positions alone move during a legitimate heel-to-toe roll.
function shoeProbes(scene, foot) {
  const bones = new Set(),
    probes = [];
  foot.traverse((bone) => bones.add(bone));
  scene.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      let influence = 0;
      for (let j = 0; j < 4; j++)
        if (bones.has(mesh.skeleton.bones[skinIndex.getComponent(i, j)]))
          influence += skinWeight.getComponent(i, j);
      if (influence >= 0.9)
        probes.push((point) =>
          mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld),
        );
    }
  });
  assert.ok(probes.length > 3);
  return probes;
}

function measure({ rig, scene, placementGroup, apply }, motion, path) {
  const { actor, shot } = pathFixture(motion, path);
  Object.assign(actor, { bodyType: "standard", heightM: 1.72 });
  const [track] = shot.actorTracks;
  const { endFrame } = track;
  const root = new Group();
  root.add(placementGroup);
  const shoes = ["left", "right"].map((side) => ({
    side,
    probes: shoeProbes(
      scene,
      scene.getObjectByName(rig.DIRECTOR_ACTOR_BONES[side + "Foot"]),
    ),
  }));
  const peaks = {},
    point = new Vector3();
  const midpoint = stage.directorActorPathLength(track) / 2;
  for (let frame = 0; frame <= endFrame; frame++) {
    const sample = stage.sampleDirectorActorMotion(shot, actor, frame, fps);
    const { position, rotation, scale } = sample.transform;
    root.position.copy(position);
    root.scale.copy(scale);
    root.rotation.set(
      ...[rotation.x, rotation.y, rotation.z].map(MathUtils.degToRad),
    );
    const { locomotion } = apply(sample.rigOptions);
    if (path !== "straight" && Math.abs(sample.distanceM - midpoint) > 0.7)
      continue;
    for (const shoe of shoes) {
      const previous = shoe.contact;
      shoe.contact = null;
      if (!locomotion?.feet[shoe.side].contact) continue;
      const lowest = new Vector3(0, Infinity, 0);
      let probe;
      for (const read of shoe.probes) {
        if (read(point).y < lowest.y) {
          lowest.copy(point);
          probe = read;
        }
      }
      shoe.contact = { read: probe, lowest, weight: sample.weight };
      // Follow the same vertex while it stays within 2 mm of the ground.
      if (
        !previous ||
        Math.abs(previous.lowest.y) > 0.002 ||
        Math.abs(previous.read(point).y) > 0.002
      )
        continue;
      const mm =
        1000 *
        Math.hypot(point.x - previous.lowest.x, point.z - previous.lowest.z);
      const region =
        previous.weight < 1 || sample.weight < 1
          ? frame < endFrame / 2
            ? "start"
            : "stop"
          : "cruise";
      if (!peaks[region] || mm > peaks[region].mm)
        peaks[region] = { mm, frame, side: shoe.side };
    }
  }
  return peaks;
}

for (const motion of Object.keys(endFrames)) {
  test(
    motion + " support-foot drift through starts, stops and 90-degree turns",
    async (t) => {
      const rig = await loadDirectorRig(),
        failures = [];
      for (const path of ["straight", "linear", "smooth"]) {
        const peaks = measure(rig, motion, path);
        for (const key of path === "straight"
          ? ["start", "cruise", "stop"]
          : ["cruise"]) {
          const label = key === "cruise" ? path : key;
          if (!peaks[key]) {
            failures.push(label + ": no grounded support samples");
            continue;
          }
          const { mm, frame, side } = peaks[key];
          const detail = `${label}: ${mm.toFixed(2)} mm at frame ${frame} (${side})`;
          t.diagnostic(detail);
          if (!(mm < 2)) failures.push(detail + " must stay below 2 mm");
        }
      }
      assert.equal(failures.length, 0, failures.join("\n"));
    },
  );
}

test("all body profiles return to their standing pose at both ends of each path", async () => {
  const { apply, rest } = await loadDirectorRig();
  // Compare the complete posed skeleton in actor space, including the feet,
  // fingertips and root offset, after visiting a moving frame.
  const matrices = () =>
    Array.from(
      rest.values(),
      ({ object }) => object.matrixWorld.elements,
    ).flat();
  for (const [motion, end] of Object.entries(endFrames)) {
    const { actor, shot } = pathFixture(motion);
    for (const {
      id: bodyType,
      defaultHeightM: heightM,
    } of DIRECTOR_BODY_PROFILES) {
      Object.assign(actor, { bodyType, heightM });
      apply(actor);
      const standing = matrices();
      const seek = (frame) =>
        apply(
          stage.sampleDirectorActorMotion(shot, actor, frame, fps).rigOptions,
        );
      for (const frame of [end, 0]) {
        seek(end / 2);
        assert.ok(matrices().some((v, i) => Math.abs(v - standing[i]) > 0.001));
        seek(frame);
        assert.ok(
          matrices().every((v, i) => Math.abs(v - standing[i]) < 1e-7),
          `${bodyType}/${motion}/frame ${frame}: residual motion after seeking`,
        );
      }
    }
  }
});

test("running pelvis rises above the toe-off to landing chord on both flight arcs", async () => {
  const { rig, scene, apply } = await loadDirectorRig();
  const pelvis = scene.getObjectByName(rig.DIRECTOR_ACTOR_BONES.pelvis);
  for (const {
    id: bodyType,
    defaultHeightM: heightM,
  } of DIRECTOR_BODY_PROFILES) {
    for (const motionSpeedMps of [1.8, 2.7, 4.2]) {
      const run = (motionPhase) =>
        apply({
          bodyType,
          heightM,
          motion: "run",
          motionSpeedMps,
          motionPhase,
        });
      const { stanceFraction, strideM } = run(0).locomotion;
      const seconds = ((0.5 - stanceFraction) * strideM) / motionSpeedMps;
      const expected = (9.81 * seconds ** 2) / 8;
      for (const phase of [0, 0.5]) {
        const height = (offset) => {
          run(phase + offset);
          return pelvis.getWorldPosition(new Vector3()).y;
        };
        const rise =
          height((stanceFraction + 0.5) / 2) -
          (height(stanceFraction) + height(0.5)) / 2;
        assert.ok(
          rise > 0 && Math.abs(rise - expected) < 0.002,
          `${bodyType}/${motionSpeedMps} m/s/phase ${phase}: flight rise ${(rise * 1000).toFixed(2)} mm`,
        );
      }
    }
  }
});
