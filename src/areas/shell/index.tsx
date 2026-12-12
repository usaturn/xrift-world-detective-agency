// shell 区画（建物）。この区画の子が中身を置き換える。いまは見本の office-v1 と仮の床だけを置く。
import { CuboidCollider, RigidBody } from '@react-three/rapier'
import { toThreePosition } from '../../lib/coords'
import { PlacedModel } from '../../lib/PlacedModel'
import { parsePlacementFile } from '../../lib/placement'
import officeData from './placements/office-v1.json'

const office = parsePlacementFile(officeData)

// 仮の床。移植元（content/shell.json の shell-colliders）の床の箱 2 つを、Resonite の座標のまま書く。
// 事務所の側は office-v1 の床の mesh と重なるので描かず、廊下の側（スポーンの足元）だけ灰色の箱で描く
const SOURCE_FLOORS = [
  { name: 'Col_OfficeFloor', center: [12.5, -0.1, 8.5], size: [25.6, 0.2, 17.0], visible: false },
  { name: 'Col_CorridorFloor', center: [12.5, -0.1, -2.15], size: [25.6, 0.2, 4.3], visible: true },
] as const

const FLOORS = SOURCE_FLOORS.map((floor) => {
  const [x, y, z] = toThreePosition(floor.center)
  const [width, height, depth] = floor.size
  return { name: floor.name, center: [x, y, z] as [number, number, number], size: [width, height, depth] as [number, number, number], visible: floor.visible }
})

export function ShellArea() {
  return (
    <>
      <PlacedModel file={office} />
      <RigidBody type="fixed" colliders={false}>
        {FLOORS.map((floor) => (
          <CuboidCollider
            key={floor.name}
            args={[floor.size[0] / 2, floor.size[1] / 2, floor.size[2] / 2]}
            position={floor.center}
          />
        ))}
      </RigidBody>
      {FLOORS.filter((floor) => floor.visible).map((floor) => (
        <mesh key={floor.name} position={floor.center}>
          <boxGeometry args={floor.size} />
          <meshStandardMaterial color="#5a5d66" />
        </mesh>
      ))}
    </>
  )
}
