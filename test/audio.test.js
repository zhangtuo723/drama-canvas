import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { Store } from "../src/store.js";
import { serve } from "../src/server.js";

const fixture = (name) =>
  fileURLToPath(new URL("./fixtures/audio/" + name, import.meta.url));
const exec = promisify(execFile);

test("CLI imports audio, infers types, filters, serves ranges and updates existing nodes", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-audio-cli-"));
  const service = await serve(dir, 0);
  const run = async (...args) =>
    JSON.parse(
      (
        await exec(
          process.execPath,
          [path.resolve("src/cli.js"), "--project", dir, ...args],
          { windowsHide: true },
        )
      ).stdout,
    );
  try {
    const { node } = await run(
      "node",
      "add",
      "--file",
      fixture("tone.wav"),
      "--id",
      "voice",
    );
    assert.equal(node.type, "audio");
    assert.equal(node.style.height, 136);
    assert.equal((await run("inspect", "--type", "audio")).total, 1);
    const { asset } = await run("node", "get", "voice");
    assert.equal(asset.duration, 0.2);
    const range = await fetch(service.url + asset.url, {
      headers: { Range: "bytes=0-11" },
    });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get("content-type"), "audio/wav");
    assert.equal((await range.arrayBuffer()).byteLength, 12);
    assert.ok(range.headers.get("content-range").startsWith("bytes 0-11/"));
    const attached = await run("node", "add", "--asset", asset.id);
    assert.equal(attached.node.type, "audio");
    const placeholder = await run(
      "node",
      "add",
      "--type",
      "audio",
      "--id",
      "generated",
    );
    assert.equal(placeholder.node.data.title, "音频");
    const started = await run(
      "generation",
      "start",
      "generated",
      "--tool",
      "test-tts",
      "--prompt",
      "你好",
    );
    await run(
      "generation",
      "complete",
      "generated",
      "--generation-id",
      started.node.data.generation.id,
      "--file",
      fixture("tone.mp3"),
    );
    assert.equal(
      (await run("node", "get", "generated")).asset.mime,
      "audio/mpeg",
    );
    await run("node", "add", "--id", "convert", "--type", "image");
    await run("node", "update", "convert", "--file", fixture("tone.flac"));
    assert.equal((await run("node", "get", "convert")).node.type, "audio");
    assert.equal((await run("inspect", "--type", "audio")).total, 4);
    await run("node", "delete", "convert");
    assert.equal((await run("inspect", "--type", "audio")).total, 3);
  } finally {
    service.close();
    await new Promise((resolve) => service.server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test("audio participates in generation dependencies, stale propagation, history and persistence", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-audio-store-"));
  let store = new Store(dir);
  const apply = (...operations) => store.apply({ operations });
  try {
    const wav = await store.import(fixture("tone.wav"));
    const mp3 = await store.import(fixture("tone.mp3"));
    apply(
      ...[
        {
          id: "voice",
          type: "audio",
          data: { title: "配音", assetId: wav.id },
        },
        { id: "sound", type: "audio", data: { title: "生成音效" } },
        { id: "movie", type: "video", data: { title: "参考音轨的视频" } },
      ].map((node) => ({
        op: "node.create",
        node: { ...node, position: { x: 0, y: 0 } },
      })),
    );
    apply({ op: "node.inputs", id: "sound", inputs: ["voice"] });
    apply({
      op: "generation.start",
      id: "sound",
      tool: "test-audio",
      prompt: "音频参考",
    });
    const generation = store.get().nodes.find((node) => node.id === "sound")
      .data.generation;
    assert.equal(generation.inputs[0].assetId, wav.id);
    apply({
      op: "generation.complete",
      id: "sound",
      generationId: generation.id,
      assetId: mp3.id,
    });
    apply({ op: "node.inputs", id: "movie", inputs: ["sound"] });
    apply({
      op: "generation.start",
      id: "movie",
      tool: "test-video",
      prompt: "以音频为参考",
    });
    assert.equal(
      store.get().nodes.find((node) => node.id === "movie").data.generation
        .inputs[0].assetId,
      mp3.id,
    );
    assert.throws(
      () => apply({ op: "node.patch", id: "voice", patch: { type: "image" } }),
      { code: "ASSET_TYPE_MISMATCH" },
    );
    apply({ op: "node.patch", id: "voice", patch: { assetId: mp3.id } });
    assert.equal(
      store.get().nodes.find((node) => node.id === "sound").data.stale,
      true,
    );
    store.travel("undo");
    assert.equal(
      store.get().nodes.find((node) => node.id === "sound").data.stale,
      false,
    );
    store.travel("redo");
    const saved = store.get();
    store.close();
    store = new Store(dir);
    assert.deepEqual(store.get(), saved);
    assert.equal(
      store.assets().find((asset) => asset.id === wav.id).sampleRate,
      48000,
    );
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});
