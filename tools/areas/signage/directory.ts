import fs from 'node:fs'
import path from 'node:path'

export type Rgb = [number, number, number]
export type Align = 'Left' | 'Right' | 'Center'

interface TextStyle {
  readonly x: number
  readonly size: number
  readonly color: Rgb
  readonly align: Align
}

interface Label extends TextStyle {
  readonly text: string
}

export interface DirectoryLayout {
  readonly canvas: [number, number]
  readonly background: Rgb
  readonly ruleLeft: number
  readonly ruleRight: number
  readonly rules: readonly { bottom: number; top: number; color: Rgb }[]
  readonly heading: Label & { readonly y: number }
  readonly rows: readonly { y: number; office: Label; floor: Label }[]
  readonly officeName: string
  readonly band: { readonly width: number; readonly height: number; readonly size: number; readonly color: Rgb }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// 型の違い・欠落を、移植元ファイル内の位置と一緒に報告する。
class JsonValue {
  readonly value: unknown
  readonly where: string

  constructor(value: unknown, where: string) {
    this.value = value
    this.where = where
  }

  fail(reason: string): never {
    throw new Error(`${this.where}: ${reason}`)
  }

  object(): Record<string, unknown> {
    if (!isObject(this.value)) this.fail('オブジェクトが必要です')
    return this.value
  }

  field(name: string): JsonValue {
    return new JsonValue(this.object()[name], `${this.where}.${name}`)
  }

  array(length?: number): JsonValue[] {
    if (!Array.isArray(this.value)) this.fail('配列が必要です')
    if (length !== undefined && this.value.length !== length) this.fail(`要素が ${length} 件必要です`)
    return this.value.map((value, index) => new JsonValue(value, `${this.where}[${index}]`))
  }

  string(): string {
    if (typeof this.value !== 'string') this.fail('文字列が必要です')
    return this.value
  }

  number(): number {
    if (typeof this.value !== 'number' || !Number.isFinite(this.value)) this.fail('有限の数が必要です')
    return this.value
  }

  positive(): number {
    const n = this.number()
    if (n <= 0) this.fail('正の数が必要です')
    return n
  }

  rgb(): Rgb {
    const items = this.array()
    if (items.length !== 3 && items.length !== 4) this.fail('色には 3 または 4 要素が必要です')
    const [r, g, b] = items.map((item) => {
      const channel = item.number()
      if (channel < 0 || channel > 1) item.fail('色の値は 0〜1 でなければなりません')
      return channel
    })
    return [r, g, b]
  }

  align(): Align {
    const align = this.string()
    if (align !== 'Left' && align !== 'Right' && align !== 'Center') this.fail('Left・Right・Center のいずれかが必要です')
    return align
  }
}

function readContent(source: string, name: string): JsonValue {
  const file = path.join(source, 'content', name)
  const text = fs.readFileSync(file, 'utf8')
  try {
    return new JsonValue(JSON.parse(text), file)
  } catch (error) {
    throw new Error(`${file}: JSON を読めません: ${error instanceof Error ? error.message : error}`)
  }
}

function only(matches: JsonValue[], scope: JsonValue, description: string): JsonValue {
  if (matches.length !== 1) scope.fail(`${description} が 1 件必要です（${matches.length} 件）`)
  return matches[0]
}

function findSlot(scope: JsonValue, id: string): JsonValue {
  const matches: JsonValue[] = []
  function visit(node: JsonValue): void {
    const slot = node.field('slot')
    if (slot.value !== undefined && slot.field('key').value === id) matches.push(node)
    const children = node.field('children')
    if (children.value !== undefined) children.array().forEach(visit)
  }
  visit(scope)
  return only(matches, scope, `Slot '${id}'`)
}

function component(slot: JsonValue, type: string, id?: string): JsonValue {
  const matches = slot.field('components').array().filter((item) =>
    item.field('type').value === type && (id === undefined || item.field('key').value === id),
  )
  return only(matches, slot, `component '${id ?? type}' (${type})`)
}

function instances(parent: JsonValue, prototype: string, count: number): JsonValue[] {
  const children = parent.field('children')
  const matches = children.array().filter((child) => child.field('$prototype').value === prototype)
  if (matches.length !== count) children.fail(`prototype '${prototype}' が ${count} 件必要です（${matches.length} 件）`)
  return matches.map((child) => child.field('$with'))
}

function xyz(field: JsonValue): [number, number, number] {
  const [x, y, z] = field.array(3)
  return [x.number(), y.number(), z.number()]
}

function rowStyle(params: JsonValue, rowColor?: Rgb): TextStyle {
  const [x] = xyz(params.field('position'))
  const color = params.field('color')
  return {
    x,
    size: params.field('size').positive(),
    align: params.field('align').align(),
    color: color.value === '${color}' && rowColor !== undefined ? rowColor : color.rgb(),
  }
}

export function readDirectoryLayout(source: string): DirectoryLayout {
  const directory = readContent(source, 'office-directory.json')
  const prototypes = directory.field('prototypes')
  const board = findSlot(directory, 'office-directory-board')
  const [canvasWidth, canvasHeight] = component(board, 'FrooxEngine.UIX.Canvas').field('fields').field('Size').array(2)

  const rulePrototype = prototypes.field('office-directory-rule')
  const rect = component(rulePrototype, 'FrooxEngine.UIX.RectTransform').field('fields')
  // Y は prototype の参照先（インスタンスの bottom/top）から読む。
  const [left, bottomRef] = rect.field('OffsetMin').array(2)
  const [right, topRef] = rect.field('OffsetMax').array(2)
  if (bottomRef.value !== '${bottom}') bottomRef.fail('${bottom} の参照が必要です')
  if (topRef.value !== '${top}') topRef.fail('${top} の参照が必要です')
  const rules = instances(board, 'office-directory-rule', 3).map((args) => ({
    bottom: args.field('bottom').number(),
    top: args.field('top').number(),
    color: args.field('color').rgb(),
  }))

  const headingSlot = findSlot(board, 'office-directory-heading')
  const [x, y] = xyz(headingSlot.field('slot').field('position'))
  const headingFields = component(headingSlot, 'FrooxEngine.TextRenderer').field('fields')
  const heading = {
    x, y,
    text: headingFields.field('Text').string(),
    size: headingFields.field('Size').positive(),
    color: headingFields.field('Color').rgb(),
    align: headingFields.field('HorizontalAlign').align(),
  }

  const label = findSlot(directory, 'office-name-input-label')
  const officeName = component(label, 'FrooxEngine.UIX.Text').field('initialFields').field('Content').string()
  prototypes.field('office-sign-text').object()
  const rowPrototype = prototypes.field('office-directory-row')
  const rowLabels = instances(rowPrototype, 'office-sign-text', 2)
  const officeStyle = only(rowLabels.filter((args) => args.field('text').value === '${office}'), rowPrototype, '事務所名の設定')
  const floorStyle = only(rowLabels.filter((args) => args.field('text').value === '${floor}'), rowPrototype, '階の設定')
  const rows = instances(board, 'office-directory-row', 12).map((args) => ({
    y: args.field('y').number(),
    office: { ...rowStyle(officeStyle, args.field('color').rgb()), text: args.field('office').string() || officeName },
    floor: { ...rowStyle(floorStyle), text: args.field('floor').string() },
  }))

  const signage = readContent(source, 'signage.json')
  const directoryMaterial = component(findSlot(signage, 'sign-directory'), '[FrooxEngine]FrooxEngine.UnlitMaterial', 'sign-directory-mat')
  const background = directoryMaterial.field('fields').field('TintColor').rgb()

  const bandGroup = findSlot(directory, 'office-name-band-group')
  prototypes.field('office-name-mask').object()
  const [mask] = instances(bandGroup, 'office-name-mask', 1)
  const [width, height, depth] = mask.field('size').array(3)
  depth.positive()
  const [caption] = instances(bandGroup, 'office-name-caption', 1)
  const [scale] = xyz(caption.field('scale'))
  const [captionStyle] = instances(prototypes.field('office-name-caption'), 'office-sign-text', 1)
  const band = {
    width: width.positive(),
    height: height.positive(),
    size: captionStyle.field('size').positive() * scale,
    color: captionStyle.field('color').rgb(),
  }

  return {
    canvas: [canvasWidth.positive(), canvasHeight.positive()],
    background,
    ruleLeft: left.number(),
    ruleRight: right.number(),
    rules, heading, rows, officeName, band,
  }
}
