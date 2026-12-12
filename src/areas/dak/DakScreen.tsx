import { TextInputProvider, VideoPlayer } from '@xrift/world-components'
import { useRef } from 'react'
import type { Group } from 'three'
import { toThreeDirection, toThreePosition } from '../../lib/coords'
import { Standby } from './Standby'
import { useMuteHiddenVideos } from './useMuteHiddenVideos'
import { useRenewDetachedVideos } from './useRenewDetachedVideos'
import { useUrlInputDuration } from './useUrlInputDuration'
import { useVideoReady } from './useVideoReady'

// content/shell/bundles/dak-frame-v1/fragment.json が参照する DakScreen のメッシュは、
// 幅 12 m（z = 0.7〜12.7）、法線 +X。板の中心は (0.25, 3.975, 6.7)（y = 0.6〜7.35）。
// 板の中心から +X 方向へ 5 mm 手前に置く。x = 0.255 は flux/DakPlayer.pg の PdfPosition と同じ。
const position = toThreePosition([0.255, 3.975, 6.7])
const normal = toThreeDirection([1, 0, 0])
const yaw = Math.atan2(normal[0], normal[2])

export function DakScreen() {
  const player = useRef<Group>(null)
  const ready = useVideoReady(player)
  useMuteHiddenVideos(player)
  useRenewDetachedVideos(player)
  const textInput = useUrlInputDuration(player)

  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <group ref={player}>
        <TextInputProvider value={textInput}>
          <VideoPlayer id="dak-screen" width={12} position={[0, 0, 0]} rotation={[0, 0, 0]} volume={0.5} />
        </TextInputProvider>
      </group>
      {!ready && (
        <group name="dak-standby" position={[0, 0, 0.005]}>
          <Standby />
        </group>
      )}
    </group>
  )
}
