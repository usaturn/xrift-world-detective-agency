// 窓の外の街並みを配置し、街頭広告を時間で切り替える。
import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useXRift } from '@xrift/world-components'
import { Suspense, useMemo } from 'react'
import { assetUrl } from '../../lib/assets'
import { bindCityAds, updateCityAds } from './cityAds'

function Cityscape() {
  const { baseUrl } = useXRift()
  const { scene } = useGLTF(assetUrl(baseUrl, 'cityscape', 'cityscape.glb'))
  const bindings = useMemo(() => {
    const ads = bindCityAds(scene)
    if (ads.length === 0) console.error('cityscape.glb に切り替え対象の広告がありません')
    return ads
  }, [scene])
  useFrame((state) => updateCityAds(bindings, state.clock.elapsedTime))
  return <primitive object={scene} />
}

export function CityscapeArea() {
  return (
    <Suspense fallback={null}>
      <Cityscape />
    </Suspense>
  )
}
