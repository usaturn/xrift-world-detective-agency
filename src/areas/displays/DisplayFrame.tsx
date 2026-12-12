import { useTexture } from '@react-three/drei'
import { useInstanceState, useXRift } from '@xrift/world-components'
import { Suspense, useLayoutEffect } from 'react'
import { SRGBColorSpace } from 'three'
import { assetUrl } from '../../lib/assets'
import { toThreePosition, toThreeQuaternion } from '../../lib/coords'
import { ControlPanel } from './ControlPanel'
import { OVERLAY_IMAGE, type SourceFrame } from './frames'
import { ArSurface, PartitionSurface } from './surfaces'

export function validIndex(value: unknown, count: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < count ? value : 0
}

interface FaceProps {
  frame: SourceFrame
  index: number
}

function useDisplayTextures(frame: SourceFrame) {
  const { baseUrl } = useXRift()
  const isPartition = frame.surface === 'partition'
  // AR の重ね画像も同じ読み込みに含める。最後の要素なので画像の番号には影響しない。
  const images = isPartition ? frame.images : [...frame.images, OVERLAY_IMAGE]
  const textures = useTexture(images.map((image) => assetUrl(baseUrl, 'displays', image.file)))

  useLayoutEffect(() => {
    for (const texture of textures) {
      // 読み込み済みのテクスチャ（AR の重ね画像など）はキャッシュで共有される。
      if (texture.colorSpace === SRGBColorSpace && (!isPartition || !texture.flipY)) continue
      texture.colorSpace = SRGBColorSpace
      // 仕切りの UV は glTF と同じく画像の左上が原点。
      if (isPartition) texture.flipY = false
      texture.needsUpdate = true
    }
  }, [isPartition, textures])

  return textures
}

function ArFace({ frame, index }: FaceProps) {
  const textures = useDisplayTextures(frame)
  return <ArSurface texture={textures[index]} overlay={textures[frame.images.length]} tint={frame.tint} />
}

function PartitionFace({ frame, index }: FaceProps) {
  const textures = useDisplayTextures(frame)
  return <PartitionSurface texture={textures[index]} tint={frame.tint} />
}

export function DisplayFrame({ frame }: { frame: SourceFrame }) {
  const [stored, setStored] = useInstanceState<number>(`displays-${frame.name}-index`, 0)
  const count = frame.images.length
  const index = validIndex(stored, count)
  const onPrev = () => setStored((prev) => (validIndex(prev, count) - 1 + count) % count)
  const onNext = () => setStored((prev) => (validIndex(prev, count) + 1) % count)

  return (
    <>
      <group position={toThreePosition(frame.position)} quaternion={toThreeQuaternion(frame.rotation)}>
        <ControlPanel frame={frame} index={index} onPrev={onPrev} onNext={onNext} />
        {frame.surface === 'ar' && (
          <Suspense fallback={null}>
            <ArFace frame={frame} index={index} />
          </Suspense>
        )}
      </group>
      {/* 仕切りの表示面には JSON の配置を使うため、枠の変換を重ねない。 */}
      {frame.surface === 'partition' && (
        <Suspense fallback={null}>
          <PartitionFace frame={frame} index={index} />
        </Suspense>
      )}
    </>
  )
}
