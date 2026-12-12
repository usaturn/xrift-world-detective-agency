// 開発サーバー上の DAK を操作し、動画の状態と撮影結果を手順ごとに記録する。
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import type { Dialog, Locator, Page } from 'playwright-core'
import type { Mesh, Scene, ShaderMaterial } from 'three'
import { toThreeDirection, toThreePosition } from '../../../src/lib/coords.ts'
import type { Vec3 } from '../../../src/lib/coords.ts'

const USAGE = 'node tools/areas/dak/check-playback.ts --url <開発サーバーの URL> --video <動画の URL> --out <JPEG> --state-dir <画像のディレクトリ> [--bad-input <文字列>]'
const VIEWPORT = { width: 1280, height: 720 }
const MAX_BYTES = 300_000
const MIN_QUALITY = 40 // tools/screenshot/capture.ts と同じ下限。

// content/main.json の cameras にある dak-screen の position と target。
const VIEW = [...toThreePosition([9, 2, 6.7]), ...toThreePosition([0.25, 3.975, 6.7])]
// DakScreen と同じ中心・法線。中心の x = 0.255 は flux/DakPlayer.pg の PdfPosition と同じ。
const CENTER = toThreePosition([0.255, 3.975, 6.7])
const NORMAL = toThreeDirection([1, 0, 0])
const YAW = Math.atan2(NORMAL[0], NORMAL[2])
const RIGHT: Vec3 = [Math.cos(YAW), 0, -Math.sin(YAW)]

// ControlPanel.js (0.66.1): 12 × 6.75 m、pixelSize = 0.01。画面下端の帯は 67.5 px。
// ボタンは 40.5 px、paddingX は 10.125 px、gap は 6.75 px。
// 中心 x = -6 + (10.125 + 40.5 / 2 + i * 47.25) * 0.01、y = -3.375 + 67.5 / 2 * 0.01。
// VideoPlayer の ControlPanel は画面の手前 z = 0.01 にある。
const SURFACE: Vec3 = [0, 0, 0.01]
const URL_BUTTON: Vec3 = [-5.69625, -3.0375, 0.01]
const PLAY_PAUSE: Vec3 = [-5.22375, -3.0375, 0.01]
const STOP: Vec3 = [-4.75125, -3.0375, 0.01]

type Aim = { position: Vec3; target: Vec3 }

declare global {
  interface Window {
    __THREE_DEVTOOLS__: EventTarget
    dakPlayback: {
      videos: HTMLVideoElement[]
      aim: Aim | null
      scene: Scene | null
      renderCount: number
      findVisibleVideo: (accept?: (video: HTMLVideoElement) => boolean) => HTMLVideoElement | undefined
      standbyVisible: () => boolean
    }
  }
}

class UsageError extends Error {}

function httpUrl(value: string, flag: string): URL {
  const url = URL.parse(value)
  if (!url || !['http:', 'https:'].includes(url.protocol)) throw new UsageError(`${flag} には HTTP(S) の URL を指定してください`)
  return url
}

function readArgs(argv: string[]) {
  let values
  try {
    values = parseArgs({
      args: argv,
      options: {
        url: { type: 'string' },
        video: { type: 'string' },
        out: { type: 'string' },
        'state-dir': { type: 'string' },
        'bad-input': { type: 'string', default: '動画 の URL' },
      },
      strict: true,
      allowPositionals: false,
    }).values
  } catch (error) {
    throw new UsageError(errorMessage(error))
  }
  const { url, video, out, 'state-dir': stateDir, 'bad-input': badInput } = values
  if (!url || !video || !out || !stateDir?.trim()) throw new UsageError('必須の引数がありません')
  if (!/\.jpe?g$/i.test(out)) throw new UsageError('--out は JPEG のパスで指定してください')
  if (!badInput.trim()) throw new UsageError('--bad-input に空の文字列は指定できません')
  httpUrl(video, '--video')
  const preview = httpUrl(url, '--url')
  preview.searchParams.set('view', VIEW.join(','))
  return { preview, video, out, stateDir, badInput }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function installPlaybackProbe() {
  const probe: Window['dakPlayback'] = {
    videos: [], aim: null, scene: null, renderCount: 0,
    findVisibleVideo(accept = () => true) {
      let found: HTMLVideoElement | undefined
      // VideoMesh (0.66.1) のシェーダーを調べる。Suspense が隠した旧映像は対象外。
      probe.scene?.traverseVisible((object) => {
        if (found || !(object as Mesh).isMesh) return
        const material = (object as Mesh).material as ShaderMaterial
        const video = material.uniforms?.map?.value?.image
        if (material.visible && video instanceof HTMLVideoElement && accept(video)) found = video
      })
      return found
    },
    standbyVisible() {
      let object = probe.scene?.getObjectByName('dak-standby') ?? null
      if (!object) return false
      for (; object; object = object.parent) {
        if (!object.visible) return false
      }
      return true
    },
  }
  window.dakPlayback = probe
  const createElement = document.createElement
  document.createElement = function (this: Document, tag: string, options?: ElementCreationOptions) {
    const element = createElement.call(this, tag, options)
    if (element instanceof HTMLVideoElement) probe.videos.push(element)
    return element
  } as typeof document.createElement

  // three.js 0.183.1 の Scene が出すイベントを受ける。ViewOverride が各フレームで
  // 視点を戻すので、その後の onBeforeRender で照準を合わせ、raycast 用の行列も更新する。
  const events = window.__THREE_DEVTOOLS__ = new EventTarget()
  events.addEventListener('observe', (event) => {
    const scene = (event as CustomEvent<Scene>).detail
    if (!scene.isScene) return
    const beforeRender = scene.onBeforeRender
    scene.onBeforeRender = function (...args) {
      beforeRender?.apply(this, args)
      const camera = args[2]
      // src/dev/ViewOverride.tsx が付ける印で、メインの撮影カメラだけを対象にする。
      if (!camera.userData.viewOverride) return
      probe.scene = scene
      probe.renderCount++
      if (probe.aim) {
        camera.position.set(...probe.aim.position)
        camera.lookAt(...probe.aim.target)
        camera.updateMatrixWorld()
      }
    }
  })
}

function aimAt([x, y, z]: Vec3): Aim {
  const target: Vec3 = [CENTER[0] + RIGHT[0] * x + NORMAL[0] * z, CENTER[1] + y, CENTER[2] + RIGHT[2] * x + NORMAL[2] * z]
  return { target, position: [target[0] + NORMAL[0] * 8.75, target[1], target[2] + NORMAL[2] * 8.75] }
}

async function setAim(page: Page, aim: Aim | null) {
  await page.evaluate(async (nextAim) => {
    window.dakPlayback.aim = nextAim
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('視点の更新を待つ間にタイムアウトしました')), 5_000)
      requestAnimationFrame(() => requestAnimationFrame(() => {
        clearTimeout(timeout)
        resolve()
      }))
    })
  }, aim)
}

async function submitPrompt(page: Page, input: string, press: () => Promise<void>) {
  // click より先に待ち始める。受理しないと、prompt がクリック処理を止めたままになる。
  let stopListening = () => {}
  const accepted = new Promise<void>((resolve, reject) => {
    const onDialog = (dialog: Dialog) => {
      if (dialog.type() === 'prompt') void dialog.accept(input).then(resolve, reject)
      else void dialog.dismiss().then(() => reject(new Error('URL 入力以外のダイアログが出ました')), reject)
    }
    const timeout = setTimeout(() => reject(new Error('URL ボタンを押してから 3 秒以内に入力欄が開きませんでした')), 3_000)
    page.on('dialog', onDialog)
    stopListening = () => {
      clearTimeout(timeout)
      page.off('dialog', onDialog)
    }
  })
  try {
    await Promise.all([accepted, press()])
  } finally {
    stopListening()
  }
}

async function click(page: Page, point: Vec3, input?: string, deadline = Infinity) {
  await setAim(page, aimAt(point))
  if (performance.now() > deadline) throw new Error('操作 UI を出してから 2 秒以内にボタンを押せませんでした')
  // PointerLockControls を抜けても raycast は画面の中心から飛ぶ。
  const clickCenter = () => page.mouse.click(VIEWPORT.width / 2, VIEWPORT.height / 2)
  try {
    if (input === undefined) await clickCenter()
    else await submitPrompt(page, input, clickCenter)
  } finally {
    await page.evaluate(() => document.exitPointerLock())
  }
}

async function readyVideoIndex(page: Page, paused = false) {
  // 同じ URL を入れ直すとキャッシュ内の要素が再利用される。非表示のまま再生を続ける
  // 旧要素を合格にしないよう、見えている VideoMesh (0.66.1) に使われる要素を選ぶ。
  const index = await page.waitForFunction((paused) => {
    const { videos, findVisibleVideo } = window.dakPlayback
    const video = findVisibleVideo((element) => element.paused === paused && element.readyState >= 2 && !element.error && videos.includes(element))
    // waitForFunction は falsy だと待ち続けるので、添字 0 もオブジェクトに入れて返す。
    return video ? { index: videos.indexOf(video) } : null
  }, paused, { timeout: 15_000 })
  const result = await index.jsonValue()
  if (!result) throw new Error('指定した再生状態の動画要素を取得できませんでした')
  return result.index
}

async function waitPaused(page: Page, index: number, paused: boolean) {
  await page.waitForFunction(({ index, paused }) => window.dakPlayback.videos[index]?.paused === paused,
    { index, paused }, { timeout: 5_000 })
}

async function waitForVideoToDisappear(page: Page) {
  await page.waitForFunction(() => {
    const { scene, findVisibleVideo } = window.dakPlayback
    return scene !== null && !findVisibleVideo()
  }, undefined, { timeout: 5_000 })
}

async function observe(page: Page, seconds: number) {
  return page.evaluate((seconds) => new Promise<{
    frames: number
    renderFrames: number
    standby: boolean
    videos: { src: string; visible: boolean; paused: boolean; muted: boolean; currentTime: number; readyState: number; error: string | null; advanced: boolean; moved: boolean }[]
  }>((resolve) => {
    const probe = window.dakPlayback
    const elements = probe.videos
    const times = new Map<HTMLVideoElement, { previous: number; advanced: boolean; moved: boolean }>()
    const sample = () => {
      for (const video of elements) {
        const current = video.currentTime
        const last = times.get(video)
        times.set(video, {
          previous: current,
          advanced: !!last && (last.advanced || current > last.previous),
          moved: !!last && (last.moved || current !== last.previous),
        })
      }
    }
    // ループの境目で時刻が戻るため、観測区間の前後だけでなく途中でも測る。
    sample()
    let frames = 0
    let renderFrames = 0
    const renderStart = probe.renderCount
    const countFrame = () => {
      frames++
      frame = requestAnimationFrame(countFrame)
    }
    let frame = requestAnimationFrame(countFrame)
    const timer = window.setInterval(sample, 100)
    window.setTimeout(() => {
      cancelAnimationFrame(frame)
      renderFrames = probe.renderCount - renderStart
    }, 1_000)
    window.setTimeout(() => {
      clearInterval(timer)
      sample()
      resolve({
        frames, renderFrames, standby: probe.standbyVisible(),
        videos: elements.map((video) => ({
          src: video.src, visible: probe.findVisibleVideo((element) => element === video) !== undefined,
          paused: video.paused, muted: video.muted, currentTime: video.currentTime, readyState: video.readyState,
          error: video.error ? `${video.error.code}: ${video.error.message}` : null,
          advanced: times.get(video)?.advanced ?? false,
          moved: times.get(video)?.moved ?? false,
        })),
      })
    }, seconds * 1_000)
  }), seconds)
}

type Observation = Awaited<ReturnType<typeof observe>>

function requireStandby({ standby }: Observation, expected: boolean) {
  if (standby !== expected) throw new Error(expected ? '待ち受けが出ていません' : '再生中に待ち受けが出ています')
}

function requirePlaying({ videos }: Observation, index: number) {
  const video = videos[index]
  if (!video || video.paused || !video.advanced || video.error) throw new Error('動画の再生時刻が進みませんでした')
}

async function jpeg(canvas: Locator) {
  for (let quality = 80; quality >= MIN_QUALITY; quality -= 10) {
    const image = await canvas.screenshot({ type: 'jpeg', quality, timeout: 10_000 })
    if (image.byteLength <= MAX_BYTES) return { image, quality }
  }
  throw new Error(`品質 ${MIN_QUALITY} でも JPEG が上限の ${MAX_BYTES} バイトを超えます`)
}

async function run(page: Page, { preview, video, out, stateDir, badInput }: ReturnType<typeof readArgs>) {
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  await page.addInitScript(installPlaybackProbe)
  await page.goto(preview.href, { waitUntil: 'domcontentloaded' })
  const canvas = page.locator('canvas').first()
  await canvas.waitFor({ state: 'visible', timeout: 60_000 })
  // capture.ts と同じく、GLB とテクスチャの読み込みを待ち、DOM の案内を撮影対象から外す。
  await page.waitForTimeout(12_000)
  await page.addStyleTag({
    content: 'body * { visibility: hidden !important; transition: none !important } canvas { visibility: visible !important }',
  })
  await mkdir(stateDir, { recursive: true })
  let stepNumber = 0
  async function step(name: string, action: () => Promise<void>, check?: (observation: Observation) => void, seconds = 1) {
    const errors: string[] = []
    async function attempt(action: () => Promise<void>) {
      try { await action() } catch (error) { errors.push(errorMessage(error)) }
    }
    const imagePath = path.resolve(stateDir, `${++stepNumber}-${name}.jpg`)
    let imageQuality: number | null = null
    const capture = async () => {
      const { image, quality } = await jpeg(canvas)
      await writeFile(imagePath, image)
      imageQuality = quality
      if (name === 'play' && !errors.length && !pageErrors.length) {
        await mkdir(path.dirname(out), { recursive: true })
        await writeFile(out, image)
      }
    }
    await attempt(action)
    await attempt(() => setAim(page, null))
    if (name === 'open-controls') await attempt(capture) // 帯が自動で隠れる前に撮る。
    let observation: Observation | undefined
    await attempt(async () => {
      observation = await observe(page, seconds)
      if (!errors.length) check?.(observation)
    })
    if (name !== 'open-controls') await attempt(capture)
    // 不正な URL で出る console.error は診断用。未捕捉の例外だけを不合格にする。
    const passed = errors.length === 0 && pageErrors.length === 0
    console.log(JSON.stringify({ step: name, passed, videoCount: observation?.videos.length ?? null,
      ...observation, pageErrors, consoleErrors: consoleErrors.splice(0), errors, image: imagePath, imageQuality }))
    return passed
  }

  // UI が保持する playing は、URL が無い初期状態でも真。動画要素の paused とは別。
  let playing = true
  async function button(point: Vec3, input?: string) {
    if (!playing) {
      await click(page, point, input)
      return
    }
    await page.waitForTimeout(4_000) // 3 秒で帯が隠れた後に、板を押して帯を出し直す。
    await click(page, SURFACE)
    await click(page, point, input, performance.now() + 2_000)
  }

  let index = -1
  const enterVideo = async () => {
    await button(URL_BUTTON, video)
    index = await readyVideoIndex(page)
  }

  if (!await step('initial', async () => {}, (state) => {
    if (state.videos.length !== 0) throw new Error('初期状態で動画要素が作られています')
    requireStandby(state, true)
  })) return 1
  if (!await step('open-controls', () => click(page, SURFACE))) return 1
  const checkPlaying = (state: Observation) => {
    requirePlaying(state, index)
    requireStandby(state, false)
  }
  if (!await step('play', enterVideo, checkPlaying, 2)) return 1
  if (!await step('pause', async () => {
    await button(PLAY_PAUSE)
    await waitPaused(page, index, true)
    playing = false
  }, (state) => {
    const { videos } = state
    if (!videos[index]?.paused || videos[index].moved) throw new Error('一時停止しても再生時刻が変わりました')
    requireStandby(state, true)
  })) return 1
  const pressPlay = async () => {
    await button(PLAY_PAUSE)
    await waitPaused(page, index, false)
    playing = true
  }
  if (!await step('resume', pressPlay, checkPlaying)) return 1
  if (!await step('bad-input', async () => {
    await button(URL_BUTTON, badInput)
    await page.waitForTimeout(5_000)
    await waitForVideoToDisappear(page)
  }, (state) => {
    if (state.renderFrames === 0) throw new Error('不正な URL の入力後に描画フレームがありません')
    requireStandby(state, true)
    if (state.videos.some((video) => !video.visible && !video.paused && !video.muted)) {
      throw new Error('見えていない動画の要素が音を出したまま再生しています')
    }
  })) return 1
  if (!await step('stop', async () => {
    await enterVideo()
    const state = await observe(page, 2)
    requirePlaying(state, index)
    if (state.videos[index].muted) throw new Error('入れ直した動画の音が消えたままです')
    await button(STOP)
    await waitPaused(page, index, true)
    await waitForVideoToDisappear(page)
    playing = false
  }, (state) => requireStandby(state, true))) return 1
  if (!await step('url-after-stop', async () => {
    await button(URL_BUTTON, video)
    index = await readyVideoIndex(page, true)
  }, (state) => {
    const video = state.videos[index]
    if (!video?.paused || video.moved) throw new Error('停止後に URL を入れると再生時刻が進みました')
    if (video.muted) throw new Error('入れ直した動画の音が消えたままです')
    requireStandby(state, true)
  })) return 1
  if (!await step('play-after-stop', pressPlay, checkPlaying)) return 1
  return 0
}

async function main(argv: string[]) {
  const options = readArgs(argv)
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
    console.error('check-playback: 環境変数 PLAYWRIGHT_BROWSERS_PATH がありません（Chromium の置き場所を指定してください）')
    return 1
  }
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage({ viewport: VIEWPORT })
    return await run(page, options)
  } finally {
    await browser.close()
  }
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`${error.message}\n使い方: ${USAGE}`)
    process.exitCode = 2
  } else {
    console.error(error)
    process.exitCode = 1
  }
}
