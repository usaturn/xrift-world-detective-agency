import { PlacedModel } from '../../lib/PlacedModel'
import { parsePlacementFile } from '../../lib/placement'
import { BarMenuFace } from './BarMenuFace'
import barMenuFrameData from './placements/bar-menu-frame.json'
import corridorSignsData from './placements/corridor-signs.json'
import signBandData from './placements/sign-band.json'

const barMenuFrame = parsePlacementFile(barMenuFrameData)
const corridorSigns = parsePlacementFile(corridorSignsData)
const signBand = parsePlacementFile(signBandData)

export function SignageArea() {
  return (
    <>
      <PlacedModel file={barMenuFrame} />
      <PlacedModel file={corridorSigns} />
      <PlacedModel file={signBand} />
      <BarMenuFace />
    </>
  )
}
