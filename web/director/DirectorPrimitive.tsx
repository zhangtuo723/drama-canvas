import React, { useCallback, useMemo } from 'react'
import * as THREE from 'three'
import type { DirectorElement } from './lib/director.types'
import { getDirectorFixtureParts, type DirectorPrimitivePart } from './lib/director-primitive-parts'
import { getDirectorPrimitiveGeometry, type DirectorPrimitiveMeshGeometry } from './lib/director-primitive-geometry'

function BufferGeometry({ descriptor }: { descriptor: Extract<DirectorPrimitiveMeshGeometry, { type: 'buffer' }> }) {
  const initialize = useCallback((geometry: THREE.BufferGeometry) => {
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(descriptor.positions, 3))
    geometry.setIndex(descriptor.indices)
    geometry.computeVertexNormals()
  }, [descriptor])
  // Each mesh owns its geometry, so R3F disposal cannot invalidate another ramp.
  return <bufferGeometry onUpdate={initialize} />
}

function PrimitiveGeometry({ descriptor }: { descriptor: DirectorPrimitiveMeshGeometry }) {
  if (descriptor.type === 'box') return <boxGeometry args={descriptor.args} />
  if (descriptor.type === 'sphere') return <sphereGeometry args={descriptor.args} />
  if (descriptor.type === 'cylinder') return <cylinderGeometry args={descriptor.args} />
  if (descriptor.type === 'cone') return <coneGeometry args={descriptor.args} />
  if (descriptor.type === 'capsule') return <capsuleGeometry args={descriptor.args} />
  return <BufferGeometry descriptor={descriptor} />
}

function Fixture({ element, parts }: { element: DirectorElement; parts: readonly DirectorPrimitivePart[] }) {
  const colors = useMemo(() => ({
    body: new THREE.Color(element.color),
    trim: new THREE.Color(element.color).multiplyScalar(0.78),
    cushion: new THREE.Color(element.color).lerp(new THREE.Color('#ffffff'), 0.14),
    accent: new THREE.Color(element.color).multiplyScalar(0.38),
  }), [element.color])
  return (
    <group>
      {parts.map((part) => (
        <mesh key={part.id} name={part.id} castShadow receiveShadow position={part.position}>
          <boxGeometry args={part.size} />
          <meshStandardMaterial color={colors[part.tone ?? 'body']} roughness={0.8} />
        </mesh>
      ))}
    </group>
  )
}

/** Geometry is local to the single transform/selection root owned by Element. */
export function DirectorPrimitive({ element }: { element: DirectorElement }) {
  const parts = getDirectorFixtureParts(element.kind)
  if (parts) return <Fixture element={element} parts={parts} />
  const definition = getDirectorPrimitiveGeometry(element.kind)
  if (!definition) return null
  return (
    <group>
      {definition.parts.map((part) => (
        <mesh key={part.id} castShadow receiveShadow position={part.position}>
          <PrimitiveGeometry descriptor={part.geometry} />
          <meshStandardMaterial color={element.color} roughness={part.roughness} />
        </mesh>
      ))}
    </group>
  )
}
