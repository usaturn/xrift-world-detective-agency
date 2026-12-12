// dak 区画（西の壁の DAK の大画面）。枠と、待ち受け付きの動画画面を置く。
import { PlacedModel } from '../../lib/PlacedModel'
import { parsePlacementFile } from '../../lib/placement'
import { DakScreen } from './DakScreen'
import frameData from './placements/dak-frame-v1.json'

const frame = parsePlacementFile(frameData)

export function DakArea() {
  return (
    <>
      <PlacedModel file={frame} />
      <DakScreen />
    </>
  )
}
