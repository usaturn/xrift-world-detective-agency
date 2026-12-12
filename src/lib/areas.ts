// 区画の名前の一覧。変換スクリプト（tools/convert）と共有するので、import を持たない。

export const AREAS = [
  'shell',
  'furnishings',
  'cityscape',
  'lighting',
  'interactions',
  'dak',
  'displays',
  'signage',
] as const

export type AreaName = (typeof AREAS)[number]

export function isAreaName(value: unknown): value is AreaName {
  return typeof value === 'string' && (AREAS as readonly string[]).includes(value)
}
