// 変換スクリプトのテスト。誤っても例外にならず、別の位置・値のまま出力が進む挙動だけを確かめる。
// 期待値は、四元数の回転の定義（v′ = q v q*）と鏡映から手で求めた幾何の事実で、実装の出力の写しではない。

import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { loadWorld } from './world.ts'

// fixtures/ を移植元の checkout とみなす（fixtures/content/main.json が入口）。
const fixtureDir = path.join(import.meta.dirname, 'fixtures')

function assertClose(actual: readonly number[], expected: readonly number[]): void {
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < expected.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= 1e-6, `[${i}] ${actual[i]} は ${expected[i]} と一致しない`)
  }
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
