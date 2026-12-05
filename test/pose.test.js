import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import sharp from "sharp";
import { serveShared } from "../src/server.js";
import { poseJointIds } from "../src/pose-scene.js";

const defaults = { version: 1, rotations: {} };
const custom = {
  version: 1,
  rotations: { head: [-180, 0, 180], leftForearm: [0, 5, -25] },
  view: { position: [0, 1, 3], target: [0, 1, 0], zoom: 1.25 },
};
const node = (id, type = "pose") => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data: { title: id },
});

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-pose-"));
  const runtimeDir = path.join(dir, "runtime");
  const service = await serveShared(0, { runtimeDir });
  t.after(async () => {
    await service.close();
    await rm(dir, { recursive: true, force: true });
  });
  const project = service.openProject(path.join(dir, "canvas"));
  const store = service.projects.get(project.id).service.store;
  return { dir, runtimeDir, service, project, store };
}
const url = (project, id = "human") =>
  project.url + "/api/nodes/" + id + "/pose/scene";
const read = async (project, id) => (await fetch(url(project, id))).json();
const save = (project, revision, document) =>
  fetch(url(project), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-Canvas-Token": project.token,
    },
    body: JSON.stringify({ revision, document }),
  });
const upload = (
  project,
  revision,
  mode,
  bytes,
  requestId,
  mime = "image/png",
) =>
  fetch(
    project.url +
      "/api/nodes/human/pose/outputs?" +
      new URLSearchParams({ revision, mode }),
    {
      method: "POST",
      headers: {
        "Content-Type": mime,
        "X-Canvas-Token": project.token,
        "X-Request-Id": requestId,
      },
      body: bytes,
    },
  );

test("each pose owns its checked joint data, camera and revision across save, undo, ID reuse and reopen", async (t) => {
  const { dir, service, project, store } = await fixture(t);
  const other = service.openProject(path.join(dir, "other"));
  const create = { op: "node.create", node: node("human") };
  service.projects.get(other.id).service.store.apply({ operations: [create] });
  store.apply({
    operations: [
      create,
      { op: "node.create", node: node("second"), document: custom },
      { op: "node.create", node: node("stage", "director") },
    ],
  });
  const initial = await read(project);
  assert.deepEqual(initial.document, defaults);
  assert.deepEqual((await read(project, "second")).document, custom);
  assert.equal((await fetch(url(project, "stage"))).status, 400);
  assert.equal((await fetch(url(project, "missing"))).status, 404);
  assert.equal(
    (await fetch(project.url + "/api/nodes/human/director/scene")).status,
    400,
  );
  assert.equal(
    (await save({ ...project, token: other.token }, initial.revision, custom))
      .status,
    403,
  );
  const invalidDocs = [
    { ...custom, version: 2 },
    { ...custom, rotations: { wrong: [0, 0, 0] } },
    { ...custom, rotations: JSON.parse('{"__proto__":[0,0,0]}') },
    { ...custom, rotations: { head: [0, 181, 0] } },
    { ...custom, rotations: { head: [0, 0] } },
    { ...custom, view: { position: [0, 0, 0], target: [0, 0, 0] } },
    { ...custom, view: { ...custom.view, zoom: 0 } },
    { ...custom, extra: true },
  ];
  for (const doc of invalidDocs)
    assert.equal((await save(project, initial.revision, doc)).status, 400);
  assert.equal(
    (
      await save(project, initial.revision, {
        ...custom,
        extra: "x".repeat(34000),
      })
    ).status,
    413,
  );
  assert.deepEqual(await read(project), initial);
  const allJoints = {
    ...custom,
    rotations: Object.fromEntries(poseJointIds.map((key) => [key, [0, 0, 0]])),
  };
  const races = await Promise.all(
    [custom, allJoints].map((doc) => save(project, initial.revision, doc)),
  );
  assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
  const saved = await races.find((r) => r.ok).json();
  assert.deepEqual(await read(project), saved);
  assert.deepEqual((await read(other)).document, defaults);
  store.apply({ operations: [{ op: "node.delete", id: "human" }, create] });
  const fresh = await read(project);
  assert.deepEqual(fresh.document, defaults);
  assert.ok(fresh.revision > saved.revision);
  assert.equal((await save(project, saved.revision, custom)).status, 409);
  store.undo();
  assert.deepEqual(await read(project), saved);
  store.redo();
  assert.deepEqual(await read(project), fresh);
  service.closeProject(project.id);
  const reopened = service.openProject(project.project);
  assert.deepEqual(await read(reopened), fresh);
});

test("pose PNGs bind to the saved revision, replay after edits, and atomically reject stale or mismatched exports", async (t) => {
  const { dir, service, project, store } = await fixture(t);
  store.apply({ operations: [{ op: "node.create", node: node("human") }] });
  const scene = await read(project);
  const png = async (background) =>
    sharp({ create: { width: 32, height: 24, channels: 3, background } })
      .png()
      .toBuffer();
  const yellow = await png("yellow"),
    black = await png("black");
  const foreign = service.openProject(path.join(dir, "other"));
  assert.equal(
    (
      await upload(
        { ...project, token: foreign.token },
        scene.revision,
        "mannequin",
        yellow,
        "anonymous",
      )
    ).status,
    403,
  );
  for (const [rev, mode, mime, bytes, status] of [
    [scene.revision, "wrong", "image/png", yellow, 400],
    ["NaN", "mannequin", "image/png", yellow, 400],
    [scene.revision, "mannequin", "image/jpeg", yellow, 415],
    [
      scene.revision,
      "skeleton",
      "image/png",
      await sharp(black).jpeg().toBuffer(),
      400,
    ],
  ])
    assert.equal(
      (await upload(project, rev, mode, bytes, "invalid", mime)).status,
      status,
    );
  const pair = await Promise.all(
    [1, 2].map(() =>
      upload(project, scene.revision, "skeleton", yellow, "skeleton-png"),
    ),
  );
  assert.ok(pair.every((r) => r.ok));
  const receipt = await pair[0].json();
  assert.deepEqual(await pair[1].json(), receipt);
  assert.deepEqual(receipt.node.data.poseOutput, {
    sourceId: "human",
    sceneRevision: scene.revision,
    mode: "skeleton",
  });
  assert.deepEqual(receipt.node.data.generation.inputs, [
    { nodeId: "human", sceneRevision: scene.revision },
  ]);
  assert.equal(receipt.node.data.stale, false);
  assert.equal(receipt.asset.mime, "image/png");
  assert.deepEqual([receipt.asset.width, receipt.asset.height], [32, 24]);
  assert.equal((await fetch(service.url + receipt.asset.url)).status, 200);
  assert.equal(
    (await upload(project, scene.revision, "mannequin", yellow, "skeleton-png"))
      .status,
    409,
  );
  assert.equal(
    (await upload(project, scene.revision, "skeleton", black, "skeleton-png"))
      .status,
    409,
  );
  const edited = await (await save(project, scene.revision, custom)).json();
  const state = store.get();
  assert.ok(store.node(state, receipt.node.id).data.stale);
  assert.deepEqual(
    state.edges.map((e) => [e.source, e.target]),
    [["human", receipt.node.id]],
  );
  assert.deepEqual(
    await (
      await upload(project, scene.revision, "skeleton", yellow, "skeleton-png")
    ).json(),
    receipt,
  );
  assert.equal(
    (await upload(project, scene.revision, "skeleton", black, "new-request"))
      .status,
    409,
  );
  assert.equal(store.get().revision, state.revision);
  assert.equal(store.assets().length, 1);
  assert.equal((await readdir(path.join(project.project, "assets"))).length, 1);
  store.undo();
  assert.equal(store.node(store.get(), receipt.node.id).data.stale, false);
  store.redo();
  const second = await (
    await upload(project, edited.revision, "mannequin", black, "model-png")
  ).json();
  assert.equal(second.mode, "mannequin");
  assert.equal(second.node.data.poseOutput.sceneRevision, edited.revision);
  store.apply({
    operations: [
      {
        op: "node.attach-media",
        id: receipt.node.id,
        assetId: second.asset.id,
        expected: {
          type: "image",
          assetId: receipt.asset.id,
          status: "ready",
          generationId: receipt.node.data.generation.id,
        },
      },
    ],
  });
  assert.equal(
    store.node(store.get(), receipt.node.id).data.poseOutput,
    undefined,
  );
});

test(
  "an edit during a pose PNG upload notifies the editor and cancels the stale asset transaction",
  { timeout: 10000 },
  async (t) => {
    const { store, project, service } = await fixture(t);
    store.apply({ operations: [{ op: "node.create", node: node("human") }] });
    const before = await read(project);
    const life = AbortSignal.timeout(7000);
    const events = (
      await fetch(project.url + "/api/events", { signal: life })
    ).body.getReader();
    await events.read();
    const body = new TransformStream();
    const writer = body.writable.getWriter();
    const png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    const arrived = once(service.server, "request", { signal: life });
    const transfer = fetch(
      project.url +
        `/api/nodes/human/pose/outputs?revision=${before.revision}&mode=mannequin`,
      {
        method: "POST",
        body: body.readable,
        duplex: "half",
        signal: life,
        headers: {
          "Content-Type": "image/png",
          "X-Canvas-Token": project.token,
          "X-Request-Id": "late",
        },
      },
    );
    await writer.write(png.subarray(0, 8));
    await arrived;
    try {
      const saved = await (await save(project, before.revision, custom)).json();
      let messages = "";
      while (!messages.includes("event: pose")) {
        const chunk = await events.read();
        assert.equal(chunk.done, false);
        messages += new TextDecoder().decode(chunk.value);
      }
      assert.ok(
        messages.includes(
          JSON.stringify({ nodeId: "human", revision: saved.revision }),
        ),
      );
      await writer.write(png.subarray(8));
      await writer.close();
      const failed = await transfer;
      assert.equal(failed.status, 409);
      assert.equal((await failed.json()).code, "REVISION_CONFLICT");
      assert.deepEqual(store.assets(), []);
      assert.deepEqual(store.get().edges, []);
      assert.equal(store.get().nodes.length, 1);
      for (const directory of ["assets", "thumbnails"])
        assert.deepEqual(
          await readdir(path.join(project.project, directory)),
          [],
        );
    } finally {
      await events.cancel();
      await writer.abort().catch(() => {});
    }
  },
);

test("the CLI creates and filters pose nodes, edits titles and rejects media attachments", async (t) => {
  const { dir, runtimeDir, project } = await fixture(t);
  const file = path.join(dir, "pose.json");
  await writeFile(file, JSON.stringify(custom));
  const run = (...args) =>
    promisify(execFile)(
      process.execPath,
      [path.resolve("src/cli.js"), "--project", project.project, ...args],
      {
        env: { ...process.env, DRAMA_CANVAS_RUNTIME_DIR: runtimeDir },
        timeout: 20000,
      },
    );
  const created = JSON.parse(
    (
      await run(
        "node",
        "add",
        "--id",
        "human",
        "--type",
        "pose",
        "--scene",
        file,
      )
    ).stdout,
  );
  assert.equal(created.node.data.title, "姿态控制");
  assert.deepEqual((await read(project)).document, custom);
  assert.equal(
    JSON.parse((await run("inspect", "--type", "pose")).stdout).total,
    1,
  );
  assert.equal(
    JSON.parse(
      (await run("node", "update", "human", "--title", "肩部转向")).stdout,
    ).node.data.title,
    "肩部转向",
  );
  await assert.rejects(run("node", "update", "human", "--file", file));
  await assert.rejects(
    run("node", "add", "--id", "invalid", "--type", "pose", "--file", file),
  );
  assert.deepEqual((await read(project)).document, custom);
});
