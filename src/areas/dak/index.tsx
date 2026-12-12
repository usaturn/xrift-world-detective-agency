// dak 区画（西の壁の DAK の大画面）。枠を置く。
import { PlacedModel } from '../../lib/PlacedModel'
import { parsePlacementFile } from '../../lib/placement'
import frameData from './placements/dak-frame-v1.json'

const frame = parsePlacementFile(frameData)

export function DakArea() {
  return <PlacedModel file={frame} />
}
