import type { Material, Mesh, Object3D, VideoTexture } from 'three'

type VideoMaterial = Material & {
  map?: unknown
  uniforms?: Record<string, { value: unknown }>
}

function isVideoTexture(value: unknown): value is VideoTexture {
  return typeof value === 'object' && value !== null &&
    'isVideoTexture' in value && value.isVideoTexture === true
}

function collectMaterialTextures(material: VideoMaterial, textures: Set<VideoTexture>) {
  if (isVideoTexture(material.map)) textures.add(material.map)
  if (material.uniforms) {
    for (const { value } of Object.values(material.uniforms)) {
      if (isVideoTexture(value)) textures.add(value)
    }
  }
}

export function findVideoTextures(target: Object3D, visibleOnly: boolean): VideoTexture[] {
  const textures = new Set<VideoTexture>()
  const visit = (object: Object3D) => {
    const mesh = object as Mesh
    if (!mesh.isMesh) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const material of materials) {
      if (!visibleOnly || material.visible) collectMaterialTextures(material, textures)
    }
  }
  if (visibleOnly) target.traverseVisible(visit)
  else target.traverse(visit)
  return [...textures]
}
