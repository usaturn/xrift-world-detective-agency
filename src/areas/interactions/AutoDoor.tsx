import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { CuboidCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier'
import { useUsers, useXRift } from '@xrift/world-components'
import { Suspense, useMemo, useRef, type RefObject } from 'react'
import { Vector3, type Group } from 'three'
import { assetUrl } from '../../lib/assets'
import { toThreePosition } from '../../lib/coords'
import { parsePlacementFile, type ColliderShape } from '../../lib/placement'
import {
  DOOR_CENTER_SOURCE,
  DOOR_LEAVES_SOURCE,
  INITIAL_DOOR_STATE,
  easedAmount,
  isNear,
  stepDoor,
} from './doorState'
import eastData from './placements/door-leaf-east.json'
import westData from './placements/door-leaf-west.json'

const doorCenter = toThreePosition(DOOR_CENTER_SOURCE)

function loadDoorLeaf(data: unknown, side: 'west' | 'east') {
  const { model, placements: [placement] } = parsePlacementFile(data)
  if (model === null || !placement) throw new Error(`戸のモデルまたは配置がありません: ${side}`)

  const source = DOOR_LEAVES_SOURCE[side]
  const closed = new Vector3(...toThreePosition(source.closed))
  const open = new Vector3(...toThreePosition(source.open))

  // 配置データには両方の戸の箱が入る。閉じた位置に近い方だけを使う。
  let collider: Extract<ColliderShape, { shape: 'box' }> | undefined
  let nearest = Infinity
  for (const candidate of placement.colliders) {
    if (candidate.shape !== 'box') continue
    const distance = (candidate.center[0] - closed.x) ** 2 + (candidate.center[2] - closed.z) ** 2
    if (distance < nearest) {
      collider = candidate
      nearest = distance
    }
  }
  if (!collider) throw new Error(`戸の箱の当たり判定がありません: ${side}`)

  return { model, placement, collider, closed, open }
}

const west = loadDoorLeaf(westData, 'west')
const east = loadDoorLeaf(eastData, 'east')
type DoorLeafData = ReturnType<typeof loadDoorLeaf>

function DoorModel({ leaf: { model, placement } }: { leaf: DoorLeafData }) {
  const { baseUrl } = useXRift()
  const { scene } = useGLTF(assetUrl(baseUrl, 'interactions', model))
  const object = useMemo(() => scene.clone(), [scene])
  return (
    <primitive
      object={object}
      position={[...placement.position]}
      quaternion={[...placement.rotation]}
      scale={[...placement.scale]}
    />
  )
}

function DoorLeaf({ leaf, body }: { leaf: DoorLeafData; body: RefObject<RapierRigidBody | null> }) {
  const { size, center, rotation } = leaf.collider
  return (
    <RigidBody ref={body} type="kinematicPosition" colliders={false}>
      <CuboidCollider args={[size[0] / 2, size[1] / 2, size[2] / 2]} position={[...center]} quaternion={[...rotation]} />
      <Suspense fallback={null}>
        <DoorModel leaf={leaf} />
      </Suspense>
    </RigidBody>
  )
}

function moveLeaf(body: RapierRigidBody | null, leaf: DoorLeafData, amount: number, anchor: Group, offset: Vector3) {
  if (!body) return
  // 剛体の原点は区画の原点。オフセットを区画内の点としてワールド座標に直す。
  offset.lerpVectors(leaf.closed, leaf.open, amount).sub(leaf.closed)
  body.setNextKinematicTranslation(anchor.localToWorld(offset))
}

export function AutoDoor() {
  const { getLocalMovement } = useUsers()
  const anchor = useRef<Group>(null)
  const westBody = useRef<RapierRigidBody>(null)
  const eastBody = useRef<RapierRigidBody>(null)
  const state = useRef(INITIAL_DOOR_STATE)
  const scratch = useRef(new Vector3())

  useFrame(({ clock }, delta) => {
    const root = anchor.current
    if (!root) return

    const point = scratch.current
    const p = getLocalMovement()?.position
    let near = false
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
      root.worldToLocal(point.set(p.x, p.y, p.z))
      near = isNear(point.x - doorCenter[0], point.z - doorCenter[2])
    }
    state.current = stepDoor(state.current, near, clock.elapsedTime, delta)

    const amount = easedAmount(state.current.amount)
    moveLeaf(westBody.current, west, amount, root, point)
    moveLeaf(eastBody.current, east, amount, root, point)
  })

  return (
    <group ref={anchor}>
      <DoorLeaf leaf={west} body={westBody} />
      <DoorLeaf leaf={east} body={eastBody} />
    </group>
  )
}
