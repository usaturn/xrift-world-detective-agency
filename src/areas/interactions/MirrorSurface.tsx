import { Mirror } from '@xrift/world-components'
import { toThreePosition, toThreeQuaternion } from '../../lib/coords'

// 移植元の mirror の Slot と、そこから見た鏡面の位置。
const position = toThreePosition([2.6, 0, 0.5])
const rotation = toThreeQuaternion([0, 1, 0, 0])
const surfaceCenter = toThreePosition([-0.01, 1.10, 0.001])
const surfaceTilt = -Math.atan(0.0913)

export function MirrorSurface() {
  return (
    <group position={position} quaternion={rotation}>
      <Mirror position={[...surfaceCenter]} rotation={[surfaceTilt, 0, 0]} size={[0.42, 0.94]} />
    </group>
  )
}
