// shell 区画: office・window・corridor・partition・台座の GLB と、shell-colliders の箱 28 個を置く。
// SignBand・CorridorAd1/2・DirectoryBoard・Nameplate1〜3・PartitionDisplay は signage・displays の担当。
// 台座は見た目だけを置き、当たり判定は外す（Issue #8）。
import { PlacedModel } from '../../lib/PlacedModel'
import { parsePlacementFile, type PlacementFile } from '../../lib/placement'
import corridorData from './placements/corridor-v1.json'
import officeData from './placements/office-v1.json'
import pedestalData from './placements/packer-pedestal-v1.json'
import partitionData from './placements/partition-v1.json'
import shellCollidersData from './placements/shell-colliders.json'
import windowData from './placements/window-v1.json'

const office = parsePlacementFile(officeData)
const windowModel = parsePlacementFile(windowData)
const corridor = parsePlacementFile(corridorData)
const partition = parsePlacementFile(partitionData)
const shellColliders = parsePlacementFile(shellCollidersData)
const pedestal = parsePlacementFile(pedestalData)
const pedestalVisuals: PlacementFile = {
  ...pedestal,
  placements: pedestal.placements.map((placement) => ({ ...placement, colliders: [] })),
}

export function ShellArea() {
  return (
    <>
      <PlacedModel file={office} />
      <PlacedModel file={windowModel} />
      <PlacedModel file={corridor} />
      <PlacedModel file={partition} />
      <PlacedModel file={pedestalVisuals} />
      <PlacedModel file={shellColliders} />
    </>
  )
}
