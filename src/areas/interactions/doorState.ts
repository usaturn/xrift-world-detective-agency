export interface DoorState {
  readonly open: boolean
  readonly busyAt: number
  readonly amount: number
}

export const INITIAL_DOOR_STATE: DoorState = { open: false, busyAt: 0, amount: 0 }
export const DOOR_NEAR_RADIUS = 2
export const DOOR_CLOSE_DELAY = 2
export const DOOR_STROKE_SECONDS = 0.6
export const DOOR_SLIDE = 1.2

type SourceVec3 = readonly [number, number, number]
export const DOOR_CENTER_SOURCE: SourceVec3 = [7.5, 0, 0]
export const DOOR_LEAVES_SOURCE = {
  west: { closed: [6.875, 0, -0.11], open: [5.675, 0, -0.11] },
  east: { closed: [8.125, 0, -0.11], open: [9.325, 0, -0.11] },
} as const

export function stepDoor(state: DoorState, near: boolean, now: number, dt: number): DoorState {
  const busyAt = near || !state.open ? now : state.busyAt
  let open = state.open
  if (near) open = true
  else if (open && now - busyAt >= DOOR_CLOSE_DELAY) open = false
  const travel = Math.max(0, dt) / DOOR_STROKE_SECONDS
  const amount = open ? Math.min(1, state.amount + travel) : Math.max(0, state.amount - travel)
  return { open, busyAt, amount }
}

export function easedAmount(amount: number): number {
  return amount * amount * (3 - 2 * amount)
}

export function isNear(dx: number, dz: number): boolean {
  return dx * dx + dz * dz <= DOOR_NEAR_RADIUS ** 2
}
