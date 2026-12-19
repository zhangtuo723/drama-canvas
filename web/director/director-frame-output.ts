import { Color, DoubleSide, Mesh, MeshBasicMaterial, ShaderMaterial, type Material, PerspectiveCamera, Vector2, Vector4, type Camera, type Scene, type WebGLRenderer } from 'three'
import { directorCropRect } from './lib/director-model'
import type { DirectorAspectRatio } from './lib/director.types'

export function directorFrameSize(width: number, height: number, aspect: DirectorAspectRatio, format: 'png' | 'webm') {
  if (width <= 0 || height <= 0) throw new Error('导演台视口尚未就绪')
  const crop = directorCropRect(width, height, aspect)
  if (aspect === '9:16') {
    // Multiples of 18 × 32 keep both encoder dimensions even at exactly 9:16.
    const units = Math.max(40, Math.min(60, Math.ceil(crop.height / 32)))
    // In a viewport narrower than the frame the preview crops vertically.
    // Keep that crop fixed even if the window changes size during encoding.
    return { width: 18 * units, height: 32 * units, crop, portraitZoom: Math.max(1, (9 / 16) * height / width) }
  }
  const scale = Math.min(1, 1920 / Math.max(crop.width, crop.height))
  const pixels = (size: number) => format === 'webm'
    ? Math.max(2, Math.floor(size * scale / 2) * 2)
    : Math.max(1, Math.round(size * scale))
  return { width: pixels(crop.width), height: pixels(crop.height), crop, portraitZoom: null }
}

export type DirectorPass = 'scene' | 'mask' | 'depth'

export function createDirectorFrameOutput(source: HTMLCanvasElement, aspect: DirectorAspectRatio, format: 'png' | 'webm', pass: DirectorPass = 'scene') {
  const size = directorFrameSize(source.width, source.height, aspect, format)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法创建导演台导出画布')
  return { ...size, context, pass }
}

export type DirectorFrameOutput = ReturnType<typeof createDirectorFrameOutput>

export function renderDirectorFrame(gl: WebGLRenderer, scene: Scene, camera: Camera, output: DirectorFrameOutput) {
  if (!output.pass || output.pass === 'scene') return drawFrame(gl, scene, camera, output)
  const background = scene.background
  const originals = new Map<Mesh, Material | Material[]>()
  try {
    scene.background = new Color(0)
    scene.traverseVisible(object => {
      if (!(object instanceof Mesh)) return
      originals.set(object, object.material)
      object.material = output.pass === 'depth' ? depth : object.userData.directorActor ? white : black
    })
    return drawFrame(gl, scene, camera, output)
  } finally {
    scene.background = background
    originals.forEach((material, mesh) => { mesh.material = material })
  }
}

const white = new MeshBasicMaterial({ color: 0xffffff, toneMapped: false, side: DoubleSide })
const black = new MeshBasicMaterial({ color: 0, toneMapped: false, side: DoubleSide })
// A fixed 30-metre view-space range avoids brightness pumping between frames.
// Write grayscale directly so the stored values are linear in distance.
const depth = new ShaderMaterial({
  side: DoubleSide,
  vertexShader: `
    #include <common>
    #include <skinning_pars_vertex>
    void main() {
      #include <skinbase_vertex>
      #include <begin_vertex>
      #include <skinning_vertex>
      #include <project_vertex>
    }`,
  fragmentShader: `
    void main() {
      float value = clamp(1.0 - 1.0 / (gl_FragCoord.w * 30.0), 0.0, 1.0);
      gl_FragColor = vec4(vec3(value), 1.0);
    }`,
})

function drawFrame(gl: WebGLRenderer, scene: Scene, camera: Camera, output: DirectorFrameOutput) {
  const { width, height, portraitZoom, crop, context } = output
  scene.updateMatrixWorld(true)
  if (portraitZoom === null) {
    gl.render(scene, camera)
    context.drawImage(gl.domElement, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height)
    return context.canvas
  }
  if (!(camera instanceof PerspectiveCamera)) throw new Error('竖屏导出需要透视机位')
  const portrait = camera.clone(false)
  portrait.aspect = width / height
  portrait.zoom *= portraitZoom
  portrait.updateProjectionMatrix()
  const resize = gl.domElement.width !== width || gl.domElement.height !== height
  const size = gl.getSize(new Vector2())
  const dpr = gl.getPixelRatio()
  const viewport = gl.getViewport(new Vector4())
  // Render directly at the output resolution. Keep CSS untouched and restore
  // the editor synchronously before yielding to the browser or video encoder.
  try {
    if (resize) gl.setDrawingBufferSize(width, height, 1)
    gl.render(scene, portrait)
    context.drawImage(gl.domElement, 0, 0)
  } finally {
    if (resize) {
      gl.setDrawingBufferSize(size.x, size.y, dpr)
      gl.setViewport(viewport)
      gl.render(scene, camera)
    }
  }
  return context.canvas
}
