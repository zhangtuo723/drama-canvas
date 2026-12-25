// Run after npm run build. CHROME_PATH can override browser auto-detection.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { browserPath } from "../src/director-render.js";
import { serveShared } from "../src/server.js";

async function verify(page, url, store) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(8000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const synced = () => page.locator('.connection[title="已同步"]').waitFor();
  const node = (id) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const title = page.getByRole("textbox", { name: "分组名称" });

  async function drag(from, to, destination) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    // Wait for React Flow to highlight the intended drop target before release.
    if (destination) {
      await node(destination)
        .locator(".react-flow__handle.connectingto.valid")
        .waitFor();
    }
    await page.mouse.up();
  }
  async function center(locator) {
    await locator.click({ trial: true });
    const box = await locator.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  async function save(action, endpoint = "/api/operations") {
    const [response] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().split("?")[0] === url + endpoint &&
          res.request().method() === "POST",
      ),
      action(),
    ]);
    assert.ok(response.ok(), await response.text());
    await synced();
    return store.get();
  }

  await page.goto(url + "/");
  await synced();
  const help = button("帮助与反馈");
  const panel = page.getByRole("navigation", { name: "帮助与反馈" });
  const { telegram } = JSON.parse(
    await readFile(
      new URL("../site/_data/community.json", import.meta.url),
      "utf8",
    ),
  );
  const telegramLink = panel.getByRole("link", {
    name: "加入 Telegram 交流群",
  });
  const originalViewport = page.viewportSize();
  for (const width of [320, 375, 691, 1366]) {
    await page.setViewportSize({ width, height: 740 });
    await help.click();
    await panel.waitFor();
    const box = await panel.boundingBox();
    assert.ok(
      box.x >= 0 && box.x + box.width <= width,
      "help panel fits " + width,
    );
    assert.ok(
      await page
        .locator(".canvas-header")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      "header fits " + width,
    );
    assert.equal(
      await panel.locator('a[target="_blank"][rel~="noreferrer"]').count(),
      await panel.locator("a").count(),
    );
    assert.equal(
      await panel.locator('a[href*="/issues/new?template="]').count(),
      3,
    );
    assert.equal(await telegramLink.count(), telegram ? 1 : 0);
    if (telegram) {
      assert.equal(await telegramLink.getAttribute("href"), telegram);
      await telegramLink.click({ trial: true });
    }
    await page.keyboard.press("Escape");
    assert.equal(await panel.count(), 0);
    assert.ok(await help.evaluate((el) => el === document.activeElement));
  }
  await page.setViewportSize(originalViewport);
  await help.click();
  assert.equal(await page.locator(".canvas-header .app-brand").count(), 0);
  await page.locator(".canvas-header .project-crumb h1").click();
  assert.equal(await panel.count(), 0);
  const card = node("a");
  const proportions = () =>
    card.evaluate((el) => {
      const width = el.getBoundingClientRect().width;
      return [
        ".media-node-heading",
        ".media-node-kind svg",
        ".media-node-name strong",
        ".media-node-add",
        ".media-node-add svg",
      ].map((selector) => {
        const box = el.querySelector(selector).getBoundingClientRect();
        return box.height / width;
      });
    });
  await button("恢复到 100%").click();
  await page.waitForTimeout(250);
  const atFullSize = await proportions();
  for (let step = 1; step <= 4; step++) {
    await button("缩小").click();
    await page.waitForTimeout(250);
    if (step === 2 || step === 4) {
      const scaled = await proportions();
      assert.ok(
        scaled.every(
          (value, i) => value > 0 && Math.abs(value - atFullSize[i]) < 0.001,
        ),
        "卡片标题、图标和添加按钮应与节点等比例缩小",
      );
    }
  }
  assert.equal(await page.locator(".zoom-value").innerText(), "50%");
  assert.ok(await button("缩小").isDisabled());
  await page.reload();
  await synced();
  console.log("帮助菜单、反馈链接、键盘和窄屏已通过");
  // Resolve handles at drag time, after the reloaded canvas fits the viewport.
  const source = node("a").locator(".react-flow__handle.source");
  const target = node("b").locator(".react-flow__handle.target");
  const linked = await save(() => source.dragTo(target, { steps: 12 }));
  assert.deepEqual(
    linked.edges.map(({ source, target }) => [source, target]),
    [["a", "b"]],
  );
  const edge = page.locator(".react-flow__edge");
  await edge.waitFor({ state: "attached" });
  const third = await center(node("c").locator(".react-flow__handle.target"));
  const rewire = await save(async () =>
    drag(
      await center(edge.locator(".react-flow__edgeupdater-target")),
      third,
      "c",
    ),
  );
  assert.deepEqual(
    rewire.edges.map((e) => [e.source, e.target]),
    [["a", "c"]],
  );
  assert.equal(rewire.revision, linked.revision + 1);
  const rewound = await save(() => button("撤销").click(), "/api/history/undo");
  assert.deepEqual(rewound.edges, linked.edges);
  // The fixtures are horizontally aligned, so the midpoint is on the path.
  const start = await center(source);
  const end = await center(target);
  await page.mouse.click((start.x + end.x) / 2, start.y);
  const unlinked = await save(() => page.keyboard.press("Delete"));
  assert.equal(unlinked.edges.length, 0);
  assert.equal(unlinked.nodes.length, 3);
  await edge.waitFor({ state: "detached" });
  console.log("连线创建、改接、撤销和删除已通过");

  const first = await node("a").boundingBox();
  const last = await node("b").boundingBox();
  await drag(
    { x: first.x - 20, y: first.y - 20 },
    { x: last.x + last.width + 20, y: last.y + last.height + 20 },
  );
  await button("创建分组").click();
  await title.fill("站台");
  const created = await save(() => title.press("Enter"));
  const group = created.nodes[0].data.group;
  assert.equal(group.title, "站台");
  assert.deepEqual(created.nodes[1].data.group, group);
  assert.equal(created.nodes[2].data.group, undefined);
  await button("重命名").click();
  await title.fill("夜景");
  const renamed = await save(() => button("保存").click());
  for (const item of renamed.nodes.slice(0, 2))
    assert.deepEqual(item.data.group, { ...group, title: "夜景" });

  await page.reload();
  await synced();
  const label = await center(button("选中分组 夜景"));
  const moved = await save(() =>
    drag(label, { x: label.x + 75, y: label.y + 45 }),
  );
  assert.equal(moved.revision, renamed.revision + 1, "整体移动应仅提交一次");
  for (const axis of ["x", "y"]) {
    const [a, b] = moved.nodes.map(
      (item, index) =>
        item.position[axis] - renamed.nodes[index].position[axis],
    );
    assert.ok(a > 0 && Math.abs(a - b) < 0.001, "成员间距应保持不变");
  }
  const dissolved = await save(() => button("解散分组").click());
  assert.ok(dissolved.nodes.every((item) => !item.data.group));
  await button("选中分组 夜景").waitFor({ state: "hidden" });
  const restored = await save(
    () => button("撤销").click(),
    "/api/history/undo",
  );
  assert.deepEqual(restored.nodes, moved.nodes);
  await button("选中分组 夜景").waitFor();
  await button("选中分组 夜景").click();
  const arranged = await save(() => button("排列选中").click());
  assert.equal(
    arranged.nodes[1].position.x - arranged.nodes[0].position.x,
    400,
  );
  assert.deepEqual(arranged.nodes[2], created.nodes[2]);
  console.log("框选分组、重命名、刷新、整体移动、解散和撤销已通过");

  async function attach(background) {
    const buffer = await sharp({
      create: { width: 24, height: 16, channels: 3, background },
    })
      .png()
      .toBuffer();
    const state = await save(
      () =>
        node("a")
          .locator('input[type="file"]')
          .setInputFiles({
            name: background + ".png",
            mimeType: "image/png",
            buffer,
          }),
      "/api/nodes/a/media",
    );
    return state.nodes[0].data.assetId;
  }
  const original = await attach("red");
  const replacement = await attach("blue");
  assert.notEqual(original, replacement);
  await node("a").locator(".media-node-name").hover();
  await button("素材版本 图片 a").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("对比版本", { exact: true }).waitFor();
  assert.equal(await dialog.locator(".version-stage img").count(), 2);
  const switched = await save(
    () => button("使用对比版本").click(),
    "/api/nodes/a/versions/restore",
  );
  await dialog.waitFor({ state: "hidden" });
  assert.equal(switched.nodes[0].data.assetId, original);
  assert.deepEqual(switched.nodes[0].data.group, renamed.nodes[0].data.group);
  const reverted = await save(
    () => button("撤销").click(),
    "/api/history/undo",
  );
  assert.equal(reverted.nodes[0].data.assetId, replacement);
  assert.deepEqual(errors, []);
  console.log("上传和替换素材、版本对比、恢复和撤销已通过");

  // Record fixtures locally. No model, external service or system clipboard.
  store.apply({
    operations: [
      { op: "generation.record", id: "a", tool: "demo", prompt: "image" },
      { op: "generation.start", id: "b", tool: "demo", prompt: "clip" },
    ],
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.testClipboard = text;
        },
      },
    });
  });
  await page.getByRole("link", { name: "任务中心" }).click();
  const tasks = page.locator(".settings-task");
  await tasks.nth(1).waitFor();
  await page.getByRole("button", { name: /生成中/ }).click();
  assert.equal(await tasks.count(), 1);
  await button("复制清单").click();
  await page.getByText("已复制 1 项任务引用").waitFor();
  const refs = JSON.parse(await page.evaluate(() => window.testClipboard));
  assert.deepEqual(
    refs.tasks.map((item) => item.nodeId),
    ["b"],
  );
  await page.getByRole("button", { name: /全部/ }).click();
  await page.getByRole("searchbox").fill("图片 a");
  assert.equal(await tasks.count(), 1);
  await page.setViewportSize({ width: 375, height: 780 });
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.getByRole("link", { name: "查看画布" }).click();
  await synced();
  assert.equal(new URL(page.url()).searchParams.get("node"), "a");
  assert.deepEqual(errors, []);
  console.log("任务中心筛选、复制、窄屏和定位已通过");

  // A previous selection must not disconnect a link when deleting another node.
  store.apply({
    operations: [{ op: "edge.put", edge: { source: "a", target: "b" } }],
  });
  await page.setViewportSize(originalViewport);
  await page.goto(url + "/");
  await synced();
  const unlink = page.locator(".unlink-action");
  async function selectLink() {
    // The earlier drag test covers hit testing. Target the SVG here because
    // fitting differently sized media cards changes the curve on reload.
    await edge.locator(".react-flow__edge-interaction").dispatchEvent("click");
    await unlink.waitFor();
  }
  await selectLink();
  await button("选中分组 夜景").click();
  await button("解散分组").waitFor();
  await unlink.waitFor({ state: "hidden" });
  await selectLink();
  await node("a")
    .locator(".media-node-name")
    .click({ modifiers: ["ControlOrMeta"] });
  await button("选中整组").waitFor();
  await unlink.waitFor();
  await button("选中整组").click();
  await unlink.waitFor({ state: "hidden" });
  await selectLink();
  await button("切换节点导航").click();
  await button("图片 c").click();
  await unlink.waitFor({ state: "hidden" });
  const deleted = await save(() => page.keyboard.press("Delete"));
  assert.deepEqual(deleted.edges, linked.edges);
  assert.ok(!deleted.nodes.some((item) => item.id === "c"));
  console.log("导航和整组选中清除旧连线选择、删除无关节点保留连线已通过");
  await verifyCamera(page, url, store, button);
  assert.deepEqual(errors, []);
}

async function verifyCamera(page, url, store, button) {
  store.apply({
    operations: [
      {
        op: "node.create",
        node: {
          id: "camera",
          type: "director",
          data: { title: "机位测试" },
          position: { x: 0, y: 600 },
          style: { width: 320, height: 210 },
        },
      },
    ],
  });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(url + "/");
  await button("打开导演台 机位测试").click();
  const canvas = page.locator(".director-viewport canvas[tabindex]");
  await canvas.waitFor();
  await button("机位视角").click();
  assert.ok(await canvas.evaluate((el) => el === document.activeElement));
  const field = page
    .locator(".director-vector-field")
    .filter({ hasText: "摄影机位置" })
    .getByRole("spinbutton", { name: "y", exact: true });
  const y = async () => Number(await field.inputValue());
  const keys = page.keyboard;
  // Wait for real movement, independent of WebGL speed and the hold delay.
  async function hold(key) {
    const before = await y();
    const input = await field.elementHandle();
    await keys.down(key);
    await page.waitForFunction(
      ({ input, before, up }) =>
        up ? input.valueAsNumber > before : input.valueAsNumber < before,
      { input, before, up: key === "Space" },
    );
  }
  async function move(key) {
    await hold(key);
    await keys.up(key);
    await page.getByText(/正在控制/).waitFor({ state: "hidden" });
    const stopped = await y();
    await page.waitForTimeout(220);
    assert.equal(await y(), stopped, key + " 松开后应停止移动");
    return stopped;
  }
  const initial = await y();
  await keys.press("KeyQ", { delay: 300 });
  assert.equal(await y(), initial);
  const left = await move("ControlLeft");
  assert.ok(left < initial);
  const right = await move("ControlRight");
  assert.ok(right < left);

  // A late shortcut must discard the temporary descent, even when saving.
  await hold("ControlLeft");
  await keys.press("KeyS");
  await keys.up("ControlLeft");
  await page.getByText(/已自动保存/).waitFor();
  assert.equal(await y(), right);
  const saved =
    store.directorScene("camera").document.shots[0].cameraKeyframes[0];
  assert.equal(Number(saved.position.y.toFixed(3)), right);
  await keys.press("ControlRight+KeyZ");
  await page.locator('[aria-label="重做导演台编辑"]:enabled').waitFor();
  assert.equal(await y(), left);
  assert.ok((await move("Space")) > left);
  await button("保存并返回").click();
  await button("打开导演台 机位测试").waitFor();
  console.log(
    "机位左右 Ctrl 下降、松键停止、Q 无效、保存、撤销和 Space 上升已通过",
  );
}

const executablePath = browserPath(process.env.CHROME_PATH);
const dir = await mkdtemp(path.join(os.tmpdir(), "drama-canvas-smoke-"));
let service, browser;
try {
  service = await serveShared(0, {
    runtimeDir: path.join(dir, "runtime"),
    restore: false,
  });
  const project = service.openProject(path.join(dir, "canvas"));
  const { store } = service.projects.get(project.id).service;
  store.apply({
    operations: ["a", "b", "c"].map((id, index) => ({
      op: "node.create",
      node: {
        id,
        type: "image",
        data: { title: "图片 " + id },
        position: { x: index ? 470 : 0, y: index === 2 ? 365 : 0 },
        style: { width: 300, height: 220 },
      },
    })),
  });
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--enable-unsafe-swiftshader"],
  });
  const page = await browser.newPage({
    viewport: { width: 1366, height: 900 },
  });
  await verify(page, project.url, store);
} finally {
  await browser?.close();
  await service?.close();
  await rm(dir, { recursive: true, force: true });
}
