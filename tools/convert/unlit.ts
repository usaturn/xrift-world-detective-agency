import type { Document, Material, Texture } from '@gltf-transform/core'
import { TextureInfo } from '@gltf-transform/core'
import { KHRMaterialsUnlit } from '@gltf-transform/extensions'

export interface UnlitMaterialOptions {
  readonly name: string
  /** 線形 RGBA。アルファは色空間の変換をしない。 */
  readonly color: readonly [number, number, number, number]
  readonly alphaMode: 'OPAQUE' | 'MASK' | 'BLEND'
  readonly alphaCutoff?: number
  readonly doubleSided: boolean
  readonly texture?: { readonly texture: Texture; readonly wrap: 'repeat' | 'clamp' }
}

export function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

export function createUnlitMaterial(doc: Document, unlit: KHRMaterialsUnlit, spec: UnlitMaterialOptions): Material {
  const material = doc.createMaterial(spec.name)
    .setExtension(KHRMaterialsUnlit.EXTENSION_NAME, unlit.createUnlit())
    .setBaseColorFactor([...spec.color])
    .setAlphaMode(spec.alphaMode)
    .setDoubleSided(spec.doubleSided)
  if (spec.alphaMode === 'MASK' && spec.alphaCutoff !== undefined) material.setAlphaCutoff(spec.alphaCutoff)
  if (spec.texture !== undefined) {
    const wrap = spec.texture.wrap === 'repeat' ? TextureInfo.WrapMode.REPEAT : TextureInfo.WrapMode.CLAMP_TO_EDGE
    material.setBaseColorTexture(spec.texture.texture)
    material.getBaseColorTextureInfo()!.setWrapS(wrap).setWrapT(wrap)
  }
  return material
}
