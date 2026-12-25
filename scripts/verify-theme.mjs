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
      {
        op: "generation.start",
        id: "clip",
        tool: "预演示例",
        prompt: "中景跟拍，人物在街角停下，回头望向身后。",
      },
    ],
  });
  const scene = createDefaultDirectorProject();
  scene.elements.push(createDirectorElement("actor", 0));
  store.saveDirectorScene("stage", {
    document: scene,
    revision: store.directorScene("stage").revision,
  });
  store.apply({
    operations: [
      {
        op: "generation.start",
        id: "frame",
        tool: "预演示例",
        prompt: "街角定格，突出人物动作。",
      },
      { op: "generation.fail", id: "frame", error: "等待渲染结果超时" },
    ],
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
  const grid = () =>
    canvas.locator(".react-flow__background pattern").evaluate((pattern) => ({
      gap: pattern.width.baseVal.value,
      diameter: pattern.querySelector("circle").r.baseVal.value * 2,
    }));
  const lightGrid = await grid();
  assert.ok(lightGrid.diameter >= 1.5 && lightGrid.gap >= 16);
  const workspace = canvas.locator(".flow-desk");
  const background = () =>
    workspace.evaluate((el) => getComputedStyle(el).backgroundColor);
  const lightColor = await background();
  const frame = canvas.locator('[data-id="frame"]');
  const caption = frame.locator(".media-node-name");
  const frameBody = frame.locator(".media-node-preview");
  const captionBox = await caption.boundingBox();
  const bodyBox = await frameBody.boundingBox();
  assert.ok(captionBox.y + captionBox.height < bodyBox.y);
  assert.ok(captionBox.width < bodyBox.width);
  const captionFill = () =>
    caption.evaluate((el) => getComputedStyle(el).backgroundColor);
  const transparent = await captionFill();
  assert.equal(transparent, "rgba(0, 0, 0, 0)");
  await caption.hover();
  await canvas.waitForFunction(
    (el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)",
    await caption.elementHandle(),
  );
  assert.equal(
    await frameBody.evaluate((el) => getComputedStyle(el).outlineStyle),
    "solid",
  );
  assert.deepEqual(await caption.boundingBox(), captionBox);
  assert.deepEqual(await frameBody.boundingBox(), bodyBox);
  await preview(canvas, "caption-hover");
  const beams = canvas.locator(".wire-beam");
  assert.equal(await beams.count(), 0);
  await caption.click();
  await canvas.mouse.move(4, 100);
  await canvas.locator('[data-id="frame"].selected').waitFor();
  assert.ok(
    await frameBody.evaluate((el) => {
      const style = getComputedStyle(el);
      return style.outlineWidth === "1px" && style.boxShadow !== "none";
    }),
    "选中时保留细边框和投影",
  );
  const core = beams.locator(".wire-core");
  await core.waitFor({ state: "attached" });
  assert.equal(
    await core.evaluate((el) => getComputedStyle(el).pointerEvents),
    "none",
  );
  assert.deepEqual(
    await core.evaluate((el) =>
      el
        .getAnimations()[0]
        .effect.getKeyframes()
        .map((frame) => parseFloat(frame.strokeDashoffset)),
    ),
    [6, -118],
  );
  assert.equal(await beams.count(), 1);
  assert.equal(
    await core.getAttribute("d"),
    await canvas
      .locator(".path-active .react-flow__edge-path")
      .getAttribute("d"),
  );
  await canvas.waitForFunction(() => {
    const el = document.querySelector(".wire-core");
    const style = getComputedStyle(el);
    const offset = parseFloat(style.strokeDashoffset);
    return offset < -35 && offset > -60;
  });
  await preview(canvas, "input-beam");
  await canvas.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await beams.evaluate((el) => getComputedStyle(el).display),
    "none",
  );
  await canvas.emulateMedia({ reducedMotion: "no-preference" });
  await canvas.mouse.click(4, 100);
  await beams.waitFor({ state: "detached" });
  await button(canvas, "跟随系统").click();
  await theme(canvas, "dark");
  assert.notEqual(await background(), lightColor);
  await preview(canvas, "canvas-dark");
  await canvas.locator(".task-summary").click();
  await canvas.getByLabel("筛选状态").selectOption("failed");
  assert.equal(
    await canvas
      .locator(".cn-node")
      .innerText()
      .then((t) => t.includes("定格画面")),
    true,
  );
  await canvas.getByLabel("筛选状态").selectOption("running");
  assert.equal(await canvas.locator(".cn-node").count(), 1);
  await canvas.getByLabel("筛选类型").selectOption("image");
  await canvas.getByText("没有匹配的节点").waitFor();
  await canvas.getByLabel("筛选类型").selectOption("video");
  await canvas.locator('[data-id="clip"] .node-task').click();
  await canvas
    .locator(".cn-inspector")
    .getByText(/中景跟拍/)
    .waitFor();
  assert.equal(await canvas.locator(".path-active").count(), 1);
  assert.equal(await canvas.locator(".node-muted").count(), 2);
  await canvas.keyboard.press("m");
  await canvas.locator(".react-flow__minimap").waitFor();
  await button(canvas, "查看全部").click();
  await canvas.waitForTimeout(350);
  const mapBox = await canvas.locator(".react-flow__minimap").boundingBox();
  const clipBox = await canvas.locator('[data-id="clip"]').boundingBox();
  assert.ok(
    clipBox.y + clipBox.height < mapBox.y,
    "查看全部时小地图应避开画面",
  );
  await preview(canvas, "canvas-focus");
  await canvas.keyboard.press("Shift+f");
  await button(canvas, "退出沉浸模式").waitFor();
  assert.equal(await canvas.locator(".canvas-header").isVisible(), false);
  await canvas.keyboard.press("Escape");
  await button(canvas, "节点导航").click();
  await canvas.locator(".cn-relations button").click();
  await canvas.locator('.react-flow__node.selected[data-id="pose"]').waitFor();
  assert.equal(await beams.count(), 0, "仅有输出的节点不应出现光束");
  await canvas.locator(".cn-relations button").click();
  await canvas.locator('.react-flow__node.selected[data-id="clip"]').waitFor();
  assert.equal(await beams.count(), 1, "直接输入应显示光束");
  await button(canvas, "收起节点导航").click();
  await button(canvas, "小地图").click();
  await canvas.keyboard.press("Shift+/");
  await canvas.getByRole("dialog", { name: "画布快捷键" }).waitFor();
  await canvas.keyboard.press("Escape");
  await canvas
    .locator('[data-id="clip"] .media-node-name')
    .click({ button: "right" });
  await canvas.locator(".node-context").waitFor();
  await canvas.keyboard.press("Escape");
  await canvas.locator(".node-context").waitFor({ state: "detached" });
  for (let i = 0; i < 6; i++) {
    if (await button(canvas, "缩小").isDisabled()) break;
    await button(canvas, "缩小").click();
    await canvas.waitForTimeout(220);
  }
  await canvas.locator('[data-density="overview"]').waitFor();
  assert.equal(await canvas.locator(".zoom-value").innerText(), "50%");
  assert.ok(await button(canvas, "缩小").isDisabled());
  const overviewGrid = await grid();
  assert.ok(overviewGrid.gap >= 16 && overviewGrid.gap <= 35);
  assert.ok(Math.abs(overviewGrid.diameter - lightGrid.diameter) < 0.01);
  await preview(canvas, "grid-overview");
  const clipTitle = canvas.locator('[data-id="clip"] .media-node-name strong');
  const titleBox = await clipTitle.boundingBox();
  const overviewClip = await canvas.locator('[data-id="clip"]').boundingBox();
  assert.ok(Math.abs(titleBox.height - (16 * overviewClip.width) / 320) < 0.1);
  await clipTitle.hover();
  await button(canvas, "素材版本 镜头 01").click({ trial: true });
  assert.deepEqual(await clipTitle.boundingBox(), titleBox);
  await canvas.keyboard.press("/");
  await canvas.waitForFunction(() => document.activeElement?.type === "search");
  const search = canvas.getByRole("searchbox");
  await search.fill("转身动作");
  await search.press("Enter");
  await canvas.locator('.react-flow__node.selected[data-id="pose"]').waitFor();
  await canvas.keyboard.press("Escape");
  assert.equal(await search.inputValue(), "");
  await canvas.keyboard.press("Escape");
  await canvas.locator(".canvas-navigator").waitFor({ state: "detached" });
  await canvas.waitForTimeout(350);
  await canvas.keyboard.press("r");
  await canvas.waitForTimeout(350);
  const relatedBox = await canvas.locator('[data-id="clip"]').boundingBox();
  assert.ok(relatedBox.x + relatedBox.width <= desktop.width);
  assert.equal(await canvas.locator(".react-flow__node.selected").count(), 1);
  await button(canvas, "查看全部").click();
  await canvas.waitForTimeout(350);
  assert.equal(store.get().revision, revision);
  console.log("任务筛选、依赖聚焦、小地图、沉浸模式、快捷键、右键和缩放通过");
  await canvas.emulateMedia({ colorScheme: "light" });
  await theme(canvas, "light");
  await canvas.mouse.move(4, 100);
  const selectedCard = canvas.locator(
    ".react-flow__node.selected .media-node-preview",
  );
  const activeLink = canvas.locator(".path-active .react-flow__edge-path");
  assert.equal(
    await selectedCard.evaluate((el) => getComputedStyle(el).outlineColor),
    await activeLink.evaluate((el) => getComputedStyle(el).stroke),
    "浅色画布的选框和关联线应使用同一个高亮色",
  );
  await canvas.waitForFunction(() => {
    const card = document.querySelector(".node-muted");
    if (!card) return false;
    const preview = card.querySelector(".media-node-preview");
    return (
      getComputedStyle(card).opacity === "1" &&
      Number(getComputedStyle(preview).opacity) >= 0.75 &&
      Number(getComputedStyle(preview).opacity) < 1
    );
  });
  await preview(canvas, "light-focus");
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
