import { validateDirectorProject } from "./director-schema.js";

function invalid(message) {
  throw Object.assign(new Error(message), {
    code: "VALIDATION_ERROR",
    status: 400,
  });
}

// Check collection sizes before validating each element of a client-supplied array.
function boundedCollection(value, limit, label) {
  if (!Array.isArray(value)) return [];
  if (value.length > limit) invalid(`${label}最多允许 ${limit} 项`);
  return value;
}
function checkCollections(scene) {
  boundedCollection(scene?.elements, 500, "场景元素");
  let keys = 0,
    tracks = 0,
    points = 0;
  for (const shot of boundedCollection(scene?.shots, 200, "镜头")) {
    keys += boundedCollection(
      shot?.cameraKeyframes,
      2000,
      "每个镜头的相机关键帧",
    ).length;
    keys += boundedCollection(shot?.poseKeys, 2000, "每个镜头的动作关键帧").length;
    const actorTracks = boundedCollection(
      shot?.actorTracks,
      500,
      "每个镜头的人物路径",
    );
    tracks += actorTracks.length;
    for (const track of actorTracks)
      points += boundedCollection(track?.points, 500, "每条路径的取点").length;
    if (keys > 10000 || tracks > 2000 || points > 20000)
      invalid("场景关键帧或路径数量超出限制");
  }
}
function checkVector(vector, limit, label) {
  if (Object.values(vector).some((v) => Math.abs(v) > limit))
    invalid(`${label}超出可保存范围`);
}
function checkString(value, limit, label) {
  if (value?.length > limit) invalid(`${label}最多允许 ${limit} 个字符`);
}
function checkId(id, label) {
  if (!id.trim() || id.length > 100) invalid(`${label}须包含 1 到 100 个字符`);
}
function unique(values, label) {
  if (new Set(values).size !== values.length) invalid(`${label}不能重复`);
}
function checkBounds(scene) {
  if (!scene.name.trim()) invalid("场景名称不能为空");
  checkString(scene.name, 120, "场景名称");
  const colors = [
    scene.backgroundColor,
    scene.groundColor,
    ...scene.elements.map((element) => element.color),
  ];
  if (colors.some((color) => !/^#[0-9a-fA-F]{6}$/.test(color)))
    invalid("场景颜色须为六位十六进制颜色");
  let actorCount = 0;
  for (const element of scene.elements) {
    checkId(element.id, "元素 ID");
    checkString(element.name, 120, "元素名称");
    checkString(element.referenceNodeId, 128, "参考图 ID");
    checkVector(element.transform.position, 10000, "元素位置");
    checkVector(element.transform.rotation, 360000, "元素旋转");
    if (
      Object.values(element.transform.scale).some(
        (v) => Math.abs(v) < 0.001 || Math.abs(v) > 1000,
      )
    )
      invalid("元素尺寸须在 0.001 到 1000 之间");
    if (element.heightM < 0.1 || element.heightM > 10)
      invalid("演员身高须在 0.1 到 10 米之间");
    if (element.spacing < 0.01 || element.spacing > 1000)
      invalid("群众间距须在 0.01 到 1000 米之间");
    if (element.rows > 200 || element.columns > 200)
      invalid("群众行数和列数最多为 200");
    if (element.kind === "crowd") {
      const count = (element.rows ?? 2) * (element.columns ?? 4);
      if (count > 200) invalid("每组群众最多为 200 人");
      actorCount += count;
    } else if (element.kind === "actor") actorCount++;
  }
  if (actorCount > 1000) invalid("场景中的演员与群众合计最多为 1000 人");
  for (const shot of scene.shots) {
    checkId(shot.id, "镜头 ID");
    checkString(shot.name, 120, "镜头名称");
    checkString(shot.notes, 5000, "镜头备注");
    checkString(shot.lastCapturePath, 1024, "截图路径");
    if (shot.durationSec > 600) invalid("单个镜头时长最多为 600 秒");
    checkVector(shot.position, 10000, "相机位置");
    checkVector(shot.target, 10000, "相机目标");
    checkVector(shot.cameraConstraint.targetOffset, 10000, "相机目标偏移");
    checkVector(shot.cameraConstraint.followOffset, 10000, "相机跟随偏移");
    if (shot.cameraConstraint.targetElementId)
      checkId(shot.cameraConstraint.targetElementId, "相机目标 ID");
    if (!shot.cameraKeyframes.some((key) => key.frame === 0))
      invalid("每个镜头必须保留第 0 帧相机关键帧");
    unique(
      shot.cameraKeyframes.map((key) => key.id),
      "相机关键帧 ID",
    );
    unique(
      shot.cameraKeyframes.map((key) => key.frame),
      "相机关键帧所在帧",
    );
    unique(
      shot.actorTracks.map((track) => track.id),
      "人物路径 ID",
    );
    for (const key of shot.cameraKeyframes) {
      checkId(key.id, "关键帧 ID");
      checkVector(key.position, 10000, "关键帧位置");
      checkVector(key.target, 10000, "关键帧目标");
    }
    for (const track of shot.actorTracks) {
      checkId(track.id, "人物路径 ID");
      for (const point of track.points) checkVector(point, 10000, "人物路径点");
    }
  }
}

export function serializeDirectorDocument(document) {
  const data = JSON.stringify(document);
  if (data === undefined) invalid("需要场景文档");
  if (Buffer.byteLength(data) > 2 * 1024 * 1024)
    throw Object.assign(new Error("场景文档不能超过 2 MiB"), {
      code: "SCENE_TOO_LARGE",
      status: 413,
    });
  checkCollections(document);
  const [issue] = validateDirectorProject(document);
  if (issue) invalid(`场景文档无效：${issue.slice(0, 160)}`);
  checkBounds(document);
  return data;
}
