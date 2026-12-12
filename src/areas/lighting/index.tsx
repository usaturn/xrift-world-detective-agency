// 移植元: usaturn/reso-world-detective-agency の 4d6a09725a5dc8b9abc3c5c7211810b271a1a9d9。
// ReflectionProbe 2 個と環境マップは省く。影と昼の空も置かない。
// 廊下の補助灯は置かず、全区画を合わせた廊下の明るさの確認は integration に残す。
import { Skybox } from '@xrift/world-components'
import { useState } from 'react'
import { Object3D } from 'three'
import { HEMISPHERE, NIGHT_SKY, placeLights } from './lights'

const lights = placeLights()
type PlacedSpot = Extract<(typeof lights)[number], { kind: 'spot' }>

function DirectedSpot({ light }: { light: PlacedSpot }) {
  const [target] = useState(() => new Object3D())
  return (
    <>
      {/* ライトと同じ親に置き、ターゲットのワールド行列も更新させる。 */}
      <primitive object={target} position={light.target} />
      <spotLight {...light.props} target={target} />
    </>
  )
}

export function LightingArea() {
  return (
    <>
      <Skybox {...NIGHT_SKY} />
      <hemisphereLight args={[HEMISPHERE.skyColor, HEMISPHERE.groundColor, HEMISPHERE.intensity]} />
      {lights.map((light) => (
        light.kind === 'spot'
          ? <DirectedSpot key={light.props.name} light={light} />
          : <pointLight key={light.props.name} {...light.props} />
      ))}
    </>
  )
}
