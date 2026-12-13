// 開発サーバー（npm run dev）の画面を、headless の Chromium で撮る。使い方は docs/porting.md。

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, devices, type Browser, type Locator, type Page } from 'playwright-core'
import { toThreePosition, type Vec3 } from '../../src/lib/coords.ts'

const USAGE = `使い方:
  node tools/screenshot/capture.ts --url <開発サーバーの URL> --out <.jpg | .jpeg | .png>
      [--view px,py,pz,tx,ty,tz | --source-view px,py,pz,tx,ty,tz]
      [--click px,py,pz [--keep-view]] [--stats <JSON のパス>] [--mobile]
      [--wait <秒>] [--width <px>] [--height <px>] [--quality <1〜100>]

  --view         カメラの位置と注視点（three.js の座標）
  --source-view  同じものを移植元（Resonite）の座標で指定する（main.json の cameras の position・target を写せる）
  --click        移植元の座標の点に照準を合わせて押し、その後プレイヤーの視点で撮る
  --keep-view    --click の後も撮影用の視点を保つ（表示枠の切り替えなど）
  --stats        描画と位置の測定値を JSON で保存する
  --mobile       横向きのタッチ端末を使い、タッチ操作 UI も含めて撮る
  視点の指定が無ければ、スポーンの位置から始める。
  当たり判定の線を出すには、--url に ?colliders=1 を付ける。`

const MAX_JPEG_BYTES = 300_000
const MIN_QUALITY = 40 // 自動ではこれより品質を下げない
const READY_TIMEOUT_MS = 60_000
export const DEFAULT_VIEWPORT = { width: 1280, height: 720 }
const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)'
// XRift 0.77.1 の左下のジョイスティックには role や data 属性がない。右下のボタン群は対象にしない。
const JOYSTICK = 'div[style*="position: fixed"][style*="z-index: 1500"] > div:first-child[style*="touch-action: none"]'
// 0.77.1 のクロスヘアはヒット時だけ線に影を付ける。タッチのボタンは disabled 属性でなく透明度で示す。
const ACTIVE_CROSSHAIR = 'div[style*="z-index: 100;"][style*="pointer-events: none"] > div[style*="box-shadow:"]:not([style*="box-shadow: none"])'
const ACTIVE_TOUCH_BUTTON = 'button[style*="opacity: 1;"]'
const AIM_TIMEOUT_MS = 5_000

type Position = { three: Vec3; source: Vec3 }
type RenderStats = {
  triangles: number; calls: number; geometries: number; textures: number; textureBytes: number
  camera: Position; player: Position | null; frame: number
}
declare global {
  interface Window {
    __xriftPortStats?: RenderStats
    __xriftPortReleaseView?: boolean
  }
}

class UsageError extends Error {}

function parseCoordinates(value: string, name: string, length: number): number[] {
  const parts = value.split(',').map((part) => part.trim())
  const numbers = parts.map(Number)
  if (parts.length !== length || parts.some((part) => !/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(part)) || !numbers.every(Number.isFinite)) {
    throw new UsageError(`--${name} は、カンマ区切りの数 ${length} つで指定してください`)
  }
  return numbers
}

export function launchBrowser() {
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH) throw new Error('環境変数 PLAYWRIGHT_BROWSERS_PATH がありません（Chromium の置き場所を指定してください）')
  // GPU の無い環境でも WebGL が動くよう、ソフトウェアの描画（SwiftShader）を使う。
  return chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
}

export async function openPreview(browser: Browser, url: URL, viewport: typeof DEFAULT_VIEWPORT, mobile: boolean) {
  const page = await browser.newPage({
    // 入力と向きは端末を再現し、描画は CSS ピクセル等倍で行って SwiftShader の負荷を抑える。
    ...(mobile ? { ...devices['Pixel 7 landscape'], hasTouch: true, isMobile: true, screen: viewport, deviceScaleFactor: 1 } : {}),
    viewport,
  })
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(`[page] ${message.text()}`)
  })
  page.on('pageerror', (error) => console.error(`[page] ${error.message}`))
  await page.goto(url.href, { waitUntil: 'domcontentloaded' })
  const canvas = page.locator('canvas').first()
  await canvas.waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS })
  const joystick = mobile ? page.locator(JOYSTICK) : null
  if (joystick) {
    const touchLandscape = await page.evaluate((finePointer) =>
      !matchMedia(finePointer).matches && matchMedia('(orientation: landscape)').matches, FINE_POINTER_QUERY)
    if (!touchLandscape) throw new Error('横向きのタッチ端末として認識されていません')
    await joystick.waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS })
  }
  return { page, canvas, joystick }
}

export async function hideOverlays(page: Page) {
  // transition を持つ要素は、止めないと消えるまでの間だけ写り込む。
  await page.addStyleTag({
    content: 'body * { visibility: hidden !important; transition: none !important } canvas { visibility: visible !important }',
  })
}

function writeOutput(output: string, content: string | Buffer) {
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, content)
}

export function writeJson(output: string, value: unknown) {
  writeOutput(output, `${JSON.stringify(value, null, 2)}\n`)
}

export async function saveScreenshot(target: Page | Locator, output: string, quality = 80) {
  if (/\.png$/i.test(output)) {
    const image = await target.screenshot({ type: 'png', scale: 'css', timeout: READY_TIMEOUT_MS })
    writeOutput(output, image)
    console.log(`${output}（${image.byteLength} バイト、PNG）`)
    return
  }
  await saveJpeg(output, (current) => target.screenshot({ type: 'jpeg', quality: current, scale: 'css', timeout: READY_TIMEOUT_MS }), quality)
}

export async function saveJpeg(output: string, encode: (quality: number) => Promise<Buffer>, quality = 80) {
  for (let current = quality; ; current = Math.max(MIN_QUALITY, current - 10)) {
    const image = await encode(current)
    if (image.byteLength <= MAX_JPEG_BYTES) {
      writeOutput(output, image)
      console.log(`${output}（${image.byteLength} バイト、JPEG 品質 ${current}）`)
      return
    }
    if (current <= MIN_QUALITY) {
      throw new Error(`品質 ${current} でも ${image.byteLength} バイトで、JPEG の上限（${MAX_JPEG_BYTES} バイト）を超えます`)
    }
  }
}

export async function waitForStats(page: Page) {
  const handle = await page.waitForFunction(() => {
    const stats = window.__xriftPortStats
    return stats?.player && stats.triangles > 0 && stats.calls > 0 ? stats : null
  }, undefined, { timeout: READY_TIMEOUT_MS })
  try {
    return await handle.jsonValue()
  } finally {
    await handle.dispose()
  }
}

function waitForRenderedView(page: Page) {
  return page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

async function clickCenter(page: Page, canvas: Locator, mobile: boolean, keepView: boolean) {
  const fixed = page.locator('canvas[data-view-override]')
  await fixed.waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS })
  // XRift は描画済みの視点から飛ばした画面中央のレイのヒット先を、押したときに使う。
  await waitForRenderedView(page)
  const touchButton = mobile ? page.getByRole('button', { name: 'インタラクト', exact: true }).and(page.locator(ACTIVE_TOUCH_BUTTON)) : null
  const hit = touchButton ?? page.locator(ACTIVE_CROSSHAIR).first()
  await hit.waitFor({ state: 'visible', timeout: AIM_TIMEOUT_MS }).catch((cause: unknown) => {
    throw new Error('--click の照準が操作できる物に当たりませんでした（視点・座標・距離を確認してください）', { cause })
  })
  if (!keepView) {
    // 入力と同時に解除を予約する。別の evaluate を待つ間に着席の向きを上書きしない。
    await page.evaluate(() => {
      window.addEventListener('pointerdown', () => { window.__xriftPortReleaseView = true }, { once: true, capture: true })
    })
  }
  if (touchButton) await touchButton.tap({ timeout: AIM_TIMEOUT_MS })
  else {
    const box = await canvas.boundingBox()
    if (!box) throw new Error('画面中央を求められませんでした')
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.evaluate(() => document.exitPointerLock())
  }
  if (!keepView) await fixed.waitFor({ state: 'detached', timeout: AIM_TIMEOUT_MS })
  // 固定する場合も、押した結果が反映された描画を待つ。表示枠の画像は事前に読み込まれている。
  await waitForRenderedView(page)
}

function parseNumber(value: string | undefined, fallback: number, name: string, minimum: number, maximum: number): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) {
    throw new UsageError(`--${name} は ${minimum} 以上 ${maximum} 以下の数でなければなりません`)
  }
  return parsed
}

async function main(argv: readonly string[]): Promise<number> {
  let values
  try {
    values = parseArgs({
      args: [...argv],
      options: {
        url: { type: 'string' },
        out: { type: 'string' },
        view: { type: 'string' },
        'source-view': { type: 'string' },
        click: { type: 'string' },
        'keep-view': { type: 'boolean', default: false },
        stats: { type: 'string' },
        mobile: { type: 'boolean', default: false },
        wait: { type: 'string' },
        width: { type: 'string' },
        height: { type: 'string' },
        quality: { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    }).values
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error))
  }
  if (values.url === undefined) throw new UsageError('--url がありません')
  if (values.out === undefined) throw new UsageError('--out がありません')
  if (!/\.(jpe?g|png)$/i.test(values.out)) throw new UsageError('--out は .jpg・.jpeg・.png のパスで指定してください')
  if (values.stats !== undefined && path.resolve(values.stats) === path.resolve(values.out)) {
    throw new UsageError('--stats と --out は別のパスを指定してください')
  }
  if (values.view !== undefined && values['source-view'] !== undefined) {
    throw new UsageError('--view と --source-view は、どちらか一方だけを指定してください')
  }
  if (values['keep-view'] && values.click === undefined) throw new UsageError('--keep-view には --click が必要です')
  const wait = parseNumber(values.wait, 12, 'wait', 0, 600)
  const width = Math.round(parseNumber(values.width, DEFAULT_VIEWPORT.width, 'width', 16, 8192))
  const height = Math.round(parseNumber(values.height, DEFAULT_VIEWPORT.height, 'height', 16, 8192))
  const quality = Math.round(parseNumber(values.quality, 80, 'quality', 1, 100))
  if (values.mobile && width <= height) throw new UsageError('--mobile では画面を横向きにしてください')

  let view: number[] | null = null
  if (values.view !== undefined) view = parseCoordinates(values.view, 'view', 6)
  if (values['source-view'] !== undefined) {
    const [px, py, pz, tx, ty, tz] = parseCoordinates(values['source-view'], 'source-view', 6)
    view = [...toThreePosition([px, py, pz]), ...toThreePosition([tx, ty, tz])]
  }

  let url: URL
  try {
    url = new URL(values.url)
  } catch {
    throw new UsageError(`--url を URL として読めません: ${values.url}`)
  }
  // --url のクエリ（?colliders=1 など）は保ったまま、視点を足す
  if (view !== null) url.searchParams.set('view', view.join(','))

  if (values.stats !== undefined) url.searchParams.set('stats', '1')
  if (values.click !== undefined) {
    const [x, y, z] = parseCoordinates(values.click, 'click', 3)
    url.searchParams.set('aim', toThreePosition([x, y, z]).join(','))
  }

  const browser = await launchBrowser()
  try {
    const { page, canvas } = await openPreview(browser, url, { width, height }, values.mobile)
    // GLB とテクスチャの読み込みが終わるのを待つ。
    await page.waitForTimeout(wait * 1000)
    if (values.click !== undefined) await clickCenter(page, canvas, values.mobile, values['keep-view'])
    if (values.stats !== undefined) writeJson(values.stats, await waitForStats(page))
    if (!values.mobile) await hideOverlays(page)
    await saveScreenshot(values.mobile ? page : canvas, values.out, quality)
    return 0
  } finally {
    await browser.close()
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (error) {
    if (error instanceof UsageError) console.error(`screenshot: ${error.message}\n\n${USAGE}`)
    else console.error(error)
    process.exitCode = 1
  }
}
