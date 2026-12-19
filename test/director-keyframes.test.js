import assert from "node:assert/strict";
import { test } from "node:test";
import { Color, Mesh, PerspectiveCamera, Scene } from "three";
import { serializeDirectorDocument } from "../src/director-scene.js";
import { loadDirectorModules } from "../test-support/director-rig.js";

const [stage, rig, frames] = await loadDirectorModules([
  "/web/director/lib/director-model.ts",
  "/web/director/lib/actor-rig.ts",
  "/web/director/director-frame-output.ts",
]);

function example() {
  const project = stage.createDefaultDirectorProject();
  const actor = stage.createDirectorElement("actor", 0);
  project.elements.push(actor);
  const shot = project.shots[0];
  shot.poseKeys = [
    { elementId: actor.id, frame: 36, poseId: "wave", blendFrames: 8 },
    { elementId: actor.id, frame: 12, poseId: "sit", blendFrames: 0 },
  ];
  return { project, actor, shot };
}

test("pose keys survive save, trim and actor removal without touching other shots", () => {
  const { project, actor, shot } = example();
  project.shots.push(stage.createDirectorShot(1));
  const normalized = stage.normalizeDirectorProject(
    JSON.parse(serializeDirectorDocument(project)),
  );
  assert.deepEqual(normalized.shots[0].poseKeys, shot.poseKeys);
  assert.equal(normalized.shots[1].poseKeys, undefined);
  assert.match(
    stage.directorDurationTrimWarning(shot, 24, 1),
    /1 个动作关键帧/,
  );
  const trimmed = stage.patchDirectorShot(project, shot.id, { durationSec: 1 });
  assert.deepEqual(trimmed.shots[0].poseKeys, [shot.poseKeys[1]]);
  assert.deepEqual(
    stage.removeDirectorElement(project, actor.id).shots[0].poseKeys,
    [],
  );
  assert.equal(shot.poseKeys.length, 2);
});

test("reject duplicate, invalid and out-of-range pose keys", () => {
  for (const patch of [
    {},
    { frame: 120 },
    { frame: -1 },
    { elementId: "unknown" },
    { poseId: "unknown" },
    { blendFrames: 121 },
  ]) {
    const { project, shot } = example();
    shot.poseKeys.push({ ...shot.poseKeys[0], ...patch });
    assert.throws(() => serializeDirectorDocument(project), {
      code: "VALIDATION_ERROR",
    });
  }
});

test("pose changes use absolute time, smooth rotation and a hard cut at zero blend", () => {
  const { actor, shot } = example();
  const sample = (frame) =>
    stage.sampleDirectorActorMotion(shot, actor, frame).rigOptions;
  assert.equal(sample(36).poseId, "wave");
  assert.equal(sample(11.9).poseId, "stand");
  assert.equal(sample(12).poseId, "sit");
  assert.equal(sample(28).transition, undefined);
  const middle = sample(32);
  assert.equal(middle.transition.amount, 0.5);
  const a = rig.describeDirectorActor(middle);
  const b = rig.describeDirectorActor(middle.transition.to);
  const blend = rig.blendDirectorRig(a, b, 0.5);
  for (const bone of blend.boneAdjustments)
    assert.ok(Math.abs(Math.hypot(...bone.quaternion) - 1) < 1e-6);
  assert.deepEqual(sample(32), middle);
  shot.poseKeys[0].blendFrames = 60;
  assert.equal(sample(24).transition.amount, 0.5);
  shot.poseKeys[0].poseId = "walk";
  assert.ok(sample(36).motionPhase > 0);
});

test("five camera curves sample the outgoing segment and land on the next key", () => {
  const { shot } = example();
  const first = shot.cameraKeyframes[0];
  shot.cameraKeyframes.push({ ...first, frame: 20, fov: 85 });
  for (const [curve, fov] of Object.entries({
    hold: 45,
    linear: 55,
    smooth: 51.25,
    "ease-in": 47.5,
    "ease-out": 62.5,
  })) {
    first.interpolation = curve;
    assert.equal(stage.sampleDirectorCamera(shot, 5).fov, fov);
    assert.equal(stage.sampleDirectorCamera(shot, 20).fov, 85);
  }
});

test("failed control passes restore original materials and background", () => {
  const scene = new Scene();
  const background = (scene.background = new Color(0x112233));
  const actor = new Mesh(),
    prop = new Mesh();
  actor.userData.directorActor = true;
  scene.add(actor, prop);
  const originals = [actor.material, prop.material];
  for (const pass of ["depth", "mask"]) {
    const gl = {
      render() {
        assert.equal(scene.background.getHex(), 0);
        assert.equal(actor.material === prop.material, pass === "depth");
        throw new Error("render failed");
      },
    };
    assert.throws(
      () =>
        frames.renderDirectorFrame(gl, scene, new PerspectiveCamera(), {
          pass,
          portraitZoom: null,
        }),
      /render failed/,
    );
    assert.equal(scene.background, background);
    assert.equal(actor.material, originals[0]);
    assert.equal(prop.material, originals[1]);
  }
});

test("unrecognized scene documents never become empty auto-save candidates", () => {
  const { project, shot } = example();
  shot.futureMotion = {};
  assert.throws(() => stage.normalizeDirectorProject(project), {
    code: "UNSUPPORTED_DIRECTOR_SCENE",
  });
});
