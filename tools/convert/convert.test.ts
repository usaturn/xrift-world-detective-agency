// 変換スクリプトのテスト。誤っても例外にならず、別の位置・値のまま出力が進む挙動だけを確かめる。
// 期待値は、四元数の回転の定義（v′ = q v q*）と鏡映から手で求めた幾何の事実で、実装の出力の写しではない。

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import type { Quat, Vec3 } from '../../src/lib/coords.ts'
import type { Placement } from '../../src/lib/placement.ts'
import type { Trs } from './math.ts'
import { rotateVector, transformPoint } from './math.ts'
import type { ScenePrimitive } from './scene.ts'
import { collectBundle } from './scene.ts'
import { loadWorld } from './world.ts'

// fixtures/ を移植元の checkout とみなす（fixtures/content/main.json が入口）。
const fixtureDir = path.join(import.meta.dirname, 'fixtures')

function assertClose(actual: readonly number[], expected: readonly number[], tolerance = 1e-6): void {
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < expected.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= tolerance, `[${i}] ${actual[i]} は ${expected[i]} と一致しない`)
  }
}

function assertHasPoint(points: readonly Vec3[], expected: Vec3): void {
  const found = points.some((point) => Math.hypot(point[0] - expected[0], point[1] - expected[1], point[2] - expected[2]) <= 1e-5)
  assert.ok(found, `点 (${expected.join(', ')}) に一致する頂点が無い`)
}

const add = (...items: readonly Vec3[]): Vec3 =>
  items.reduce<Vec3>((sum, item) => [sum[0] + item[0], sum[1] + item[1], sum[2] + item[2]], [0, 0, 0])
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: Vec3, factor: number): Vec3 => [a[0] * factor, a[1] * factor, a[2] * factor]
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

const vertexAt = (values: Float32Array, index: number): Vec3 => [values[index * 3], values[index * 3 + 1], values[index * 3 + 2]]
const tangentAt = (values: Float32Array, index: number): Quat => [
  values[index * 4],
  values[index * 4 + 1],
  values[index * 4 + 2],
  values[index * 4 + 3],
]
const vertices = (values: Float32Array): Vec3[] => Array.from({ length: values.length / 3 }, (_, index) => vertexAt(values, index))
const triangles = (indices: Uint32Array): [number, number, number][] =>
  Array.from({ length: indices.length / 3 }, (_, index) => [indices[index * 3], indices[index * 3 + 1], indices[index * 3 + 2]])

// 三角形の位置と UV の差から、u・v が増える向き（dP/du・dP/dv）を求める
function uvDerivatives(prim: ScenePrimitive, a: number, b: number, c: number): { dPdu: Vec3; dPdv: Vec3 } {
  const e1 = sub(vertexAt(prim.positions, b), vertexAt(prim.positions, a))
  const e2 = sub(vertexAt(prim.positions, c), vertexAt(prim.positions, a))
  const du1 = prim.uvs[b * 2] - prim.uvs[a * 2]
  const dv1 = prim.uvs[b * 2 + 1] - prim.uvs[a * 2 + 1]
  const du2 = prim.uvs[c * 2] - prim.uvs[a * 2]
  const dv2 = prim.uvs[c * 2 + 1] - prim.uvs[a * 2 + 1]
  const det = du1 * dv2 - du2 * dv1
  return {
    dPdu: scale(sub(scale(e1, dv2), scale(e2, dv1)), 1 / det),
    dPdv: scale(sub(scale(e2, du1), scale(e1, du2)), 1 / det),
  }
}

const placementTrs = (placement: Placement): Trs => ({
  position: placement.position,
  rotation: placement.rotation,
  scale: placement.scale,
})

// 移植元の mesh（Resonite の座標のまま）を読む
function readSourceMesh(sourceDir: string, file: string): { vertices: { position: Vec3 }[] } {
  const data = JSON.parse(fs.readFileSync(path.join(sourceDir, 'content', file), 'utf8')) as {
    vertices: { position: { x: number; y: number; z: number } }[]
  }
  return { vertices: data.vertices.map((vertex) => ({ position: [vertex.position.x, vertex.position.y, vertex.position.z] })) }
}

test('宣言を展開し、入れ子の Slot のワールド変換を合成する', () => {
  const world = loadWorld(fixtureDir)
  // include の merge: 2 つのファイルの children が連結され、どちらの prototype も使える
  assert.ok(world.slots.has('part-root') && world.slots.has('panel-a'))
  const post = world.slots.get('post-a')
  assert.ok(post)
  // 型を保った置き換え: $with に書いた root の変数が、配列のまま position になる（文字列にならない）
  assert.deepEqual(post.node.slot?.position, [0, 0, 2])
  // 入れ子の prototype と文字列への埋め込み: post の中の cap が "${key}-cap" の識別名で作られる
  const cap = world.slots.get('post-a-cap')
  assert.ok(cap)
  assert.equal(cap.prototype, 'cap')
  assert.equal(cap.parent, post)
  // ワールド変換の合成: yard（(10,0,0)、Y 軸まわり 90°）の下で、post のローカル (0,0,2) は (12,0,0)、
  // cap はさらにローカル (1,0,0) で (12,0,−1)
  assertClose(post.world.position, [12, 0, 0])
  assertClose(cap.world.position, [12, 0, -1])
  // $repeat: count 個に複製され、番号が識別名に埋め込まれ、offset は position に番号倍で足される
  assertClose(world.slots.get('row-0')!.world.position, [0, 1, 0])
  assertClose(world.slots.get('row-1')!.world.position, [0, 1, 5])
  // 日本語の名前はそのまま
  assert.equal(world.slots.get('yard')!.name, '中庭')
  // どの prototype から作ったかの記録
  assert.equal(world.slots.get('panel-a')!.prototype, 'panel')
})

test('座標を変換しても、面・鏡映・接線の関係が保たれる', () => {
  const world = loadWorld(fixtureDir)
  const scene = collectBundle(world, { bundle: 'kit/bundles/panel-v1' })
  const placement = scene.placements[0]
  const node = scene.nodes[0]
  const prim = node.primitives[0]
  // renderer の Slot（Resonite のワールド変換を持つ）
  const source = scene.sources[0][0]
  const mesh = readSourceMesh(fixtureDir, 'kit/bundles/panel-v1/mesh_Panel.mesh.json')
  const mirror = (p: Vec3): Vec3 => [p[0], p[1], -p[2]]
  const toWorld = (p: Vec3): Vec3 => transformPoint(placementTrs(placement), transformPoint(node.relative, p))
  // 鏡映: three.js 側で合成した頂点の集まりは、Resonite 側で合成した頂点の Z を反転したものと一致する
  const converted = vertices(prim.positions).map(toWorld)
  assert.equal(converted.length, mesh.vertices.length)
  for (const vertex of mesh.vertices) {
    assertHasPoint(converted, mirror(transformPoint(source.world, vertex.position)))
  }
  for (const [a, b, c] of triangles(prim.indices)) {
    const pa = vertexAt(prim.positions, a)
    const pb = vertexAt(prim.positions, b)
    const pc = vertexAt(prim.positions, c)
    const face = cross(sub(pb, pa), sub(pc, pa))
    // 面: 頂点の順から求めた面の向きが、頂点の法線と同じ側を向く
    assert.ok(dot(face, add(vertexAt(prim.normals, a), vertexAt(prim.normals, b), vertexAt(prim.normals, c))) > 0)
    // 接線: u の増える向きを指し、従法線 (N × T)·w は glTF の v の減る向き（画像の上）を指す
    const { dPdu, dPdv } = uvDerivatives(prim, a, b, c)
    const n = vertexAt(prim.normals, a)
    const t = tangentAt(prim.tangents, a)
    assert.ok(dot([t[0], t[1], t[2]], dPdu) > 0)
    assert.ok(dot(scale(cross(n, [t[0], t[1], t[2]]), t[3]), dPdv) < 0)
  }
  // 当たり判定: 入れ子の Slot の Offset を含む中心と、箱の角が、Resonite 側で合成した位置の鏡映と一致する
  const colliderSlot = world.slots.get('panel-a-collider')!
  const box = placement.colliders[0]
  assert.equal(box.shape, 'box')
  assertClose(box.center, mirror(transformPoint(colliderSlot.world, [0, 0, 0.1])))
  // 箱のローカルの角 (1, 0.5, 0.1) は、鏡映でローカルの (1, 0.5, −0.1) に対応する。
  // 出力の四元数は小数 6 桁に丸めてあり、角までの腕の長さ（約 1.1 m）の分だけ誤差が出るので、許容差を 1e−5 にする
  assertClose(
    add(box.center, rotateVector(box.rotation, [1, 0.5, -0.1])),
    mirror(transformPoint(colliderSlot.world, [1, 0.5, 0.2])),
    1e-5,
  )
})
