import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { request } from "./service-client.js";
import { directorMaxFrame } from "./director-default.js";

export function browserPath(explicit) {
  const candidates = explicit
    ? [path.resolve(explicit)]
    : [
        chromium.executablePath(),
        ...[
          process.env.ProgramFiles,
          process.env["ProgramFiles(x86)"],
          process.env.LOCALAPPDATA,
        ]
          .filter(Boolean)
          .flatMap((dir) => [
            path.join(dir, "Google/Chrome/Application/chrome.exe"),
            path.join(dir, "Microsoft/Edge/Application/msedge.exe"),
          ]),
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        path.join(
          os.homedir(),
          "Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        ),
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/microsoft-edge",
        "/snap/bin/chromium",
      ];
  const executablePath = candidates.find((file) => existsSync(file));
  if (!executablePath)
    throw Object.assign(
      new Error(
        "找不到 Chrome、Edge 或 Chromium，请用 --browser 指定浏览器可执行文件",
      ),
      { code: "BROWSER_NOT_FOUND" },
    );
  return executablePath;
}

// Keep the full vertical camera field of view for portrait shots.
export function directorRenderViewport(aspectRatio) {
  return aspectRatio === "9:16"
    ? { width: 720, height: 1280 }
    : { width: 1280, height: 720 };
}

export async function renderDirector({
  endpoint,
  nodeId,
  format,
  shotId,
  frame,
  browser,
  timeout = 150000,
}) {
  if (!["png", "webm"].includes(format))
    throw new Error("导出格式须为 png 或 webm");
  const scene = await request(
    endpoint,
    "/api/nodes/" + encodeURIComponent(nodeId) + "/director/scene",
    undefined,
    timeout,
  );
  const shot = scene.document?.shots.find(
    (item) => item.id === (shotId || scene.document.activeShotId),
  );
  if (!shot) throw new Error("请求的镜头不存在");
  if (
    frame !== undefined &&
    (format !== "png" ||
      !Number.isSafeInteger(frame) ||
      frame < 0 ||
      frame > directorMaxFrame(shot, scene.document.fps))
  )
    throw new Error("--frame 只适用于 PNG，并须在镜头帧范围内");
  const instance = await chromium.launch({
    executablePath: browserPath(browser),
    headless: true,
    timeout,
    args: [
      "--enable-unsafe-swiftshader",
      "--disable-background-timer-throttling",
    ],
  });
  try {
    const page = await instance.newPage({
      viewport: directorRenderViewport(shot.aspectRatio),
      deviceScaleFactor: 1,
    });
    await page.addInitScript(
      (settings) => {
        window.dramaDirectorRender = {
          ...settings,
          onDone: (result) => {
            window.dramaDirectorResult = { result };
          },
          onError: (reason) => {
            window.dramaDirectorResult = { error: String(reason) };
          },
        };
      },
      { nodeId, format, shotId: shot.id, frame, revision: scene.revision },
    );
    await page.goto(endpoint.url + "/", {
      waitUntil: "domcontentloaded",
      timeout,
    });
    await page.waitForFunction(
      () => Boolean(window.dramaDirectorResult),
      undefined,
      { timeout },
    );
    const { result, error } = await page.evaluate(
      () => window.dramaDirectorResult,
    );
    if (error) throw new Error(error);
    if (!result?.node?.id) throw new Error("导演台未返回输出节点");
    return result;
  } catch (error) {
    if (error.name === "TimeoutError")
      throw Object.assign(
        new Error(
          "预演渲染超时。请检查 WebGL 支持，或用 --timeout 延长等待时间",
        ),
        { code: "RENDER_TIMEOUT" },
      );
    throw error;
  } finally {
    await instance.close();
  }
}
