// 座標の変換（Resonite の左手系から three.js の右手系へ）。
// Z を反転する鏡映 M = diag(1, 1, -1) で写す。式の理由は docs/porting.md の「座標の変換」。
// 変換スクリプト（tools/convert）が Node からそのまま読むので、import を持たない。

export type Vec3 = readonly [number, number, number]
/** x, y, z, w */
export type Quat = readonly [number, number, number, number]
export type Uv = readonly [number, number]

// JSON に -0 を書かないよう、0 は 0 のまま返す。
function negate(value: number): number {
  return value === 0 ? 0 : -value
}

/** 位置・頂点の位置・当たり判定の中心・Offset: (x, y, z) → (x, y, −z) */
export function toThreePosition(p: Vec3): Vec3 {
  return [p[0], p[1], negate(p[2])]
}

/** 法線: (x, y, z) → (x, y, −z) */
export function toThreeDirection(d: Vec3): Vec3 {
  return [d[0], d[1], negate(d[2])]
}

/** Slot の回転: (x, y, z, w) → (−x, −y, z, w) */
export function toThreeQuaternion(q: Quat): Quat {
  return [negate(q[0]), negate(q[1]), q[2], q[3]]
}

/** 接線: (x, y, z, w) → (x, y, −z, −w)。鏡映で従法線の向きが変わるので w の符号も反転する。 */
export function toThreeTangent(t: Quat): Quat {
  return [t[0], t[1], negate(t[2]), negate(t[3])]
}

/** UV: (u, v) → (u, 1 − v)。glTF は画像の左上が原点。 */
export function toThreeUv(uv: Uv): Uv {
  return [uv[0], 1 - uv[1]]
}

/** 三角形: (a, b, c) → (a, c, b)。鏡映で入れ替わる表裏を戻す。 */
export function toThreeTriangle<T>(t: readonly [T, T, T]): [T, T, T] {
  return [t[0], t[2], t[1]]
}

/** three.js の四元数の Y 軸まわりの角度（度、0 以上 360 未満）。three.js の Euler `YXZ` の y と同じ。 */
export function yawDegrees(q: Quat): number {
  const [x, y, z, w] = q
  const degrees = (Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)) * 180) / Math.PI
  const normalized = ((degrees % 360) + 360) % 360
  return normalized === 0 ? 0 : normalized
}
