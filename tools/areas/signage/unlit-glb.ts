import { Document, NodeIO, TextureInfo } from '@gltf-transform/core'
import { KHRMaterialsUnlit } from '@gltf-transform/extensions'
import type { BundleScene } from '../../convert/scene.ts'
import type { Rgb } from './directory.ts'

export interface UnlitMaterialSpec {
  readonly image: Buffer
  readonly mimeType: 'image/jpeg' | 'image/png'
  readonly tint: Rgb
  readonly blend: boolean
}

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

export async function buildUnlitGlb(scene: BundleScene, materials: Map<string, UnlitMaterialSpec>): Promise<Uint8Array> {
  const doc = new Document()
  const root = doc.createScene()
  const buffer = doc.createBuffer()
  const unlit = doc.createExtension(KHRMaterialsUnlit)
  const accessor = (type: 'VEC2' | 'VEC3' | 'SCALAR', array: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>) =>
    doc.createAccessor().setType(type).setArray(array).setBuffer(buffer)

  for (const { name, primitives, relative } of scene.nodes) {
    const spec = materials.get(name)
    if (!spec) throw new Error(`renderer '${name}' の画像・material の指定がありません`)
    const [r, g, b] = spec.tint.map(srgbToLinear)
    const texture = doc.createTexture(name).setImage(spec.image).setMimeType(spec.mimeType)
    const material = doc.createMaterial(name)
      .setExtension('KHR_materials_unlit', unlit.createUnlit())
      .setBaseColorTexture(texture)
      .setBaseColorFactor([r, g, b, 1])
      .setAlphaMode(spec.blend ? 'BLEND' : 'OPAQUE')
      .setDoubleSided(false)
    material.getBaseColorTextureInfo()?.setWrapS(TextureInfo.WrapMode.CLAMP_TO_EDGE).setWrapT(TextureInfo.WrapMode.CLAMP_TO_EDGE)

    const mesh = doc.createMesh(name)
    for (const primitive of primitives) {
      mesh.addPrimitive(doc.createPrimitive()
        .setAttribute('POSITION', accessor('VEC3', primitive.positions))
        .setAttribute('NORMAL', accessor('VEC3', primitive.normals))
        .setAttribute('TEXCOORD_0', accessor('VEC2', primitive.uvs))
        .setIndices(accessor('SCALAR', primitive.indices))
        .setMaterial(material))
    }
    root.addChild(doc.createNode(name)
      .setTranslation([...relative.position])
      .setRotation([...relative.rotation])
      .setScale([...relative.scale])
      .setMesh(mesh))
  }
  return new NodeIO().registerExtensions([KHRMaterialsUnlit]).writeBinary(doc)
}
