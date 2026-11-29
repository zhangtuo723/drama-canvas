import assert from "node:assert/strict";
import { test } from "node:test";
import { Euler, Vector3 } from "three";
import { loadDirectorModules } from "../test-support/director-rig.js";
import {
  createDirectorElement,
  createDirectorShot,
} from "../src/director-default.js";

const [stage] = await loadDirectorModules([
  "/web/director/lib/director-model.ts",
]);

test("path-facing actors keep their physical forward direction and follow camera through a mirrored turn", () => {
  const actor = createDirectorElement("actor", 0);
  const shot = createDirectorShot(0);
  const track = {
    elementId: actor.id, startFrame: 0, endFrame: 96, motion: "walk",
    orientToPath: true, interpolation: "linear",
    points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 2 }, { x: 2, y: 0, z: 2 }],
  };
  shot.actorTracks = [track];
  shot.cameraConstraint = {
    ...shot.cameraConstraint, mode: "follow", targetElementId: actor.id,
    followOffset: { x: 1.2, y: 1.8, z: -4 },
  };
  const forward = ({ rotation, scale }) =>
    new Vector3(0, 0, scale.z).applyEuler(new Euler(
      rotation.x * Math.PI / 180, rotation.y * Math.PI / 180, rotation.z * Math.PI / 180,
    )).normalize();
  for (const interpolation of ["linear", "smooth"]) {
    track.interpolation = interpolation;
    for (const frame of [0, 24, 47, 49, 72, 96]) {
      const original = stage.sampleDirectorActorMotion(shot, actor, frame);
      const camera = stage.sampleDirectorConstrainedCamera(shot, [actor], frame);
      const facing = forward(original.transform);
      const side = new Vector3(facing.z, 0, -facing.x);
      const delta = new Vector3().subVectors(camera.position, original.transform.position);
      assert.ok(Math.abs(delta.dot(facing) + 4) < 1e-9);
      assert.ok(Math.abs(delta.dot(side) - 1.2) < 1e-9);
      for (const sign of [{ x: -1, z: 1 }, { x: 1, z: -1 }, { x: -1, z: -1 }]) {
        const mirrored = structuredClone(actor);
        mirrored.transform.scale.x *= sign.x;
        mirrored.transform.scale.z *= sign.z;
        const sampled = stage.sampleDirectorActorMotion(shot, mirrored, frame);
        assert.ok(forward(original.transform).distanceTo(forward(sampled.transform)) < 1e-9);
        assert.deepEqual(sampled.transform.position, original.transform.position);
        assert.equal(sampled.phase, original.phase);
        assert.deepEqual(stage.sampleDirectorConstrainedCamera(shot, [mirrored], frame), camera);
      }
    }
  }
});

test("depth mirrors retain the authored rotation when the track supplies no heading", () => {
  const actor = createDirectorElement("actor", 0);
  actor.transform.scale.z = -1.25;
  actor.transform.rotation = { x: -7, y: 52, z: 12 };
  const shot = createDirectorShot(0);
  const origin = { x: 0, y: 0, z: 0 };
  const track = {
    elementId: actor.id, startFrame: 0, endFrame: 48, motion: "walk",
    orientToPath: false, interpolation: "linear", points: [origin, { x: 2, y: 0, z: 0 }],
  };
  for (const tracks of [
    [], [track], [{ ...track, orientToPath: true, points: [origin] }],
    [{ ...track, orientToPath: true, points: [origin, { x: 0, y: 2, z: 0 }] }],
  ]) {
    shot.actorTracks = tracks;
    const sampled = stage.sampleDirectorActorTransform(shot, actor, 24);
    assert.deepEqual(sampled.rotation, actor.transform.rotation);
    assert.deepEqual(sampled.scale, actor.transform.scale);
  }
});

test("walking in place is driven by the frame and keeps the actor or crowd at its mark", () => {
  const shot = createDirectorShot(0);
  for (const kind of ["actor", "crowd"]) {
    const actor = createDirectorElement(kind, 0);
    const sample = (frame) =>
      stage.sampleDirectorActorMotion(shot, actor, frame);
    assert.equal(sample(12).rigOptions.motionPhase, undefined);
    actor.poseId = "walk";
    const initial = sample(0);
    const later = sample(12);
    assert.equal(initial.rigOptions.motionPhase, 0);
    assert.ok(later.rigOptions.motionPhase > 0);
    assert.deepEqual(sample(0), initial);
    assert.deepEqual(later.transform, actor.transform);
    assert.equal(later.distanceM, 0);
    assert.equal(later.hasTrack, false);
  }
});

test("actor path, stride phase and tracking camera agree through starts, stops and backwards seeks", () => {
  const actor = createDirectorElement("actor", 0);
  const shot = createDirectorShot(0);
  const track = {
    elementId: actor.id,
    startFrame: 8,
    endFrame: 80,
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 4 },
    ],
    interpolation: "linear",
    orientToPath: true,
    motion: "walk",
  };
  shot.actorTracks = [track];
  shot.cameraConstraint = {
    ...shot.cameraConstraint,
    mode: "look-at",
    targetElementId: actor.id,
  };
  const sample = (frame) => stage.sampleDirectorActorMotion(shot, actor, frame);
  for (const duration of [72, 5, 1]) {
    track.endFrame = track.startFrame + duration;
    const { startFrame, endFrame } = track;
    const middle = sample(startFrame + duration / 2);
    for (const frame of [startFrame - 1, startFrame, endFrame, endFrame + 1]) {
      assert.equal(sample(frame).speedMps, 0);
      assert.equal(sample(frame).rigOptions.motionWeight, 0);
      assert.equal(sample(frame).distanceM, frame <= startFrame ? 0 : 4);
    }
    assert.ok(middle.speedMps > 0);
    for (let i = 1; i < 20; i++) {
      const frame = startFrame + (duration * i) / 20;
      const pose = sample(frame);
      const velocity =
        ((sample(frame + 0.0001).distanceM - sample(frame - 0.0001).distanceM) *
          24) /
        0.0002;
      assert.ok(Math.abs(velocity - pose.speedMps) < 0.0001);
      assert.ok(
        Math.abs(pose.phase * pose.strideM - pose.transform.position.z) < 1e-9,
      );
      const camera = stage.sampleDirectorConstrainedCamera(
        shot,
        [actor],
        frame,
      );
      assert.equal(
        camera.target.z,
        pose.transform.position.z + shot.cameraConstraint.targetOffset.z,
      );
    }
    assert.deepEqual(sample(startFrame + duration / 2), middle);
  }
  track.points = [track.points[0], track.points[0]];
  assert.equal(sample(8.5).speedMps, 0);
  assert.equal(sample(8.5).rigOptions.motionPhase, undefined);
});
