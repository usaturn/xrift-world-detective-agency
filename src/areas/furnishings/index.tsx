// furnishings 区画（家具・小物）。tools/areas/furnishings/convert.ts が生成した配置データをもとに、55 種の家具と小物を計 68 か所に置く。
import { PlacedModel } from '../../lib/PlacedModel'
import { parsePlacementFile } from '../../lib/placement'
import { PLACEMENT_DATA } from './placementFiles'

const FILES = PLACEMENT_DATA.map(parsePlacementFile)

export function FurnishingsArea() {
  return (
    <>
      {FILES.map((file) => (
        <PlacedModel key={file.source.bundle ?? file.model ?? ''} file={file} />
      ))}
    </>
  )
}
