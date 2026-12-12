// 名前の整理。commit する出力（GLB の中の名前、配置データの id・name）に、
// 移植元の `_<16 進 8 桁>` の接尾辞を残さない（秘密検査の誤検出を避ける。docs/porting.md の「秘密検査」）。

// 後ろに英数字が続かない `_<16 進 8 桁>`
const HASH_SUFFIX = /_[0-9a-f]{8}(?![0-9A-Za-z])/g
// 名前の先頭か `-`・`_` の直後にある接頭辞
const PREFIX = /(?<=^|[-_])(?:mat_material_|tex_|pbr_|mesh_|object_|renderer_|provider_)/g

/** `_<16 進 8 桁>` だけを除く（配置の id・name、座席の name 用）。 */
export function cleanId(raw: string): string {
  return raw.replace(HASH_SUFFIX, '')
}

/**
 * `_<16 進 8 桁>` をすべて除き、最後の接頭辞（`mat_material_`・`tex_` など）より前を、接頭辞ごと除く。
 * GLB の中の名前と renderer の名前に使う（例: `shell-office-mat_material_CeilingMatte_ef0610a5` → `CeilingMatte`）。
 */
export function cleanName(raw: string): string {
  const withoutHash = cleanId(raw)
  let end = 0
  for (const match of withoutHash.matchAll(PREFIX)) end = match.index + match[0].length
  const name = withoutHash.slice(end)
  return name === '' ? withoutHash : name
}
