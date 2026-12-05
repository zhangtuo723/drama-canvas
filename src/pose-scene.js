import { z } from "zod";

export const poseJointIds = [
  "pelvis",
  "torso",
  "neck",
  "head",
  "leftClavicle",
  "rightClavicle",
  "leftArm",
  "rightArm",
  "leftForearm",
  "rightForearm",
  "leftHand",
  "rightHand",
  "leftThigh",
  "rightThigh",
  "leftCalf",
  "rightCalf",
  "leftFoot",
  "rightFoot",
];
const vector = (limit) => {
  const axis = z.number().min(-limit).max(limit);
  return z.tuple([axis, axis, axis]);
};
const view = z
  .strictObject({
    position: vector(1000),
    target: vector(1000),
    zoom: z.number().min(0.01).max(100).optional(),
  })
  .refine(
    ({ position, target }) => position.some((x, i) => x !== target[i]),
    "相机位置须与目标分开",
  );
export const poseSceneSchema = z.strictObject({
  version: z.literal(1),
  rotations: z
    .custom(
      (value) =>
        value &&
        typeof value === "object" &&
        Object.keys(value).every((key) => poseJointIds.includes(key)),
      "未知骨骼关节",
    )
    .pipe(z.partialRecord(z.enum(poseJointIds), vector(180))),
  view: view.optional(),
});

export function serializePoseDocument(document) {
  if (JSON.stringify(document)?.length > 32768)
    throw Object.assign(new Error("姿态文档超过可保存范围"), {
      code: "SCENE_TOO_LARGE",
      status: 413,
    });
  const parsed = poseSceneSchema.safeParse(document);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw Object.assign(
      new Error(`姿态文档无效（${issue.path.join(".") || "document"}）`),
      {
        code: "VALIDATION_ERROR",
        status: 400,
      },
    );
  }
  return JSON.stringify(parsed.data);
}
