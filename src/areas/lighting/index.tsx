// lighting 区画（光）。この区画の子が中身を置き換える。いまは全体を照らす仮の光だけを置く。
export function LightingArea() {
  return (
    <>
      <ambientLight intensity={1.2} />
      <hemisphereLight args={['#ffffff', '#3a3f55', 1.0]} />
      {/* 向きのある光が無いと、法線マップの凹凸と面の向きが画面で読めない */}
      <directionalLight position={[12, 6, 4]} intensity={1.5} />
    </>
  )
}
