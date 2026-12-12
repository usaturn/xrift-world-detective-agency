import { useFrame } from '@react-three/fiber'
import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Material, Mesh, Object3D, VideoTexture } from 'three'

type VideoMaterial = Material & {
  map?: unknown
  uniforms?: Record<string, { value: unknown }>
}

function isVideoTexture(value: unknown): value is VideoTexture {
  return typeof value === 'object' && value !== null &&
    'isVideoTexture' in value && value.isVideoTexture === true
}

function findInMaterial(material: VideoMaterial): VideoTexture | null {
  if (!material.visible) return null
  if (isVideoTexture(material.map)) return material.map
  if (material.uniforms) {
    for (const { value } of Object.values(material.uniforms)) {
      if (isVideoTexture(value)) return value
    }
  }
  return null
}

function findVisibleVideoTexture(target: Object3D): VideoTexture | null {
  let texture: VideoTexture | null = null
  // URL の切り替え中、Suspense が非表示にした旧映像は判定に使わない。
  target.traverseVisible((object) => {
    const mesh = object as Mesh
    if (texture || !mesh.isMesh) return
    if (Array.isArray(mesh.material)) {
      for (const material of mesh.material) {
        texture = findInMaterial(material)
        if (texture) return
      }
    } else {
      texture = findInMaterial(mesh.material)
    }
  })
  return texture
}

export function useVideoReady(target: RefObject<Object3D | null>): boolean {
  const readyTexture = useRef<VideoTexture | null>(null)
  const [ready, setReady] = useState(false)

  useFrame(() => {
    const previous = readyTexture.current
    const texture = target.current ? findVisibleVideoTexture(target.current) : null
    const video = texture?.image
    // 一度映像を出したテクスチャは、シークなどでデータ待ちになっても待ち受けに戻さない。
    readyTexture.current = video && !video.error &&
      (texture === previous || video.readyState >= video.HAVE_CURRENT_DATA) ? texture : null

    const nextReady = readyTexture.current !== null
    if (nextReady !== (previous !== null)) setReady(nextReady)
  })

  return ready
}
