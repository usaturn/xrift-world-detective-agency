import { useFrame } from '@react-three/fiber'
import { LAYERS, Seat, useUsers } from '@xrift/world-components'
import { useEffect, useRef } from 'react'
import { Quaternion, Vector3, type Group, type Mesh } from 'three'
import { toThreePosition } from '../../lib/coords'
import { DOOR_CENTER_SOURCE } from './doorState'
import seatsData from './seats.json'
import { parseSeatFile } from './seats'

// main 142c6a4 の furnishings・shell の当たり判定から、半径 0.4 m のプレイヤーが
// 0.05 m 以上離れて床に立てるように距離を決めた。
const exitOffsetByKind: Readonly<Record<string, { forward: number }>> = {
  'table-chair': { forward: -0.6 },
  'bar-stool': { forward: -0.6 },
  'boss-chair': { forward: -0.6 },
  'lounge-sofa': { forward: 1.2 },
  'guest-bench': { forward: 0.8 },
  'corridor-bench': { forward: 0.85 },
}

// 移植元では仕切りと戸が同じ線上にある。
const partitionZ = toThreePosition(DOOR_CENTER_SOURCE)[2]
const seats = parseSeatFile(seatsData).seats.map((seat) => {
  const touchCenter = new Vector3(...seat.touch.center)
    .applyQuaternion(new Quaternion(...seat.rotation))
    .add(new Vector3(...seat.position))
  return { ...seat, officeSide: touchCenter.z < partitionZ }
})

export function Seats() {
  const { getLocalMovement } = useUsers()
  const anchor = useRef<Group>(null)
  const touchMeshes = useRef(new Map<string, Mesh>())
  const layersReady = useRef(false)
  const previousOfficeSide = useRef<boolean | undefined>(undefined)
  const scratch = useRef(new Vector3())

  useEffect(() => {
    // 子の Interactable が effect でレイヤーを設定し終えてから切り替える。
    layersReady.current = true
    return () => {
      layersReady.current = false
      previousOfficeSide.current = undefined
    }
  }, [])

  // SDK のクリック判定用のレイが走る前にレイヤーを切り替える。
  useFrame(() => {
    if (!layersReady.current) return
    const root = anchor.current
    const p = getLocalMovement()?.position
    if (!root || !p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return

    const point = root.worldToLocal(scratch.current.set(p.x, p.y, p.z))
    const officeSide = point.z < partitionZ
    if (officeSide === previousOfficeSide.current) return
    previousOfficeSide.current = officeSide

    for (const seat of seats) {
      const mesh = touchMeshes.current.get(seat.id)
      if (!mesh) continue
      if (officeSide === seat.officeSide) mesh.layers.enable(LAYERS.INTERACTABLE)
      else mesh.layers.disable(LAYERS.INTERACTABLE)
    }
  }, -1)

  return (
    <group ref={anchor}>
      {seats.map((seat) => (
        <Seat
          key={seat.id}
          id={seat.id}
          position={seat.position}
          quaternion={seat.rotation}
          exitOffset={exitOffsetByKind[seat.kind]}
        >
          <mesh
            position={seat.touch.center}
            ref={(mesh) => {
              if (mesh) touchMeshes.current.set(seat.id, mesh)
              else touchMeshes.current.delete(seat.id)
            }}
          >
            <boxGeometry args={[...seat.touch.size]} />
            <meshBasicMaterial colorWrite={false} depthWrite={false} />
          </mesh>
        </Seat>
      ))}
    </group>
  )
}
