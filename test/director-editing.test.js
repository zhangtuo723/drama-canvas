import assert from "node:assert/strict";
import { test } from "node:test";
import { PerspectiveCamera, Scene, Vector2 } from "three";
import { directorRenderViewport } from "../src/director-render.js";
import { loadDirectorModules } from "../test-support/director-rig.js";

const [stage, history, frames] = await loadDirectorModules([
  "/web/director/lib/director-model.ts",
  "/web/director/lib/director-history.ts",
  "/web/director/director-frame-output.ts",
]);

test("extending a five-second shot preserves late camera keys and actor timing", () => {
  const project = stage.createDefaultDirectorProject();
  const shot = project.shots[0];
  shot.cameraKeyframes.push({
    ...shot.cameraKeyframes[0],
    id: "late",
    frame: 96,
  });
  shot.actorTracks.push({ startFrame: 24, endFrame: 119 });

  assert.equal(stage.directorDurationTrimWarning(shot, 24, 10), "");
  const longer = stage.patchDirectorShot(project, shot.id, { durationSec: 10 });
  assert.deepEqual(longer.shots[0].cameraKeyframes, shot.cameraKeyframes);
  assert.deepEqual(longer.shots[0].actorTracks, shot.actorTracks);

  // At 24 fps, the last frame in 4 seconds is 95, not 96.
  const warning = stage.directorDurationTrimWarning(shot, 24, 4);
  assert.match(warning, /删除 1 个机位关键帧/);
  assert.match(warning, /裁剪 1 条人物轨道/);
  assert.doesNotMatch(stage.directorDurationTrimWarning(shot, 24, 4.1), /删除/);
  assert.equal(stage.directorDurationTrimWarning(shot, 24, 4.99), "");
  const trimmed = stage.patchDirectorShot(project, shot.id, { durationSec: 4 });
  assert.equal(trimmed.shots[0].cameraKeyframes.length, 1);
  assert.equal(trimmed.shots[0].actorTracks[0].endFrame, 95);
});

test("editing another shot keeps the default unless explicitly changed, with undo and redo", () => {
  const project = stage.createDefaultDirectorProject();
  const second = stage.createDirectorShot(1);
  project.shots.push(second);
  const edited = stage.patchDirectorShot(project, second.id, { name: "侧面" });
  assert.equal(edited.activeShotId, project.activeShotId);
  assert.equal(
    stage.setDirectorDefaultShot(edited, edited.activeShotId),
    edited,
  );
  const changed = stage.setDirectorDefaultShot(edited, second.id);
  assert.equal(changed.activeShotId, second.id);
  const edits = history.recordDirectorEdit(
    history.createDirectorHistory(),
    edited,
    changed,
  );
  const undo = history.moveDirectorHistory(edits, changed, "undo");
  assert.equal(undo.project.activeShotId, project.activeShotId);
  assert.equal(undo.project.shots[1].name, "侧面");
  const redo = history.moveDirectorHistory(undo.history, undo.project, "redo");
  assert.equal(redo.project.activeShotId, second.id);
});

test("CLI portrait exports use a full 720 × 1280 frame and preserve the landscape viewport", () => {
  const { width, height } = directorRenderViewport("9:16");
  assert.deepEqual(stage.directorCropRect(width, height, "9:16"), {
    x: 0,
    y: 0,
    width: 720,
    height: 1280,
  });
  for (const ratio of ["16:9", "4:3", "1:1"]) {
    assert.deepEqual(directorRenderViewport(ratio), {
      width: 1280,
      height: 720,
    });
  }
});

test("portrait shots preserve detail up to 1080p and keep narrow viewports framed", () => {
  for (const format of ["png", "webm"]) {
    for (const [w, h, expected] of [
      [800, 420, [720, 1280]],
      [390, 900, [720, 1280]],
      [1440, 1440, [810, 1440]],
      [3840, 2160, [1080, 1920]],
    ]) {
      const { width, height, portraitZoom } = frames.directorFrameSize(
        w,
        h,
        "9:16",
        format,
      );
      assert.deepEqual([width, height], expected);
      assert.equal(portraitZoom, Math.max(1, ((9 / 16) * h) / w));
    }
  }
});

test("portrait capture renders natively and restores the editor even if copying a frame fails", () => {
  for (const [w, h] of [
    [800, 420],
    [390, 900],
  ]) {
    const camera = new PerspectiveCamera(45, w / h);
    const source = camera.getViewSize(1, new Vector2());
    const target = frames.directorFrameSize(w * 1.5, h * 1.5, "9:16", "png");
    const sizes = [];
    const cameras = [];
    let restored;
    const gl = {
      domElement: { width: w * 1.5, height: h * 1.5 },
      getSize: (v) => v.set(w, h),
      getPixelRatio: () => 1.5,
      getViewport: (v) => v.set(0, 0, w, h),
      setViewport: (v) => {
        restored = v.toArray();
      },
      setDrawingBufferSize: (...args) => sizes.push(args),
      render: (_, view) => cameras.push(view),
    };
    const context = {
      drawImage() {
        throw new Error("copy failed");
      },
    };
    assert.throws(
      () =>
        frames.renderDirectorFrame(gl, new Scene(), camera, {
          ...target,
          context,
        }),
      /copy failed/,
    );
    assert.deepEqual(sizes, [
      [720, 1280, 1],
      [w, h, 1.5],
    ]);
    assert.deepEqual(restored, [0, 0, w, h]);
    assert.equal(cameras[1], camera);
    const result = cameras[0].getViewSize(1, new Vector2());
    assert.ok(
      Math.abs(result.x - Math.min(source.x, (source.y * 9) / 16)) < 1e-9,
    );
    assert.ok(
      Math.abs(result.y - Math.min(source.y, (source.x * 16) / 9)) < 1e-9,
    );
  }
});
