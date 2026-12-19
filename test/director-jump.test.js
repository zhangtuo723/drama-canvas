import assert from "node:assert/strict";
import { test } from "node:test";
import { Euler, Quaternion } from "three";
import { serializeDirectorDocument } from "../src/director-scene.js";
import {
  loadDirectorModules,
  loadDirectorRig,
} from "../test-support/director-rig.js";

const [stage, rig] = await loadDirectorModules([
  "/web/director/lib/director-model.ts",
  "/web/director/lib/actor-rig.ts",
]);

function example() {
  const project = stage.createDefaultDirectorProject();
  const actor = stage.createDirectorElement("actor", 0);
  const shot = project.shots[0];
  const track = {
    id: "jump",
    elementId: actor.id,
    motion: "jump",
    orientToPath: true,
    interpolation: "linear",
    startFrame: 24,
    endFrame: 38,
    points: [stage.vec3(1, 0.35, -0.8), stage.vec3(1, 0.35, 0.8)],
  };
  project.elements.push(actor);
  shot.actorTracks.push(track);
  return { project, actor, shot, track };
}

function checkPosition(actual, expected) {
  for (const axis of ["x", "y", "z"])
    assert.ok(
      Math.abs(actual[axis] - expected[axis]) < 1e-7,
      `${axis}: expected ${expected[axis]}, received ${actual[axis]}`,
    );
}

test("a jump keeps its takeoff and touchdown marks through scene serialization", () => {
  const { project, track } = example();
  const restored = stage.normalizeDirectorProject(
    JSON.parse(serializeDirectorDocument(project)),
  );
  assert.deepEqual(restored.shots[0].actorTracks, [track]);
});

test("jump follows a ballistic arc above the platform and holds each mark outside flight", () => {
  const { actor, shot, track } = example();
  for (const frame of [0, 19, 24, 27.5, 31, 34.5, 38, 43, 70]) {
    const t = Math.max(0, Math.min(1, (frame - 24) / 14));
    const height = 0.35 + 0.5 * 9.81 * (14 / 24) ** 2 * t * (1 - t);
    const expected = stage.vec3(1, height, -0.8 + 1.6 * t);
    checkPosition(
      stage.sampleDirectorActorPosition(track, frame, 24),
      expected,
    );
    checkPosition(
      stage.sampleDirectorActorTransform(shot, actor, frame, 24).position,
      expected,
    );
    checkPosition(
      stage.sampleDirectorActorMotion(shot, actor, frame, 24).transform
        .position,
      expected,
    );
  }
});

test("jump height depends on elapsed seconds and interpolates between different elevations", () => {
  const { track } = example();
  track.points[1].y = 0.65;
  for (const fps of [24, 30, 48]) {
    const expected = stage.vec3(1, 0.5 + (9.81 * (14 / fps) ** 2) / 8, 0);
    checkPosition(stage.sampleDirectorActorPosition(track, 31, fps), expected);
  }
});

test("the actor loads both knees, absorbs landing and settles consistently when scrubbing back", () => {
  const { actor, shot } = example();
  const sample = (frame) => {
    const motion = stage.sampleDirectorActorMotion(shot, actor, frame, 24);
    return rig.describeDirectorActor(motion.rigOptions).boneAdjustments;
  };
  const frames = [0, 19, 24, 31, 38, 43, 70];
  const forward = new Map(frames.map((frame) => [frame, sample(frame)]));
  for (const frame of frames.toReversed())
    assert.deepEqual(sample(frame), forward.get(frame));
  for (const name of ["leftCalf", "rightCalf"]) {
    const knee = (frame) => {
      const bone = forward
        .get(frame)
        .find((item) => item.bone === rig.DIRECTOR_ACTOR_BONES[name]);
      return bone.quaternion
        ? new Quaternion().fromArray(bone.quaternion)
        : new Quaternion().setFromEuler(new Euler(...bone.rotation));
    };
    const standing = knee(0);
    assert.ok(standing.angleTo(knee(19)) > 0.1, name + " preparation");
    assert.ok(standing.angleTo(knee(43)) > 0.1, name + " landing");
    assert.ok(standing.angleTo(knee(70)) < 0.01, name + " recovery");
  }
});

test("standing jump retains both marks, invalid jumps are rejected, and trimming cannot collapse a jump", () => {
  const { project, shot, track } = example();
  track.points[1] = { ...track.points[0] };
  assert.doesNotThrow(() => serializeDirectorDocument(project));
  assert.ok(
    stage.sampleDirectorActorPosition(track, 31).y > track.points[0].y + 0.4,
  );
  const trimmed = stage.patchDirectorShot(project, shot.id, {
    durationSec: 25 / 24,
  });
  assert.equal(trimmed.shots[0].actorTracks.length, 0);
  assert.doesNotThrow(() => serializeDirectorDocument(trimmed));
  track.endFrame = track.startFrame;
  assert.throws(() => serializeDirectorDocument(project), {
    code: "VALIDATION_ERROR",
  });
  track.endFrame += 14;
  track.points.push(stage.vec3());
  assert.throws(() => serializeDirectorDocument(project), {
    code: "VALIDATION_ERROR",
  });
});

test("skinned shoes remain grounded during loading and recovery, then clear a 22 cm hurdle", async () => {
  const { actor, shot, track } = example();
  const { apply, scene, placementGroup, runtime } = await loadDirectorRig();
  for (const bodyType of ["standard", "heavy", "slim", "short", "tall"]) {
    actor.bodyType = bodyType;
    for (let frame = 9; frame <= 53; frame++) {
      const motion = stage.sampleDirectorActorMotion(shot, actor, frame);
      apply(motion.rigOptions);
      const bounds = runtime.directorActorLocalBounds(scene);
      const sole =
        motion.transform.position.y +
        (bounds.min.y + scene.position.y) * placementGroup.scale.y -
        track.points[0].y;
      const label = bodyType + " frame " + frame + " height " + sole;
      if (frame <= 24 || frame >= 38) assert.ok(Math.abs(sole) < 0.002, label);
      else assert.ok(sole > 0, label);
      if (frame >= 29 && frame <= 33) assert.ok(sole > 0.22, label);
    }
  }
});
