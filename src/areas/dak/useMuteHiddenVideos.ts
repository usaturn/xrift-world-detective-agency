import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type { RefObject } from 'react'
import type { Object3D } from 'three'
import { findVideoTextures } from './videoTextures'

// VideoPlayer 0.66.1 の Suspense は旧動画を取り外さずに隠す。
// 動画を止めると操作 UI の状態と食い違うため、隠れている間だけ音を消す。
export function useMuteHiddenVideos(target: RefObject<Object3D | null>): void {
  const previousMute = useRef(new WeakMap<HTMLVideoElement, boolean>())

  useFrame(() => {
    const player = target.current
    if (!player) return

    const visibleVideos = new Set(findVideoTextures(player, true).map((texture) => texture.image))
    const muted = previousMute.current
    for (const texture of findVideoTextures(player, false)) {
      const video = texture.image
      if (!(video instanceof HTMLVideoElement)) continue
      if (visibleVideos.has(video)) {
        const previous = muted.get(video)
        if (previous !== undefined) {
          video.muted = previous
          muted.delete(video)
        }
      } else {
        if (!muted.has(video)) muted.set(video, video.muted)
        if (!video.muted) video.muted = true
      }
    }
  })
}
