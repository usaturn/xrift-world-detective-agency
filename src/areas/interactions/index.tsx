// interactions 区画（自動ドア・動く小物・座席・鏡）
import { AutoDoor } from './AutoDoor'
import { MovingProps } from './MovingProps'

export function InteractionsArea() {
  return (
    <>
      <AutoDoor />
      <MovingProps />
    </>
  )
}
