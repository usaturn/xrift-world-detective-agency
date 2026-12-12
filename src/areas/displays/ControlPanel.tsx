import { Interactable } from '@xrift/world-components'
import { Color, DoubleSide } from 'three'
import { toThreePosition } from '../../lib/coords'
import type { SourceFrame } from './frames'

const background = new Color(0.025, 0.04, 0.065)
const button = new Color(0.05, 0.28, 0.36)
const highlight = new Color(0.75, 0.97, 1)
const inactive = new Color(0.2, 0.3, 0.35)

interface ArrowButtonProps {
  frame: SourceFrame
  direction: 'prev' | 'next'
  onInteract: () => void
}

function ArrowButton({ frame, direction, onInteract }: ArrowButtonProps) {
  const s = frame.panelScale
  const prev = direction === 'prev'
  const x = (prev ? -156 : 156) * s
  return (
    <Interactable
      id={`displays-${frame.name}-${direction}`}
      interactionText={prev ? '前の画像' : '次の画像'}
      onInteract={onInteract}
    >
      <mesh position={[x, 0, 0.002]}>
        <planeGeometry args={[60 * s, 56 * s]} />
        <meshBasicMaterial color={button} toneMapped={false} />
      </mesh>
      <mesh position={[x, 0, 0.004]} rotation={[0, 0, prev ? Math.PI : 0]}>
        <circleGeometry args={[18 * s, 3]} />
        <meshBasicMaterial color={highlight} toneMapped={false} />
      </mesh>
    </Interactable>
  )
}

interface ControlPanelProps {
  frame: SourceFrame
  index: number
  onPrev: () => void
  onNext: () => void
}

export function ControlPanel({ frame, index, onPrev, onNext }: ControlPanelProps) {
  const s = frame.panelScale
  const middle = (frame.images.length - 1) / 2
  return (
    <group position={toThreePosition(frame.panelPosition)}>
      <group position={[0, 34 * s, 0]}>
        <mesh>
          <planeGeometry args={[388 * s, 72 * s]} />
          <meshBasicMaterial color={background} side={DoubleSide} toneMapped={false} />
        </mesh>
        <ArrowButton frame={frame} direction="prev" onInteract={onPrev} />
        {frame.images.map((image, i) => (
          <mesh key={image.file} position={[(i - middle) * 28 * s, 0, 0.002]}>
            <circleGeometry args={[7 * s, 16]} />
            <meshBasicMaterial color={i === index ? highlight : inactive} toneMapped={false} />
          </mesh>
        ))}
        <ArrowButton frame={frame} direction="next" onInteract={onNext} />
      </group>
    </group>
  )
}
