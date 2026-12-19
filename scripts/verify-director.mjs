// Run after npm run build. CHROME_PATH can override browser auto-detection.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { browserPath } from "../src/director-render.js";
import { serveShared } from "../src/server.js";

import {
  createDefaultDirectorProject,
  createDirectorElement,
  vec3,
} from "../src/director-default.js";

const dir = await mkdtemp(path.join(os.tmpdir(), "director-check-"));
let browser, service;
try {
  service = await serveShared(0, {
    runtimeDir: path.join(dir, "runtime"),
    restore: false,
  });
  const project = service.openProject(path.join(dir, "canvas"));
  const { store } = service.projects.get(project.id).service;
  store.apply({
    operations: [
      {
        op: "node.create",
        node: {
          id: "stage",
          type: "director",
          data: { title: "预演测试" },
          position: { x: 0, y: 0 },
          style: { width: 320, height: 210 },
        },
      },
    ],
  });
  const document = createDefaultDirectorProject();
  const actor = createDirectorElement("actor", 0);
  actor.transform.position = vec3();
  document.elements.push(actor);
  document.shots[0].durationSec = 0.5;
  store.saveDirectorScene("stage", {
    revision: store.directorScene("stage").revision,
    document,
  });
  browser = await chromium.launch({
    executablePath: browserPath(process.env.CHROME_PATH),
    headless: true,
    args: ["--enable-unsafe-swiftshader"],
  });
  const page = await browser.newPage({
    viewport: { width: 1366, height: 900 },
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text());
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  await page.route("**/favicon.ico", (route) => route.fulfill({ status: 204 }));
  await page.goto(project.url);
  await button("打开导演台 预演测试").click();
  await page.locator(".director-tree-row").waitFor();
  await page.locator(".director-shot-list button").first().click();
  await field("运镜曲线").selectOption("ease-in");
  await page.locator(".director-tree-row").first().click();
  await field("关键帧动作").selectOption("stand");
  await field("镜头时间线").press("End");
  await field("关键帧动作").selectOption("wave");
  await field("过渡帧数").fill("6");
  await page.keyboard.press("Control+s");
  await page.getByText(/已自动保存/).waitFor();
  const saved = store.directorScene("stage").document.shots[0];
  assert.equal(saved.cameraKeyframes[0].interpolation, "ease-in");
  assert.deepEqual(
    saved.poseKeys.map((k) => [k.frame, k.poseId, k.blendFrames]),
    [
      [0, "stand", 0],
      [11, "wave", 6],
    ],
  );
  await button("保存并返回").click();
  await button("打开导演台 预演测试").click();
  await page.locator(".director-pose-track div button").last().click();
  assert.equal(await field("关键帧动作").inputValue(), "wave");
  const track = page.locator(".director-pose-track");
  assert.ok(await track.evaluate((el) => el.scrollWidth <= el.clientWidth));
  if (process.env.STAGE_CHECK_IMAGE) {
    await button("机位视角").click();
    await page.locator(".director-pose-track div button").last().click();
    await page.waitForTimeout(1000);
    await field("关键帧动作").scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.STAGE_CHECK_IMAGE });
  }
  await button("播放预演").click();
  await button("播放预演").waitFor();
  async function output(pass, video = false) {
    await field("输出类型").selectOption(pass);
    const received = page.waitForResponse(
      (response) => response.url().includes("/director/outputs?"),
      { timeout: 60000 },
    );
    await button(video ? "预演生成视频节点" : "构图生成图片节点").click();
    const response = await received;
    const result = await response.json();
    assert.ok(response.ok(), JSON.stringify(result));
    assert.equal(
      result.node.data.directorOutput.pass,
      pass === "scene" ? undefined : pass,
    );
    return readFile(path.join(dir, "canvas", "assets", result.asset.file));
  }
  for (const pass of ["mask", "depth", "scene"]) {
    const bytes = await output(pass);
    const { data, info } = await sharp(bytes)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const colors = new Set(data);
    console.log(pass, info.width, info.height, colors.size);
    if (pass === "mask") {
      assert.ok(colors.has(255) && colors.has(0));
      assert.ok(data.filter((value) => value === 255).length > 1000);
      assert.ok(colors.size < 20);
    } else if (pass === "depth") {
      assert.ok(colors.size > 50);
      assert.ok(!data.some((v, i) => v !== data[i - (i % 3)]));
    } else {
      assert.ok(data.some((v, i) => v !== data[i - (i % 3)]));
      await button("浅色模式").click();
      const light = await sharp(await output("scene"))
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      assert.deepEqual(light.info, info);
      // Repeated WebGL draws can differ by one code value in isolated channels.
      let differences = 0;
      for (let i = 0; i < data.length; i++) {
        if (light.data[i] === data[i]) continue;
        assert.ok(
          Math.abs(light.data[i] - data[i]) <= 1,
          "rendered color shifted",
        );
        differences++;
      }
      assert.ok(
        differences < data.length / 10000,
        "theme affected scene output",
      );
      console.log(
        "深浅主题同帧对比",
        differences,
        "/",
        data.length,
        "个通道相差一级",
      );
      await button("深色模式").click();
    }
  }
  for (const pass of ["mask", "depth"]) {
    const video = await output(pass, true);
    assert.equal(video.subarray(0, 4).toString("hex"), "1a45dfa3");
  }
  await button("保存并返回").click();
  await button("打开导演台 预演测试").waitFor();
  const tip = page.getByRole("complementary", { name: "支持幕间" });
  await tip.waitFor();
  assert.equal(
    await tip.locator("a").getAttribute("href"),
    "https://github.com/zhangtuo723/drama-canvas",
  );
  await button("关闭，不再提示").click();
  assert.equal(await tip.count(), 0);
  const savedScene = store.directorScene("stage");
  const shot = savedScene.document.shots[0];
  shot.durationSec = 3;
  shot.actorTracks = [
    {
      id: "vertical",
      elementId: actor.id,
      startFrame: 24,
      endFrame: 38,
      motion: "jump",
      points: [vec3(), vec3()],
      interpolation: "linear",
      orientToPath: true,
    },
  ];
  store.saveDirectorScene("stage", savedScene);
  await page.reload();
  await button("打开导演台 预演测试").click();
  assert.equal(await field("路径动作").inputValue(), "jump");
  assert.ok(
    await field("路径动作").locator('option[value="run"]').isDisabled(),
  );
  const landing = field("落地帧");
  await landing.selectText();
  await landing.pressSequentially("40");
  await landing.press("Enter");
  assert.equal(await field("落地帧").inputValue(), "40");
  await output("scene");
  await button("保存并返回").click();
  await button("打开导演台 预演测试").waitFor();
  assert.equal(
    store.directorScene("stage").document.shots[0].actorTracks[0].endFrame,
    40,
  );
  assert.equal(await tip.count(), 0);
  assert.deepEqual(errors, []);
  console.log("动作、运镜、场景重开、PNG 和 WebM 输出通过");
} finally {
  await browser?.close();
  await service?.close();
  await rm(dir, { recursive: true, force: true });
}
