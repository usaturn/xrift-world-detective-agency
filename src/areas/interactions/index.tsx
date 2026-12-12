// interactions 区画（自動ドア・動く小物・座席・鏡）
import { AutoDoor } from './AutoDoor'
import { MirrorSurface } from './MirrorSurface'
import { MovingProps } from './MovingProps'
import { Seats } from './Seats'

export function InteractionsArea() {
  return (
    <>
      <AutoDoor />
      <MovingProps />
      <Seats />
      <MirrorSurface />
    </>
  )
}
