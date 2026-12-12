// furnishings 区画（家具・小物）。この区画の子が中身を置き換える。いまは見本の boss-desk-v1 だけを置く。
import { PlacedModel } from '../../lib/PlacedModel'
import { parsePlacementFile } from '../../lib/placement'
import bossDeskData from './placements/boss-desk-v1.json'

const bossDesk = parsePlacementFile(bossDeskData)

export function FurnishingsArea() {
  return <PlacedModel file={bossDesk} />
}
