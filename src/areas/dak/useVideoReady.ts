import { useFrame } from '@react-three/fiber'
import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Object3D, VideoTexture } from 'three'
import { findVideoTextures } from './videoTextures'

export function useVideoReady(target: RefObject<Object3D | null>): boolean {
  const readyTexture = useRef<VideoTexture | null>(null)
  const [ready, setReady] = useState(false)

  useFrame(() => {
    const previous = readyTexture.current
    const texture = target.current ? findVideoTextures(target.current, true)[0] ?? null : null
    const video = texture?.image
    // 一度映像を出したテクスチャは、再生中にシークなどでデータ待ちになっても待ち受けに戻さない。
    // 一時停止・停止中は待ち受けを出す。
    readyTexture.current = video && !video.paused && !video.error &&
      (texture === previous || video.readyState >= video.HAVE_CURRENT_DATA) ? texture : null

    const nextReady = readyTexture.current !== null
    if (nextReady !== (previous !== null)) setReady(nextReady)
  })

  return ready
}
