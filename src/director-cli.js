import { readFileSync } from "node:fs";
import path from "node:path";
import {
  createDirectorElement,
  createDirectorShot,
  directorId,
  directorMaxFrame,
  upsertDirectorActorTrack,
  upsertDirectorCameraKeyframe,
} from "./director-default.js";
import {
  DIRECTOR_ACTOR_MODELS,
  DIRECTOR_ACTOR_POSES,
  DIRECTOR_BODY_PROFILES,
  DIRECTOR_ELEMENT_CATALOG,
} from "./director-resources.js";

function invalid(message) {
  throw Object.assign(new Error(message), { code: "INVALID_ARGUMENT" });
}

function numeric(value, field) {
  if (String(value).trim() === "" || !Number.isFinite(Number(value)))
    invalid(`${field} 必须是数字`);
  return Number(value);
}

function integer(value, field) {
  const n = numeric(value, field);
  if (!Number.isSafeInteger(n) || n < 0) invalid(`${field} 必须是非负整数`);
  return n;
}

function vector(value) {
  const parts = value.split(",");
  if (parts.length !== 3) invalid("坐标需要三个用逗号分隔的数字 x,y,z");
  const [x, y, z] = parts.map((v) => numeric(v, "坐标"));
  return { x, y, z };
}

export function readDirectorFile(file) {
  const input = readFileSync(file === "-" ? 0 : file, "utf8").replace(
    /^\uFEFF/,
    "",
  );
  try {
    const data = JSON.parse(input);
    return data?.document ?? data;
  } catch {
    invalid("无法解析场景 JSON");
  }
}

function editableShot(document, id) {
  const shot = document.shots.find(
    (item) => item.id === (id ?? document.activeShotId),
  );
  if (!shot) invalid("镜头不存在");
  if (shot.locked) invalid("镜头已锁定");
  return shot;
}

function frameAt(value, document, shot) {
  const frame = integer(value, "帧号");
  const max = directorMaxFrame(shot, document.fps);
  if (frame > max) invalid(`帧号超出镜头范围 0–${max}`);
  return frame;
}

export function registerDirectorCommands(
  cli,
  { api, out, endpoint, directory, timeout },
) {
  const director = cli
    .command("director")
    .description("读写指定导演节点的场景、机位和人物路径");
  const route = (id) =>
    "/api/nodes/" + encodeURIComponent(id) + "/director/scene";
  const write = (id, revision, document) =>
    api(
      route(id),
      { revision, document, supportsActorKeys: true },
      undefined,
      "PUT",
    );

  director
    .command("resources")
    .description("列出可用元素、人物模型、体型和姿势")
    .action(() => {
      out({
        elements: DIRECTOR_ELEMENT_CATALOG,
        models: DIRECTOR_ACTOR_MODELS,
        bodies: DIRECTOR_BODY_PROFILES.map(({ id, label, defaultHeightM }) => ({
          id,
          label,
          defaultHeightM,
        })),
        poses: DIRECTOR_ACTOR_POSES,
        fps: 24,
      });
    });
  director
    .command("get <nodeId>")
    .description("读取场景和修订号")
    .action(async (id) => out(await api(route(id))));
  director
    .command("set <nodeId>")
    .description("按修订号替换完整场景")
    .requiredOption(
      "--file <file>",
      "场景 JSON 或 get 返回的文档；- 表示标准输入",
    )
    .requiredOption("--revision <number>", "预期场景修订号")
    .action(async (id, o) => {
      const document = readDirectorFile(o.file);
      const revision = integer(o.revision, "修订号");
      if (!document || typeof document !== "object" || Array.isArray(document))
        invalid("需要场景文档");
      document.updatedAt = Math.max(Date.now(), (document.updatedAt ?? 0) + 1);
      const saved = await write(id, revision, document);
      out({ nodeId: id, revision: saved.revision });
    });

  // Read all inputs from one revision. A racing browser or another CLI wins a
  // conflict instead of having its scene silently overwritten by this edit.
  async function edit(id, o, mutate) {
    const { revision, document } = await api(route(id));
    if (o.revision !== undefined && integer(o.revision, "修订号") !== revision)
      throw Object.assign(new Error("导演场景修订号已改变，请重新读取"), {
        code: "REVISION_CONFLICT",
      });
    const item = mutate(document);
    document.updatedAt = Math.max(Date.now(), document.updatedAt + 1);
    const saved = await write(id, revision, document);
    out({ nodeId: id, revision: saved.revision, ...item });
  }
  const editing = (signature) =>
    director.command(signature).option("--revision <number>", "预期场景修订号");

  editing("add-element <nodeId> <kind>")
    .description("添加演员、群众、道具或建筑白模")
    .option("--id <id>")
    .option("--name <text>")
    .option("--position <x,y,z>")
    .option("--rotation <x,y,z>")
    .option("--scale <x,y,z>")
    .option("--color <hex>")
    .option("--pose <id>")
    .option("--body <id>")
    .action(async (id, kind, o) =>
      edit(id, o, (document) => {
        if (!DIRECTOR_ELEMENT_CATALOG.some((entry) => entry.kind === kind))
          invalid("未知元素类型，请查看 director resources");
        if ((o.pose || o.body) && !["actor", "crowd"].includes(kind))
          invalid("只有人物或群众可设置姿势和体型");
        const element = createDirectorElement(kind, document.elements.length);
        if (o.id) element.id = o.id;
        if (o.name) element.name = o.name;
        if (o.color) element.color = o.color;
        if (o.pose) element.poseId = o.pose;
        if (o.body) {
          const profile = DIRECTOR_BODY_PROFILES.find(
            (body) => body.id === o.body,
          );
          if (!profile) invalid("未知体型，请查看 director resources");
          element.bodyType = profile.id;
          element.heightM = profile.defaultHeightM;
        }
        for (const field of ["position", "rotation", "scale"]) {
          if (o[field] !== undefined)
            element.transform[field] = vector(o[field]);
        }
        document.elements.push(element);
        return { element };
      }),
    );
  editing("add-shot <nodeId>")
    .description("添加并激活镜头，设置初始机位")
    .option("--id <id>")
    .option("--name <text>")
    .option("--position <x,y,z>")
    .option("--target <x,y,z>")
    .option("--fov <degrees>")
    .option("--duration <seconds>")
    .option("--aspect <ratio>")
    .action(async (id, o) =>
      edit(id, o, (document) => {
        const shot = createDirectorShot(document.shots.length);
        if (o.id) shot.id = o.id;
        if (o.name) shot.name = o.name;
        if (o.duration !== undefined)
          shot.durationSec = numeric(o.duration, "时长");
        if (o.aspect) shot.aspectRatio = o.aspect;
        if (o.position) shot.position = vector(o.position);
        if (o.target) shot.target = vector(o.target);
        if (o.fov !== undefined) shot.fov = numeric(o.fov, "视场角");
        Object.assign(shot.cameraKeyframes[0], {
          position: shot.position,
          target: shot.target,
          fov: shot.fov,
        });
        document.shots.push(shot);
        document.activeShotId = shot.id;
        return { shot };
      }),
    );
  editing("keyframe <nodeId>")
    .description("创建或更新所选镜头的机位关键帧")
    .option("--shot <id>", "默认当前镜头")
    .requiredOption("--frame <n>")
    .requiredOption("--position <x,y,z>")
    .requiredOption("--target <x,y,z>")
    .option("--fov <degrees>")
    .action(async (id, o) =>
      edit(id, o, (document) => {
        const shot = editableShot(document, o.shot);
        const frame = frameAt(o.frame, document, shot);
        const existing = shot.cameraKeyframes.find(
          (key) => key.frame === frame,
        );
        if (existing?.locked) invalid("关键帧已锁定");
        const fov =
          o.fov !== undefined
            ? numeric(o.fov, "视场角")
            : (existing?.fov ?? shot.fov);
        if (fov < 10 || fov > 120) invalid("视场角须在 10–120 度之间");
        const updated = upsertDirectorCameraKeyframe(document, shot.id, frame, {
          position: vector(o.position),
          target: vector(o.target),
          fov,
        });
        document.shots = updated.shots;
        return { shotId: shot.id, frame };
      }),
    );
  editing("path <nodeId> <actorId>")
    .description("设置演员在镜头内的运动路径")
    .option("--shot <id>", "默认当前镜头")
    .requiredOption("--points <x,y,z...>", "两个或更多坐标，例如 0,0,0 2,0,3")
    .option("--start <frame>", "开始帧", "0")
    .option(
      "--end <frame>",
      "结束帧，跳跃默认在起跳后 14 帧落地，其他动作默认镜头末帧",
    )
    .option(
      "--motion <walk|run|jump>",
      "动作，跳跃只使用起跳和落地两个点",
      "walk",
    )
    .option("--interpolation <linear|smooth>", "插值", "smooth")
    .option("--no-orient", "保持演员朝向")
    .action(async (id, actorId, o) =>
      edit(id, o, (document) => {
        const shot = editableShot(document, o.shot);
        const actor = document.elements.find(
          (element) => element.id === actorId && element.kind === "actor",
        );
        if (!actor || actor.locked) invalid("演员不存在或已锁定");
        const startFrame = frameAt(o.start, document, shot);
        const endFrame = frameAt(
          o.end ??
            (o.motion === "jump"
              ? Math.min(startFrame + 14, directorMaxFrame(shot, document.fps))
              : directorMaxFrame(shot, document.fps)),
          document,
          shot,
        );
        if (endFrame < startFrame) invalid("结束帧应大于或等于开始帧");
        const existing = shot.actorTracks.find(
          (track) => track.elementId === actorId,
        );
        const track = {
          id: existing?.id ?? directorId("actor-track"),
          elementId: actorId,
          startFrame,
          endFrame,
          points: o.points
            .flatMap((part) => part.trim().split(/\s+/))
            .map(vector),
          interpolation: o.interpolation,
          orientToPath: o.orient,
          motion: o.motion,
        };
        document.shots = upsertDirectorActorTrack(
          document,
          shot.id,
          track,
        ).shots;
        return { shotId: shot.id, track };
      }),
    );
  director
    .command("export <nodeId>")
    .description("使用本地浏览器渲染当前场景并创建下游画布节点")
    .requiredOption("--format <png|webm>")
    .option("--shot <id>")
    .option("--frame <n>", "PNG 帧号，默认 0")
    .option("--browser <executable>", "Chrome 或 Edge 可执行文件路径")
    .action(async (nodeId, o) => {
      if (!["png", "webm"].includes(o.format))
        invalid("导出格式须为 png 或 webm");
      if (o.format === "webm" && o.frame !== undefined)
        invalid("--frame 仅用于 PNG");
      const frame =
        o.frame === undefined ? undefined : integer(o.frame, "帧号");
      const { renderDirector } = await import("./director-render.js");
      const result = await renderDirector({
        endpoint: endpoint(),
        nodeId,
        format: o.format,
        shotId: o.shot,
        frame,
        browser: o.browser,
        timeout: timeout(),
      });
      out({
        ...result,
        filePath: path.join(directory(), "assets", result.asset.file),
      });
    });
}
