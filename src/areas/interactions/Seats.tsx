import { Seat } from '@xrift/world-components'
import seatsData from './seats.json'
import { parseSeatFile } from './seats'

const { seats } = parseSeatFile(seatsData)
const rearExitKinds = new Set(['table-chair', 'bar-stool', 'boss-chair'])
const rearExitOffset = { forward: -0.6 }

export function Seats() {
  return (
    <>
      {seats.map((seat) => (
        <Seat
          key={seat.id}
          id={seat.id}
          position={seat.position}
          quaternion={seat.rotation}
          exitOffset={rearExitKinds.has(seat.kind) ? rearExitOffset : undefined}
        >
          <mesh position={seat.touch.center}>
            <boxGeometry args={[...seat.touch.size]} />
            <meshBasicMaterial colorWrite={false} depthWrite={false} />
          </mesh>
        </Seat>
      ))}
    </>
  )
}
