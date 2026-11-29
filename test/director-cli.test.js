import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const binary = path.resolve("src/cli.js");

test("agent can stage, move and reframe an actor on a revisioned director node", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-cli-"));
  const env = {
    ...process.env,
    DRAMA_CANVAS_RUNTIME_DIR: path.join(dir, "runtime"),
  };
  const run = async (...args) =>
    JSON.parse(
      (
        await exec(
          process.execPath,
          [binary, "--project", path.join(dir, "p"), ...args],
          { cwd: dir, env, timeout: 30000 },
        )
      ).stdout,
    );
  t.after(async () => {
    await run("server", "stop").catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });

  assert.ok(
    (await run("director", "resources")).poses.some((p) => p.id === "read"),
  );
  await run("start", "--port", "0");
  const created = await run(
    "node",
    "add",
    "--type",
    "director",
    "--id",
    "scene",
  );
  assert.equal(created.node.type, "director");
  const first = await run("director", "get", "scene");
  const otherRuntime = path.join(dir, "other-runtime");
  const connected = await exec(
    process.execPath,
    [binary, "--project", path.join(dir, "p"), "director", "get", "scene"],
    { env: { ...env, DRAMA_CANVAS_RUNTIME_DIR: otherRuntime }, timeout: 6000 },
  );
  assert.deepEqual(JSON.parse(connected.stdout), first);
  await run(
    "director",
    "add-element",
    "scene",
    "actor",
    "--id",
    "lead",
    "--pose",
    "read",
    "--position",
    "1,0,1",
  );
  await run(
    "director",
    "add-shot",
    "scene",
    "--id",
    "camera",
    "--aspect",
    "9:16",
    "--duration",
    "2",
  );
  await run(
    "director",
    "keyframe",
    "scene",
    "--shot",
    "camera",
    "--frame",
    "24",
    "--position",
    "3,2,5",
    "--target",
    "1,1,1",
  );
  await run(
    "director",
    "path",
    "scene",
    "lead",
    "--shot",
    "camera",
    "--points",
    "1,0,1",
    "3,0,2",
  );
  const { revision, document } = await run("director", "get", "scene");
  assert.equal(document.elements[0].poseId, "read");
  assert.equal(document.activeShotId, "camera");
  const shot = document.shots.find((s) => s.id === "camera");
  assert.equal(shot.cameraKeyframes[1].frame, 24);
  assert.deepEqual(shot.actorTracks[0].points[1], { x: 3, y: 0, z: 2 });
  assert.equal(shot.actorTracks[0].endFrame, 47);
  const file = path.join(dir, "scene.json");
  await writeFile(
    file,
    JSON.stringify({ document: { ...document, name: "Close-up" } }),
  );
  await assert.rejects(
    run(
      "director",
      "set",
      "scene",
      "--revision",
      String(first.revision),
      "--file",
      file,
    ),
    (error) => JSON.parse(error.stderr).code === "REVISION_CONFLICT",
  );
  await run(
    "director",
    "set",
    "scene",
    "--revision",
    String(revision),
    "--file",
    file,
  );
  assert.equal(
    (await run("director", "get", "scene")).document.name,
    "Close-up",
  );
  await run("node", "add", "--scene", file, "--id", "second");
  assert.equal(
    (await run("director", "get", "second")).document.elements[0].id,
    "lead",
  );
});
