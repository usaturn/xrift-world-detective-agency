import { useGLTF } from '@react-three/drei'
import { CuboidCollider, CylinderCollider, RigidBody } from '@react-three/rapier'
import { useXRift } from '@xrift/world-components'
import { Suspense, useMemo } from 'react'
import type { AreaName } from './areas'
import { assetUrl } from './assets'
import type { Placement, PlacementFile } from './placement'

export interface PlacedModelProps {
  /** 変換スクリプトが書いた配置データ（parsePlacementFile を通したもの） */
  file: PlacementFile
}

interface ModelsProps {
  area: AreaName
  model: string
  placements: readonly Placement[]
}

// GLB を読み、配置ごとに複製して置く。読み込みの間は何も描かない（親の Suspense）
function Models({ area, model, placements }: ModelsProps) {
  const { baseUrl } = useXRift()
  const { scene } = useGLTF(assetUrl(baseUrl, area, model))
  const clones = useMemo(() => placements.map(() => scene.clone()), [scene, placements])
  return (
    <>
      {placements.map((placement, index) => (
        <primitive
          key={`${placement.id}-${index}`}
          object={clones[index]}
          position={[...placement.position]}
          quaternion={[...placement.rotation]}
          scale={[...placement.scale]}
        />
      ))}
    </>
  )
}

/**
 * 配置データの GLB と当たり判定を置く。
 * 座標は配置データのまま（three.js の座標。World の原点から）使い、ここでは変換しない。
 * 当たり判定は GLB の読み込みを待たずに置く。座席（seats）は置かない（区画の側で使う）。
 */
export function PlacedModel({ file }: PlacedModelProps) {
  const colliders = file.placements.flatMap((placement) => placement.colliders)
  return (
    <>
      {colliders.length > 0 && (
        <RigidBody type="fixed" colliders={false}>
          {colliders.map((collider, index) =>
            // 回転は四元数のまま collider に渡す（Euler に直さない）
            collider.shape === 'box' ? (
              <CuboidCollider
                key={index}
                args={[collider.size[0] / 2, collider.size[1] / 2, collider.size[2] / 2]}
                position={[...collider.center]}
                quaternion={[...collider.rotation]}
              />
            ) : (
              <CylinderCollider
                key={index}
                args={[collider.height / 2, collider.radius]}
                position={[...collider.center]}
                quaternion={[...collider.rotation]}
              />
            ),
          )}
        </RigidBody>
      )}
      {file.model !== null && (
        <Suspense fallback={null}>
          <Models area={file.area} model={file.model} placements={file.placements} />
        </Suspense>
      )}
    </>
  )
}
