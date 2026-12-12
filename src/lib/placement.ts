// 配置データの型と、JSON を読み込む関数。
// 配置データは変換スクリプト（tools/convert）が src/areas/<区画>/placements/<出力名>.json に書く。
// 座標はすべて three.js の座標（変換済み）で、当たり判定と座席はワールド座標で持つ。

import type { AreaName } from './areas.ts'
import { isAreaName } from './areas.ts'
import type { Quat, Vec3 } from './coords.ts'

export type { Quat, Vec3 } from './coords.ts'

export type ColliderShape =
  | { readonly shape: 'box'; readonly center: Vec3; readonly size: Vec3; readonly rotation: Quat }
  | {
      readonly shape: 'cylinder'
      readonly center: Vec3
      readonly radius: number
      readonly height: number
      readonly rotation: Quat
    }

export interface SeatPlacement {
  readonly name: string
  readonly position: Vec3
  readonly rotation: Quat
}

export interface Placement {
  /** 移植元の配置の Slot の識別名（ハッシュを除いたもの） */
  readonly id: string
  /** 移植元の Slot の名前 */
  readonly name: string
  /** GLB を置く位置（ワールド座標） */
  readonly position: Vec3
  readonly rotation: Quat
  readonly scale: Vec3
  /** ワールド座標 */
  readonly colliders: readonly ColliderShape[]
  /** ワールド座標 */
  readonly seats: readonly SeatPlacement[]
}

export interface PlacementSource {
  /** 移植元の checkout の HEAD の完全な SHA。取れなければ null */
  readonly revision: string | null
  /** content/ からの bundle のディレクトリ。slots では null */
  readonly bundle: string | null
  /** slots の Slot の識別名。bundle では null */
  readonly slot: string | null
  /** --placement で絞った配置の id。絞らなければ空 */
  readonly placements: readonly string[]
  /** --include-mesh で指定した renderer の名前。指定しなければ空 */
  readonly includeMeshes: readonly string[]
  /** --exclude-mesh で指定した renderer の名前。指定しなければ空 */
  readonly excludeMeshes: readonly string[]
  /** GLB に入れた renderer の名前（GLB の node の順）。slots では空 */
  readonly meshes: readonly string[]
}

export interface PlacementFile {
  readonly area: AreaName
  /** public/<区画>/ からのファイル名。当たり判定だけのときは null */
  readonly model: string | null
  readonly source: PlacementSource
  readonly placements: readonly Placement[]
}

function fail(path: string, expected: string): never {
  throw new Error(`配置データの形が違います: ${path} は ${expected} でなければなりません`)
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, 'object')
  return value as Record<string, unknown>
}

function asArray(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(path, '配列')
  return value
}

function asString(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, '文字列')
  return value
}

function asStringOrNull(value: unknown, path: string): string | null {
  return value === null ? null : asString(value, path)
}

function asNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, '有限の数')
  return value
}

function asStrings(value: unknown, path: string): string[] {
  return asArray(value, path).map((item, index) => asString(item, `${path}[${index}]`))
}

function asVec3(value: unknown, path: string): Vec3 {
  const items = asArray(value, path)
  if (items.length !== 3) fail(path, '有限の数 3 つ')
  return [asNumber(items[0], `${path}[0]`), asNumber(items[1], `${path}[1]`), asNumber(items[2], `${path}[2]`)]
}

function asQuat(value: unknown, path: string): Quat {
  const items = asArray(value, path)
  if (items.length !== 4) fail(path, '有限の数 4 つ')
  return [
    asNumber(items[0], `${path}[0]`),
    asNumber(items[1], `${path}[1]`),
    asNumber(items[2], `${path}[2]`),
    asNumber(items[3], `${path}[3]`),
  ]
}

function asCollider(value: unknown, path: string): ColliderShape {
  const record = asRecord(value, path)
  if (record.shape === 'box') {
    return {
      shape: 'box',
      center: asVec3(record.center, `${path}.center`),
      size: asVec3(record.size, `${path}.size`),
      rotation: asQuat(record.rotation, `${path}.rotation`),
    }
  }
  if (record.shape === 'cylinder') {
    return {
      shape: 'cylinder',
      center: asVec3(record.center, `${path}.center`),
      radius: asNumber(record.radius, `${path}.radius`),
      height: asNumber(record.height, `${path}.height`),
      rotation: asQuat(record.rotation, `${path}.rotation`),
    }
  }
  return fail(`${path}.shape`, "'box' か 'cylinder'")
}

function asSeat(value: unknown, path: string): SeatPlacement {
  const record = asRecord(value, path)
  return {
    name: asString(record.name, `${path}.name`),
    position: asVec3(record.position, `${path}.position`),
    rotation: asQuat(record.rotation, `${path}.rotation`),
  }
}

function asPlacement(value: unknown, path: string): Placement {
  const record = asRecord(value, path)
  return {
    id: asString(record.id, `${path}.id`),
    name: asString(record.name, `${path}.name`),
    position: asVec3(record.position, `${path}.position`),
    rotation: asQuat(record.rotation, `${path}.rotation`),
    scale: asVec3(record.scale, `${path}.scale`),
    colliders: asArray(record.colliders, `${path}.colliders`).map((item, index) =>
      asCollider(item, `${path}.colliders[${index}]`),
    ),
    seats: asArray(record.seats, `${path}.seats`).map((item, index) => asSeat(item, `${path}.seats[${index}]`)),
  }
}

function asSource(value: unknown, path: string): PlacementSource {
  const record = asRecord(value, path)
  return {
    revision: asStringOrNull(record.revision, `${path}.revision`),
    bundle: asStringOrNull(record.bundle, `${path}.bundle`),
    slot: asStringOrNull(record.slot, `${path}.slot`),
    placements: asStrings(record.placements, `${path}.placements`),
    includeMeshes: asStrings(record.includeMeshes, `${path}.includeMeshes`),
    excludeMeshes: asStrings(record.excludeMeshes, `${path}.excludeMeshes`),
    meshes: asStrings(record.meshes, `${path}.meshes`),
  }
}

/**
 * 配置データの JSON を確かめて、型の付いた値にする。
 * 形が外れていれば、`placements[0].colliders[1].size` の形の場所を付けた Error を投げる。
 */
export function parsePlacementFile(data: unknown): PlacementFile {
  const record = asRecord(data, '(root)')
  if (!isAreaName(record.area)) fail('area', '8 区画のどれか')
  return {
    area: record.area,
    model: asStringOrNull(record.model, 'model'),
    source: asSource(record.source, 'source'),
    placements: asArray(record.placements, 'placements').map((item, index) =>
      asPlacement(item, `placements[${index}]`),
    ),
  }
}
