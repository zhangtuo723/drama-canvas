import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { serveShared } from "../src/server.js";
import { Store } from "../src/store.js";

function scene() {
  const origin = { x: 0, y: 0, z: 0 };
  const position = { x: 0, y: 2.3, z: 7.5 };
  const target = { x: 0, y: 1, z: 0 };
  return {
    version: 2,
    fps: 24,
    name: "排练",
    updatedAt: 1,
    backgroundColor: "#10131b",
    groundColor: "#272a31",
    showGround: true,
    showGrid: true,
    elements: [
      {
        id: "actor",
        kind: "actor",
        name: "演员",
        color: "#4f8ef7",
        visible: true,
        locked: false,
        transform: {
          position: origin,
          rotation: origin,
          scale: { x: 1, y: 1, z: 1 },
        },
        poseId: "walk",
        actorModelId: "director-rig-v1",
        bodyType: "standard",
        heightM: 1.72,
      },
    ],
    activeShotId: "shot",
    shots: [
      {
        id: "shot",
        name: "一号机",
        durationSec: 3,
        aspectRatio: "16:9",
        position,
        target,
        fov: 45,
        rollDeg: 0,
        cameraMove: "follow",
        locked: false,
        cameraConstraint: {
          mode: "follow",
          targetElementId: "actor",
          targetOffset: target,
          followOffset: position,
        },
        cameraKeyframes: [
          {
            id: "key",
            frame: 0,
            position,
            target,
            fov: 45,
            interpolation: "smooth",
          },
        ],
        actorTracks: [
          {
            id: "track",
            elementId: "actor",
            startFrame: 0,
            endFrame: 71,
            points: [origin, { x: 2, y: 0, z: 3 }],
            interpolation: "smooth",
            orientToPath: true,
            motion: "walk",
          },
        ],
      },
    ],
  };
}
const sceneUrl = (url, id) =>
  url + "/api/nodes/" + encodeURIComponent(id) + "/director/scene";
const read = async (url, id) => (await fetch(sceneUrl(url, id))).json();
const save = ({ url, token }, id, revision, document) =>
  fetch(sceneUrl(url, id), {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Canvas-Token": token },
    body: JSON.stringify({ revision, document }),
  });
const makeNode = (id, type = "director") => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data: { title: id },
});
function createNode(store, id, type) {
  return store.apply({
    operations: [{ op: "node.create", node: makeNode(id, type) }],
  });
}

test("director scenes are isolated, reject stale saves, notify the stage, and survive reopening", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "canvas-director-"));
  const service = await serveShared(0, {
    runtimeDir: path.join(dir, "runtime"),
  });
  const controller = new AbortController();
  t.after(async () => {
    controller.abort();
    await service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const a = service.openProject(path.join(dir, "a"));
  const b = service.openProject(path.join(dir, "b"));
  const document = scene();
  const firstStore = service.projects.get(a.id).service.store;
  createNode(firstStore, "stage");
  createNode(firstStore, "other");
  createNode(firstStore, "photo", "image");
  createNode(service.projects.get(b.id).service.store, "stage");
  const initial = await read(a.url, "stage");
  const initialOther = await read(a.url, "other");
  const initialB = await read(b.url, "stage");
  assert.equal(initial.document.name, "stage");
  assert.equal(initial.document.version, 2);
  assert.equal((await fetch(sceneUrl(a.url, "absent"))).status, 404);
  assert.equal((await fetch(sceneUrl(a.url, "photo"))).status, 400);
  assert.equal(
    (await save({ ...a, token: b.token }, "stage", initial.revision, document))
      .status,
    403,
  );
  const stream = await fetch(a.url + "/api/events", {
    signal: controller.signal,
  });
  const reader = stream.body.getReader();
  await reader.read();
  const writes = await Promise.all(
    ["甲", "乙"].map((name) =>
      save(a, "stage", initial.revision, { ...document, name }),
    ),
  );
  assert.deepEqual(
    writes.map((response) => response.status).sort(),
    [200, 409],
  );
  assert.equal(
    (await writes.find((response) => response.status === 409).json()).code,
    "REVISION_CONFLICT",
  );
  const saved = await writes.find((response) => response.ok).json();
  assert.deepEqual(saved.document, { ...document, name: saved.document.name });
  assert.ok(saved.revision > initial.revision);
  let received = "";
  while (!received.includes("event: director"))
    received += new TextDecoder().decode((await reader.read()).value);
  assert.ok(
    received.includes(
      `event: director\ndata: {"nodeId":"stage","revision":${saved.revision}}\n`,
    ),
  );
  controller.abort();
  assert.deepEqual(await read(b.url, "stage"), initialB);
  assert.deepEqual(await read(a.url, "other"), initialOther);
  assert.deepEqual(await read(a.url, "stage"), saved);
  const canvas = await (await fetch(a.url + "/api/state?type=director")).json();
  assert.equal(canvas.nodes.length, 2);
  assert.equal(
    canvas.nodes.find((n) => n.id === "stage").data.sceneRevision,
    saved.revision,
  );
  service.closeProject(a.id);
  const reopened = service.openProject(a.project);
  assert.deepEqual(await read(reopened.url, "stage"), saved);
  assert.equal(
    (await save(reopened, "stage", undefined, document)).status,
    400,
  );
  assert.equal(
    (
      await save(reopened, "stage", saved.revision, {
        ...document,
        name: "x".repeat(2 * 1024 * 1024),
      })
    ).status,
    413,
  );
  assert.deepEqual(await read(reopened.url, "stage"), saved);
  const savedAgain = await (
    await save(reopened, "stage", saved.revision, document)
  ).json();
  assert.deepEqual(savedAgain.document, document);
  assert.ok(savedAgain.revision > saved.revision);
});

test("invalid stage documents do not replace a working scene", (t) => {
  const dir = mkdtempSync(
    path.join(os.tmpdir(), "canvas-director-validation-"),
  );
  const store = new Store(dir);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  store.apply({
    operations: [
      { op: "node.create", node: makeNode("stage"), document: scene() },
    ],
  });
  const original = store.directorScene("stage");
  for (const makeInvalid of [
    (doc) => {
      doc.elements[0].transform = {};
    },
    (doc) => {
      doc.shots[0].actorTracks[0].elementId = "missing";
    },
    (doc) => {
      doc.shots[0].actorTracks[0].endFrame = 72;
    },
    (doc) => {
      doc.shots[0].cameraKeyframes = [];
    },
    (doc) => {
      doc.elements = [
        { ...doc.elements[0], kind: "crowd", rows: 100, columns: 100 },
      ];
      doc.shots[0].actorTracks = [];
      doc.shots[0].cameraConstraint.mode = "free";
    },
  ]) {
    const document = scene();
    makeInvalid(document);
    assert.throws(
      () =>
        store.saveDirectorScene("stage", {
          revision: original.revision,
          document,
        }),
      { code: "VALIDATION_ERROR" },
    );
  }
  assert.deepEqual(store.directorScene("stage"), original);
});

test("undo restores scene versions, ID reuse is isolated, and exports carry scene provenance", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "canvas-director-history-"));
  const store = new Store(dir);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  createNode(store, "stage");
  const before = store.directorScene("stage");
  const original = store.saveDirectorScene("stage", {
    revision: before.revision,
    document: scene(),
  });
  const picture = { id: "asset_frame", mime: "image/png" };
  store.db
    .prepare("INSERT INTO assets(id,value) VALUES (?,?)")
    .run(picture.id, JSON.stringify(picture));
  const output = makeNode("frame", "image");
  output.data.assetId = picture.id;
  const render = (revision) =>
    store.apply({
      operations: [
        { op: "director.check", id: "stage", revision },
        { op: "node.create", node: output },
        { op: "edge.put", edge: { source: "stage", target: "frame" } },
        {
          op: "generation.record",
          id: "frame",
          prompt: "镜头 01",
          tool: "导演台",
        },
      ],
    });
  assert.throws(() => render(before.revision), { code: "REVISION_CONFLICT" });
  assert.equal(store.get().nodes.length, 1);
  const frame = render(original.revision).nodes.find((n) => n.id === "frame");
  assert.deepEqual(frame.data.generation.inputs, [
    { nodeId: "stage", sceneRevision: original.revision },
  ]);
  assert.equal(frame.data.stale, false);
  store.saveDirectorScene("stage", {
    revision: original.revision,
    document: { ...scene(), name: "修改后" },
  });
  assert.equal(
    store.get().nodes.find((n) => n.id === "frame").data.stale,
    true,
  );
  store.undo();
  assert.deepEqual(store.directorScene("stage"), original);
  assert.equal(
    store.get().nodes.find((n) => n.id === "frame").data.stale,
    false,
  );
  store.apply({ operations: [{ op: "node.delete", id: "stage" }] });
  assert.throws(() => store.directorScene("stage"), { code: "NODE_NOT_FOUND" });
  createNode(store, "stage");
  const replacement = store.directorScene("stage");
  assert.ok(replacement.revision > original.revision);
  assert.equal(replacement.document.elements.length, 0);
  assert.throws(() => store.saveDirectorScene("stage", original), {
    code: "REVISION_CONFLICT",
  });
  store.undo();
  store.undo();
  assert.deepEqual(store.directorScene("stage"), original);
  store.redo();
  store.redo();
  assert.deepEqual(store.directorScene("stage"), replacement);
});

test("an older editor cannot auto-save a blank scene over motion it cannot load", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "director-protect-"));
  const service = await serveShared(0, {
    runtimeDir: path.join(dir, "runtime"),
  });
  t.after(async () => {
    await service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const project = service.openProject(path.join(dir, "canvas"));
  const store = service.projects.get(project.id).service.store;
  createNode(store, "stage");
  const initial = await read(project.url, "stage");
  for (const feature of ["jump", "poseKeys"]) {
    const document = scene();
    if (feature === "jump") document.shots[0].actorTracks[0].motion = "jump";
    else
      document.shots[0].poseKeys = [
        { elementId: "actor", frame: 5, poseId: "wave", blendFrames: 3 },
      ];
    const current = await read(project.url, "stage");
    const updated = await (
      await save(project, "stage", current.revision, document)
    ).json();
    const old = await save(
      project,
      "stage",
      updated.revision,
      initial.document,
    );
    assert.equal(old.status, 412);
    assert.equal((await old.json()).code, "DIRECTOR_CLIENT_OUTDATED");
    assert.deepEqual(await read(project.url, "stage"), updated);
    const replacement = await fetch(sceneUrl(project.url, "stage"), {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Canvas-Token": project.token,
      },
      body: JSON.stringify({
        revision: updated.revision,
        document: initial.document,
        supportsActorKeys: true,
      }),
    });
    assert.equal(replacement.status, 200);
  }
});
