import { useFrame } from '@react-three/fiber'

// 開発時だけのコードの目印。ビルドの後、dist/ にこの文字列が無いことを検索で確かめる（docs/porting.md）
const DEV_ONLY_MARKER = 'xrift-port-dev-only'

/** カメラの位置 (px, py, pz) と注視点 (tx, ty, tz)。three.js の座標 */
export type View = readonly [number, number, number, number, number, number]

/**
 * 撮影用。URL の ?view= で指定した視点に、毎フレーム、カメラを置き直す。
 * 優先度を渡さない useFrame なので R3F の自動の描画は続き、プレイヤーがカメラを動かした後に上書きする。
 */
export default function ViewOverride({ view }: { view: View }) {
  useFrame(({ camera }) => {
    camera.userData.viewOverride = DEV_ONLY_MARKER
    camera.position.set(view[0], view[1], view[2])
    camera.lookAt(view[3], view[4], view[5])
  })
  return null
}
