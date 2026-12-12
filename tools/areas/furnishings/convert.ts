import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { parsePlacementFile } from '../../../src/lib/placement.ts'
import { checkOutput, ConvertError, convertBundle, loadWorld } from '../../convert/index.ts'

// Issue #9 の対象と配置を確認した版からだけ変換する。
const SOURCE_REVISION = '4d6a09725a5dc8b9abc3c5c7211810b271a1a9d9'
// 動く小物は interactions が担当する。
const EXCLUDED_PROTOTYPES = ['cleaning-droid', 'recon-drone']
// モバイルでのテクスチャのメモリ使用量を抑えるため、全種の長辺を 512 px 以下にする。
const MAX_TEXTURE = 512
// Issue #9 で対象とする家具と小物の種類数。
const EXPECTED_KINDS = 55
// Issue #9 で対象とする配置の合計数。
const EXPECTED_PLACEMENTS = 68
// 親 Issue #6 の区画あたりのダウンロードサイズの目安。
const SIZE_LIMIT_BYTES = 50_000_000

// 呼び出し元の作業ディレクトリに関係なく、このリポジトリに出力する。
const ROOT = path.resolve(import.meta.dirname, '../../..')
const AREA = 'furnishings'
const OUT_PUBLIC = path.join(ROOT, 'public', AREA)
const AREA_SRC = path.join(ROOT, 'src/areas', AREA)
const OUT_SRC = path.join(AREA_SRC, 'placements')
const PLACEMENT_FILES = path.join(AREA_SRC, 'placementFiles.ts')

function countPrototypes(value: unknown, counts: Map<string, number>, file: string): void {
  if (Array.isArray(value)) {
    for (const item of value) countPrototypes(item, counts, file)
  } else if (typeof value === 'object' && value !== null) {
    if ('$prototype' in value) {
      const prototype = value.$prototype
      // bundle のパスと、生成する import の識別子に使える名前だけを受け付ける。
      if (typeof prototype !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*$/.test(prototype)) {
        throw new ConvertError(`${file}: $prototype の名前を使えません: ${JSON.stringify(prototype)}`)
      }
      counts.set(prototype, (counts.get(prototype) ?? 0) + 1)
    }
    for (const child of Object.values(value)) countPrototypes(child, counts, file)
  }
}

function declaredBundles(contentDir: string) {
  const counts = new Map<string, number>()
  for (const name of ['furniture.json', 'props.json']) {
    const file = path.join(contentDir, name)
    countPrototypes(JSON.parse(readFileSync(file, 'utf8')), counts, file)
  }
  for (const prototype of EXCLUDED_PROTOTYPES) counts.delete(prototype)

  const placements = [...counts.values()].reduce((sum, count) => sum + count, 0)
  if (counts.size !== EXPECTED_KINDS || placements !== EXPECTED_PLACEMENTS) {
    throw new ConvertError(
      `移植元の宣言は種類 ${counts.size}・配置 ${placements}（期待: 種類 ${EXPECTED_KINDS}・配置 ${EXPECTED_PLACEMENTS}）です`,
    )
  }

  const ordered = [...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return ordered.map(([prototype, placementCount]) => {
    const name = `${prototype}-v1`
    const bundle = `office/bundles/${name}`
    const fragment = path.join(contentDir, bundle, 'fragment.json')
    if (!statSync(fragment, { throwIfNoEntry: false })?.isFile()) {
      throw new ConvertError(`bundle の宣言がありません: ${fragment}`)
    }
    return { name, bundle, placementCount }
  })
}

function logError(error: unknown): void {
  console.error(error instanceof ConvertError ? error.message : error)
}

async function checkOutputs(source: string, names: readonly string[]): Promise<void> {
  const failed: string[] = []
  for (const name of names) {
    try {
      const report = await checkOutput({ source, area: AREA, name, outPublic: OUT_PUBLIC, outSrc: OUT_SRC })
      for (const line of report.lines) console.log(line)
      for (const error of report.errors) console.error(error)
      if (!report.passed) failed.push(name)
    } catch (error) {
      logError(error)
      failed.push(name)
    }
  }
  if (failed.length > 0) throw new ConvertError(`出力の照合に失敗しました: ${failed.join(', ')}`)
}

function fileDifferences(directory: string, names: readonly string[], extension: string): string[] {
  const expected = new Set(names.map((name) => `${name}${extension}`))
  const actual = new Set(readdirSync(directory).filter((name) => name.endsWith(extension)).sort())
  const missing = [...expected].filter((name) => !actual.has(name))
  const extra = [...actual].filter((name) => !expected.has(name))
  const differences: string[] = []
  if (missing.length > 0) differences.push(`${directory}: 不足 ${missing.join(', ')}`)
  if (extra.length > 0) differences.push(`${directory}: 余分 ${extra.join(', ')}`)
  return differences
}

function writePlacementFiles(names: readonly string[]): void {
  const imports = names.map((name) => ({
    name,
    identifier: name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
  }))
  writeFileSync(PLACEMENT_FILES, [
    '// tools/areas/furnishings/convert.ts が書く。手で直さない。',
    ...imports.map(({ name, identifier }) => `import ${identifier} from './placements/${name}.json'`),
    '',
    'export const PLACEMENT_DATA: readonly unknown[] = [',
    ...imports.map(({ identifier }) => `  ${identifier},`),
    ']',
    '',
  ].join('\n'))
}

function checkPublicSize(): number {
  let bytes = 0
  for (const name of readdirSync(OUT_PUBLIC)) {
    const stat = statSync(path.join(OUT_PUBLIC, name))
    if (stat.isFile()) bytes += stat.size
  }
  if (bytes > SIZE_LIMIT_BYTES) {
    throw new ConvertError(`${OUT_PUBLIC}: ${bytes} バイト（上限 ${SIZE_LIMIT_BYTES} バイト）`)
  }
  return bytes
}

interface ConvertedBundle {
  readonly name: string
  readonly placements: string
  readonly placementCount: number
  readonly glbBytes: number
}

function printSummary(bundles: readonly ConvertedBundle[], publicBytes: number): void {
  const total = { placements: 0, box: 0, cylinder: 0, seats: 0, glbBytes: 0 }
  console.log('出力名\t配置\t箱\t円柱\t座席\tGLB (バイト)')
  for (const bundle of bundles) {
    const file = parsePlacementFile(JSON.parse(readFileSync(bundle.placements, 'utf8')))
    let box = 0
    let cylinder = 0
    let seats = 0
    for (const placement of file.placements) {
      for (const collider of placement.colliders) {
        if (collider.shape === 'box') box++
        else cylinder++
      }
      seats += placement.seats.length
    }
    console.log([bundle.name, bundle.placementCount, box, cylinder, seats, bundle.glbBytes].join('\t'))
    total.placements += bundle.placementCount
    total.box += box
    total.cylinder += cylinder
    total.seats += seats
    total.glbBytes += bundle.glbBytes
  }
  console.log(
    `合計: 種類 ${bundles.length}、配置 ${total.placements}、当たり判定 ${total.box + total.cylinder}（箱 ${total.box}、円柱 ${total.cylinder}）、` +
    `座席 ${total.seats}、GLB ${total.glbBytes} バイト、public/furnishings 全体 ${publicBytes} バイト、テクスチャの上限 ${MAX_TEXTURE} px`,
  )
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { source: { type: 'string' } }, strict: true })
  if (!values.source) throw new ConvertError('使い方: node tools/areas/furnishings/convert.ts --source <移植元の checkout>')
  const source = path.resolve(values.source)
  const { revision, contentDir } = loadWorld(source)
  if (revision !== SOURCE_REVISION) {
    throw new ConvertError(`移植元の版が違います: ${revision ?? '取得できません'}（期待: ${SOURCE_REVISION}）`)
  }

  const bundles = declaredBundles(contentDir)
  const converted: ConvertedBundle[] = []
  for (const { name, bundle, placementCount } of bundles) {
    const result = await convertBundle({
      source, area: AREA, bundle, maxTexture: MAX_TEXTURE, outPublic: OUT_PUBLIC, outSrc: OUT_SRC,
    })
    if (result.placementCount !== placementCount) {
      throw new ConvertError(`${name}: 変換後の配置 ${result.placementCount} が宣言の配置 ${placementCount} と違います`)
    }
    converted.push({ name, placements: result.placements, placementCount, glbBytes: result.glbBytes })
  }
  const names = bundles.map(({ name }) => name)
  await checkOutputs(source, names)

  // 変換は prototype 順、一覧は -v1 を付けた出力名順にする。
  names.sort()
  const differences = [...fileDifferences(OUT_PUBLIC, names, '.glb'), ...fileDifferences(OUT_SRC, names, '.json')]
  if (differences.length > 0) throw new ConvertError(differences.join('\n'))
  writePlacementFiles(names)

  printSummary(converted, checkPublicSize())
}

main().catch((error: unknown) => {
  logError(error)
  process.exitCode = 1
})
