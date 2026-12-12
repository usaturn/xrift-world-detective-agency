// content/display.json の表示枠の値。座標は Resonite のまま保持する。

export type SourceVec3 = readonly [number, number, number]
export type SourceQuat = readonly [number, number, number, number]

export interface DisplayImage {
  /** 移植元の checkout の root からの相対パス */
  readonly source: string
  /** public/displays/ のファイル名 */
  readonly file: string
  /** 縮小後の幅・高さ（px） */
  readonly width: number
  readonly height: number
}

export interface SourceFrame {
  /** 状態の名前（displays-<name>-index）と Interactable の id に使う */
  readonly name: 'partition' | 'ar-desk' | 'ar-reception'
  /** Resonite の座標 */
  readonly position: SourceVec3
  readonly rotation: SourceQuat
  readonly surface: 'partition' | 'ar'
  readonly images: readonly DisplayImage[]
  /** Resonite のローカルの座標 */
  readonly panelPosition: SourceVec3
  readonly panelScale: number
  /** RGBA（0〜1） */
  readonly tint: SourceQuat
}

function displayImage(directory: 'partition' | 'ar', file: string, width: number, height: number): DisplayImage {
  return { source: `assets/images/${directory}/${file}`, file, width, height }
}

const partitionImage = (file: string) => displayImage('partition', file, 1120, 640)
const arImage = (file: string) => displayImage('ar', file, 960, 540)

export const SOURCE_FRAMES: readonly SourceFrame[] = [
  {
    name: 'partition',
    position: [10.16, 1.45, 0.08],
    rotation: [0, 1, 0, 0],
    surface: 'partition',
    images: [
      partitionImage('partition-01-nik-emblem.png'),
      partitionImage('partition-02-privacy.png'),
      partitionImage('partition-03-open.png'),
      partitionImage('partition-04-away.png'),
    ],
    panelPosition: [0, 0, 0],
    panelScale: 0.0011,
    tint: [0.92, 0.92, 0.92, 1],
  },
  {
    name: 'ar-desk',
    position: [20.75, 1.5, 11.3],
    rotation: [-0.024471, 0.9547282, 0.0820036, 0.2849046],
    surface: 'ar',
    images: [
      arImage('ar-desk-1-inbox.png'),
      arImage('ar-desk-2-ledger.png'),
      arImage('ar-desk-3-nik-board.png'),
      arImage('ar-desk-4-cameras.png'),
    ],
    panelPosition: [0, -0.263, 0],
    panelScale: 0.0009,
    tint: [1, 1, 1, 0.82],
  },
  {
    name: 'ar-reception',
    position: [10.75, 1.55, 2.85],
    rotation: [0.0153234, 0.5463796, -0.0099988, 0.8373377],
    surface: 'ar',
    images: [arImage('ar-reception-1-welcome.png'), arImage('ar-reception-2-guide.png'), arImage('ar-reception-3-status.png')],
    panelPosition: [0, -0.263, 0],
    panelScale: 0.0009,
    tint: [1, 1, 1, 0.82],
  },
]

export const OVERLAY_IMAGE: DisplayImage = displayImage('ar', 'ar-overlay.png', 640, 380)
