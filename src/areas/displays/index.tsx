// displays 区画（表示枠 3 か所）。仕切り・所長机・受付に画像を切り替えられる表示枠を置く。
import { DisplayFrame } from './DisplayFrame'
import { SOURCE_FRAMES } from './frames'

export function DisplaysArea() {
  return SOURCE_FRAMES.map((frame) => <DisplayFrame key={frame.name} frame={frame} />)
}
