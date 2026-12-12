// 位置・回転・拡大率（TRS）の合成。座標系によらない計算で、Resonite の座標にも three.js の座標にも使う。

import type { Quat, Vec3 } from '../../src/lib/coords.ts'
import { ConvertError } from './errors.ts'

export interface Trs {
  readonly position: Vec3
  readonly rotation: Quat
  readonly scale: Vec3
}

export const IDENTITY_TRS: Trs = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }

const EPSILON = 1e-6

/** v′ = q v q* */
export function rotateVector(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q
  const [vx, vy, vz] = v
  const tx = 2 * (y * vz - z * vy)
  const ty = 2 * (z * vx - x * vz)
  const tz = 2 * (x * vy - y * vx)
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)]
}

/** a の後ろに b（親 a・子 b） */
export function multiplyQuat(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

export function normalizeQuat(q: Quat): Quat {
  const length = Math.hypot(q[0], q[1], q[2], q[3])
  if (length < EPSILON) throw new ConvertError(`回転の四元数の長さが 0 です: [${q.join(', ')}]`)
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length]
}

function conjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]]
}

function isUniform(scale: Vec3): boolean {
  return Math.abs(scale[0] - scale[1]) <= EPSILON && Math.abs(scale[1] - scale[2]) <= EPSILON
}

function isIdentityRotation(q: Quat): boolean {
  return Math.abs(q[0]) <= EPSILON && Math.abs(q[1]) <= EPSILON && Math.abs(q[2]) <= EPSILON
}

/**
 * 親の変換に子の変換を重ねる。
 * 親の拡大率が一様でなく、子が回転を持つと、結果は位置・回転・拡大率では表せない（せん断になる）ので誤りにする。
 */
export function composeTrs(parent: Trs, child: Trs): Trs {
  if (!isUniform(parent.scale) && !isIdentityRotation(child.rotation)) {
    throw new ConvertError(
      `一様でない拡大率 [${parent.scale.join(', ')}] の下に回転した Slot があり、位置・回転・拡大率で表せません`,
    )
  }
  return {
    position: transformPoint(parent, child.position),
    rotation: normalizeQuat(multiplyQuat(parent.rotation, child.rotation)),
    scale: [parent.scale[0] * child.scale[0], parent.scale[1] * child.scale[1], parent.scale[2] * child.scale[2]],
  }
}

/** root から見た world（composeTrs(root, 戻り値) が world になる変換） */
export function relativeTrs(root: Trs, world: Trs): Trs {
  const inverse = conjugate(root.rotation)
  const offset = rotateVector(inverse, [
    world.position[0] - root.position[0],
    world.position[1] - root.position[1],
    world.position[2] - root.position[2],
  ])
  const rotation = normalizeQuat(multiplyQuat(inverse, world.rotation))
  if (!isUniform(root.scale) && !isIdentityRotation(rotation)) {
    throw new ConvertError(
      `一様でない拡大率 [${root.scale.join(', ')}] の配置の中に回転した Slot があり、相対変換を表せません`,
    )
  }
  return {
    position: [offset[0] / root.scale[0], offset[1] / root.scale[1], offset[2] / root.scale[2]],
    rotation,
    scale: [world.scale[0] / root.scale[0], world.scale[1] / root.scale[1], world.scale[2] / root.scale[2]],
  }
}

export function transformPoint(t: Trs, p: Vec3): Vec3 {
  const rotated = rotateVector(t.rotation, [p[0] * t.scale[0], p[1] * t.scale[1], p[2] * t.scale[2]])
  return [t.position[0] + rotated[0], t.position[1] + rotated[1], t.position[2] + rotated[2]]
}
