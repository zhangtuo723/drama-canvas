import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { freePosition } from "./layout.js";
import { directorMaxFrame } from "./director-default.js";
import { parseMediaExpectation } from "./store.js";

const uploadLimit = 160 * 1024 * 1024;
const invalid = (message, status = 400, code = "INVALID_ARGUMENT") =>
  Object.assign(new Error(message), { status, code });

async function importUpload(store, req, name, commit) {
  const tooLarge = () =>
    invalid("单个上传文件不能超过 160 MB", 413, "UPLOAD_TOO_LARGE");
  if (Number(req.get("content-length")) > uploadLimit) throw tooLarge();
  const temporary = path.join(os.tmpdir(), "drama-upload-" + randomUUID());
  let bytes = 0;
  try {
    await pipeline(
      req,
      new Transform({
        transform(chunk, encoding, done) {
          bytes += chunk.length;
          done(bytes > uploadLimit ? tooLarge() : null, chunk);
        },
      }),
      createWriteStream(temporary, { flags: "wx" }),
    );
    const { importMedia } = await import("./media.js");
    return await importMedia(
      store.dir,
      temporary,
      name,
      (asset, publishFiles) =>
        store.db
          .transaction(() => {
            const result = commit(store.registerAsset(asset));
            publishFiles();
            return result;
          })
          .immediate(),
    );
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

function exportInfo(store, req) {
  const mime = req.get("content-type")?.split(";")[0];
  if (mime !== "image/png" && mime !== "video/webm")
    throw invalid("导演台支持 PNG 和 WebM 输出", 415);
  const { revision, shotId, frame, pass = "scene" } = req.query;
  if (!["scene", "mask", "depth"].includes(pass)) throw invalid("输出类型无效");
  const scene = store.directorScene(req.params.id);
  if (Number(revision) !== scene.revision)
    throw invalid("预演台场景已更新，请重新导出", 409, "REVISION_CONFLICT");
  const shot = scene.document?.shots.find((item) => item.id === shotId);
  if (!shot) throw invalid("镜头不存在", 404, "SHOT_NOT_FOUND");
  const stillFrame = frame === undefined ? 0 : Number(frame);
  if (
    mime === "image/png" &&
    (!Number.isInteger(stillFrame) ||
      stillFrame < 0 ||
      stillFrame > directorMaxFrame(shot, scene.document.fps))
  )
    throw invalid("静帧超出镜头范围");
  const shotName =
    shot.name +
    (pass === "mask" ? " · 人物遮罩" : pass === "depth" ? " · 深度图" : "");
  return {
    name: shotName + (mime === "image/png" ? ".png" : ".webm"),
    shotName,
    ...(pass === "scene" ? {} : { pass }),
    sourceId: req.params.id,
    sceneRevision: scene.revision,
    shotId,
    ...(mime === "image/png" ? { frame: stillFrame } : {}),
  };
}

function poseExportInfo(req) {
  if (req.get("content-type")?.split(";")[0] !== "image/png")
    throw invalid("姿态只支持 PNG 输出", 415);
  const { revision, mode } = req.query;
  if (
    typeof revision !== "string" ||
    !/^[1-9]\d*$/.test(revision) ||
    !Number.isSafeInteger(Number(revision))
  )
    throw invalid("需要有效的姿态修订号");
  if (mode !== "mannequin" && mode !== "skeleton")
    throw invalid("姿态输出模式无效");
  return {
    sourceId: req.params.id,
    sceneRevision: Number(revision),
    mode,
    name: mode === "skeleton" ? "姿态骨架.png" : "姿态人物.png",
  };
}

function createUploadedNode(store, asset, { name, requestId, output }) {
  const type = asset.mime.split("/")[0];
  const state = store.get();
  const source =
    output && state.nodes.find((node) => node.id === output.sourceId);
  const origin = source
    ? {
        x: source.position.x + (source.style?.width || 320) + 100,
        y: source.position.y,
      }
    : undefined;
  const width = 320;
  const height =
    type === "audio"
      ? 136
      : Math.round((width * asset.height) / asset.width) + 40;
  const id = type + "-" + requestId;
  const data = {
    title: (output?.shotName || name).slice(0, 480),
    assetId: asset.id,
  };
  const operations = [];
  if (output) {
    const provenance = {
      sourceId: output.sourceId,
      sceneRevision: output.sceneRevision,
    };
    if (output.mode) {
      data.title =
        (source?.data.title || "姿态控制").slice(0, 480) +
        (output.mode === "skeleton" ? " · 骨架" : " · 人物");
      data.poseOutput = { ...provenance, mode: output.mode };
    } else {
      data.title += type === "image" ? " · 构图" : " · 预演";
      data.directorOutput = {
        ...provenance,
        shotId: output.shotId,
        ...(output.pass && { pass: output.pass }),
        ...(output.frame === undefined ? {} : { frame: output.frame }),
      };
    }
    operations.push({
      op: output.mode ? "pose.check" : "director.check",
      id: output.sourceId,
      revision: output.sceneRevision,
    });
  }
  operations.push({
    op: "node.create",
    node: {
      id,
      type,
      data,
      style: { width, height },
      position: freePosition(
        state.nodes,
        width,
        height,
        origin,
        source ? 1 : 4,
      ),
    },
  });
  if (output)
    operations.push(
      { op: "edge.put", edge: { source: output.sourceId, target: id } },
      {
        op: "generation.record",
        id,
        tool: output.mode ? "姿态控制" : "3D 预演台",
        prompt: data.title,
      },
    );
  const saved = store.apply(
    { requestId: "upload:" + requestId, operations },
    { action: "canvas.upload", assetId: asset.id, name, output },
  );
  return {
    node: store.node(saved, id),
    asset,
    revision: saved.revision,
    ...(output
      ? {
          sourceId: output.sourceId,
          ...(output.mode ? { mode: output.mode } : { shotId: output.shotId }),
        }
      : {}),
  };
}

function attachMedia(store, asset, { id, expected, requestId, name }) {
  if (!asset.mime.startsWith(expected.type + "/"))
    throw invalid("所选文件与节点媒体类型不匹配", 415, "ASSET_TYPE_MISMATCH");
  const operations = [
    { op: "node.attach-media", id, expected, assetId: asset.id },
  ];
  const saved = store.apply(
    { requestId: "upload:" + requestId, operations },
    { action: "canvas.attach-media", id, expected, assetId: asset.id, name },
  );
  return { node: store.node(saved, id), asset, revision: saved.revision };
}

export function registerCanvasUploads(app, { store, track, emit }) {
  async function upload(req, res, { output, expected } = {}) {
    const name = output?.name ?? req.query.name;
    if (typeof name !== "string" || !name.trim() || name.length > 550)
      throw invalid("需要有效文件名");
    const requestId = req.get("X-Request-Id") || randomUUID();
    if (!/^[a-zA-Z0-9_-]{1,90}$/.test(requestId))
      throw invalid("无效上传请求 ID");
    const result = await importUpload(
      store,
      req,
      path.basename(name),
      (asset) =>
        expected
          ? attachMedia(store, asset, {
              id: req.params.id,
              name,
              requestId,
              expected,
            })
          : createUploadedNode(store, asset, { name, requestId, output }),
    );
    emit(result.revision);
    res.json(result);
  }
  app.post(
    "/api/media/nodes",
    track((req, res) => upload(req, res)),
  );
  app.post(
    "/api/nodes/:id/director/outputs",
    track((req, res) => upload(req, res, { output: exportInfo(store, req) })),
  );
  app.post(
    "/api/nodes/:id/pose/outputs",
    track((req, res) => upload(req, res, { output: poseExportInfo(req) })),
  );
  app.post(
    "/api/nodes/:id/media",
    track((req, res) =>
      upload(req, res, { expected: parseMediaExpectation(req.query) }),
    ),
  );
}
