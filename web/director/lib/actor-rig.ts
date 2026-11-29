// Pose control conventions adapted from aigc_line. MIT notice:
// docs/third-party/aigc-line-LICENSE.txt. The GLB has its own asset license.
import type { DirectorBodyType, DirectorPoseId } from './director.types'
import { Euler, Quaternion } from 'three'
import { DIRECTOR_GAIT_DEFINITION, resolveDirectorGaitBlendRoot, sampleDirectorGait, sampleDirectorRelaxedArms } from './actor-gait'

export const DIRECTOR_ACTOR_RIG_VERSION = 'ue-mannequin-poses-v5'
export const DIRECTOR_ACTOR_ASSET_URL = '/models/director/ue-mannequin-retopology.glb'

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



// These are offsets from this asset's authored rest pose, not absolute joint
// angles. In particular its elbows already have approximately 32 degrees flex.
// Neutral shoulders were fitted against the actual hierarchy to lower the
// source A-pose without pushing the hands through the thighs.
const NEUTRAL: DirectorRigControls = {
  'leftShoulder.twist': 88, 'leftShoulder.spread': 2, 'leftShoulder.pitch': 28,
  'rightShoulder.twist': -88, 'rightShoulder.spread': -2, 'rightShoulder.pitch': 28,
  'leftElbow.bend': -17, 'rightElbow.bend': -17,
  'leftFingers.curl': 10, 'rightFingers.curl': 10,
}
const SEATED: DirectorRigControls = {
  'leftHip.pitch': 80, 'rightHip.pitch': 80,
  'leftKnee.bend': 90, 'rightKnee.bend': 90,
  'leftFoot.pitch': 10, 'rightFoot.pitch': 10,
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
// The cloned GLB changes shoulder reach and thigh thickness independently in
// each profile. Fit the hand to the upper thigh surface with palm down.
const LAP: Record<DirectorBodyType, ArmPose> = {
  standard: { shoulder: [55, 29, 13], elbow: 53.8, pronation: 61, wrist: [2, -20, -29] },
  heavy: { shoulder: [66, 28, -2], elbow: 78.25, pronation: 62, wrist: [2, -22, -22] },
  slim: { shoulder: [37, 39, 13], elbow: 32.17, pronation: 69, wrist: [7, -7, -38] },
  short: { shoulder: [44, 41, -3], elbow: 44.83, pronation: 69, wrist: [6, -9, -41] },
  tall: { shoulder: [57, 25, 16], elbow: 61.84, pronation: 61, wrist: [1, -25, -20] },
}
// Front hip and knee flex together to keep the sole planted while the opposite
// knee and the top of its foot meet the floor. Angles fitted on the skinned GLB.
const KNEEL: Record<DirectorBodyType, { frontHip: number; rearKnee: number }> = {
  standard: { frontHip: 99.9, rearKnee: 85.65 }, heavy: { frontHip: 111.46, rearKnee: 84.15 },
  slim: { frontHip: 87.34, rearKnee: 87.13 }, short: { frontHip: 100.35, rearKnee: 85.34 },
  tall: { frontHip: 97.52, rearKnee: 85.20 },
}
const READING: DirectorRigControls = {
  'head.pitch': 24,
  ...bothArms({ shoulder: [45, 18, 16], elbow: 66, pronation: -52, wrist: [-32, 20, -2] }),
  'leftFingers.curl': 6, 'rightFingers.curl': 6,
}
const TALKING: DirectorRigControls = {
  'leftShoulder.twist': 3, 'leftShoulder.spread': 26, 'leftShoulder.pitch': 13,
  'leftElbow.bend': 57, 'leftHand.roll': -12, 'leftHand.pitch': -8,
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
    'leftShoulder.twist': 58, 'leftShoulder.spread': -16, 'leftShoulder.pitch': 50,
    'rightShoulder.twist': -58, 'rightShoulder.spread': 16, 'rightShoulder.pitch': 63,
    'leftElbow.bend': 58, 'rightElbow.bend': 78,
    'leftHand.twist': -51, 'leftHand.roll': 6, 'leftHand.pitch': 20,
    'rightHand.twist': 53, 'rightHand.roll': 2, 'rightHand.pitch': 13,
    'leftFingers.curl': 20, 'rightFingers.curl': 20,
  },
  point: {
    'rightShoulder.twist': -20, 'rightShoulder.spread': -12, 'rightShoulder.pitch': 83,
    'rightElbow.bend': -15, 'rightHand.pitch': -6,
    'rightFingers.curl': 52, 'rightIndex.curl': -8,
  },
  kneel: {
    'body.pitch': -6, 'head.pitch': 6,
    'leftHip.pitch': KNEEL.standard.frontHip, 'leftKnee.bend': KNEEL.standard.frontHip - 8, 'leftFoot.pitch': -2,
    'rightHip.pitch': 0, 'rightKnee.bend': KNEEL.standard.rearKnee, 'rightFoot.pitch': -34,
    'leftShoulder.twist': 64, 'leftShoulder.spread': 6, 'leftShoulder.pitch': 30,
    'leftElbow.bend': -3,
  },
  'hands-on-hips': {
    ...bothArms({ shoulder: [85, 0, -17], elbow: 76, pronation: -36, wrist: [-33, -8, -31] }),
    'leftFingers.curl': 4, 'rightFingers.curl': 4,
  },
  wave: {
    ...armControls('right', { shoulder: [-24, 20, 43], elbow: 88, pronation: 39, wrist: [-1, -23, -10] }),
    'rightFingers.curl': -3,
  },
  'hands-up': {
    'leftShoulder.twist': -61, 'leftShoulder.spread': 3, 'leftShoulder.pitch': 106,
    'rightShoulder.twist': 61, 'rightShoulder.spread': -3, 'rightShoulder.pitch': 106,
    'leftElbow.bend': 20, 'rightElbow.bend': 20,
    'leftFingers.curl': -3, 'rightFingers.curl': -3,
  },
  crouch: {
    'body.pitch': -22, 'torso.pitch': -12, 'head.pitch': -21,
    'leftHip.pitch': 92, 'rightHip.pitch': 92,
    'leftKnee.bend': 112, 'rightKnee.bend': 112,
    'leftFoot.pitch': 42, 'rightFoot.pitch': 42,
    ...bothArms({ shoulder: [27, 38, 47], elbow: 18, pronation: 28, wrist: [7, 11, -31] }),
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
  poseId?: DirectorPoseId
  bodyType?: DirectorBodyType
  heightM?: number
  color?: string
  motionPhase?: number
  motionSpeedMps?: number
  motionStrideM?: number
  motionWeight?: number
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

const rad = (value = 0) => value * Math.PI / 180

/** Shared by the browser renderer and server resource API; no DOM or I/O. */
export function describeDirectorActor({ poseId = 'stand', bodyType = 'standard', heightM = 1.72, color = '#38a0b3', motionPhase,
  motionSpeedMps, motionStrideM, motionWeight = 1, motion = 'walk' }: DirectorActorRigOptions = {}) {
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
  const gait = strideStill
    ? sampleDirectorGait({ bodyType, heightM, motionPhase: 0, motionSpeedMps: DIRECTOR_GAIT_DEFINITION.walk.nominalSpeedMps, motion: 'walk' })
    : motionPhase !== undefined ? sampleDirectorGait({ bodyType, heightM, motionPhase, motionSpeedMps, motionStrideM, motion }) : null
  const weight = strideStill ? 1 : gait ? Math.min(1, Math.max(0, motionWeight)) : 0
  if (gait) {
    for (const channel of Object.keys(controls)) {
      controls[channel] = (controls[channel] ?? 0) * (1 - weight) + (NEUTRAL[channel] ?? 0) * weight
    }
    for (const [channel, value] of Object.entries(gait.bodyControls)) controls[channel] = (controls[channel] ?? 0) + value * weight
    // The asset already has flexed interphalangeal joints. A small additional
    // curl gives a relaxed hand; a large offset closes the tips into the thigh.
    controls['leftFingers.curl'] = (controls['leftFingers.curl'] ?? 10) * (1 - weight) + 8 * weight
    controls['rightFingers.curl'] = (controls['rightFingers.curl'] ?? 10) * (1 - weight) + 8 * weight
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
        .slerp(new Quaternion().fromArray(solved.quaternion), weight)
      adjustment.quaternion = quaternion.toArray()
      const euler = new Euler().setFromQuaternion(quaternion, 'XYZ')
      adjustment.rotation = [euler.x, euler.y, euler.z]
    }
  }
  const motionOffsetM: DirectorRigVector = gait ? resolveDirectorGaitBlendRoot({ bodyType, heightM, basePoseId, weight, controls,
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

export type DirectorActorRigDescription = ReturnType<typeof describeDirectorActor>
