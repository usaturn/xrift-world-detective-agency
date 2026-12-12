import type { Quat, Vec3 } from '../../lib/coords'

// 座席の位置と回転は変換済みのワールド座標、touch の箱は座席のローカル座標。
export interface SeatData {
  readonly id: string
  readonly kind: string
  readonly position: Vec3
  readonly rotation: Quat
  readonly touch: { readonly center: Vec3; readonly size: Vec3 }
}

export interface SeatFile {
  readonly source: { readonly revision: string | null }
  readonly seats: readonly SeatData[]
}

function fail(path: string, expected: string): never {
  throw new Error(`座席データの形が違います: ${path} は ${expected} でなければなりません`)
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

function asNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, '有限の数')
  return value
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

export function parseSeatFile(data: unknown): SeatFile {
  const record = asRecord(data, '(root)')
  const source = asRecord(record.source, 'source')
  const revision = source.revision === null ? null : asString(source.revision, 'source.revision')
  const ids = new Set<string>()
  const seats = asArray(record.seats, 'seats').map((item, index) => {
    const path = `seats[${index}]`
    const seat = asRecord(item, path)
    const idPath = `${path}.id`
    const id = asString(seat.id, idPath)
    if (ids.has(id)) fail(idPath, 'ほかの座席と重複しない ID')
    ids.add(id)

    const touch = asRecord(seat.touch, `${path}.touch`)
    return {
      id,
      kind: asString(seat.kind, `${path}.kind`),
      position: asVec3(seat.position, `${path}.position`),
      rotation: asQuat(seat.rotation, `${path}.rotation`),
      touch: {
        center: asVec3(touch.center, `${path}.touch.center`),
        size: asVec3(touch.size, `${path}.touch.size`),
      },
    }
  })
  return { source: { revision }, seats }
}
