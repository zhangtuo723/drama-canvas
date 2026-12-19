import React from 'react'
import { DIRECTOR_POSES, interpolationAmount } from './lib/director-model'
import type { DirectorCameraKeyframe, DirectorElement, DirectorPoseKey, DirectorShot } from './lib/director.types'

const curves = {
  smooth: '平滑起停',
  linear: '匀速',
  'ease-in': '缓入 · 加速',
  'ease-out': '缓出 · 减速',
  hold: '保持 · 跳切',
}

export function CameraCurve({
  shot,
  frame,
  disabled,
  update,
}: {
  shot: DirectorShot
  frame: number
  disabled: boolean
  update: (patch: Partial<DirectorShot>) => void
}) {
  const keys = [...shot.cameraKeyframes].sort((a, b) => a.frame - b.frame)
  const left = [...keys].reverse().find((key) => key.frame <= frame)
  if (!left) return null
  const right = keys.find((key) => key.frame > frame)
  const points = Array.from(
    { length: 33 },
    (_, i) => `${i * 3},${32 - 32 * interpolationAmount(left.interpolation, i / 32)}`,
  ).join(' ')
  return (
    <div className="director-key-editor">
      <strong>
        运镜曲线 · {left.frame} → {right?.frame ?? '下一关键帧'}
      </strong>
      <div>
        <select
          aria-label="运镜曲线"
          value={left.interpolation}
          disabled={disabled || shot.locked || left.locked}
          onChange={(event) => {
            const interpolation = event.target.value as DirectorCameraKeyframe['interpolation']
            update({
              cameraKeyframes: shot.cameraKeyframes.map((key) => (key === left ? { ...key, interpolation } : key)),
            })
          }}
        >
          {Object.entries(curves).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <svg viewBox="-2 -2 100 36" width="82" height="34" aria-hidden="true">
          <path d="M0 0V32H96 M0 32L96 0" fill="none" stroke="var(--canvas-strong-border)" />
          <polyline points={points + ' 96,0'} fill="none" stroke="var(--canvas-amber)" strokeWidth="2" />
        </svg>
      </div>
      {!right && <small>在后面的帧调整机位或 FOV 即可看到变化。</small>}
    </div>
  )
}

export function PoseEditor({
  shot,
  actor,
  frame,
  disabled,
  update,
}: {
  shot: DirectorShot
  actor: DirectorElement
  frame: number
  disabled: boolean
  update: (patch: Partial<DirectorShot>) => void
}) {
  const keys = shot.poseKeys ?? []
  const current = keys.find((key) => key.elementId === actor.id && key.frame === frame)
  const change = (key?: DirectorPoseKey) => {
    const remaining = keys.filter((item) => item !== current)
    update({ poseKeys: key ? [...remaining, key].sort((a, b) => a.frame - b.frame) : remaining.length ? remaining : undefined })
  }
  return (
    <fieldset className="director-key-editor" disabled={disabled || actor.locked || shot.locked}>
      <strong>动作关键帧 · 第 {frame} 帧</strong>
      <div>
        <select
          aria-label="关键帧动作"
          value={current?.poseId ?? ''}
          onChange={(event) =>
            change({
              frame,
              elementId: actor.id,
              poseId: event.target.value as DirectorPoseKey['poseId'],
              blendFrames: current?.blendFrames ?? Math.min(8, frame),
            })
          }
        >
          <option value="" disabled>
            选择动作以添加
          </option>
          {DIRECTOR_POSES.map((pose) => (
            <option key={pose.id} value={pose.id}>
              {pose.label}
            </option>
          ))}
        </select>
        {current && (
          <button onClick={() => change()} aria-label="删除动作关键帧">
            删除
          </button>
        )}
      </div>
      {current && frame > 0 && (
        <label>
          过渡帧数
          <input
            type="number"
            min={0}
            max={Math.min(frame, 120)}
            step={1}
            value={current.blendFrames}
            onChange={(event) =>
              change({
                ...current,
                blendFrames: Math.max(0, Math.min(frame, 120, Math.round(Number(event.target.value)))),
              })
            }
          />
        </label>
      )}
      <small>提前过渡，抵达此帧时完成动作。0 帧直接切换。走位期间以步态为主。</small>
    </fieldset>
  )
}

export function PoseTracks({
  shot,
  actors,
  frame,
  maxFrame,
  headerWidth,
  seek,
}: {
  shot: DirectorShot
  actors: DirectorElement[]
  frame: number
  maxFrame: number
  headerWidth: number
  seek: (id: string, frame: number) => void
}) {
  if (!shot.poseKeys?.length) return null
  return (
    <>
      {actors.map((actor) => {
        const keys = shot.poseKeys!.filter((key) => key.elementId === actor.id).sort((a, b) => a.frame - b.frame)
        if (!keys.length) return null
        return (
          <div key={actor.id} className="director-pose-track" style={{ gridTemplateColumns: `${headerWidth}px 1fr` }}>
            <button onClick={() => seek(actor.id, frame)}>{actor.name} · 动作</button>
            <div>
              {keys.map((key, index) => {
                const label = DIRECTOR_POSES.find((p) => p.id === key.poseId)?.label
                const next = keys[index + 1]?.frame ?? maxFrame
                const left = (100 * key.frame) / Math.max(1, maxFrame)
                const width = maxFrame ? (100 * (next - key.frame)) / maxFrame : 100
                return (
                  <button
                    key={key.frame}
                    aria-current={frame >= key.frame && (index === keys.length - 1 || frame < next)}
                    title={`${actor.name} · ${label} · 第 ${key.frame} 帧`}
                    onClick={() => seek(actor.id, key.frame)}
                    aria-label={`${actor.name} · ${label} · 第 ${key.frame} 帧`}
                    style={{ left: `min(${left}%, calc(100% - 8px))`, width: `${width}%` }}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </>
  )
}
