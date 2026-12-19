// Adapted from aigc_line. MIT notice: docs/third-party/aigc-line-LICENSE.txt.

import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  ArrowLeft, Box, Camera, Check, ChevronRight, Clapperboard, Diamond,
  EyeOff, Film, ImagePlus, Layers, ListTree, LockKeyhole, Move,
  PanelLeft, PanelRight, Pause, Play, Plus, Redo2, RotateCw, Rows3, Scaling,
  Settings2, SkipBack, SlidersHorizontal, StepBack, StepForward, Undo2, UserRound,
  UsersRound, Video,
} from 'lucide-react'
import { createPortal, flushSync } from 'react-dom'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { Grid, Line, OrbitControls, PerspectiveCamera, TransformControls } from '@react-three/drei'
import * as THREE from 'three'
import type {
  DirectorActorTrack,
  DirectorActorModelId,
  DirectorAspectRatio,
  DirectorBodyType,
  DirectorCameraConstraintMode,
  DirectorElement,
  DirectorElementKind,
  DirectorPoseId,
  DirectorProject,
  DirectorShot,
  DirectorTransformMode,
  DirectorVec3,
} from './lib/director.types'
import {
  addDirectorElement,
  createDirectorElement,
  createDirectorShot,
  duplicateDirectorElement,
  directorActorPathPoints,
  directorActorProximityWarnings,
  DIRECTOR_ASPECT_RATIOS,
  DIRECTOR_ACTOR_MODEL_OPTIONS,
  DIRECTOR_BODY_TYPE_OPTIONS,
  DIRECTOR_POSES,
  directorCropRect,
  directorDurationTrimWarning,
  directorId,
  type DirectorCameraView,
  directorMaxFrame,
  type DirectorCropRect,
  normalizeDirectorProject,
  patchDirectorShot,
  removeDirectorActorTrack,
  removeDirectorCameraKeyframe,
  sampleDirectorActorMotion,
  sampleDirectorConstrainedCamera,
  setDirectorDefaultShot,
  removeDirectorElement,
  updateDirectorElement,
  upsertDirectorActorTrack,
  upsertDirectorCameraKeyframe,
  validateDirectorProject,
  vec3,
} from './lib/director-model'
import { RiggedActorModel } from './RiggedActorModel'
import type { DirectorActorRigOptions } from './lib/actor-rig'
import { DIRECTOR_STAGE_LIGHTS } from './lib/director-lighting'
import { DirectorPrimitive } from './DirectorPrimitive'
import { DirectorAssetLibrary } from './DirectorAssetLibrary'
import { createDirectorHistory, moveDirectorHistory, recordDirectorEdit } from './lib/director-history'
import './director-utilities.css'
import './director.css'
import { boundedExportWait, encodeDirectorWebM } from './director-video-export'
import { CameraCurve, PoseEditor, PoseTracks } from './DirectorKeyframes'
import { type DirectorPass, createDirectorFrameOutput, renderDirectorFrame, type DirectorFrameOutput } from './director-frame-output'

type ViewMode = 'director' | 'camera'

interface DirectorOutput {
  node: { id: string; data: { title: string } }
}
interface RenderRequest {
  format: 'png' | 'webm'
  shotId?: string
  frame?: number
  onDone: (output: DirectorOutput) => void
  onError: (message: string) => void
}

interface DirectorStageDialogProps {
  renderRequest?: RenderRequest
  project: DirectorProject
  onChange: (project: DirectorProject) => Promise<void>
  onClose: () => void
  onCapture: (pngDataUrl: string, shot: DirectorShot, project: DirectorProject, frame: number, pass: DirectorPass) => Promise<DirectorOutput>
  onExportVideo: (webmData: ArrayBuffer, shot: DirectorShot, project: DirectorProject, pass: DirectorPass) => Promise<DirectorOutput>
  projectTitle: string
  onReload: () => void
  incomingScene?: { revision: number; document: DirectorProject }
  onIncomingSceneApply: (revision: number, document: DirectorProject) => boolean
  savedUpdatedAt: number
  onDraftChange: (project: DirectorProject) => void
}

const clone = <T,>(value: T): T => structuredClone(value)
const FLUSH_TRANSFORMS_EVENT = 'director-flush-transforms'
const vector = (value: DirectorVec3): [number, number, number] => [value.x, value.y, value.z]
const degrees = (radians: number): number => Math.round(THREE.MathUtils.radToDeg(radians) * 1000) / 1000
const radians = (value: DirectorVec3): [number, number, number] => (
  [THREE.MathUtils.degToRad(value.x), THREE.MathUtils.degToRad(value.y), THREE.MathUtils.degToRad(value.z)]
)

const TIMELINE_HEADER_WIDTH = 112

function formatTimelineTimecode(frame: number, fps: number): string {
  const safeFps = Math.max(1, Math.round(fps))
  const safeFrame = Math.max(0, Math.floor(frame))
  const totalSeconds = Math.floor(safeFrame / safeFps)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const frames = safeFrame % safeFps
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}:${String(frames).padStart(2, '0')}`
}

function createTimelineTicks(durationSec: number): Array<{ seconds: number; label: string }> {
  const safeDuration = Math.max(0, durationSec)
  const targetStep = safeDuration / 8
  const step = [0.5, 1, 2, 5, 10, 15, 30, 60].find((candidate) => candidate >= targetStep) ?? 60
  const ticks = Array.from(
    { length: Math.floor(safeDuration / step) + 1 },
    (_, index) => index * step,
  )
  if (ticks[ticks.length - 1] !== safeDuration) ticks.push(safeDuration)
  return ticks.map((seconds) => ({
    seconds,
    label: seconds < 60
      ? `${seconds.toFixed(step < 1 ? 1 : 0)}s`
      : `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`,
  }))
}

function ElementVisual({ element, motionOptions }: { element: DirectorElement; motionOptions?: DirectorActorRigOptions }) {
  if (element.kind === 'actor' || element.kind === 'crowd') {
    const crowd = element.kind === 'crowd'
    return <RiggedActorModel
      {...(motionOptions ?? { color: element.color, heightM: element.heightM, poseId: element.poseId, bodyType: element.bodyType })}
      rows={crowd ? element.rows ?? 2 : 1} columns={crowd ? element.columns ?? 4 : 1} spacing={element.spacing}
    />
  }
  return <DirectorPrimitive element={element} />
}

function SceneElement({
  element,
  motionOptions,
  selected,
  mode,
  helpersVisible,
  onSelect,
  onPathPoint,
  onTransformStart,
  onTransformEnd,
  onTransform,
}: {
  element: DirectorElement
  motionOptions?: DirectorActorRigOptions
  selected: boolean
  mode: DirectorTransformMode
  helpersVisible: boolean
  onSelect: () => void
  onPathPoint?: (point: DirectorVec3) => void
  onTransformStart: () => void
  onTransformEnd: () => void
  onTransform: (element: DirectorElement) => void
}) {
  const objectRef = useRef<THREE.Group>(null!)
  const draggingRef = useRef(false)
  const pendingTransformRef = useRef<DirectorElement['transform'] | null>(null)
  const elementRef = useRef(element)
  const onTransformRef = useRef(onTransform)
  const onTransformEndRef = useRef(onTransformEnd)
  elementRef.current = element
  onTransformRef.current = onTransform
  onTransformEndRef.current = onTransformEnd

  const readObjectTransform = (): DirectorElement['transform'] | null => {
    const object = objectRef.current
    if (!object) return null
    return {
      position: vec3(object.position.x, object.position.y, object.position.z),
      rotation: vec3(degrees(object.rotation.x), degrees(object.rotation.y), degrees(object.rotation.z)),
      scale: vec3(object.scale.x, object.scale.y, object.scale.z),
    }
  }

  const finishTransform = () => {
    if (!draggingRef.current) return
    draggingRef.current = false
    const nextTransform = pendingTransformRef.current ?? readObjectTransform()
    pendingTransformRef.current = null
    if (nextTransform) {
      onTransformRef.current({ ...elementRef.current, transform: nextTransform })
    }
    onTransformEndRef.current()
  }

  useEffect(() => {
    const finish = () => finishTransform()
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', finish)
    window.addEventListener(FLUSH_TRANSFORMS_EVENT, finish)
    return () => {
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', finish)
      window.removeEventListener(FLUSH_TRANSFORMS_EVENT, finish)
    }
  }, [])
  const content = (
    <group
      ref={objectRef}
      position={vector(element.transform.position)}
      rotation={radians(element.transform.rotation)}
      scale={vector(element.transform.scale)}
      onPointerDown={(event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation()
        if (onPathPoint && event.nativeEvent.ctrlKey) {
          onPathPoint(vec3(event.point.x, event.point.y, event.point.z))
        }
      }}
      onDoubleClick={(event) => {
        event.stopPropagation()
        if (onPathPoint) return
        onSelect()
      }}
    >
      <ElementVisual element={element} motionOptions={motionOptions} />
    </group>
  )
  if (!selected || element.locked || !helpersVisible) return content
  return (
    <>
      {content}
      <TransformControls
        object={objectRef}
        mode={mode}
        onMouseDown={() => {
          draggingRef.current = true
          pendingTransformRef.current = readObjectTransform()
          onTransformStart()
        }}
        onObjectChange={() => { pendingTransformRef.current = readObjectTransform() }}
        onMouseUp={finishTransform}
      />
    </>

  )
}

function ActorPathPoint({
  point,
  index,
  selected,
  editable,
  onSelect,
  onMove,
}: {
  point: DirectorVec3
  index: number
  selected: boolean
  editable: boolean
  onSelect: () => void
  onMove: (point: DirectorVec3) => void
}) {
  const objectRef = useRef<THREE.Group>(null!)
  const pendingRef = useRef<DirectorVec3 | null>(null)
  const draggingRef = useRef(false)
  const onMoveRef = useRef(onMove)
  onMoveRef.current = onMove
  useEffect(() => {
    if (!draggingRef.current) objectRef.current?.position.set(point.x, point.y + 0.035, point.z)
  }, [point])
  const finish = () => {
    if (!draggingRef.current) return
    draggingRef.current = false
    const next = pendingRef.current
    pendingRef.current = null
    if (next) onMoveRef.current(next)
  }
  useEffect(() => {
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', finish)
    window.addEventListener(FLUSH_TRANSFORMS_EVENT, finish)
    return () => {
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', finish)
      window.removeEventListener(FLUSH_TRANSFORMS_EVENT, finish)
    }
  }, [])
  const marker = (
    <group
      ref={objectRef}
      position={[point.x, point.y + 0.035, point.z]}
      onPointerDown={(event) => { event.stopPropagation(); onSelect() }}
    >
      <mesh>
        <sphereGeometry args={[index === 0 ? 0.1 : 0.075, 12, 8]} />
        <meshStandardMaterial color={selected ? '#fff7cf' : index === 0 ? '#fff1a8' : '#d4af37'} emissive={selected ? '#9b7914' : '#5f4b09'} />
      </mesh>
    </group>
  )
  if (!editable || !selected) return marker
  return (
    <>
      {marker}
      <TransformControls
        object={objectRef}
        mode="translate"
        onMouseDown={() => { draggingRef.current = true }}
        onObjectChange={() => {
          const position = objectRef.current.position
          pendingRef.current = vec3(position.x, position.y - 0.035, position.z)
        }}
        onMouseUp={finish}
      />
    </>
  )
}

function ActorPathGuide({
  track,
  editable,
  selectedPointIndex,
  onSelectPoint,
  onMovePoint,
}: {
  track: DirectorActorTrack
  editable: boolean
  selectedPointIndex: number | null
  onSelectPoint: (index: number) => void
  onMovePoint: (index: number, point: DirectorVec3) => void
}) {
  const points = directorActorPathPoints(track).map((point) => [point.x, point.y + 0.035, point.z] as [number, number, number])
  if (points.length < 2) return null
  return (
    <group>
      <Line points={points} color="#e8c766" lineWidth={2.5} />
      {track.points.map((point, index) => (
        <ActorPathPoint
          key={index}
          point={point}
          index={index}
          editable={editable}
          selected={selectedPointIndex === index}
          onSelect={() => onSelectPoint(index)}
          onMove={(next) => onMovePoint(index, next)}
        />
      ))}
    </group>
  )
}

function CameraPathGuide({ shot, elements, fps }: { shot: DirectorShot; elements: DirectorElement[]; fps: number }) {
  const points = useMemo(() => {
    const maxFrame = directorMaxFrame(shot, fps)
    const step = Math.max(1, Math.floor(maxFrame / 48))
    const frames = Array.from({ length: Math.ceil(maxFrame / step) + 1 }, (_, index) => Math.min(maxFrame, index * step))
    if (frames[frames.length - 1] !== maxFrame) frames.push(maxFrame)
    return frames.map((frame) => {
      const position = sampleDirectorConstrainedCamera(shot, elements, frame).position
      return [position.x, position.y, position.z] as [number, number, number]
    })
  }, [shot, elements, fps])
  if (points.length < 2) return null
  return <Line points={points} color="#78bfff" lineWidth={1.5} dashed dashSize={0.16} gapSize={0.1} />
}

function CameraRig({ view, rollDeg }: { view: { position: DirectorVec3; target: DirectorVec3; fov: number }; rollDeg: number }) {
  const cameraRef = useRef<THREE.PerspectiveCamera>(null!)
  // Position, orientation and projection must land in the same commit. A passive
  // effect lets R3F render one frame with the new position and the old look-at,
  // which presents as a forward/backward flash during playback.
  useLayoutEffect(() => {
    const camera = cameraRef.current
    if (!camera) return
    camera.userData.directorCamera = true
    camera.position.set(view.position.x, view.position.y, view.position.z)
    camera.up.set(0, 1, 0)
    camera.lookAt(view.target.x, view.target.y, view.target.z)
    camera.rotateZ(THREE.MathUtils.degToRad(rollDeg))
    camera.fov = view.fov
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
  }, [rollDeg, view])
  return <PerspectiveCamera ref={cameraRef} makeDefault />
}

type ReadyFrame = { frame: number; requestId: number; render: (output: DirectorFrameOutput) => HTMLCanvasElement }

function FrameCaptureBridge({ frame, requestId, ready }: { frame: number; requestId: number; ready: RefObject<ReadyFrame | null> }) {
  const state = useThree()
  useLayoutEffect(() => {
    if (!state.camera.userData.directorCamera) return
    const value: ReadyFrame = {
      frame, requestId,
      render: (output) => renderDirectorFrame(state.gl, state.scene, state.camera, output),
    }
    ready.current = value
    return () => { if (ready.current === value) ready.current = null }
  })
  return null
}

function CameraMarker({
  shot,
  view,
  active,
  selected,
  mode,
  onSelect,
  onTransform,
}: {
  shot: DirectorShot
  view: { position: DirectorVec3; target: DirectorVec3; fov: number }
  active: boolean
  selected: boolean
  mode: DirectorTransformMode
  onSelect: () => void
  onTransform: (view: { position: DirectorVec3; target: DirectorVec3; fov: number }, rollDeg: number) => void
}) {
  const objectRef = useRef<THREE.Group>(null!)
  const draggingRef = useRef(false)
  const pendingRef = useRef<{ view: { position: DirectorVec3; target: DirectorVec3; fov: number }; rollDeg: number } | null>(null)
  const viewRef = useRef(view)
  const shotRef = useRef(shot)
  const onTransformRef = useRef(onTransform)
  const markerPosition = useMemo(() => new THREE.Vector3(), [])
  const eyePosition = useMemo(() => new THREE.Vector3(), [])
  viewRef.current = view
  shotRef.current = shot
  onTransformRef.current = onTransform

  // A new shot initially occupies the director camera's exact position.
  // Hide its marker nearby so the lens cone cannot fill the entire viewport.
  useFrame(({ camera }) => {
    const object = objectRef.current
    if (!object) return
    object.getWorldPosition(markerPosition)
    camera.getWorldPosition(eyePosition)
    object.visible = markerPosition.distanceToSquared(eyePosition) >= 1
  })

  useEffect(() => {
    const object = objectRef.current
    if (!object || draggingRef.current) return
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(view.position.x, view.position.y, view.position.z)
    camera.up.set(0, 1, 0)
    camera.lookAt(view.target.x, view.target.y, view.target.z)
    camera.rotateZ(THREE.MathUtils.degToRad(shot.rollDeg))
    object.position.copy(camera.position)
    object.quaternion.copy(camera.quaternion)
  }, [shot.rollDeg, view])

  const readCamera = () => {
    const object = objectRef.current
    if (!object) return null
    const position = object.position.clone()
    const distance = Math.max(0.25, new THREE.Vector3(
      viewRef.current.target.x - viewRef.current.position.x,
      viewRef.current.target.y - viewRef.current.position.y,
      viewRef.current.target.z - viewRef.current.position.z,
    ).length())
    const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(object.quaternion).normalize()
    const target = position.clone().add(direction.multiplyScalar(distance))
    const baseCamera = new THREE.PerspectiveCamera()
    baseCamera.position.copy(position)
    baseCamera.up.set(0, 1, 0)
    baseCamera.lookAt(target)
    const localRotation = baseCamera.quaternion.clone().invert().multiply(object.quaternion)
    const rollDeg = degrees(new THREE.Euler().setFromQuaternion(localRotation, 'XYZ').z)
    return {
      view: {
        position: vec3(position.x, position.y, position.z),
        target: vec3(target.x, target.y, target.z),
        fov: viewRef.current.fov,
      },
      rollDeg,
    }
  }

  const finishTransform = () => {
    if (!draggingRef.current) return
    draggingRef.current = false
    const next = pendingRef.current ?? readCamera()
    pendingRef.current = null
    if (next) onTransformRef.current(next.view, next.rollDeg)
  }

  useEffect(() => {
    const finish = () => finishTransform()
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', finish)
    window.addEventListener(FLUSH_TRANSFORMS_EVENT, finish)
    return () => {
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', finish)
      window.removeEventListener(FLUSH_TRANSFORMS_EVENT, finish)
    }
  }, [])

  const marker = (
    <group ref={objectRef} onPointerDown={(event) => { if (!objectRef.current?.visible) return; event.stopPropagation(); onSelect() }}>
      <mesh>
        <boxGeometry args={[0.32, 0.22, 0.45]} />
        <meshStandardMaterial color={active ? '#e8c766' : '#76839b'} emissive={active ? '#604d0e' : '#000000'} />
      </mesh>
      <mesh position={[0, 0, -0.3]} rotation={[Math.PI / 2, 0, 0]}>
        <coneGeometry args={[0.16, 0.28, 16]} />
        <meshStandardMaterial color={active ? '#f0d98c' : '#9aa4b6'} />
      </mesh>
    </group>
  )
  if (!selected || mode === 'scale' || shot.locked) return marker
  return (
    <>
      {marker}
      <TransformControls
        object={objectRef}
        mode={mode}
        onMouseDown={() => { draggingRef.current = true; pendingRef.current = readCamera() }}
        onObjectChange={() => { pendingRef.current = readCamera() }}
        onMouseUp={finishTransform}
      />
    </>
  )
}

function NumberField({ label, value, step = 0.1, disabled = false, onChange }: { label: string; value: number; step?: number; disabled?: boolean; onChange: (value: number) => void }) {
  return (
    <label className="director-number-field">
      <span>{label}</span>
      <input
        type="number"
        value={Number(value.toFixed(3))}
        step={step}
        disabled={disabled}
        onChange={(event) => { const next = Number(event.target.value); if (Number.isFinite(next)) onChange(next) }}
        className="nodrag min-w-0 rounded-md border border-white/10 bg-black/25 px-2 py-1.5 text-[11px] normal-case text-white/75 outline-none focus:border-[#ffc467]/50"
      />
    </label>
  )
}

// Uncommitted digits belong to the input. Applying "1" while typing "10" can
// otherwise permanently trim camera keys and actor tracks from a five-second shot.
function TrackFrameField({ label, value, disabled, onChange }: {
  label: string; value: number; disabled: boolean; onChange: (frame: number) => void
}) {
  return (
    <label className="director-number-field">
      <span>{label}</span>
      <input key={value} type="number" step={1} defaultValue={value} disabled={disabled}
        onKeyDown={event => {
          if (event.key === 'Escape') event.currentTarget.value = String(value)
          if (event.key === 'Enter' || event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's')) {
            event.currentTarget.blur()
          }
        }}
        onBlur={({ currentTarget: input }) => {
          const frame = input.valueAsNumber
          input.value = String(value)
          if (Number.isFinite(frame) && frame !== value) onChange(frame)
        }}
      />
    </label>
  )
}

function ShotDurationField({ shot, fps, onCommit }: { shot: DirectorShot; fps: number; onCommit: (seconds: number) => void }) {
  return (
    <label className="director-number-field">
      <span>时长</span>
      <input
        key={JSON.stringify([shot.id, shot.durationSec])}
        type="number" step="any" min={1 / fps} max={600} title="时长（秒），按回车确认，按 Esc 取消"
        disabled={shot.locked}
        defaultValue={shot.durationSec}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.currentTarget.value = String(shot.durationSec)
          if (event.key === 'Enter' || event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's')) {
            event.currentTarget.blur()
          }
        }}
        onBlur={({ currentTarget: input }) => {
          const seconds = input.valueAsNumber
          const valid = input.validity.valid && Number.isFinite(seconds)
          input.value = String(shot.durationSec)
          if (!valid || seconds === shot.durationSec) return
          const warning = directorDurationTrimWarning(shot, fps, seconds)
          if (!warning || window.confirm(warning)) onCommit(seconds)
        }}
      />
    </label>
  )
}

function VectorFields({ label, value, disabled = false, onChange }: { label: string; value: DirectorVec3; disabled?: boolean; onChange: (value: DirectorVec3) => void }) {
  return (
    <div className="director-vector-field">
      <p>{label}</p>
      <div className="flex gap-1.5">
        {(['x', 'y', 'z'] as const).map((axis) => (
          <NumberField key={axis} label={axis} value={value[axis]} disabled={disabled} onChange={(next) => onChange({ ...value, [axis]: next })} />
        ))}
      </div>
    </div>
  )
}

export function DirectorStageDialog({ project, onChange, onClose, onCapture, onExportVideo, projectTitle, onReload, incomingScene, onIncomingSceneApply, savedUpdatedAt, onDraftChange, renderRequest }: DirectorStageDialogProps) {
  const [draft, setDraft] = useState<DirectorProject>(() => normalizeDirectorProject(clone(project), project?.name))
  const [autoSaveState, setAutoSaveState] = useState<'saved' | 'pending' | 'saving' | 'error'>('saved')
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<number | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(draft.elements[0]?.id ?? null)
  const [selectedCameraShotId, setSelectedCameraShotId] = useState<string | null>(null)
  const [viewedShotId, setViewedShotId] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<ViewMode>('director')
  const [transformMode, setTransformMode] = useState<DirectorTransformMode>('translate')
  const [capturing, setCapturing] = useState(false)
  const [outputPass, setOutputPass] = useState<DirectorPass>('scene')
  const [exporting, setExporting] = useState(false)
  const [closing, setClosing] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [remoteWaiting, setRemoteWaiting] = useState(false)
  const [remoteApplied, setRemoteApplied] = useState(false)
  const appliedRemoteRevisionRef = useRef(0)
  const [leftPanelOpen, setLeftPanelOpen] = useState(() => window.innerWidth >= 1280)
  const [rightPanelOpen, setRightPanelOpen] = useState(() => window.innerWidth >= 900)
  const [timelineOpen, setTimelineOpen] = useState(() => window.innerWidth >= 700)
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 899px)')
    const collapse = () => {
      if (narrow.matches) { setLeftPanelOpen(false); setRightPanelOpen(false); setTimelineOpen(false) }
    }
    collapse(); narrow.addEventListener('change', collapse)
    return () => narrow.removeEventListener('change', collapse)
  }, [])
  const [historyVersion, setHistoryVersion] = useState(0)
  const historyRef = useRef(createDirectorHistory())
  const [exportProgress, setExportProgress] = useState({ completed: 0, total: 0 })
  const exportAbortRef = useRef<AbortController | null>(null)
  const aliveRef = useRef(true)
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const flushDraftRef = useRef<() => Promise<void>>(async () => undefined)
  const navigationSnapshotRef = useRef<() => void>(() => undefined)
  const renderStarted = useRef(false)
  const readyFrameRef = useRef<ReadyFrame | null>(null)
  const renderRequestRef = useRef(0)
  const [renderRequestId, setRenderRequestId] = useState(0)
  const [captureError, setCaptureError] = useState('')
  const [exportNotice, setExportNotice] = useState('')
  const [currentFrame, setCurrentFrame] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [controlledCamera, setControlledCamera] = useState<DirectorCameraView | null>(null)
  const [cameraMoving, setCameraMoving] = useState(false)
  const [mouseLooking, setMouseLooking] = useState(false)
  const [pathEditingElementId, setPathEditingElementId] = useState<string | null>(null)
  const [selectedPathPointIndex, setSelectedPathPointIndex] = useState<number | null>(null)
  const glRef = useRef<THREE.WebGLRenderer | null>(null)
  const draftRef = useRef(draft)
  const onChangeRef = useRef(onChange)
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSavedUpdatedAtRef = useRef(savedUpdatedAt)
  const transformingElementIdRef = useRef<string | null>(null)
  const [canvasElement, setCanvasElement] = useState<HTMLCanvasElement | null>(null)
  const [frameRect, setFrameRect] = useState<DirectorCropRect | null>(null)
  const directorCameraRef = useRef<{ position: DirectorVec3; target: DirectorVec3; fov: number }>({
    position: vec3(7, 5, 9),
    target: vec3(0, 1, 0),
    fov: 48,
  })
  const cameraControlViewRef = useRef<DirectorCameraView | null>(null)
  const cameraDirtyRef = useRef(false)
  const currentFrameRef = useRef(0)
  const playbackRunRef = useRef(0)
  const pressedMoveKeysRef = useRef(new Set<string>())
  const mouseLookRef = useRef({ dragging: false, x: 0, y: 0 })

  // Browsing shots must not write a new scene revision and invalidate prior exports.
  const activeShotId = renderRequest?.shotId ?? viewedShotId ?? draft.activeShotId
  const activeShot = draft.shots.find((shot) => shot.id === activeShotId)
  const maxFrame = activeShot ? directorMaxFrame(activeShot, draft.fps) : 0
  const timelineTicks = useMemo(
    () => createTimelineTicks(activeShot?.durationSec ?? 0),
    [activeShot?.durationSec],
  )
  const actorElements = useMemo(
    () => draft.elements.filter((element) => element.kind === 'actor'),
    [draft.elements],
  )
  const actorMotionSamples = useMemo(() => new Map(activeShot
    ? draft.elements.filter((element) => element.kind === 'actor' || (element.kind === 'crowd' && element.poseId === 'walk'))
      .map((element) => [element.id, sampleDirectorActorMotion(activeShot, element, currentFrame, draft.fps)])
    : []), [activeShot, draft.elements, currentFrame, draft.fps])
  const renderedElements = useMemo(() => draft.elements.map((element) => {
    const sample = actorMotionSamples.get(element.id)
    return sample?.hasTrack ? { ...element, transform: sample.transform } : element
  }), [actorMotionSamples, draft.elements])
  const sampledCamera = useMemo(
    () => activeShot ? sampleDirectorConstrainedCamera(activeShot, draft.elements, currentFrame) : null,
    [activeShot, currentFrame, draft.elements],
  )
  const displayedCamera = controlledCamera ?? sampledCamera
  const displayFrame = Math.min(maxFrame, Math.max(0, Math.floor(currentFrame + 1e-6)))
  const playheadKeyframe = activeShot?.cameraKeyframes.find((keyframe) => keyframe.frame === currentFrame)
  const busy = capturing || exporting || closing
  currentFrameRef.current = currentFrame
  if (displayedCamera) cameraControlViewRef.current = displayedCamera
  const selected = draft.elements.find((element) => element.id === selectedId)
  const selectedActorTrack = selected && activeShot
    ? activeShot.actorTracks.find((track) => track.elementId === selected.id)
    : undefined
  const stationaryJump = selectedActorTrack?.motion === 'jump' && selectedActorTrack.points.length === 2 &&
    new THREE.Vector3(...vector(selectedActorTrack.points[0])).distanceTo(new THREE.Vector3(...vector(selectedActorTrack.points[1]))) <= 1e-6
  const selectedActorMotion = selected ? actorMotionSamples.get(selected.id) : undefined
  const selectedActorPathPoint = selectedActorTrack && selectedPathPointIndex !== null
    ? selectedActorTrack.points[selectedPathPointIndex]
    : undefined
  const issues = useMemo(() => validateDirectorProject(draft), [draft])
  const motionWarnings = useMemo(() => activeShot
    ? directorActorProximityWarnings(activeShot, draft.elements, draft.fps) : [], [activeShot, draft.elements, draft.fps])
  draftRef.current = draft
  onChangeRef.current = onChange

  const selectElement = (elementId: string) => {
    const transformingId = transformingElementIdRef.current
    if (transformingId && transformingId !== elementId) return
    setSelectedId(elementId)
    setSelectedCameraShotId(null)
  }

  const beginElementTransform = (elementId: string) => {
    transformingElementIdRef.current = elementId
    // A transform handle can overlap another model in screen space. Reassert
    // the controlled element so that pointer-down cannot select that model.
    setSelectedId(elementId)
    setSelectedCameraShotId(null)
  }

  const endElementTransform = (elementId: string) => {
    if (transformingElementIdRef.current === elementId) transformingElementIdRef.current = null
  }

  const persistDirectorDraft = async (source: DirectorProject): Promise<boolean> => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = null
    }
    const next = source
    if (validateDirectorProject(next).length > 0) {
      setAutoSaveState('error')
      return false
    }
    let succeeded = false
    const operation = saveQueueRef.current.catch(() => undefined).then(async () => {
      if (source.updatedAt === lastSavedUpdatedAtRef.current) { succeeded = true; return }
      if (aliveRef.current) { setAutoSaveState('saving'); setSaveError('') }
      try {
        await onChangeRef.current(next)
        lastSavedUpdatedAtRef.current = source.updatedAt
        succeeded = true
        if (aliveRef.current) { setLastAutoSavedAt(Date.now()); setAutoSaveState(draftRef.current.updatedAt === source.updatedAt ? 'saved' : 'pending') }
      } catch (error) {
        if (aliveRef.current) { setAutoSaveState('error'); setSaveError(error instanceof Error ? error.message : String(error)) }
      }
    })
    saveQueueRef.current = operation
    await operation
    return succeeded
  }

  useEffect(() => {
    if (draft.updatedAt === lastSavedUpdatedAtRef.current) return
    if (validateDirectorProject(draft).length > 0) {
      setAutoSaveState('error')
      return
    }
    setAutoSaveState('pending')
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null
      void persistDirectorDraft(draftRef.current)
    }, 600)
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }
    }
  }, [draft])

  const mutate = (recipe: (current: DirectorProject) => DirectorProject) => {
    const current = draftRef.current
    const result = recipe(current)
    if (result === current) return
    const next = { ...result, updatedAt: Math.max(Date.now(), current.updatedAt + 1) }
    historyRef.current = recordDirectorEdit(historyRef.current, current, next)
    setHistoryVersion((value) => value + 1)
    draftRef.current = next
    setDraft(next)
  }

  const undoRedo = (direction: 'undo' | 'redo') => {
    if (busy || transformingElementIdRef.current || pathEditingElementId) return
    const next = moveDirectorHistory(historyRef.current, draftRef.current, direction)
    if (next.project === draftRef.current) return
    historyRef.current = next.history
    draftRef.current = next.project
    setDraft(next.project)
    setHistoryVersion((value) => value + 1)
    setIsPlaying(false)
    setControlledCamera(null)
    setSelectedId((id) => next.project.elements.some((element) => element.id === id) ? id : null)
    setViewedShotId((id) => next.project.shots.some((shot) => shot.id === id) ? id : null)
    setSelectedCameraShotId(null)
    setSelectedPathPointIndex(null)
  }

  const updateElement = (next: DirectorElement) => {
    mutate((current) => updateDirectorElement(current, next))
  }
  const beginActorPath = () => {
    if (!activeShot || !selected || selected.kind !== 'actor' || selected.locked || activeShot.locked) return
    setViewMode('director')
    setIsPlaying(false)
    setPathEditingElementId(selected.id)
    if (selectedActorTrack) return
    const start = clone(selected.transform.position)
    mutate((current) => upsertDirectorActorTrack(current, activeShot.id, {
      id: directorId('actor-track'),
      elementId: selected.id,
      startFrame: Math.min(currentFrame, Math.max(0, maxFrame - 1)),
      endFrame: maxFrame,
      points: [start, clone(start)],
      interpolation: 'smooth',
      orientToPath: true,
      motion: 'walk',
    }))
  }

  const finishActorPath = () => {
    if (activeShot && pathEditingElementId) {
      const track = activeShot.actorTracks.find((item) => item.elementId === pathEditingElementId)
      const first = track?.points[0]
      const last = track?.points.at(-1)
      const onlyPlaceholder = track?.points.length === 2 && first && last
        && Math.hypot(first.x - last.x, first.y - last.y, first.z - last.z) <= 1e-6
      if (onlyPlaceholder && track?.motion !== 'jump') {
        mutate((current) => removeDirectorActorTrack(current, activeShot.id, pathEditingElementId))
      }
    }
    setPathEditingElementId(null)
    setSelectedPathPointIndex(null)
  }

  const updateSelectedActorTrack = (patch: Partial<DirectorActorTrack>) => {
    if (!activeShot || !selectedActorTrack) return
    mutate((current) => upsertDirectorActorTrack(current, activeShot.id, { ...selectedActorTrack, ...patch }))
  }

  const moveActorPathPoint = (index: number, point: DirectorVec3) => {
    if (!selectedActorTrack || activeShot?.locked || selected?.locked) return
    const points = selectedActorTrack.points.map((item, itemIndex) => itemIndex === index ? point : item)
    updateSelectedActorTrack({ points })
  }

  const appendActorPathPoint = (point: DirectorVec3) => {
    if (!activeShot || !pathEditingElementId) return
    const track = activeShot.actorTracks.find((item) => item.elementId === pathEditingElementId)
    if (!track) return
    const nextPoint = clone(point)
    const last = track.points[track.points.length - 1]
    if (last && Math.hypot(last.x - nextPoint.x, last.y - nextPoint.y, last.z - nextPoint.z) < 0.02) return
    const placeholder = track.points.length === 2
      && Math.hypot(
        track.points[0].x - track.points[1].x,
        track.points[0].y - track.points[1].y,
        track.points[0].z - track.points[1].z,
      ) <= 1e-6
    const points = placeholder || track.motion === 'jump' ? [track.points[0], nextPoint] : [...track.points, nextPoint]
    mutate((current) => upsertDirectorActorTrack(current, activeShot.id, { ...track, points }))
    setSelectedPathPointIndex(points.length - 1)
  }

  const undoActorPathPoint = () => {
    if (!selectedActorTrack) return
    const points = selectedActorTrack.points.length > 2
      ? selectedActorTrack.points.slice(0, -1)
      : [selectedActorTrack.points[0], clone(selectedActorTrack.points[0])]
    updateSelectedActorTrack({ points })
  }

  const clearActorPath = () => {
    if (!activeShot || !selected) return
    setPathEditingElementId(null)
    setSelectedPathPointIndex(null)
    mutate((current) => removeDirectorActorTrack(current, activeShot.id, selected.id))
  }

  const addElement = (kind: DirectorElementKind) => {
    if (busy || pathEditingElementId || transformingElementIdRef.current) return
    const next = createDirectorElement(kind, draft.elements.length)
    mutate((current) => addDirectorElement(current, next))
    setSelectedId(next.id)
    setSelectedCameraShotId(null)
  }

  const duplicateSelectedElement = () => {
    if (busy || pathEditingElementId || viewMode !== 'director' || transformingElementIdRef.current || !selectedId) return
    const current = draftRef.current
    const next = duplicateDirectorElement(current, selectedId)
    if (next === current) return
    mutate(() => next)
    setSelectedId(next.elements[next.elements.length - 1].id)
    setSelectedCameraShotId(null)
    setPathEditingElementId(null)
    setSelectedPathPointIndex(null)
  }

  const activateShot = (shot: DirectorShot) => {
    setSelectedCameraShotId(shot.id)
    setSelectedId(null)
    setPathEditingElementId(null)
    setTransformMode((mode) => mode === 'scale' ? 'translate' : mode)
    if (shot.id === activeShot?.id) return
    commitControlledCamera()
    setCameraMoving(false)
    setMouseLooking(false)
    setIsPlaying(false)
    setCurrentFrame(0)
    setViewedShotId(shot.id)
  }

  const addShotFromDirectorView = () => {
    const shot = createDirectorShot(draft.shots.length)
    const view = directorCameraRef.current
    shot.position = clone(view.position)
    shot.target = clone(view.target)
    shot.fov = view.fov
    shot.cameraKeyframes[0] = { ...shot.cameraKeyframes[0], position: clone(view.position), target: clone(view.target), fov: view.fov }
    mutate((current) => ({ ...current, shots: [...current.shots, shot], activeShotId: shot.id }))
    setViewedShotId(null)
    setSelectedCameraShotId(shot.id)
    setSelectedId(null)
    setViewMode('camera')
  }

  const updateActiveShot = (patch: Partial<DirectorShot>) => {
    if (!activeShot || activeShot.locked) return
    mutate((current) => patchDirectorShot(current, activeShot.id, patch))
  }

  const updateCameraAtPlayhead = (patch: Partial<{ position: DirectorVec3; target: DirectorVec3; fov: number }>) => {
    if (!activeShot || !displayedCamera || activeShot.locked) return
    if (activeShot.cameraConstraint.mode === 'follow' && ('position' in patch || 'target' in patch)) return
    const view = { ...displayedCamera, ...patch }
    mutate((current) => upsertDirectorCameraKeyframe(current, activeShot.id, currentFrame, view))
  }

  const transformCameraAtPlayhead = (
    shotId: string,
    view: { position: DirectorVec3; target: DirectorVec3; fov: number },
    rollDeg: number,
  ) => {
    mutate((current) => patchDirectorShot(
      upsertDirectorCameraKeyframe(current, shotId, currentFrame, view),
      shotId,
      { rollDeg },
    ))
  }

  const addCameraKeyframe = () => {
    if (!activeShot || !sampledCamera || activeShot.locked) return
    mutate((current) => upsertDirectorCameraKeyframe(current, activeShot.id, currentFrame, sampledCamera))
  }

  const deleteCameraKeyframe = () => {
    if (!activeShot || currentFrame === 0 || !playheadKeyframe) return
    mutate((current) => removeDirectorCameraKeyframe(current, activeShot.id, currentFrame))
  }

  const togglePlayback = () => {
    if (!activeShot) return
    commitControlledCamera()
    setViewMode('camera')
    if (!isPlaying) {
      pressedMoveKeysRef.current.clear()
      mouseLookRef.current.dragging = false
      setCameraMoving(false)
      setMouseLooking(false)
      setControlledCamera(null)
      if (currentFrame >= maxFrame) setCurrentFrame(0)
    }
    setIsPlaying((playing) => !playing)
  }

  const commitControlledCamera = () => {
    if (!cameraDirtyRef.current) return
    cameraDirtyRef.current = false
    const view = cameraControlViewRef.current
    const current = draftRef.current
    const shot = current.shots.find((item) => item.id === activeShotId)
    if (!view || !shot || shot.locked) {
      setControlledCamera(null)
      return
    }
    mutate((project) => upsertDirectorCameraKeyframe(project, shot.id, currentFrameRef.current, view))
    setControlledCamera(null)
  }

  flushDraftRef.current = async () => {
    window.dispatchEvent(new Event(FLUSH_TRANSFORMS_EVENT))
    commitControlledCamera()
    do {
      if (!await persistDirectorDraft(draftRef.current)) throw new Error('导演台保存失败，请修复工程或重试保存')
    } while (draftRef.current.updatedAt !== lastSavedUpdatedAtRef.current)
  }
  navigationSnapshotRef.current = () => {
    window.dispatchEvent(new Event(FLUSH_TRANSFORMS_EVENT))
    commitControlledCamera()
    onDraftChange(draftRef.current)
  }
  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false; exportAbortRef.current?.abort(new Error('导演台已关闭')) }
  }, [])

  useEffect(() => {
    if (controlledCamera || cameraMoving || mouseLooking) return
    cameraControlViewRef.current = sampledCamera
  }, [cameraMoving, controlledCamera, mouseLooking, sampledCamera])

  useEffect(() => {
    if (!canvasElement || viewMode !== 'camera' || busy || !activeShot || activeShot.locked || activeShot.cameraConstraint.mode === 'follow') return
    const editableTarget = (target: EventTarget | null) => {
      const element = target as HTMLElement | null
      return !!element && (element.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(element.tagName))
    }
    const moveCodes = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space'])
    const heldControls = new Set<string>()
    let descendTimer: number | undefined
    let soloDescent = false
    const finishKeyboardMove = () => {
      if (pressedMoveKeysRef.current.size > 0) return
      setCameraMoving(false)
      commitControlledCamera()
    }
    const stopDescent = (shortcut = false) => {
      window.clearTimeout(descendTimer)
      heldControls.clear()
      // A slow shortcut can arrive after the hold delay. Discard only the
      // uncommitted Ctrl-only preview, never a drag or an existing move.
      if (shortcut && soloDescent && cameraDirtyRef.current) {
        cameraDirtyRef.current = false
        setControlledCamera(null)
      }
      soloDescent = false
      if (pressedMoveKeysRef.current.delete('Control')) finishKeyboardMove()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const control = event.code === 'ControlLeft' || event.code === 'ControlRight'
      if (!control && event.ctrlKey) {
        if (!event.repeat) stopDescent(true)
        return
      }
      if (event.metaKey || event.altKey || editableTarget(event.target)) return
      if (control) {
        if (event.repeat || event.shiftKey) return
        heldControls.add(event.code)
        // Leave time for shortcuts such as Ctrl+S and Ctrl+Z before moving the camera.
        if (heldControls.size === 1) {
          descendTimer = window.setTimeout(() => {
            soloDescent = !cameraDirtyRef.current && !mouseLookRef.current.dragging && !pressedMoveKeysRef.current.size
            pressedMoveKeysRef.current.add('Control')
            setCameraMoving(true)
          }, 150)
        }
        return
      }
      if (!moveCodes.has(event.code)) return
      event.preventDefault()
      pressedMoveKeysRef.current.add(event.code)
      setCameraMoving(true)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (heldControls.delete(event.code) && !heldControls.size) stopDescent()
      if (pressedMoveKeysRef.current.delete(event.code)) finishKeyboardMove()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.target !== canvasElement) return
      soloDescent = false
      event.preventDefault()
      canvasElement.focus({ preventScroll: true })
      mouseLookRef.current = { dragging: true, x: event.clientX, y: event.clientY }
      setMouseLooking(true)
      canvasElement.setPointerCapture(event.pointerId)
    }
    const onPointerMove = (event: PointerEvent) => {
      const mouse = mouseLookRef.current
      const view = cameraControlViewRef.current
      if (!mouse.dragging || !view) return
      const deltaX = event.clientX - mouse.x
      const deltaY = event.clientY - mouse.y
      mouse.x = event.clientX
      mouse.y = event.clientY
      if (deltaX === 0 && deltaY === 0) return
      const position = new THREE.Vector3(view.position.x, view.position.y, view.position.z)
      const direction = new THREE.Vector3(
        view.target.x - view.position.x,
        view.target.y - view.position.y,
        view.target.z - view.position.z,
      )
      const distance = Math.max(0.25, direction.length())
      direction.normalize()
      let yaw = Math.atan2(direction.x, -direction.z) + deltaX * 0.003
      let pitch = Math.asin(THREE.MathUtils.clamp(direction.y, -1, 1)) - deltaY * 0.003
      pitch = THREE.MathUtils.clamp(pitch, -Math.PI / 2 + 0.02, Math.PI / 2 - 0.02)
      yaw = THREE.MathUtils.euclideanModulo(yaw + Math.PI, Math.PI * 2) - Math.PI
      const cosPitch = Math.cos(pitch)
      const nextDirection = new THREE.Vector3(
        Math.sin(yaw) * cosPitch,
        Math.sin(pitch),
        -Math.cos(yaw) * cosPitch,
      )
      const target = position.clone().add(nextDirection.multiplyScalar(distance))
      const next = {
        position: clone(view.position),
        target: vec3(target.x, target.y, target.z),
        fov: view.fov,
      }
      cameraControlViewRef.current = next
      cameraDirtyRef.current = true
      setControlledCamera(next)
    }
    const finishMouseLook = (event?: PointerEvent) => {
      if (!mouseLookRef.current.dragging) return
      mouseLookRef.current.dragging = false
      setMouseLooking(false)
      if (event && canvasElement.hasPointerCapture(event.pointerId)) canvasElement.releasePointerCapture(event.pointerId)
      commitControlledCamera()
    }
    const onBlur = () => {
      stopDescent()
      pressedMoveKeysRef.current.clear()
      setCameraMoving(false)
      finishMouseLook()
      commitControlledCamera()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    canvasElement.addEventListener('blur', onBlur)
    canvasElement.addEventListener('pointerdown', onPointerDown)
    canvasElement.addEventListener('pointermove', onPointerMove)
    canvasElement.addEventListener('pointerup', finishMouseLook)
    canvasElement.addEventListener('pointercancel', finishMouseLook)
    return () => {
      window.clearTimeout(descendTimer)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      canvasElement.removeEventListener('blur', onBlur)
      canvasElement.removeEventListener('pointerdown', onPointerDown)
      canvasElement.removeEventListener('pointermove', onPointerMove)
      canvasElement.removeEventListener('pointerup', finishMouseLook)
      canvasElement.removeEventListener('pointercancel', finishMouseLook)
      pressedMoveKeysRef.current.clear()
      mouseLookRef.current.dragging = false
    }
  }, [activeShot?.cameraConstraint.mode, activeShot?.id, activeShot?.locked, busy, canvasElement, viewMode])

  useEffect(() => {
    if (!cameraMoving || viewMode !== 'camera' || busy) return
    let animationFrame = 0
    let lastTime = performance.now()
    const tick = (now: number) => {
      const view = cameraControlViewRef.current
      if (!view) return
      const deltaSec = Math.min(0.05, Math.max(0, (now - lastTime) / 1000))
      lastTime = now
      const keys = pressedMoveKeysRef.current
      const forwardAmount = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0)
      const rightAmount = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)
      const verticalAmount = (keys.has('Space') ? 1 : 0)
        - (keys.has('Control') ? 1 : 0)
      if (forwardAmount !== 0 || rightAmount !== 0 || verticalAmount !== 0) {
        const position = new THREE.Vector3(view.position.x, view.position.y, view.position.z)
        const target = new THREE.Vector3(view.target.x, view.target.y, view.target.z)
        const forward = target.clone().sub(position).normalize()
        const right = forward.clone().cross(new THREE.Vector3(0, 1, 0)).normalize()
        const velocity = forward.multiplyScalar(forwardAmount)
          .add(right.multiplyScalar(rightAmount))
          .add(new THREE.Vector3(0, verticalAmount, 0))
        if (velocity.lengthSq() > 0) {
          velocity.normalize().multiplyScalar(3 * deltaSec)
          position.add(velocity)
          target.add(velocity)
          const next = {
            position: vec3(position.x, position.y, position.z),
            target: vec3(target.x, target.y, target.z),
            fov: view.fov,
          }
          cameraControlViewRef.current = next
          cameraDirtyRef.current = true
          setControlledCamera(next)
        }
      }
      animationFrame = requestAnimationFrame(tick)
    }
    animationFrame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(animationFrame)
  }, [busy, cameraMoving, viewMode])

  useEffect(() => {
    setIsPlaying(false)
    setCurrentFrame(0)
  }, [activeShot?.id])

  useEffect(() => {
    setCurrentFrame((frame) => Math.min(frame, maxFrame))
  }, [maxFrame])

  useEffect(() => {
    if (!isPlaying || !activeShot) return
    const run = ++playbackRunRef.current
    const startFrame = currentFrameRef.current
    const startedAt = performance.now()
    let animationFrame = 0
    const tick = (now: number) => {
      if (playbackRunRef.current !== run) return
      const elapsedFrames = ((now - startedAt) / 1000) * draft.fps
      const nextFrame = Math.min(maxFrame, startFrame + elapsedFrames)
      setCurrentFrame((previousFrame) => Math.max(previousFrame, nextFrame))
      if (nextFrame >= maxFrame) {
        setIsPlaying(false)
        return
      }
      animationFrame = requestAnimationFrame(tick)
    }
    animationFrame = requestAnimationFrame(tick)
    return () => {
      playbackRunRef.current += 1
      cancelAnimationFrame(animationFrame)
    }
  }, [isPlaying, activeShot?.id, draft.fps, maxFrame])

  useEffect(() => {
    if (!canvasElement || !activeShot) return
    const updateFrame = () => {
      const bounds = canvasElement.getBoundingClientRect()
      setFrameRect(directorCropRect(bounds.width, bounds.height, activeShot.aspectRatio))
    }
    updateFrame()
    const observer = new ResizeObserver(updateFrame)
    observer.observe(canvasElement)
    return () => observer.disconnect()
  }, [activeShot?.aspectRatio, canvasElement])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (busy || event.altKey) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault(); void flushDraftRef.current().catch(() => undefined); return
      }
      const target = event.target as HTMLElement | null
      if (target?.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target?.tagName ?? '')) return
      const mode = event.key.toLowerCase()
      if (event.ctrlKey || event.metaKey) {
        if (mode === 'z' || mode === 'y') {
          event.preventDefault()
          if (!event.repeat) undoRedo(mode === 'y' || event.shiftKey ? 'redo' : 'undo')
          return
        }
        if (mode === 'd' && viewMode === 'director') {
          event.preventDefault()
          if (!event.repeat) duplicateSelectedElement()
        }
        return
      }
      if (mode === 'v') setTransformMode('translate')
      if (mode === 'r') setTransformMode('rotate')
      if (mode === 'z') setTransformMode('scale')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, viewMode, selectedId, pathEditingElementId, historyVersion])

  const renderExactFrame = async (frame: number, signal: AbortSignal, output: DirectorFrameOutput): Promise<HTMLCanvasElement> => {
    const requestId = ++renderRequestRef.current
    readyFrameRef.current = null
    flushSync(() => { setCurrentFrame(frame); setRenderRequestId(requestId) })
    return boundedExportWait((async () => {
      while (true) {
        signal.throwIfAborted()
        const ready = readyFrameRef.current
        if (ready?.frame === frame && ready.requestId === requestId) return ready.render(output)
        await new Promise<void>((resolve) => setTimeout(resolve, 1))
      }
    })(), signal, 15_000)
  }

  const capture = async () => {
    if (!activeShot || !glRef.current || busy) return
    setCaptureError('')
    setExportNotice('')
    setIsPlaying(false)
    setViewMode('camera')
    setCapturing(true)
    const controller = new AbortController()
    exportAbortRef.current = controller
    try {
      await flushDraftRef.current()
      const projectToCapture = draftRef.current
      const shotToCapture = projectToCapture.shots.find((shot) => shot.id === activeShotId)
      if (!shotToCapture) throw new Error('当前 Shot 不存在')
      const frame = renderRequest?.frame ?? Math.floor(currentFrameRef.current)
      const target = createDirectorFrameOutput(glRef.current.domElement, shotToCapture.aspectRatio, 'png', outputPass)
      const canvas = await renderExactFrame(frame, controller.signal, target)
      const dataUrl = canvas.toDataURL('image/png')
      const output = await onCapture(dataUrl, shotToCapture, projectToCapture, frame, outputPass)
      controller.signal.throwIfAborted()
      setExportNotice(`已添加画布图片节点 ${output.node.data.title}`)
      renderRequest?.onDone(output)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setCaptureError(message)
      renderRequest?.onError(message)
    } finally {
      controller.abort()
      if (aliveRef.current) setCapturing(false)
    }
  }

  const exportVideo = async () => {
    if (!activeShot || !glRef.current || busy) return
    window.dispatchEvent(new Event(FLUSH_TRANSFORMS_EVENT))
    commitControlledCamera()
    setCaptureError('')
    setExportNotice('')
    setIsPlaying(false)
    setSelectedId(null)
    setViewMode('camera')
    setCurrentFrame(0)
    setExporting(true)
    const controller = new AbortController()
    exportAbortRef.current = controller
    const previousFrame = currentFrame
    try {
      if (activeShot.durationSec > 60) throw new Error('单次预演视频最长支持 60 秒')
      await flushDraftRef.current()
      const projectToExport = draftRef.current
      const shotToExport = projectToExport.shots.find((shot) => shot.id === activeShotId)
      if (!shotToExport) throw new Error('当前 Shot 不存在')
      const target = createDirectorFrameOutput(glRef.current.domElement, shotToExport.aspectRatio, 'webm', outputPass)
      const frameCount = directorMaxFrame(shotToExport, projectToExport.fps) + 1
      setExportProgress({ completed: 0, total: frameCount })
      const webmData = await encodeDirectorWebM({
        width: target.width, height: target.height, fps: projectToExport.fps, frameCount, signal: controller.signal,
        renderFrame: (frame) => renderExactFrame(frame, controller.signal, target),
        onProgress: (completed, total) => setExportProgress({ completed, total }),
      })
      controller.signal.throwIfAborted()
      const output = await onExportVideo(webmData, shotToExport, projectToExport, outputPass)
      if (aliveRef.current) setExportNotice(`已添加画布视频节点 ${output.node.data.title}`)
      renderRequest?.onDone(output)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setCaptureError(message)
      renderRequest?.onError(message)
    } finally {
      controller.abort()
      if (aliveRef.current) { setIsPlaying(false); setExporting(false); setCurrentFrame(previousFrame) }
    }
  }

  // Automation renders the same camera and frame as the interactive editor.
  // Selecting another shot for export must leave the saved active shot intact.
  useEffect(() => {
    if (!renderRequest || renderStarted.current || !canvasElement) return
    renderStarted.current = true
    if (!activeShot) return renderRequest.onError('指定的镜头不存在')
    if (renderRequest.frame !== undefined && (!Number.isInteger(renderRequest.frame) || renderRequest.frame < 0 || renderRequest.frame > maxFrame)) {
      return renderRequest.onError(`帧号应在 0 到 ${maxFrame} 之间`)
    }
    if (renderRequest.format === 'png') void capture()
    else void exportVideo()
  }, [renderRequest, canvasElement, activeShot, maxFrame])

  const saveAndClose = async () => {
    if (busy || issues.length > 0) return
    setClosing(true)
    try { await flushDraftRef.current(); onClose() }
    catch (error) { setSaveError(error instanceof Error ? error.message : String(error)); setAutoSaveState('error') }
    finally { if (aliveRef.current) setClosing(false) }
  }

  useEffect(() => { onDraftChange(draft) }, [draft, onDraftChange])
  useEffect(() => {
    if (!incomingScene) { setRemoteWaiting(false); return }
    if (incomingScene.revision <= appliedRemoteRevisionRef.current) return
    if (busy || cameraMoving || mouseLooking || autoSaveState !== 'saved' || draftRef.current.updatedAt !== lastSavedUpdatedAtRef.current || cameraDirtyRef.current || transformingElementIdRef.current) {
      setRemoteWaiting(true)
      return
    }
    const next = normalizeDirectorProject(clone(incomingScene.document), project.name)
    if (!onIncomingSceneApply(incomingScene.revision, next)) return
    if (autoSaveTimerRef.current) { clearTimeout(autoSaveTimerRef.current); autoSaveTimerRef.current = null }
    appliedRemoteRevisionRef.current = incomingScene.revision
    lastSavedUpdatedAtRef.current = next.updatedAt; draftRef.current = next
    historyRef.current = createDirectorHistory(); setHistoryVersion(value => value + 1)
    setIsPlaying(false); setCurrentFrame(0); setControlledCamera(null)
    setSelectedId(current => next.elements.some(element => element.id === current) ? current : next.elements[0]?.id ?? null)
    setViewedShotId(null)
    setSelectedCameraShotId(null); setPathEditingElementId(null); setSelectedPathPointIndex(null)
    setSaveError(''); setAutoSaveState('saved'); setRemoteWaiting(false); setRemoteApplied(true); setDraft(next)
  }, [incomingScene, busy, cameraMoving, mouseLooking, autoSaveState, draft.updatedAt, onIncomingSceneApply, project.name])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      navigationSnapshotRef.current()
      if (draftRef.current.updatedAt !== lastSavedUpdatedAtRef.current || cameraDirtyRef.current || transformingElementIdRef.current) { event.preventDefault(); event.returnValue = '' }
    }
    const preserve = () => navigationSnapshotRef.current()
    window.addEventListener('beforeunload', warn)
    window.addEventListener('popstate', preserve, true)
    window.addEventListener('pagehide', preserve)
    return () => {
      preserve()
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('popstate', preserve, true)
      window.removeEventListener('pagehide', preserve)
    }
  }, [])
  const downloadBackup = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(draftRef.current, null, 2)], { type: 'application/json' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'director-project-backup.json'; anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return createPortal(
    <div role="dialog" aria-modal="true" data-director-stage-dialog data-rendering={renderRequest ? true : undefined} aria-label="3D 导演台" className="app-no-drag fixed inset-x-0 bottom-0 top-0 z-[200] flex flex-col bg-[#111113] text-white" onPointerDown={(event) => event.stopPropagation()}>
      {busy && <div className="app-no-drag fixed inset-x-0 bottom-0 top-0 z-[210] flex cursor-progress items-center justify-center bg-black/15" aria-label={exporting ? '正在导出预演视频，编辑已暂停' : '正在保存，编辑已暂停'}>
        {exporting && <div className="director-progress"><progress value={exportProgress.completed} max={Math.max(1, exportProgress.total)} /><p className="text-sm">正在导出 {exportProgress.completed}/{exportProgress.total} 帧</p><button onClick={() => exportAbortRef.current?.abort(new Error('已取消导出'))} className="mt-3 rounded-lg border border-white/25 px-4 py-2 text-xs">取消导出</button></div>}
      </div>}
      <header className="director-topbar">
        <div className="director-brand">
          <span className="director-brand-mark"><Clapperboard aria-hidden="true" /></span>
          <div><strong>3D 导演台</strong><span title={projectTitle}>{projectTitle}</span></div>
        </div>
        <div className="director-view-switch" aria-label="视角切换">
          {(['director', 'camera'] as ViewMode[]).map((mode) => (
            <button key={mode} aria-pressed={viewMode === mode} onClick={() => {
              setViewMode(mode)
              if (mode === 'camera') canvasElement?.focus({ preventScroll: true })
            }}>
              {mode === 'director' ? <Box /> : <Camera />}{mode === 'director' ? '导演视角' : '机位视角'}
            </button>
          ))}
        </div>
        <div className="director-top-tools">
          <div className="director-history-tools">
            <button aria-label="撤销导演台编辑" title="撤销 Ctrl+Z" disabled={busy || !!pathEditingElementId || historyRef.current.past.length === 0} onClick={() => undoRedo('undo')}><Undo2 /></button>
            <button aria-label="重做导演台编辑" title="重做 Ctrl+Shift+Z" disabled={busy || !!pathEditingElementId || historyRef.current.future.length === 0} onClick={() => undoRedo('redo')}><Redo2 /></button>
          </div>
          <div className="director-panel-tools" aria-label="面板显示">
            <button aria-expanded={leftPanelOpen} aria-label={leftPanelOpen ? '收起清单' : '展开清单'} title={leftPanelOpen ? '收起清单' : '展开清单'} onClick={() => { if (window.innerWidth < 900) setRightPanelOpen(false); setLeftPanelOpen(value => !value) }}><PanelLeft /></button>
            <button aria-expanded={timelineOpen} aria-label={timelineOpen ? '收起时间线' : '展开时间线'} title={timelineOpen ? '收起时间线' : '展开时间线'} onClick={() => setTimelineOpen(value => !value)}><Rows3 /></button>
            <button aria-expanded={rightPanelOpen} aria-label={rightPanelOpen ? '收起属性' : '展开属性'} title={rightPanelOpen ? '收起属性' : '展开属性'} onClick={() => { if (window.innerWidth < 900) setLeftPanelOpen(false); setRightPanelOpen(value => !value) }}><PanelRight /></button>
          </div>
        </div>
        <div className="director-save-tools" title={saveError || undefined}>
          {remoteApplied && <span className="director-sync-status" role="status">已同步项目场景</span>}
          {issues.length > 0 && <span className="text-[12px] text-amber-300" title={issues.join('\n')}>{issues.length} 项工程问题</span>}
          {motionWarnings.length > 0 && <span className="text-[12px] text-amber-300" title={motionWarnings.map((warning) => warning.message).join('\n')}>人物距离过近</span>}
          <span className="director-save-state" data-state={autoSaveState} role="status">
            {autoSaveState === 'saved' && <Check />}
            {autoSaveState === 'error'
              ? '存在问题，未自动保存'
              : autoSaveState === 'pending'
                ? '等待自动保存…'
                : autoSaveState === 'saving'
                  ? '正在自动保存…'
                  : lastAutoSavedAt
                    ? `已自动保存 ${new Date(lastAutoSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
                    : '已保存'}
          </span>
          {autoSaveState === 'error' && <button disabled={busy} onClick={() => void flushDraftRef.current().catch(() => undefined)} className="rounded border border-rose-300/40 px-2 py-2 text-xs text-rose-200">重试保存</button>}
          <button onClick={() => void saveAndClose()} disabled={busy || issues.length > 0} className="director-return"><ArrowLeft />{closing ? '正在保存…' : '保存并返回'}</button>
        </div>
      </header>

      {saveError && <div className="director-save-error" role="alert"><span>{saveError}</span><button onClick={downloadBackup}>下载工程备份</button><button onClick={onReload}>重新加载项目场景</button></div>}
      {remoteWaiting && !saveError && <div className="director-save-error" role="status"><span>项目场景已在其他窗口更新。请先下载当前修改的备份，再重新加载。</span><button onClick={downloadBackup}>下载工程备份</button><button onClick={onReload}>重新加载项目场景</button></div>}
      <div className="director-body flex min-h-0 flex-1">
        {leftPanelOpen && <aside className="director-left-panel">
          <h2 className="director-panel-heading"><ListTree />场景清单<span className="director-quantity">{draft.elements.length}</span></h2>
          <div className="director-objects">
            {(['people', 'props'] as const).map(category => {
              const people = category === 'people'
              const members = draft.elements.filter(element => (element.kind === 'actor' || element.kind === 'crowd') === people)
              if (members.length === 0) return null
              return <details key={category} className="director-tree" open>
                <summary><ChevronRight />{people ? '人物' : '布景与道具'}<span>{members.length}</span></summary>
                {members.map(element => (
                  <button key={element.id} className="director-tree-row" aria-pressed={selectedId === element.id} onClick={() => selectElement(element.id)}>
                    {element.kind === 'actor' ? <UserRound /> : element.kind === 'crowd' ? <UsersRound /> : <Box />}
                    <span>{element.name}</span>
                    {element.locked && <LockKeyhole aria-label="已锁定" />}
                    {!element.visible && <EyeOff aria-label="已隐藏" />}
                    <i style={{ backgroundColor: element.color }} />
                  </button>
                ))}
              </details>
            })}
            {!draft.elements.length && <p className="director-empty-tree"><Layers />从素材库添加演员或道具</p>}
          </div>
          <details className="director-scene-options">
            <summary><Settings2 />场景设置<ChevronRight /></summary>
            <label>背景色<input type="color" value={draft.backgroundColor} onChange={event => mutate(current => ({ ...current, backgroundColor: event.target.value }))} /></label>
            <label>地面色<input type="color" value={draft.groundColor} onChange={event => mutate(current => ({ ...current, groundColor: event.target.value }))} /></label>
            <label>显示地面<input type="checkbox" checked={draft.showGround} onChange={event => mutate(current => ({ ...current, showGround: event.target.checked }))} /></label>
            <label>显示网格<input type="checkbox" checked={draft.showGrid} onChange={event => mutate(current => ({ ...current, showGrid: event.target.checked }))} /></label>
          </details>
        </aside>}

        <main className="director-viewport relative z-0 isolate min-w-0 flex-1 bg-[#111113]">
          <Canvas
            shadows
            frameloop="demand"
            dpr={[1, 1.5]}
            fallback={<div className="director-webgl-fallback" role="alert">当前浏览器无法创建 WebGL 场景，请启用硬件加速后重试。</div>}
            camera={{ position: [7, 5, 9], fov: 48 }}
            gl={{ antialias: true, preserveDrawingBuffer: true }}
            onCreated={({ gl, camera }) => {
              glRef.current = gl
              gl.domElement.tabIndex = 0
              setCanvasElement(gl.domElement)
              camera.lookAt(0, 1, 0)
            }}
            onPointerMissed={() => {
              if (transformingElementIdRef.current) return
              setSelectedId(null)
              setSelectedCameraShotId(null)
            }}
          >
            <color attach="background" args={[draft.backgroundColor]} />
            <ambientLight color={DIRECTOR_STAGE_LIGHTS.ambient.color} intensity={DIRECTOR_STAGE_LIGHTS.ambient.intensity} />
            <directionalLight color={DIRECTOR_STAGE_LIGHTS.directional.color} position={DIRECTOR_STAGE_LIGHTS.directional.position} intensity={DIRECTOR_STAGE_LIGHTS.directional.intensity} castShadow shadow-mapSize={DIRECTOR_STAGE_LIGHTS.directional.shadow.mapSize} shadow-normalBias={DIRECTOR_STAGE_LIGHTS.directional.shadow.normalBias} shadow-bias={DIRECTOR_STAGE_LIGHTS.directional.shadow.bias} />
            <hemisphereLight args={[DIRECTOR_STAGE_LIGHTS.hemisphere.sky, DIRECTOR_STAGE_LIGHTS.hemisphere.ground, DIRECTOR_STAGE_LIGHTS.hemisphere.intensity]} />
            {draft.showGround && (
              <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]}>
                <planeGeometry args={[80, 80]} />
                <meshStandardMaterial color={draft.groundColor} roughness={0.92} />
              </mesh>
            )}
            {pathEditingElementId && viewMode === 'director' && !busy && (
              <mesh
                rotation={[-Math.PI / 2, 0, 0]}
                position={[0, 0.012, 0]}
                onPointerDown={(event) => {
                  event.stopPropagation()
                  if (!event.nativeEvent.ctrlKey) return
                  appendActorPathPoint(vec3(event.point.x, 0, event.point.z))
                }}
              >
                <planeGeometry args={[80, 80]} />
                <meshBasicMaterial transparent opacity={0} depthWrite={false} />
              </mesh>
            )}
            {draft.showGrid && !(busy && outputPass !== 'scene') && <Grid infiniteGrid fadeDistance={50} sectionColor="#776731" cellColor="#343947" position={[0, 0.005, 0]} />}
            {viewMode === 'director' ? (
              <OrbitControls
                makeDefault
                target={[0, 1, 0]}
                onChange={(event) => {
                  const control = event?.target as unknown as { object?: THREE.Camera; target?: THREE.Vector3 }
                  const camera = control.object
                  const target = control.target
                  if (!camera || !target) return
                  directorCameraRef.current = {
                    position: vec3(camera.position.x, camera.position.y, camera.position.z),
                    target: vec3(target.x, target.y, target.z),
                    fov: camera instanceof THREE.PerspectiveCamera ? camera.fov : 48,
                  }
                }}
              />
            ) : activeShot && displayedCamera ? (
              <CameraRig view={displayedCamera} rollDeg={activeShot.rollDeg} />
            ) : null}
            <Suspense fallback={null}>
              {renderedElements.filter((element) => element.visible).map((element) => {
                const track = activeShot?.actorTracks.find((item) => item.elementId === element.id)
                const motionOptions = actorMotionSamples.get(element.id)?.rigOptions
                return (
                  <SceneElement
                    key={element.id}
                    element={element}
                    motionOptions={motionOptions}
                    selected={selectedId === element.id}
                    mode={transformMode}
                    helpersVisible={!busy && viewMode === 'director' && !track && !pathEditingElementId}
                    onSelect={() => selectElement(element.id)}
                    onPathPoint={pathEditingElementId && element.kind !== 'actor' && element.kind !== 'crowd'
                      ? appendActorPathPoint
                      : undefined}
                    onTransformStart={() => beginElementTransform(element.id)}
                    onTransformEnd={() => endElementTransform(element.id)}
                    onTransform={updateElement}
                  />
                )
              })}
              {viewMode === 'director' && activeShot && <CameraPathGuide shot={activeShot} elements={draft.elements} fps={draft.fps} />}
              {viewMode === 'director' && selectedActorTrack && (
                <ActorPathGuide
                  track={selectedActorTrack}
                  editable={pathEditingElementId === selectedActorTrack.elementId && !busy}
                  selectedPointIndex={selectedPathPointIndex}
                  onSelectPoint={setSelectedPathPointIndex}
                  onMovePoint={moveActorPathPoint}
                />
              )}
              {viewMode === 'director' && !busy && draft.shots.map((shot) => {
                const isActive = shot.id === activeShot?.id
                const view = isActive && sampledCamera ? sampledCamera : { position: shot.position, target: shot.target, fov: shot.fov }
                return (
                  <CameraMarker
                    key={shot.id}
                    shot={shot}
                    view={view}
                    active={isActive}
                    selected={selectedCameraShotId === shot.id && shot.cameraConstraint.mode !== 'follow'}
                    mode={transformMode}
                    onSelect={() => activateShot(shot)}
                    onTransform={(nextView, rollDeg) => transformCameraAtPlayhead(shot.id, nextView, rollDeg)}
                  />
                )
              })}
              <FrameCaptureBridge frame={currentFrame} requestId={renderRequestId} ready={readyFrameRef} />
            </Suspense>
          </Canvas>

          <div className="pointer-events-none absolute inset-0">
            <div className="absolute border border-white/25" style={frameRect ? { left: frameRect.x, top: frameRect.y, width: frameRect.width, height: frameRect.height } : { inset: 0 }}>
              {!busy && <><span className="absolute left-1/3 top-0 h-full w-px bg-white/10" /><span className="absolute left-2/3 top-0 h-full w-px bg-white/10" /><span className="absolute left-0 top-1/3 h-px w-full bg-white/10" /><span className="absolute left-0 top-2/3 h-px w-full bg-white/10" /></>}
            </div>
          </div>

          <div className="director-transform-toolbar" role="toolbar" aria-label="变换工具">
            {(['translate', 'rotate', 'scale'] as DirectorTransformMode[]).filter(mode => !selectedCameraShotId || mode !== 'scale').map(mode => (
              <button key={mode} aria-label={mode === 'translate' ? '移动 V' : mode === 'rotate' ? '旋转 R' : '缩放 Z'} aria-pressed={transformMode === mode} onClick={() => setTransformMode(mode)}>
                {mode === 'translate' ? <Move /> : mode === 'rotate' ? <RotateCw /> : <Scaling />}
                {mode === 'translate' ? '移动' : mode === 'rotate' ? '旋转' : '缩放'}
                <kbd>{mode === 'translate' ? 'V' : mode === 'rotate' ? 'R' : 'Z'}</kbd>
              </button>
            ))}
          </div>
          {viewMode === 'director' && !pathEditingElementId && <span className="director-selection-tip">
            {selected ? <><span style={{ backgroundColor: selected.color }} />{selected.name}</> : '双击场景物体激活'}
          </span>}
          {viewMode === 'director' && <DirectorAssetLibrary disabled={busy || !!pathEditingElementId} onAdd={addElement} />}
          {viewMode === 'camera' && !busy && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-lg border border-white/10 bg-[#19191c]/85 px-3 py-1.5 text-[12px] text-white/45 backdrop-blur">
              W/S 前进后退 · A/D 左右移动 · Space 上升 · 按住 Ctrl 下降 · 按住鼠标左键拖动旋转{cameraMoving || mouseLooking ? ' · 正在控制' : ''}
            </div>
          )}
        </main>

        {rightPanelOpen && <aside className="director-right-panel">
          <h2 className="director-panel-heading"><SlidersHorizontal />属性检查器<span className="director-inspector-kind">{selected?.kind === 'actor' || selected?.kind === 'crowd' ? '人物' : selected ? '物体' : '机位'}</span></h2>
          <div className="director-properties">
          {selected ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <input aria-label="物体名称" maxLength={120} disabled={selected.locked} value={selected.name} onChange={(event) => updateElement({ ...selected, name: event.target.value })} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs text-white/75 outline-none focus:border-[#ffc467]/45 disabled:opacity-40" />
                <input aria-label="物体颜色" disabled={selected.locked} type="color" value={selected.color} onChange={(event) => updateElement({ ...selected, color: event.target.value })} className="h-8 w-8 rounded border border-white/10 bg-transparent disabled:opacity-40" />
              </div>
              <div className="flex gap-2">
                <button aria-label="复制选中物体" title="复制物体（Ctrl+D）" disabled={selected.locked || busy || !!pathEditingElementId || viewMode !== 'director'} onClick={duplicateSelectedElement} className="flex-1 rounded-lg border border-white/10 px-2 py-2 text-[12px] text-white/55 disabled:opacity-35">复制</button>
                <button disabled={selected.locked} onClick={() => updateElement({ ...selected, visible: !selected.visible })} className="flex-1 rounded-lg border border-white/10 px-2 py-2 text-[12px] text-white/55 disabled:opacity-35">{selected.visible ? '隐藏' : '显示'}</button>
                <button onClick={() => mutate((current) => updateDirectorElement(current, { ...selected, locked: !selected.locked }, selected.locked))} className="flex-1 rounded-lg border border-white/10 px-2 py-2 text-[12px] text-white/55">{selected.locked ? '解锁' : '锁定'}</button>
                <button disabled={selected.locked} onClick={() => { mutate((current) => removeDirectorElement(current, selected.id)); setSelectedId(null) }} className="rounded-lg border border-rose-400/20 px-3 py-2 text-[12px] text-rose-300 disabled:opacity-35">删除</button>
              </div>
              <VectorFields label="位置 · 米" value={selected.transform.position} disabled={selected.locked} onChange={(position) => updateElement({ ...selected, transform: { ...selected.transform, position } })} />
              <VectorFields label="旋转 · 度" value={selected.transform.rotation} disabled={selected.locked} onChange={(rotation) => updateElement({ ...selected, transform: { ...selected.transform, rotation } })} />
              <VectorFields label={selected.kind === 'actor' || selected.kind === 'crowd' || selected.kind === 'capsule' ? '缩放' : '尺寸（米）· 宽 / 高 / 深'} value={selected.transform.scale} disabled={selected.locked} onChange={(scale) => updateElement({ ...selected, transform: { ...selected.transform, scale } })} />
              {(selected.kind === 'actor' || selected.kind === 'crowd') && (
                <div className="space-y-3 rounded-xl border border-white/10 bg-black/10 p-3">
                  <p className="text-[12px] font-medium text-white/55">角色外观与动作</p>
                  {selected.kind === 'actor' && (
                    <label className="block space-y-1.5 text-[12px] text-white/45">角色模型
                      <select disabled={selected.locked} value={selected.actorModelId ?? 'director-rig-v1'} onChange={(event) => updateElement({ ...selected, actorModelId: event.target.value as DirectorActorModelId })} className="w-full rounded-lg border border-white/10 bg-[#24242a] px-3 py-2 text-[11px] text-white/70 outline-none disabled:opacity-40">
                        {DIRECTOR_ACTOR_MODEL_OPTIONS.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
                      </select>
                    </label>
                  )}
                  <label className="block space-y-1.5 text-[12px] text-white/45">人物体型
                    <select
                      disabled={selected.locked}
                      value={selected.bodyType ?? 'standard'}
                      onChange={(event) => {
                        const bodyType = event.target.value as DirectorBodyType
                        const option = DIRECTOR_BODY_TYPE_OPTIONS.find((item) => item.id === bodyType)
                        updateElement({ ...selected, bodyType, heightM: option?.defaultHeightM ?? selected.heightM })
                      }}
                      className="w-full rounded-lg border border-white/10 bg-[#24242a] px-3 py-2 text-[11px] text-white/70 outline-none disabled:opacity-40"
                    >
                      {DIRECTOR_BODY_TYPE_OPTIONS.map((body) => <option key={body.id} value={body.id}>{body.label}</option>)}
                    </select>
                  </label>
                  <NumberField label="身高（米）" value={selected.heightM ?? 1.72} step={0.01} disabled={selected.locked} onChange={(heightM) => updateElement({ ...selected, heightM: Math.max(0.8, Math.min(2.4, heightM)) })} />
                  <label className="block space-y-1.5 text-[12px] text-white/45">人物动作
                    <select disabled={selected.locked} value={selected.poseId ?? 'stand'} onChange={(event) => updateElement({ ...selected, poseId: event.target.value as DirectorPoseId })} className="w-full rounded-lg border border-white/10 bg-[#24242a] px-3 py-2 text-[11px] text-white/70 outline-none disabled:opacity-40">
                      {DIRECTOR_POSES.map((pose) => <option key={pose.id} value={pose.id}>{pose.label}</option>)}
                    </select>
                  </label>
                  {selected.kind === 'actor' && activeShot && (
                    <PoseEditor shot={activeShot} actor={selected} frame={displayFrame} disabled={busy || isPlaying} update={updateActiveShot} />
                  )}
                  {selected.poseId === 'walk' && !selectedActorTrack && <p className="text-[12px] leading-4 text-white/45">播放时间轴可预览原地步态。{selected.kind === 'actor' && '绘制路径后，演员会沿路行走。'}</p>}
                </div>
              )}
              {selected.kind === 'actor' && activeShot && (
                <div className="space-y-3 rounded-xl border border-[#ffc467]/20 bg-[#ffc467]/[0.045] p-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[12px] font-medium text-[#f4c990]">人物运动路径</p>
                      <p className="mt-0.5 text-[12px] text-white/30">{selectedActorTrack ? `${selectedActorTrack.points.length} 个路径点` : '尚未设置'}</p>
                    </div>
                    <button
                      disabled={selected.locked || activeShot.locked}
                      onClick={() => {
                        if (pathEditingElementId === selected.id) {
                          finishActorPath()
                        } else {
                          beginActorPath()
                          setSelectedPathPointIndex(0)
                        }
                      }}
                      className="rounded-lg border border-[#ffc467]/30 px-2.5 py-1.5 text-[12px] text-[#f4c990] disabled:opacity-35"
                    >
                      {pathEditingElementId === selected.id ? '完成绘制' : selectedActorTrack ? '继续绘制' : '绘制路径'}
                    </button>
                  </div>
                  {pathEditingElementId === selected.id && (
                    <p className="rounded-lg bg-black/20 px-2 py-1.5 text-[12px] leading-4 text-amber-200/70">按住 Ctrl 并用鼠标左键点击地面、台阶或平台等模型表面添加 XYZ 路径点；普通点击不会取点。选中控制点后可沿三轴调整高度。</p>
                  )}
                  {selectedActorTrack && (
                    <>
                      {selectedActorTrack.motion === 'jump' ? (
                        <p className="text-[12px] leading-4 text-white/60">
                          起跳 → 落地 · {selectedActorTrack.endFrame - selectedActorTrack.startFrame} 帧
                          {selectedActorTrack.endFrame - selectedActorTrack.startFrame > draft.fps ? '（慢动作）' : ''}
                          <br />{stationaryJump ? '原地跳切换行走或奔跑前，请先绘制不同的落点。' : 'Ctrl 点击更新落点。'}建议腾空 12–16 帧，两端各留 15 帧蓄力和缓冲。
                        </p>
                      ) : selectedActorMotion && <p className="text-[12px] leading-4 text-white/45">当前速度 {selectedActorMotion.speedMps.toFixed(2)} m/s · 步态随行走距离自动同步</p>}
                      <div className="flex gap-2">
                        <TrackFrameField label={selectedActorTrack.motion === 'jump' ? '起跳帧' : '开始帧'} value={selectedActorTrack.startFrame} disabled={activeShot.locked || selected.locked} onChange={(startFrame) => updateSelectedActorTrack({ startFrame: Math.max(0, Math.min(Math.floor(startFrame), selectedActorTrack.endFrame - (selectedActorTrack.motion === 'jump' ? 1 : 0))) })} />
                        <TrackFrameField label={selectedActorTrack.motion === 'jump' ? '落地帧' : '结束帧'} value={selectedActorTrack.endFrame} disabled={activeShot.locked || selected.locked} onChange={(endFrame) => updateSelectedActorTrack({ endFrame: Math.max(selectedActorTrack.startFrame + (selectedActorTrack.motion === 'jump' ? 1 : 0), Math.min(Math.floor(endFrame), maxFrame)) })} />
                      </div>
                      <div className="flex gap-2">
                        <select
                          aria-label="路径动作"
                          value={selectedActorTrack.motion}
                          disabled={activeShot.locked || selected.locked}
                          onChange={(event) => {
                            const motion = event.target.value as DirectorActorTrack['motion']
                            if (motion !== 'jump') return updateSelectedActorTrack({ motion })
                            const { startFrame, endFrame } = selectedActorTrack
                            if (endFrame > startFrame && endFrame - startFrame <= draft.fps) return updateSelectedActorTrack({ motion })
                            const launch = Math.min(maxFrame - 1, Math.max(startFrame, Math.min(15, maxFrame - 14)))
                            updateSelectedActorTrack({ motion, startFrame: launch, endFrame: Math.min(maxFrame, launch + 14) })
                          }}
                          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#24242a] px-2 py-2 text-[12px] text-white/65"
                        >
                          <option value="walk" disabled={stationaryJump}>行走</option>
                          <option value="run" disabled={stationaryJump}>奔跑</option>
                          <option value="jump" disabled={selectedActorTrack.points.length !== 2 || maxFrame < 1}>
                            {selectedActorTrack.points.length !== 2 ? '跳跃（仅限两点）' : '跳跃'}
                          </option>
                        </select>
                        {selectedActorTrack.motion !== 'jump' && <select
                          value={selectedActorTrack.interpolation}
                          disabled={activeShot.locked || selected.locked}
                          onChange={(event) => updateSelectedActorTrack({ interpolation: event.target.value as DirectorActorTrack['interpolation'] })}
                          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#24242a] px-2 py-2 text-[12px] text-white/65"
                        >
                          <option value="smooth">平滑路径</option>
                          <option value="linear">折线路径</option>
                        </select>}
                        <label className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2 text-[12px] text-white/50">
                          <input type="checkbox" checked={selectedActorTrack.orientToPath} disabled={activeShot.locked} onChange={(event) => updateSelectedActorTrack({ orientToPath: event.target.checked })} />
                          朝向路径
                        </label>
                      </div>
                      {selectedActorPathPoint && selectedPathPointIndex !== null && (
                        <VectorFields
                          label={`路径点 ${selectedPathPointIndex + 1} · XYZ 世界坐标`}
                          value={selectedActorPathPoint}
                          disabled={activeShot.locked || selected.locked}
                          onChange={(point) => moveActorPathPoint(selectedPathPointIndex, point)}
                        />
                      )}
                      <div className="flex gap-2">
                        <button onClick={undoActorPathPoint} disabled={activeShot.locked} className="flex-1 rounded-lg border border-white/10 px-2 py-1.5 text-[12px] text-white/50 disabled:opacity-35">撤销末点</button>
                        <button onClick={clearActorPath} disabled={activeShot.locked || selected.locked} className="flex-1 rounded-lg border border-rose-400/20 px-2 py-1.5 text-[12px] text-rose-300 disabled:opacity-35">清除路径</button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          ) : activeShot && displayedCamera ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-[12px] text-white/55">当前机位</p>
                <button
                  className="rounded-md border border-white/10 px-2 py-1 text-xs text-[#ffc467] disabled:opacity-40"
                  disabled={busy || activeShot.id === draft.activeShotId}
                  title="重新打开导演台或命令行未指定镜头时使用此机位"
                  onClick={() => mutate(current => setDirectorDefaultShot(current, activeShot.id))}
                >{activeShot.id === draft.activeShotId ? '默认机位' : '设为默认机位'}</button>
              </div>
              <input aria-label="镜头名称" maxLength={120} value={activeShot.name} onChange={(event) => updateActiveShot({ name: event.target.value })} className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs text-white/75 outline-none" />
              <div className="rounded-lg border border-white/8 bg-black/15 px-2.5 py-2 text-[12px] text-white/55">正在编辑第 {displayFrame} 帧{playheadKeyframe ? ' · 关键帧' : ' · 插值机位（修改后自动生成关键帧）'}</div>
              <label className="block space-y-1.5 text-[12px] text-white/45">相机约束
                <select
                  value={activeShot.cameraConstraint.mode}
                  disabled={activeShot.locked}
                  onChange={(event) => {
                    const mode = event.target.value as DirectorCameraConstraintMode
                    updateActiveShot({
                      cameraConstraint: {
                        ...activeShot.cameraConstraint,
                        mode,
                        targetElementId: mode === 'free'
                          ? undefined
                          : activeShot.cameraConstraint.targetElementId ?? actorElements[0]?.id,
                      },
                    })
                  }}
                  className="w-full rounded-lg border border-white/10 bg-[#24242a] px-3 py-2 text-[11px] text-white/70 outline-none disabled:opacity-40"
                >
                  <option value="free">自由机位</option>
                  <option value="look-at" disabled={actorElements.length === 0}>锁定注视人物</option>
                  <option value="follow" disabled={actorElements.length === 0}>跟随人物移动</option>
                </select>
              </label>
              {activeShot.cameraConstraint.mode !== 'free' && (
                <div className="space-y-3 rounded-xl border border-[#ffc467]/15 bg-[#ffc467]/[0.035] p-2.5">
                  <label className="block space-y-1.5 text-[12px] text-white/40">目标人物
                    <select
                      value={activeShot.cameraConstraint.targetElementId ?? ''}
                      disabled={activeShot.locked}
                      onChange={(event) => updateActiveShot({ cameraConstraint: { ...activeShot.cameraConstraint, targetElementId: event.target.value } })}
                      className="w-full rounded-lg border border-white/10 bg-[#24242a] px-2 py-2 text-[12px] text-white/65"
                    >
                      {actorElements.map((actor) => <option key={actor.id} value={actor.id}>{actor.name}</option>)}
                    </select>
                  </label>
                  <VectorFields label="目标偏移（世界坐标）" value={activeShot.cameraConstraint.targetOffset} disabled={activeShot.locked} onChange={(targetOffset) => updateActiveShot({ cameraConstraint: { ...activeShot.cameraConstraint, targetOffset } })} />
                  {activeShot.cameraConstraint.mode === 'follow' && (
                    <VectorFields label="跟随偏移（人物局部坐标）" value={activeShot.cameraConstraint.followOffset} disabled={activeShot.locked} onChange={(followOffset) => updateActiveShot({ cameraConstraint: { ...activeShot.cameraConstraint, followOffset } })} />
                  )}
                </div>
              )}
              <div className="text-[12px] leading-4 text-white/28">
                {activeShot.cameraConstraint.mode === 'follow'
                  ? '跟随模式由人物位置和朝向实时计算机位；切换到自由机位后可继续手动操控。'
                  : '在导演视角点击机位模型后，可用顶部“移动 / 旋转”控制器直接调整当前帧机位。'}
              </div>
              <CameraCurve shot={activeShot} frame={displayFrame} disabled={busy || isPlaying} update={updateActiveShot} />
              <VectorFields label="摄影机位置" value={displayedCamera.position} disabled={activeShot.locked || activeShot.cameraConstraint.mode === 'follow'} onChange={(position) => updateCameraAtPlayhead({ position })} />
              <VectorFields label="注视目标" value={displayedCamera.target} disabled={activeShot.locked || activeShot.cameraConstraint.mode !== 'free'} onChange={(target) => updateCameraAtPlayhead({ target })} />
              <div className="flex gap-2"><NumberField label="FOV" value={displayedCamera.fov} step={1} disabled={activeShot.locked} onChange={(fov) => updateCameraAtPlayhead({ fov: Math.min(120, Math.max(10, fov)) })} /><NumberField label="ROLL" value={activeShot.rollDeg} step={1} disabled={activeShot.locked} onChange={(rollDeg) => updateActiveShot({ rollDeg })} /></div>
            </div>
          ) : null}
          </div>
        </aside>}
      </div>

      {timelineOpen && <footer className="director-footer">
        <div className="director-shot-bank">
          <h2 className="director-panel-heading"><Video />镜头列表<span className="director-quantity">{draft.shots.length}</span></h2>
          <div className="director-shot-list">
            {draft.shots.map((shot, index) => (
              <button key={shot.id} onClick={() => activateShot(shot)} aria-pressed={shot.id === activeShot?.id}>
                <b aria-label={`SHOT ${index + 1}`}>{String(index + 1).padStart(2, '0')}</b>
                <span><strong>{shot.name}</strong><small>{shot.aspectRatio} · {shot.durationSec}s</small></span>
              </button>
            ))}
          </div>
          <button className="director-add-camera" onClick={addShotFromDirectorView} aria-label="从导演视角新增机位" title="从导演视角新增机位"><Plus /><span>新增机位</span></button>
        </div>
        <div className="director-timeline">
          {activeShot && (
            <div className="director-transport">
              <h2><Film />时间线</h2>
              <button onClick={() => { setIsPlaying(false); setCurrentFrame(0); setViewMode('camera') }} className="flex h-7 w-7 items-center justify-center rounded-md text-[12px] text-white/45 hover:bg-white/[0.06] hover:text-white/80" title="回到开头" aria-label="回到开头"><SkipBack /></button>
              <button onClick={() => { setIsPlaying(false); setCurrentFrame((frame) => Math.max(0, Math.ceil(frame) - 1)); setViewMode('camera') }} className="flex h-7 w-7 items-center justify-center rounded-md text-[12px] text-white/45 hover:bg-white/[0.06] hover:text-white/80" title="上一帧" aria-label="上一帧"><StepBack /></button>
              <button onClick={togglePlayback} className="flex h-7 w-9 items-center justify-center rounded-md border border-[#ffc467]/30 bg-[#ffc467]/10 text-[11px] text-[#f4c990] hover:bg-[#ffc467]/15" title={isPlaying ? '暂停预演' : '播放预演'} aria-label={isPlaying ? '暂停预演' : '播放预演'} data-playback>{isPlaying ? <Pause /> : <Play />}</button>
              <button onClick={() => { setIsPlaying(false); setCurrentFrame((frame) => Math.min(maxFrame, Math.floor(frame) + 1)); setViewMode('camera') }} className="flex h-7 w-7 items-center justify-center rounded-md text-[12px] text-white/45 hover:bg-white/[0.06] hover:text-white/80" title="下一帧" aria-label="下一帧"><StepForward /></button>
              <span className="ml-2 rounded-md border border-white/8 bg-black/25 px-2.5 py-1 font-mono text-[11px] tabular-nums text-white/75">{formatTimelineTimecode(currentFrame, draft.fps)}</span>
              <span className="font-mono text-[12px] tabular-nums text-white/28">/ {formatTimelineTimecode(maxFrame, draft.fps)}</span>
              <span className="ml-1 rounded bg-white/[0.045] px-1.5 py-1 text-[12px] text-white/55">{draft.fps} FPS</span>
              <div className="flex-1" />
              <span className="mr-1 w-[86px] whitespace-nowrap text-right text-[12px] tabular-nums text-white/30">帧 {displayFrame} / {maxFrame}</span>
              <button onClick={addCameraKeyframe} disabled={activeShot.locked} className="rounded-md border border-[#ffc467]/25 px-2.5 py-1.5 text-[12px] text-[#f4c990] disabled:opacity-35">{playheadKeyframe ? '更新关键帧' : '＋关键帧'}</button>
              <button onClick={deleteCameraKeyframe} disabled={activeShot.locked || currentFrame === 0 || !playheadKeyframe} className="rounded-md border border-rose-400/20 px-2.5 py-1.5 text-[12px] text-rose-300 disabled:opacity-25" title="删除当前关键帧">删除</button>
            </div>
          )}
          {activeShot && (
            <div className="director-tracks relative min-h-0 flex-1 overflow-hidden">
              <div className="grid h-full" style={{ gridTemplateColumns: `${TIMELINE_HEADER_WIDTH}px minmax(0, 1fr)` }}>
                <div className="flex h-7 items-center border-b border-r border-white/8 bg-[#222227] px-2 text-[12px] uppercase tracking-[0.14em] text-white/28">轨道</div>
                <div className="relative h-7 overflow-hidden border-b border-white/8 bg-[#222227]">
                  {timelineTicks.map((tick, index) => {
                    const left = activeShot.durationSec > 0 ? (tick.seconds / activeShot.durationSec) * 100 : 0
                    return (
                      <span key={`${tick.seconds}-${index}`} className="absolute inset-y-0 border-l border-white/15" style={{ left: `${left}%` }}>
                        <span className={`absolute top-1 whitespace-nowrap font-mono text-[12px] text-white/55 ${index === timelineTicks.length - 1 ? '-translate-x-full pr-1' : 'pl-1'}`}>{tick.label}</span>
                        <span className="absolute bottom-0 left-0 h-1.5 border-l border-white/25" />
                      </span>
                    )
                  })}
                </div>

                <div className="flex h-10 items-center gap-2 border-b border-r border-white/8 bg-[#1b1b20] px-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded bg-[#ffc467]/10 text-[12px] text-[#ffc467]"><Diamond size={12} /></span>
                  <span className="min-w-0"><span className="block truncate text-[12px] text-white/60">机位关键帧</span><span className="block text-[12px] text-white/45">{activeShot.cameraKeyframes.length} 个标记</span></span>
                </div>
                <div className="relative h-10 overflow-hidden border-b border-white/8 bg-[linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[length:25%_100%]">
                  <div className="absolute inset-x-0 top-1/2 h-px bg-[#ffc467]/35" />
                  <input
                    type="range"
                    min={0}
                    max={maxFrame}
                    step={1}
                    value={currentFrame}
                    onChange={(event) => { setIsPlaying(false); setCurrentFrame(Number(event.target.value)); setViewMode('camera') }}
                    className="absolute inset-0 z-10 h-full w-full cursor-ew-resize opacity-0"
                    aria-label="镜头时间线"
                  />
                  {activeShot.cameraKeyframes.map((keyframe) => (
                    <button
                      key={keyframe.id}
                      onClick={() => { setIsPlaying(false); setCurrentFrame(keyframe.frame); setViewMode('camera') }}
                      className={`absolute top-1/2 z-20 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] border shadow-[0_0_0_2px_rgba(12,13,17,0.8)] ${keyframe.frame === currentFrame ? 'border-[#ffe2aa] bg-[#ffc467]' : 'border-[#ffc467]/80 bg-[#665137] hover:bg-[#826443]'}`}
                      style={{ left: `${maxFrame > 0 ? (keyframe.frame / maxFrame) * 100 : 0}%` }}
                      title={`关键帧 ${keyframe.frame} · ${formatTimelineTimecode(keyframe.frame, draft.fps)}`}
                    />
                  ))}
                </div>

                <div className="col-span-2 min-h-0 overflow-y-auto">
                  <PoseTracks shot={activeShot} actors={actorElements} frame={displayFrame} maxFrame={maxFrame}
                    headerWidth={TIMELINE_HEADER_WIDTH} seek={(id, frame) => {
                      setIsPlaying(false); setCurrentFrame(frame); setSelectedId(id); setSelectedCameraShotId(null); setRightPanelOpen(true)
                      if (window.innerWidth < 900) setLeftPanelOpen(false)
                    }} />
                  {activeShot.actorTracks.length === 0 && !activeShot.poseKeys?.length ? (
                    <div className="grid" style={{ gridTemplateColumns: `${TIMELINE_HEADER_WIDTH}px minmax(0, 1fr)` }}>
                      <div className="flex h-10 items-center border-r border-white/8 bg-[#1a1a1e] px-2 text-[12px] text-white/22">暂无人物动作轨</div>
                      <div className="h-10 bg-[linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[length:25%_100%]" />
                    </div>
                  ) : activeShot.actorTracks.map((track) => {
                      const actor = actorElements.find((item) => item.id === track.elementId)
                      const motionLabel = { run: '跑步', walk: '行走', jump: '跳跃' }[track.motion]
                      const left = maxFrame > 0 ? (track.startFrame / maxFrame) * 100 : 0
                      const width = maxFrame > 0 ? Math.max(0.8, ((track.endFrame - track.startFrame) / maxFrame) * 100) : 100
                      return (
                        <div key={track.id} className="grid" style={{ gridTemplateColumns: `${TIMELINE_HEADER_WIDTH}px minmax(0, 1fr)` }}>
                          <button onClick={() => { setSelectedId(track.elementId); setSelectedCameraShotId(null) }} className="flex h-10 min-w-0 items-center gap-2 border-b border-r border-white/[0.055] bg-[#1a1a1e] px-2 text-left hover:bg-white/[0.025]" title={`${actor?.name ?? track.elementId} · ${track.startFrame}-${track.endFrame} 帧`}>
                            <span className="director-track-icon flex h-5 w-5 flex-shrink-0 items-center justify-center rounded bg-sky-400/10 text-[12px] text-sky-300"><UserRound size={13} /></span>
                            <span className="min-w-0"><span className="block truncate text-[12px] text-white/55">{actor?.name ?? '人物'}</span><span className="block truncate text-[12px] text-white/45">{motionLabel} · {track.motion === 'jump' ? '抛物线' : track.interpolation === 'smooth' ? '平滑' : '折线'}</span></span>
                          </button>
                          <button onClick={() => { setSelectedId(track.elementId); setSelectedCameraShotId(null) }} className="relative block h-10 w-full border-b border-white/[0.055] bg-[linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[length:25%_100%] text-left" title={`${actor?.name ?? track.elementId} · ${formatTimelineTimecode(track.startFrame, draft.fps)} - ${formatTimelineTimecode(track.endFrame, draft.fps)}`}>
                            <span className="director-track-clip absolute top-1.5 flex h-7 min-w-3 items-center overflow-hidden rounded border border-sky-300/25 bg-sky-400/15 px-2 text-[12px] text-sky-100/70 shadow-[inset_3px_0_0_rgba(125,211,252,0.45)]" style={{ left: `${left}%`, width: `${width}%` }}>
                              <span className="truncate">{actor?.name ?? '人物'} · {motionLabel}</span>
                            </span>
                          </button>
                        </div>
                      )
                    })}
                </div>
              </div>
              <div className="pointer-events-none absolute bottom-0 top-0 z-30" style={{ left: `calc(${TIMELINE_HEADER_WIDTH}px + (100% - ${TIMELINE_HEADER_WIDTH}px) * ${maxFrame > 0 ? currentFrame / maxFrame : 0})` }}>
                <span className="absolute -left-1.5 top-0 h-0 w-0 border-x-[6px] border-t-[7px] border-x-transparent border-t-[#ffc467]" />
                <span className="absolute bottom-0 top-0 w-px bg-[#ffc467] shadow-[0_0_5px_rgba(255,196,103,0.35)]" />
              </div>
            </div>
          )}
        </div>
        <section className="director-output-panel">
          <h2 className="director-panel-heading"><Layers />输出到画布
            <select aria-label="输出类型" value={outputPass} disabled={busy} onChange={event => {
              setOutputPass(event.target.value as DirectorPass); setExportNotice(''); setCaptureError('')
            }}>
              <option value="scene">场景</option>
              <option value="mask">人物遮罩</option>
              <option value="depth">深度图</option>
            </select>
          </h2>
          {activeShot && (
            <div className="director-output-settings">
              <label>画幅
              <select aria-label="镜头画幅" value={activeShot.aspectRatio} onChange={(event) => updateActiveShot({ aspectRatio: event.target.value as DirectorAspectRatio })} className="flex-1 rounded-lg border border-white/10 bg-[#24242a] px-2 py-2 text-[12px] text-white/65">
                {DIRECTOR_ASPECT_RATIOS.map((ratio) => <option key={ratio}>{ratio}</option>)}
              </select></label>
              <ShotDurationField shot={activeShot} fps={draft.fps} onCommit={(durationSec) => updateActiveShot({ durationSec })} />
            </div>
          )}
          <button className="director-output director-still" onClick={() => void capture()} disabled={!activeShot || busy} aria-label="构图生成图片节点">
            <ImagePlus /><strong>{capturing ? '正在拍摄…' : '构图生成图片节点'}</strong><small>PNG</small>
          </button>
          <button className="director-output director-video" onClick={() => void exportVideo()} disabled={!activeShot || busy} aria-label="预演生成视频节点">
            <Film /><strong>{exporting ? '正在生成预演…' : '预演生成视频节点'}</strong><small>WebM</small>
          </button>
          {exportNotice && <p role="status" className="text-[12px] text-white/70">{exportNotice}</p>}
          {captureError && <p role="alert" className="truncate text-[12px] text-rose-300" title={captureError}>{captureError}</p>}
        </section>
      </footer>}
    </div>,
    document.body,
  )
}
