// Run after npm run build. Exercises the built UI on an isolated, local project.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { browserPath } from "../src/director-render.js";
import { serveShared } from "../src/server.js";
import {
  createDefaultDirectorProject,
  createDirectorElement,
} from "../src/director-default.js";

const dir = await mkdtemp(path.join(os.tmpdir(), "drama-theme-"));
const previews = process.env.THEME_PREVIEW_DIR;
const desktop = { width: 1366, height: 860 };
const errors = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const synced = (page) => page.locator('.connection[title="已同步"]').waitFor();
const theme = (page, value) =>
  page
    .locator('html[data-theme="' + value + '"]')
    .waitFor({ state: "attached" });
async function preview(page, name) {
  if (previews) {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: path.join(previews, "theme-" + name + ".png"),
    });
  }
}

async function checkHeader(page, selector, name) {
  const header = page.locator(selector);
  for (const width of [320, 375, 520, 691, 800, 901, 1024, 1201, 1366]) {
    await page.setViewportSize({ width, height: desktop.height });
    const overflow = await header.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    assert.ok(
      overflow <= 0,
      name + " overflows by " + overflow + "px at " + width,
    );
    const controls = header.locator(
      ".theme-options:visible, .theme-compact:visible",
    );
    assert.equal(await controls.count(), 1);
    if (width === 375) await preview(page, name + "-mobile");
  }
}

let service, browser;
try {
  service = await serveShared(0, {
    runtimeDir: path.join(dir, "runtime"),
    restore: false,
  });
  const project = service.openProject(path.join(dir, "canvas"));
  const { store } = service.projects.get(project.id).service;
  browser = await chromium.launch({
    executablePath: browserPath(process.env.CHROME_PATH),
    args: ["--enable-unsafe-swiftshader"],
    headless: true,
  });
  const context = await browser.newContext({
    viewport: desktop,
    colorScheme: "light",
  });
  context.setDefaultTimeout(15000);
  context.on("weberror", (event) => errors.push(event.error().message));
  const page = await context.newPage();
  await page.goto(project.url + "/");
  await synced(page);
  await theme(page, "dark");
  await preview(page, "empty-dark");
  await button(page, "浅色模式").press("Enter");
  await theme(page, "light");
  await preview(page, "empty-light");
  await page.close();

  const nodes = [
    ["stage", "director", "街角 · 跑步预演"],
    ["frame", "image", "定格画面"],
    ["pose", "pose", "转身动作"],
    ["clip", "video", "镜头 01"],
  ];
  store.apply({
    operations: [
      ...nodes.map(([id, type, title], i) => ({
        op: "node.create",
        node: {
          id,
          type,
          data: { title },
          position: { x: (i % 2) * 430, y: Math.floor(i / 2) * 280 },
          style: { width: 320, height: 210 },
        },
      })),
      { op: "edge.put", edge: { source: "stage", target: "frame" } },
      { op: "edge.put", edge: { source: "pose", target: "clip" } },
      { op: "generation.start", id: "clip", tool: "demo", prompt: "shot" },
    ],
  });
  const scene = createDefaultDirectorProject();
  scene.elements.push(createDirectorElement("actor", 0));
  store.saveDirectorScene("stage", {
    document: scene,
    revision: store.directorScene("stage").revision,
  });
  const revision = store.get().revision;
  const canvas = await context.newPage();
  await canvas.goto(project.url + "/");
  await synced(canvas);
  await theme(canvas, "light");
  await canvas.emulateMedia({ colorScheme: "dark" });
  await canvas.reload();
  await synced(canvas);
  await theme(canvas, "light");
  const light = button(canvas, "浅色模式");
  assert.equal(await light.getAttribute("aria-pressed"), "true");
  const edge = canvas.locator(".react-flow__edge-path").first();
  await edge.waitFor({ state: "attached" });
  assert.ok(
    await edge.evaluate(
      (el) => el.getTotalLength() > 0 && getComputedStyle(el).stroke !== "none",
    ),
  );
  await preview(canvas, "canvas-light");
  const workspace = canvas.locator(".flow-desk");
  const background = () =>
    workspace.evaluate((el) => getComputedStyle(el).backgroundColor);
  const lightColor = await background();
  await button(canvas, "跟随系统").click();
  await theme(canvas, "dark");
  assert.notEqual(await background(), lightColor);
  await preview(canvas, "canvas-dark");
  await canvas.emulateMedia({ colorScheme: "light" });
  await theme(canvas, "light");
  assert.equal(
    await button(canvas, "跟随系统").getAttribute("aria-pressed"),
    "true",
  );
  await checkHeader(canvas, ".canvas-header", "canvas");
  await canvas.setViewportSize({ width: 320, height: 720 });
  await canvas
    .getByLabel("界面主题", { exact: true })
    .filter({ visible: true })
    .selectOption("dark");
  await theme(canvas, "dark");
  await canvas.setViewportSize(desktop);
  await light.click();

  const taskPage = await context.newPage();
  const link = await canvas
    .getByRole("link", { name: "任务中心" })
    .getAttribute("href");
  await taskPage.goto(new URL(link, canvas.url()).href);
  await taskPage.locator(".settings-task").first().waitFor();
  await theme(taskPage, "light");
  await preview(taskPage, "settings");
  await checkHeader(taskPage, ".canvas-header", "settings");
  await button(taskPage, "深色模式").click();
  await theme(canvas, "dark");
  await taskPage.close();
  console.log("默认深色、刷新、键盘操作、跟随系统、窄屏和跨页切换通过");

  await button(canvas, "编辑姿态 转身动作").click();
  const pose = canvas.locator(".pose-camera-frame canvas");
  await pose.waitFor();
  const poseCanvas = await pose.elementHandle();
  await canvas.getByLabel("选择关节").selectOption({ index: 1 });
  const angle = canvas.getByLabel("X 轴角度");
  await angle.fill("18");
  await angle.press("Enter");
  await light.click();
  await theme(canvas, "light");
  assert.ok(await poseCanvas.evaluate((el) => el.isConnected));
  assert.equal(await angle.inputValue(), "18");
  assert.equal(
    await canvas.locator(".pose-status").getAttribute("data-dirty"),
    "true",
  );
  assert.equal(
    store.get().revision,
    revision,
    "theme must preserve unsaved edits",
  );
  await preview(canvas, "pose");
  await checkHeader(canvas, ".pose-header", "pose");
  await button(canvas, "重置关节").click();
  assert.equal(await angle.inputValue(), "0");
  await button(canvas, "保存并返回").click();
  await pose.waitFor({ state: "detached" });
  assert.equal(await light.getAttribute("aria-pressed"), "true");
  await button(canvas, "打开导演台 街角 · 跑步预演").click();
  const sceneCanvas = canvas.locator(".director-viewport canvas[tabindex]");
  await sceneCanvas.waitFor();
  const original = await sceneCanvas.elementHandle();
  await canvas.locator(".director-tree-row").first().click();
  await preview(canvas, "director-light");
  await button(canvas, "深色模式").click();
  await theme(canvas, "dark");
  assert.ok(await original.evaluate((el) => el.isConnected));
  await preview(canvas, "director-dark");
  await light.click();
  await button(canvas, "素材库").click();
  await canvas.locator(".director-library-popup").waitFor();
  await preview(canvas, "library");
  await button(canvas, "收起素材库").click();
  await checkHeader(canvas, ".director-topbar", "director");
  assert.equal(
    store.get().revision,
    revision,
    "theme must not edit the project",
  );
  assert.equal(
    await canvas.locator(".director-save-state").getAttribute("data-state"),
    "saved",
  );
  await canvas.close();

  const privatePage = await context.newPage();
  await privatePage.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage disabled", "SecurityError");
      },
    });
  });
  await privatePage.goto(project.url + "/");
  await synced(privatePage);
  await theme(privatePage, "dark");
  await button(privatePage, "浅色模式").click();
  await theme(privatePage, "light");
  assert.deepEqual(errors, []);
  console.log("姿态编辑器、导演台、工程版本和禁用浏览器存储时的切换通过");
} finally {
  await browser?.close();
  await service?.close();
  await rm(dir, { recursive: true, force: true });
}
