/** 移植元（Resonite、content/shell.json の Slot `spawn`）の値。three.js の座標へは src/lib/coords.ts で変換する */
export const SOURCE_SPAWN = {
  position: [24, 0, -2],
  rotation: [0, -0.70710678, 0, 0.70710678],
  radius: 0.8,
} as const
