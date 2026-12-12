import { useFrame } from '@react-three/fiber'
import { useRapier } from '@react-three/rapier'
import { useRef } from 'react'
import type { LineSegments } from 'three'
import { BufferAttribute } from 'three'

// 開発時だけのコードの目印。ビルドの後、dist/ にこの文字列が無いことを検索で確かめる（docs/porting.md）
const DEV_ONLY_MARKER = 'xrift-port-dev-only'

/**
 * 当たり判定の表示（URL の ?colliders=1）。Rapier が実際に持っている collider の形と姿勢を線で描く。
 * 当たり判定は mesh の内側や表面にあることが多いので、深度の判定を切って最後に描く
 * （壁の向こうの当たり判定の線も透けて見える）。
 */
export default function ColliderOverlay() {
  const { world } = useRapier()
  const ref = useRef<LineSegments>(null)
  useFrame(() => {
    const lines = ref.current
    if (lines === null) return
    const buffers = world.debugRender()
    lines.geometry.setAttribute('position', new BufferAttribute(buffers.vertices, 3))
    lines.geometry.setAttribute('color', new BufferAttribute(buffers.colors, 4))
  })
  return (
    <lineSegments ref={ref} name={DEV_ONLY_MARKER} frustumCulled={false} renderOrder={999}>
      <bufferGeometry />
      <lineBasicMaterial vertexColors depthTest={false} depthWrite={false} toneMapped={false} />
    </lineSegments>
  )
}
