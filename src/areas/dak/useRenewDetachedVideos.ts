import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type { RefObject } from 'react'
import type { Object3D, VideoTexture } from 'three'
import { findVideoTextures } from './videoTextures'

// VideoPlayer 0.66.1 は動画を取り外すと AudioContext を閉じるが、drei は同じ URL に同じ要素を返す。
// 別の動画の後に元の URL を入れると映像も音も止まるため、取り外されたテクスチャに新しい要素を付け直す。
// @xrift/world-components を 0.76.0 以上に上げたら、この回避策は不要。
function renew(texture: VideoTexture): void {
  const oldVideo = texture.image
  if (!(oldVideo instanceof HTMLVideoElement)) return

  const video = document.createElement('video')
  // VideoPlayer が長さを受け取るのは取り付け時か loadedmetadata のときだけなので、再生前にメタデータを読んでおく。
  video.preload = 'metadata'
  video.crossOrigin = oldVideo.crossOrigin
  video.loop = oldVideo.loop
  video.playsInline = oldVideo.playsInline
  // 元の要素は隠れている間に useMuteHiddenVideos が消音していることがある。
  video.muted = false
  video.src = oldVideo.src
  texture.image = video

  // three の VideoTexture は作成時の要素にだけフレーム更新を登録する。
  if ('requestVideoFrameCallback' in video) {
    const update = () => {
      texture.needsUpdate = true
      video.requestVideoFrameCallback(update)
    }
    video.requestVideoFrameCallback(update)
  }

  oldVideo.removeAttribute('src')
  oldVideo.load()
}

export function useRenewDetachedVideos(target: RefObject<Object3D | null>): void {
  const previous = useRef(new Set<VideoTexture>())

  useFrame(() => {
    const player = target.current
    if (!player) return

    const current = new Set(findVideoTextures(player, false))
    for (const texture of previous.current) {
      if (!current.has(texture)) renew(texture)
    }
    previous.current = current
  })
}
