// ForgeKit scene creation and editing shared by the CLI, browser and project store.
import { directorElementCatalogEntry } from "./director-resources.js";

export const directorId = (prefix) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const vec3 = (x = 0, y = 0, z = 0) => ({ x, y, z });

export const transform = (
  position = vec3(),
  rotation = vec3(),
  scale = vec3(1, 1, 1),
) => ({ position, rotation, scale });

/** @returns {import('../web/director/lib/director.types').DirectorElement} */
export function createDirectorElement(kind, index) {
  const actorLike = kind === "actor" || kind === "crowd";
  const entry = directorElementCatalogEntry(kind);
  const colors = [
    "#4f8ef7",
    "#e0524d",
    "#f2a900",
    "#12b886",
    "#9c4dcc",
    "#00b8d9",
  ];
  return {
    id: directorId("element"),
    kind,
    name: `${entry.name ?? entry.label} ${String(index + 1).padStart(2, "0")}`,
    transform: transform(
      vec3((index % 4) * 1.4 - 2, 0, Math.floor(index / 4) * 1.6),
      vec3(),
      { ...entry.size },
    ),
    color: entry.color ?? colors[index % colors.length],
    visible: true,
    locked: false,
    poseId: actorLike ? "stand" : undefined,
    actorModelId: actorLike ? "director-rig-v1" : undefined,
    bodyType: actorLike ? "standard" : undefined,
    heightM: actorLike ? 1.72 : undefined,
    rows: kind === "crowd" ? 2 : undefined,
    columns: kind === "crowd" ? 4 : undefined,
    spacing: kind === "crowd" ? 1.25 : undefined,
  };
}

/** @returns {import('../web/director/lib/director.types').DirectorShot} */
export function createDirectorShot(index) {
  const position = index % 2 === 0 ? vec3(0, 2.3, 7.5) : vec3(4.5, 2, 5.5);
  const target = vec3(0, 1, 0);
  const id = directorId("shot");
  return {
    id,
    name: `镜头 ${String(index + 1).padStart(2, "0")}`,
    durationSec: 5,
    aspectRatio: "16:9",
    position,
    target,
    fov: 45,
    rollDeg: 0,
    cameraMove: "static",
    cameraKeyframes: [
      {
        id: directorId("camera-keyframe"),
        frame: 0,
        position: { ...position },
        target: { ...target },
        fov: 45,
        interpolation: "smooth",
      },
    ],
    actorTracks: [],
    cameraConstraint: {
      mode: "free",
      targetOffset: vec3(0, 1.45, 0),
      followOffset: vec3(0, 1.8, -4),
    },
    locked: false,
  };
}

/** @returns {import('../web/director/lib/director.types').DirectorProject} */
export function createDefaultDirectorProject(name = "未命名导演场景") {
  const elements = [];
  const shot = createDirectorShot(0);
  return {
    version: 2,
    fps: 24,
    name,
    backgroundColor: "#10131b",
    groundColor: "#272a31",
    showGround: true,
    showGrid: true,
    elements,
    shots: [shot],
    activeShotId: shot.id,
    updatedAt: Date.now(),
  };
}

export function directorMaxFrame(shot, fps = 24) {
  return Math.max(0, Math.ceil(shot.durationSec * fps) - 1);
}

export function upsertDirectorActorTrack(project, shotId, track) {
  return {
    ...project,
    shots: project.shots.map((shot) => {
      if (shot.id !== shotId || shot.locked) return shot;
      const element = project.elements.find(
        (item) => item.id === track.elementId,
      );
      if (!element || element.kind !== "actor" || element.locked) return shot;
      const maxFrame = directorMaxFrame(shot, project.fps);
      const safeTrack = {
        ...structuredClone(track),
        startFrame: Math.min(
          maxFrame,
          Math.max(0, Math.floor(track.startFrame)),
        ),
        endFrame: Math.min(maxFrame, Math.max(0, Math.floor(track.endFrame))),
      };
      safeTrack.endFrame = Math.max(safeTrack.startFrame, safeTrack.endFrame);
      const exists = shot.actorTracks.some(
        (item) => item.elementId === track.elementId,
      );
      return {
        ...shot,
        actorTracks: exists
          ? shot.actorTracks.map((item) =>
              item.elementId === track.elementId ? safeTrack : item,
            )
          : [...shot.actorTracks, safeTrack],
      };
    }),
  };
}

export function upsertDirectorCameraKeyframe(
  project,
  shotId,
  frame,
  view,
  interpolation = "smooth",
) {
  return {
    ...project,
    shots: project.shots.map((shot) => {
      if (shot.id !== shotId || shot.locked) return shot;
      const safeFrame = Math.min(
        directorMaxFrame(shot, project.fps),
        Math.max(0, Math.floor(frame)),
      );
      const existing = shot.cameraKeyframes.find(
        (keyframe) => keyframe.frame === safeFrame,
      );
      if (existing?.locked) return shot;
      const keyframe = {
        id: existing?.id ?? directorId("camera-keyframe"),
        frame: safeFrame,
        position: structuredClone(view.position),
        target: structuredClone(view.target),
        fov: Math.min(120, Math.max(10, view.fov)),
        interpolation: existing?.interpolation ?? interpolation,
        locked: existing?.locked,
      };
      const cameraKeyframes = existing
        ? shot.cameraKeyframes.map((item) =>
            item.id === existing.id ? keyframe : item,
          )
        : [...shot.cameraKeyframes, keyframe];
      cameraKeyframes.sort((a, b) => a.frame - b.frame);
      return safeFrame === 0
        ? {
            ...shot,
            position: structuredClone(keyframe.position),
            target: structuredClone(keyframe.target),
            fov: keyframe.fov,
            cameraKeyframes,
          }
        : { ...shot, cameraKeyframes };
    }),
  };
}
