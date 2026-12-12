// 変換スクリプトの CLI。使い方は docs/porting.md。

import fs from 'node:fs'
import { parseArgs } from 'node:util'
import type { AreaName } from '../../src/lib/areas.ts'
import { AREAS, isAreaName } from '../../src/lib/areas.ts'
import { ConvertError } from './errors.ts'
import { checkOutput, convertBundle, convertSlots } from './index.ts'

const USAGE = `使い方:
  node tools/convert/cli.ts bundle --source <移植元の checkout> --area <区画> --bundle <content/ からの bundle のディレクトリ>
      [--name <出力名>] [--include-mesh <名前>[,<名前>...]] [--exclude-mesh <名前>[,<名前>...]]
      [--placement <id>[,<id>...]] [--max-texture <px>] [--out-public <dir>] [--out-src <dir>]
  node tools/convert/cli.ts slots --source <移植元の checkout> --area <区画> --slot <Slot の識別名>
      [--name <出力名>] [--out-src <dir>]
  node tools/convert/cli.ts check --source <移植元の checkout> --area <区画> --name <出力名>
      [--out-public <dir>] [--out-src <dir>]

区画: ${AREAS.join(', ')}`

// 引数の誤り。使い方を添えて止まる
class UsageError extends Error {}

function parse<T extends Record<string, { type: 'string'; multiple?: boolean }>>(args: readonly string[], options: T) {
  try {
    return parseArgs({ args: [...args], options, strict: true, allowPositionals: false }).values
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error))
  }
}

function required(value: string | undefined, name: string): string {
  if (value === undefined || value === '') throw new UsageError(`--${name} がありません`)
  return value
}

function area(value: string | undefined): AreaName {
  const name = required(value, 'area')
  if (!isAreaName(name)) throw new UsageError(`--area '${name}' は区画の名前ではありません`)
  return name
}

function list(values: readonly string[] | undefined): string[] {
  return (values ?? []).flatMap((value) => value.split(',')).map((value) => value.trim()).filter((value) => value !== '')
}

function positiveInteger(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new UsageError(`--${name} は正の整数でなければなりません`)
  return parsed
}

async function runBundle(args: readonly string[]): Promise<void> {
  const values = parse(args, {
    source: { type: 'string' },
    area: { type: 'string' },
    bundle: { type: 'string' },
    name: { type: 'string' },
    'include-mesh': { type: 'string', multiple: true },
    'exclude-mesh': { type: 'string', multiple: true },
    placement: { type: 'string', multiple: true },
    'max-texture': { type: 'string' },
    'out-public': { type: 'string' },
    'out-src': { type: 'string' },
  })
  const result = await convertBundle({
    source: required(values.source, 'source'),
    area: area(values.area),
    bundle: required(values.bundle, 'bundle'),
    name: values.name,
    includeMesh: list(values['include-mesh']),
    excludeMesh: list(values['exclude-mesh']),
    placements: list(values.placement),
    maxTexture: positiveInteger(values['max-texture'], 'max-texture'),
    outPublic: values['out-public'],
    outSrc: values['out-src'],
  })
  console.log(`GLB: ${result.glb}（${result.glbBytes} バイト）`)
  console.log(`配置データ: ${result.placements}（${fs.statSync(result.placements).size} バイト）`)
  console.log(`配置: ${result.placementCount} 件`)
  console.log(`GLB に入れた mesh: ${result.meshes.join(', ')}`)
  console.log(`置き換えた長さ 0 の接線: ${result.replacedTangents}、法線: ${result.replacedNormals}`)
}

function runSlots(args: readonly string[]): void {
  const values = parse(args, {
    source: { type: 'string' },
    area: { type: 'string' },
    slot: { type: 'string' },
    name: { type: 'string' },
    'out-src': { type: 'string' },
  })
  const result = convertSlots({
    source: required(values.source, 'source'),
    area: area(values.area),
    slot: required(values.slot, 'slot'),
    name: values.name,
    outSrc: values['out-src'],
  })
  console.log(`配置データ: ${result.placements}（${fs.statSync(result.placements).size} バイト）`)
  console.log(`当たり判定: ${result.colliderCount} 件、座席: ${result.seatCount} 件`)
}

// 出力済みの GLB と配置データを移植元と突き合わせる。基準を外れたら偽を返す
async function runCheck(args: readonly string[]): Promise<boolean> {
  const values = parse(args, {
    source: { type: 'string' },
    area: { type: 'string' },
    name: { type: 'string' },
    'out-public': { type: 'string' },
    'out-src': { type: 'string' },
  })
  const report = await checkOutput({
    source: required(values.source, 'source'),
    area: area(values.area),
    name: required(values.name, 'name'),
    outPublic: values['out-public'],
    outSrc: values['out-src'],
  })
  for (const line of report.lines) console.log(line)
  for (const error of report.errors) console.error(`convert: ${error}`)
  return report.passed
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv
  try {
    if (command === 'bundle') await runBundle(rest)
    else if (command === 'slots') runSlots(rest)
    else if (command === 'check') return (await runCheck(rest)) ? 0 : 1
    else throw new UsageError(command === undefined ? 'サブコマンドがありません' : `未知のサブコマンド: ${command}`)
    return 0
  } catch (error) {
    if (error instanceof UsageError) console.error(`convert: ${error.message}\n\n${USAGE}`)
    else if (error instanceof ConvertError) console.error(`convert: ${error.message}`)
    else console.error(error)
    return 1
  }
}

process.exitCode = await main(process.argv.slice(2))
