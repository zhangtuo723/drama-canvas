import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import express from "express";
import { request as httpRequest } from "node:http";
import { serve, serveShared } from "../src/server.js";
import { readEndpoint, request } from "../src/service-client.js";

test("IPv4 remains usable when the operating system cannot bind IPv6", async (t) => {
  const original = express.application.listen;
  t.mock.method(express.application, "listen", function (options, ...args) {
    if (options.host === "::")
      throw Object.assign(new Error("IPv6 unavailable"), {
        code: "EAFNOSUPPORT",
      });
    return original.call(this, options, ...args);
  });
  const dir = mkdtempSync(path.join(os.tmpdir(), "canvas-ipv4-fallback-"));
  const service = await serve(dir, 0);
  t.after(async () => {
    service.close();
    service.server.closeAllConnections();
    await new Promise((resolve) => service.server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(service.server.address().family, "IPv4");
  assert.equal((await fetch(service.url + "/api/health")).status, 200);
});

test("IPv6 serves the viewer, media, SSE and edits alongside IPv4", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "canvas-ipv6-"));
  const service = await serve(dir, 0);
  t.after(async () => {
    service.close();
    service.server.closeAllConnections();
    await new Promise((resolve) => service.server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  if (service.server.address().family !== "IPv6")
    return t.skip("IPv6 unavailable on this system");
  const ipv6 = `http://[::1]:${service.server.address().port}`;
  const html = await (await fetch(ipv6)).text();
  assert.match(html, /<div id="root">/);
  const script = html.match(/src="([^"]+\.js)"/)[1];
  assert.equal((await fetch(ipv6 + script)).status, 200);
  const { token } = await (await fetch(ipv6 + "/api/session")).json();
  const headers = {
    "Content-Type": "application/json",
    "X-Canvas-Token": token,
    Origin: ipv6,
  };
  const file = path.join(dir, "image.png");
  writeFileSync(
    file,
    await sharp({
      create: { width: 8, height: 8, channels: 3, background: "green" },
    })
      .png()
      .toBuffer(),
  );
  const imported = await fetch(ipv6 + "/api/import", {
    method: "POST",
    headers,
    body: JSON.stringify({ path: file }),
  });
  assert.equal(imported.status, 200);
  const asset = await imported.json();
  assert.equal((await fetch(ipv6 + asset.thumbnailUrl)).status, 200);
  assert.equal(
    (await fetch(ipv6 + asset.url, { headers: { Range: "bytes=0-7" } })).status,
    206,
  );
  const controller = new AbortController();
  const events = await fetch(ipv6 + "/api/events", {
    signal: controller.signal,
  });
  const reader = events.body.getReader();
  t.after(() => controller.abort());
  await reader.read();
  const response = await fetch(ipv6 + "/api/operations", {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          op: "node.create",
          node: {
            id: "ipv6-image",
            type: "image",
            position: { x: 0, y: 0 },
            data: { title: "IPv6", assetId: asset.id },
          },
        },
      ],
    }),
  });
  assert.equal(response.status, 200);
  assert.match(
    new TextDecoder().decode((await reader.read()).value),
    /"revision":1/,
  );
  controller.abort();
  const state = await (await fetch(service.url + "/api/state")).json();
  assert.equal(state.nodes[0].id, "ipv6-image");
  // Literal external IPv6/IPv4 Host headers use the same routes and access rules.
  for (const host of ["[2001:db8::42]:4317", "192.0.2.42:4317"])
    assert.equal(
      await new Promise((resolve, reject) => {
        httpRequest(
          ipv6 + "/api/state",
          { headers: { Host: host, Origin: `http://${host}` } },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          },
        )
          .on("error", reject)
          .end();
      }),
      200,
    );
  writeFileSync(
    path.join(dir, ".server.json"),
    JSON.stringify({ url: ipv6, token }),
  );
  const ep = readEndpoint(path.join(dir, ".server.json"));
  assert.equal((await request(ep, "/api/state")).nodes[0].id, "ipv6-image");
});

test("shared project URLs and media prefixes work over IPv6", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "canvas-shared-ipv6-"));
  const service = await serveShared(0, {
    runtimeDir: path.join(dir, "runtime"),
    restore: false,
  });
  t.after(async () => {
    await service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  if (service.server.address().family !== "IPv6")
    return t.skip("IPv6 unavailable on this system");
  const project = service.openProject(path.join(dir, "project"));
  const base = `http://[::1]:${service.server.address().port}`;
  const projectUrl = base + new URL(project.url).pathname;
  assert.equal((await fetch(projectUrl + "/")).status, 200);
  assert.equal(
    (await (await fetch(base + "/api/projects")).json()).projects[0].id,
    project.id,
  );
  assert.equal(
    (await (await fetch(projectUrl + "/api/health")).json()).id,
    project.id,
  );
  const file = path.join(dir, "image.png");
  writeFileSync(
    file,
    await sharp({
      create: { width: 8, height: 8, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer(),
  );
  const { token } = await (await fetch(projectUrl + "/api/session")).json();
  const response = await fetch(projectUrl + "/api/import", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Canvas-Token": token,
      Origin: base,
    },
    body: JSON.stringify({ path: file }),
  });
  assert.equal(response.status, 200);
  const asset = await response.json();
  assert.ok(asset.url.startsWith(`/p/${project.id}/assets/`));
  assert.equal((await fetch(base + asset.url)).status, 200);
  assert.equal((await fetch(base + asset.thumbnailUrl)).status, 200);
});
