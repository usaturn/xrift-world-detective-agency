import { Color, Quaternion, SRGBColorSpace, Vector3 } from 'three'
import { toThreePosition, toThreeQuaternion, type Quat, type Vec3 } from '../../lib/coords'

type SourceLight = {
  id: string
  position: Vec3
  color: Vec3
  intensity: number
  range: number
} & (
  | { kind: 'point' }
  | { kind: 'spot'; rotation: Quat; spotAngle: number }
)

// content/lighting.json の位置・回転・色・強さは Resonite の値のまま保持する。
const SOURCE_LIGHTS = [
  {
    id: 'light-table',
    kind: 'spot',
    position: [12.5, 6.2, 8.75],
    rotation: [0.70710678, 0, 0, 0.70710678],
    color: [1.0, 0.84, 0.64],
    intensity: 2.2,
    range: 10.0,
    spotAngle: 95,
  },
  {
    id: 'light-lounge',
    kind: 'point',
    position: [7.96, 1.3, 4.74],
    color: [1.0, 0.62, 0.32],
    intensity: 1.6,
    range: 7.0,
  },
  {
    id: 'light-boss',
    kind: 'spot',
    position: [19.8, 6.0, 11.3],
    rotation: [0.70710678, 0, 0, 0.70710678],
    color: [1.0, 0.82, 0.62],
    intensity: 1.8,
    range: 9.0,
    spotAngle: 70,
  },
  {
    id: 'light-bar',
    kind: 'point',
    position: [23.4, 2.8, 4.5],
    color: [1.0, 0.45, 0.62],
    intensity: 1.2,
    range: 5.5,
  },
  {
    // 色と強さは content/skyline.json の sky-window-color・sky-window-intensity の夜（0 番目）の値。
    id: 'light-window',
    kind: 'point',
    position: [12.5, 5.5, 15.6],
    color: [0.7, 0.5, 1.0],
    intensity: 0.8,
    range: 12.0,
  },
] as const satisfies readonly SourceLight[]

// プレビューで調整した強さ（カンデラ）。丸卓と所長机を主に照らし、ポイント光は色を添える。
const INTENSITY = {
  'light-table': 78,
  'light-lounge': 8,
  'light-boss': 105,
  'light-bar': 5,
  'light-window': 12,
} satisfies Record<(typeof SOURCE_LIGHTS)[number]['id'], number>
const PENUMBRA = 0.4 // スポットの中心の明るさを残し、円錐の縁をぼかすようプレビューで調整した。

// Skybox のシェーダーは線形化した色を sRGB に戻さず出力する。
// 表示色が移植元の SkyTint・GroundColor に近づくよう、プレビューで入力色を補正した。
export const NIGHT_SKY = { topColor: 0x404b6c, bottomColor: 0x262638 }

// 上下の色の組み合わせと強さをプレビューで調整した。
export const HEMISPHERE = {
  // 夜の環境光に合わせ、上の色には移植元の sh0（線形）を採用した。
  skyColor: new Color(0.112, 0.164, 0.277),
  // 下の色は床からの弱い反射光を表すために選んだ暗い青紫。
  groundColor: 0x141424,
  // 光が直接当たらない床の輪郭も読める強さにした。
  intensity: 4.2,
}

export function placeLights() {
  return SOURCE_LIGHTS.map((source) => {
    const position = toThreePosition(source.position)
    const [r, g, b] = source.color
    const props = {
      name: source.id,
      position,
      color: new Color().setRGB(r, g, b, SRGBColorSpace),
      intensity: INTENSITY[source.id],
      distance: source.range,
      decay: 2,
    }
    if (source.kind === 'point') return { kind: source.kind, props }

    const rotation = new Quaternion(...toThreeQuaternion(source.rotation)).normalize()
    const target = new Vector3(0, 0, -1)
      .applyQuaternion(rotation)
      .add(new Vector3(...position))
    return {
      kind: source.kind,
      props: {
        ...props,
        angle: (source.spotAngle / 2) * Math.PI / 180,
        penumbra: PENUMBRA,
      },
      target,
    }
  })
}
