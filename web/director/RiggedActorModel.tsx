// Retargeting adapted from aigc_line. Source-code MIT notice:
// docs/third-party/aigc-line-LICENSE.txt. See the GLB's separate asset notice.
import { useLoader } from '@react-three/fiber'
import React, { useEffect, useLayoutEffect, useMemo } from 'react'
import { Vector3, Color, Group, Mesh, MeshStandardMaterial, SkinnedMesh, type Material, type Skeleton } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'
import { DIRECTOR_ACTOR_ASSET_URL, blendDirectorRig, describeDirectorActor, type DirectorActorRigDescription, type DirectorActorRigOptions } from './lib/actor-rig'
import { applyDirectorActorRig, directorActorLocalBounds, captureDirectorActorRestPose, resolveDirectorActorPlacement } from './lib/actor-rig-runtime'

/** Each actor gets its own bones/materials; geometry/textures remain GLTF cached. */
export function RiggedActorModel({ color, bodyType = 'standard', poseId = 'stand', heightM = 1.72, motionPhase,
  motionSpeedMps, motionStrideM, motionWeight, motionSteps, motion, jump, transition, rows = 1, columns = 1, spacing = 1.25
}: DirectorActorRigOptions & { rows?: number; columns?: number; spacing?: number }) {
  const description = useMemo(() => describeDirectorActor({ color, bodyType, poseId, heightM, motionPhase,
    motionSpeedMps, motionStrideM, motionWeight, motionSteps, motion, jump }),
  [bodyType, color, heightM, motionPhase, poseId, motionSpeedMps, motionStrideM, motionWeight, motionSteps, motion, jump])
  if (rows === 1 && columns === 1) return <ActorInstance description={description} transition={transition} />
  return <group>
    {Array.from({ length: rows * columns }, (_, index) => (
      <group key={index} position={[(index % columns) * spacing, 0, Math.floor(index / columns) * spacing]}>
        <ActorInstance description={description} />
      </group>
    ))}
  </group>
}

function ActorInstance({ description, transition }: { description: DirectorActorRigDescription; transition?: DirectorActorRigOptions['transition'] }) {
  const gltf = useLoader(GLTFLoader, DIRECTOR_ACTOR_ASSET_URL)
  const instance = useMemo(() => {
    const scene = cloneSkeleton(gltf.scene)
    const root = new Group()
    root.add(scene)
    const materials = new Set<Material>()
    const skeletons = new Set<Skeleton>()
    scene.traverse((object) => {
      if (!(object instanceof Mesh)) return
      // Bounds are pose-dependent; disable stale rest-pose frustum culling.
      object.userData.directorActor = true
      object.frustumCulled = false
      object.castShadow = true
      object.receiveShadow = true
      const originals = Array.isArray(object.material) ? object.material : [object.material]
      const copies = originals.map((material) => { const copy = material.clone(); materials.add(copy); return copy })
      object.material = Array.isArray(object.material) ? copies : copies[0]
      if (object instanceof SkinnedMesh) skeletons.add(object.skeleton)
    })
    return { root, scene, materials, skeletons, rest: captureDirectorActorRestPose(scene) }
  }, [gltf.scene])
  useLayoutEffect(() => {
    const actorColor = new Color(description.material.color)
    for (const material of instance.materials) {
      if (!(material instanceof MeshStandardMaterial) || material.userData.actorTint === false) continue
      material.color.copy(actorColor)
      material.roughness = description.material.roughness
      material.metalness = description.material.metalness
    }
  }, [description.material.color, description.material.metalness, description.material.roughness, instance])

  useLayoutEffect(() => {
    const placement = resolveDirectorActorPlacement(instance.scene, instance.rest, description)
    instance.root.scale.setScalar(placement.scale)
    instance.scene.position.set(...placement.position)
    if (transition) {
      const target = describeDirectorActor(transition.to)
      const end = resolveDirectorActorPlacement(instance.scene, instance.rest, target)
      instance.scene.position.lerp(new Vector3(...end.position), transition.amount)
      applyDirectorActorRig(instance.scene, instance.rest, blendDirectorRig(description, target, transition.amount))
      // Bent knees change height nonlinearly. Ground the actual blended mesh
      // between static poses, preserving authored flight for moving actors.
      if (!description.motionWeight && !target.motionWeight) {
        instance.scene.position.y = -directorActorLocalBounds(instance.scene).min.y
        instance.scene.updateMatrixWorld(true)
      }
      return
    }
    // Placement changes the parents used by attached-mode skinning; refresh the
    // matrices before the exact-frame capture bridge renders this same commit.
    applyDirectorActorRig(instance.scene, instance.rest, description)
  }, [description, instance, transition])

  useEffect(() => () => {
    // Never dispose cached GLTF geometry or textures shared by other actors.
    instance.materials.forEach((material) => material.dispose())
    instance.skeletons.forEach((skeleton) => skeleton.dispose())
  }, [instance])

  return <primitive object={instance.root} dispose={null} />
}
