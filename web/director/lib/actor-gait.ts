import { Euler, Matrix3, Matrix4, Object3D, Quaternion, Vector3 } from 'three'
import calibration from './actor-gait-calibration.json'
import type { DirectorBodyType, DirectorPoseId } from './director.types'

export const DIRECTOR_GAIT_VERSION = 'distance-contact-gait-v6'
export const DIRECTOR_GAIT_DEFINITION = {
  version: DIRECTOR_GAIT_VERSION,
  phaseUnit: 'complete-left-right-cycle',
  phaseRule: 'cumulative-local-path-distance-meters / strideM + stance-lead-on-tracks',
  referenceHeightM: calibration.referenceHeightM,
  calibrationAssetSha256: calibration.assetSha256,
  bodyLegFactors: calibration.bodyLegFactors,
  walk: { stanceFraction: 0.60, strikeShare: .5, liftHeightRatio: 0.045, baseStrideHeightRatio: 0.60, nominalSpeedMps: 1.05,
    strideExponent: .55, minStrideRatio: .35, maxStrideRatio: 1.32, heelStrikeDeg: 13, toeOffDeg: 28,
    nominalTrunkLeanDeg: 3.5, maxTrunkLeanDeg: 6, trunkOscillationDeg: .4 },
  run: { stanceFraction: 0.36, strikeShare: .41, liftHeightRatio: 0.12, baseStrideHeightRatio: 1.05, nominalSpeedMps: 2.7,
    strideExponent: .72, minStrideRatio: .45, maxStrideRatio: 1.50, heelStrikeDeg: 8, toeOffDeg: 37,
    nominalTrunkLeanDeg: 10, maxTrunkLeanDeg: 14, trunkOscillationDeg: 1 },
  solver: 'calibrated-two-bone-parent-space-pole-and-scaled-calf-reach',
  contactRule: 'path-anchored-footprint-and-heading; smooth-swing-between-contacts',
  interpolation: 'cubic-Hermite-stance-to-swing; smooth-contact; quaternion-slerp-base-pose',
  footOrientation: 'heel-strike-flat-support-toe-off; calibrated-sagittal-roll-and-contact-pivot',
  handOrientation: 'anatomical-thumb-forward-palm-inward; forearm-axial-roll; wrist-follows-forearm',
  armMotion: 'contralateral-speed-dependent-arm-arc; delayed-elbow-and-wrist; inward-forward-swing',
  rootMotion: 'support-leg-weight-transfer; ballistic-run-flight',
  startStop: 'whole-steps-with-stationary-endpoint-footprints',
  blendGrounding: 'resolved-blended-leg-support-hull; calibrated-base-pose-ground-offset',
} as const

type Motion = 'walk' | 'run'
/** Foot position in actor-local metres, yaw in radians and swing progress. */
export interface DirectorFootprint {
  x: number; z: number; yaw: number
  swing: number; first: boolean; last: boolean; rest: number
}
export type DirectorFootprints = readonly [DirectorFootprint, DirectorFootprint]
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const finite = (n: number | undefined, fallback: number) => Number.isFinite(n) ? n! : fallback
export function resolveDirectorGaitMetrics({ bodyType = 'standard', heightM = 1.72, speedMps, motion = 'walk' }: {
  bodyType?: DirectorBodyType; heightM?: number; speedMps?: number; motion?: Motion
} = {}) {
  const legFactor = DIRECTOR_GAIT_DEFINITION.bodyLegFactors[bodyType]
  const definition = DIRECTOR_GAIT_DEFINITION[motion]
  const speed = Math.max(0, finite(speedMps, definition.nominalSpeedMps))
  const legScale = heightM / calibration.referenceHeightM * legFactor
  const speedRatio = speed / (definition.nominalSpeedMps * Math.sqrt(legScale))
  const strideM = heightM * legFactor * definition.baseStrideHeightRatio
    * clamp(speedRatio ** definition.strideExponent, definition.minStrideRatio, definition.maxStrideRatio)
  const cyclesPerSecond = speed > 1e-6 ? speed / strideM : 0
  return { strideM, speedRatio, cyclesPerSecond, cycleDurationSec: cyclesPerSecond > 0 ? 1 / cyclesPerSecond : 0,
    stanceFraction: clamp(definition.stanceFraction - .06 * (speedRatio - 1), motion === 'run' ? .30 : .55, motion === 'run' ? .43 : .66),
    liftHeightM: heightM * legFactor * definition.liftHeightRatio * clamp(.78 + .22 * speedRatio, .78, 1.16) }
}

type ChainData = typeof calibration.profiles.standard.chains.leftLeg
interface Chain {
  parent: Object3D
  baseParentMatrix: Matrix4
  bones: [Object3D, Object3D, Object3D]
  neutral: Quaternion[]
  rest: Quaternion[]
  positions: Vector3[]
  solePoints: Vector3[]
  sole?: { neutral: Vector3[]; heel: number; toe: number; frameInverse: Quaternion }
  handBasis?: { fingerAxis: Vector3; thumbAxis: Vector3 }
}
const chainsByBody = new Map<DirectorBodyType, Record<string, Chain>>()
function getChains(bodyType: DirectorBodyType) {
  const cached = chainsByBody.get(bodyType)
  if (cached) return cached
  const chains: Record<string, Chain> = {}
  for (const [name, data] of Object.entries(calibration.profiles[bodyType].chains)) {
    const source = data as ChainData
    const parent = new Object3D()
    parent.matrixAutoUpdate = false
    parent.matrix.fromArray(source.parentMatrix)
    const bones = source.joints.map(joint => {
      const bone = new Object3D()
      bone.name = joint.name
      bone.position.fromArray(joint.position)
      bone.quaternion.fromArray(joint.quaternion)
      bone.scale.fromArray(joint.scale)
      return bone
    }) as Chain['bones']
    parent.add(bones[0]); bones[0].add(bones[1]); bones[1].add(bones[2])
    parent.updateMatrixWorld(true)
    const basis = (data as unknown as { handBasis?: { fingerAxis: number[]; thumbAxis: number[] } }).handBasis
    chains[name] = { parent, baseParentMatrix: parent.matrix.clone(), bones, neutral: bones.map(bone => bone.quaternion.clone()),
      rest: source.joints.map(joint => new Quaternion().fromArray(joint.restQuaternion)),
      positions: bones.map(bone => bone.getWorldPosition(new Vector3())),
      solePoints: ('solePoints' in source ? source.solePoints : []).map(point => new Vector3(...point as [number, number, number])),
      handBasis: basis ? { fingerAxis: new Vector3().fromArray(basis.fingerAxis), thumbAxis: new Vector3().fromArray(basis.thumbAxis) } : undefined }
    const chain = chains[name]
    if (chain.solePoints.length) {
      const foot = bones[2]
      const neutral = chain.solePoints.map(point => point.clone().applyMatrix4(foot.matrixWorld))
      const floor = Math.min(...neutral.map(point => point.y))
      // Anchor the roll on the outsole, excluding the upturned shoe tips.
      const bottom = neutral.map((point, index) => ({ point, index })).filter(({ point }) => point.y < floor + .005)
      const heel = bottom.reduce((a, b) => a.point.z < b.point.z ? a : b).index
      const toe = bottom.reduce((a, b) => a.point.z > b.point.z ? a : b).index
      const up = new Vector3(0, 1, 0).applyMatrix3(new Matrix3().setFromMatrix4(foot.matrixWorld).transpose()).divide(foot.scale).normalize()
      const forward = new Vector3(0, 0, 1).transformDirection(foot.matrixWorld.clone().invert()).multiply(foot.scale).normalize()
      chain.sole = { neutral, heel, toe, frameInverse: frameRotation(up, forward).invert() }
    }
  }
  chainsByBody.set(bodyType, chains)
  return chains
}

const tmp = { a: new Vector3(), b: new Vector3(), from: new Vector3(), to: new Vector3(),
  inverse: new Matrix4(), delta: new Quaternion() }

/** Direction solve in each bone's parent frame also respects nonuniform profile scales. */
function aim(chain: Chain, boneIndex: 0 | 1, point: Vector3) {
  const bone = chain.bones[boneIndex], child = chain.bones[boneIndex + 1]
  tmp.inverse.copy(bone.parent!.matrixWorld).invert()
  child.getWorldPosition(tmp.from).applyMatrix4(tmp.inverse).sub(bone.position).normalize()
  tmp.to.copy(point).applyMatrix4(tmp.inverse).sub(bone.position).normalize()
  bone.quaternion.premultiply(tmp.delta.setFromUnitVectors(tmp.from, tmp.to)).normalize()
  chain.parent.updateMatrixWorld(true)
}

function boneAdjustments(chain: Chain) {
  return chain.bones.map((bone, index) => ({ bone: bone.name,
    quaternion: chain.rest[index].clone().invert().multiply(bone.quaternion).normalize().toArray() as [number, number, number, number] }))
}

/** Anatomical wrist frame: fingers continue the forearm, thumb faces forward.
 * Forearm pronation supplies the large axial roll; the wrist only adds a small
 * flexion, so changing palm direction does not introduce a sideways wrist kink.
 */
function orientRelaxedHand(chain: Chain, wristFlex = 0) {
  const [, forearm, hand] = chain.bones
  const basis = chain.handBasis!
  hand.quaternion.copy(chain.neutral[2])
  const axis = hand.position.clone().normalize()
  const finger = basis.fingerAxis.clone().multiply(hand.scale).applyQuaternion(hand.quaternion).normalize()
  hand.quaternion.premultiply(new Quaternion().setFromUnitVectors(finger, axis)).normalize()
  chain.parent.updateMatrixWorld(true)
  // Project desired radial/thumb direction into the actual scaled forearm
  // frame, then twist around its exact wrist-translation axis. Wrist position
  // is invariant under this operation, including nonuniform body profiles.
  const forearmDirection = hand.getWorldPosition(new Vector3()).sub(forearm.getWorldPosition(new Vector3())).normalize()
  // Palm-inward remains well-defined when a running forearm rises through
  // horizontal; projecting world-forward there would flip the wrist 180°.
  const desired = new Vector3(-1, 0, 0).cross(forearmDirection).normalize()
    .transformDirection(new Matrix4().copy(forearm.matrixWorld).invert())
  desired.addScaledVector(axis, -desired.dot(axis)).normalize()
  const radial = basis.thumbAxis.clone().multiply(hand.scale).applyQuaternion(hand.quaternion)
  radial.addScaledVector(axis, -radial.dot(axis)).normalize()
  const angle = Math.atan2(axis.dot(radial.clone().cross(desired)), radial.dot(desired))
  forearm.quaternion.multiply(new Quaternion().setFromAxisAngle(axis, angle)).normalize()
  hand.quaternion.multiply(new Quaternion().setFromAxisAngle(basis.thumbAxis, wristFlex)).normalize()
  chain.parent.updateMatrixWorld(true)
}

function frameRotation(up: Vector3, forward: Vector3) {
  const right = up.clone().cross(forward).normalize()
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, up, right.clone().cross(up)))
}

function solveLeg(chain: Chain, target: Vector3, pole: Vector3, pitch: number, yaw: number) {
  const [upper, lower, end] = chain.bones
  chain.bones.forEach((bone, index) => bone.quaternion.copy(chain.neutral[index]))
  const inverse = tmp.inverse.copy(chain.parent.matrixWorld).invert()
  const delta = target.clone().applyMatrix4(inverse).sub(upper.position)
  const direction = delta.clone().normalize()
  const bend = pole.clone().transformDirection(inverse)
  bend.addScaledVector(direction, -bend.dot(direction)).normalize()
  const neutralAxis = lower.position.clone().multiply(upper.scale).applyQuaternion(chain.neutral[0]).normalize()
  const calfLength = end.position.clone().multiply(lower.scale).length()
  const candidate = new Vector3(), invRotation = new Quaternion()
  // Test reach in the calf's parent coordinates. A world-space triangle treats
  // an anisotropically scaled thigh as rigid and can flip the knee near extension.
  const calfError = (angle: number) => {
    candidate.copy(direction).multiplyScalar(Math.cos(angle)).addScaledVector(bend, Math.sin(angle))
    upper.quaternion.setFromUnitVectors(neutralAxis, candidate).multiply(chain.neutral[0])
    return candidate.copy(delta).applyQuaternion(invRotation.copy(upper.quaternion).invert())
      .divide(upper.scale).sub(lower.position).length() - calfLength
  }
  if (calfError(0) < 0) {
    let low = 0, high = Math.PI
    for (let iteration = 0; iteration < 16; iteration++) {
      const middle = (low + high) / 2
      if (calfError(middle) > 0) high = middle
      else low = middle
    }
    calfError((low + high) / 2)
  }
  chain.parent.updateMatrixWorld(true)
  aim(chain, 1, target)
  // A normal and a tangent use different transforms under nonuniform scale.
  // Constrain both; correcting only the normal lets the planted shoe twist.
  const normal = new Vector3(0, Math.cos(pitch), Math.sin(pitch)).applyAxisAngle(verticalAxis, yaw)
    .applyMatrix3(new Matrix3().setFromMatrix4(lower.matrixWorld).transpose()).normalize()
  const forward = new Vector3(0, -Math.sin(pitch), Math.cos(pitch)).applyAxisAngle(verticalAxis, yaw)
    .transformDirection(tmp.inverse.copy(lower.matrixWorld).invert())
  end.quaternion.copy(frameRotation(normal, forward).multiply(chain.sole!.frameInverse))
  chain.parent.updateMatrixWorld(true)
  return boneAdjustments(chain)
}

/** Correct the relaxed stand frame too, so stopping never restores back-facing
 * palms. Other authored gestures keep their original explicit wrist controls. */
export function sampleDirectorRelaxedArms(bodyType: DirectorBodyType = 'standard') {
  const profile = getChains(bodyType)
  const adjustments: ReturnType<typeof boneAdjustments> = []
  for (const side of ['left', 'right']) {
    const arm = profile[`${side}Arm`]
    arm.parent.matrix.copy(arm.baseParentMatrix)
    arm.bones.forEach((bone, index) => bone.quaternion.copy(arm.neutral[index]))
    arm.parent.updateMatrixWorld(true)
    if (bodyType === 'heavy') {
      // A broad clavicle moves the hands out as well as the shoulders. Let
      // the resting elbows hang nearer the ribs without rolling either palm.
      const shoulder = arm.bones[0].getWorldPosition(new Vector3())
      const elbow = arm.bones[1].getWorldPosition(new Vector3())
      const adduction = (side === 'left' ? -5 : 5) * Math.PI / 180
      const direction = elbow.sub(shoulder).applyAxisAngle(new Vector3(0, 0, 1), adduction)
      aim(arm, 0, direction.add(shoulder))
    }
    orientRelaxedHand(arm, 2 * Math.PI / 180)
    adjustments.push(...boneAdjustments(arm))
  }
  return adjustments
}

function pivotRotation(matrix: number[], rotation: [number, number, number]) {
  const pivot = new Matrix4().fromArray(matrix)
  return pivot.clone().multiply(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromEuler(new Euler(...rotation, 'XYZ'))))
    .multiply(pivot.clone().invert())
}

/** Exact support of the final slerped leg pose during a start/stop fade. This
 * avoids lowering the root on a different curve from the knees, which otherwise
 * sinks the feet a few millimeters at intermediate locomotion weights. */
export function resolveDirectorGaitBlendRoot({ bodyType, heightM, basePoseId, weight, controls, boneAdjustments, flightHeightM = 0,
  fallbackRootOffsetM }: { bodyType: DirectorBodyType; heightM: number; basePoseId: DirectorPoseId; weight: number;
  controls: Record<string, number>; boneAdjustments: { bone: string; rotation: [number, number, number]; quaternion?: [number, number, number, number] }[];
  flightHeightM?: number; fallbackRootOffsetM: [number, number, number] }) {
  if (weight <= 0) return [0, 0, 0] as [number, number, number]
  if (weight >= 1) return fallbackRootOffsetM
  const profile = getChains(bodyType)
  const rotation: [number, number, number] = [controls['body.yaw'] ?? 0, controls['body.roll'] ?? 0, -(controls['body.pitch'] ?? 0)]
    .map(value => value * Math.PI / 180) as [number, number, number]
  const delta = pivotRotation(calibration.profiles[bodyType].pivots.pelvis, rotation)
  let soleY = Infinity
  for (const side of ['left', 'right']) {
    const leg = profile[`${side}Leg`]
    leg.parent.matrix.copy(delta).multiply(leg.baseParentMatrix)
    leg.bones.forEach((bone, index) => {
      const adjustment = boneAdjustments.find(item => item.bone === bone.name)!
      const offset = adjustment.quaternion ? new Quaternion().fromArray(adjustment.quaternion)
        : new Quaternion().setFromEuler(new Euler(...adjustment.rotation, 'XYZ'))
      bone.quaternion.copy(leg.rest[index]).multiply(offset)
    })
    leg.parent.updateMatrixWorld(true)
    for (const point of leg.solePoints) soleY = Math.min(soleY, tmp.a.copy(point).applyMatrix4(leg.bones[2].matrixWorld).y)
  }
  const offsets = calibration.profiles[bodyType].poseGroundOffsetsM
  const placementDeltaM = (offsets[basePoseId] - offsets.stand) * (1 - weight)
  const y = (-soleY - placementDeltaM) * heightM / calibration.referenceHeightM + weight * flightHeightM
  return [fallbackRootOffsetM[0] * weight, Math.abs(y) < 1e-6 ? 0 : y, 0] as [number, number, number]
}

/** Maximum supported pelvis height from the actual parent-space reach ellipsoid.
 * Unlike a fixed crouch offset, this lets the stance knee extend under the hip. */
function supportPelvisHeight(chain: Chain, target: Vector3, kneeFlex: number) {
  chain.bones.forEach((bone, index) => bone.quaternion.copy(chain.neutral[index]))
  chain.parent.updateMatrixWorld(true)
  const hip = chain.bones[0].getWorldPosition(new Vector3())
  const localReach = (chain.bones[1].position.length() * chain.bones[0].scale.x
    + chain.bones[2].position.length() * chain.bones[0].scale.x * chain.bones[1].scale.x) * Math.cos(kneeFlex / 2)
  const inverse = new Matrix3().setFromMatrix4(chain.parent.matrixWorld).invert()
  const horizontal = target.clone().sub(hip); horizontal.y = 0; horizontal.applyMatrix3(inverse)
  const vertical = new Vector3(0, 1, 0).applyMatrix3(inverse)
  const a = vertical.lengthSq(), b = 2 * horizontal.dot(vertical), c = horizontal.lengthSq() - localReach * localReach
  const dy = (-b - Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a)
  return target.y - dy - hip.y
}

/** Explicit contact/swing channels: a planted foot moves backward at root speed. */
const smoothstep = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t) }
const verticalAxis = new Vector3(0, 1, 0)

export type DirectorJump = { timeSec: number; flightSec: number }

/** The path moves the actor through the air. Solve the two feet in the actor's
 * frame so loading and landing occur over the same planted contact points. */
export function sampleDirectorJump({ timeSec: t, flightSec }: DirectorJump, bodyType: DirectorBodyType, heightM: number) {
  const after = t - flightSec
  const phase = clamp(t / flightSec, 0, 1)
  const weight = smoothstep((t + .62) / .25) * smoothstep((.63 - after) / .25)
  const prepare = smoothstep((t + .55) / .35) * smoothstep(-t / .20)
  const absorb = smoothstep(after / .17) * smoothstep((.57 - after) / .40)
  const air = Math.sin(Math.PI * phase)
  const tuck = air * air
  const load = prepare + absorb
  const drive = smoothstep((t + .22) / .24) * smoothstep((.34 - after) / .36)
  const rad = Math.PI / 180
  const pitch = -20 * load - 7 * drive - 6 * tuck
  const torsoPitch = -13 * load - 5 * tuck
  const bodyControls = { 'body.pitch': pitch, 'torso.pitch': torsoPitch, 'head.pitch': (pitch + torsoPitch) * .8 }
  const pelvisDelta = pivotRotation(calibration.profiles[bodyType].pivots.pelvis, [0, 0, -pitch * rad])
  const torsoDelta = pelvisDelta.clone().multiply(pivotRotation(calibration.profiles[bodyType].pivots.torso, [0, 0, -torsoPitch * rad]))
  const profile = getChains(bodyType)
  const legScale = DIRECTOR_GAIT_DEFINITION.bodyLegFactors[bodyType]
  const pelvisY = -(.20 * prepare + .18 * absorb + .016 * drive) * legScale
  const pelvisZ = (-.105 * load + .075 * drive * Math.cos(phase * Math.PI)) * legScale
  const adjustments: ReturnType<typeof solveLeg> = []
  for (const [side, sign] of [['left', 1], ['right', -1]] as const) {
    const leg = profile[`${side}Leg`], arm = profile[`${side}Arm`]
    leg.parent.matrix.copy(pelvisDelta).multiply(leg.baseParentMatrix)
    leg.parent.updateMatrixWorld(true)
    const target = leg.positions[2].clone()
    target.y += (.19 * tuck + .055 * air) * legScale - pelvisY
    target.z += (.09 * tuck - .11 * Math.sin(phase * 2 * Math.PI)) * legScale - pelvisZ
    const pole = new Vector3(sign * .12, 0, 1)
    const footPitch = (18 * air - 13 * tuck) * rad
    let solution = solveLeg(leg, target, pole, footPitch, 0)
    // Correct the sole of nonuniformly scaled legs while planted.
    if (t <= 0 || after >= 0) {
      for (let iteration = 0; iteration < 5; iteration++) {
        let bottom = Infinity
        for (const point of leg.solePoints) bottom = Math.min(bottom, tmp.a.copy(point).applyMatrix4(leg.bones[2].matrixWorld).y)
        const correction = -pelvisY - bottom
        if (Math.abs(correction) < .00005) break
        target.y += correction
        solution = solveLeg(leg, target, pole, footPitch, 0)
      }
    }
    adjustments.push(...solution)
    arm.parent.matrix.copy(torsoDelta).multiply(arm.baseParentMatrix)
    arm.bones.forEach((bone, index) => bone.quaternion.copy(arm.neutral[index]))
    arm.parent.updateMatrixWorld(true)
    const upper = (-50 * prepare + (105 - 54 * phase) * drive + 17 * absorb) * rad
    const lower = upper + (16 + 16 * tuck) * rad
    const shoulder = arm.bones[0].getWorldPosition(new Vector3())
    aim(arm, 0, shoulder.add(new Vector3(sign * .26, -Math.cos(upper), Math.sin(upper))))
    const elbow = arm.bones[1].getWorldPosition(new Vector3())
    aim(arm, 1, elbow.add(new Vector3(sign * .04, -Math.cos(lower), Math.sin(lower))))
    orientRelaxedHand(arm)
    adjustments.push(...boneAdjustments(arm))
  }
  const scale = heightM / calibration.referenceHeightM
  return { weight, bodyControls, adjustments, rootOffsetM: [0, pelvisY * scale, pelvisZ * scale] as [number, number, number] }
}
function footAt(phase: number, strideM: number, stance: number, liftM: number, motion: Motion, step?: DirectorFootprint) {
  const p = ((phase % 1) + 1) % 1
  const { heelStrikeDeg, toeOffDeg, strikeShare } = DIRECTOR_GAIT_DEFINITION[motion]
  const lead = strideM * stance * strikeShare
  if (p <= stance) {
    const t = p / stance
    return { z: lead - strideM * p, y: 0, contact: 1, pivot: smoothstep((t - .24) / .38),
      pitch: (-heelStrikeDeg * (1 - smoothstep(t / .24)) + toeOffDeg * smoothstep((t - .62) / .38)) * Math.PI / 180,
      load: Math.sin(Math.PI * t) ** 2 }
  }
  const u = step?.swing ?? (p - stance) / (1 - stance)
  const edge = step?.first || step?.last
  // Fold the heel up early in recovery, then open the shin for landing.
  const lift = Math.sin(Math.PI * u) ** 2 * (motion === 'run' && !edge ? 1.12 + .38 * Math.sin(2 * Math.PI * u) : 1)
  return { z: lead + strideM * (smoothstep(u) - p),
    y: liftM * lift * (edge ? .55 : 1), contact: edge && (u === 0 || u === 1) ? 1 : 0, pivot: 1 - smoothstep((u - .22) / .5),
    pitch: ((step?.first ? 0 : toeOffDeg * (1 - smoothstep(u / .62))) - (step?.last ? 0 : heelStrikeDeg * smoothstep((u - .63) / .37))) * Math.PI / 180,
    load: 0 }
}

export function sampleDirectorGait({ bodyType = 'standard', heightM = 1.72, motionPhase = 0, motionSpeedMps,
  motionStrideM, motion = 'walk', motionSteps, supportWeight = 1 }: {
  bodyType?: DirectorBodyType; heightM?: number; motionPhase?: number; motionSpeedMps?: number; motionStrideM?: number; motion?: Motion
  motionSteps?: DirectorFootprints; supportWeight?: number
}) {
  const metrics = resolveDirectorGaitMetrics({ bodyType, heightM, speedMps: motionSpeedMps, motion })
  const strideM = Math.max(.01, finite(motionStrideM, metrics.strideM))
  const scale = heightM / calibration.referenceHeightM
  const phase = ((motionPhase % 1) + 1) % 1
  const strideReferenceM = strideM / scale
  const profile = getChains(bodyType)
  const legFactor = DIRECTOR_GAIT_DEFINITION.bodyLegFactors[bodyType]
  const strideRatio = clamp(strideReferenceM / (1.72 * .64 * legFactor), .45, 1.3)
  const wave = Math.cos(phase * Math.PI * 2), sway = Math.sin(phase * Math.PI * 2)
  // Measure the authored shoulder-to-hip line for each set of proportions
  // before adding the requested forward lean in world space.
  const restTrunk = tmp.a.copy(profile.leftArm.positions[0]).add(profile.rightArm.positions[0])
    .sub(profile.leftLeg.positions[0]).sub(profile.rightLeg.positions[0])
  const restLean = Math.atan2(restTrunk.z, restTrunk.y) * 180 / Math.PI
  const gait = DIRECTOR_GAIT_DEFINITION[motion]
  const forwardLean = Math.min(gait.nominalTrunkLeanDeg * metrics.speedRatio, gait.maxTrunkLeanDeg)
    + gait.trunkOscillationDeg * Math.min(1, metrics.speedRatio) * Math.sin(phase * Math.PI * 4)
  const pitch = restLean - forwardLean
  // The upper-spine pivot has a shorter lever to the shoulders than the hips.
  // Share the lean across both, and counter-rotate the head for a steady gaze.
  // The heavy profile's nonuniform trunk scale attenuates the head rotation.
  // Arm drive keeps increasing after the leg reach limit caps stride length.
  // The chest follows the hip turn slightly late, with the head compensating
  // for the combined parent rotations so the face still points down the path.
  const running = motion === 'run'
  const effort = clamp(metrics.speedRatio, .25, 1.7)
  const pelvisYaw = -3.2 * wave * strideRatio
  const chestYaw = (running ? 1.1 + 2.2 * effort : 2.4 * strideRatio) * Math.cos(phase * Math.PI * 2 - .10)
  const chestRoll = (running ? .38 : .22) * effort * sway
  const bodyControls: Record<string, number> = {
    'body.yaw': pelvisYaw, 'body.roll': .8 * sway * strideRatio, 'body.pitch': pitch * .65,
    'torso.yaw': chestYaw - pelvisYaw, 'torso.roll': chestRoll - .8 * sway * strideRatio, 'torso.pitch': pitch * .70,
    'head.yaw': -.82 * chestYaw, 'head.roll': -.8 * chestRoll, 'head.pitch': pitch * (bodyType === 'heavy' ? 1.45 : 1.10),
  }
  const radians = (prefix: string): [number, number, number] => [bodyControls[`${prefix}.yaw`] ?? 0,
    bodyControls[`${prefix}.roll`] ?? 0, -(bodyControls[`${prefix}.pitch`] ?? 0)].map(value => value * Math.PI / 180) as [number, number, number]
  const bodyRotation = radians('body')
  const pelvisDelta = pivotRotation(calibration.profiles[bodyType].pivots.pelvis, bodyRotation.map(value => value * supportWeight) as [number, number, number])
  const torsoDelta = pelvisDelta.clone().multiply(pivotRotation(calibration.profiles[bodyType].pivots.torso, radians('torso')))
  for (const [name, chain] of Object.entries(profile)) {
    chain.parent.matrix.copy(name.endsWith('Arm') ? torsoDelta : pelvisDelta).multiply(chain.baseParentMatrix)
    chain.parent.updateMatrixWorld(true)
  }
  const stance = metrics.stanceFraction
  const footChannels = [0, .5].map((offset, i) => footAt(phase + offset, strideReferenceM, stance, metrics.liftHeightM / scale, motion, motionSteps?.[i]))
  // Transfer the body's weight over the support leg. Subtract the exact same
  // displacement from both foot targets so the path and planted soles stay put.
  const pelvisX = Math.cos((phase - stance / 2) * 2 * Math.PI) * (running ? .012 : .026) * legFactor * supportWeight
  const steps = ['left', 'right'].map((side, index) => {
    const leg = profile[`${side}Leg`], foot = footChannels[index], sole = leg.sole!
    const step = motionSteps?.[index], yaw = step?.yaw ?? 0
    const ankle = leg.positions[2]
    const pivot = leg.solePoints[sole.heel].clone().lerp(leg.solePoints[sole.toe], foot.pivot)
    const anchor = sole.neutral[sole.heel].clone().lerp(sole.neutral[sole.toe], foot.pivot)
    const pivotOffset = anchor.clone().sub(ankle)
    const moving = 1 - (step?.rest ?? 0)
    anchor.x -= ankle.x * (running ? .41 : .25) * moving
    anchor.z += (leg.positions[0].z - ankle.z) * moving
    anchor.applyAxisAngle(verticalAxis, yaw)
    anchor.x += (step ? step.x / scale : 0) - pelvisX
    anchor.z += step ? step.z / scale : foot.z
    // Rotate about a stationary heel/forefoot during stance. Estimate the ankle
    // directly from the neutral support hull before the scaled-chain correction.
    const cs = Math.cos(foot.pitch), sn = Math.sin(foot.pitch)
    const bottom = Math.min(...sole.neutral.map(point => cs * (point.y - ankle.y) - sn * (point.z - ankle.z)))
    const target = new Vector3(-pivotOffset.x, foot.y - bottom, -sn * pivotOffset.y - cs * pivotOffset.z)
      .applyAxisAngle(verticalAxis, yaw)
    target.x += anchor.x
    target.z += anchor.z
    const flex = (running ? 14 : 12 + 8 * foot.load) * supportWeight
    const reach = supportPelvisHeight(leg, target, flex * Math.PI / 180) - .004 * legFactor * supportWeight
    return { pivot, anchor, target, yaw, reach }
  })
  // Compress under load and follow a gravity arc between toe-off and the
  // opposite heel strike. A recovering leg must flex, never pull the hips down.
  const halfPhase = phase % .5
  // A narrow pelvis scales the leg's fore-aft reach as well as the torso.
  // Account for it before landing so contact does not snap the knees straight.
  const basis = profile.leftLeg.baseParentMatrix
  const reachRatio = Math.max(1, tmp.a.setFromMatrixColumn(basis, 0).length() / tmp.b.setFromMatrixColumn(basis, 1).length())
  const supportSpan = strideReferenceM * stance / legFactor
  let pelvisY: number
  if (running) {
    const flightSec = (.5 - stance) * strideM / Math.max(.01, finite(motionSpeedMps, gait.nominalSpeedMps))
    const air = clamp((halfPhase - stance) / (.5 - stance), 0, 1)
    const flight = Math.min(.12, flightSec) ** 2 * 4.905 * air * (1 - air) / scale
    const compression = Math.sin(Math.PI * Math.min(1, halfPhase / stance))
    const depth = .022 + (.038 + .066 * (reachRatio ** 2 - 1)) * (supportSpan / .65) ** 2
    pelvisY = (flight - (depth + .036 * compression) * legFactor) * supportWeight
  } else {
    // Walk over the planted leg, easing down *before* the next heel strike.
    // Estimate the vertical loss of reach at half the stance span.
    const drop = Math.max(0, (supportSpan * reachRatio / 2) ** 2 / 1.6 - .012)
    pelvisY = -(.018 + drop * Math.cos(2 * Math.PI * (halfPhase + .01)) ** 2) * legFactor * supportWeight
  }
  for (const [index, step] of steps.entries()) {
    if (!footChannels[index].contact) continue
    const reach = step.reach
    const blend = Math.max(.008 - Math.abs(pelvisY - reach), 0) / .008
    pelvisY = Math.min(pelvisY, reach) - blend * blend * .002 * supportWeight
  }
  const targets: Record<string, { positionM: number[]; soleHeightM: number; targetWeight: 1; contact: number }> = {}
  const adjustments: ReturnType<typeof solveLeg> = []
  for (const [index, [side, phaseOffset, sign]] of ([['left', 0, 1], ['right', .5, -1]] as const).entries()) {
    const leg = profile[`${side}Leg`], arm = profile[`${side}Arm`]
    const foot = footChannels[index]
    const { pivot, anchor, target, yaw, reach } = steps[index]
    if (!foot.contact && reach < pelvisY) {
      foot.y += pelvisY - reach
      target.y += pelvisY - reach
    }
    target.y -= pelvisY
    const pole = new Vector3(sign * .08, 0, 1).applyAxisAngle(verticalAxis, clamp(yaw * .5, -.65, .65))
    let legAdjustments = solveLeg(leg, target, pole, foot.pitch, yaw)
    for (let iteration = 0; iteration < 12; iteration += 1) {
      let soleY = Infinity
      for (const point of leg.solePoints) soleY = Math.min(soleY, tmp.a.copy(point).applyMatrix4(leg.bones[2].matrixWorld).y)
      const landed = tmp.a.copy(pivot).applyMatrix4(leg.bones[2].matrixWorld)
      const correction = tmp.b.set(anchor.x - landed.x, foot.y - soleY - pelvisY, anchor.z - landed.z)
      if (correction.lengthSq() < 1e-9) break
      target.addScaledVector(correction, .60)
      legAdjustments = solveLeg(leg, target, pole, foot.pitch, yaw)
    }
    adjustments.push(...legAdjustments)
    targets[side] = { positionM: [(target.x + pelvisX) * scale, (target.y + pelvisY) * scale, target.z * scale],
      soleHeightM: foot.y * scale, targetWeight: 1, contact: foot.contact }
    arm.bones.forEach((bone, joint) => bone.quaternion.copy(arm.neutral[joint]))
    arm.parent.updateMatrixWorld(true)
    const shoulder = arm.bones[0].getWorldPosition(new Vector3())
    // Delay each joint by a fraction of the same distance-based cycle, so
    // seeking backwards retains the follow-through without playback history.
    const cycle = (phase + phaseOffset) * Math.PI * 2
    const swing = -Math.cos(cycle - .14)
    const elbowSwing = -Math.cos(cycle - .52)
    const wristSwing = -Math.cos(cycle - .80)
    const rad = Math.PI / 180
    const upperAngle = (running ? (20 + 15 * effort) * swing - 6 : (10 + 8 * effort) * swing - 1.5) * rad
    const elbowAngle = (running ? 52 + 18 * effort + (8 + 4 * effort) * elbowSwing
      : 14 + 9 * effort + (4 + 2 * effort) * elbowSwing) * rad
    // The elbow clears the waist as the arm travels back. The forearm sweeps
    // in front of the chest only once the hand has passed the hip.
    const clearance = bodyType === 'heavy' || bodyType === 'short' ? 18 : 14
    const upperOut = (clearance - (running ? 4 : 2) * swing) * rad
    // At a slow jog the elbow stays low, so the curled fingers pass the thigh
    // later, especially on the widest profile.
    const delay = running ? (bodyType === 'heavy' ? .80 : .40) * Math.max(0, 1 - effort) : 0
    const forward = smoothstep((.55 + .5 * (swing + elbowSwing) - delay) / 1.55)
    const lowerOut = (running ? 2 - (17 + 4 * effort) * forward : 6 - (8 + 3 * effort) * forward) * rad
    const upperDirection = new Vector3(sign * Math.sin(upperOut), -Math.cos(upperAngle) * Math.cos(upperOut), Math.sin(upperAngle) * Math.cos(upperOut))
    const lowerDirection = new Vector3(sign * Math.sin(lowerOut), -Math.cos(upperAngle + elbowAngle) * Math.cos(lowerOut),
      Math.sin(upperAngle + elbowAngle) * Math.cos(lowerOut))
    // Author directions, not a low wrist position: this preserves the intended
    // elbow bend rather than saturating IK at full arm extension. Each aim uses
    // the actual scaled parent frame, so all five bodies follow the same arc.
    aim(arm, 0, shoulder.clone().addScaledVector(upperDirection, 10))
    const elbow = arm.bones[1].getWorldPosition(new Vector3())
    aim(arm, 1, elbow.clone().addScaledVector(lowerDirection, 10))
    orientRelaxedHand(arm, (2 + (running ? 3 : 2) * wristSwing) * rad)
    bodyControls[`${side}Fingers.curl`] = running ? 32 + 10 * effort + 2 * wristSwing : 8 + 3 * effort + 1.5 * wristSwing
    adjustments.push(...boneAdjustments(arm))
  }
  return { version: DIRECTOR_GAIT_VERSION, phase, motion, strideM, speedMps: finite(motionSpeedMps, DIRECTOR_GAIT_DEFINITION[motion].nominalSpeedMps),
    stanceFraction: metrics.stanceFraction, feet: targets, bodyControls,
    rootOffsetM: [pelvisX * scale, pelvisY * scale, 0] as [number, number, number], adjustments,
    solver: DIRECTOR_GAIT_DEFINITION.solver }
}
