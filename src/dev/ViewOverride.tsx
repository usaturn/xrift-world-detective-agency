import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import { Quaternion, Vector3 } from 'three'
import type { Vec3 } from '../lib/coords'

// 開発時だけのコードの目印。ビルドの後、dist/ にこの文字列が無いことを検索で確かめる（docs/porting.md）
const DEV_ONLY_MARKER = 'xrift-port-dev-only'

/** カメラの位置 (px, py, pz) と注視点 (tx, ty, tz)。three.js の座標 */
type View = readonly [...Vec3, ...Vec3]

declare global {
  interface Window {
    __xriftPortReleaseView?: boolean
  }
}

/** 撮影用。プレイヤーのカメラ更新の後で ?view= / ?aim= の指定を反映する。 */
export default function ViewOverride({ view, aim }: { view: View | null; aim: Vec3 | null }) {
  const original = useRef<{ position: Vector3; rotation: Quaternion } | null>(null)
  useFrame(({ camera, gl }) => {
    if (!window.__xriftPortReleaseView || !original.current) return
    // 次の着席処理などが始まる前にプレイヤーの視点へ戻す。座席の向きでの上書きは DevEnvironment に任せる。
    camera.position.copy(original.current.position)
    camera.quaternion.copy(original.current.rotation)
    original.current = null
    delete camera.userData.viewOverride
    delete gl.domElement.dataset.viewOverride
  }, -1)
  useFrame(({ camera, gl }) => {
    if (window.__xriftPortReleaseView) return
    const target = aim ?? view?.slice(3)
    if (!target) return
    original.current ??= { position: camera.position.clone(), rotation: camera.quaternion.clone() }
    camera.userData.viewOverride = DEV_ONLY_MARKER
    gl.domElement.dataset.viewOverride = DEV_ONLY_MARKER
    if (view) camera.position.set(view[0], view[1], view[2])
    camera.lookAt(target[0], target[1], target[2])
  })
  return null
}
