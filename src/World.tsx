import { CityscapeArea } from './areas/cityscape'
import { DakArea } from './areas/dak'
import { DisplaysArea } from './areas/displays'
import { FurnishingsArea } from './areas/furnishings'
import { InteractionsArea } from './areas/interactions'
import { LightingArea } from './areas/lighting'
import { ShellArea } from './areas/shell'
import { SignageArea } from './areas/signage'
import { Spawn } from './components/Spawn'

export interface WorldProps {
  position?: [number, number, number]
  scale?: number
}

/**
 * ワールドの入口。区画のコンポーネントとスポーンを並べるだけにする（中身は src/areas/<区画>/ に書く）。
 * 配置データの座標は、この group の中の座標（World の原点から）を指す。
 */
export const World: React.FC<WorldProps> = ({ position = [0, 0, 0], scale = 1 }) => {
  return (
    <group position={position} scale={scale}>
      <ShellArea />
      <FurnishingsArea />
      <CityscapeArea />
      <LightingArea />
      <InteractionsArea />
      <DakArea />
      <DisplaysArea />
      <SignageArea />
      <Spawn />
    </group>
  )
}
