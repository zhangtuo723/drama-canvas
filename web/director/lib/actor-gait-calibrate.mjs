// Rebuild the motion solver's measurements from the original Drama mannequin.
// After regenerating the GLB run this file with Node from any directory.
// --base bootstraps a new skeleton before its static presets have been fitted.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { Group, Vector3 } from "three";
import { ConvexHull } from "three/addons/math/ConvexHull.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { loadDirectorModules } from "../../../test-support/director-rig.js";
import {
  DIRECTOR_ACTOR_POSES,
  DIRECTOR_BODY_PROFILES,
} from "../../../src/director-resources.js";

const [rig, runtime] = await loadDirectorModules([
  "/web/director/lib/actor-rig.ts",
  "/web/director/lib/actor-rig-runtime.ts",
]);
const bytes = await readFile(
  new URL(
    "../../../public/models/director/drama-mannequin.glb",
    import.meta.url,
  ),
);
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  "",
);
const rest = runtime.captureDirectorActorRestPose(scene),
  stage = new Group();
stage.add(scene);
const referenceHeightM = 1.72;
const profiles = {},
  legLengths = {};
const bone = (key) => scene.getObjectByName(rig.DIRECTOR_ACTOR_BONES[key]);
function handBasis(hand) {
  const knuckle = (n) =>
    hand.children.find((o) => o.name.includes("_Finger" + n + "_")).position;
  const direction = knuckle(2).clone().normalize();
  const width = knuckle(1).clone().sub(knuckle(4));
  width.addScaledVector(direction, -direction.dot(width)).normalize();
  return { fingerAxis: direction.toArray(), thumbAxis: width.toArray() };
}

// Retain the convex envelope of the shoe, including the toe. Its lowest
// support point for any pitch or roll lies among these vertices.
function shoeHull(foot) {
  const attached = new Set();
  foot.traverse((o) => attached.add(o));
  const inverse = foot.matrixWorld.clone().invert(),
    points = [],
    unique = new Set();
  scene.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const ids = mesh.geometry.attributes.skinIndex,
      weights = mesh.geometry.attributes.skinWeight;
    for (let i = 0; i < ids.count; ++i) {
      let influence = 0;
      for (let j = 0; j < 4; ++j)
        if (attached.has(mesh.skeleton.bones[ids.getComponent(i, j)]))
          influence += weights.getComponent(i, j);
      if (influence < 0.9) continue;
      const p = mesh
        .getVertexPosition(i, new Vector3())
        .applyMatrix4(mesh.matrixWorld)
        .applyMatrix4(inverse);
      const key = p
        .toArray()
        .map((v) => Math.round(v * 1e8))
        .join(",");
      if (!unique.has(key)) {
        unique.add(key);
        points.push(p);
      }
    }
  });
  if (points.length < 4)
    throw new Error("The new rig has no measurable skinned shoe: " + foot.name);
  const hull = new ConvexHull().setFromPoints(points),
    vertices = new Set();
  for (const face of hull.faces) {
    let e = face.edge;
    do {
      vertices.add(e.head().point);
      e = e.next;
    } while (e !== face.edge);
  }
  return Array.from(vertices, (p) => p.toArray()).sort(
    (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2],
  );
}
// A glTF bone composes T * R * S. Rest-relative rotations belong between R
// and S, so exclude the pivot's own scale while retaining ancestor scales.
function rotationPivot(bone) {
  return bone.matrixWorld
    .clone()
    .scale(new Vector3(1, 1, 1).divide(bone.scale))
    .toArray();
}
const bootstrap = process.argv.includes("--base");
for (const { id: bodyType } of DIRECTOR_BODY_PROFILES) {
  stage.scale.setScalar(1);
  scene.position.set(0, 0, 0);
  const scales = rig.directorActorBoneScales(bodyType);
  const neutral = {
    boneAdjustments: Object.entries(scales).map(([bone, scale]) => ({
      bone,
      scale,
      rotation: [0, 0, 0],
    })),
  };
  runtime.applyDirectorActorRig(scene, rest, neutral);
  const bounds = runtime.directorActorLocalBounds(scene),
    scale = referenceHeightM / (bounds.max.y - bounds.min.y),
    groundOffset = -bounds.min.y;
  stage.scale.setScalar(scale);
  scene.position.y = groundOffset;
  runtime.applyDirectorActorRig(scene, rest, neutral);
  const profile = (profiles[bodyType] = {
    scale,
    groundOffset,
    pivots: {
      pelvis: rotationPivot(bone("pelvis")),
      torso: rotationPivot(bone("torso")),
    },
    chains: {},
    poseGroundOffsetsM: {},
  });
  for (const side of ["left", "right"])
    for (const part of ["Leg", "Arm"]) {
      const joints = (
        part === "Leg" ? ["Thigh", "Calf", "Foot"] : ["Arm", "Forearm", "Hand"]
      ).map((key) => bone(side + key));
      const chain = (profile.chains[side + part] = {
        parentMatrix: joints[0].parent.matrixWorld.toArray(),
        joints: joints.map((o) => ({
          name: o.name,
          position: o.position.toArray(),
          quaternion: o.quaternion.toArray(),
          scale: o.scale.toArray(),
          restQuaternion: rest.get(o.name).quaternion.toArray(),
        })),
      });
      if (part === "Leg") chain.solePoints = shoeHull(joints[2]);
      else chain.handBasis = handBasis(joints[2]);
    }
  // All body profiles have been normalized to the same standing height.
  // Their relative anatomical leg lengths determine stride and step clearance.
  const pos = (key) => bone("left" + key).getWorldPosition(new Vector3());
  legLengths[bodyType] =
    pos("Thigh").distanceTo(pos("Calf")) + pos("Calf").distanceTo(pos("Foot"));
  for (const { id: poseId } of DIRECTOR_ACTOR_POSES) {
    if (bootstrap || poseId === "walk") {
      profile.poseGroundOffsetsM[poseId] = groundOffset * scale;
      continue;
    }
    runtime.applyDirectorActorRig(
      scene,
      rest,
      rig.describeDirectorActor({ bodyType, poseId }),
    );
    profile.poseGroundOffsetsM[poseId] =
      -runtime.directorActorLocalBounds(scene).min.y * scale;
  }
}
const result = {
  version: "drama-mannequin-measurements-v1",
  assetSha256: createHash("sha256").update(bytes).digest("hex"),
  referenceHeightM,
  bodyLegFactors: Object.fromEntries(
    Object.entries(legLengths).map(([id, length]) => [
      id,
      length / legLengths.standard,
    ]),
  ),
  profiles,
};
await writeFile(
  new URL("./actor-gait-calibration.json", import.meta.url),
  JSON.stringify(result, (_, v) =>
    typeof v === "number" ? Number(v.toFixed(9)) : v,
  ) + "\n",
);
console.log(
  "Measured",
  Object.keys(profiles).length,
  "profiles; GLB SHA-256",
  result.assetSha256,
  bootstrap ? "(static offsets pending)" : "",
);
