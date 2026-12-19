// Adapted from aigc_line. MIT notice: docs/third-party/aigc-line-LICENSE.txt.
import type {
  DirectorAspectRatio,
  DirectorActorTrack,
  DirectorActorMotion,
  DirectorActorModelId,
  DirectorBodyType,
  DirectorCameraKeyframe,
  DirectorPoseKey,
  DirectorElement,
  DirectorProject,
  DirectorSceneDraft,
  DirectorShot,
  DirectorTransform,
  DirectorVec3,
} from './director.types'
import { directorProjectSchema } from '../../../src/director-schema.js'
import { DIRECTOR_ACTOR_MODELS, DIRECTOR_BODY_PROFILES, DIRECTOR_ACTOR_POSES } from '../../../src/director-resources.js'
import type { DirectorActorRigOptions } from './actor-rig'
import { DIRECTOR_GAIT_DEFINITION, resolveDirectorGaitMetrics } from './actor-gait'

import { directorId, vec3, transform, createDirectorElement, createDirectorShot, createDefaultDirectorProject, directorMaxFrame, upsertDirectorActorTrack, upsertDirectorCameraKeyframe } from '../../../src/director-default.js'

const clone = <T,>(value: T): T => structuredClone(value)

export const DIRECTOR_ASPECT_RATIOS: DirectorAspectRatio[] = ['16:9', '9:16', '4:3', '1:1']

export interface DirectorCropRect { x: number; y: number; width: number; height: number }
export type DirectorCameraView = Pick<DirectorCameraKeyframe, 'position' | 'target' | 'fov'>

/** Center-crop geometry shared by the on-screen frame and PNG capture. */
export function directorCropRect(width: number, height: number, aspect: DirectorAspectRatio): DirectorCropRect {
  const targetAspect = aspect === '16:9' ? 16 / 9 : aspect === '9:16' ? 9 / 16 : aspect === '4:3' ? 4 / 3 : 1
  const sourceAspect = width / height
  let x = 0
  let y = 0
  let cropWidth = width
  let cropHeight = height
  if (sourceAspect > targetAspect) {
    cropWidth = Math.round(height * targetAspect)
    x = Math.round((width - cropWidth) / 2)
  } else {
    cropHeight = Math.round(width / targetAspect)
    y = Math.round((height - cropHeight) / 2)
  }
  return { x, y, width: cropWidth, height: cropHeight }
}

export { directorId, vec3, transform, createDirectorElement, createDirectorShot, createDefaultDirectorProject, directorMaxFrame, upsertDirectorActorTrack, upsertDirectorCameraKeyframe }

export function setDirectorDefaultShot(project: DirectorProject, shotId: string): DirectorProject {
  const target = project.shots.find((shot) => shot.id === shotId)
  if (!target || shotId === project.activeShotId) return project
  return {
    ...project,
    activeShotId: target.id,
  }
}

export function addDirectorElement(project: DirectorProject, element: DirectorElement): DirectorProject {
  return {
    ...project,
    elements: [...project.elements, element],
  }
}

/** Copy the global scene element without its reference-image ownership or Shot bindings. */
export function duplicateDirectorElement(project: DirectorProject, elementId: string): DirectorProject {
  const source = project.elements.find((element) => element.id === elementId)
  if (!source || source.locked) return project
  const duplicate = clone(source)
  duplicate.id = directorId('element')
  duplicate.name = `${source.name} 副本`
  duplicate.transform.position.x += 1
  delete duplicate.referenceNodeId
  return addDirectorElement(project, duplicate)
}

export function updateDirectorElement(
  project: DirectorProject,
  next: DirectorElement,
  allowUnlock = false,
): DirectorProject {
  const previous = project.elements.find((element) => element.id === next.id)
  if (!previous || (previous.locked && !(allowUnlock && next.locked === false))) return project
  const elements = project.elements.map((element) => element.id === next.id ? next : element)
  return {
    ...project,
    elements,
  }
}

export function removeDirectorElement(project: DirectorProject, elementId: string): DirectorProject {
  const existing = project.elements.find((element) => element.id === elementId)
  if (!existing || existing.locked) return project
  return {
    ...project,
    elements: project.elements.filter((element) => element.id !== elementId),
    shots: project.shots.map((shot) => {
      const cameraConstraint = shot.cameraConstraint.targetElementId === elementId
        ? { ...shot.cameraConstraint, mode: 'free' as const, targetElementId: undefined }
        : shot.cameraConstraint
      return {
        ...shot,
        ...(shot.poseKeys && { poseKeys: shot.poseKeys.filter(key => key.elementId !== elementId) }),
        actorTracks: shot.actorTracks.filter((track) => track.elementId !== elementId),
        cameraConstraint,
      }
    }),
  }
}

export function directorDurationTrimWarning(shot: DirectorShot, fps: number, durationSec: number): string {
  if (durationSec >= shot.durationSec) return ''
  const lastFrame = directorMaxFrame({ ...shot, durationSec }, fps)
  const keys = shot.cameraKeyframes.filter((key) => key.frame > lastFrame).length
  const tracks = shot.actorTracks.filter((track) => track.endFrame > lastFrame).length
  const poses = shot.poseKeys?.filter(key => key.frame > lastFrame).length
  const effects = [
    poses && `删除 ${poses} 个动作关键帧`,
    keys && `删除 ${keys} 个机位关键帧`,
    tracks && `裁剪 ${tracks} 条人物轨道`,
  ].filter(Boolean)
  return effects.length ? `缩短到 ${durationSec} 秒会${effects.join('，并')}。确定继续吗？` : ''
}

export function patchDirectorShot(
  project: DirectorProject,
  shotId: string,
  patch: Partial<DirectorShot>,
): DirectorProject {
  return {
    ...project,
    shots: project.shots.map((shot) => {
      if (shot.id !== shotId || shot.locked) return shot
      const next = { ...shot, ...patch }
      if ('position' in patch || 'target' in patch || 'fov' in patch) {
        const frameZero = next.cameraKeyframes.findIndex((keyframe) => keyframe.frame === 0)
        const synced = {
          id: frameZero >= 0 ? next.cameraKeyframes[frameZero].id : directorId('camera-keyframe'),
          frame: 0,
          position: clone(next.position),
          target: clone(next.target),
          fov: next.fov,
          interpolation: frameZero >= 0 ? next.cameraKeyframes[frameZero].interpolation : 'smooth' as const,
          locked: frameZero >= 0 ? next.cameraKeyframes[frameZero].locked : undefined,
        }
        next.cameraKeyframes = frameZero >= 0
          ? next.cameraKeyframes.map((keyframe, index) => index === frameZero ? synced : keyframe)
          : [synced, ...next.cameraKeyframes]
      }
      if ('durationSec' in patch) {
        const maxFrame = directorMaxFrame(next, project.fps)
        if (next.poseKeys) next.poseKeys = next.poseKeys.filter(key => key.frame <= maxFrame)
        next.cameraKeyframes = next.cameraKeyframes.filter((keyframe) => keyframe.frame <= maxFrame)
        next.actorTracks = next.actorTracks.filter(track => track.motion !== 'jump' || track.startFrame < maxFrame).map((track) => ({
          ...track,
          startFrame: Math.min(track.startFrame, maxFrame),
          endFrame: Math.min(Math.max(track.startFrame, track.endFrame), maxFrame),
        }))
      }
      return next
    }),
  }
}


const lerp = (from: number, to: number, amount: number): number => from + (to - from) * amount
const lerpVec3 = (from: DirectorVec3, to: DirectorVec3, amount: number): DirectorVec3 => ({
  x: lerp(from.x, to.x, amount),
  y: lerp(from.y, to.y, amount),
  z: lerp(from.z, to.z, amount),
})

export function interpolationAmount(kind: DirectorCameraKeyframe['interpolation'], amount: number): number {
  const t = Math.min(1, Math.max(0, amount))
  if (kind === 'hold') return 0
  if (kind === 'smooth') return t * t * (3 - 2 * t)
  if (kind === 'ease-in') return t * t
  if (kind === 'ease-out') return 1 - (1 - t) * (1 - t)
  return t
}

const distance3 = (from: DirectorVec3, to: DirectorVec3): number => Math.hypot(
  to.x - from.x,
  to.y - from.y,
  to.z - from.z,
)

const catmullRomPoint = (
  p0: DirectorVec3,
  p1: DirectorVec3,
  p2: DirectorVec3,
  p3: DirectorVec3,
  amount: number,
): DirectorVec3 => {
  const t2 = amount * amount
  const t3 = t2 * amount
  const coordinate = (a: number, b: number, c: number, d: number) => 0.5 * (
    (2 * b)
    + (-a + c) * amount
    + (2 * a - 5 * b + 4 * c - d) * t2
    + (-a + 3 * b - 3 * c + d) * t3
  )
  return {
    x: coordinate(p0.x, p1.x, p2.x, p3.x),
    y: coordinate(p0.y, p1.y, p2.y, p3.y),
    z: coordinate(p0.z, p1.z, p2.z, p3.z),
  }
}

/** Replaces only geometry previously generated from the same reference image. */
export function applyDirectorSceneDraft(
  project: DirectorProject,
  referenceNodeId: string,
  sceneDraft: DirectorSceneDraft,
): DirectorProject {
  const lockedGenerated = project.elements.filter((item) => item.referenceNodeId === referenceNodeId && item.locked)
  if (lockedGenerated.length > 0) throw new Error(`参考图生成的 ${lockedGenerated.length} 个元素已锁定，请先解锁后再重新搭景`)
  let next = project
  for (const element of project.elements.filter((item) => item.referenceNodeId === referenceNodeId)) {
    next = removeDirectorElement(next, element.id)
  }
  for (const [index, primitive] of sceneDraft.elements.entries()) {
    const base = createDirectorElement(primitive.kind, next.elements.length + index)
    const transform = clone(primitive.transform)
    // Director primitives use a bottom anchor: position.y is the bottom elevation,
    // not the geometry centre. Ground placement is therefore deterministic and
    // must not depend on how the multimodal model interpreted object height.
    if (primitive.placement === 'ground') transform.position.y = 0
    next = addDirectorElement(next, {
      ...base,
      name: primitive.name,
      color: primitive.color,
      transform,
      referenceNodeId,
    })
  }
  return {
    ...next,
    groundColor: sceneDraft.groundColor ?? next.groundColor,
    backgroundColor: sceneDraft.backgroundColor ?? next.backgroundColor,
    updatedAt: Date.now(),
  }
}

/** Expands a smooth actor path into deterministic samples before arc-length sampling. */
export function directorActorPathPoints(track: DirectorActorTrack, samplesPerSegment = 12): DirectorVec3[] {
  if (track.motion === 'jump' && track.points.length === 2) {
    const steps = Math.max(2, Math.floor(samplesPerSegment))
    return Array.from({ length: steps + 1 }, (_, i) =>
      sampleDirectorActorPosition(track, lerp(track.startFrame, track.endFrame, i / steps)))
  }
  if (track.interpolation !== 'smooth' || track.points.length < 3) return track.points.map(clone)
  const result: DirectorVec3[] = []
  const steps = Math.max(2, Math.floor(samplesPerSegment))
  for (let index = 0; index < track.points.length - 1; index += 1) {
    const p0 = track.points[Math.max(0, index - 1)]
    const p1 = track.points[index]
    const p2 = track.points[index + 1]
    const p3 = track.points[Math.min(track.points.length - 1, index + 2)]
    for (let step = 0; step < steps; step += 1) {
      result.push(catmullRomPoint(p0, p1, p2, p3, step / steps))
    }
  }
  result.push(clone(track.points[track.points.length - 1]))
  return result
}

interface DirectorActorPathGeometry {
  sourcePoints: DirectorVec3[]
  interpolation: DirectorActorTrack['interpolation']
  points: DirectorVec3[]
  lengths: number[]
  totalLength: number
  headingKeys: Array<{ distance: number; yaw: number }>
}

export const DIRECTOR_ACTOR_MOTION_SETTINGS = {
  phaseSource: 'cumulative-path-distance / calibrated-stride' as const,
  startBlendSec: 0.20,
  stopBlendSec: 0.28,
  turnBlendDistanceM: 0.25,
  rootTiming: 'smooth-start-cruise-smooth-stop' as const,
}

/** Unwrapped shortest-angle corner turns, sampled by distance rather than playback history. */
function directorActorHeadingKeys(points: DirectorVec3[], lengths: number[]): DirectorActorPathGeometry['headingKeys'] {
  const segments: Array<{ start: number; end: number; yaw: number }> = []
  let distance = 0
  let previousYaw: number | undefined
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index]
    const dx = points[index + 1].x - points[index].x
    const dz = points[index + 1].z - points[index].z
    if (length > 1e-6 && Math.hypot(dx, dz) > 1e-6) {
      let yaw = Math.atan2(dx, dz) * 180 / Math.PI
      if (previousYaw !== undefined) yaw = previousYaw + (((yaw - previousYaw + 180) % 360 + 360) % 360) - 180
      segments.push({ start: distance, end: distance + length, yaw })
      previousYaw = yaw
    }
    distance += length
  }
  if (!segments.length) return []
  const keys = [{ distance: 0, yaw: segments[0].yaw }]
  for (let index = 1; index < segments.length; index += 1) {
    const before = segments[index - 1]
    const after = segments[index]
    const window = Math.min(DIRECTOR_ACTOR_MOTION_SETTINGS.turnBlendDistanceM,
      (before.end - before.start) * 0.45, (after.end - after.start) * 0.45)
    keys.push({ distance: after.start - window, yaw: before.yaw })
    keys.push({ distance: after.start + window, yaw: after.yaw })
  }
  keys.push({ distance, yaw: segments[segments.length - 1].yaw })
  return keys
}

const actorPathGeometryCache = new WeakMap<DirectorActorTrack, DirectorActorPathGeometry>()

function directorActorPathGeometry(track: DirectorActorTrack): DirectorActorPathGeometry {
  const cached = actorPathGeometryCache.get(track)
  if (cached?.sourcePoints === track.points && cached.interpolation === track.interpolation) return cached
  const points = directorActorPathPoints(track)
  const lengths = points.slice(1).map((point, index) => distance3(points[index], point))
  const geometry = {
    sourcePoints: track.points,
    interpolation: track.interpolation,
    points,
    lengths,
    totalLength: lengths.reduce((sum, length) => sum + length, 0),
    headingKeys: directorActorHeadingKeys(points, lengths),
  }
  actorPathGeometryCache.set(track, geometry)
  return geometry
}

export function directorActorPathLength(track: DirectorActorTrack): number {
  return directorActorPathGeometry(track).totalLength
}

// Integrate the speed ramps so the feet, path, camera and playhead share the
// same distance even when a short path is scrubbed backwards or exported.
function directorActorTrackTiming(track: DirectorActorTrack, frame: number, fps: number) {
  const duration = Math.max(1, track.endFrame - track.startFrame)
  const elapsed = Math.min(duration, Math.max(0, (Number.isFinite(frame) ? frame : track.startFrame) - track.startFrame))
  const start = Math.min(duration / 2, fps * DIRECTOR_ACTOR_MOTION_SETTINGS.startBlendSec)
  const stop = Math.min(duration / 2, fps * DIRECTOR_ACTOR_MOTION_SETTINGS.stopBlendSec)
  const cruiseFrames = duration - (start + stop) / 2
  // Integral of smoothstep(t) = 3t² - 2t³.
  const rampDistance = (t: number) => t * t * t * (1 - t / 2)
  if (elapsed < start) {
    const t = elapsed / start
    return { amount: start * rampDistance(t) / cruiseFrames, weight: interpolationAmount('smooth', t), cruiseFrames }
  }
  if (elapsed > duration - stop) {
    const t = (duration - elapsed) / stop
    return { amount: 1 - stop * rampDistance(t) / cruiseFrames, weight: interpolationAmount('smooth', t), cruiseFrames }
  }
  return { amount: (elapsed - start / 2) / cruiseFrames, weight: 1, cruiseFrames }
}

function directorActorPositionAt(track: DirectorActorTrack, amount: number): DirectorVec3 {
  const { points, lengths, totalLength } = directorActorPathGeometry(track)
  if (points.length === 0) return vec3()
  if (points.length === 1) return clone(points[0])
  if (totalLength <= 1e-6) return clone(points[0])
  let remaining = amount * totalLength
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index]
    if (remaining <= length || index === lengths.length - 1) {
      const localAmount = length <= 1e-6 ? 0 : remaining / length
      return lerpVec3(points[index], points[index + 1], Math.min(1, localAmount))
    }
    remaining -= length
  }
  return clone(points[points.length - 1])
}

export function sampleDirectorActorPosition(track: DirectorActorTrack, frame: number, fps = 24): DirectorVec3 {
  if (track.motion === 'jump' && track.points.length === 2) {
    const span = Math.max(1, track.endFrame - track.startFrame)
    const t = Math.min(1, Math.max(0, (frame - track.startFrame) / span))
    // Longer takes play the same one-second arc in slow motion.
    const seconds = Math.min(1, span / fps)
    const position = lerpVec3(track.points[0], track.points[1], t)
    position.y += 0.5 * 9.81 * seconds ** 2 * t * (1 - t)
    return position
  }
  return directorActorPositionAt(track, directorActorTrackTiming(track, frame, fps).amount)
}

export function sampleDirectorActorTransform(
  shot: DirectorShot,
  element: DirectorElement,
  frame: number,
  fps = 24,
): DirectorTransform {
  // A depth reflection reverses the model's local +Z. Compensate only when a
  // path actually supplies a heading, so authored rotations remain editable.
  return sampleActorPathTransform(shot, element, frame, fps, element.transform.scale.z < 0 ? 180 : 0)
}

function sampleActorPathTransform(
  shot: DirectorShot,
  element: DirectorElement,
  frame: number,
  fps: number,
  modelYawOffset: number,
): DirectorTransform {
  const track = shot.actorTracks.find((item) => item.elementId === element.id)
  if (!track || track.points.length === 0) return clone(element.transform)
  const position = sampleDirectorActorPosition(track, frame, fps)
  if (!track.orientToPath || track.points.length < 2) {
    return { ...clone(element.transform), position }
  }
  const rotation = clone(element.transform.rotation)
  const distance = track.motion === 'jump' ? 0 : directorActorTrackTiming(track, frame, fps).amount * directorActorPathLength(track)
  const heading = pathHeading(track, distance)
  if (heading !== undefined) rotation.y = heading + modelYawOffset
  return { ...clone(element.transform), position, rotation }
}

function pathHeading(track: DirectorActorTrack, distance: number) {
  const { headingKeys } = directorActorPathGeometry(track)
  if (!track.orientToPath || !headingKeys.length) return undefined
  const right = headingKeys.findIndex((key) => key.distance >= distance)
  if (right <= 0) return headingKeys[right === 0 ? 0 : headingKeys.length - 1].yaw
  const from = headingKeys[right - 1], to = headingKeys[right]
  const t = (distance - from.distance) / Math.max(1e-6, to.distance - from.distance)
  return lerp(from.yaw, to.yaw, interpolationAmount('smooth', t))
}

// Keep a footprint at one point and heading on the path throughout support.
// Evaluate both steps from distance alone so seeking and export agree.
function pathFootprints(track: DirectorActorTrack, transform: DirectorTransform, distance: number,
  stride: number, stance: number, lead: number) {
  const length = directorActorPathLength(track)
  const { position, rotation, scale } = transform
  const yaw = rotation.y * Math.PI / 180
  const sin = Math.sin(yaw), cos = Math.cos(yaw)
  const sx = scale.x || 1, sz = scale.z || 1
  const heading = pathHeading(track, distance)
  const footprint = (offset: number) => {
    const cycle = Math.floor(distance / stride + lead + offset)
    const center = (cycle - offset) * stride
    const from = Math.max(0, center), to = Math.min(length, center + stride)
    const toeOff = Math.max(0, center + (stance - lead) * stride)
    const landing = Math.min(length, center + (1 - lead) * stride)
    const swing = Math.min(1, Math.max(0, (distance - toeOff) / Math.max(1e-9, landing - toeOff)))
    const t = interpolationAmount('smooth', swing)
    const mark = lerp(from, to, t)
    const point = directorActorPositionAt(track, mark / length)
    const dx = point.x - position.x, dz = point.z - position.z
    const angle = heading === undefined ? 0 : lerp(pathHeading(track, from)!, pathHeading(track, to)!, t) - heading
    return {
      x: (cos * dx - sin * dz) / sx, z: (sin * dx + cos * dz) / sz,
      yaw: angle * Math.PI / 180 * Math.sign(sx * sz),
      swing, first: center < 0, last: center + stride > length + 1e-6,
      rest: lerp(from < 1e-6 || from >= length - 1e-6 ? 1 : 0, to > length - 1e-6 ? 1 : 0, t),
    }
  }
  return [footprint(0), footprint(.5)] as const
}

export interface DirectorActorMotionSample {
  transform: DirectorTransform
  hasTrack: boolean
  /** Cumulative scene-space path distance, clamped before/after the track. */
  distanceM: number
  /** Actual scene-space translation speed; zero outside the moving interval. */
  speedMps: number
  /** Cruise speed used to calibrate a stride for this path. */
  referenceSpeedMps: number
  phase: number
  /** Scene-space distance for one full left+right gait cycle. */
  strideM: number
  weight: number
  motion: DirectorActorMotion
  /** Exact mapping consumed by the UI, resource previews and offline export QA. */
  rigOptions: DirectorActorRigOptions
}

/** Absolute-time locomotion: preview, reverse seeking and export share this sampler. */
export function sampleDirectorActorMotion(
  shot: DirectorShot,
  element: DirectorElement,
  frame: number,
  fps = 24,
): DirectorActorMotionSample {
  const track = shot.actorTracks.find((item) => item.elementId === element.id)
  let previous: DirectorPoseKey | undefined
  let next: DirectorPoseKey | undefined
  for (const key of shot.poseKeys ?? []) {
    if (key.elementId !== element.id) continue
    if (key.frame <= frame && (!previous || key.frame > previous.frame)) previous = key
    if (key.frame > frame && (!next || key.frame < next.frame)) next = key
  }
  const poseId = previous?.poseId ?? element.poseId
  const start = next ? Math.max(previous?.frame ?? 0, next.frame - next.blendFrames) : 0
  if (next && frame > start && poseId !== next.poseId) {
    // Evaluate both poses at the same absolute time, including any path gait.
    const plain = { ...shot, poseKeys: undefined }
    const from = sampleDirectorActorMotion(plain, { ...element, poseId }, frame, fps)
    const to = sampleDirectorActorMotion(plain, { ...element, poseId: next.poseId }, frame, fps)
    from.rigOptions.transition = { to: to.rigOptions, amount: interpolationAmount('smooth', (frame - start) / (next.frame - start)) }
    return from
  }
  const baseOptions: DirectorActorRigOptions = {
    color: element.color, bodyType: element.bodyType, heightM: element.heightM, poseId,
  }
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 24
  const actorTransform = sampleDirectorActorTransform(shot, element, frame, safeFps)
  const pathLength = track ? directorActorPathLength(track) : 0
  const durationFrames = track ? track.endFrame - track.startFrame : 0
  if (track?.motion === 'jump') {
    const timeSec = (frame - track.startFrame) / safeFps
    const flightSec = Math.max(1, durationFrames) / safeFps
    const phase = Math.max(0, Math.min(1, timeSec / flightSec))
    const airborne = timeSec >= 0 && timeSec < flightSec
    const first = track.points[0], last = track.points.at(-1)!
    const horizontal = Math.hypot(last.x - first.x, last.z - first.z)
    const velocityY = (last.y - first.y + 4.905 * Math.min(1, flightSec) ** 2 * (1 - 2 * phase)) / flightSec
    const speed = Math.hypot(horizontal / flightSec, velocityY)
    const jump = { timeSec, flightSec }
    return { transform: actorTransform, hasTrack: true, distanceM: phase * horizontal,
      speedMps: airborne ? speed : 0, referenceSpeedMps: horizontal / flightSec,
      phase, strideM: 0, weight: airborne ? 1 : 0, motion: 'jump',
      rigOptions: { ...baseOptions, jump } }
  }
  if (!track || durationFrames <= 0 || pathLength <= 1e-6) {
    if (!track && poseId === 'walk') {
      const speed = DIRECTOR_GAIT_DEFINITION.walk.nominalSpeedMps
      const metrics = resolveDirectorGaitMetrics({ ...baseOptions, speedMps: speed })
      const phase = Math.max(0, Number.isFinite(frame) ? frame : 0) / safeFps * metrics.cyclesPerSecond
      return { transform: actorTransform, hasTrack: false, distanceM: 0, speedMps: 0, referenceSpeedMps: speed,
        phase, strideM: metrics.strideM * Math.abs(element.transform.scale.z), weight: 1, motion: 'walk',
        rigOptions: { ...baseOptions, motion: 'walk', motionPhase: phase, motionSpeedMps: speed, motionStrideM: metrics.strideM } }
    }
    return { transform: actorTransform, hasTrack: Boolean(track), distanceM: 0, speedMps: 0,
      referenceSpeedMps: 0, phase: 0, strideM: 0, weight: 0, motion: track?.motion ?? 'walk', rigOptions: baseOptions }
  }
  const { amount, weight, cruiseFrames } = directorActorTrackTiming(track, frame, safeFps)
  const distanceM = amount * pathLength
  const referenceSpeedMps = pathLength / (cruiseFrames / safeFps)
  // The gait is authored in actor-local metres. Scene scale along the actor's
  // forward axis changes the actual stride, but must not change path blocking.
  const forwardScale = Math.max(0.001, Math.abs(element.transform.scale.z))
  const gaitSpeedMps = referenceSpeedMps / forwardScale
  const metrics = resolveDirectorGaitMetrics({ bodyType: element.bodyType,
    heightM: element.heightM, speedMps: gaitSpeedMps, motion: track.motion })
  // Fit whole steps between the two authored marks, starting and finishing
  // with the pelvis over a supporting foot instead of fading in mid-stride.
  const idealSteps = 2 * pathLength / (metrics.strideM * forwardScale)
  // On short paths rounding down can force nearly 1.5 times the calibrated
  // reach. Take an extra step instead of folding the body into the corner.
  const steps = Math.max(1, Math.round(idealSteps), Math.ceil(idealSteps / 1.10))
  const strideM = 2 * pathLength / steps
  const phase = distanceM / strideM
  const lead = metrics.stanceFraction * DIRECTOR_GAIT_DEFINITION[track.motion].strikeShare
  return {
    transform: actorTransform, hasTrack: true, distanceM,
    speedMps: weight * referenceSpeedMps,
    referenceSpeedMps, phase, strideM, weight, motion: track.motion,
    rigOptions: { ...baseOptions, motionPhase: phase + lead, motionSpeedMps: gaitSpeedMps,
      motionStrideM: strideM / forwardScale, motionWeight: weight, motion: track.motion,
      motionSteps: pathFootprints(track, actorTransform, distanceM, strideM, metrics.stanceFraction, lead) },
  }
}

export interface DirectorActorProximityWarning {
  elementIds: [string, string]
  frame: number
  distanceM: number
  recommendedDistanceM: number
  message: string
}

/** Advisory capsule clearance, not a mesh collision solver. Never changes blocking. */
export function directorActorProximityWarnings(
  shot: DirectorShot,
  elements: DirectorElement[],
  fps = 24,
): DirectorActorProximityWarning[] {
  const actors = elements.filter((element) => element.kind === 'actor' && element.visible)
  const tracks = new Map(shot.actorTracks.map((track) => [track.elementId, track]))
  const moving = actors.map((actor, index) => tracks.has(actor.id) ? index : -1).filter((index) => index >= 0)
  if (actors.length < 2 || moving.length === 0) return []
  const maxFrame = directorMaxFrame(shot, fps)
  const steps = Math.min(600, Math.max(1, Math.ceil(shot.durationSec * 8)))
  const warnings = new Map<string, DirectorActorProximityWarning>()
  const profiles = new Map(DIRECTOR_BODY_PROFILES.map((profile) => [profile.id, profile]))
  const radii = actors.map((actor) => {
    const profile = profiles.get(actor.bodyType ?? 'standard') ?? DIRECTOR_BODY_PROFILES[0]
    const height = actor.heightM ?? profile.defaultHeightM
    return 0.28 * (height / 1.72) * profile.shoulder * Math.max(Math.abs(actor.transform.scale.x), Math.abs(actor.transform.scale.z))
  })
  const heights = actors.map((actor) => (actor.heightM ?? 1.72) * Math.abs(actor.transform.scale.y))
  // A cell is at least as wide as the largest possible pair clearance, so a
  // fixed 3x3 query remains conservative even for unusually large actor scales.
  const largestRadius = radii.reduce((largest, radius) => Math.max(largest, radius), 0)
  const cellSize = Math.max(2.4, largestRadius * 2 + .12)
  const positions = actors.map((actor) => actor.transform.position)
  const stationaryBuckets = new Map<string, number[]>()
  const addToBucket = (buckets: Map<string, number[]>, index: number) => {
    const position = positions[index]
    const key = `${Math.floor(position.x / cellSize)}/${Math.floor(position.z / cellSize)}`
    const bucket = buckets.get(key) ?? []
    bucket.push(index)
    buckets.set(key, bucket)
  }
  actors.forEach((actor, index) => { if (!tracks.has(actor.id)) addToBucket(stationaryBuckets, index) })
  for (let sample = 0; sample <= steps; sample += 1) {
    const frame = maxFrame * sample / steps
    const movingBuckets = new Map<string, number[]>()
    const candidateBuckets = [stationaryBuckets, movingBuckets]
    for (const index of moving) {
      positions[index] = sampleDirectorActorPosition(tracks.get(actors[index].id)!, frame, fps)
      const position = positions[index]
      const cellX = Math.floor(position.x / cellSize)
      const cellZ = Math.floor(position.z / cellSize)
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const key = `${cellX + dx}/${cellZ + dz}`
          for (const buckets of candidateBuckets) for (const other of buckets.get(key) ?? []) {
            if (Math.abs(position.y - positions[other].y) > Math.max(heights[index], heights[other])) continue
            const distance = Math.hypot(position.x - positions[other].x, position.z - positions[other].z)
            const recommended = radii[index] + radii[other] + .12
            if (distance >= recommended) continue
            const pair = [actors[other].id, actors[index].id].sort() as [string, string]
            const pairId = pair.join('/')
            if (warnings.has(pairId) || warnings.size < 12) {
              const previous = warnings.get(pairId)
              if (!previous || previous.distanceM > distance) warnings.set(pairId, {
                elementIds: pair, frame, distanceM: distance, recommendedDistanceM: recommended,
                message: `${actors[other].name} 与 ${actors[index].name} 在约 ${(frame / fps).toFixed(1)} 秒距离过近，请检查擦肩与摆臂空间`,
              })
              if (warnings.size >= 12) return [...warnings.values()]
            }
          }
        }
      }
      addToBucket(movingBuckets, index)
    }
  }
  return [...warnings.values()]
}


export function removeDirectorActorTrack(project: DirectorProject, shotId: string, elementId: string): DirectorProject {
  const element = project.elements.find((item) => item.id === elementId)
  if (!element || element.locked) return project
  return {
    ...project,
    shots: project.shots.map((shot) => shot.id === shotId && !shot.locked
      ? { ...shot, actorTracks: shot.actorTracks.filter((track) => track.elementId !== elementId) }
      : shot),
  }
}

/** Applies the shot's actor target constraint after sampling the free camera curve. */
export function sampleDirectorConstrainedCamera(
  shot: DirectorShot,
  elements: DirectorElement[],
  frame: number,
): DirectorCameraView {
  const base = sampleDirectorCamera(shot, frame)
  const constraint = shot.cameraConstraint
  if (constraint.mode === 'free' || !constraint.targetElementId) return base
  const actor = elements.find((element) => element.id === constraint.targetElementId && element.kind === 'actor')
  if (!actor) return base
  // Follow offsets are in metres relative to the actor's heading. They use
  // the path heading directly, independent of the model's mirror correction.
  const actorTransform = sampleActorPathTransform(shot, actor, frame, 24, 0)
  const target = {
    x: actorTransform.position.x + constraint.targetOffset.x,
    y: actorTransform.position.y + constraint.targetOffset.y,
    z: actorTransform.position.z + constraint.targetOffset.z,
  }
  if (constraint.mode === 'look-at') return { ...base, target }
  const yaw = actorTransform.rotation.y * Math.PI / 180
  const offset = constraint.followOffset
  const rotatedOffset = {
    x: offset.x * Math.cos(yaw) + offset.z * Math.sin(yaw),
    y: offset.y,
    z: -offset.x * Math.sin(yaw) + offset.z * Math.cos(yaw),
  }
  return {
    ...base,
    position: {
      x: actorTransform.position.x + rotatedOffset.x,
      y: actorTransform.position.y + rotatedOffset.y,
      z: actorTransform.position.z + rotatedOffset.z,
    },
    target,
  }
}

/** Samples the persisted camera curve at an integer or fractional 24fps timeline position. */
export function sampleDirectorCamera(shot: DirectorShot, frame: number): DirectorCameraView {
  const keyframes = [...shot.cameraKeyframes].sort((a, b) => a.frame - b.frame)
  const fallback = { position: clone(shot.position), target: clone(shot.target), fov: shot.fov }
  if (keyframes.length === 0) return fallback
  const clampedFrame = Math.max(0, Number.isFinite(frame) ? frame : 0)
  const rightIndex = keyframes.findIndex((keyframe) => keyframe.frame >= clampedFrame)
  if (rightIndex === 0) return clone(keyframes[0])
  if (rightIndex < 0) return clone(keyframes[keyframes.length - 1])
  const left = keyframes[rightIndex - 1]
  const right = keyframes[rightIndex]
  if (right.frame === clampedFrame || right.frame === left.frame) return clone(right)
  const amount = interpolationAmount(left.interpolation, (clampedFrame - left.frame) / (right.frame - left.frame))
  return {
    position: lerpVec3(left.position, right.position, amount),
    target: lerpVec3(left.target, right.target, amount),
    fov: lerp(left.fov, right.fov, amount),
  }
}


export function removeDirectorCameraKeyframe(
  project: DirectorProject,
  shotId: string,
  frame: number,
): DirectorProject {
  if (frame === 0) return project
  return {
    ...project,
    shots: project.shots.map((shot) => {
      if (shot.id !== shotId || shot.locked) return shot
      const target = shot.cameraKeyframes.find((keyframe) => keyframe.frame === frame)
      if (!target || target.locked) return shot
      return { ...shot, cameraKeyframes: shot.cameraKeyframes.filter((keyframe) => keyframe.id !== target.id) }
    }),
  }
}

/**
 * Clean up known legacy fields. Never auto-save a blank replacement for
 * documents from a newer editor or a damaged project.
 */
export function normalizeDirectorProject(value: unknown, fallbackName = '未命名导演场景'): DirectorProject {
  const candidate = value && typeof value === 'object' && Array.isArray((value as Record<string, unknown>).shots)
    ? {
        ...(value as Record<string, unknown>),
        shots: ((value as Record<string, unknown>).shots as unknown[]).map((shot) => {
          if (!shot || typeof shot !== 'object') return shot
          const { elementStates: _legacyElementStates, ...rest } = shot as Record<string, unknown>
          return rest
        }),
      }
    : value
  const parsed = directorProjectSchema.safeParse(candidate)
  if (!parsed.success) {
    if (value == null) return createDefaultDirectorProject(fallbackName)
    throw Object.assign(new Error('场景格式不兼容或数据不完整，请升级后重新打开。已保留原场景。'), {
      code: 'UNSUPPORTED_DIRECTOR_SCENE',
    })
  }
  const source = parsed.data as DirectorProject
  const elementIds = new Set<string>()
  const elements = source.elements.filter((element) => {
    if (elementIds.has(element.id)) return false
    elementIds.add(element.id)
    return true
  }).map((element) => {
    if (element.kind !== 'actor' && element.kind !== 'crowd') return element
    return {
      ...element,
      // Retain legacy wire compatibility while using the current skeletal actor.
      actorModelId: 'director-rig-v1' as const,
      bodyType: element.bodyType ?? 'standard' as const,
      heightM: element.heightM ?? 1.72,
      poseId: element.poseId ?? 'stand' as const,
    }
  })
  const shotIds = new Set<string>()
  const shots = source.shots.filter((shot) => {
    if (shotIds.has(shot.id)) return false
    shotIds.add(shot.id)
    return true
  }).map((shot) => {
    const maxFrame = Math.max(0, Math.ceil(shot.durationSec * source.fps) - 1)
    const keyframeIds = new Set<string>()
    const cameraKeyframes = shot.cameraKeyframes.filter((keyframe) => {
      if (keyframe.frame > maxFrame || keyframeIds.has(keyframe.id)) return false
      keyframeIds.add(keyframe.id)
      return true
    })
    const frameZeroIndex = cameraKeyframes.findIndex((keyframe) => keyframe.frame === 0)
    const frameZero = {
      id: frameZeroIndex >= 0 ? cameraKeyframes[frameZeroIndex].id : directorId('camera-keyframe'),
      frame: 0,
      position: clone(shot.position),
      target: clone(shot.target),
      fov: shot.fov,
      interpolation: frameZeroIndex >= 0 ? cameraKeyframes[frameZeroIndex].interpolation : 'smooth' as const,
      locked: frameZeroIndex >= 0 ? cameraKeyframes[frameZeroIndex].locked : undefined,
    }
    const normalizedKeyframes = frameZeroIndex >= 0
      ? cameraKeyframes.map((keyframe, index) => index === frameZeroIndex ? frameZero : keyframe)
      : [frameZero, ...cameraKeyframes]
    const actorTracks = shot.actorTracks.filter((track) => (
      elementIds.has(track.elementId)
      && elements.some((element) => element.id === track.elementId && element.kind === 'actor')
    )).map((track) => ({
      ...track,
      startFrame: Math.min(maxFrame, track.startFrame),
      endFrame: Math.min(maxFrame, Math.max(track.startFrame, track.endFrame)),
    }))
    const cameraConstraint = shot.cameraConstraint.targetElementId
      && !elementIds.has(shot.cameraConstraint.targetElementId)
      ? { ...shot.cameraConstraint, mode: 'free' as const, targetElementId: undefined }
      : shot.cameraConstraint
    return {
      ...shot,
      ...(shot.poseKeys && { poseKeys: shot.poseKeys.filter(key => key.frame <= maxFrame && elements.some(e => e.id === key.elementId && e.kind === 'actor')) }),
      cameraKeyframes: normalizedKeyframes,
      actorTracks,
      cameraConstraint,
    }
  })
  if (shots.length === 0) return createDefaultDirectorProject(source.name || fallbackName)
  return {
    ...source,
    elements,
    shots,
    activeShotId: shots.some((shot) => shot.id === source.activeShotId) ? source.activeShotId : shots[0].id,
  }
}

export const DIRECTOR_POSES = DIRECTOR_ACTOR_POSES

export const DIRECTOR_ACTOR_MODEL_OPTIONS = DIRECTOR_ACTOR_MODELS
export const DIRECTOR_BODY_TYPE_OPTIONS = DIRECTOR_BODY_PROFILES.map(({ id, label, defaultHeightM }) => ({ id, label, defaultHeightM }))
export type { DirectorActorModelId, DirectorBodyType }

export { validateDirectorProject } from '../../../src/director-schema.js'
