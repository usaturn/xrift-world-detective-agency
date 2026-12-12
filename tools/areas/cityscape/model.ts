import type { Quat, Vec3 } from '../../../src/lib/coords.ts'

export type AlphaMode = 'OPAQUE' | 'BLEND' | 'MASK'

export interface CityImage {
  /** 移植元の画像の絶対パス。読み込みにだけ使う。 */
  readonly file: string
  /** 移植元の checkout の root からの相対パス。 */
  readonly name: string
  readonly repeat: boolean
}

export interface CityAd {
  readonly phaseSeconds: number
  readonly frameSeconds: number
  readonly frames: number
  readonly columns: number
  readonly rows: number
}

export interface CityMaterial {
  /** 広告の画面は city-ad-<n>、ほかは接尾辞を除いた移植元の識別名。 */
  readonly name: string
  /** 線形の RGBA。 */
  readonly color: readonly [number, number, number, number]
  readonly alphaMode: AlphaMode
  readonly alphaCutoff: number
  readonly doubleSided: boolean
  readonly image: CityImage | null
  readonly ad: CityAd | null
}

export interface CityPrimitive {
  /** three.js の座標（node のローカル）。 */
  readonly positions: readonly Vec3[]
  readonly normals: readonly Vec3[]
  /** StaticMesh だけが持つ。 */
  readonly tangents: readonly Quat[] | null
  /** glTF の向き。静的な TextureScale・TextureOffset は焼き込み済み。 */
  readonly uvs: readonly (readonly [number, number])[]
  /** three.js の表の向き。 */
  readonly indices: readonly number[]
  readonly material: CityMaterial
}

export interface CityNode {
  readonly name: string
  readonly position: Vec3
  readonly rotation: Quat
  readonly scale: Vec3
  readonly primitives: readonly CityPrimitive[]
}

export interface CityScene {
  readonly nodes: readonly CityNode[]
  readonly materials: readonly CityMaterial[]
}
