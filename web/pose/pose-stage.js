import {
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  NeutralToneMapping,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DIRECTOR_ACTOR_ASSET_URL } from "../director/lib/actor-rig";
import { createPoseRig, disposeModel } from "./pose-rig";

const aspect = 16 / 9;
const defaultView = {
  position: [1.22, 1.24, 3.38],
  target: [0, 0.88, 0],
  zoom: 1,
};
const rounded = (vector) =>
  vector.toArray().map((n) => Math.round(n * 1e5) / 1e5);
const sameView = (a, b) =>
  a &&
  b &&
  a.zoom === b.zoom &&
  a.position.every((v, i) => v === b.position[i]) &&
  a.target.every((v, i) => v === b.target[i]);

function thickenRotationRings(helper) {
  helper.traverse(({ name, geometry }) => {
    // Three uses half-rings for display and full rings for picking.
    if (
      !/^[XYZ]$/.test(name) ||
      geometry?.type !== "TorusGeometry" ||
      geometry.parameters.arc !== Math.PI
    )
      return;
    const offset = 0.026 - geometry.parameters.tube;
    const positions = geometry.getAttribute("position");
    const normals = geometry.getAttribute("normal");
    for (let i = 0; i < positions.count; i++) {
      positions.setXYZ(
        i,
        positions.getX(i) + normals.getX(i) * offset,
        positions.getY(i) + normals.getY(i) * offset,
        positions.getZ(i) + normals.getZ(i) * offset,
      );
    }
    positions.needsUpdate = true;
    geometry.computeBoundingSphere();
  });
}

function boundCamera(position, target) {
  // Translate the orbit as a pair to preserve its aim at the document limits.
  const limit = 1000;
  const greatestSpan = Math.max(
    ...["x", "y", "z"].map((axis) => Math.abs(position[axis] - target[axis])),
  );
  if (greatestSpan > limit * 2)
    position.lerp(target, 1 - (limit * 2) / greatestSpan);
  for (const axis of ["x", "y", "z"]) {
    const low = Math.min(position[axis], target[axis]);
    const high = Math.max(position[axis], target[axis]);
    const offset =
      low < -limit ? -limit - low : high > limit ? limit - high : 0;
    position[axis] += offset;
    target[axis] += offset;
  }
}

export function createPoseStage(host, frame, canvas, callbacks) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.toneMapping = NeutralToneMapping;
  renderer.setClearColor(0x1c2025, 0);
  const scene = new Scene();
  const camera = new PerspectiveCamera(34, aspect, 0.01, 5000);
  const key = new DirectionalLight(0xfff8ed, 2.35);
  key.position.set(-3, 3.8, 2.6);
  const fill = new DirectionalLight(0xe7efff, 0.55);
  fill.position.set(3, 1.3, 2.5);
  const rim = new DirectionalLight(0xedf3ff, 1.1);
  rim.position.set(1, 3.4, -3);
  scene.add(key, fill, rim, new HemisphereLight(0xf0f3fc, 0x8e8884, 0.95));
  const grid = new GridHelper(12, 36, 0x5f666c, 0x373e43);
  grid.material.toneMapped = false;
  grid.material.transparent = true;
  grid.material.opacity = 0.55;
  grid.position.y = -0.005;
  scene.add(grid);

  // Register the gizmo first. A picked rotation handle disables orbit before
  // OrbitControls sees the same pointer-down event, including on touch screens.
  const gizmo = new TransformControls(camera, canvas);
  gizmo.setMode("rotate");
  gizmo.setSpace("local");
  gizmo.setSize(0.7);
  gizmo.setColors("#ff4961", "#53fa68", "#3da6ff", "#fff1a8");
  gizmo.showE = false;
  gizmo.showXYZE = false;
  const helper = gizmo.getHelper();
  thickenRotationRings(helper);
  scene.add(helper);
  const orbit = new OrbitControls(camera, canvas);
  orbit.minDistance = 0.25;
  orbit.maxDistance = 950;
  const ray = new Raycaster(),
    pointer = new Vector2();
  let rig,
    disposed = false,
    dirtyFrame = 0,
    dragId,
    rotated = false,
    orbiting = false,
    press,
    width = 1,
    height = 1;
  let document, selected, mode, showSkeleton, disabled;
  let appliedView, appliedRotations;

  function draw() {
    if (disposed || dirtyFrame) return;
    dirtyFrame = requestAnimationFrame(() => {
      dirtyFrame = 0;
      if (!disposed) renderer.render(scene, camera);
    });
  }
  function resize() {
    if (disposed) return;
    const rect = host.getBoundingClientRect();
    width = Math.max(1, Math.round(Math.min(rect.width, rect.height * aspect)));
    height = Math.max(1, Math.round(width / aspect));
    frame.style.width = width + "px";
    frame.style.height = height + "px";
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    draw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  function setView(view) {
    const value = view || defaultView;
    camera.position.fromArray(value.position);
    orbit.target.fromArray(value.target);
    camera.zoom = value.zoom ?? 1;
    const distance = camera.position.distanceTo(orbit.target);
    orbit.minDistance = Math.min(0.25, distance);
    orbit.maxDistance = Math.max(950, distance);
    camera.updateProjectionMatrix();
    orbit.update();
    draw();
  }
  function notifyDocument(next) {
    document = next;
    callbacks.change(next);
  }
  function commitView() {
    if (!document) return;
    boundCamera(camera.position, orbit.target);
    camera.updateMatrixWorld(true);
    draw();
    const view = {
      position: rounded(camera.position),
      target: rounded(orbit.target),
      zoom: Math.round(camera.zoom * 1e5) / 1e5,
    };
    if (view.position.every((n, i) => n === view.target[i])) {
      view.position = camera.position.toArray();
      view.target = orbit.target.toArray();
    }
    const current = document.view || defaultView;
    if (sameView({ ...current, zoom: current.zoom ?? 1 }, view)) return;
    appliedView = view;
    notifyDocument({ ...document, view });
  }
  function commitRotation() {
    if (!rig || !dragId || !rotated) return;
    const angles = rig.readRotation(dragId);
    const previous = document.rotations?.[dragId] || [0, 0, 0];
    if (angles.every((v, i) => v === previous[i])) return;
    const rotations = { ...document.rotations, [dragId]: angles };
    appliedRotations = rotations;
    notifyDocument({ ...document, rotations });
  }
  function flush() {
    if (dragId) commitRotation();
    if (orbiting) commitView();
  }
  orbit.addEventListener("change", draw);
  orbit.addEventListener("start", () => {
    orbiting = true;
  });
  orbit.addEventListener("end", () => {
    if (orbiting) commitView();
    orbiting = false;
  });
  gizmo.addEventListener("change", draw);
  gizmo.addEventListener("objectChange", () => {
    rotated = true;
    rig?.updateGeometry();
    draw();
  });
  gizmo.addEventListener("dragging-changed", (event) => {
    if (event.value) {
      dragId = selected;
      rotated = false;
    } else {
      commitRotation();
      dragId = undefined;
    }
    orbit.enabled = !disabled && !event.value;
  });
  function setProps(props) {
    document = props.document;
    selected = props.selectedJoint;
    mode = props.mode ?? "mannequin";
    showSkeleton = props.showSkeleton !== false;
    disabled = !!props.disabled;
    orbit.enabled = !disabled && !gizmo.dragging;
    gizmo.enabled = !disabled;
    if (document.view !== appliedView && !orbiting) {
      setView(document.view);
      appliedView = document.view;
    }
    if (!rig) return;
    if (document.rotations !== appliedRotations && !dragId) {
      rig.setRotations(document.rotations);
      appliedRotations = document.rotations;
    }
    rig.display(mode, showSkeleton, selected);
    const bone = rig.joints.get(selected)?.bone;
    if (bone && !disabled) {
      if (gizmo.object !== bone) gizmo.attach(bone);
    } else if (gizmo.object) gizmo.detach();
    draw();
  }

  function down(e) {
    if (!e.isPrimary || e.button !== 0) {
      press = undefined;
      return;
    }
    press = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
  }
  function move(e) {
    if (
      press?.id === e.pointerId &&
      Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5
    )
      press.moved = true;
  }
  function up(e) {
    move(e);
    const start = press;
    press = undefined;
    if (!rig || !start || start.id !== e.pointerId || start.moved || disabled)
      return;
    if (!showSkeleton && mode !== "skeleton") {
      callbacks.select(null);
      return;
    }
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((e.clientY - rect.top) / rect.height) * 2,
    );
    ray.setFromCamera(pointer, camera);
    const markers = Array.from(rig.joints.values(), (joint) => joint.marker);
    const hit = ray.intersectObjects(markers, false)[0];
    if (hit) {
      callbacks.select(hit.object.userData.jointId);
      return;
    }
    // The same physical joint can cover only a few pixels on a phone. Extend
    // tap targets in screen coordinates without enlarging the exported bones.
    let nearest,
      radius = e.pointerType === "touch" ? 14 : 6;
    for (const marker of markers) {
      const projected = marker.position.clone().project(camera);
      if (projected.z < -1 || projected.z > 1) continue;
      const distance = Math.hypot(
        ((projected.x - pointer.x) * rect.width) / 2,
        ((projected.y - pointer.y) * rect.height) / 2,
      );
      if (distance < radius) {
        nearest = marker;
        radius = distance;
      }
    }
    callbacks.select(nearest?.userData.jointId ?? null);
  }
  const cancel = () => {
    press = undefined;
    if (gizmo.dragging) gizmo.pointerUp(null);
  };
  canvas.addEventListener("pointerdown", down, true);
  canvas.addEventListener("pointermove", move, true);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", cancel);
  function handleContextLoss(event) {
    event.preventDefault();
    callbacks.error("3D 视口的图形上下文已丢失，请关闭并重新打开姿态编辑器。");
  }
  canvas.addEventListener("webglcontextlost", handleContextLoss);
  setView(defaultView);

  const load = new GLTFLoader()
    .loadAsync(DIRECTOR_ACTOR_ASSET_URL)
    .then((gltf) => {
      if (disposed) {
        disposeModel(gltf.scene);
        return;
      }
      try {
        rig = createPoseRig(gltf.scene);
      } catch (error) {
        disposeModel(gltf.scene);
        throw error;
      }
      scene.add(rig.root);
      setProps(callbacks.props());
      callbacks.ready();
      draw();
    })
    .catch((error) => {
      if (!disposed) callbacks.error("无法载入人物模型：" + error.message);
    });

  async function capture(options = {}) {
    await load;
    if (disposed || !rig || renderer.getContext().isContextLost())
      throw new Error("人物视口尚未就绪，请重新打开姿态编辑器。");
    flush();
    const output = window.document.createElement("canvas");
    output.width = 1280;
    output.height = 720;
    const ctx = output.getContext("2d");
    if (!ctx) throw new Error("浏览器无法创建 PNG 画布");
    const pixelRatio = renderer.getPixelRatio(),
      wasVisible = helper.visible;
    try {
      renderer.setPixelRatio(1);
      renderer.setSize(output.width, output.height, false);
      grid.visible = false;
      helper.visible = false;
      rig.display(options.mode ?? mode, false, null);
      renderer.setClearAlpha(options.transparent === false ? 1 : 0);
      renderer.render(scene, camera);
      ctx.drawImage(canvas, 0, 0);
    } finally {
      renderer.setClearAlpha(0);
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      grid.visible = true;
      helper.visible = wasVisible;
      rig.display(mode, showSkeleton, selected);
      draw();
    }
    return new Promise((resolve, reject) =>
      output.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("生成姿态 PNG 失败"));
      }, "image/png"),
    );
  }

  return {
    setProps,
    flush,
    capture,
    frameActor() {
      setView(defaultView);
      appliedView = undefined;
      const { view, ...next } = document;
      notifyDocument(next);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(dirtyFrame);
      observer.disconnect();
      canvas.removeEventListener("pointerdown", down, true);
      canvas.removeEventListener("pointermove", move, true);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", cancel);
      canvas.removeEventListener("webglcontextlost", handleContextLoss);
      gizmo.detach();
      gizmo.dispose();
      orbit.dispose();
      rig?.dispose();
      grid.geometry.dispose();
      grid.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
