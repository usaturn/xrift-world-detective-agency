import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useServerClock, useXRift } from '@xrift/world-components'
import { Suspense, useEffect, useMemo, useRef } from 'react'
import { Mesh, MeshStandardMaterial, type Group, type Material } from 'three'
import { assetUrl } from '../../lib/assets'
import { toThreePosition, toThreeQuaternion, type Quat, type Vec3 } from '../../lib/coords'
import { parsePlacementFile } from '../../lib/placement'
import droidData from './placements/cleaning-droid-v1.json'
import droneData from './placements/recon-drone-v1.json'

function loadMovingProp(data: unknown) {
  const { model, placements: [placement] } = parsePlacementFile(data)
  if (model === null || !placement) throw new Error('動く小物のモデルまたは配置がありません')
  return { model, scale: placement.scale }
}

const droid = loadMovingProp(droidData)
const drone = loadMovingProp(droneData)
const DRONE_PEAK_EMISSION = 1.1941766

interface Pose {
  position: Vec3
  quaternion: Quat
}

function phaseAt(t: number, period: number): number {
  return ((((t % period) + period) % period) / period) * (2 * Math.PI)
}

function forwardQuaternion(x: number, z: number): Quat {
  const halfYaw = Math.atan2(x, z) / 2
  return toThreeQuaternion([0, Math.sin(halfYaw), 0, Math.cos(halfYaw)])
}

function droidPose(t: number): Pose {
  const phase = phaseAt(t, 96)
  const sin = Math.sin(phase)
  const cos = Math.cos(phase)
  return {
    position: toThreePosition([12.5 + 8.5 * sin, 0, -1.9 - 0.65 * cos]),
    // カメラはローカルの -Z を向くため、+Z は進行方向と逆にする。
    quaternion: forwardQuaternion(-8.5 * cos, -0.65 * sin),
  }
}

function dronePose(t: number): Pose {
  const heading = phaseAt(t, 104)
  const sin = Math.sin(heading)
  const cos = Math.cos(heading)
  return {
    position: toThreePosition([12.5 + 9.5 * sin, 2.85 + 0.18 * Math.sin(2 * heading), 8.4 - 5.5 * cos]),
    quaternion: forwardQuaternion(9.5 * cos, 5.5 * sin),
  }
}

function dronePulse(t: number): number {
  return DRONE_PEAK_EMISSION * (0.5 - 0.5 * Math.cos(phaseAt(t, 6)))
}

function cloneModel(scene: Group, withPulse: boolean) {
  const object = scene.clone()
  const materials: Material[] = []
  const emissiveMaterials: MeshStandardMaterial[] = []

  if (withPulse) {
    // scene.clone() が共有する元の material は変えず、ドローンの複製だけを発光させる。
    const cloneMaterial = (material: Material) => {
      const copy = material.clone()
      materials.push(copy)
      if (copy instanceof MeshStandardMaterial) {
        copy.emissive.setRGB(1, 1, 1)
        copy.emissiveIntensity = 0
        emissiveMaterials.push(copy)
      }
      return copy
    }
    object.traverse((node) => {
      if (node instanceof Mesh) {
        node.material = Array.isArray(node.material) ? node.material.map(cloneMaterial) : cloneMaterial(node.material)
      }
    })
  }

  return { object, materials, emissiveMaterials }
}

interface MovingPropProps {
  model: string
  scale: Vec3
  poseAt: (t: number) => Pose
  pulseAt?: (t: number) => number
}

function MovingProp({ model, scale, poseAt, pulseAt }: MovingPropProps) {
  const { baseUrl } = useXRift()
  const { now } = useServerClock()
  const { scene } = useGLTF(assetUrl(baseUrl, 'interactions', model))
  const group = useRef<Group>(null)
  const withPulse = pulseAt !== undefined
  const { object, materials, emissiveMaterials } = useMemo(() => cloneModel(scene, withPulse), [scene, withPulse])

  useEffect(() => () => {
    for (const material of materials) material.dispose()
  }, [materials])

  useFrame(() => {
    const target = group.current
    if (!target) return

    const t = now() / 1000
    const { position, quaternion } = poseAt(t)
    target.position.set(...position)
    target.quaternion.set(...quaternion)
    if (pulseAt) {
      const intensity = pulseAt(t)
      for (const material of emissiveMaterials) material.emissiveIntensity = intensity
    }
  })

  const { position, quaternion } = poseAt(now() / 1000)
  return (
    <group ref={group} position={[...position]} quaternion={[...quaternion]}>
      <primitive object={object} scale={[...scale]} />
    </group>
  )
}

export function MovingProps() {
  return (
    <>
      <Suspense fallback={null}>
        <MovingProp {...droid} poseAt={droidPose} />
      </Suspense>
      <Suspense fallback={null}>
        <MovingProp {...drone} poseAt={dronePose} pulseAt={dronePulse} />
      </Suspense>
    </>
  )
}
