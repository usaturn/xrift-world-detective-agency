// 移植元の宣言（ResoLoop schema v1）の展開。
// ResoLoop（usaturn/resoloop）の src/RLoop.Core/ApplyDocumentCompiler.cs の
// LoadMerged・Merge・ExpandValue・ExpandNodeArray・Instantiate・Substitute と同じ規則にしてある。
// 違いは $recipe だけで、UIX のレシピの定義は ResoLoop 本体にしか無いので、展開せず葉として残す。

import fs from 'node:fs'
import path from 'node:path'
import { ConvertError } from './errors.ts'

export interface SourceComponent {
  key?: string
  type?: string
  fields?: Record<string, unknown>
}

export interface SourceNode {
  slot?: Record<string, unknown>
  components?: SourceComponent[]
  children?: SourceNode[]
  [name: string]: unknown
}

export interface SourceAsset {
  kind: string
  source: string
}

export interface ExpandedDocument {
  readonly root: SourceNode
  readonly assets: Readonly<Record<string, SourceAsset>>
  /** 展開で作った node → 元の prototype の名前 */
  readonly prototypeOf: WeakMap<SourceNode, string>
}

type JsonObject = Record<string, unknown>
/** 登録の順を保つ（文字列への埋め込みは、この順に 1 回ずつ置き換える） */
type Variables = ReadonlyMap<string, unknown>

interface Context {
  readonly prototypes: JsonObject
  readonly prototypeOf: WeakMap<SourceNode, string>
}

// 名前ごとに足す（重複は誤り）キーと、配列を連結するキー
const NAMED_ENTRIES = new Set(['prototypes', 'assets', 'cameras', 'parameters', 'variables'])
const CONCATENATED = new Set(['children', 'components', 'tests'])

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function loadMerged(file: string, stack: readonly string[]): JsonObject {
  if (stack.includes(file)) {
    throw new ConvertError(`include が循環しています: ${[...stack, file].join(' -> ')}`)
  }
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    throw new ConvertError(`宣言のファイルがありません: ${file}`)
  }
  let current: unknown
  try {
    current = JSON.parse(text)
  } catch (error) {
    throw new ConvertError(`宣言を JSON として読めません: ${file}: ${error instanceof Error ? error.message : error}`)
  }
  if (!isObject(current)) throw new ConvertError(`宣言の root が object ではありません: ${file}`)

  const include = current.include
  let includes: unknown[]
  if (include === undefined || include === null) includes = []
  else if (typeof include === 'string') includes = [include]
  else if (Array.isArray(include)) includes = include
  else throw new ConvertError(`include はパスかパスの配列でなければなりません: ${file}`)

  const merged: JsonObject = {}
  for (const item of includes) {
    if (typeof item !== 'string') throw new ConvertError(`include はパスかパスの配列でなければなりません: ${file}`)
    // include のパスは、宣言元のファイルからの相対パス
    merge(merged, loadMerged(path.resolve(path.dirname(file), item), [...stack, file]))
  }
  delete current.include
  merge(merged, current)
  return merged
}

function merge(target: JsonObject, source: JsonObject): void {
  for (const [name, value] of Object.entries(source)) {
    if (value === null) {
      target[name] = null
      continue
    }
    const existing = target[name]
    if (isObject(existing) && isObject(value)) {
      if (NAMED_ENTRIES.has(name)) {
        for (const [entry, item] of Object.entries(value)) {
          if (Object.hasOwn(existing, entry)) {
            throw new ConvertError(`複数の宣言が ${name}.${entry} を定義しています`)
          }
          existing[entry] = structuredClone(item)
        }
        continue
      }
      merge(existing, value)
      continue
    }
    if (Array.isArray(existing) && Array.isArray(value) && CONCATENATED.has(name)) {
      for (const item of value) existing.push(structuredClone(item))
      continue
    }
    target[name] = structuredClone(value)
  }
}

function expandValue(node: unknown, variables: Variables, context: Context, where: string): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const item: unknown = node[i]
      if (typeof item === 'string') node[i] = substitute(item, variables, `${where}[${i}]`)
      else if (typeof item === 'object' && item !== null) expandValue(item, variables, context, `${where}[${i}]`)
    }
    return
  }
  if (!isObject(node)) return
  for (const name of Object.keys(node)) {
    const value = node[name]
    // 子は自分の引数と $repeat の範囲を持つので、ここでは置き換えず、expandNodeArray に任せる
    if (name === 'children' && Array.isArray(value)) {
      expandNodeArray(value, variables, context, `${where}.children`)
      continue
    }
    if (typeof value === 'string') node[name] = substitute(value, variables, `${where}.${name}`)
    else if (typeof value === 'object' && value !== null) expandValue(value, variables, context, `${where}.${name}`)
  }
}

function expandNodeArray(array: unknown[], variables: Variables, context: Context, where: string): void {
  const output: JsonObject[] = []
  for (let i = 0; i < array.length; i++) {
    const source: unknown = array[i]
    if (!isObject(source)) throw new ConvertError(`${where}[${i}] は object でなければなりません`)

    let repeat: JsonObject | null = null
    if (isObject(source.$repeat)) {
      repeat = structuredClone(source.$repeat)
      substituteTree(repeat, variables, `${where}[${i}].$repeat`)
    }
    const count = repeat?.count ?? 1
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
      throw new ConvertError(`${where}[${i}].$repeat.count は 0 以上の整数でなければなりません`)
    }
    const variable = typeof repeat?.as === 'string' ? repeat.as : 'index'
    let offset: number[] | null = null
    if (Array.isArray(repeat?.offset)) {
      offset = repeat.offset.map((item: unknown) => (typeof item === 'number' ? item : 0))
      if (offset.length !== 3) throw new ConvertError(`${where}[${i}].$repeat.offset は数 3 つでなければなりません`)
    }

    for (let index = 0; index < count; index++) {
      const scoped = new Map(variables)
      scoped.set(variable, index)
      const node = instantiate(source, scoped, context, `${where}[${i}]`)
      delete node.$repeat
      if (offset !== null && isObject(node.slot)) {
        // offset は、複製した Slot の position（親の座標での位置）に番号倍で足す
        const position: unknown[] = Array.isArray(node.slot.position) ? node.slot.position : [0, 0, 0]
        while (position.length < 3) position.push(0)
        for (let axis = 0; axis < 3; axis++) {
          const base: unknown = position[axis]
          position[axis] = (typeof base === 'number' ? base : 0) + offset[axis] * index
        }
        node.slot.position = position
      }
      expandValue(node, scoped, context, `${where}[${i}:${index}]`)
      output.push(node)
    }
  }
  array.length = 0
  array.push(...output)
}

function instantiate(source: JsonObject, variables: Variables, context: Context, where: string): JsonObject {
  // $recipe は展開しない。子を足さない葉として残す（$with の中身は後の expandValue が置き換える）
  if (Object.hasOwn(source, '$recipe')) return structuredClone(source)

  const name =
    typeof source.$prototype === 'string'
      ? source.$prototype
      : typeof source.$instance === 'string'
        ? source.$instance
        : null
  if (name === null) return structuredClone(source)

  const prototype = Object.hasOwn(context.prototypes, name) ? context.prototypes[name] : undefined
  if (!isObject(prototype)) throw new ConvertError(`${where} が未知の prototype '${name}' を参照しています`)

  // $with の値は置き換えずにそのまま重ねる。値に残った外側の変数は、この後の expandValue で置き換わる
  const scoped = new Map(variables)
  if (isObject(source.$with)) {
    for (const [key, value] of Object.entries(source.$with)) scoped.set(key, structuredClone(value))
  }
  const instance = structuredClone(prototype)
  const overrides = structuredClone(source)
  delete overrides.$prototype
  delete overrides.$instance
  delete overrides.$with
  merge(instance, overrides)
  substituteTree(instance, scoped, where)
  context.prototypeOf.set(instance, name)
  return instance
}

function substituteTree(node: unknown, variables: Variables, where: string): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const item: unknown = node[i]
      if (typeof item === 'string') node[i] = substitute(item, variables, where)
      else substituteTree(item, variables, where)
    }
    return
  }
  if (!isObject(node)) return
  for (const name of Object.keys(node)) {
    const value = node[name]
    if (typeof value === 'string') node[name] = substitute(value, variables, where)
    else substituteTree(value, variables, where)
  }
}

function substitute(text: string, variables: Variables, where: string): unknown {
  // 文字列全体が ${name} 1 つなら、型（数・配列・object）を保ったまま置き換える
  if (text.startsWith('${') && text.endsWith('}') && text.split('$').length === 2) {
    const name = text.slice(2, -1)
    if (!variables.has(name)) throw new ConvertError(`${where} が未定義の変数 '${name}' を参照しています`)
    return structuredClone(variables.get(name))
  }
  let result = text
  for (const [name, value] of variables) {
    const token = '${' + name + '}'
    if (!result.includes(token)) continue
    const replacement =
      value === null || value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value)
    result = result.replaceAll(token, replacement)
  }
  if (result.includes('${')) throw new ConvertError(`${where} に未定義の変数が残っています: '${result}'`)
  return result
}

function readAssets(value: unknown): Record<string, SourceAsset> {
  const assets: Record<string, SourceAsset> = {}
  if (!isObject(value)) return assets
  for (const [name, item] of Object.entries(value)) {
    if (!isObject(item) || typeof item.kind !== 'string' || typeof item.source !== 'string') {
      throw new ConvertError(`assets.${name} に kind と source がありません`)
    }
    assets[name] = { kind: item.kind, source: item.source }
  }
  return assets
}

/** 入口の宣言（content/main.json）と include を読み、prototype・変数・$repeat を展開する。 */
export function expandDocument(mainPath: string): ExpandedDocument {
  const root = loadMerged(path.resolve(mainPath), [])

  const variables = new Map<string, unknown>()
  for (const label of ['parameters', 'variables']) {
    const source = root[label]
    if (!isObject(source)) continue
    for (const [name, value] of Object.entries(source)) {
      if (variables.has(name)) throw new ConvertError(`${label} の '${name}' は既に宣言されています`)
      variables.set(name, structuredClone(value))
    }
  }
  const context: Context = {
    prototypes: isObject(root.prototypes) ? root.prototypes : {},
    prototypeOf: new WeakMap(),
  }
  for (const name of ['include', 'parameters', 'variables', 'prototypes', 'limits']) delete root[name]

  expandValue(root, variables, context, '$')
  return { root, assets: readAssets(root.assets), prototypeOf: context.prototypeOf }
}
