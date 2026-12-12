// 展開した文書の索引。Slot と Component を識別名で引ける表と、各 Slot のワールド変換（Resonite の座標）を作る。

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Quat, Vec3 } from '../../src/lib/coords.ts'
import { ConvertError } from './errors.ts'
import type { ExpandedDocument, SourceAsset, SourceComponent, SourceNode } from './expand.ts'
import { expandDocument } from './expand.ts'
import type { Trs } from './math.ts'
import { composeTrs, IDENTITY_TRS, normalizeQuat } from './math.ts'

export interface WorldSlot {
  readonly node: SourceNode
  /** Slot の識別名。無ければ null（$recipe の葉など） */
  readonly id: string | null
  readonly name: string
  readonly parent: WorldSlot | null
  readonly children: readonly WorldSlot[]
  /** ワールド変換（Resonite の座標） */
  readonly world: Trs
  /** この Slot を作った prototype の名前。prototype から作っていなければ null */
  readonly prototype: string | null
}

export interface WorldComponent {
  readonly component: SourceComponent
  readonly slot: WorldSlot
}

export interface World {
  /** <移植元の checkout>/content */
  readonly contentDir: string
  /** 移植元の checkout の HEAD の完全な SHA。取れなければ null */
  readonly revision: string | null
  readonly root: WorldSlot
  readonly slots: ReadonlyMap<string, WorldSlot>
  readonly components: ReadonlyMap<string, WorldComponent>
  readonly assets: Readonly<Record<string, SourceAsset>>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readNumbers(value: unknown, length: number, where: string): number[] {
  if (!Array.isArray(value) || value.length !== length || !value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
    throw new ConvertError(`${where} は有限の数 ${length} つの配列でなければなりません`)
  }
  return value
}

function readVec3(value: unknown, fallback: Vec3, where: string): Vec3 {
  if (value === undefined || value === null) return fallback
  const [x, y, z] = readNumbers(value, 3, where)
  return [x, y, z]
}

function readQuat(value: unknown, where: string): Quat {
  if (value === undefined || value === null) return IDENTITY_TRS.rotation
  const [x, y, z, w] = readNumbers(value, 4, where)
  return normalizeQuat([x, y, z, w])
}

export function buildWorld(doc: ExpandedDocument, contentDir: string, revision: string | null): World {
  const slots = new Map<string, WorldSlot>()
  const components = new Map<string, WorldComponent>()

  function visit(node: SourceNode, parent: WorldSlot | null, where: string): WorldSlot {
    // slot の無い node（$recipe の葉）は、識別名なしで親と同じ変換を持つ Slot として扱う
    const slot = isRecord(node.slot) ? node.slot : null
    const id = slot !== null && typeof slot.key === 'string' && slot.key.trim() !== '' ? slot.key : null
    const label = id ?? where
    const local: Trs =
      slot === null
        ? IDENTITY_TRS
        : {
            position: readVec3(slot.position, IDENTITY_TRS.position, `Slot '${label}' の position`),
            rotation: readQuat(slot.rotation, `Slot '${label}' の rotation`),
            scale: readVec3(slot.scale, IDENTITY_TRS.scale, `Slot '${label}' の scale`),
          }
    let world: Trs
    try {
      world = parent === null ? local : composeTrs(parent.world, local)
    } catch (error) {
      if (error instanceof ConvertError) throw new ConvertError(`Slot '${label}': ${error.message}`)
      throw error
    }

    const children: WorldSlot[] = []
    const result: WorldSlot = {
      node,
      id,
      name: slot !== null && typeof slot.name === 'string' ? slot.name : '',
      parent,
      children,
      world,
      prototype: doc.prototypeOf.get(node) ?? null,
    }
    if (id !== null) {
      if (slots.has(id)) throw new ConvertError(`Slot の識別名 '${id}' が 2 度使われています`)
      slots.set(id, result)
    }
    if (Array.isArray(node.components)) {
      for (const component of node.components) {
        if (!isRecord(component) || typeof component.key !== 'string' || component.key.trim() === '') continue
        if (components.has(component.key)) {
          throw new ConvertError(`Component の識別名 '${component.key}' が 2 度使われています`)
        }
        components.set(component.key, { component, slot: result })
      }
    }
    if (Array.isArray(node.children)) {
      node.children.forEach((child, index) => {
        if (isRecord(child)) children.push(visit(child, result, `${where}.children[${index}]`))
      })
    }
    return result
  }

  const root = visit(doc.root, null, '$')
  return { contentDir, revision, root, slots, components, assets: doc.assets }
}

/**
 * 移植元の checkout の HEAD の完全な SHA。
 * sourceDir が checkout の root でない（別のリポジトリの中のディレクトリなど）ときや、git が失敗したときは null。
 */
export function readRevision(sourceDir: string): string | null {
  try {
    const output = execFileSync('git', ['-C', sourceDir, 'rev-parse', '--show-toplevel', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const [toplevel, revision] = output.trim().split('\n')
    if (fs.realpathSync(toplevel) !== fs.realpathSync(sourceDir)) return null
    return /^[0-9a-f]{40,64}$/.test(revision) ? revision : null
  } catch {
    return null
  }
}

/** <sourceDir>/content/main.json を展開して索引を作る。 */
export function loadWorld(sourceDir: string): World {
  const contentDir = path.join(sourceDir, 'content')
  const mainPath = path.join(contentDir, 'main.json')
  if (!fs.existsSync(mainPath)) {
    throw new ConvertError(`移植元の入口の宣言がありません: ${mainPath}（--source に移植元の checkout を指定してください）`)
  }
  return buildWorld(expandDocument(mainPath), contentDir, readRevision(sourceDir))
}
