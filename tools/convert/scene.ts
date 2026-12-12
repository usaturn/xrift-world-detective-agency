// bundle の配置・当たり判定・座席・mesh を、three.js の座標のデータにまとめる。ファイルは書かない。
// 座標の式は src/lib/coords.ts だけにあり、ここでは Resonite の座標で合成してから変換する。

import fs from 'node:fs'
import path from 'node:path'
import type { Quat, Vec3 } from '../../src/lib/coords.ts'
import {
  toThreeDirection,
  toThreePosition,
  toThreeQuaternion,
  toThreeTangent,
  toThreeTriangle,
  toThreeUv,
} from '../../src/lib/coords.ts'
import type { ColliderShape, Placement, SeatPlacement } from '../../src/lib/placement.ts'
import { ConvertError } from './errors.ts'
import type { SourceComponent } from './expand.ts'
import type { Trs } from './math.ts'
import { normalizeQuat, relativeTrs, transformPoint } from './math.ts'
import { cleanId, cleanName } from './names.ts'
import type { World, WorldSlot } from './world.ts'

export interface ScenePrimitive {
  /** material の component の識別名（移植元のまま。gltf.ts が解決する） */
  readonly material: string
  readonly positions: Float32Array<ArrayBuffer>
  readonly normals: Float32Array<ArrayBuffer>
  /** x, y, z, w */
  readonly tangents: Float32Array<ArrayBuffer>
  /** glTF の向き（画像の左上が原点） */
  readonly uvs: Float32Array<ArrayBuffer>
  readonly indices: Uint32Array<ArrayBuffer>
}

export interface SceneNode {
  /** renderer の名前（renderer の Slot の名前を cleanName したもの。--include-mesh の名前） */
  readonly name: string
  /** 配置の root からの相対変換（three.js の座標） */
  readonly relative: Trs
  readonly primitives: readonly ScenePrimitive[]
  /** 移植元の mesh のファイル（content/ からの相対パス。check が頂点を照合するのに使い、出力には書かない） */
  readonly meshFile: string
  /** 置き換えた長さ 0 の接線の数 */
  readonly replacedTangents: number
  /** 置き換えた長さ 0 の法線の数 */
  readonly replacedNormals: number
}

export interface BundleSelection {
  /** content/ からの bundle のディレクトリ */
  readonly bundle: string
  readonly includeMesh?: readonly string[]
  readonly excludeMesh?: readonly string[]
  /** 対象の配置の id（cleanId したもの）。無ければすべて */
  readonly placements?: readonly string[]
}

export interface BundleScene {
  /** three.js の座標（小数 6 桁、四元数は正規化） */
  readonly placements: readonly Placement[]
  readonly nodes: readonly SceneNode[]
  /** nodes の name の並び（renderer の名前） */
  readonly meshes: readonly string[]
  /** 配置ごとの、部分木にある候補の renderer の名前（選別の前。文書の順。同じ名前は重ねて入る） */
  readonly candidates: readonly (readonly string[])[]
  /** 配置ごとの、nodes と同じ並びの renderer の Slot */
  readonly sources: readonly (readonly WorldSlot[])[]
  /** 配置ごとの root の Slot（placements と同じ並び） */
  readonly roots: readonly WorldSlot[]
}

const DEGENERATE = 1e-6

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readJson(file: string, what: string): unknown {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    throw new ConvertError(`${what}がありません: ${file}`)
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new ConvertError(`${what}を JSON として読めません: ${file}: ${error instanceof Error ? error.message : error}`)
  }
}

/** 小数 6 桁に丸め、-0 を 0 にする */
export function round6(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6
  return rounded === 0 ? 0 : rounded
}

function roundVec3(v: Vec3): Vec3 {
  return [round6(v[0]), round6(v[1]), round6(v[2])]
}

function roundQuat(q: Quat): Quat {
  const n = normalizeQuat(q)
  return [round6(n[0]), round6(n[1]), round6(n[2]), round6(n[3])]
}

function typeName(component: SourceComponent): string {
  return typeof component.type === 'string' ? (component.type.split('.').pop() ?? '') : ''
}

function componentsOf(slot: WorldSlot): SourceComponent[] {
  return Array.isArray(slot.node.components) ? slot.node.components.filter(isRecord) : []
}

function readVec3Field(value: unknown, fallback: Vec3, where: string): Vec3 {
  if (value === undefined || value === null) return fallback
  if (!Array.isArray(value) || value.length !== 3 || !value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
    throw new ConvertError(`${where} は有限の数 3 つの配列でなければなりません`)
  }
  return [value[0], value[1], value[2]]
}

function readNumberField(value: unknown, fallback: number, where: string): number {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ConvertError(`${where} は有限の数でなければなりません`)
  return value
}

/**
 * bundle の prototype の名前 → bundle のディレクトリ（content/ からの相対パス）。
 * <contentDir>/<グループ>/bundles/<bundle>/fragment.json のすべてから集める。
 */
export function bundlePrototypeNames(contentDir: string): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  if (!fs.existsSync(contentDir)) throw new ConvertError(`移植元の content がありません: ${contentDir}`)
  for (const group of fs.readdirSync(contentDir).sort()) {
    const bundlesDir = path.join(contentDir, group, 'bundles')
    if (!fs.existsSync(bundlesDir) || !fs.statSync(bundlesDir).isDirectory()) continue
    for (const bundle of fs.readdirSync(bundlesDir).sort()) {
      const fragmentPath = path.join(bundlesDir, bundle, 'fragment.json')
      if (!fs.existsSync(fragmentPath)) continue
      const fragment = readJson(fragmentPath, 'bundle の宣言（fragment.json）')
      const prototypes = isRecord(fragment) && isRecord(fragment.prototypes) ? fragment.prototypes : {}
      const directory = `${group}/bundles/${bundle}`
      for (const name of Object.keys(prototypes)) {
        const other = names.get(name)
        if (other !== undefined) {
          throw new ConvertError(`prototype '${name}' が 2 つの bundle にあります: ${other} と ${directory}`)
        }
        names.set(name, directory)
      }
    }
  }
  return names
}

/** root と、その部分木の Slot（文書の順）。子の prototype が bundle のものなら、その子から下には入らない。 */
function subtree(root: WorldSlot, bundlePrototypes: ReadonlySet<string>): WorldSlot[] {
  const result: WorldSlot[] = []
  const visit = (slot: WorldSlot): void => {
    result.push(slot)
    for (const child of slot.children) {
      if (child.prototype !== null && bundlePrototypes.has(child.prototype)) continue
      visit(child)
    }
  }
  visit(root)
  return result
}

// プレイヤーの通行を阻む当たり判定だけを対象にする。省略されたフィールドは Resonite の既定
// （CharacterCollider は false、Enabled は true、Type は Static）とみなす。
function isSolid(fields: Record<string, unknown>): boolean {
  if (fields.CharacterCollider !== true) return false
  if (fields.Enabled === false) return false
  return fields.Type !== 'NoCollision' && fields.Type !== 'Trigger' && fields.Type !== 'StaticTrigger'
}

function collectColliders(slot: WorldSlot): ColliderShape[] {
  const colliders: ColliderShape[] = []
  for (const component of componentsOf(slot)) {
    const type = typeName(component)
    if (type !== 'BoxCollider' && type !== 'CylinderCollider') continue
    const fields = isRecord(component.fields) ? component.fields : {}
    if (!isSolid(fields)) continue
    const where = `Component '${component.key ?? type}'`
    const offset = readVec3Field(fields.Offset, [0, 0, 0], `${where} の Offset`)
    const center = roundVec3(toThreePosition(transformPoint(slot.world, offset)))
    const rotation = roundQuat(toThreeQuaternion(slot.world.rotation))
    const scale = slot.world.scale
    if (type === 'BoxCollider') {
      const size = readVec3Field(fields.Size, [1, 1, 1], `${where} の Size`)
      colliders.push({
        shape: 'box',
        center,
        size: roundVec3([size[0] * scale[0], size[1] * scale[1], size[2] * scale[2]]),
        rotation,
      })
    } else {
      colliders.push({
        shape: 'cylinder',
        center,
        radius: round6(readNumberField(fields.Radius, 0.5, `${where} の Radius`) * scale[0]),
        height: round6(readNumberField(fields.Height, 1, `${where} の Height`) * scale[1]),
        rotation,
      })
    }
  }
  return colliders
}

/**
 * 配置 1 件（root の Slot）の位置と、部分木の当たり判定・座席を three.js の座標で集める。
 * 子の prototype が bundlePrototypes にあれば、その子から下には入らない。
 */
export function collectPlacement(root: WorldSlot, bundlePrototypes: ReadonlySet<string>): Placement {
  const colliders: ColliderShape[] = []
  const seats: SeatPlacement[] = []
  for (const slot of subtree(root, bundlePrototypes)) {
    colliders.push(...collectColliders(slot))
    if (componentsOf(slot).some((component) => typeName(component) === 'AvatarAnchor')) {
      seats.push({
        name: cleanId(slot.name),
        position: roundVec3(toThreePosition(slot.world.position)),
        rotation: roundQuat(toThreeQuaternion(slot.world.rotation)),
      })
    }
  }
  return {
    id: cleanId(root.id ?? ''),
    name: cleanId(root.name),
    position: roundVec3(toThreePosition(root.world.position)),
    rotation: roundQuat(toThreeQuaternion(root.world.rotation)),
    scale: roundVec3(root.world.scale),
    colliders,
    seats,
  }
}

/**
 * Slot を識別名で探す。そのままの識別名か、`_<16 進 8 桁>` を除いた形（cleanId）で指定できる
 * （配置データの source.slot には、除いた形を記録する）。
 */
export function findSlot(world: World, slotId: string): WorldSlot {
  const exact = world.slots.get(slotId)
  if (exact !== undefined) return exact
  const matches = [...world.slots.values()].filter((slot) => slot.id !== null && cleanId(slot.id) === slotId)
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) {
    throw new ConvertError(`Slot '${slotId}' に当たる識別名が複数あります: ${matches.map((slot) => slot.id).join(', ')}`)
  }
  throw new ConvertError(`Slot '${slotId}' が移植元の宣言にありません`)
}

/** 指定した Slot 1 件を配置として、当たり判定と座席を集める（mesh は扱わない）。 */
export function collectSlots(world: World, slotId: string): Placement[] {
  const slot = findSlot(world, slotId)
  return [collectPlacement(slot, new Set(bundlePrototypeNames(world.contentDir).keys()))]
}

interface Renderer {
  readonly slot: WorldSlot
  readonly name: string
  readonly asset: string
  readonly materials: readonly string[]
}

function reference(value: unknown, prefix: string): string | null {
  return typeof value === 'string' && value.startsWith(prefix) ? value.slice(prefix.length) : null
}

/** 部分木の MeshRenderer のうち、StaticMesh の asset が対象の bundle の assets にあるもの（文書の順） */
function collectRenderers(
  world: World,
  root: WorldSlot,
  bundlePrototypes: ReadonlySet<string>,
  bundleAssets: ReadonlySet<string>,
): Renderer[] {
  const renderers: Renderer[] = []
  for (const slot of subtree(root, bundlePrototypes)) {
    for (const component of componentsOf(slot)) {
      if (typeName(component) !== 'MeshRenderer') continue
      const fields = isRecord(component.fields) ? component.fields : {}
      const meshId = reference(fields.Mesh, '$component:')
      const mesh = meshId === null ? undefined : world.components.get(meshId)
      if (mesh === undefined || typeName(mesh.component) !== 'StaticMesh') continue
      const asset = reference(isRecord(mesh.component.fields) ? mesh.component.fields.URL : undefined, '$asset:')
      if (asset === null || !bundleAssets.has(asset)) continue
      const materials = (Array.isArray(fields.Materials) ? fields.Materials : []).map((item: unknown) => {
        const material = reference(item, '$component:')
        if (material === null) {
          throw new ConvertError(`Component '${component.key ?? 'MeshRenderer'}' の Materials に、material の参照でない値があります`)
        }
        return material
      })
      renderers.push({ slot, name: cleanName(slot.name), asset, materials })
    }
  }
  return renderers
}

export interface SourceVertex {
  readonly position: Vec3
  readonly normal: Vec3
  readonly tangent: Quat
  readonly uv: readonly [number, number]
}

export interface SourceMesh {
  readonly vertices: readonly SourceVertex[]
  /** submesh ごとの頂点の番号（3 つずつ） */
  readonly submeshes: readonly (readonly number[])[]
}

function readXyz(value: unknown, where: string): Vec3 {
  if (isRecord(value) && typeof value.x === 'number' && typeof value.y === 'number' && typeof value.z === 'number') {
    return [value.x, value.y, value.z]
  }
  throw new ConvertError(`${where} に x・y・z がありません`)
}

/** 移植元の `*.mesh.json` を読む（Resonite の座標のまま）。 */
export function readSourceMesh(contentDir: string, source: string): SourceMesh {
  const file = path.join(contentDir, source)
  const data = readJson(file, 'mesh のファイル')
  if (!isRecord(data) || !Array.isArray(data.vertices) || !Array.isArray(data.submeshes)) {
    throw new ConvertError(`mesh のファイルに vertices・submeshes がありません: ${file}`)
  }
  const vertices = data.vertices.map((vertex: unknown, index: number): SourceVertex => {
    const where = `${file} の vertices[${index}]`
    if (!isRecord(vertex)) throw new ConvertError(`${where} が object ではありません`)
    const tangent = vertex.tangent
    const uv = Array.isArray(vertex.uvs) && isRecord(vertex.uvs[0]) ? vertex.uvs[0].uv : undefined
    if (!isRecord(tangent) || typeof tangent.w !== 'number') throw new ConvertError(`${where} に tangent がありません`)
    if (!isRecord(uv) || typeof uv.x !== 'number' || typeof uv.y !== 'number') {
      throw new ConvertError(`${where} に uvs[0].uv がありません`)
    }
    return {
      position: readXyz(vertex.position, `${where}.position`),
      normal: readXyz(vertex.normal, `${where}.normal`),
      tangent: [...readXyz(tangent, `${where}.tangent`), tangent.w],
      uv: [uv.x, uv.y],
    }
  })
  const submeshes = data.submeshes.map((submesh: unknown, index: number): number[] => {
    const where = `${file} の submeshes[${index}]`
    if (!isRecord(submesh) || submesh.$type !== 'trianglesFlat' || !Array.isArray(submesh.vertexIndices)) {
      throw new ConvertError(`${where} が trianglesFlat ではありません（未対応の形）`)
    }
    const indices: unknown[] = submesh.vertexIndices
    if (indices.length % 3 !== 0) throw new ConvertError(`${where} の vertexIndices が 3 の倍数ではありません`)
    return indices.map((value) => {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= vertices.length) {
        throw new ConvertError(`${where} の vertexIndices に、頂点の範囲を外れた番号があります`)
      }
      return value
    })
  })
  return { vertices, submeshes }
}

function normalize(v: Vec3): Vec3 | null {
  const length = Math.hypot(v[0], v[1], v[2])
  return length < DEGENERATE ? null : [v[0] / length, v[1] / length, v[2] / length]
}

// 法線に直交する単位ベクトル。法線との内積の絶対値が最も小さい座標軸から、法線の成分を引いて正規化する
function perpendicular(normal: Vec3): Vec3 {
  let axis = 0
  if (Math.abs(normal[1]) < Math.abs(normal[axis])) axis = 1
  if (Math.abs(normal[2]) < Math.abs(normal[axis])) axis = 2
  const projection = normal[axis]
  const candidate: Vec3 = [
    (axis === 0 ? 1 : 0) - projection * normal[0],
    (axis === 1 ? 1 : 0) - projection * normal[1],
    (axis === 2 ? 1 : 0) - projection * normal[2],
  ]
  return normalize(candidate) ?? [1, 0, 0]
}

function faceNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 | null {
  const e1: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const e2: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  const cross: Vec3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
  const length = Math.hypot(cross[0], cross[1], cross[2])
  return length < 1e-12 ? null : [cross[0] / length, cross[1] / length, cross[2] / length]
}

interface ConvertedMesh {
  readonly primitives: ScenePrimitive[]
  readonly replacedTangents: number
  readonly replacedNormals: number
}

/** mesh を three.js の座標に変換し、submesh ごとに、使う頂点だけを詰め直した primitive にする。 */
function convertMesh(mesh: SourceMesh, materials: readonly string[], where: string): ConvertedMesh {
  if (mesh.submeshes.length !== materials.length) {
    throw new ConvertError(`${where}: submesh の数（${mesh.submeshes.length}）と Materials の数（${materials.length}）が違います`)
  }
  let replacedTangents = 0
  let replacedNormals = 0
  const primitives = mesh.submeshes.map((sourceIndices, submeshIndex): ScenePrimitive => {
    const remap = new Map<number, number>()
    const used: number[] = []
    const indices = new Uint32Array(sourceIndices.length)
    for (let i = 0; i < sourceIndices.length; i += 3) {
      const triangle = toThreeTriangle([sourceIndices[i], sourceIndices[i + 1], sourceIndices[i + 2]])
      for (let corner = 0; corner < 3; corner++) {
        let index = remap.get(triangle[corner])
        if (index === undefined) {
          index = used.length
          remap.set(triangle[corner], index)
          used.push(triangle[corner])
        }
        indices[i + corner] = index
      }
    }

    const positions = new Float32Array(used.length * 3)
    const normals = new Float32Array(used.length * 3)
    const tangents = new Float32Array(used.length * 4)
    const uvs = new Float32Array(used.length * 2)
    const missingNormals: number[] = []
    used.forEach((sourceIndex, index) => {
      const vertex = mesh.vertices[sourceIndex]
      positions.set(toThreePosition(vertex.position), index * 3)
      const normal = normalize(toThreeDirection(vertex.normal))
      if (normal === null) missingNormals.push(index)
      else normals.set(normal, index * 3)
      uvs.set(toThreeUv(vertex.uv), index * 2)
    })

    // 長さ 0 の法線は、その頂点を使う最初の（退化していない）三角形の面の向きで置き換える
    if (missingNormals.length > 0) {
      const at = (index: number): Vec3 => [positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]]
      for (const index of missingNormals) {
        let replacement: Vec3 = [0, 1, 0]
        for (let i = 0; i < indices.length; i += 3) {
          if (indices[i] !== index && indices[i + 1] !== index && indices[i + 2] !== index) continue
          const face = faceNormal(at(indices[i]), at(indices[i + 1]), at(indices[i + 2]))
          if (face !== null) {
            replacement = face
            break
          }
        }
        normals.set(replacement, index * 3)
        replacedNormals++
      }
    }

    used.forEach((sourceIndex, index) => {
      const tangent = toThreeTangent(mesh.vertices[sourceIndex].tangent)
      const direction = normalize([tangent[0], tangent[1], tangent[2]])
      if (direction === null) {
        // glTF の TANGENT は単位ベクトルでなければならない。UV が縮退した面の長さ 0 の接線を置き換える
        const normal: Vec3 = [normals[index * 3], normals[index * 3 + 1], normals[index * 3 + 2]]
        tangents.set([...perpendicular(normal), 1], index * 4)
        replacedTangents++
      } else {
        tangents.set([...direction, tangent[3] < 0 ? -1 : 1], index * 4)
      }
    })
    return { material: materials[submeshIndex], positions, normals, tangents, uvs, indices }
  })
  return { primitives, replacedTangents, replacedNormals }
}

function threeTrs(trs: Trs): Trs {
  return {
    position: roundVec3(toThreePosition(trs.position)),
    rotation: roundQuat(toThreeQuaternion(trs.rotation)),
    scale: roundVec3(trs.scale),
  }
}

/**
 * bundle の配置（bundle の prototype から作った Slot）を集め、配置データと GLB の中身をまとめる。
 * 対象のすべての配置で renderer の組（mesh・material・相対変換）が同じときだけ成功する。
 */
export function collectBundle(world: World, selection: BundleSelection): BundleScene {
  const fragmentPath = path.join(world.contentDir, selection.bundle, 'fragment.json')
  const fragment = readJson(fragmentPath, 'bundle の宣言（fragment.json）')
  if (!isRecord(fragment) || !isRecord(fragment.prototypes)) {
    throw new ConvertError(`bundle の fragment.json に prototypes がありません: ${fragmentPath}`)
  }
  const ownPrototypes = new Set(Object.keys(fragment.prototypes))
  const fragmentAssets = isRecord(fragment.assets) ? fragment.assets : {}
  const bundleAssets = new Set(Object.keys(fragmentAssets))
  const bundlePrototypes = new Set(bundlePrototypeNames(world.contentDir).keys())

  // 配置: bundle の prototype から作った Slot（文書の順）
  let roots: WorldSlot[] = []
  const visit = (slot: WorldSlot): void => {
    if (slot.prototype !== null && ownPrototypes.has(slot.prototype)) roots.push(slot)
    slot.children.forEach(visit)
  }
  visit(world.root)
  if (roots.length === 0) {
    throw new ConvertError(`bundle '${selection.bundle}' の prototype（${[...ownPrototypes].join(', ')}）を使う配置が、移植元の宣言にありません`)
  }
  if (selection.placements !== undefined && selection.placements.length > 0) {
    const available = new Set(roots.map((root) => cleanId(root.id ?? '')))
    const missing = selection.placements.filter((id) => !available.has(id))
    if (missing.length > 0) {
      throw new ConvertError(`配置 ${missing.map((id) => `'${id}'`).join(', ')} がありません（ある配置: ${[...available].join(', ')}）`)
    }
    const wanted = new Set(selection.placements)
    roots = roots.filter((root) => wanted.has(cleanId(root.id ?? '')))
  }

  // renderer の候補と選別（renderer の名前の完全一致）
  const allRenderers = roots.map((root) => collectRenderers(world, root, bundlePrototypes, bundleAssets))
  const candidates = allRenderers.map((renderers) => renderers.map((renderer) => renderer.name))
  const known = new Set(candidates.flat())
  const include = selection.includeMesh ?? []
  const exclude = selection.excludeMesh ?? []
  const unknown = [...include, ...exclude].filter((name) => !known.has(name))
  if (unknown.length > 0) {
    throw new ConvertError(
      `mesh ${unknown.map((name) => `'${name}'`).join(', ')} が bundle '${selection.bundle}' にありません（ある mesh: ${[...known].join(', ')}）`,
    )
  }
  const selected = allRenderers.map((renderers) =>
    renderers.filter((renderer) => (include.length === 0 || include.includes(renderer.name)) && !exclude.includes(renderer.name)),
  )
  if (selected[0].length === 0) {
    throw new ConvertError(`bundle '${selection.bundle}' から GLB に入れる mesh が 1 つも選ばれていません`)
  }

  // 配置ごとの組（mesh の asset、material の列、配置の root からの相対変換）が同じときだけ、GLB を 1 つにできる
  const relatives = selected.map((renderers, index) =>
    renderers.map((renderer) => {
      try {
        const relative = relativeTrs(roots[index].world, renderer.slot.world)
        return { position: roundVec3(relative.position), rotation: roundQuat(relative.rotation), scale: roundVec3(relative.scale) }
      } catch (error) {
        if (error instanceof ConvertError) throw new ConvertError(`配置 '${cleanId(roots[index].id ?? '')}': ${error.message}`)
        throw error
      }
    }),
  )
  const signature = (index: number): string =>
    JSON.stringify(selected[index].map((renderer, i) => [renderer.asset, renderer.materials, relatives[index][i]]))
  const first = signature(0)
  const different = roots.filter((_, index) => signature(index) !== first).map((root) => cleanId(root.id ?? ''))
  if (different.length > 0) {
    throw new ConvertError(
      `配置 ${different.map((id) => `'${id}'`).join(', ')} は、最初の配置 '${cleanId(roots[0].id ?? '')}' と mesh・material・相対変換の組が違います。` +
        '--placement で配置を分けて、別の --name で出力してください',
    )
  }

  const nodes = selected[0].map((renderer, index): SceneNode => {
    const asset = fragmentAssets[renderer.asset]
    if (!isRecord(asset) || typeof asset.source !== 'string') {
      throw new ConvertError(`bundle '${selection.bundle}' の assets.${renderer.asset} に source がありません`)
    }
    const mesh = convertMesh(readSourceMesh(world.contentDir, asset.source), renderer.materials, `mesh '${renderer.name}'`)
    return { name: renderer.name, relative: threeTrs(relatives[0][index]), meshFile: asset.source, ...mesh }
  })

  return {
    placements: roots.map((root) => collectPlacement(root, bundlePrototypes)),
    nodes,
    meshes: nodes.map((node) => node.name),
    candidates,
    sources: selected.map((renderers) => renderers.map((renderer) => renderer.slot)),
    roots,
  }
}
