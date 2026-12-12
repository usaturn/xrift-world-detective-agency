import { VideoPlayer } from '@xrift/world-components'
import { useRef } from 'react'
import type { Group } from 'three'
import { toThreeDirection, toThreePosition } from '../../lib/coords'
import { Standby } from './Standby'
import { useVideoReady } from './useVideoReady'

// content/shell/bundles/dak-frame-v1/fragment.json の DakScreen は幅 12 m、法線 +X。
// 板の中心 x = 0.25 より 5 mm 手前の x = 0.255 は flux/DakPlayer.pg の PdfPosition と同じ。
const position = toThreePosition([0.255, 3.975, 6.7])
const normal = toThreeDirection([1, 0, 0])
const yaw = Math.atan2(normal[0], normal[2])

export function DakScreen() {
  const player = useRef<Group>(null)
  const ready = useVideoReady(player)

  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <group ref={player}>
        <VideoPlayer id="dak-screen" width={12} position={[0, 0, 0]} rotation={[0, 0, 0]} volume={0.5} />
      </group>
      {!ready && (
        <group position={[0, 0, 0.005]}>
          <Standby />
        </group>
      )}
    </group>
  )
}
