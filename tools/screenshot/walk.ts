// 開発サーバーで歩行を計測する。使い方は docs/porting.md。
import path from 'node:path'
import { parseArgs } from 'node:util'
import type { Locator, Page } from 'playwright-core'
import sharp from 'sharp'
import { SOURCE_SPAWN } from '../../src/constants.ts'
import { DOOR_CENTER_SOURCE } from '../../src/areas/interactions/doorState.ts'
import type { Vec3 } from '../../src/lib/coords.ts'
import { hideOverlays, launchBrowser, openPreview, saveJpeg, waitForStats, writeJson } from './capture.ts'

declare global {
  interface Window {
    __xriftPortCaptureFrame?: string | null
  }
}

const VIEWPORT = { width: 640, height: 360 }
// 0.77.1 の物理は描画ごとに可変刻み。50 ms × 5 m/s = 0.25 m < カプセル半径 0.4 m。
const STEP_MS = 50
const PLAYER_RADIUS = 0.4
const WALL_CONTACT_TOLERANCE = STEP_MS / 1000 * 5
const FLOOR_MIN_Y = -0.5
const MAX_STEP_METERS = 1.5
const MIN_DOOR_SIDE_DISTANCE = 0.6
const DOOR_X_RANGE = [6.7, 8.3] as const
const DOOR_Z = DOOR_CENTER_SOURCE[2]

type Range = readonly [min: number, max: number]
type Axis = 'x' | 'z'
type Limit = { axis: Axis; at: number; test: 'atMost' | 'atLeast' }
type Segment = {
  id: string
  key?: 'w' | 'a' | 's' | 'd'
  holdMs: number
  expected: { x: Range; z: Range }
  stopAt?: Limit
  wall?: Limit
  door?: 'north' | 'south'
  screenshot?: 'door' | 'end'
  minWest?: number
}

type Sample = { elapsedMs: number; frame: number | null; player: Vec3 | null }
type Result = {
  segment: Segment
  samples: Sample[]
  screenshot: string | null
  passed: boolean
  failures: string[]
}

// 押している間に、中心が壁の面−半径を 1 ステップの歩幅より大きく越えたら不合格。
function wallLimit(axis: Axis, face: number): Limit {
  return { axis, at: face - PLAYER_RADIUS + WALL_CONTACT_TOLERANCE, test: 'atMost' }
}

// 範囲はすべて移植元の X・Z。shell-colliders.json の廊下側の仕切りの面は Z=-0.06（開口 X=6.30〜8.70）、
// 東外壁の内側は X=25、X=16 付近の窓の内側は Z≒16.01。
// 移動区間は到達を確認したら離す。壁を押す区間は途中で止めず、holdMs の間ずっと押す。
// 視点はスポーン時の西向きのまま（W=西、S=東、D=北、A=南）。
const DESKTOP: Segment[] = [
  { id: 'west-corridor', key: 'w', holdMs: 3_200, stopAt: { axis: 'x', at: 12.5, test: 'atMost' }, expected: { x: [11.5, 12.6], z: [-2.4, -1.6] } },
  { id: 'push-partition', key: 'd', holdMs: 1_600, expected: { x: [11.5, 12.6], z: [-0.7, -0.3] }, wall: wallLimit('z', -0.06) },
  { id: 'clear-partition', key: 'a', holdMs: 1_400, stopAt: { axis: 'z', at: -1.75, test: 'atMost' }, expected: { x: [11.5, 12.6], z: [-2.4, -1.4] } },
  { id: 'approach-door', key: 'w', holdMs: 2_000, stopAt: { axis: 'x', at: 7.85, test: 'atMost' }, expected: { x: [7.05, 7.95], z: [-2.4, -1.4] } },
  { id: 'enter-office', key: 'd', holdMs: 3_200, stopAt: { axis: 'z', at: 4.05, test: 'atLeast' }, expected: { x: [7, 8], z: [3.9, 4.8] }, door: 'north', screenshot: 'door' },
  { id: 'east-office', key: 's', holdMs: 2_600, stopAt: { axis: 'x', at: 15.8, test: 'atLeast' }, expected: { x: [15.8, 16.5], z: [3.9, 4.8] } },
  { id: 'push-window', key: 'd', holdMs: 3_300, expected: { x: [15.6, 16.7], z: [15.4, 15.85] }, wall: wallLimit('z', 16.01), screenshot: 'end' },
  { id: 'clear-window', key: 'a', holdMs: 3_200, stopAt: { axis: 'z', at: 4.6, test: 'atMost' }, expected: { x: [15.5, 16.8], z: [4.0, 4.7] } },
  { id: 'west-office', key: 'w', holdMs: 2_600, stopAt: { axis: 'x', at: 7.85, test: 'atMost' }, expected: { x: [7.05, 7.95], z: [4.0, 4.7] } },
  { id: 'exit-office', key: 'a', holdMs: 3_000, stopAt: { axis: 'z', at: -1.9, test: 'atMost' }, expected: { x: [7, 8], z: [-2.65, -1.75] }, door: 'south', screenshot: 'door' },
  { id: 'east-corridor', key: 's', holdMs: 4_000, stopAt: { axis: 'x', at: 23.65, test: 'atLeast' }, expected: { x: [23.5, 24.4], z: [-2.65, -1.75] } },
  { id: 'push-east-wall', key: 's', holdMs: 1_600, expected: { x: [24.4, 24.85], z: [-2.65, -1.75] }, wall: wallLimit('x', 25) },
  { id: 'return-to-spawn', key: 'w', holdMs: 1_000, stopAt: { axis: 'x', at: 24.3, test: 'atMost' }, expected: { x: [23.45, 24.55], z: [-2.55, -1.45] }, screenshot: 'end' },
]
const MOBILE: Segment = {
  id: 'joystick-west', holdMs: 550, expected: { x: [20, 23], z: [-2.55, -1.45] }, minWest: 1,
}

function inRange(value: number, [min, max]: Range) {
  return min <= value && value <= max
}

function satisfies(point: Vec3, { axis, at, test }: Limit) {
  const value = point[axis === 'x' ? 0 : 2]
  return test === 'atMost' ? value <= at : value >= at
}

function validPoint(point: Vec3 | null): point is Vec3 {
  return point !== null && point.every(Number.isFinite)
}

function assess(segment: Segment, samples: Sample[], previous: Sample | undefined): string[] {
  const failures: string[] = []
  const points = samples.flatMap(({ player }) => validPoint(player) ? [player] : [])
  if (points.length !== samples.length) failures.push('プレイヤーの位置が取れない観測があります')
  if (points.some((point) => point[1] < FLOOR_MIN_Y)) failures.push(`足元が床より ${-FLOOR_MIN_Y} m を超えて下がりました`)
  let prior = previous?.player ?? null
  for (const point of points) {
    if (validPoint(prior) && Math.hypot(point[0] - prior[0], point[1] - prior[1], point[2] - prior[2]) > MAX_STEP_METERS) {
      failures.push(`観測の間に ${MAX_STEP_METERS} m を超える移動がありました（落下後のリスポーンなど）`)
      break
    }
    prior = point
  }
  const wall = segment.wall
  if (wall && points.some((point) => !satisfies(point, wall))) failures.push('壁の向こう側に位置を観測しました')

  const start = samples[0]?.player ?? null
  const end = samples.at(-1)?.player ?? null
  if (!validPoint(end) || !inRange(end[0], segment.expected.x) || !inRange(end[2], segment.expected.z)) {
    failures.push('区間の終点が期待範囲にありません')
  }
  if (segment.minWest !== undefined && (!validPoint(start) || !validPoint(end) || start[0] - end[0] < segment.minWest)) {
    failures.push(`ジョイスティックだけで西へ ${segment.minWest} m 以上進めませんでした`)
  }
  if (segment.door) {
    const sign = segment.door === 'north' ? 1 : -1
    const side = (point: Vec3) => (point[2] - DOOR_Z) * sign
    const inOpening = (point: Vec3) => inRange(point[0], DOOR_X_RANGE)
    const crossedOpening = points.some((point, index) => {
      const before = points[index - 1]
      return before && side(before) <= 0 && side(point) > 0 && inOpening(before) && inOpening(point)
    })
    if (!validPoint(start) || !validPoint(end) || side(start) > -MIN_DOOR_SIDE_DISTANCE ||
        side(end) < MIN_DOOR_SIDE_DISTANCE || !crossedOpening ||
        points.some((point) => Math.abs(side(point)) < MIN_DOOR_SIDE_DISTANCE && !inOpening(point))) {
      failures.push('戸の開口を通って仕切りの反対側へ出たことを確認できませんでした')
    }
  }
  return failures
}

async function press(page: Page, key: NonNullable<Segment['key']>) {
  await page.keyboard.down(key)
  return () => page.keyboard.up(key)
}

async function pushJoystick(page: Page, joystick: Locator | null) {
  const box = await joystick?.boundingBox()
  if (!box) throw new Error('ジョイスティックの位置が取れません')
  const client = await page.context().newCDPSession(page)
  const x = Math.round(box.x + box.width / 2)
  const y = Math.round(box.y + box.height / 2)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[]) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints })
  const release = async () => {
    try {
      await send('touchEnd', [])
    } finally {
      await client.detach()
    }
  }
  try {
    await send('touchStart', [{ x, y }])
    for (const fraction of [0.22, 0.45]) {
      await send('touchMove', [{ x, y: Math.round(y - box.height * fraction) }])
    }
    return release
  } catch (error) {
    await release()
    throw error
  }
}

async function observe(page: Page, elapsedMs: number): Promise<Sample> {
  const stats = await page.evaluate(() => window.__xriftPortStats)
  return { elapsedMs, player: stats?.player?.source ?? null, frame: stats?.frame ?? null }
}

async function advance(page: Page, samples: Sample[], duration: number) {
  const before = samples[samples.length - 1]
  await page.clock.fastForward(duration)
  const after = await observe(page, before.elapsedMs + duration)
  samples.push(after)
  // 各物理フレームを 1 件ずつ見る。測れなかったフレームを成功扱いしない。
  if (before.frame === null || after.frame !== before.frame + 1) {
    throw new Error(`描画フレームを 1 つ進められませんでした（${before.frame} → ${after.frame}）`)
  }
  return after.player
}

async function runSegment(page: Page, joystick: Locator | null, segment: Segment, outDir: string, previous?: Sample): Promise<Result> {
  const samples = [await observe(page, 0)]
  let screenshot: string | null = null
  const failures: string[] = []
  const captureNextFrame = async (duration: number) => {
    const out = path.join(outDir, `${segment.id}.jpg`)
    // Playwright の撮影は停止中の時刻では描画を待つことがある。測定する次のフレームから直接取得する。
    await page.evaluate(() => { window.__xriftPortCaptureFrame = null })
    const point = await advance(page, samples, duration)
    const png = await page.evaluate(() => {
      const data = window.__xriftPortCaptureFrame
      delete window.__xriftPortCaptureFrame
      return data
    })
    const prefix = 'data:image/png;base64,'
    if (!png?.startsWith(prefix)) throw new Error('描画したフレームを取得できませんでした')
    const image = sharp(Buffer.from(png.slice(prefix.length), 'base64'))
    await saveJpeg(out, (quality) => image.jpeg({ quality }).toBuffer())
    screenshot = out
    return point
  }

  try {
    const release = segment.key ? await press(page, segment.key) : await pushJoystick(page, joystick)
    try {
      for (let elapsed = 0; elapsed < segment.holdMs;) {
        const duration = Math.min(STEP_MS, segment.holdMs - elapsed)
        const prior = samples.at(-1)?.player ?? null
        const nearDoor = segment.screenshot === 'door' && screenshot === null && validPoint(prior) && Math.abs(prior[2] - DOOR_Z) <= 0.35
        const point = nearDoor ? await captureNextFrame(duration) : await advance(page, samples, duration)
        elapsed += duration
        if (!validPoint(point)) break
        if (segment.stopAt && satisfies(point, segment.stopAt)) break
      }
    } finally {
      await release()
    }
    // 直前の速度が反映されるぶんも測り、離した後に止まった位置を終点にする。
    await advance(page, samples, STEP_MS)
    if (segment.screenshot === 'end') await captureNextFrame(STEP_MS)
    else await advance(page, samples, STEP_MS)
    if (segment.screenshot === 'door' && screenshot === null) failures.push('開口を通るときの画像がありません')
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error))
  }
  failures.push(...assess(segment, samples, previous))
  return { segment, samples, screenshot, passed: failures.length === 0, failures }
}

async function main() {
  const { values } = parseArgs({
    options: { url: { type: 'string' }, 'out-dir': { type: 'string' }, mobile: { type: 'boolean', default: false } },
  })
  if (!values.url || !values['out-dir']) throw new Error('使い方: node tools/screenshot/walk.ts --url <開発サーバー> --out-dir <dir> [--mobile]')
  const url = new URL(values.url)
  url.searchParams.set('stats', '1')
  url.searchParams.delete('view')
  url.searchParams.delete('aim')
  const outDir = path.resolve(values['out-dir'])
  const output = path.join(outDir, 'walk.json')
  const segments: Result[] = []
  const route = values.mobile ? [MOBILE] : DESKTOP
  const browser = await launchBrowser()
  try {
    const { page, joystick } = await openPreview(browser, url, VIEWPORT, values.mobile)
    if (!values.mobile) await hideOverlays(page)
    await page.clock.install()
    await page.waitForTimeout(8_000)
    await waitForStats(page)
    // SwiftShader の描画が遅い場合も、物理の 1 ステップが実時間の描画待ちで大きくならないようにする。
    // 仮想時刻を小刻みに進め、方向キー・タッチとゲーム側の移動処理は通常どおり使う。
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 3_000))
    const start = await observe(page, 0)
    if (!validPoint(start.player) || Math.hypot(...start.player.map((value, i) => value - SOURCE_SPAWN.position[i])) > SOURCE_SPAWN.radius) {
      throw new Error(`スポーン地点から始まっていません: ${JSON.stringify(start.player)}`)
    }
    let previous = start
    for (const segment of route) {
      const result = await runSegment(page, joystick, segment, outDir, previous)
      segments.push(result)
      const end = result.samples.at(-1)
      console.log(`${segment.id}: ${result.passed ? '合格' : '不合格'} ${JSON.stringify(end?.player)}`)
      if (!result.passed) break // 後続の区間はこの区間の終点を前提にする。
      if (end) previous = end
    }
    return segments.length === route.length && segments.every(({ passed }) => passed) ? 0 : 1
  } finally {
    try {
      writeJson(output, {
        url: url.href, mobile: values.mobile, stepMs: STEP_MS, segments,
        passed: segments.length === route.length && segments.every(({ passed }) => passed),
      })
      console.log(output)
    } finally {
      await browser.close()
    }
  }
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
