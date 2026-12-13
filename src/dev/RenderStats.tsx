import { useFrame, useThree } from '@react-three/fiber'
import { useUsers } from '@xrift/world-components'
import { useLayoutEffect, useRef } from 'react'
import { Texture, Vector3, type Material, type Object3D, type Scene } from 'three'
import { toThreePosition, type Vec3 } from '../lib/coords'

const DEV_ONLY_MARKER = 'xrift-port-dev-only'

type Position = { three: Vec3; source: Vec3 }
type Stats = {
  triangles: number
  calls: number
  geometries: number
  textures: number
  textureBytes: number
  camera: Position
  player: Position | null
  frame: number
}

declare global {
  interface Window {
    __xriftPortStats?: Stats
    // undefined: 要求なし、null: 次のフレームを待機中、文字列: 取得した PNG。
    __xriftPortCaptureFrame?: string | null
  }
}

function position({ x, y, z }: { x: number; y: number; z: number }): Position {
  const three: Vec3 = [x, y, z]
  // Z を反転するので、移植元へ戻す変換も同じ。
  return { three, source: toThreePosition(three) }
}

function pixels(image: unknown): number {
  if (Array.isArray(image)) return image.reduce<number>((sum, face) => sum + pixels(face), 0)
  if (!image || typeof image !== 'object') return 0
  const { width, height, depth, videoWidth, videoHeight } = image as {
    width?: number; height?: number; depth?: number; videoWidth?: number; videoHeight?: number
  }
  return (videoWidth ?? width ?? 0) * (videoHeight ?? height ?? 0) * (depth ?? 1)
}

function estimateTextureBytes(scene: Scene): number {
  const textures = new Set<Texture>()
  const materials = new Set<Material>()
  const add = (value: unknown): void => {
    if (value instanceof Texture) textures.add(value)
    else if (Array.isArray(value)) value.forEach(add)
  }
  add(scene.background)
  add(scene.environment)
  scene.traverse((object: Object3D & { material?: Material | Material[] }) => {
    if (object.material) {
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        materials.add(material)
      }
    }
  })
  for (const material of materials) {
    Object.values(material).forEach(add)
    // 鏡など、テクスチャを material のプロパティではなく uniform で渡すものも数える。
    if ('uniforms' in material) {
      for (const { value } of Object.values(material.uniforms as Record<string, { value: unknown }>)) add(value)
    }
  }
  let bytes = 0
  for (const texture of textures) {
    const base = pixels(texture.image) || pixels(texture.mipmaps?.[0])
    bytes += base * 4 * (texture.generateMipmaps || (texture.mipmaps?.length ?? 0) > 1 ? 4 / 3 : 1)
  }
  return Math.round(bytes)
}

export default function RenderStats() {
  const { gl: renderer, scene } = useThree()
  const { getLocalMovement } = useUsers()
  const frame = useRef(0)
  const cameraPosition = useRef(new Vector3())
  useLayoutEffect(() => {
    const { info } = renderer
    const autoReset = info.autoReset
    info.autoReset = false
    renderer.domElement.dataset.renderStats = DEV_ONLY_MARKER
    const previous = scene.onAfterRender
    const capture: Scene['onAfterRender'] = (...args) => {
      previous.apply(scene, args)
      // 鏡の描画ではなく、画面への描画が終わったタスク内で、消去前のバッファを読む。
      if (window.__xriftPortCaptureFrame === null && renderer.getRenderTarget() === null) {
        window.__xriftPortCaptureFrame = renderer.domElement.toDataURL('image/png')
      }
    }
    scene.onAfterRender = capture
    return () => {
      if (scene.onAfterRender === capture) scene.onAfterRender = previous
      info.autoReset = autoReset
      delete renderer.domElement.dataset.renderStats
      delete window.__xriftPortStats
      delete window.__xriftPortCaptureFrame
    }
  }, [renderer, scene])

  useFrame(({ scene, camera, gl }) => {
    const { triangles, calls } = gl.info.render
    const { geometries, textures } = gl.info.memory
    // 自動描画の前に直前のフレームを読み、鏡の描画も含めて次のフレームを積み直す。
    gl.info.reset()
    const player = getLocalMovement()?.position
    window.__xriftPortStats = {
      triangles, calls, geometries, textures,
      textureBytes: estimateTextureBytes(scene),
      camera: position(camera.getWorldPosition(cameraPosition.current)),
      player: player ? position(player) : null,
      frame: ++frame.current,
    }
  }, 0)
  return null
}
