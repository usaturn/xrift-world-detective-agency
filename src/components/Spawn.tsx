import { SpawnPoint } from '@xrift/world-components'
import { SOURCE_SPAWN } from '../constants'
import { toThreePosition, toThreeQuaternion, yawDegrees } from '../lib/coords'

/**
 * スポーン地点。移植元の値（src/constants.ts）を変換して置く。
 * 移植元の半径（0.8 m）は、XRift の SpawnPoint に当たる指定が無いので使わない。
 */
export function Spawn() {
  const [x, y, z] = toThreePosition(SOURCE_SPAWN.position)
  return <SpawnPoint position={[x, y, z]} yaw={yawDegrees(toThreeQuaternion(SOURCE_SPAWN.rotation))} />
}
