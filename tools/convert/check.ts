// 変換の出力（GLB と配置データ）を移植元と突き合わせる。確認の項目と基準は docs/porting.md の「向きの確認」。
// 期待値は、移植元のワールド変換で置いた頂点に Z の反転だけを当てて作る（四元数の変換式も、配置からの相対変換も使わない）。

import fs from 'node:fs'
import path from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { EXTMeshoptCompression, KHRMaterialsEmissiveStrength, KHRMeshQuantization } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import type { AreaName } from '../../src/lib/areas.ts'
import type { Quat, Vec3 } from '../../src/lib/coords.ts'
import { toThreePosition, toThreeUv } from '../../src/lib/coords.ts'
import type { ColliderShape, Placement, PlacementFile } from '../../src/lib/placement.ts'
import { parsePlacementFile } from '../../src/lib/placement.ts'
import { ConvertError } from './errors.ts'
import type { Trs } from './math.ts'
import { rotateVector, transformPoint } from './math.ts'
import { defaultOutPublic, defaultOutSrc } from './output.ts'
import type { BundleScene } from './scene.ts'
import { collectBundle, collectSlots, readSourceMesh } from './scene.ts'
import type { World } from './world.ts'
import { loadWorld } from './world.ts'

export interface CheckReport {
  readonly passed: boolean
  /** 標準出力に書く行 */
  readonly lines: readonly string[]
  /** 標準エラー出力に書く行（不合格の理由） */
  readonly errors: readonly string[]
}

export interface CheckOptions {
  readonly source: string
  readonly area: AreaName
  readonly name: string
  readonly outPublic?: string
  readonly outSrc?: string
}

// 判定の基準（固定値）
const FACE_MARGIN = 0.01 // 面の向きが合う三角形の割合が、移植元の mesh の割合からこれを超えて下がったら不合格
const DEGENERATE_AREA = 1e-12 // これより小さい面積（m²）の三角形は、面の向きの集計から除く
const POSITION_TOLERANCE = 0.01 // 頂点の対応の位置の許容差（m）
const UV_TOLERANCE = 0.002 // 頂点の対応の UV の許容差（各成分）
const MAX_SAMPLES = 20000 // renderer 1 つで調べる移植元の頂点の上限
const DISTINCT_RATIO = 0.99 // 誤った向きの仮説の対応の割合がこれ未満なら「判別できる」

type Uv = readonly [number, number]

interface GlbPrimitive {
  /** GLB の scene の座標（node のワールド行列を当てたもの） */
  readonly positions: Vec3[]
  readonly normals: Vec3[]
  readonly uvs: Uv[]
  readonly indices: number[]
}

interface GlbNode {
  readonly name: string
  readonly primitives: GlbPrimitive[]
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function percent(count: number, total: number): string {
  return total === 0 ? '対象なし' : `${((count / total) * 100).toFixed(2)}%`
}

function fmt(v: readonly number[], digits = 3): string {
  return `(${v.map((value) => value.toFixed(digits)).join(', ')})`
}

function names(list: readonly string[]): string {
  return list.length === 0 ? '（なし）' : list.join(', ')
}

/** GLB を読み、scene の直下の node ごとに、node のワールド行列を当てた頂点を返す。 */
async function readGlb(file: string): Promise<GlbNode[]> {
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(fs.readFileSync(file))
  } catch {
    throw new ConvertError(`GLB がありません: ${file}`)
  }
  await MeshoptDecoder.ready
  const io = new NodeIO()
    .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression, KHRMaterialsEmissiveStrength])
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
  const root = (await io.readBinary(bytes)).getRoot()
  const scene = root.getDefaultScene() ?? root.listScenes()[0]
  if (scene === undefined) throw new ConvertError(`GLB に scene がありません: ${file}`)

  return scene.listChildren().map((node): GlbNode => {
    // 量子化は、頂点を整数にしたときの拡大率とずれを node の変換に入れる。node の行列をそのまま使う
    const m = node.getWorldMatrix()
    const point = (p: number[]): Vec3 => [
      m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
      m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
      m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    ]
    // 法線は、行列の線形の部分の余因子行列で写す（拡大率が軸ごとに違っても、面に垂直なまま）
    const rows: Vec3[] = [
      [m[0], m[4], m[8]],
      [m[1], m[5], m[9]],
      [m[2], m[6], m[10]],
    ]
    const cofactor: Vec3[] = [cross(rows[1], rows[2]), cross(rows[2], rows[0]), cross(rows[0], rows[1])]
    const direction = (n: number[]): Vec3 => {
      const v: Vec3 = [n[0], n[1], n[2]]
      return [dot(cofactor[0], v), dot(cofactor[1], v), dot(cofactor[2], v)]
    }
    const where = `GLB の node '${node.getName()}'`
    const primitives = (node.getMesh()?.listPrimitives() ?? []).map((primitive): GlbPrimitive => {
      const position = primitive.getAttribute('POSITION')
      const normal = primitive.getAttribute('NORMAL')
      const uv = primitive.getAttribute('TEXCOORD_0')
      const index = primitive.getIndices()
      if (position === null || normal === null || uv === null || index === null) {
        throw new ConvertError(`${where} に POSITION・NORMAL・TEXCOORD_0・index のどれかがありません: ${file}`)
      }
      const count = position.getCount()
      const positions: Vec3[] = []
      const normals: Vec3[] = []
      const uvs: Uv[] = []
      for (let i = 0; i < count; i++) {
        positions.push(point(position.getElement(i, [])))
        normals.push(direction(normal.getElement(i, [])))
        const t = uv.getElement(i, [])
        uvs.push([t[0], t[1]])
      }
      const indices: number[] = []
      for (let i = 0; i < index.getCount(); i++) indices.push(index.getScalar(i))
      return { positions, normals, uvs, indices }
    })
    return { name: node.getName(), primitives }
  })
}

function countByName(list: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const name of list) counts.set(name, (counts.get(name) ?? 0) + 1)
  return counts
}

/** 名前ごとの個数の違い。同じなら空 */
function differences(expected: readonly string[], actual: readonly string[]): { missing: string[]; extra: string[] } {
  const want = countByName(expected)
  const have = countByName(actual)
  const missing: string[] = []
  const extra: string[] = []
  for (const [name, count] of want) for (let i = have.get(name) ?? 0; i < count; i++) missing.push(name)
  for (const [name, count] of have) for (let i = want.get(name) ?? 0; i < count; i++) extra.push(name)
  return { missing, extra }
}

// 1 cm の格子に頂点を入れ、近くの 27 個のマスだけを調べる
class VertexGrid {
  private readonly cells = new Map<string, number[]>()
  private readonly positions: readonly Vec3[]
  private readonly uvs: readonly Uv[]

  constructor(positions: readonly Vec3[], uvs: readonly Uv[]) {
    this.positions = positions
    this.uvs = uvs
    positions.forEach((position, index) => {
      const id = VertexGrid.cell(position).join(',')
      const cell = this.cells.get(id)
      if (cell === undefined) this.cells.set(id, [index])
      else cell.push(index)
    })
  }

  private static cell(position: Vec3): [number, number, number] {
    return [
      Math.floor(position[0] / POSITION_TOLERANCE),
      Math.floor(position[1] / POSITION_TOLERANCE),
      Math.floor(position[2] / POSITION_TOLERANCE),
    ]
  }

  /** 位置が許容差以内で、UV の差が各成分とも許容差以内の頂点があるか */
  has(position: Vec3, uv: Uv): boolean {
    const [cx, cy, cz] = VertexGrid.cell(position)
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (let z = cz - 1; z <= cz + 1; z++) {
          for (const index of this.cells.get(`${x},${y},${z}`) ?? []) {
            const p = this.positions[index]
            if (Math.hypot(p[0] - position[0], p[1] - position[1], p[2] - position[2]) > POSITION_TOLERANCE) continue
            const t = this.uvs[index]
            if (Math.abs(t[0] - uv[0]) <= UV_TOLERANCE && Math.abs(t[1] - uv[1]) <= UV_TOLERANCE) return true
          }
        }
      }
    }
    return false
  }
}

interface Bounds {
  min: Vec3
  max: Vec3
}

function emptyBounds(): Bounds {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
}

function extend(bounds: Bounds, p: Vec3): void {
  bounds.min = [Math.min(bounds.min[0], p[0]), Math.min(bounds.min[1], p[1]), Math.min(bounds.min[2], p[2])]
  bounds.max = [Math.max(bounds.max[0], p[0]), Math.max(bounds.max[1], p[1]), Math.max(bounds.max[2], p[2])]
}

function center(bounds: Bounds): Vec3 {
  return [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2]
}

function centroid(points: readonly Vec3[]): Vec3 | null {
  if (points.length === 0) return null
  const sum: [number, number, number] = [0, 0, 0]
  for (const p of points) {
    sum[0] += p[0]
    sum[1] += p[1]
    sum[2] += p[2]
  }
  return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length]
}

// 当たり判定を囲む箱の 8 つの角（円柱は、外接する箱で代える）
function colliderCorners(collider: ColliderShape): Vec3[] {
  const half: Vec3 =
    collider.shape === 'box'
      ? [collider.size[0] / 2, collider.size[1] / 2, collider.size[2] / 2]
      : [collider.radius, collider.height / 2, collider.radius]
  const corners: Vec3[] = []
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const offset = rotateVector(collider.rotation, [sx * half[0], sy * half[1], sz * half[2]])
        corners.push([collider.center[0] + offset[0], collider.center[1] + offset[1], collider.center[2] + offset[2]])
      }
    }
  }
  return corners
}

function tally(placement: Placement): { box: number; cylinder: number; seat: number } {
  return {
    box: placement.colliders.filter((collider) => collider.shape === 'box').length,
    cylinder: placement.colliders.filter((collider) => collider.shape === 'cylinder').length,
    seat: placement.seats.length,
  }
}

/** 5. 件数。出力の配置と、移植元から数え直した配置を比べる。 */
function checkCounts(file: PlacementFile, recount: readonly Placement[], lines: string[], errors: string[]): boolean {
  lines.push('5. 件数（当たり判定・座席。移植元から数え直した件数と比べる）:')
  let passed = true
  const outputIds = file.placements.map((placement) => placement.id)
  const sourceIds = recount.map((placement) => placement.id)
  if (outputIds.length !== sourceIds.length || outputIds.some((id, index) => id !== sourceIds[index])) {
    passed = false
    errors.push(`配置の並びが移植元と違います。出力: [${names(outputIds)}]、移植元: [${names(sourceIds)}]`)
  }
  const describe = (t: { box: number; cylinder: number; seat: number }): string => `箱 ${t.box}、円柱 ${t.cylinder}、座席 ${t.seat}`
  for (const placement of file.placements) {
    const actual = tally(placement)
    const source = recount.find((candidate) => candidate.id === placement.id)
    if (source === undefined) {
      lines.push(`  配置 ${placement.id}: ${describe(actual)}（移植元に同じ id の配置がない）`)
      continue
    }
    const expected = tally(source)
    const same = actual.box === expected.box && actual.cylinder === expected.cylinder && actual.seat === expected.seat
    lines.push(`  配置 ${placement.id}: ${describe(actual)}（移植元: ${describe(expected)}）→ ${same ? '一致' : '不一致'}`)
    if (!same) {
      passed = false
      errors.push(`配置 '${placement.id}' の件数が移植元と違います。出力: ${describe(actual)}、移植元: ${describe(expected)}`)
    }
  }
  return passed
}

/** 6. renderer の集合。一致したら、scene.nodes と同じ並びの GLB の node を返す。 */
function checkRenderers(
  file: PlacementFile,
  scene: BundleScene,
  glb: readonly GlbNode[],
  lines: string[],
  errors: string[],
): GlbNode[] | null {
  lines.push('6. renderer の集合（移植元の候補に、記録した指定を当てたもの）:')
  scene.placements.forEach((placement, index) => {
    const candidates = scene.candidates[index]
    const kept = countByName(scene.meshes)
    const excluded = candidates.filter((name) => {
      const left = kept.get(name) ?? 0
      if (left > 0) kept.set(name, left - 1)
      return left === 0
    })
    lines.push(`  配置 ${placement.id}: 候補 [${names(candidates)}]、除いた renderer [${names(excluded)}]`)
  })
  const glbNames = glb.map((node) => node.name)
  lines.push(`  GLB の node: [${names(glbNames)}]`)

  let same = true
  for (const [label, actual] of [
    ['配置データの source.meshes', file.source.meshes],
    ['GLB の node', glbNames],
  ] as const) {
    const { missing, extra } = differences(scene.meshes, actual)
    if (missing.length === 0 && extra.length === 0) continue
    same = false
    errors.push(
      `${label} が、移植元から数え直した renderer の集合 [${names(scene.meshes)}] と違います。` +
        `足りない名前: [${names(missing)}]、余分な名前: [${names(extra)}]`,
    )
  }
  if (!same) {
    lines.push('  → 不一致（頂点の照合には進まない）')
    return null
  }
  lines.push('  → 一致')
  // 同じ名前が複数あるときは、出てきた順に対応させる
  const unused = [...glb]
  return scene.meshes.map((name) => unused.splice(unused.findIndex((node) => node.name === name), 1)[0])
}

/** 1. 面の向き。 */
function checkFaces(world: World, scene: BundleScene, glb: readonly GlbNode[], lines: string[], errors: string[]): boolean {
  let total = 0
  let positive = 0
  let degenerate = 0
  for (const node of glb) {
    for (const primitive of node.primitives) {
      for (let i = 0; i < primitive.indices.length; i += 3) {
        const [a, b, c] = [primitive.indices[i], primitive.indices[i + 1], primitive.indices[i + 2]]
        const face = cross(sub(primitive.positions[b], primitive.positions[a]), sub(primitive.positions[c], primitive.positions[a]))
        if (Math.hypot(face[0], face[1], face[2]) / 2 < DEGENERATE_AREA) {
          degenerate++
          continue
        }
        const na = primitive.normals[a]
        const nb = primitive.normals[b]
        const nc = primitive.normals[c]
        total++
        if (dot(face, [na[0] + nb[0] + nc[0], na[1] + nb[1] + nc[1], na[2] + nb[2] + nc[2]]) > 0) positive++
      }
    }
  }
  // 比べる相手: 移植元の mesh（Resonite の座標）での同じ量
  let sourceTotal = 0
  let sourcePositive = 0
  for (const node of scene.nodes) {
    const mesh = readSourceMesh(world.contentDir, node.meshFile)
    for (const indices of mesh.submeshes) {
      for (let i = 0; i < indices.length; i += 3) {
        const [a, b, c] = [mesh.vertices[indices[i]], mesh.vertices[indices[i + 1]], mesh.vertices[indices[i + 2]]]
        const face = cross(sub(b.position, a.position), sub(c.position, a.position))
        if (Math.hypot(face[0], face[1], face[2]) / 2 < DEGENERATE_AREA) continue
        sourceTotal++
        const sum: Vec3 = [
          a.normal[0] + b.normal[0] + c.normal[0],
          a.normal[1] + b.normal[1] + c.normal[1],
          a.normal[2] + b.normal[2] + c.normal[2],
        ]
        if (dot(face, sum) > 0) sourcePositive++
      }
    }
  }
  // 移植元の mesh にも、面の向きと法線が合わない三角形がある。変換がそれを増やしていないことを確かめる
  const passed = total > 0 && sourceTotal > 0 && positive / total >= sourcePositive / sourceTotal - FACE_MARGIN
  lines.push(
    `1. 面の向き（(b − a) × (c − a) と頂点の法線の和の内積が正の三角形の割合）: 変換後 ${percent(positive, total)}` +
      `（${positive} / ${total}。面積が 1e-12 m² 未満の ${degenerate} 面を除く）、移植元 ${percent(sourcePositive, sourceTotal)}` +
      ` → ${passed ? '合格' : '不合格'}（基準: 移植元の割合 − ${FACE_MARGIN * 100} ポイント以上）`,
  )
  if (!passed) {
    errors.push(
      `面の向きが合う三角形の割合が、移植元（${percent(sourcePositive, sourceTotal)}）より ${FACE_MARGIN * 100} ポイントを超えて低いです: ` +
        percent(positive, total),
    )
  }
  return passed
}

interface Hypothesis {
  readonly label: string
  readonly map: (p: Vec3, c: Vec3) => Vec3
}

// 誤った向きの仮説（three.js のワールド座標。配置の GLB の境界箱の中央 c を軸にする）
const HYPOTHESES: readonly Hypothesis[] = [
  { label: 'X の反転', map: (p, c) => [2 * c[0] - p[0], p[1], p[2]] },
  { label: 'Z の反転', map: (p, c) => [p[0], p[1], 2 * c[2] - p[2]] },
  { label: 'Y 軸まわりの 180° の回転', map: (p, c) => [2 * c[0] - p[0], p[1], 2 * c[2] - p[2]] },
]

function verdict(matched: number, total: number): string {
  if (total === 0) return '対象なし'
  if (matched === total) return '対称のため判別できない'
  return matched / total >= DISTINCT_RATIO ? '差が小さい' : '判別できる'
}

function inverseRotate(rotation: Quat, v: Vec3): Vec3 {
  return rotateVector([-rotation[0], -rotation[1], -rotation[2], rotation[3]], v)
}

/** 2〜4. 頂点の対応、誤った向きの仮説、当たり判定との中心の差、±Z 側の重心。 */
function checkVertices(
  world: World,
  file: PlacementFile,
  scene: BundleScene,
  glb: readonly GlbNode[],
  lines: string[],
  errors: string[],
): boolean {
  const meshes = scene.nodes.map((node) => readSourceMesh(world.contentDir, node.meshFile))
  let passed = true
  const matchLines: string[] = []
  const hypothesisLines: string[] = []
  const centerLines: string[] = []
  const sideLines: string[] = []

  file.placements.forEach((placement, p) => {
    const trs: Trs = { position: placement.position, rotation: placement.rotation, scale: placement.scale }
    // GLB の頂点を、配置の変換で three.js のワールド座標に置く
    const bounds = emptyBounds()
    const grids = glb.map((node) => {
      const positions: Vec3[] = []
      const uvs: Uv[] = []
      for (const primitive of node.primitives) {
        for (let i = 0; i < primitive.positions.length; i++) {
          const position = transformPoint(trs, primitive.positions[i])
          extend(bounds, position)
          positions.push(position)
          uvs.push(primitive.uvs[i])
        }
      }
      return new VertexGrid(positions, uvs)
    })
    const middle = center(bounds)

    // 期待値: 移植元のワールド変換で置いた頂点に、Z の反転だけを当てた点と、UV の (u, 1 − v)
    const renderers = scene.sources[p]
    const root = scene.roots[p].world
    const expected = meshes.map((mesh, r) => {
      const step = Math.max(1, Math.ceil(mesh.vertices.length / MAX_SAMPLES))
      const samples: { position: Vec3; uv: Uv; source: Vec3 }[] = []
      for (let i = 0; i < mesh.vertices.length; i += step) {
        const source = transformPoint(renderers[r].world, mesh.vertices[i].position)
        samples.push({ position: toThreePosition(source), uv: toThreeUv(mesh.vertices[i].uv), source })
      }
      return samples
    })

    // 2. 頂点の対応
    const perRenderer = expected.map((samples, r) => samples.filter((sample) => !grids[r].has(sample.position, sample.uv)).length)
    const checked = expected.reduce((sum, samples) => sum + samples.length, 0)
    const unmatched = perRenderer.reduce((sum, count) => sum + count, 0)
    matchLines.push(`  配置 ${placement.id}: 調べた頂点 ${checked}、対応なし ${unmatched} → ${unmatched === 0 ? '合格' : '不合格'}`)
    expected.forEach((samples, r) => {
      matchLines.push(`    ${scene.meshes[r]}: ${samples.length} 個中、対応なし ${perRenderer[r]}`)
    })
    if (unmatched > 0) {
      passed = false
      errors.push(`配置 '${placement.id}' で、移植元の頂点 ${checked} 個のうち ${unmatched} 個に対応する GLB の頂点がありません`)
    }

    // 2 の続き: 誤った向きの仮説（終了コードに入れない）
    hypothesisLines.push(`  配置 ${placement.id}（GLB の境界箱の中央 ${fmt(middle)}）:`)
    for (const hypothesis of HYPOTHESES) {
      const counts = expected.map(
        (samples, r) => samples.filter((sample) => grids[r].has(hypothesis.map(sample.position, middle), sample.uv)).length,
      )
      const matched = counts.reduce((sum, count) => sum + count, 0)
      const detail = expected.map((samples, r) => `${scene.meshes[r]} ${percent(counts[r], samples.length)}`).join('、')
      hypothesisLines.push(`    ${hypothesis.label}: 対応 ${percent(matched, checked)} → ${verdict(matched, checked)}（${detail}）`)
    }

    // 3. GLB の範囲の中心と、当たり判定すべてを合わせた範囲の中心の差（X・Z）
    if (placement.colliders.length === 0) {
      centerLines.push(`  配置 ${placement.id}: 対象外（当たり判定なし）`)
    } else {
      const colliderBounds = emptyBounds()
      for (const collider of placement.colliders) for (const corner of colliderCorners(collider)) extend(colliderBounds, corner)
      const colliderMiddle = center(colliderBounds)
      const difference = Math.hypot(middle[0] - colliderMiddle[0], middle[2] - colliderMiddle[2])
      centerLines.push(
        `  配置 ${placement.id}: GLB の範囲の中心 (X, Z) = ${fmt([middle[0], middle[2]])}、` +
          `当たり判定の範囲の中心 (X, Z) = ${fmt([colliderMiddle[0], colliderMiddle[2]])}、差 ${difference.toFixed(3)} m`,
      )
    }

    // 4. 移植元の配置の root の座標で、範囲の中心より +Z 側・−Z 側にある頂点の重心（three.js のワールド座標）
    const local = expected.flat().map((sample) => {
      const moved = inverseRotate(root.rotation, sub(sample.source, root.position))
      return { z: moved[2] / root.scale[2], position: sample.position }
    })
    let minZ = Infinity
    let maxZ = -Infinity
    for (const vertex of local) {
      minZ = Math.min(minZ, vertex.z)
      maxZ = Math.max(maxZ, vertex.z)
    }
    const middleZ = (minZ + maxZ) / 2
    const plus = centroid(local.filter((vertex) => vertex.z > middleZ).map((vertex) => vertex.position))
    const minus = centroid(local.filter((vertex) => vertex.z < middleZ).map((vertex) => vertex.position))
    const side = (value: Vec3 | null): string =>
      value === null ? '頂点なし' : `${fmt(value)}（範囲の中心から Z に ${(value[2] - middle[2]).toFixed(3)} m）`
    sideLines.push(
      `  配置 ${placement.id}: 範囲の中心 ${fmt(middle)}、移植元で +Z 側の重心 ${side(plus)}、移植元で −Z 側の重心 ${side(minus)}`,
    )
  })

  lines.push(
    `2. 頂点の対応（移植元の頂点に Z の反転だけを当てた点から ${POSITION_TOLERANCE} m 以内・UV の差 ${UV_TOLERANCE} 以内の GLB の頂点。` +
      `renderer 1 つにつき最大 ${MAX_SAMPLES} 個）:`,
    ...matchLines,
    `  誤った向きの仮説の対応の割合（終了コードに入れない。${DISTINCT_RATIO * 100}% 未満を「判別できる」とする）:`,
    ...hypothesisLines.map((line) => `  ${line}`),
    '3. GLB の範囲の中心と、当たり判定すべてを合わせた範囲の中心の差（終了コードに入れない）:',
    ...centerLines,
    '4. 向き（移植元の配置の座標で、範囲の中心より +Z 側・−Z 側にある頂点の重心。three.js のワールド座標。終了コードに入れない）:',
    ...sideLines,
  )
  return passed
}

/**
 * 出力済みの GLB と配置データを移植元と突き合わせる。
 * 不合格にするのは、版の食い違い、renderer の集合の不一致、面の向きの割合が基準未満、
 * 対応の無い頂点、当たり判定・座席の件数の不一致だけ。
 */
export async function checkOutput(options: CheckOptions): Promise<CheckReport> {
  const lines: string[] = []
  const errors: string[] = []
  const report = (passed: boolean): CheckReport => {
    lines.push(`結果: ${passed ? '合格' : '不合格'}`)
    return { passed, lines, errors }
  }

  const placementsPath = path.join(options.outSrc ?? defaultOutSrc(options.area), `${options.name}.json`)
  let file: PlacementFile
  try {
    file = parsePlacementFile(JSON.parse(fs.readFileSync(placementsPath, 'utf8')))
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new ConvertError(`配置データがありません: ${placementsPath}`)
    }
    throw new ConvertError(`配置データを読めません: ${placementsPath}: ${error instanceof Error ? error.message : error}`)
  }
  if (file.area !== options.area) {
    throw new ConvertError(`配置データの area（${file.area}）が --area（${options.area}）と違います: ${placementsPath}`)
  }
  const world = loadWorld(options.source)
  lines.push(`check: ${placementsPath}`)

  // 版の照合。別の版と比べた結果を合格にしない
  if (file.source.revision === null) {
    lines.push('版の照合なし（配置データに移植元の commit の記録がない）')
  } else if (world.revision === null) {
    errors.push(`移植元の版を照合できません。配置データ: ${file.source.revision}、--source の checkout: commit を取れない`)
    return report(false)
  } else if (world.revision !== file.source.revision) {
    errors.push(`移植元の版が違います。配置データ: ${file.source.revision}、--source の checkout: ${world.revision}`)
    return report(false)
  } else {
    lines.push(`移植元の版: ${world.revision}（配置データの記録と一致）`)
  }

  // slots の出力は、件数の照合だけを行う
  if (file.model === null) {
    if (file.source.slot === null) throw new ConvertError(`配置データに model も source.slot もありません: ${placementsPath}`)
    return report(checkCounts(file, collectSlots(world, file.source.slot), lines, errors))
  }
  if (file.source.bundle === null) throw new ConvertError(`配置データに source.bundle がありません: ${placementsPath}`)

  // 移植元から数え直す。renderer は、出力に入った一覧（source.meshes）ではなく、記録した指定で選び直す
  const scene = collectBundle(world, {
    bundle: file.source.bundle,
    includeMesh: file.source.includeMeshes,
    excludeMesh: file.source.excludeMeshes,
    placements: file.source.placements,
  })
  const glbPath = path.join(options.outPublic ?? defaultOutPublic(options.area), file.model)
  const glb = await readGlb(glbPath)
  lines.push(`GLB: ${glbPath}（${fs.statSync(glbPath).size} バイト）`)

  const ordered = checkRenderers(file, scene, glb, lines, errors)
  if (ordered === null) return report(false)

  // 配置の並びが違うと、配置ごとの照合の相手を決められないので、件数の照合（並びの違いを報告する）だけを行う
  const aligned =
    file.placements.length === scene.placements.length &&
    file.placements.every((placement, index) => placement.id === scene.placements[index].id)
  if (!aligned) {
    checkCounts(file, scene.placements, lines, errors)
    return report(false)
  }
  // 1・2・5 は独立に判定し、どれかが不合格でも残りの結果を出力する
  const faces = checkFaces(world, scene, ordered, lines, errors)
  const vertices = checkVertices(world, file, scene, ordered, lines, errors)
  const counts = checkCounts(file, scene.placements, lines, errors)
  return report(faces && vertices && counts)
}
