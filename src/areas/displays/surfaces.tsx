import { FrontSide, type Texture } from 'three'
import { toThreePosition } from '../../lib/coords'
import type { SourceQuat } from './frames'
import { createPartitionSurface } from './partitionSurface'
import partitionDisplayData from './surfaces/partition-display.json'

const { geometries, placement, relative } = createPartitionSurface(partitionDisplayData)

interface SurfaceProps {
  texture: Texture
  tint: SourceQuat
}

function ImageMaterial({ texture, tint: [r, g, b, alpha] }: SurfaceProps) {
  return (
    <meshBasicMaterial
      map={texture}
      color={[r, g, b]}
      opacity={alpha}
      transparent
      // 移植元の UnlitMaterial（BlendMode Alpha）と同じく、透明な部分越しに奥の表示面が見えるよう深度を書かない。
      depthWrite={false}
      side={FrontSide}
      toneMapped={false}
    />
  )
}

export function PartitionSurface({ texture, tint }: SurfaceProps) {
  return (
    <group position={placement.position} quaternion={placement.rotation} scale={placement.scale}>
      <group position={relative.position} quaternion={relative.rotation} scale={relative.scale}>
        {/* three.js は透明な mesh を境界球の中心で並べるので、表示面ごとに mesh を分ける。 */}
        {geometries.map((geometry, index) => (
          <mesh key={index} geometry={geometry}>
            <ImageMaterial texture={texture} tint={tint} />
          </mesh>
        ))}
      </group>
    </group>
  )
}

export function ArSurface({ texture, overlay, tint }: SurfaceProps & { overlay: Texture }) {
  return (
    <>
      <mesh>
        <planeGeometry args={[0.6, 0.34]} />
        <ImageMaterial texture={texture} tint={tint} />
      </mesh>
      <mesh position={toThreePosition([0, 0, -0.002])}>
        <planeGeometry args={[0.64, 0.38]} />
        <meshBasicMaterial
          map={overlay}
          color="white"
          opacity={1}
          transparent
          depthWrite={false}
          side={FrontSide}
          toneMapped={false}
        />
      </mesh>
    </>
  )
}
