import path from 'node:path'
import type { Quat, Uv, Vec3 } from '../../../src/lib/coords.ts'
import {
  toThreeDirection,
  toThreePosition,
  toThreeQuaternion,
  toThreeTangent,
  toThreeTriangle,
  toThreeUv,
} from '../../../src/lib/coords.ts'
import type { SourceComponent } from '../../convert/expand.ts'
import { ConvertError } from '../../convert/index.ts'
import { cleanName } from '../../convert/names.ts'
import type { SourceVertex } from '../../convert/scene.ts'
import { readSourceMesh } from '../../convert/scene.ts'
import type { World, WorldSlot } from '../../convert/world.ts'
import type { AlphaMode, CityAd, CityImage, CityMaterial, CityNode, CityPrimitive, CityScene } from './model.ts'

// 秒のずれは flux/CityAds.pg、BoardN → city-ad-N-anim.Frame の対応は flux/city-ads.flux.json に従う。
export const CITY_AD_PHASE_SECONDS: Readonly<Record<string, number>> = {
  'city-ad-1': 1,
  'city-ad-2': 4,
  'city-ad-3': 0,
  'city-ad-4': 2,
  'city-ad-5': 7,
  'city-ad-6': 3,
  'city-ad-7': 6,
}

function typeName(component: SourceComponent): string {
  const type = component?.type
  if (typeof type !== 'string') return ''
  return type.replace(/\[[^\]]*\]/g, '').split('<', 1)[0].split('.').pop() ?? ''
}

function field(component: SourceComponent, name: string): unknown {
  const value = component.fields?.[name]
  if (value !== undefined) return value
  return (component as SourceComponent & { readonly initialFields?: Record<string, unknown> }).initialFields?.[name]
}

function reference(value: unknown, prefix: string): string | null {
  return typeof value === 'string' && value.startsWith(prefix) && value.length > prefix.length ? value.slice(prefix.length) : null
}

function requireReference(value: unknown, prefix: string, where: string): string {
  const id = reference(value, prefix)
  if (id === null) throw new ConvertError(`${where} に ${prefix} の参照がありません`)
  return id
}

function requireComponent(world: World, id: string, where: string): SourceComponent {
  const component = world.components.get(id)?.component
  if (component === undefined) throw new ConvertError(`${where} が参照する component '${id}' がありません`)
  return component
}

function assetSource(world: World, value: unknown, kind: 'mesh' | 'texture', where: string): string {
  const id = requireReference(value, '$asset:', where)
  const asset = Object.hasOwn(world.assets, id) ? world.assets[id] : undefined
  if (asset?.kind !== kind || typeof asset.source !== 'string' || asset.source === '') {
    throw new ConvertError(`${where} が参照する ${kind} asset '${id}' に source がありません`)
  }
  return asset.source
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function numbers(value: unknown, length: number, where: string): number[] {
  if (!Array.isArray(value) || value.length !== length || !value.every(isFiniteNumber)) {
    throw new ConvertError(`${where} は有限の数 ${length} つの配列でなければなりません`)
  }
  return value
}

function uvPair(value: unknown, where: string): Uv {
  const [u, v] = numbers(value, 2, where)
  return [u, v]
}

type Drivers = ReadonlyMap<string, readonly SourceComponent[]>

const DRIVER_FIELDS: ReadonlyMap<string, readonly [referenceField: string, targetField: string]> = new Map([
  ['AssetMultiplexer', ['Target', 'Texture']],
  ['ValueMultiplexer', ['Target', 'TintColor']],
  ['UVAtlasAnimator', ['ScaleField', 'TextureScale']],
])

// city-ad-2 のテクスチャなど、material と別の Slot にある driver も引けるようにする。
function indexDrivers(world: World): Drivers {
  const drivers = new Map<string, SourceComponent[]>()
  for (const { component } of world.components.values()) {
    const mapping = DRIVER_FIELDS.get(typeName(component))
    if (mapping === undefined) continue
    const [referenceField, targetField] = mapping
    const member = reference(field(component, referenceField), '$member:')
    if (member === null || !member.endsWith(`.${targetField}`)) continue
    const entries = drivers.get(member)
    if (entries === undefined) drivers.set(member, [component])
    else entries.push(component)
  }
  return drivers
}

function driverFor(drivers: Drivers, id: string, name: string): SourceComponent | undefined {
  const entries = drivers.get(`${id}.${name}`)
  if (entries === undefined) return undefined
  if (entries.length !== 1) throw new ConvertError(`'${id}.${name}' を操作する component が複数あります`)
  return entries[0]
}

function nightValue(drivers: Drivers, id: string, name: 'Texture' | 'TintColor'): unknown {
  const driver = driverFor(drivers, id, name)
  if (driver === undefined) return undefined
  const fieldName = name === 'Texture' ? 'Assets' : 'Values'
  const values = field(driver, fieldName)
  if (values == null) return undefined
  if (!Array.isArray(values)) throw new ConvertError(`'${id}.${name}' に使う ${fieldName} は配列でなければなりません`)
  return values[0]
}

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function linearTint(value: unknown, where: string): CityMaterial['color'] {
  if (value == null) return [1, 1, 1, 1]
  if (!Array.isArray(value) || (value.length !== 3 && value.length !== 4) || !value.every(isFiniteNumber)) {
    throw new ConvertError(`${where} は有限の数 3 つか 4 つの配列でなければなりません`)
  }
  const [r, g, b, a = 1] = value
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), a]
}

function alphaMode(value: unknown, where: string): AlphaMode {
  if (value == null || value === 'Opaque') return 'OPAQUE'
  if (value === 'Alpha' || value === 'Transparent') return 'BLEND'
  if (value === 'Cutout') return 'MASK'
  throw new ConvertError(`${where}: 未対応の BlendMode '${value}'`)
}

function doubleSided(value: unknown, where: string): boolean {
  if (value == null || value === 'Auto' || value === 'Double') return true
  if (value === 'Front') return false
  throw new ConvertError(`${where}: 未対応の Sidedness '${value}'`)
}

function readImage(world: World, texture: unknown, where: string): CityImage | null {
  if (texture == null) return null
  const id = requireReference(texture, '$component:', `${where}.Texture`)
  const component = requireComponent(world, id, `${where}.Texture`)
  const source = assetSource(world, field(component, 'URL'), 'texture', `${id}.URL`)
  const file = path.resolve(world.contentDir, source)
  return {
    file,
    name: path.relative(path.resolve(world.contentDir, '..'), file).split(path.sep).join('/'),
    repeat: field(component, 'WrapModeU') === 'Repeat' && field(component, 'WrapModeV') === 'Repeat',
  }
}

function readAd(world: World, animator: SourceComponent, name: string): CityAd {
  if (!Object.hasOwn(CITY_AD_PHASE_SECONDS, name)) throw new ConvertError(`対応する秒のずれがない広告 material '${name}'`)
  const id = requireReference(field(animator, 'AtlasInfo'), '$component:', `${name} の animator の AtlasInfo`)
  const atlas = requireComponent(world, id, `${name} の animator の AtlasInfo`)
  const [columns, rows] = uvPair(field(atlas, 'GridSize'), `${id}.GridSize`)
  const frames = field(atlas, 'GridFrames')
  if (columns !== 2 || rows !== 5 || frames !== 10) {
    throw new ConvertError(`広告 '${name}' の GridSize と GridFrames が 2 列 5 行・10 コマではありません`)
  }
  return { phaseSeconds: CITY_AD_PHASE_SECONDS[name], frameSeconds: 8, columns, rows, frames }
}

interface Surface {
  readonly material: CityMaterial
  readonly mapUv: (uv: Uv) => Uv
}

function readSurface(world: World, drivers: Drivers, id: string): Surface {
  const component = requireComponent(world, id, 'Materials')
  const where = `material '${cleanName(id)}'`
  if (typeName(component) !== 'UnlitMaterial') {
    throw new ConvertError(`${where}: 未対応の material 型 '${component.type}'`)
  }
  const animator = driverFor(drivers, id, 'TextureScale')
  let name = cleanName(id)
  let ad: CityAd | null = null
  let mapUv = toThreeUv
  if (animator === undefined) {
    const [su, sv] = uvPair(field(component, 'TextureScale') ?? [1, 1], `${where}.TextureScale`)
    const [ou, ov] = uvPair(field(component, 'TextureOffset') ?? [0, 0], `${where}.TextureOffset`)
    mapUv = ([u, v]) => toThreeUv([u * su + ou, v * sv + ov])
  } else {
    const adName = /^(city-ad-\d+)-mat$/.exec(id)?.[1]
    if (adName === undefined) throw new ConvertError(`${where}: 未対応の UVAtlasAnimator の対象`)
    name = adName
    ad = readAd(world, animator, name)
  }

  const texture = field(component, 'Texture') ?? nightValue(drivers, id, 'Texture')
  const tint = field(component, 'TintColor') ?? nightValue(drivers, id, 'TintColor')
  const cutoff = field(component, 'AlphaCutoff') ?? 0.5
  if (!isFiniteNumber(cutoff)) throw new ConvertError(`${where}.AlphaCutoff は有限の数でなければなりません`)
  return {
    material: {
      name,
      color: linearTint(tint, `${where}.TintColor`),
      alphaMode: alphaMode(field(component, 'BlendMode'), where),
      alphaCutoff: cutoff,
      doubleSided: doubleSided(field(component, 'Sidedness'), where),
      image: readImage(world, texture, where),
      ad,
    },
    mapUv,
  }
}

type Vertex = Omit<SourceVertex, 'tangent'> & { readonly tangent?: Quat }

interface Mesh {
  readonly vertices: readonly Vertex[]
  readonly submeshes: readonly (readonly number[])[]
}

// Resonite の座標。各面を外から見たときの右・上を指定する。
interface Face {
  readonly normal: Vec3
  readonly right: Vec3
  readonly up: Vec3
}

const FRONT: Face = { normal: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0] }
const BOX_FACES: readonly Face[] = [
  FRONT,
  { normal: [0, 0, 1], right: [-1, 0, 0], up: [0, 1, 0] },
  { normal: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] },
  { normal: [-1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] },
  // 上面は -Z の辺、底面は +Z の辺を下にする。
  { normal: [0, 1, 0], right: [1, 0, 0], up: [0, 0, 1] },
  { normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, -1] },
]
const CORNERS: readonly Uv[] = [[0, 0], [1, 0], [1, 1], [0, 1]]

function buildFaces(size: Vec3, faces: readonly Face[]): Mesh {
  const vertices: Vertex[] = []
  const indices: number[] = []
  for (const { normal, right, up } of faces) {
    const start = vertices.length
    for (const uv of CORNERS) {
      const [u, v] = uv
      const at = (axis: number): number => size[axis] / 2 * (normal[axis] + (2 * u - 1) * right[axis] + (2 * v - 1) * up[axis])
      vertices.push({ position: [at(0), at(1), at(2)], normal, uv })
    }
    // 下左 → 上右 → 下右の順で Resonite 側の法線を向く。後で鏡映に合わせて反転する。
    indices.push(start, start + 2, start + 1, start, start + 3, start + 2)
  }
  return { vertices, submeshes: [indices] }
}

function readMesh(world: World, component: SourceComponent, where: string): Mesh {
  switch (typeName(component)) {
    case 'QuadMesh': {
      const [width, height] = uvPair(field(component, 'Size'), `${where}.Size`)
      return buildFaces([width, height, 0], [FRONT])
    }
    case 'BoxMesh': {
      const [width, height, depth] = numbers(field(component, 'Size'), 3, `${where}.Size`)
      return buildFaces([width, height, depth], BOX_FACES)
    }
    case 'StaticMesh':
      return readSourceMesh(world.contentDir, assetSource(world, field(component, 'URL'), 'mesh', `${where}.URL`))
    default:
      throw new ConvertError(`${where}: 未対応の mesh 型 '${component.type}'`)
  }
}

function makePrimitive(vertices: readonly Vertex[], sourceIndices: readonly number[], surface: Surface): CityPrimitive {
  const remap = new Map<number, number>()
  const positions: Vec3[] = []
  const normals: Vec3[] = []
  const tangents: Quat[] = []
  const uvs: Uv[] = []
  const indices: number[] = []

  function indexOf(sourceIndex: number): number {
    const existing = remap.get(sourceIndex)
    if (existing !== undefined) return existing
    const index = positions.length
    remap.set(sourceIndex, index)
    const vertex = vertices[sourceIndex]
    positions.push(toThreePosition(vertex.position))
    normals.push(toThreeDirection(vertex.normal))
    if (vertex.tangent !== undefined) tangents.push(toThreeTangent(vertex.tangent))
    uvs.push(surface.mapUv(vertex.uv))
    return index
  }

  for (let i = 0; i < sourceIndices.length; i += 3) {
    const a = indexOf(sourceIndices[i])
    const b = indexOf(sourceIndices[i + 1])
    const c = indexOf(sourceIndices[i + 2])
    indices.push(...toThreeTriangle([a, b, c]))
  }
  return { positions, normals, tangents: tangents.length === 0 ? null : tangents, uvs, indices, material: surface.material }
}

export function collectCityscape(world: World): CityScene {
  const skyline = world.slots.get('skyline')
  if (skyline === undefined) throw new ConvertError("Slot 'skyline' が移植元の宣言にありません")
  const drivers = indexDrivers(world)
  const surfaces = new Map<string, Surface>()
  const nodes: CityNode[] = []

  function surfaceFor(id: string): Surface {
    const existing = surfaces.get(id)
    if (existing !== undefined) return existing
    const surface = readSurface(world, drivers, id)
    surfaces.set(id, surface)
    return surface
  }

  function visit(slot: WorldSlot): void {
    if (slot.id === 'sky-switch' || slot.id === 'sky-mode-slot') return
    for (const renderer of slot.node.components ?? []) {
      if (typeName(renderer) !== 'MeshRenderer') continue
      const refs = field(renderer, 'Materials')
      if (Array.isArray(refs) && refs.some((ref) => reference(ref, '$component:')?.endsWith('-fade-mat'))) continue
      if (slot.id === null) throw new ConvertError(`MeshRenderer の Slot '${slot.name}' に識別名がありません`)
      const name = cleanName(slot.id)
      if (!Array.isArray(refs)) throw new ConvertError(`Slot '${name}' に Materials の配列がありません`)
      const materials = refs.map((ref) => requireReference(ref, '$component:', `${name}.Materials`))
      const meshId = requireReference(field(renderer, 'Mesh'), '$component:', `${name}.Mesh`)
      const mesh = readMesh(world, requireComponent(world, meshId, `${name}.Mesh`), `${name}.Mesh`)
      if (mesh.submeshes.length !== materials.length) {
        throw new ConvertError(`Slot '${name}' の submesh の数と Materials の数が違います`)
      }
      nodes.push({
        name,
        position: toThreePosition(slot.world.position),
        rotation: toThreeQuaternion(slot.world.rotation),
        scale: slot.world.scale,
        primitives: mesh.submeshes.map((indices, i) => makePrimitive(mesh.vertices, indices, surfaceFor(materials[i]))),
      })
    }
    slot.children.forEach(visit)
  }

  visit(skyline)
  const materials = [...surfaces.values()].map(({ material }) => material)
  const adNames = new Set(materials.filter(({ ad }) => ad !== null).map(({ name }) => name))
  const expected = Object.entries(CITY_AD_PHASE_SECONDS)
  const missing = expected.flatMap(([name]) => adNames.has(name) ? [] : [name])
  if (adNames.size !== expected.length || missing.length !== 0) {
    throw new ConvertError(`広告 material が秒のずれの表と一致しません: 検出 ${adNames.size} 件、不足 ${missing.join(', ')}`)
  }
  return { nodes, materials }
}
