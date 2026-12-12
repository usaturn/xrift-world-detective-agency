// 開発サーバー（npm run dev）の画面を、headless の Chromium で JPEG に撮る。使い方は docs/porting.md。

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import { toThreePosition } from '../../src/lib/coords.ts'

const USAGE = `使い方:
  node tools/screenshot/capture.ts --url <開発サーバーの URL> --out <JPEG のパス>
      [--view px,py,pz,tx,ty,tz | --source-view px,py,pz,tx,ty,tz]
      [--wait <秒>] [--width <px>] [--height <px>] [--quality <1〜100>]

  --view         カメラの位置と注視点（three.js の座標）
  --source-view  同じものを移植元（Resonite）の座標で指定する（main.json の cameras の position・target を写せる）
  どちらも無ければ、スポーンからのプレイヤーの視点のまま撮る。
  当たり判定の線を出すには、--url に ?colliders=1 を付ける。`

const MAX_BYTES = 300_000 // 画像 1 枚の上限（300 KB）
const MIN_QUALITY = 40 // これより品質を下げない
const CANVAS_TIMEOUT_MS = 60_000

// 引数の誤り。使い方を添えて止まる
class UsageError extends Error {}

type View = [number, number, number, number, number, number]

function parseView(value: string, name: string): View {
  const parts = value.split(',').map((part) => part.trim())
  if (parts.length !== 6 || !parts.every((part) => /^-?\d+(\.\d+)?$/.test(part))) {
    throw new UsageError(`--${name} は、カンマ区切りの数 6 つ（px,py,pz,tx,ty,tz）で指定してください`)
  }
  const [px, py, pz, tx, ty, tz] = parts.map(Number)
  return [px, py, pz, tx, ty, tz]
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
  if (!/\.jpe?g$/i.test(values.out)) throw new UsageError('--out は .jpg のパスで指定してください')
  if (values.view !== undefined && values['source-view'] !== undefined) {
    throw new UsageError('--view と --source-view は、どちらか一方だけを指定してください')
  }
  const wait = parseNumber(values.wait, 12, 'wait', 0, 600)
  const width = Math.round(parseNumber(values.width, 1280, 'width', 16, 8192))
  const height = Math.round(parseNumber(values.height, 720, 'height', 16, 8192))
  const quality = Math.round(parseNumber(values.quality, 80, 'quality', 1, 100))

  let view: View | null = null
  if (values.view !== undefined) view = parseView(values.view, 'view')
  if (values['source-view'] !== undefined) {
    // 移植元の座標は、位置と注視点をそれぞれ three.js の座標に変換する
    const source = parseView(values['source-view'], 'source-view')
    view = [...toThreePosition([source[0], source[1], source[2]]), ...toThreePosition([source[3], source[4], source[5]])]
  }

  let url: URL
  try {
    url = new URL(values.url)
  } catch {
    throw new UsageError(`--url を URL として読めません: ${values.url}`)
  }
  // --url のクエリ（?colliders=1 など）は保ったまま、視点を足す
  if (view !== null) url.searchParams.set('view', view.join(','))

  if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
    console.error('screenshot: 環境変数 PLAYWRIGHT_BROWSERS_PATH がありません（Chromium の置き場所を指定してください）')
    return 1
  }

  // GPU の無い環境でも WebGL が動くよう、ソフトウェアの描画（SwiftShader）を使う
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage({ viewport: { width, height } })
    page.on('console', (message) => {
      if (message.type() === 'error') console.error(`[page] ${message.text()}`)
    })
    page.on('pageerror', (error) => console.error(`[page] ${error.message}`))
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    const canvas = page.locator('canvas').first()
    await canvas.waitFor({ state: 'visible', timeout: CANVAS_TIMEOUT_MS })
    // GLB とテクスチャの読み込みが終わるのを待つ
    await page.waitForTimeout(wait * 1000)
    // 操作の案内などの重なりを隠し、canvas だけを撮る。
    // transition を持つ要素は、止めないと消えるまでの間（案内の枠は 0.3 秒）写り込む
    await page.addStyleTag({
      content: 'body * { visibility: hidden !important; transition: none !important } canvas { visibility: visible !important }',
    })

    // 上限を超えたら、品質を 10 ずつ下げて撮り直す
    for (let current = quality; ; current -= 10) {
      const image = await canvas.screenshot({ type: 'jpeg', quality: current })
      if (image.byteLength <= MAX_BYTES) {
        fs.mkdirSync(path.dirname(values.out), { recursive: true })
        fs.writeFileSync(values.out, image)
        console.log(`${values.out}（${image.byteLength} バイト、品質 ${current}、${url.href}）`)
        return 0
      }
      if (current - 10 < MIN_QUALITY) {
        console.error(`screenshot: 品質 ${current} でも ${image.byteLength} バイトで、上限（${MAX_BYTES} バイト）を超えます`)
        return 1
      }
    }
  } finally {
    await browser.close()
  }
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  if (error instanceof UsageError) console.error(`screenshot: ${error.message}\n\n${USAGE}`)
  else console.error(error)
  process.exitCode = 1
}
