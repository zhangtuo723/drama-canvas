import {
  CylinderGeometry,
  Euler,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import {
  DIRECTOR_ACTOR_BONES,
  describeDirectorActor,
} from "../director/lib/actor-rig";
import {
  applyDirectorActorRig,
  captureDirectorActorRestPose,
  resolveDirectorActorPlacement,
} from "../director/lib/actor-rig-runtime";

const center = "#efc580",
  left = "#83c3bd",
  right = "#de9280";
const editingBone = "#8492a3";
const editingJoint = "#b6c1cc";
const selectedJoint = "#f4f8ff";
const connections = [
  ["pelvis", "torso"],
  ["torso", "neck"],
  ["neck", "head"],
  ...["left", "right"].flatMap((side) => [
    ["neck", side + "Clavicle"],
    [side + "Clavicle", side + "Arm"],
    [side + "Arm", side + "Forearm"],
    [side + "Forearm", side + "Hand"],
    ["pelvis", side + "Thigh"],
    [side + "Thigh", side + "Calf"],
    [side + "Calf", side + "Foot"],
  ]),
];

// Include the skinned extremities in a skeleton image. A wrist, ankle or head
// rotation should be visible even though it has no further editable joint.
const tips = [
  ["leftHand", "Bones_L_Finger21_020"],
  ["rightHand", "Bones_R_Finger21_044"],
  ["leftHand", "Bip001_L_Finger0Nub_014"],
  ["rightHand", "Bip001_R_Finger0Nub_038"],
  ["leftFoot", "Bip001_L_Toe0Nub_060"],
  ["rightFoot", "Bip001_R_Toe0Nub_065"],
];
const up = new Vector3(0, 1, 0);
const radians = MathUtils.degToRad;
const degrees = MathUtils.radToDeg;
const tint = (name) =>
  name.startsWith("left") ? left : name.startsWith("right") ? right : center;

export function disposeModel(scene) {
  const geometries = new Set(),
    materials = new Set(),
    textures = new Set(),
    skeletons = new Set();
  scene.traverse((o) => {
    if (o.geometry) geometries.add(o.geometry);
    if (o.skeleton) skeletons.add(o.skeleton);
    for (const m of [].concat(o.material || [])) {
      materials.add(m);
      for (const value of Object.values(m))
        if (value?.isTexture) textures.add(value);
    }
  });
  for (const texture of textures) {
    texture.dispose();
    texture.source.data?.close?.();
  }
  for (const resource of [...geometries, ...materials, ...skeletons])
    resource.dispose();
}

export function createPoseRig(model) {
  const root = new Group(),
    placement = new Group(),
    overlay = new Group();
  placement.add(model);
  root.add(placement, overlay);
  const description = describeDirectorActor({ poseId: "stand" });
  const rest = captureDirectorActorRestPose(model);
  const grounded = resolveDirectorActorPlacement(model, rest, description);
  placement.scale.setScalar(grounded.scale);
  model.position.set(...grounded.position);
  applyDirectorActorRig(model, rest, description);
  model.traverse((o) => {
    if (o.isMesh) o.frustumCulled = false;
  });

  const joints = new Map();
  const material = (color) =>
    new MeshBasicMaterial({
      color,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
  const sphere = new SphereGeometry(1, 14, 10);
  const cylinder = new CylinderGeometry(1, 1, 1, 9);
  for (const [id, name] of Object.entries(DIRECTOR_ACTOR_BONES)) {
    const bone = model.getObjectByName(name);
    if (!bone) throw new Error("人物模型缺少关节 " + id);
    const marker = new Mesh(sphere, material(tint(id)));
    marker.userData.jointId = id;
    marker.renderOrder = 21;
    overlay.add(marker);
    joints.set(id, { bone, marker, neutral: bone.quaternion.clone() });
  }
  const links = [];
  const addLink = (a, b, color) => {
    const rod = new Mesh(cylinder, material(color));
    rod.renderOrder = 20;
    overlay.add(rod);
    links.push({ a, b, rod, color });
  };
  for (const [a, b] of connections)
    addLink(joints.get(a).bone, joints.get(b).bone, tint(b));
  for (const [id, name] of tips) {
    const tip = model.getObjectByName(name);
    if (tip) addLink(joints.get(id).bone, tip, tint(id));
  }
  // The head joint sits at the jaw. Two skull arcs and a small nose landmark
  // make head pitch and yaw readable in a plain skeleton reference.
  const skull = new Group();
  const head = joints.get("head").bone;
  const headTop = model.getObjectByName("Bip001_HeadNub_056");
  const headBase = head.getWorldPosition(new Vector3());
  const headHeight = headTop
    ? headTop.getWorldPosition(new Vector3()).distanceTo(headBase)
    : 0.19;
  const neutralHead = head.getWorldQuaternion(new Quaternion()).invert();
  const headCenter = new Vector3(0, headHeight * 0.5, 0.014);
  const ring = new TorusGeometry(1, 0.065, 8, 40);
  const skullMaterial = material(center);
  for (const profile of [false, true]) {
    const rim = new Mesh(ring, skullMaterial);
    rim.scale.set(
      headHeight * (profile ? 0.42 : 0.38),
      headHeight * 0.5,
      headHeight * 0.4,
    );
    if (profile) rim.rotation.y = Math.PI / 2;
    skull.add(rim);
  }
  const nose = new Mesh(sphere, skullMaterial);
  nose.position.set(0, -0.01, headHeight * 0.44);
  nose.scale.set(0.012, 0.012, 0.026);
  skull.add(nose);
  overlay.add(skull);
  const a = new Vector3(),
    b = new Vector3(),
    delta = new Vector3();
  const rotation = new Quaternion(),
    euler = new Euler();
  let skeletonView = false;

  function updateGeometry() {
    root.updateMatrixWorld(true);
    for (const { bone, marker } of joints.values())
      bone.getWorldPosition(marker.position);
    head.getWorldQuaternion(skull.quaternion).multiply(neutralHead);
    head.getWorldPosition(skull.position);
    skull.position.add(a.copy(headCenter).applyQuaternion(skull.quaternion));
    for (const { a: start, b: end, rod } of links) {
      start.getWorldPosition(a);
      end.getWorldPosition(b);
      delta.subVectors(b, a);
      const length = delta.length();
      rod.visible = length > 1e-6;
      if (!rod.visible) continue;
      rod.position.copy(a).lerp(b, 0.5);
      rod.quaternion.setFromUnitVectors(up, delta.multiplyScalar(1 / length));
      const radius = skeletonView ? 0.016 : 0.004;
      rod.scale.set(radius, length, radius);
    }
    overlay.updateMatrixWorld(true);
  }

  function display(mode, aids, selected) {
    skeletonView = mode === "skeleton";
    model.visible = !skeletonView;
    overlay.visible = skeletonView || aids;
    skull.visible = skeletonView;
    skullMaterial.color.set(aids ? editingBone : center);
    skullMaterial.depthTest = skeletonView;
    skullMaterial.depthWrite = skeletonView;
    for (const [id, { marker }] of joints) {
      const active = aids && selected === id;
      marker.scale.setScalar(active ? 0.035 : skeletonView ? 0.027 : 0.021);
      marker.material.color.set(
        active ? selectedJoint : aids ? editingJoint : tint(id),
      );
      marker.material.depthTest = skeletonView;
      marker.material.depthWrite = skeletonView;
      marker.renderOrder = active ? 22 : 21;
    }
    for (const { rod, color } of links) {
      rod.material.color.set(aids ? editingBone : color);
      rod.material.depthTest = skeletonView;
      rod.material.depthWrite = skeletonView;
    }
    updateGeometry();
  }

  function setRotations(rotations) {
    for (const [id, { bone, neutral }] of joints) {
      const angles = rotations?.[id];
      bone.quaternion.copy(neutral);
      if (angles)
        bone.quaternion.multiply(
          rotation.setFromEuler(
            euler.set(
              radians(angles[0]),
              radians(angles[1]),
              radians(angles[2]),
              "XYZ",
            ),
          ),
        );
    }
    updateGeometry();
  }

  function readRotation(id) {
    const { bone, neutral } = joints.get(id);
    euler.setFromQuaternion(
      rotation.copy(neutral).invert().multiply(bone.quaternion),
      "XYZ",
    );
    return [euler.x, euler.y, euler.z].map(
      (v) => Math.round(degrees(v) * 100) / 100,
    );
  }

  return {
    root,
    joints,
    display,
    setRotations,
    readRotation,
    updateGeometry,
    dispose: () => disposeModel(root),
  };
}
