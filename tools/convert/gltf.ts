// material・テクスチャ・GLB の書き出し。座標は scene.ts が three.js の向きにそろえた値をそのまま使う。

import fs from 'node:fs'
import path from 'node:path'
import type { Material, Texture } from '@gltf-transform/core'
import { Document, Logger, NodeIO } from '@gltf-transform/core'
import { EXTMeshoptCompression, KHRMaterialsEmissiveStrength, KHRMeshQuantization } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, weld } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import sharp from 'sharp'
import { ConvertError } from './errors.ts'
import { cleanName } from './names.ts'
import type { BundleScene } from './scene.ts'
import type { World } from './world.ts'

export interface GlbOptions {
  /** テクスチャの長辺の上限（px）。これより大きいものだけ縮める */
  readonly maxTexture: number
}

type AlphaMode = 'OPAQUE' | 'BLEND' | 'MASK'
type TextureUse = 'color' | 'normal' | 'metallicRoughness'

interface TextureSource {
  /** テクスチャの component の識別名（移植元のまま） */
  readonly id: string
  readonly file: string
}

interface MaterialSpec {
  readonly id: string
  readonly baseColor: [number, number, number, number]
  readonly metallic: number
  readonly smoothness: number
  readonly emissive: [number, number, number]
  readonly emissiveStrength: number | null
  readonly normalScale: number
  readonly alphaMode: AlphaMode
  readonly alphaCutoff: number
  readonly albedoTexture: TextureSource | null
  readonly metallicMap: TextureSource | null
  readonly normalMap: TextureSource | null
  readonly emissiveMap: TextureSource | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function readNumber(value: unknown, fallback: number, where: string): number {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ConvertError(`${where} は有限の数でなければなりません`)
  return value
}

/** 色（sRGB の R, G, B と、あれば A） */
function readColor(value: unknown, fallback: [number, number, number, number], where: string): [number, number, number, number] {
  if (value === undefined || value === null) return fallback
  if (!Array.isArray(value) || (value.length !== 3 && value.length !== 4) || !value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
    throw new ConvertError(`${where} は数 3 つか 4 つの配列でなければなりません`)
  }
  return [value[0], value[1], value[2], value.length === 4 ? value[3] : 1]
}

function readTexture(world: World, value: unknown, where: string): TextureSource | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !value.startsWith('$component:')) {
    throw new ConvertError(`${where} がテクスチャの参照（$component:...）ではありません`)
  }
  const id = value.slice('$component:'.length)
  const entry = world.components.get(id)
  if (entry === undefined) throw new ConvertError(`${where} が指すテクスチャ '${id}' が移植元の宣言にありません`)
  const url = isRecord(entry.component.fields) ? entry.component.fields.URL : undefined
  if (typeof url !== 'string' || !url.startsWith('$asset:')) {
    throw new ConvertError(`テクスチャ '${id}' の URL が asset の参照（$asset:...）ではありません`)
  }
  const assetName = url.slice('$asset:'.length)
  const asset = Object.hasOwn(world.assets, assetName) ? world.assets[assetName] : undefined
  if (asset === undefined) throw new ConvertError(`テクスチャ '${id}' の asset '${assetName}' が移植元の宣言にありません`)
  const file = path.join(world.contentDir, asset.source)
  if (!fs.existsSync(file)) throw new ConvertError(`テクスチャのファイルがありません: ${file}`)
  return { id, file }
}

/** material を world 全体から識別名で探す（bundle の外にあってもよい）。 */
function readMaterial(world: World, id: string): MaterialSpec {
  const entry = world.components.get(id)
  if (entry === undefined) throw new ConvertError(`material '${id}' が移植元の宣言にありません`)
  if (entry.component.type !== 'FrooxEngine.PBS_Metallic') {
    throw new ConvertError(`material '${id}' の型 ${entry.component.type ?? '(なし)'} は未対応です（FrooxEngine.PBS_Metallic だけを変換します）`)
  }
  const fields = isRecord(entry.component.fields) ? entry.component.fields : {}
  const where = `material '${id}'`

  // 色の値は sRGB。glTF の係数は線形なので変換する（アルファはそのまま）
  const albedo = readColor(fields.AlbedoColor, [1, 1, 1, 1], `${where} の AlbedoColor`)
  const emissiveSrgb = readColor(fields.EmissiveColor, [0, 0, 0, 1], `${where} の EmissiveColor`)
  let emissive: [number, number, number] = [
    srgbToLinear(emissiveSrgb[0]),
    srgbToLinear(emissiveSrgb[1]),
    srgbToLinear(emissiveSrgb[2]),
  ]
  // 1 を超える発光は、最大の成分を強さ（KHR_materials_emissive_strength）にして色を割る
  let emissiveStrength: number | null = null
  const peak = Math.max(...emissive)
  if (peak > 1) {
    emissiveStrength = peak
    emissive = [emissive[0] / peak, emissive[1] / peak, emissive[2] / peak]
  }

  let alphaMode: AlphaMode = 'OPAQUE'
  if (fields.BlendMode === 'Alpha' || fields.BlendMode === 'Transparent') alphaMode = 'BLEND'
  else if (fields.BlendMode === 'Cutout') alphaMode = 'MASK'

  return {
    id,
    baseColor: [srgbToLinear(albedo[0]), srgbToLinear(albedo[1]), srgbToLinear(albedo[2]), albedo[3]],
    metallic: readNumber(fields.Metallic, 0, `${where} の Metallic`),
    smoothness: readNumber(fields.Smoothness, 0.5, `${where} の Smoothness`),
    emissive,
    emissiveStrength,
    normalScale: readNumber(fields.NormalScale, 1, `${where} の NormalScale`),
    alphaMode,
    alphaCutoff: readNumber(fields.AlphaCutoff, 0.5, `${where} の AlphaCutoff`),
    albedoTexture: readTexture(world, fields.AlbedoTexture, `${where} の AlbedoTexture`),
    metallicMap: readTexture(world, fields.MetallicMap, `${where} の MetallicMap`),
    normalMap: readTexture(world, fields.NormalMap, `${where} の NormalMap`),
    emissiveMap: readTexture(world, fields.EmissiveMap, `${where} の EmissiveMap`),
  }
}

interface TextureRequest {
  readonly source: TextureSource
  readonly use: TextureUse
  /** metallicRoughness の組み直しに使う係数（ほかの用途では 0） */
  readonly metallic: number
  readonly smoothness: number
}

function requestId(request: TextureRequest): string {
  return [request.use, request.source.file, request.metallic, request.smoothness].join('|')
}

function texturesOf(spec: MaterialSpec): { slot: 'albedo' | 'metallicRoughness' | 'normal' | 'emissive'; request: TextureRequest }[] {
  const result: { slot: 'albedo' | 'metallicRoughness' | 'normal' | 'emissive'; request: TextureRequest }[] = []
  if (spec.albedoTexture) result.push({ slot: 'albedo', request: { source: spec.albedoTexture, use: 'color', metallic: 0, smoothness: 0 } })
  if (spec.metallicMap) {
    result.push({
      slot: 'metallicRoughness',
      request: { source: spec.metallicMap, use: 'metallicRoughness', metallic: spec.metallic, smoothness: spec.smoothness },
    })
  }
  if (spec.normalMap) result.push({ slot: 'normal', request: { source: spec.normalMap, use: 'normal', metallic: 0, smoothness: 0 } })
  if (spec.emissiveMap) result.push({ slot: 'emissive', request: { source: spec.emissiveMap, use: 'color', metallic: 0, smoothness: 0 } })
  return result
}

/**
 * テクスチャを縮めて（拡大はしない）、JPEG か PNG にする。色空間の変換はしない。
 * metallicRoughness は、移植元の MetallicMap（R = metallic、A = smoothness）を glTF の並び
 * （G = roughness、B = metallic）に組み直す。係数を画像に掛けるので、material の係数は 1 にする。
 */
async function encodeTexture(request: TextureRequest, png: boolean, maxTexture: number): Promise<Uint8Array> {
  const resized = sharp(request.source.file).resize({
    width: maxTexture,
    height: maxTexture,
    fit: 'inside',
    withoutEnlargement: true,
  })
  try {
    if (request.use === 'metallicRoughness') {
      const { data, info } = await resized.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      if (info.channels !== 4) throw new ConvertError(`テクスチャを RGBA として読めません: ${request.source.file}`)
      const pixels = info.width * info.height
      const packed = Buffer.alloc(pixels * 3)
      for (let i = 0; i < pixels; i++) {
        const metallic = (data[i * 4] / 255) * request.metallic
        const roughness = 1 - (data[i * 4 + 3] / 255) * request.smoothness
        packed[i * 3] = 255
        packed[i * 3 + 1] = Math.round(Math.min(1, Math.max(0, roughness)) * 255)
        packed[i * 3 + 2] = Math.round(Math.min(1, Math.max(0, metallic)) * 255)
      }
      const image = sharp(packed, { raw: { width: info.width, height: info.height, channels: 3 } })
      return png ? await image.png().toBuffer() : await image.jpeg({ quality: 85, chromaSubsampling: '4:4:4' }).toBuffer()
    }
    if (png) return await resized.png().toBuffer()
    // 不透明の material だけが使うテクスチャは、アルファを捨てて JPEG にする。
    // 法線は色の間引きで向きが崩れるので、間引かない
    const options = request.use === 'normal' ? { quality: 85, chromaSubsampling: '4:4:4' } : { quality: 85 }
    return await resized.removeAlpha().jpeg(options).toBuffer()
  } catch (error) {
    if (error instanceof ConvertError) throw error
    throw new ConvertError(`テクスチャを読めません: ${request.source.file}: ${error instanceof Error ? error.message : error}`)
  }
}

/** scene の mesh と、world から解決した material・テクスチャを、1 つの GLB にする。 */
export async function buildGlb(world: World, scene: BundleScene, options: GlbOptions): Promise<Uint8Array> {
  // 入力の欠け（material・テクスチャ）は、画像の変換を始める前にすべて確かめる
  const materialIds = [...new Set(scene.nodes.flatMap((node) => node.primitives.map((primitive) => primitive.material)))]
  const specs = materialIds.map((id) => readMaterial(world, id))

  // 不透明でない material が 1 つでも使うテクスチャは PNG にする
  const needsPng = new Set<string>()
  for (const spec of specs) {
    if (spec.alphaMode === 'OPAQUE') continue
    for (const { request } of texturesOf(spec)) needsPng.add(requestId(request))
  }

  await MeshoptEncoder.ready
  await MeshoptDecoder.ready
  const document = new Document()
  // 既定の logger は、仕上げの経過（消した accessor の数、[0, 1] を外れた UV を量子化しないこと）を標準出力に書く。
  // CLI の出力は書いたファイルと数だけにする
  document.setLogger(new Logger(Logger.Verbosity.ERROR))
  const buffer = document.createBuffer()
  const root = document.createScene('Scene')

  const textures = new Map<string, Texture>()
  const textureFor = async (request: TextureRequest): Promise<Texture> => {
    const id = requestId(request)
    let texture = textures.get(id)
    if (texture === undefined) {
      const png = needsPng.has(id)
      texture = document
        .createTexture(cleanName(request.source.id))
        .setImage(await encodeTexture(request, png, options.maxTexture))
        .setMimeType(png ? 'image/png' : 'image/jpeg')
      textures.set(id, texture)
    }
    return texture
  }

  const materials = new Map<string, Material>()
  for (const spec of specs) {
    const material = document
      .createMaterial(cleanName(spec.id))
      .setBaseColorFactor(spec.baseColor)
      .setMetallicFactor(spec.metallicMap ? 1 : spec.metallic)
      .setRoughnessFactor(spec.metallicMap ? 1 : 1 - spec.smoothness)
      .setEmissiveFactor(spec.emissive)
      .setAlphaMode(spec.alphaMode)
    if (spec.alphaMode === 'MASK') material.setAlphaCutoff(spec.alphaCutoff)
    if (spec.emissiveStrength !== null) {
      material.setExtension(
        'KHR_materials_emissive_strength',
        document.createExtension(KHRMaterialsEmissiveStrength).createEmissiveStrength().setEmissiveStrength(spec.emissiveStrength),
      )
    }
    for (const { slot, request } of texturesOf(spec)) {
      const texture = await textureFor(request)
      if (slot === 'albedo') material.setBaseColorTexture(texture)
      else if (slot === 'metallicRoughness') material.setMetallicRoughnessTexture(texture)
      else if (slot === 'normal') material.setNormalTexture(texture).setNormalScale(spec.normalScale)
      else material.setEmissiveTexture(texture)
    }
    materials.set(spec.id, material)
  }

  for (const sceneNode of scene.nodes) {
    const name = cleanName(sceneNode.name)
    const mesh = document.createMesh(name)
    for (const primitive of sceneNode.primitives) {
      const accessor = (type: 'VEC2' | 'VEC3' | 'VEC4' | 'SCALAR', array: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>) =>
        document.createAccessor().setType(type).setArray(array).setBuffer(buffer)
      mesh.addPrimitive(
        document
          .createPrimitive()
          .setAttribute('POSITION', accessor('VEC3', primitive.positions))
          .setAttribute('NORMAL', accessor('VEC3', primitive.normals))
          .setAttribute('TANGENT', accessor('VEC4', primitive.tangents))
          .setAttribute('TEXCOORD_0', accessor('VEC2', primitive.uvs))
          .setIndices(accessor('SCALAR', primitive.indices))
          .setMaterial(materials.get(primitive.material) ?? null),
      )
    }
    root.addChild(
      document
        .createNode(name)
        .setTranslation([...sceneNode.relative.position])
        .setRotation([...sceneNode.relative.rotation])
        .setScale([...sceneNode.relative.scale])
        .setMesh(mesh),
    )
  }

  // TEXCOORD_0・TANGENT は、テクスチャの無い mesh でも残す（check が UV で頂点を照合する）
  await document.transform(dedup(), weld(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }))

  const io = new NodeIO()
    .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression, KHRMaterialsEmissiveStrength])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })
  return await io.writeBinary(document)
}
