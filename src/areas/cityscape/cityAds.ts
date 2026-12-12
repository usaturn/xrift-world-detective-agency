import { Mesh, Texture } from 'three'
import type { Material, Object3D } from 'three'

export interface CityAdBinding {
  readonly texture: Texture
  readonly phaseSeconds: number
  readonly frameSeconds: number
  readonly frames: number
  readonly columns: number
  readonly rows: number
  currentFrame: number
}

export function bindCityAds(scene: Object3D): CityAdBinding[] {
  const materials = new Set<Material>()
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return
    const meshMaterials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of meshMaterials) {
      // 袖看板の表裏に GLTFLoader が別々の material を割り当てても、extras は両方に残る。
      if (typeof material.userData.cityAdPhaseSeconds === 'number') materials.add(material)
    }
  })

  const bindings: CityAdBinding[] = []
  for (const material of materials) {
    if (!('map' in material) || !(material.map instanceof Texture)) continue
    // 広告のコマ数・秒数・行列は GLB の生成時に検証済み。
    const {
      cityAdPhaseSeconds: phaseSeconds,
      cityAdFrameSeconds: frameSeconds,
      cityAdFrames: frames,
      cityAdColumns: columns,
      cityAdRows: rows,
    } = material.userData
    const texture = material.map.clone()
    texture.repeat.set(1 / columns, 1 / rows)
    texture.needsUpdate = true
    material.map = texture
    bindings.push({ texture, phaseSeconds, frameSeconds, frames, columns, rows, currentFrame: -1 })
  }
  updateCityAds(bindings, 0)
  return bindings
}

export function updateCityAds(bindings: readonly CityAdBinding[], seconds: number): void {
  for (const binding of bindings) {
    const { texture, phaseSeconds, frameSeconds, frames, columns, rows } = binding
    const frame = Math.floor((seconds + phaseSeconds) / frameSeconds) % frames
    if (frame === binding.currentFrame) continue

    const column = frame % columns
    const row = Math.floor(frame / columns)
    // コマ割りは左上から右へ、次の段へと進む。GLTFLoader の flipY=false では v=0 が画像の上端。
    texture.offset.set(column / columns, row / rows)
    binding.currentFrame = frame
  }
}
