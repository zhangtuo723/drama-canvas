import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../src/store.js";
import { createApp } from "../src/server.js";

function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "canvas-versions-"));
  const store = new Store(dir);
  t.after(() => {
    if (store.db.open) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return store;
}
const media = (store, id, mime = "image/png") =>
  store.registerAsset({ id, mime, name: id, file: id, url: "/assets/" + id });
const create = (id, assetId, type = "image", data = {}) => ({
  op: "node.create",
  node: {
    id,
    type,
    data: { title: id, ...(assetId && { assetId }), ...data },
    position: { x: 1, y: 2 },
  },
});
const patch = (id, data) => ({ op: "node.patch", id, patch: data });
const run = (store, ...operations) => store.apply({ operations });
const assetIds = (store, id) =>
  store.assetVersions(id).versions.map((row) => row.asset.id);
const group = { id: "g1", title: "第一幕" };

for (const [type, mime] of [
  ["image", "image/png"],
  ["audio", "audio/wav"],
  ["video", "video/mp4"],
])
  test(
    type +
      " versions preserve edits, deduplicate content and participate in undo / redo and replay",
    (t) => {
      const store = fixture(t);
      media(store, "a", mime);
      media(store, "b", mime);
      run(store, create("n", "a", type));
      const original = store.assetVersions("n").versions[0];
      run(store, patch("n", { title: "新名称", group, position: { x: 20 } }));
      assert.deepEqual(store.assetVersions("n").versions[0], original);
      run(store, patch("n", { assetId: "b" }));
      const { revision, versions } = store.assetVersions("n");
      assert.deepEqual(
        versions.map((v) => [v.asset.id, v.current]),
        [
          ["b", true],
          ["a", false],
        ],
      );
      const body = {
        requestId: "once",
        revision,
        historyId: original.historyId,
      };
      assert.throws(
        () =>
          store.restoreAssetVersion("n", { ...body, revision: revision - 1 }),
        { code: "REVISION_CONFLICT" },
      );
      assert.throws(
        () => store.restoreAssetVersion("n", { historyId: original.historyId }),
        { code: "VALIDATION_ERROR" },
      );
      const result = store.restoreAssetVersion("n", body);
      assert.deepEqual(result.nodes[0].data, {
        title: "新名称",
        group,
        assetId: "a",
        status: "ready",
      });
      assert.equal(result.nodes[0].position.x, 20);
      assert.deepEqual(store.restoreAssetVersion("n", body), result);
      assert.throws(
        () =>
          store.restoreAssetVersion("n", {
            ...body,
            historyId: versions[0].historyId,
          }),
        { code: "REQUEST_ID_CONFLICT" },
      );
      assert.deepEqual(assetIds(store, "n"), ["a", "b"]);
      assert.equal(store.undo().nodes[0].data.assetId, "b");
      assert.equal(store.redo().nodes[0].data.assetId, "a");
      store.undo();
      store.undo();
      assert.deepEqual(assetIds(store, "n"), ["a"]);
      run(store, patch("n", { assetId: null }));
      assert.equal(store.assetVersions("n").versions[0].current, false);
      assert.deepEqual(assetIds(store, "n"), ["a"]);
    },
  );

test("node identity boundaries apply to re-creation, type changes and full canvas restores", (t) => {
  const store = fixture(t);
  media(store, "a");
  media(store, "b");
  media(store, "c");
  run(store, create("n", "a"), create("kept", "a"));
  run(store, patch("n", { assetId: "b" }), patch("kept", { assetId: "b" }));
  const before = store.assetVersions("n").versions[0].historyId;
  run(store, { op: "node.delete", id: "n" }, create("n", "c"));
  assert.deepEqual(assetIds(store, "n"), ["c"]);
  assert.deepEqual(assetIds(store, "kept"), ["b", "a"]);
  assert.throws(
    () =>
      store.restoreAssetVersion("n", {
        historyId: before,
        revision: store.get().revision,
      }),
    { code: "VERSION_NOT_FOUND" },
  );
  store.restore(before);
  assert.deepEqual(assetIds(store, "n"), ["b", "a"]);
  run(store, { op: "node.delete", id: "n" });
  run(store, create("n", "c"));
  assert.deepEqual(assetIds(store, "n"), ["c"]);
  run(store, patch("n", { type: "audio", assetId: null }));
  assert.deepEqual(assetIds(store, "n"), []);
});

test("switching restores the actual generation and calculates staleness with today's inputs", (t) => {
  const store = fixture(t);
  for (const id of ["a", "b", "c"]) media(store, id);
  run(store, create("stage", null, "director"));
  const scene = store.directorScene("stage");
  const directorOutput = {
    sourceId: "stage",
    sceneRevision: scene.revision,
    shotId: scene.document.activeShotId,
    frame: 0,
  };
  run(
    store,
    create("result", "a", "image", { directorOutput }),
    { op: "edge.put", edge: { source: "stage", target: "result" } },
    { op: "generation.record", id: "result", tool: "预演", prompt: "构图" },
  );
  const generation = store.node(store.get(), "result").data.generation;
  const start = {
    op: "generation.start",
    id: "result",
    tool: "视频",
    prompt: "新版本",
  };
  run(store, start);
  run(store, { op: "generation.fail", id: "result", error: "停止" });
  run(store, start);
  run(store, { op: "generation.complete", id: "result", assetId: "b" });
  const historyId = store.assetVersions("result").versions[1].historyId;
  run(store, start);
  const running = store.get();
  assert.throws(
    () =>
      store.restoreAssetVersion("result", {
        historyId,
        revision: running.revision,
      }),
    { code: "GENERATION_ALREADY_RUNNING" },
  );
  assert.deepEqual(store.get(), running);
  run(store, { op: "generation.complete", id: "result", assetId: "c" });
  store.saveDirectorScene("stage", scene);
  const restored = store.restoreAssetVersion("result", {
    historyId,
    revision: store.get().revision,
  });
  const restoredData = store.node(restored, "result").data;
  assert.deepEqual(restoredData.generation, generation);
  assert.deepEqual(restoredData.directorOutput, directorOutput);
  assert.equal(restoredData.stale, true);
  assert.deepEqual(restored.edges, running.edges);
});

test("a manually replaced file never inherits the preceding generation or capture", (t) => {
  const store = fixture(t);
  for (const id of ["a", "b"]) media(store, id);
  run(store, create("n", "a"), {
    op: "generation.record",
    id: "n",
    tool: "图像",
    prompt: "测试",
  });
  run(store, patch("n", { assetId: "b" }));
  const historyId = store.assetVersions("n").versions[0].historyId;
  run(store, patch("n", { assetId: "a" }));
  const restored = store.restoreAssetVersion("n", {
    historyId,
    revision: store.get().revision,
  });
  assert.deepEqual(restored.nodes[0].data, {
    title: "n",
    assetId: "b",
    status: "ready",
  });
});

test("migrated history retains scene references and trims unused scenes and versions after 100 snapshots", (t) => {
  const store = fixture(t);
  media(store, "a");
  media(store, "b");
  run(store, create("n", "a"), create("stage", null, "pose"));
  const initial = store.scene("stage", "pose");
  run(store, patch("n", { assetId: "b" }));
  store.saveScene("stage", "pose", initial);
  store.db.exec("ALTER TABLE canvas_history DROP COLUMN metadata");
  store.close();
  const reopened = new Store(store.dir);
  try {
    assert.deepEqual(assetIds(reopened, "n"), ["b", "a"]);
    run(reopened, patch("n", { title: "测试" }));
    reopened.undo();
    reopened.undo();
    assert.deepEqual(reopened.scene("stage", "pose"), initial);
    reopened.redo();
    for (let i = 0; i < 100; i++)
      run(reopened, patch("n", { position: { x: i } }));
    assert.deepEqual(assetIds(reopened, "n"), ["b"]);
    assert.equal(
      reopened.db.prepare("SELECT count(*) AS n FROM director_scenes").get().n,
      1,
    );
    assert.notEqual(reopened.scene("stage", "pose").revision, initial.revision);
  } finally {
    reopened.close();
  }
});

test("groups are validated and survive saves, patches and undo for both scene and media nodes", (t) => {
  const store = fixture(t);
  run(store, create("stage", null, "pose", { group }), create("image"));
  run(store, patch("image", { group }), patch("stage", { group: null }));
  assert.equal(store.node(store.get(), "stage").data.group, undefined);
  assert.deepEqual(store.node(store.get(), "image").data.group, group);
  for (const invalid of [
    { ...group, title: " " },
    { ...group, title: "x".repeat(61) },
    { ...group, id: " " },
    { ...group, id: "x".repeat(121) },
  ])
    assert.throws(() => run(store, patch("image", { group: invalid })), {
      code: "VALIDATION_ERROR",
    });
  store.undo();
  assert.deepEqual(store.node(store.get(), "stage").data.group, group);
  assert.equal(store.node(store.get(), "image").data.group, undefined);
  assert.throws(() => store.assetVersions("stage"), { code: "NOT_MEDIA_NODE" });
});

test("an indexed asset lookup can recover from a transient I/O failure", (t) => {
  const store = fixture(t);
  const asset = media(store, "a");
  const old = store.db;
  t.mock.method(console, "info", () => {});
  t.mock.method(old, "prepare", () => {
    throw Object.assign(new Error("transient"), { code: "SQLITE_IOERR_READ" });
  });
  assert.deepEqual(store.asset("a"), asset);
  assert.notEqual(store.db, old);
  assert.equal(store.asset("missing"), undefined);
});

test("version routes use project-prefixed URLs, tokens and single-row media reads", async (t) => {
  const project = mkdtempSync(path.join(os.tmpdir(), "canvas-version-http-"));
  const { store, app, token, close } = createApp(project, {
    prefix: "/p/demo",
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(project, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) =>
    server.once("listening", resolve).once("error", reject),
  );
  const url = "http://127.0.0.1:" + server.address().port;
  const asset = media(store, "asset_a");
  media(store, "asset_b");
  store.registerAsset({
    ...asset,
    thumbnail: "a.webp",
    thumbnailUrl: "/thumbnails/asset_a",
  });
  mkdirSync(path.join(project, "thumbnails"));
  writeFileSync(path.join(project, "assets", "asset_a"), "original");
  writeFileSync(path.join(project, "thumbnails", "a.webp"), "preview");
  run(store, create("n", "asset_a"));
  run(store, patch("n", { assetId: "asset_b" }));
  const route = url + "/api/nodes/n/versions";
  const list = await (await fetch(route)).json();
  assert.equal(list.nodeId, "n");
  const version = list.versions[1];
  assert.equal(version.asset.url, "/p/demo/assets/asset_a");
  assert.equal(version.asset.thumbnailUrl, "/p/demo/thumbnails/asset_a");
  const request = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: list.revision,
      historyId: version.historyId,
      requestId: "http",
    }),
  };
  assert.equal((await fetch(route + "/restore", request)).status, 403);
  request.headers["X-Canvas-Token"] = token;
  const result = await (await fetch(route + "/restore", request)).json();
  assert.equal(result.nodes[0].data.assetId, "asset_a");
  t.mock.method(store, "assets", () => {
    throw new Error("unexpected full scan");
  });
  assert.equal(await (await fetch(url + "/assets/asset_a")).text(), "original");
  assert.equal(
    await (await fetch(url + "/thumbnails/asset_a")).text(),
    "preview",
  );
  assert.equal((await fetch(url + "/assets/asset_missing")).status, 404);
});
