import type { Material, Texture, TypedArray } from '@gltf-transform/core'
import { Document, NodeIO, TextureInfo } from '@gltf-transform/core'
import { EXTTextureWebP, KHRMaterialsUnlit } from '@gltf-transform/extensions'
import sharp from 'sharp'
import { ConvertError } from '../../convert/errors.ts'
import { writeOutputs } from '../../convert/output.ts'
import { CITY_AD_PHASE_SECONDS } from './collect.ts'
import type { CityImage, CityMaterial, CityScene } from './model.ts'

export interface GlbReport {
  readonly bytes: number
  readonly images: readonly { readonly name: string; readonly bytes: number; readonly mimeType: string }[]
}

const MAX_GLB_BYTES = 18 * 1024 * 1024
const FALLBACK_MAX_TEXTURE = 768

interface ImageUse {
  readonly image: CityImage
  needsAlpha: boolean
  keepSize: boolean
}

function collectImageUses(materials: readonly CityMaterial[]): ImageUse[] {
  const uses = new Map<string, ImageUse>()
  for (const { image, alphaMode, ad } of materials) {
    if (image === null) continue
    const use = uses.get(image.file) ?? { image, needsAlpha: false, keepSize: false }
    use.needsAlpha ||= alphaMode !== 'OPAQUE'
    use.keepSize ||= ad !== null
    uses.set(image.file, use)
  }
  return [...uses.values()]
}

interface EncodedImage {
  readonly data: Uint8Array
  readonly mimeType: string
}

async function encodeImage(use: ImageUse, maxTexture: number, allowWebP: boolean): Promise<EncodedImage> {
  try {
    const image = sharp(use.image.file)
    // 広告はコマの境目を変えない。共有画像も、広告が使う場合は元の寸法を保つ。
    if (!use.keepSize) image.resize(maxTexture, maxTexture, { fit: 'inside', withoutEnlargement: true })
    if (!use.needsAlpha) {
      return { data: await image.removeAlpha().jpeg({ quality: 85 }).toBuffer(), mimeType: 'image/jpeg' }
    }
    // stats は元画像を調べる。アルファチャンネルがあっても全ピクセルが不透明なら PNG のままにする。
    if (allowWebP && (await image.metadata()).hasAlpha && !(await image.stats()).isOpaque) {
      return { data: await image.webp({ quality: 85, alphaQuality: 100 }).toBuffer(), mimeType: 'image/webp' }
    }
    return { data: await image.png().toBuffer(), mimeType: 'image/png' }
  } catch (error) {
    throw new ConvertError(`画像 '${use.image.name}' を変換できません: ${error instanceof Error ? error.message : error}`)
  }
}

async function encodeGlb(
  io: NodeIO,
  scene: CityScene,
  uses: readonly ImageUse[],
  maxTexture: number,
  allowWebP: boolean,
): Promise<{ readonly glb: Uint8Array; readonly images: GlbReport['images'] }> {
  const doc = new Document()
  const buffer = doc.createBuffer()
  const root = doc.createScene('Cityscape')
  const unlit = doc.createExtension(KHRMaterialsUnlit)

  const images: GlbReport['images'][number][] = []
  const textures = new Map<string, Texture>()
  for (const use of uses) {
    const { data, mimeType } = await encodeImage(use, maxTexture, allowWebP)
    const { file, name } = use.image
    textures.set(file, doc.createTexture(name).setImage(data).setMimeType(mimeType))
    images.push({ name, mimeType, bytes: data.byteLength })
  }
  if (images.some(({ mimeType }) => mimeType === 'image/webp')) {
    doc.createExtension(EXTTextureWebP).setRequired(true)
  }

  const materials = new Map<CityMaterial, Material>()
  for (const spec of scene.materials) {
    const material = doc.createMaterial(spec.name)
      .setExtension(KHRMaterialsUnlit.EXTENSION_NAME, unlit.createUnlit())
      .setBaseColorFactor([...spec.color])
      .setAlphaMode(spec.alphaMode)
      .setDoubleSided(spec.doubleSided)
    if (spec.alphaMode === 'MASK') material.setAlphaCutoff(spec.alphaCutoff)
    if (spec.image !== null) {
      material.setBaseColorTexture(textures.get(spec.image.file)!)
      const wrap = spec.image.repeat ? TextureInfo.WrapMode.REPEAT : TextureInfo.WrapMode.CLAMP_TO_EDGE
      material.getBaseColorTextureInfo()!.setWrapS(wrap).setWrapT(wrap)
    }
    if (spec.ad !== null) {
      const { phaseSeconds, frameSeconds, frames, columns, rows } = spec.ad
      material.setExtras({
        cityAdPhaseSeconds: phaseSeconds,
        cityAdFrameSeconds: frameSeconds,
        cityAdFrames: frames,
        cityAdColumns: columns,
        cityAdRows: rows,
      })
    }
    materials.set(spec, material)
  }

  const accessor = (type: 'VEC2' | 'VEC3' | 'VEC4' | 'SCALAR', array: TypedArray) =>
    doc.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  for (const node of scene.nodes) {
    const mesh = doc.createMesh(node.name)
    for (const primitive of node.primitives) {
      const material = materials.get(primitive.material)
      if (material === undefined) throw new ConvertError(`node '${node.name}' の material が一覧にありません`)
      const indices = primitive.positions.length <= 65535
        ? Uint16Array.from(primitive.indices)
        : Uint32Array.from(primitive.indices)
      const gltfPrimitive = doc.createPrimitive().setMaterial(material)
        .setAttribute('POSITION', accessor('VEC3', new Float32Array(primitive.positions.flat())))
        .setAttribute('NORMAL', accessor('VEC3', new Float32Array(primitive.normals.flat())))
        .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array(primitive.uvs.flat())))
        .setIndices(accessor('SCALAR', indices))
      if (primitive.tangents !== null) {
        gltfPrimitive.setAttribute('TANGENT', accessor('VEC4', new Float32Array(primitive.tangents.flat())))
      }
      mesh.addPrimitive(gltfPrimitive)
    }
    root.addChild(doc.createNode(node.name)
      .setTranslation([...node.position])
      .setRotation([...node.rotation])
      .setScale([...node.scale])
      .setMesh(mesh))
  }
  return { glb: await io.writeBinary(doc), images }
}

function validateJson(value: unknown): void {
  if (typeof value === 'string') {
    if (value.startsWith('/') || /_[0-9a-f]{8}(?![0-9a-z])/i.test(value)) {
      throw new ConvertError(`GLB の JSON に出力できない名前があります: '${value}'`)
    }
  } else if (value !== null && typeof value === 'object') {
    for (const [name, child] of Object.entries(value)) {
      if (/key|token|secret/i.test(name)) throw new ConvertError(`GLB の JSON に出力できないプロパティがあります: '${name}'`)
      validateJson(child)
    }
  }
}

async function validateGlb(io: NodeIO, glb: Uint8Array): Promise<void> {
  const jsonDoc = await io.binaryToJSON(glb)
  validateJson(jsonDoc.json)
  const doc = await io.readJSON(jsonDoc)
  const expectedAds = new Map(Object.entries(CITY_AD_PHASE_SECONDS))
  for (const material of doc.getRoot().listMaterials()) {
    const name = material.getName()
    if (!material.getExtension(KHRMaterialsUnlit.EXTENSION_NAME)) {
      throw new ConvertError(`GLB の material '${name}' に KHR_materials_unlit がありません`)
    }
    const extras = material.getExtras()
    if (!Object.hasOwn(extras, 'cityAdPhaseSeconds')) continue
    if (!expectedAds.has(name) || extras.cityAdPhaseSeconds !== expectedAds.get(name) ||
      extras.cityAdFrameSeconds !== 8 || extras.cityAdFrames !== 10 || extras.cityAdColumns !== 2 || extras.cityAdRows !== 5) {
      throw new ConvertError(`GLB の広告 material '${name}' の名前か extras が仕様と一致しません`)
    }
    expectedAds.delete(name)
  }
  if (expectedAds.size !== 0) {
    throw new ConvertError(`GLB に広告 material がありません: ${[...expectedAds.keys()].join(', ')}`)
  }
}

export async function writeCityscapeGlb(
  scene: CityScene,
  options: { readonly maxTexture: number; readonly out: string },
): Promise<GlbReport> {
  const io = new NodeIO().registerExtensions([KHRMaterialsUnlit, EXTTextureWebP])
  const uses = collectImageUses(scene.materials)
  let result = await encodeGlb(io, scene, uses, options.maxTexture, false)
  if (result.glb.byteLength > MAX_GLB_BYTES) {
    console.warn(`GLB が 18 MB を超えました (${result.glb.byteLength} B)。透過画像を WebP にして再生成します`)
    result = await encodeGlb(io, scene, uses, options.maxTexture, true)
    if (result.glb.byteLength > MAX_GLB_BYTES && options.maxTexture > FALLBACK_MAX_TEXTURE) {
      console.warn(`GLB がまだ 18 MB を超えています (${result.glb.byteLength} B)。--max-texture ${FALLBACK_MAX_TEXTURE} で再生成します`)
      result = await encodeGlb(io, scene, uses, FALLBACK_MAX_TEXTURE, true)
    }
  }
  if (result.glb.byteLength > MAX_GLB_BYTES) {
    console.warn(`GLB が 18 MB を超えたままです (${result.glb.byteLength} B)。広告画像を縮めずに出力します`)
  }
  // 出力するバイト列を読み直し、検査に通ってからファイルを差し替える。
  await validateGlb(io, result.glb)
  writeOutputs([{ path: options.out, data: result.glb }])
  return { bytes: result.glb.byteLength, images: result.images }
}
