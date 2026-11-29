/** Shared scene lighting for the editor and server render-resource manifest. */
export const DIRECTOR_STAGE_LIGHTS = {
  ambient: { color: '#ffffff', intensity: 1.25 },
  directional: {
    color: '#ffffff', intensity: 2.1, position: [6, 10, 8] as [number, number, number],
    shadow: { mapSize: [2048, 2048] as [number, number], normalBias: .015, bias: -.00002 },
  },
  hemisphere: { sky: '#9eb8ff', ground: '#33291f', intensity: .8 },
}
