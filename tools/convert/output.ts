// 配置データの JSON の文字列化と、出力の書き込み。

import fs from 'node:fs'
import path from 'node:path'
import type { AreaName } from '../../src/lib/areas.ts'
import type { ColliderShape, PlacementFile } from '../../src/lib/placement.ts'

/** GLB の既定の出力先（区画の規則。docs/porting.md） */
export function defaultOutPublic(area: AreaName): string {
  return path.join('public', area)
}

/** 配置データの既定の出力先 */
export function defaultOutSrc(area: AreaName): string {
  return path.join('src', 'areas', area, 'placements')
}

function orderCollider(collider: ColliderShape): ColliderShape {
  return collider.shape === 'box'
    ? { shape: 'box', center: collider.center, size: collider.size, rotation: collider.rotation }
    : { shape: 'cylinder', center: collider.center, radius: collider.radius, height: collider.height, rotation: collider.rotation }
}

/**
 * 配置データを JSON にする。2 スペースの字下げ、末尾の改行 1 つ。
 * プロパティの順を固定し、同じ入力から同じバイト列を出す。日本語は \u に置き換えない。
 */
export function serializePlacementFile(file: PlacementFile): string {
  const ordered: PlacementFile = {
    area: file.area,
    model: file.model,
    source: {
      revision: file.source.revision,
      bundle: file.source.bundle,
      slot: file.source.slot,
      placements: file.source.placements,
      includeMeshes: file.source.includeMeshes,
      excludeMeshes: file.source.excludeMeshes,
      meshes: file.source.meshes,
    },
    placements: file.placements.map((placement) => ({
      id: placement.id,
      name: placement.name,
      position: placement.position,
      rotation: placement.rotation,
      scale: placement.scale,
      colliders: placement.colliders.map(orderCollider),
      seats: placement.seats.map((seat) => ({ name: seat.name, position: seat.position, rotation: seat.rotation })),
    })),
  }
  return `${JSON.stringify(ordered, null, 2)}\n`
}

/**
 * すべてを一時ファイルに書いてから名前を変える。途中で失敗しても、前の出力を壊さない。
 */
export function writeOutputs(outputs: readonly { path: string; data: Uint8Array | string }[]): void {
  const written: { temp: string; target: string }[] = []
  try {
    for (const output of outputs) {
      fs.mkdirSync(path.dirname(output.path), { recursive: true })
      const temp = `${output.path}.tmp-${process.pid}`
      fs.writeFileSync(temp, output.data)
      written.push({ temp, target: output.path })
    }
    for (const { temp, target } of written) fs.renameSync(temp, target)
  } catch (error) {
    for (const { temp } of written) fs.rmSync(temp, { force: true })
    throw error
  }
}
