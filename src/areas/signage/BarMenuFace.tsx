import { useTexture } from '@react-three/drei'
import { useXRift } from '@xrift/world-components'
import { Suspense } from 'react'
import { Color, FrontSide, Quaternion, SRGBColorSpace, Vector3 } from 'three'
import { assetUrl } from '../../lib/assets'
import { toThreePosition, toThreeQuaternion } from '../../lib/coords'

// 移植元の content/bar-menu.json にある枠の親 Slot と印刷面の値。
const SOURCE_POSITION = [24.98, 2.66, 4.15] as const
const SOURCE_ROTATION = [0, 0.70710678, 0, 0.70710678] as const
const SOURCE_FACE_OFFSET = [0, 0, -0.115] as const
const SOURCE_FACE_SIZE = [3.52, 1.50] as const
const SOURCE_FACE_TINT = [0.92, 0.92, 0.92] as const

const rotation = new Quaternion(...toThreeQuaternion(SOURCE_ROTATION))
const position = new Vector3(...toThreePosition(SOURCE_POSITION)).add(
  new Vector3(...toThreePosition(SOURCE_FACE_OFFSET)).applyQuaternion(rotation),
)
const tint = new Color().setRGB(...SOURCE_FACE_TINT, SRGBColorSpace)

function PrintedMenu() {
  const { baseUrl } = useXRift()
  const map = useTexture(assetUrl(baseUrl, 'signage', 'bar-menu.jpg'))

  return (
    <mesh position={position} quaternion={rotation}>
      {/* three.js の表（+Z）は、移植元の印刷面の表（−Z）に当たる。 */}
      <planeGeometry args={[...SOURCE_FACE_SIZE]} />
      <meshBasicMaterial map={map} map-colorSpace={SRGBColorSpace} color={tint} side={FrontSide} />
    </mesh>
  )
}

export function BarMenuFace() {
  return (
    <Suspense fallback={null}>
      <PrintedMenu />
    </Suspense>
  )
}
