import type { DirectorElementKind } from './director.types'
import type { DirectorFixtureKind } from './director-primitive-parts'

export type DirectorGeometryPrimitiveKind = Exclude<DirectorElementKind, 'actor' | 'crowd' | DirectorFixtureKind>

/** JSON descriptions of the exact Three.js constructors used by the editor. */
export type DirectorPrimitiveMeshGeometry =
  | { type: 'box'; args: [number, number, number] }
  | { type: 'sphere'; args: [number, number, number] }
  | { type: 'cylinder'; args: [number, number, number, number] }
  | { type: 'cone'; args: [number, number, number] }
  | { type: 'capsule'; args: [number, number, number, number] }
  | { type: 'buffer'; positions: number[]; indices: number[] }

export interface DirectorPrimitiveGeometryPart {
  id: string
  position: [number, number, number]
  geometry: DirectorPrimitiveMeshGeometry
  roughness: number
}

export interface DirectorPrimitiveGeometryDefinition {
  parts: readonly DirectorPrimitiveGeometryPart[]
}

/** Local, bottom-anchored geometry; the element transform supplies world dimensions. */
export const DIRECTOR_PRIMITIVE_GEOMETRY: Record<DirectorGeometryPrimitiveKind, DirectorPrimitiveGeometryDefinition> = {
  box: { parts: [{ id: 'body', position: [0, 0.5, 0], geometry: { type: 'box', args: [1, 1, 1] }, roughness: 0.75 }] },
  wall: { parts: [{ id: 'body', position: [0, 0.5, 0], geometry: { type: 'box', args: [1, 1, 1] }, roughness: 0.75 }] },
  floor: { parts: [{ id: 'body', position: [0, 0.5, 0], geometry: { type: 'box', args: [1, 1, 1] }, roughness: 0.75 }] },
  platform: { parts: [{ id: 'body', position: [0, 0.5, 0], geometry: { type: 'box', args: [1, 1, 1] }, roughness: 0.75 }] },
  sphere: { parts: [{ id: 'body', position: [0, 0.5, 0], geometry: { type: 'sphere', args: [0.5, 24, 16] }, roughness: 0.75 }] },
  cylinder: { parts: [{ id: 'body', position: [0, 0.5, 0], geometry: { type: 'cylinder', args: [0.5, 0.5, 1, 24] }, roughness: 0.75 }] },
  cone: { parts: [{ id: 'body', position: [0, 0.5, 0], geometry: { type: 'cone', args: [0.5, 1, 24] }, roughness: 0.75 }] },
  // Preserve the legacy capsule's half-width/depth instead of normalizing it.
  capsule: { parts: [{ id: 'body', position: [0, 0.5, 0], geometry: { type: 'capsule', args: [0.25, 0.5, 8, 16] }, roughness: 0.75 }] },
  ramp: {
    parts: [{
      id: 'body',
      position: [0, 0, 0],
      geometry: {
        type: 'buffer',
        positions: [
          -0.5, 0, -0.5,
          0.5, 0, -0.5,
          -0.5, 0, 0.5,
          0.5, 0, 0.5,
          -0.5, 1, 0.5,
          0.5, 1, 0.5,
        ],
        indices: [
          0, 2, 3, 0, 3, 1,
          0, 1, 5, 0, 5, 4,
          2, 4, 5, 2, 5, 3,
          0, 4, 2,
          1, 3, 5,
        ],
      },
      roughness: 0.78,
    }],
  },
  stairs: {
    parts: Array.from({ length: 6 }, (_, index) => {
      const depth = 1 / 6
      const height = (index + 1) / 6
      return {
        id: `step-${index + 1}`,
        position: [0, height / 2, -0.5 + depth * (index + 0.5)],
        geometry: { type: 'box', args: [1, height, depth] },
        roughness: 0.82,
      }
    }),
  },
}

export function getDirectorPrimitiveGeometry(kind: string): DirectorPrimitiveGeometryDefinition | undefined {
  return Object.prototype.hasOwnProperty.call(DIRECTOR_PRIMITIVE_GEOMETRY, kind)
    ? DIRECTOR_PRIMITIVE_GEOMETRY[kind as DirectorGeometryPrimitiveKind]
    : undefined
}
