// 変換スクリプトの、関数としての入口。区画の子は tools/areas/<区画>/ のスクリプトからこれを呼べる。

import path from 'node:path'
import type { AreaName } from '../../src/lib/areas.ts'
import type { PlacementFile } from '../../src/lib/placement.ts'
import { ConvertError } from './errors.ts'
import { buildGlb } from './gltf.ts'
import { cleanId } from './names.ts'
import { defaultOutPublic, defaultOutSrc, serializePlacementFile, writeOutputs } from './output.ts'
import type { BundleSelection } from './scene.ts'
import { collectBundle, collectSlots, findSlot } from './scene.ts'
import { loadWorld } from './world.ts'

export type { CheckReport } from './check.ts'
export { checkOutput } from './check.ts'
export { ConvertError } from './errors.ts'
export { expandDocument } from './expand.ts'
export { collectBundle, collectSlots } from './scene.ts'
export { loadWorld } from './world.ts'

export interface ConvertBundleOptions extends BundleSelection {
  /** 移植元の checkout */
  readonly source: string
  readonly area: AreaName
  /** 出力名。既定は bundle のディレクトリ名 */
  readonly name?: string
  /** テクスチャの長辺の上限（px）。既定は 1024 */
  readonly maxTexture?: number
  /** 既定は public/<area> */
  readonly outPublic?: string
  /** 既定は src/areas/<area>/placements */
  readonly outSrc?: string
}

export interface ConvertBundleResult {
  readonly glb: string
  readonly placements: string
  readonly glbBytes: number
  readonly placementCount: number
  readonly meshes: readonly string[]
  readonly replacedTangents: number
  readonly replacedNormals: number
}

export interface ConvertSlotsOptions {
  readonly source: string
  readonly area: AreaName
  /** Slot の識別名（`_<16 進 8 桁>` を除いた形でもよい） */
  readonly slot: string
  readonly name?: string
  readonly outSrc?: string
}

export const DEFAULT_MAX_TEXTURE = 1024

// 出力名はファイル名になる。ディレクトリの外へ書かないよう、区切りを含む名前を受け付けない
function outputName(name: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    throw new ConvertError(`出力名 '${name}' は使えません（英数字で始まり、英数字・'.'・'_'・'-' だけの名前にしてください）`)
  }
  return name
}

// content/ からの bundle のディレクトリ（'/' 区切り、前後の '/' なし）
function bundleDirectory(bundle: string): string {
  const parts = bundle.split(/[\\/]+/).filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..') || path.isAbsolute(bundle)) {
    throw new ConvertError(`--bundle '${bundle}' は、content/ からの相対のディレクトリで指定してください`)
  }
  return parts.join('/')
}

/**
 * bundle を GLB と配置データに変換して書く。
 * 一時ファイルをすべて書き終えてから出力先の名前に変更する。書き込みの途中で失敗しても前の出力は変わらないが、
 * 名前の変更の途中で失敗すると一部だけが新しくなることがある。その場合は check が通っても出力一式を使わず、
 * 同じ生成コマンドを成功するまで再実行してから照合する。詳しくは {@link writeOutputs} を参照。
 */
export async function convertBundle(options: ConvertBundleOptions): Promise<ConvertBundleResult> {
  const bundle = bundleDirectory(options.bundle)
  const name = outputName(options.name ?? path.posix.basename(bundle))
  const world = loadWorld(options.source)
  const scene = collectBundle(world, { ...options, bundle })
  const glb = await buildGlb(world, scene, { maxTexture: options.maxTexture ?? DEFAULT_MAX_TEXTURE })

  const file: PlacementFile = {
    area: options.area,
    model: `${name}.glb`,
    // 指定（placements・includeMeshes・excludeMeshes）は、選別の結果ではなく渡されたままを記録する。
    // check は、この指定で移植元から選び直して meshes と比べる
    source: {
      revision: world.revision,
      bundle,
      slot: null,
      placements: [...(options.placements ?? [])],
      includeMeshes: [...(options.includeMesh ?? [])],
      excludeMeshes: [...(options.excludeMesh ?? [])],
      meshes: scene.meshes,
    },
    placements: scene.placements,
  }
  const glbPath = path.join(options.outPublic ?? defaultOutPublic(options.area), `${name}.glb`)
  const placementsPath = path.join(options.outSrc ?? defaultOutSrc(options.area), `${name}.json`)
  writeOutputs([
    { path: glbPath, data: glb },
    { path: placementsPath, data: serializePlacementFile(file) },
  ])
  return {
    glb: glbPath,
    placements: placementsPath,
    glbBytes: glb.byteLength,
    placementCount: scene.placements.length,
    meshes: scene.meshes,
    replacedTangents: scene.nodes.reduce((sum, node) => sum + node.replacedTangents, 0),
    replacedNormals: scene.nodes.reduce((sum, node) => sum + node.replacedNormals, 0),
  }
}

/** Slot 1 件の当たり判定と座席だけを、配置データに書く（GLB は作らない）。 */
export function convertSlots(options: ConvertSlotsOptions): { placements: string; colliderCount: number; seatCount: number } {
  const world = loadWorld(options.source)
  const slot = cleanId(findSlot(world, options.slot).id ?? options.slot)
  const name = outputName(options.name ?? slot)
  const placements = collectSlots(world, options.slot)
  const file: PlacementFile = {
    area: options.area,
    model: null,
    source: {
      revision: world.revision,
      bundle: null,
      slot,
      placements: [],
      includeMeshes: [],
      excludeMeshes: [],
      meshes: [],
    },
    placements,
  }
  const placementsPath = path.join(options.outSrc ?? defaultOutSrc(options.area), `${name}.json`)
  writeOutputs([{ path: placementsPath, data: serializePlacementFile(file) }])
  return {
    placements: placementsPath,
    colliderCount: placements.reduce((sum, placement) => sum + placement.colliders.length, 0),
    seatCount: placements.reduce((sum, placement) => sum + placement.seats.length, 0),
  }
}
