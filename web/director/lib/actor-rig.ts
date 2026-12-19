// Pose control conventions adapted from aigc_line. MIT notice:
// docs/third-party/aigc-line-LICENSE.txt.
import type { DirectorBodyType, DirectorPoseId } from './director.types'
import { Euler, Quaternion } from 'three'
import { DIRECTOR_GAIT_DEFINITION, resolveDirectorGaitBlendRoot, sampleDirectorGait, sampleDirectorJump, sampleDirectorRelaxedArms, type DirectorFootprints, type DirectorJump } from './actor-gait'

export const DIRECTOR_ACTOR_RIG_VERSION = 'drama-mannequin-v4'
export const DIRECTOR_ACTOR_ASSET_URL = '/models/director/drama-mannequin.glb'

export type DirectorRigVector = [number, number, number]
export type DirectorRigControls = Record<string, number>

export const DIRECTOR_ACTOR_BONES = {
  pelvis: 'Bip001_Pelvis_03',
  torso: 'Bip001_Spine1_05',
  neck: 'Bip001_Neck_06',
  head: 'Bip001_Head_055',
  leftClavicle: 'Bip001_L_Clavicle_07',
  rightClavicle: 'Bip001_R_Clavicle_031',
  leftArm: 'Bip001_L_UpperArm_08',
  rightArm: 'Bip001_R_UpperArm_032',
  leftForearm: 'Bip001_L_Forearm_09',
  rightForearm: 'Bip001_R_Forearm_033',
  leftHand: 'Bip001_L_Hand_010',
  rightHand: 'Bip001_R_Hand_034',
  leftThigh: 'Bip001_L_Thigh_057',
  rightThigh: 'Bip001_R_Thigh_061',
  leftCalf: 'Bip001_L_Calf_058',
  rightCalf: 'Bip001_R_Calf_062',
  leftFoot: 'Bip001_L_Foot_059',
  rightFoot: 'Bip001_R_Foot_063',
} as const



// The mannequin is bound in a relaxed, upright stance. Presets are offsets
// relative to that stance, including the stand-to-locomotion blends.
const NEUTRAL: DirectorRigControls = {}
const SEATED: DirectorRigControls = {
  'leftHip.pitch': 81, 'rightHip.pitch': 81,
  'leftKnee.bend': 88, 'rightKnee.bend': 88,
  'leftFoot.pitch': 7, 'rightFoot.pitch': 7,
}
type ArmPose = { shoulder: DirectorRigVector; elbow: number; pronation: number; wrist: DirectorRigVector }
function armControls(side: 'left' | 'right', { shoulder, elbow, pronation, wrist }: ArmPose): DirectorRigControls {
  const sign = side === 'left' ? 1 : -1
  return {
    [side + 'Shoulder.twist']: sign * shoulder[0], [side + 'Shoulder.spread']: sign * shoulder[1], [side + 'Shoulder.pitch']: shoulder[2],
    [side + 'Elbow.bend']: elbow, [side + 'Forearm.twist']: sign * pronation,
    [side + 'Hand.twist']: sign * wrist[0], [side + 'Hand.roll']: sign * wrist[1], [side + 'Hand.pitch']: wrist[2],
  }
}
function bothArms(pose: ArmPose) { return { ...armControls('left', pose), ...armControls('right', pose) } }

// Fit relaxed palms against the skinned thigh surfaces of each seated profile.
const LAP: Record<DirectorBodyType, ArmPose> = {
  standard: { shoulder: [34.19, -13.04, 14.27], elbow: 38.41, pronation: 89.92, wrist: [-4.77, -21.49, -0.36] },
  heavy: { shoulder: [43.19, -3.44, -6.06], elbow: 70.78, pronation: 95.81, wrist: [-0.93, 0, 19.02] },
  slim: { shoulder: [19.41, 6.95, 10.48], elbow: 41.11, pronation: 105.93, wrist: [-10.4, -31.19, 1.98] },
  short: { shoulder: [54.04, -3.97, 3.53], elbow: 32.31, pronation: 83.74, wrist: [-1.01, -32.01, 1.42] },
  tall: { shoulder: [45.76, -13, 5.45], elbow: 62.13, pronation: 80.36, wrist: [-5.31, -8.93, 3.41] },
}
// Angles fit the front sole, rear knee, and rear foot to one support plane.
const KNEEL: Record<DirectorBodyType, { frontHip: number; rearKnee: number }> = {
  standard: { frontHip: 93.079, rearKnee: 87.472 }, heavy: { frontHip: 103.738, rearKnee: 86.192 },
  slim: { frontHip: 81.605, rearKnee: 88.743 }, short: { frontHip: 93.688, rearKnee: 87.839 },
  tall: { frontHip: 90.728, rearKnee: 86.890 },
}
const READING: DirectorRigControls = {
  'head.pitch': 24,
  ...bothArms({ shoulder: [26.18, -16.75, 18.83], elbow: 70.23, pronation: -104.97, wrist: [-0.45, -1.38, -18.5] }),
  'leftFingers.curl': 6, 'rightFingers.curl': 6,
}
const TALKING: DirectorRigControls = {
  ...armControls('left', { shoulder: [15.24, -25.51, 18.59], elbow: 79.28, pronation: -37.03, wrist: [-0.74, -8.21, -8.4] }),
  'leftFingers.curl': 3, 'head.yaw': -8,
}

export const DIRECTOR_ACTOR_POSE_CONTROLS: Record<DirectorPoseId, DirectorRigControls> = {
  stand: {},
  'stand-talk': TALKING,
  read: READING,
  walk: {}, // The still and the first frame of in-place playback use the same gait sample.
  sit: { ...SEATED, ...bothArms(LAP.standard) },
  'sit-talk': { ...SEATED, ...armControls('right', LAP.standard), ...TALKING },
  'sit-read': { ...SEATED, ...READING, 'head.pitch': 26 },
  'arms-crossed': {
    ...armControls('left', { shoulder: [60.05, -4.86, 33.83], elbow: 73.05, pronation: -8.56, wrist: [1.8, 27.29, 21.26] }),
    ...armControls('right', { shoulder: [54.5, -12.61, 46.59], elbow: 78.87, pronation: -25.39, wrist: [1, 19.9, 38.46] }),
    'leftFingers.curl': 20, 'rightFingers.curl': 20,
  },
  point: {
    ...armControls('right', { shoulder: [0.97, 14.67, 72.75], elbow: 12.05, pronation: 5.53, wrist: [-0.79, -9.88, 5.98] }),
    'rightFingers.curl': 52, 'rightIndex.curl': -8,
  },
  kneel: {
    'body.pitch': -6, 'head.pitch': 6,
    'leftHip.pitch': KNEEL.standard.frontHip, 'leftKnee.bend': KNEEL.standard.frontHip - 8, 'leftFoot.pitch': -2,
    'rightHip.pitch': 0, 'rightKnee.bend': KNEEL.standard.rearKnee, 'rightFoot.pitch': -34,
    ...armControls('left', { shoulder: [18, -9, 14], elbow: 24, pronation: 22, wrist: [0, -6, 4] }),
  },
  'hands-on-hips': {
    ...bothArms({ shoulder: [36.81, 12.07, -26.8], elbow: 82.45, pronation: -7.1, wrist: [-2.77, -32.3, 37.8] }),
    'leftFingers.curl': 4, 'rightFingers.curl': 4,
  },
  wave: {
    ...armControls('right', { shoulder: [-39.8, -7.27, 40.32], elbow: 115.4, pronation: 54.83, wrist: [-0.93, -14.88, 5.43] }),
    'rightFingers.curl': -3,
  },
  'hands-up': {
    ...bothArms({ shoulder: [-159.4, -15.32, 153.93], elbow: 57.47, pronation: -55.37, wrist: [-4.24, -50.41, 14.43] }),
    'leftFingers.curl': -3, 'rightFingers.curl': -3,
  },
  crouch: {
    'body.pitch': -22, 'torso.pitch': -12, 'head.pitch': -21,
    'leftHip.pitch': 90, 'rightHip.pitch': 90,
    'leftKnee.bend': 112, 'rightKnee.bend': 112,
    'leftFoot.pitch': 44, 'rightFoot.pitch': 44,
    ...bothArms({ shoulder: [7.18, -10.87, 51.63], elbow: 105.23, pronation: 86.82, wrist: [2.93, 37.08, 22.58] }),
  },
  lean: { 'body.pitch': -10, 'torso.pitch': -8, 'head.pitch': -20,
    'leftHip.pitch': 16, 'rightHip.pitch': 16, 'leftKnee.bend': 10, 'rightKnee.bend': 10,
    'leftFoot.pitch': 4, 'rightFoot.pitch': 4 },
  'look-back': { 'torso.yaw': 27, 'neck.yaw': 12, 'head.yaw': 57 },
}
/** Multipliers in the GLB bone's LOCAL axes: X runs along each limb. */
export function directorActorBoneScales(bodyType: DirectorBodyType): Record<string, DirectorRigVector> {
  const b = DIRECTOR_ACTOR_BONES
  const scales: Record<string, DirectorRigVector> = {}
  const both = (left: string, right: string, scale: DirectorRigVector) => { scales[left] = [...scale]; scales[right] = [...scale] }
  if (bodyType === 'heavy') {
    scales[b.pelvis] = [1.02, 1.18, 1.14]; scales[b.torso] = [1.02, 1.3, 1.16]
    both(b.leftClavicle, b.rightClavicle, [1.14, 1, 1])
    both(b.leftArm, b.rightArm, [1, 1.18, 1.18]); both(b.leftForearm, b.rightForearm, [1, 1.12, 1.12])
    both(b.leftThigh, b.rightThigh, [1, 1.14, 1.12])
  } else if (bodyType === 'slim') {
    scales[b.pelvis] = [0.98, 0.78, 0.9]; scales[b.torso] = [0.98, 0.86, 0.9]
    both(b.leftClavicle, b.rightClavicle, [0.9, 1, 0.9])
    both(b.leftArm, b.rightArm, [1, 0.82, 0.82]); both(b.leftForearm, b.rightForearm, [1, 0.78, 0.78])
    both(b.leftThigh, b.rightThigh, [1, 0.84, 0.84])
  } else if (bodyType === 'short') {
    scales[b.head] = [1.3, 1.3, 1.3]; scales[b.pelvis] = [0.9, 0.94, 0.94]; scales[b.torso] = [0.88, 0.9, 0.9]
    both(b.leftArm, b.rightArm, [0.86, 0.94, 0.94]); both(b.leftThigh, b.rightThigh, [0.78, 0.92, 0.92])
    both(b.leftCalf, b.rightCalf, [0.84, 0.92, 0.92])
  } else if (bodyType === 'tall') {
    scales[b.head] = [0.92, 0.92, 0.92]; scales[b.torso] = [1.08, 1.02, 1.02]
    both(b.leftArm, b.rightArm, [1.1, 1, 1]); both(b.leftThigh, b.rightThigh, [1.12, 1, 1])
    both(b.leftCalf, b.rightCalf, [1.08, 1, 1])
  }
  return scales
}

export interface DirectorActorRigOptions {
  jump?: DirectorJump
  transition?: { to: DirectorActorRigOptions; amount: number }
  poseId?: DirectorPoseId
  bodyType?: DirectorBodyType
  heightM?: number
  color?: string
  motionPhase?: number
  motionSpeedMps?: number
  motionStrideM?: number
  motionWeight?: number
  motionSteps?: DirectorFootprints
  motion?: 'walk' | 'run'
}
export interface DirectorActorBoneAdjustment {
  bone: string
  /** XYZ Euler offset in radians, post-multiplied onto the rest quaternion. */
  rotation: DirectorRigVector
  /** Same rest-relative offset as rotation, avoiding Euler branch ambiguity. */
  quaternion?: [number, number, number, number]
  scale: DirectorRigVector
}

const legBones = new Set<string>([
  DIRECTOR_ACTOR_BONES.leftThigh, DIRECTOR_ACTOR_BONES.leftCalf, DIRECTOR_ACTOR_BONES.leftFoot,
  DIRECTOR_ACTOR_BONES.rightThigh, DIRECTOR_ACTOR_BONES.rightCalf, DIRECTOR_ACTOR_BONES.rightFoot,
])
const rad = (value = 0) => value * Math.PI / 180

/** Shared by the browser renderer and server resource API; no DOM or I/O. */
export function describeDirectorActor(options: DirectorActorRigOptions = {}): DirectorActorRigDescription {
  const { jump, poseId = 'stand', bodyType = 'standard', heightM = 1.72, color } = options
  if (!jump) return describeBaseActor(options)
  const sample = sampleDirectorJump(jump, bodyType, heightM)
  const base = describeBaseActor({ poseId: poseId === 'walk' ? 'stand' : poseId, bodyType, heightM, color })
  if (!sample.weight) return base
  const standing = base.poseId === 'stand' ? base : describeBaseActor({ bodyType, heightM, color })
  const solved = new Map(sample.adjustments.map(item => [item.bone, item.quaternion]))
  const b = DIRECTOR_ACTOR_BONES
  const rotations: Record<string, DirectorRigVector> = {
    [b.pelvis]: [0, 0, -rad(sample.bodyControls['body.pitch'])],
    [b.torso]: [0, 0, -rad(sample.bodyControls['torso.pitch'])],
    [b.head]: [0, 0, rad(sample.bodyControls['head.pitch'])],
  }
  const bones = standing.boneAdjustments.map(item => ({
    ...item, rotation: rotations[item.bone] ?? item.rotation, quaternion: solved.get(item.bone) ?? item.quaternion,
  }))
  const result = blendDirectorRig(base, { ...standing, boneAdjustments: bones }, sample.weight)
  const offset = resolveDirectorGaitBlendRoot({
    bodyType, heightM, basePoseId: base.poseId, weight: sample.weight,
    controls: { 'body.pitch': -result.boneAdjustments.find(item => item.bone === b.pelvis)!.rotation[2] * 180 / Math.PI },
    boneAdjustments: result.boneAdjustments, fallbackRootOffsetM: sample.rootOffsetM,
  })
  result.root = { ...base.root, motionOffsetM: [offset[0], offset[1], sample.rootOffsetM[2] * sample.weight] }
  result.motionWeight = sample.weight
  result.grounding = { ...base.grounding, locomotionStandWeight: sample.weight }
  return result
}

function describeBaseActor({ poseId = 'stand', bodyType = 'standard', heightM = 1.72, color = '#38a0b3', motionPhase,
  motionSpeedMps, motionStrideM, motionWeight = 1, motionSteps, motion = 'walk' }: DirectorActorRigOptions = {}) {
  const strideStill = poseId === 'walk' && motionPhase === undefined
  const basePoseId = poseId === 'walk' ? 'stand' : poseId
  const controls: DirectorRigControls = { ...NEUTRAL, ...DIRECTOR_ACTOR_POSE_CONTROLS[basePoseId] }
  if (bodyType !== 'standard') {
    if (basePoseId === 'sit') Object.assign(controls, bothArms(LAP[bodyType]))
    if (basePoseId === 'sit-talk') Object.assign(controls, armControls('right', LAP[bodyType]))
    if (basePoseId === 'kneel') {
      controls['leftHip.pitch'] = KNEEL[bodyType].frontHip
      controls['leftKnee.bend'] = KNEEL[bodyType].frontHip - 8
      controls['rightKnee.bend'] = KNEEL[bodyType].rearKnee
    }
  }
  // Upright starts and stops use actual endpoint footprints. Fading these
  // solved legs a second time would slide the shoes across the floor.
  const planted = !!motionSteps && !Object.keys(controls).some(key => /^(body|leftHip|rightHip|leftKnee|rightKnee)\./.test(key))
  const weight = strideStill ? 1 : motionPhase !== undefined ? Math.min(1, Math.max(0, motionWeight)) : 0
  const legWeight = planted && weight > 0 ? 1 : weight
  const gait = strideStill
    ? sampleDirectorGait({ bodyType, heightM, motionPhase: 0, motionSpeedMps: DIRECTOR_GAIT_DEFINITION.walk.nominalSpeedMps, motion: 'walk' })
    : motionPhase !== undefined ? sampleDirectorGait({ bodyType, heightM, motionPhase, motionSpeedMps, motionStrideM, motion,
      motionSteps, supportWeight: planted ? weight : 1 }) : null
  if (gait) {
    for (const channel of Object.keys(controls)) {
      controls[channel] = (controls[channel] ?? 0) * (1 - weight) + (NEUTRAL[channel] ?? 0) * weight
    }
    for (const [channel, value] of Object.entries(gait.bodyControls)) controls[channel] = (controls[channel] ?? 0) + value * weight
    // A pointing pose overrides the shared finger curl until the gesture fades.
    for (const side of ['left', 'right']) {
      const index = `${side}Index.curl`
      if (controls[index] !== undefined) controls[index] += gait.bodyControls[`${side}Fingers.curl`] * weight
    }
  }
  const b = DIRECTOR_ACTOR_BONES
  const spine = (prefix: string): DirectorRigVector => [rad(controls[`${prefix}.yaw`]), rad(controls[`${prefix}.roll`]), -rad(controls[`${prefix}.pitch`])]
  const shoulder = (prefix: string): DirectorRigVector => [rad(controls[`${prefix}.twist`]), rad(controls[`${prefix}.spread`]), -rad(controls[`${prefix}.pitch`])]
  const hip = (prefix: string): DirectorRigVector => [rad(controls[`${prefix}.twist`]), -rad(controls[`${prefix}.spread`]), rad(controls[`${prefix}.pitch`])]
  const hand = (prefix: string): DirectorRigVector => [rad(controls[`${prefix}.twist`]), rad(controls[`${prefix}.roll`]), rad(controls[`${prefix}.pitch`])]
  // The X axis runs from elbow to wrist. Apply pronation about this local
  // axis after the elbow hinge, leaving wrist position and arm reach intact.
  const forearm = (side: 'left' | 'right'): DirectorRigVector => {
    const bend = -rad(controls[side + 'Elbow.bend']), twist = rad(controls[side + 'Forearm.twist'])
    if (!twist) return [0, 0, bend]
    const q = new Quaternion().setFromEuler(new Euler(twist, 0, bend, 'ZYX'))
    const { x, y, z } = new Euler().setFromQuaternion(q, 'XYZ')
    return [x, y, z]
  }
  const rotations: Record<string, DirectorRigVector> = {
    [b.pelvis]: spine('body'), [b.torso]: spine('torso'), [b.neck]: spine('neck'),
    [b.head]: [rad(controls['head.yaw']), rad(controls['head.roll']), rad(controls['head.pitch'])],
    [b.leftArm]: shoulder('leftShoulder'), [b.rightArm]: shoulder('rightShoulder'),
    [b.leftForearm]: forearm('left'), [b.rightForearm]: forearm('right'),
    [b.leftHand]: hand('leftHand'), [b.rightHand]: hand('rightHand'),
    [b.leftThigh]: hip('leftHip'), [b.rightThigh]: hip('rightHip'),
    [b.leftCalf]: [0, 0, -rad(controls['leftKnee.bend'])], [b.rightCalf]: [0, 0, -rad(controls['rightKnee.bend'])],
    [b.leftFoot]: hand('leftFoot'), [b.rightFoot]: hand('rightFoot'),
  }
  // Finger0 is the thumb. Leave its authored opposition intact; flex only the
  // three phalanges of the other four fingers, with a straight index for point.
  for (const side of ['left', 'right'] as const) {
    const code = side === 'left' ? 'L' : 'R'
    const firstIndex = side === 'left' ? 15 : 39
    for (let finger = 1; finger <= 4; finger += 1) {
      const curl = controls[`${side}${finger === 1 ? 'Index' : 'Fingers'}.curl`] ?? controls[`${side}Fingers.curl`] ?? 0
      for (let joint = 0; joint < 3; joint += 1) {
        const index = String(firstIndex + (finger - 1) * 4 + joint).padStart(3, '0')
        rotations[`Bones_${code}_Finger${finger}${joint || ''}_${index}`] = [0, 0, rad(curl * (joint ? 0.7 : 1))]
      }
    }
  }
  const scales = directorActorBoneScales(bodyType)
  const boneAdjustments: DirectorActorBoneAdjustment[] = [...new Set([...Object.keys(rotations), ...Object.keys(scales)])].map((bone) => ({
    bone, rotation: rotations[bone] ?? [0, 0, 0], scale: scales[bone] ?? [1, 1, 1],
  }))
  const relaxLeft = ['stand', 'lean', 'look-back', 'wave', 'point'].includes(basePoseId)
  const relaxRight = ['stand', 'lean', 'look-back', 'stand-talk', 'kneel'].includes(basePoseId)
  if ((relaxLeft || relaxRight) && weight < 1) {
    for (const solved of sampleDirectorRelaxedArms(bodyType)) {
      if (solved.bone.includes('_L_') ? !relaxLeft : !relaxRight) continue
      const adjustment = boneAdjustments.find(item => item.bone === solved.bone)!
      adjustment.quaternion = solved.quaternion
      const euler = new Euler().setFromQuaternion(new Quaternion().fromArray(solved.quaternion), 'XYZ')
      adjustment.rotation = [euler.x, euler.y, euler.z]
    }
  }
  if (gait) {
    for (const solved of gait.adjustments) {
      const adjustment = boneAdjustments.find(item => item.bone === solved.bone)!
      const quaternion = (adjustment.quaternion ? new Quaternion().fromArray(adjustment.quaternion) : new Quaternion().setFromEuler(new Euler(...adjustment.rotation, 'XYZ')))
        .slerp(new Quaternion().fromArray(solved.quaternion), legBones.has(solved.bone) ? legWeight : weight)
      adjustment.quaternion = quaternion.toArray()
      const euler = new Euler().setFromQuaternion(quaternion, 'XYZ')
      adjustment.rotation = [euler.x, euler.y, euler.z]
    }
  }
  const motionOffsetM: DirectorRigVector = gait ? resolveDirectorGaitBlendRoot({ bodyType, heightM, basePoseId, weight: legWeight, controls,
    boneAdjustments, fallbackRootOffsetM: gait.rootOffsetM,
    flightHeightM: Math.min(gait.feet.left.soleHeightM, gait.feet.right.soleHeightM) }) : [0, 0, 0]
  const playingGait = strideStill ? null : gait
  return {
    modelId: 'director-rig-v1' as const,
    rigVersion: DIRECTOR_ACTOR_RIG_VERSION,
    assetUrl: DIRECTOR_ACTOR_ASSET_URL,
    poseId, bodyType, heightM, color,
    motionPhase: motionPhase ?? null,
    motionSpeedMps: motionSpeedMps ?? null, motionStrideM: motionStrideM ?? playingGait?.strideM ?? null,
    motionWeight: playingGait ? weight : null, motion: playingGait ? motion : null,
    locomotion: playingGait ? { version: playingGait.version, phase: playingGait.phase, strideM: playingGait.strideM, speedMps: playingGait.speedMps,
      weight, stanceFraction: playingGait.stanceFraction, feet: playingGait.feet, solver: playingGait.solver, basePoseId } : null,
    controls, boneAdjustments,
    root: {
      position: [0, 0, 0] as DirectorRigVector,
      rotation: [0, 0, 0] as DirectorRigVector,
      scaleRule: 'heightM / standing-profile-skinned-bounds-height' as const,
      motionOffsetM,
    },
    grounding: {
      strategy: 'posed-skinned-vertex-min-y' as const,
      referencePoseId: basePoseId,
      referenceMotionPhase: null,
      locomotionStandWeight: weight,
      stableDuringWalk: true,
      preserveRootXZ: true,
    },
    material: { color, roughness: 0.68, metalness: 0.04 },
    rotationConvention: 'restQuaternion * (quaternionXYZW ?? Quaternion(EulerXYZ(rotationRadians))); quaternion takes precedence' as const,
  }
}

export type DirectorActorRigDescription = ReturnType<typeof describeBaseActor>

/** Blend rest-relative rotations on the shortest arc, even across Euler wraparound. */
export function blendDirectorRig(from: DirectorActorRigDescription, to: DirectorActorRigDescription, t: number) {
  const rotation = (item: DirectorActorBoneAdjustment) => item.quaternion
    ? new Quaternion().fromArray(item.quaternion)
    : new Quaternion().setFromEuler(new Euler(...item.rotation, 'XYZ'))
  const targets = new Map(to.boneAdjustments.map(item => [item.bone, item]))
  const boneAdjustments = from.boneAdjustments.map(item => {
    const target = targets.get(item.bone)
    if (!target) return item
    const q = rotation(item).slerp(rotation(target), t)
    const euler = new Euler().setFromQuaternion(q)
    return { ...item, quaternion: q.toArray(), rotation: [euler.x, euler.y, euler.z] as DirectorRigVector }
  })
  return { ...from, boneAdjustments }
}
