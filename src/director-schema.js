import { z } from "zod";
// Version 2 director document format shared with the ForgeKit stage.
export const DIRECTOR_PRIMITIVE_KINDS = /** @type {const} */ ([
  "box",
  "sphere",
  "cylinder",
  "wall",
  "floor",
  "platform",
  "stairs",
  "ramp",
  "cone",
  "capsule",
  "doorframe",
  "windowframe",
  "table",
  "chair",
  "sofa",
  "bed",
  "cabinet",
  "railing",
]);
export const DIRECTOR_ELEMENT_KINDS = /** @type {const} */ ([
  "actor",
  "crowd",
  ...DIRECTOR_PRIMITIVE_KINDS,
]);

export const directorElementKindSchema = z.enum(DIRECTOR_ELEMENT_KINDS);

const finiteNumber = z.number().finite();
const vec3Schema = z
  .object({
    x: finiteNumber,
    y: finiteNumber,
    z: finiteNumber,
  })
  .strict();

const transformSchema = z
  .object({
    position: vec3Schema,
    rotation: vec3Schema,
    scale: vec3Schema,
  })
  .strict();

const poseSchema = z.enum([
  "stand",
  "walk",
  "sit",
  "arms-crossed",
  "point",
  "kneel",
  "hands-on-hips",
  "wave",
  "hands-up",
  "crouch",
  "lean",
  "look-back",
  "stand-talk",
  "read",
  "sit-talk",
  "sit-read",
]);

export const directorElementSchema = z
  .object({
    id: z.string().min(1),
    kind: directorElementKindSchema,
    name: z.string(),
    transform: transformSchema,
    color: z.string().min(1),
    visible: z.boolean(),
    locked: z.boolean(),
    poseId: poseSchema.optional(),
    actorModelId: z.enum(["director-rig-v1", "lightweight-v1"]).optional(),
    bodyType: z.enum(["standard", "heavy", "slim", "short", "tall"]).optional(),
    heightM: finiteNumber.positive().optional(),
    rows: z.number().int().positive().optional(),
    columns: z.number().int().positive().optional(),
    spacing: finiteNumber.positive().optional(),
    referenceNodeId: z.string().optional(),
  })
  .strict();

const cameraKeyframeSchema = z
  .object({
    id: z.string().min(1),
    frame: z.number().int().nonnegative(),
    position: vec3Schema,
    target: vec3Schema,
    fov: finiteNumber.min(10).max(120),
    interpolation: z.enum(["hold", "linear", "smooth", "ease-in", "ease-out"]),
    locked: z.boolean().optional(),
  })
  .strict();

const actorTrackSchema = z
  .object({
    id: z.string().min(1),
    elementId: z.string().min(1),
    startFrame: z.number().int().nonnegative(),
    endFrame: z.number().int().nonnegative(),
    points: z.array(vec3Schema).min(2),
    interpolation: z.enum(["linear", "smooth"]),
    orientToPath: z.boolean(),
    motion: z.enum(["walk", "run", "jump"]),
  })
  .strict();

const cameraConstraintSchema = z
  .object({
    mode: z.enum(["free", "look-at", "follow"]),
    targetElementId: z.string().min(1).optional(),
    targetOffset: vec3Schema,
    followOffset: vec3Schema,
  })
  .strict();

export const directorShotSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    durationSec: finiteNumber.positive(),
    aspectRatio: z.enum(["16:9", "9:16", "4:3", "1:1"]),
    position: vec3Schema,
    target: vec3Schema,
    fov: finiteNumber.min(10).max(120),
    rollDeg: finiteNumber,
    cameraMove: z.enum([
      "static",
      "push",
      "pull",
      "truck-left",
      "truck-right",
      "pan-left",
      "pan-right",
      "orbit",
      "follow",
      "handheld",
    ]),
    cameraKeyframes: z.array(cameraKeyframeSchema),
    poseKeys: z
      .array(
        z
          .object({
            elementId: z.string().min(1),
            frame: finiteNumber.int().nonnegative(),
            poseId: poseSchema,
            blendFrames: finiteNumber.int().min(0).max(120),
          })
          .strict(),
      )
      .max(2000)
      .optional(),
    actorTracks: z.array(actorTrackSchema),
    cameraConstraint: cameraConstraintSchema,
    locked: z.boolean(),
    notes: z.string().optional(),
    lastCapturePath: z.string().optional(),
  })
  .strict();

/** Serializable document accepted by the stage and the project store. */
export const directorProjectSchema = z
  .object({
    version: z.literal(2),
    fps: z.literal(24),
    name: z.string(),
    backgroundColor: z.string().min(1),
    groundColor: z.string().min(1),
    showGround: z.boolean(),
    showGrid: z.boolean(),
    elements: z.array(directorElementSchema),
    shots: z.array(directorShotSchema).min(1),
    activeShotId: z.string().min(1),
    updatedAt: finiteNumber.nonnegative(),
  })
  .strict();

export function validateDirectorProject(project) {
  const parsed = directorProjectSchema.safeParse(project);
  if (!parsed.success)
    return parsed.error.issues.map(
      (issue) => `工程字段 ${issue.path.join(".")}：${issue.message}`,
    );

  const issues = [];
  const elements = new Map();
  for (const element of project.elements) {
    if (elements.has(element.id)) issues.push(`元素 ID 重复：${element.id}`);
    elements.set(element.id, element);
  }
  const shotIds = new Set();
  for (const shot of project.shots) {
    if (shotIds.has(shot.id)) issues.push(`镜头 ID 重复：${shot.id}`);
    shotIds.add(shot.id);
    const lastFrame = Math.max(
      0,
      Math.ceil(shot.durationSec * project.fps) - 1,
    );
    if (shot.cameraKeyframes.some((key) => key.frame > lastFrame))
      issues.push(`${shot.name} 存在超出时长的相机关键帧`);
    const poses = new Set();
    for (const key of shot.poseKeys ?? []) {
      if (elements.get(key.elementId)?.kind !== "actor")
        issues.push(`${shot.name} 的动作关键帧引用无效：${key.elementId}`);
      if (key.frame > lastFrame)
        issues.push(`${shot.name} 存在超出时长的动作关键帧`);
      const id = `${key.elementId}:${key.frame}`;
      if (poses.has(id)) issues.push(`${shot.name} 的动作关键帧重复：${id}`);
      poses.add(id);
    }
    const trackedActors = new Set();
    for (const track of shot.actorTracks) {
      if (elements.get(track.elementId)?.kind !== "actor")
        issues.push(`${shot.name} 的人物路径引用无效：${track.elementId}`);
      if (trackedActors.has(track.elementId))
        issues.push(`${shot.name} 的人物路径重复：${track.elementId}`);
      trackedActors.add(track.elementId);
      if (track.startFrame > track.endFrame || track.endFrame > lastFrame)
        issues.push(`${shot.name} 的人物路径时间范围无效`);
      if (track.motion === "jump") {
        if (track.points.length !== 2 || track.startFrame === track.endFrame)
          issues.push(
            `${shot.name} 的跳跃需要起跳和落地两个点，落地帧须晚于起跳帧`,
          );
        continue;
      }
      const first = track.points[0],
        last = track.points.at(-1);
      if (
        Math.hypot(first.x - last.x, first.y - last.y, first.z - last.z) <= 1e-6
      )
        issues.push(`${shot.name} 的人物路径至少需要两个不同位置`);
    }
    if (
      shot.cameraConstraint.mode !== "free" &&
      elements.get(shot.cameraConstraint.targetElementId)?.kind !== "actor"
    )
      issues.push(`${shot.name} 的相机跟随目标无效`);
  }
  if (!shotIds.has(project.activeShotId)) issues.push("当前镜头不存在");
  return issues;
}
