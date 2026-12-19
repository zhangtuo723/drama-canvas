import { Bone, Box3, Euler, Matrix4, Mesh, Quaternion, SkinnedMesh, Vector3, type Object3D } from 'three'
import { describeDirectorActor, type DirectorActorRigDescription, type DirectorRigVector } from './actor-rig'

export type DirectorActorRestPose = Map<string, {
  object: Bone
  position: Vector3
  quaternion: Quaternion
  scale: Vector3
}>

export function captureDirectorActorRestPose(scene: Object3D): DirectorActorRestPose {
  const rest: DirectorActorRestPose = new Map()
  scene.traverse((object) => {
    if (!(object instanceof Bone)) return
    rest.set(object.name, { object, position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone() })
  })
  return rest
}

/** Apply the exact same rest-relative rotations and local scales exposed by the API. */
export function applyDirectorActorRig(scene: Object3D, rest: DirectorActorRestPose, description: DirectorActorRigDescription): void {
  for (const { object, position, quaternion, scale } of rest.values()) {
    object.position.copy(position)
    object.quaternion.copy(quaternion)
    object.scale.copy(scale)
  }
  const rotation = new Quaternion()
  const euler = new Euler()
  for (const adjustment of description.boneAdjustments) {
    const bone = rest.get(adjustment.bone)
    if (!bone) continue
    bone.object.quaternion.multiply(adjustment.quaternion
      ? rotation.fromArray(adjustment.quaternion)
      : rotation.setFromEuler(euler.set(...adjustment.rotation, 'XYZ')))
    bone.object.scale.multiply(new Vector3(...adjustment.scale))
  }
  scene.parent?.updateWorldMatrix(true, false)
  // SkinnedMesh overrides updateMatrixWorld (not updateWorldMatrix) to refresh
  // bindMatrixInverse in attached mode. This matters under actor scale/rotation.
  scene.updateMatrixWorld(true)
  scene.traverse((object) => { if (object instanceof SkinnedMesh) object.skeleton.update() })
}

/** Posed vertex bounds in model-local coordinates, independent of actor parents.
 * Box3.setFromObject's world-space result would ground a rotated/scaled actor
 * against the wrong plane. Skin vertices are sampled only when a pose changes.
 */
export function directorActorLocalBounds(scene: Object3D): Box3 {
  scene.parent?.updateWorldMatrix(true, false)
  scene.updateMatrixWorld(true)
  scene.traverse((object) => { if (object instanceof SkinnedMesh) object.skeleton.update() })
  const bounds = new Box3()
  const inverseRoot = new Matrix4().copy(scene.matrixWorld).invert()
  const meshToRoot = new Matrix4()
  const vertex = new Vector3()
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return
    const positions = object.geometry.getAttribute('position')
    if (!positions) return
    meshToRoot.multiplyMatrices(inverseRoot, object.matrixWorld)
    for (let index = 0; index < positions.count; index += 1) {
      object.getVertexPosition(index, vertex)
      bounds.expandByPoint(vertex.applyMatrix4(meshToRoot))
    }
  })
  return bounds
}

const standingHeights = new Map<string, number>()
const groundOffsets = new Map<string, number>()

/** Cache geometry-dependent body/pose placement. The caller applies the requested
 * descriptor once after setting this placement; cache misses temporarily sample
 * neutral poses here. Locomotion adds its authored pelvis offset in physical
 * meters, independent of actor/path X/Z and playback sampling history.
 */
export function resolveDirectorActorPlacement(scene: Object3D, rest: DirectorActorRestPose, description: DirectorActorRigDescription): { scale: number; position: DirectorRigVector } {
  const bodyKey = `${description.rigVersion}:${description.bodyType}`
  let standingHeight = standingHeights.get(bodyKey)
  if (standingHeight === undefined) {
    applyDirectorActorRig(scene, rest, describeDirectorActor({ bodyType: description.bodyType, poseId: 'stand' }))
    standingHeight = directorActorLocalBounds(scene).getSize(new Vector3()).y
    standingHeight = Number.isFinite(standingHeight) && standingHeight > 0.001 ? standingHeight : 1.75
    standingHeights.set(bodyKey, standingHeight)
  }
  const offsetFor = (poseId: DirectorActorRigDescription['poseId']) => {
    const poseKey = `${bodyKey}:${poseId}`
    let offset = groundOffsets.get(poseKey)
    if (offset === undefined) {
      applyDirectorActorRig(scene, rest, describeDirectorActor({ bodyType: description.bodyType, poseId }))
      const minY = directorActorLocalBounds(scene).min.y
      offset = Number.isFinite(minY) ? -minY : 0
      groundOffsets.set(poseKey, offset)
    }
    return offset
  }
  const baseOffset = offsetFor(description.grounding.referencePoseId)
  const weight = description.grounding.locomotionStandWeight
  const groundOffset = description.locomotion || description.motionWeight ? baseOffset * (1 - weight) + offsetFor('stand') * weight : baseOffset
  const scale = description.heightM / standingHeight
  return { scale, position: [description.root.motionOffsetM[0] / scale,
    groundOffset + description.root.motionOffsetM[1] / scale, description.root.motionOffsetM[2] / scale] }
}
