import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { serveShared } from "../src/server.js";
import { createDefaultDirectorProject } from "../src/director-default.js";

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-uploads-"));
  const service = await serveShared(0, {
    runtimeDir: path.join(dir, "runtime"),
  });
  t.after(async () => {
    await service.close();
    await rm(dir, { recursive: true, force: true });
  });
  const project = service.openProject(path.join(dir, ".workspace", "project"));
  const store = service.projects.get(project.id).service.store;
  return { dir, service, project, store };
}
const postFile = (project, route, requestId, mime, bytes) =>
  fetch(project.url + route, {
    method: "POST",
    headers: {
      "Content-Type": mime,
      "X-Canvas-Token": project.token,
      "X-Request-Id": requestId,
    },
    body: bytes,
  });
async function accepted(response) {
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body;
}
function stage(store) {
  const document = createDefaultDirectorProject("排练");
  // Frame 24 exists for a 1.01 second shot at 24 fps.
  document.shots[0].durationSec = 1.01;
  const node = {
    id: "stage",
    type: "director",
    position: { x: 20, y: 30 },
    data: { title: "排练" },
  };
  store.apply({ operations: [{ op: "node.create", node, document }] });
  const scene = store.directorScene(node.id);
  const params = {
    revision: scene.revision,
    shotId: document.activeShotId,
    frame: 24,
  };
  return {
    scene,
    params,
    route: (overrides = {}) =>
      "/api/nodes/stage/director/outputs?" +
      new URLSearchParams({ ...params, ...overrides }),
  };
}
const image = () =>
  sharp({
    create: { width: 48, height: 24, channels: 3, background: "#445599" },
  });

function attachRoute(node, name) {
  const query = new URLSearchParams({
    name,
    type: node.type,
    assetId: node.data.assetId || "",
    generationId: node.data.generation?.id || "",
    status: node.data.status || "",
  });
  return "/api/nodes/" + encodeURIComponent(node.id) + "/media?" + query;
}

test("attaching to an existing node preserves its layout and links, discards old provenance and supports replay and undo", async (t) => {
  const { project, store } = await fixture(t);
  const { route } = stage(store);
  const first = await image().png().toBuffer();
  const second = await image().resize(35, 28).png().toBuffer();
  const captured = await accepted(
    await postFile(project, route(), "take", "image/png", first),
  );
  const target = captured.node;
  const targetUrl = attachRoute(target, "替换.png");
  const edges = store.get().edges;
  const same = await accepted(
    await postFile(project, targetUrl, "same-take", "image/png", first),
  );
  assert.deepEqual(same.node.data.generation, target.data.generation);
  assert.deepEqual(same.node.data.directorOutput, target.data.directorOutput);
  // Editing the title or moving a node after opening the picker must be preserved.
  store.apply({
    operations: [
      {
        op: "node.patch",
        id: target.id,
        patch: { title: "保留标题", position: { x: 26, y: 54 } },
      },
    ],
  });
  const replaced = await accepted(
    await postFile(project, targetUrl, "replace", "image/png", second),
  );
  assert.equal(replaced.node.id, target.id);
  assert.equal(replaced.node.data.title, "保留标题");
  assert.deepEqual(replaced.node.position, { x: 26, y: 54 });
  assert.deepEqual(replaced.node.style, target.style);
  assert.equal(replaced.node.data.assetId, replaced.asset.id);
  assert.notEqual(replaced.asset.id, captured.asset.id);
  assert.equal(replaced.node.data.status, "ready");
  assert.equal(replaced.node.data.generation, undefined);
  assert.equal(replaced.node.data.directorOutput, undefined);
  assert.equal(replaced.node.data.provenanceUnknown, true);
  assert.deepEqual(store.get().edges, edges);
  assert.equal(store.get().nodes.length, 2);
  const retry = await accepted(
    await postFile(project, targetUrl, "replace", "image/png", second),
  );
  assert.deepEqual(retry, replaced);
  assert.equal(store.get().revision, replaced.revision);
  const late = await postFile(
    project,
    targetUrl,
    "old-picker",
    "image/png",
    first,
  );
  assert.equal(late.status, 409);
  assert.equal((await late.json()).code, "MEDIA_CONFLICT");
  store.undo();
  const restored = store.node(store.get(), target.id);
  assert.equal(restored.data.assetId, captured.asset.id);
  assert.deepEqual(restored.data.directorOutput, target.data.directorOutput);
  assert.deepEqual(restored.data.generation, target.data.generation);
  assert.equal(restored.data.title, "保留标题");
});

test("pending, running and failed media nodes accept uploads with matching generation state", async (t) => {
  const { project, store } = await fixture(t);
  const id = "pending";
  let state = store.apply({
    operations: [
      {
        op: "node.create",
        node: {
          id,
          type: "audio",
          data: { title: "现场声", status: "pending" },
          position: { x: 0, y: 0 },
        },
      },
    ],
  });
  const wav = await readFile(
    new URL("./fixtures/audio/tone.wav", import.meta.url),
  );
  const png = await image().png().toBuffer();
  const pending = store.node(state, id);
  const wrongType = await postFile(
    project,
    attachRoute(pending, "wrong.png"),
    "typed",
    "image/png",
    png,
  );
  assert.equal(wrongType.status, 415);
  assert.equal((await wrongType.json()).code, "ASSET_TYPE_MISMATCH");
  assert.deepEqual(store.assets(), []);
  assert.deepEqual(await readdir(path.join(project.project, "assets")), []);
  const pendingUrl = attachRoute(pending, "tone.wav");
  const attached = await accepted(
    await postFile(project, pendingUrl, "pending-file", "audio/wav", wav),
  );
  assert.equal(attached.node.data.status, "ready");
  assert.equal(attached.node.data.generation, undefined);
  const start = () =>
    store.node(
      store.apply({
        operations: [
          { op: "generation.start", id, tool: "配音", prompt: "一句对白" },
        ],
      }),
      id,
    );
  const running = start();
  const oldJob = attachRoute(running, "tone.wav");
  const obsolete = await postFile(
    project,
    attachRoute(attached.node, "tone.wav"),
    "obsolete",
    "audio/wav",
    wav,
  );
  assert.equal(obsolete.status, 409);
  assert.equal((await obsolete.json()).code, "MEDIA_CONFLICT");
  const complete = await accepted(
    await postFile(project, oldJob, "generation-output", "audio/wav", wav),
  );
  assert.equal(complete.node.data.generation.id, running.data.generation.id);
  assert.deepEqual(
    complete.node.data.generation.inputs,
    running.data.generation.inputs,
  );
  assert.equal(complete.node.data.generation.outputAssetId, complete.asset.id);
  assert.equal(complete.node.data.status, "ready");
  assert.ok(complete.node.data.generation.completedAt);
  const next = start();
  assert.notEqual(next.data.generation.id, running.data.generation.id);
  const staleJob = await postFile(
    project,
    oldJob,
    "late-generation",
    "audio/wav",
    wav,
  );
  assert.equal(staleJob.status, 409);
  assert.equal((await staleJob.json()).code, "MEDIA_CONFLICT");
  state = store.apply({
    operations: [
      {
        op: "generation.fail",
        id,
        generationId: next.data.generation.id,
        error: "取消配音",
      },
    ],
  });
  const recovered = await accepted(
    await postFile(
      project,
      attachRoute(store.node(state, id), "tone.wav"),
      "retry-failed",
      "audio/wav",
      wav,
    ),
  );
  assert.equal(recovered.node.data.status, "ready");
  assert.equal(recovered.node.data.generation, undefined);
  assert.equal(store.assets().length, 1);
});

test("binary media uploads create playable project-local nodes and replay the same request", async (t) => {
  const { project, store } = await fixture(t);
  const png = await image().png().toBuffer();
  const wav = await readFile(
    new URL("./fixtures/audio/tone.wav", import.meta.url),
  );
  const route = "/api/media/nodes?name=" + encodeURIComponent("分镜.png");
  const saved = await accepted(
    await postFile(project, route, "picture", "image/png", png),
  );
  assert.equal(saved.node.type, "image");
  assert.equal(saved.node.data.assetId, saved.asset.id);
  assert.equal(saved.node.data.title, "分镜.png");
  assert.equal(saved.asset.width, 48);
  assert.equal(saved.asset.height, 24);
  const source = await fetch(new URL(saved.asset.url, project.url));
  assert.equal(source.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await source.arrayBuffer()), png);
  const thumbnail = await fetch(new URL(saved.asset.thumbnailUrl, project.url));
  assert.equal(thumbnail.status, 200);
  assert.equal(thumbnail.headers.get("content-type"), "image/webp");
  const metadata = await sharp(
    Buffer.from(await thumbnail.arrayBuffer()),
  ).metadata();
  assert.equal(metadata.width, 48);
  const audio = await accepted(
    await postFile(
      project,
      "/api/media/nodes?name=tone.wav",
      "voice",
      "audio/wav",
      wav,
    ),
  );
  assert.equal(audio.node.type, "audio");
  assert.equal(audio.node.data.assetId, audio.asset.id);
  assert.equal(audio.asset.duration, 0.2);
  const waveform = await fetch(new URL(audio.asset.url, project.url));
  assert.deepEqual(Buffer.from(await waveform.arrayBuffer()), wav);
  const revision = store.get().revision;
  assert.deepEqual(
    await accepted(await postFile(project, route, "picture", "image/png", png)),
    saved,
  );
  const conflict = await postFile(
    project,
    "/api/media/nodes?name=renamed.png",
    "picture",
    "image/png",
    png,
  );
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "REQUEST_ID_CONFLICT");
  const assetFiles = () => readdir(path.join(project.project, "assets"));
  const thumbnailFiles = () =>
    readdir(path.join(project.project, "thumbnails"));
  const beforeFiles = await assetFiles(),
    beforeThumbnails = await thumbnailFiles();
  const differentPng = await image().resize(23, 17).png().toBuffer();
  const reused = await postFile(
    project,
    route,
    "picture",
    "image/png",
    differentPng,
  );
  assert.equal(reused.status, 409);
  assert.equal((await reused.json()).code, "REQUEST_ID_CONFLICT");
  assert.deepEqual(await assetFiles(), beforeFiles);
  assert.deepEqual(await thumbnailFiles(), beforeThumbnails);
  assert.equal(store.get().revision, revision);
  assert.equal(store.get().nodes.length, 2);
  assert.equal(store.assets().length, 2);
});

test(
  "a capture that becomes stale during upload publishes no asset or node",
  { timeout: 10000 },
  async (t) => {
    const { project, store } = await fixture(t);
    const { scene, route } = stage(store);
    const png = await image().png().toBuffer();
    const checked = Promise.withResolvers();
    const read = store.directorScene.bind(store);
    t.mock.method(store, "directorScene", (id) => {
      const result = read(id);
      checked.resolve();
      return result;
    });
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    const response = fetch(project.url + route(), {
      method: "POST",
      body: stream.readable,
      duplex: "half",
      headers: {
        "Content-Type": "image/png",
        "X-Canvas-Token": project.token,
        "X-Request-Id": "late-take",
      },
      signal: AbortSignal.timeout(8000),
    });
    await writer.write(png.subarray(0, 8));
    await checked.promise;
    store.saveDirectorScene("stage", {
      revision: scene.revision,
      document: { ...scene.document, name: "下一场" },
    });
    await writer.write(png.subarray(8));
    await writer.close();
    const result = await response;
    assert.equal(result.status, 409);
    assert.equal((await result.json()).code, "REVISION_CONFLICT");
    assert.deepEqual(store.assets(), []);
    assert.equal(store.get().nodes.length, 1);
    assert.deepEqual(await readdir(path.join(project.project, "assets")), []);
    assert.deepEqual(
      await readdir(path.join(project.project, "thumbnails")),
      [],
    );
  },
);

test("a captured frame becomes a linked media node with stable provenance, undo and stale detection", async (t) => {
  const { project, store } = await fixture(t);
  const { scene, params, route } = stage(store);
  const png = await image().png().toBuffer();
  const capture = () => postFile(project, route(), "take-1", "image/png", png);
  const saved = await accepted(await capture());
  assert.equal(saved.sourceId, "stage");
  assert.equal(saved.shotId, params.shotId);
  assert.equal(saved.node.type, "image");
  assert.equal(saved.node.data.stale, false);
  assert.deepEqual(saved.node.data.directorOutput, {
    sourceId: "stage",
    sceneRevision: scene.revision,
    shotId: params.shotId,
    frame: 24,
  });
  assert.deepEqual(saved.node.data.generation.inputs, [
    { nodeId: "stage", sceneRevision: scene.revision },
  ]);
  assert.equal(saved.node.data.generation.outputAssetId, saved.asset.id);
  assert.equal(saved.node.data.assetId, saved.asset.id);
  assert.deepEqual(
    store.get().edges.map(({ source, target }) => [source, target]),
    [["stage", saved.node.id]],
  );
  assert.deepEqual(await accepted(await capture()), saved);
  assert.equal(store.get().revision, saved.revision);

  store.saveDirectorScene("stage", {
    revision: scene.revision,
    document: { ...scene.document, name: "二次排练" },
  });
  assert.equal(
    store.get().nodes.find((node) => node.id === saved.node.id).data.stale,
    true,
  );
  const stale = await postFile(project, route(), "late-take", "image/png", png);
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "REVISION_CONFLICT");
  store.undo();
  assert.equal(
    store.get().nodes.find((node) => node.id === saved.node.id).data.stale,
    false,
  );
  store.undo();
  assert.equal(store.get().nodes.length, 1);
  assert.equal(store.get().edges.length, 0);
  store.redo();
  assert.deepEqual(
    store.get().nodes.find((node) => node.id === saved.node.id).data
      .directorOutput,
    saved.node.data.directorOutput,
  );
});

test("invalid uploads and misdirected captures leave the canvas, files and asset table intact", async (t) => {
  const { project, store, dir, service } = await fixture(t);
  const { scene, route } = stage(store);
  const elsewhere = service.openProject(path.join(dir, "other"));
  const original = store.get(),
    history = store.history();
  const png = await image().png().toBuffer();
  const jpeg = await image().jpeg().toBuffer();
  const malformed = Buffer.from("not an image");
  for (const [target, url, mime, bytes, status] of [
    [project, route({ revision: scene.revision + 1 }), "image/png", png, 409],
    [project, route({ shotId: "missing" }), "image/png", png, 404],
    [project, route({ frame: 25 }), "image/png", png, 400],
    [project, route({ frame: 0 }), "image/jpeg", jpeg, 415],
    [project, route({ frame: 0 }), "image/png", jpeg, 400],
    [project, "/api/media/nodes?name=broken.png", "image/png", malformed, 400],
    [
      { ...project, token: elsewhere.token },
      route({ frame: 0 }),
      "image/png",
      png,
      403,
    ],
    [elsewhere, route({ frame: 0 }), "image/png", png, 404],
  ]) {
    const response = await postFile(target, url, "invalid", mime, bytes);
    assert.equal(
      response.status,
      status,
      JSON.stringify(await response.json()),
    );
  }
  assert.deepEqual(store.get(), original);
  assert.deepEqual(store.history(), history);
  assert.deepEqual(store.assets(), []);
  assert.deepEqual(await readdir(path.join(project.project, "assets")), []);
  assert.deepEqual(
    service.projects.get(elsewhere.id).service.store.assets(),
    [],
  );
});
