// 開発サーバー上の DAK を操作し、動画の状態と撮影結果を手順ごとに記録する。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import type { Browser, Locator, Page } from 'playwright-core'
import type { Mesh, Scene, ShaderMaterial, VideoTexture } from 'three'
import { toThreeDirection, toThreePosition } from '../../../src/lib/coords.ts'
import type { Vec3 } from '../../../src/lib/coords.ts'

const USAGE = 'node tools/areas/dak/check-playback.ts --url <開発サーバーの URL> --out <JPEG> --state-dir <結果のディレクトリ> [--bad-input <文字列>]'
const VIEWPORT = { width: 1280, height: 720 }
const MAX_BYTES = 300_000
const MIN_QUALITY = 40 // tools/screenshot/capture.ts と同じ下限。
const OVERLAY = '[data-xrift-dev-overlay]'
const FIXTURES = [
  { file: 'a-440.webm', frequency: 440, color: '#1d5fad' },
  { file: 'b-880.webm', frequency: 880, color: '#ac4629' },
] as const
// getFloatFrequencyData の値は dBFS。半音量の試験音と無音の間に閾値を置く。
const AUDIBLE_DB = -55

// content/main.json の cameras にある dak-screen の position と target。
const VIEW = [...toThreePosition([9, 2, 6.7]), ...toThreePosition([0.25, 3.975, 6.7])]
// DakScreen と同じ中心・法線。中心の x = 0.255 は flux/DakPlayer.pg の PdfPosition と同じ。
const CENTER = toThreePosition([0.255, 3.975, 6.7])
const NORMAL = toThreeDirection([1, 0, 0])
const YAW = Math.atan2(NORMAL[0], NORMAL[2])
const RIGHT: Vec3 = [Math.cos(YAW), 0, -Math.sin(YAW)]

// ControlPanel.js (0.77.1): 12 × 6.75 m、pixelSize = 0.01。画面下端の帯は高さの 10% = 67.5 px。
// ボタンは帯の 60% = 40.5 px、paddingX は 15% = 10.125 px、gap は 10% = 6.75 px。
// 中心 x = -6 + (10.125 + 40.5 / 2 + i * 47.25) * 0.01、y = -3.375 + 67.5 / 2 * 0.01。
// URL・再生/一時停止・停止の順と、画面手前 z = 0.01 の配置は変更なし。
const SURFACE: Vec3 = [0, 0, 0.01]
const URL_BUTTON: Vec3 = [-5.69625, -3.0375, 0.01]
const PLAY_PAUSE: Vec3 = [-5.22375, -3.0375, 0.01]
const STOP: Vec3 = [-4.75125, -3.0375, 0.01]

type Aim = { position: Vec3; target: Vec3 }
type ToneSample = { frequency: number; db: number | null }

declare global {
  interface Window {
    __THREE_DEVTOOLS__: EventTarget
    dakPlayback: {
      videos: HTMLVideoElement[]
      aim: Aim | null
      scene: Scene | null
      renderCount: number
      findVisibleVideo: (accept?: (video: HTMLVideoElement) => boolean) => HTMLVideoElement | undefined
      sourceUrl: (video: HTMLVideoElement) => string | null
      measureAudio: () => { contexts: number; tones: ToneSample[] }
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
  const { url, out, 'state-dir': stateDir, 'bad-input': badInput } = values
  if (!url || !out || !stateDir?.trim()) throw new UsageError('必須の引数がありません')
  if (!/\.jpe?g$/i.test(out)) throw new UsageError('--out は JPEG のパスで指定してください')
  if (!badInput.trim()) throw new UsageError('--bad-input に空の文字列は指定できません')
  const preview = httpUrl(url, '--url')
  preview.searchParams.set('view', VIEW.join(','))
  return { preview, out, stateDir, badInput }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function recordFixtures(browser: Browser, directory: string) {
  // ワールドと同じブラウザの空のページで、WebM の映像と音を同時に録る。
  const page = await browser.newPage()
  try {
    const data = await page.evaluate(async (fixtures) => {
      const mimeType = 'video/webm;codecs=vp8,opus'
      if (!MediaRecorder.isTypeSupported(mimeType)) throw new Error(`録画できない形式です: ${mimeType}`)
      const audio = new AudioContext()
      try {
        await audio.resume()
        return await Promise.all(fixtures.map(async ({ frequency, color }) => {
          const canvas = document.createElement('canvas')
          canvas.width = 320
          canvas.height = 180
          const painter = canvas.getContext('2d')
          if (!painter) throw new Error('確認用動画の描画に失敗しました')
          const stream = canvas.captureStream(15)
          const destination = audio.createMediaStreamDestination()
          const oscillator = audio.createOscillator()
          oscillator.frequency.value = frequency
          oscillator.connect(destination)
          for (const track of destination.stream.getAudioTracks()) stream.addTrack(track)
          const recorder = new MediaRecorder(stream, { mimeType })
          let frame = 0
          const draw = () => {
            painter.fillStyle = color
            painter.fillRect(0, 0, canvas.width, canvas.height)
            painter.fillStyle = '#fff'
            painter.fillRect(frame++ * 4 % canvas.width, 85, 16, 10)
          }
          const timer = window.setInterval(draw, 1000 / 15)
          let stopTimer: number | undefined
          try {
            const movie = await new Promise<Blob>((resolve, reject) => {
              const chunks: Blob[] = []
              recorder.ondataavailable = (event) => chunks.push(event.data)
              recorder.onerror = () => reject(new Error(`確認用動画の録画に失敗しました (${frequency} Hz)`))
              recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }))
              oscillator.start()
              recorder.start()
              draw()
              stopTimer = window.setTimeout(() => recorder.stop(), 8_000)
            })
            if (!movie.size) throw new Error(`確認用動画が空です (${frequency} Hz)`)
            return Array.from(new Uint8Array(await movie.arrayBuffer()))
          } finally {
            window.clearInterval(timer)
            window.clearTimeout(stopTimer)
            oscillator.stop()
            for (const track of stream.getTracks()) track.stop()
          }
        }))
      } finally {
        await audio.close()
      }
    }, FIXTURES)
    await Promise.all(FIXTURES.map(({ file }, index) => writeFile(path.join(directory, file), Buffer.from(data[index]))))
  } finally {
    await page.close()
  }
}

async function serveFixtures(directory: string) {
  const files = new Map<string, Buffer>(await Promise.all(FIXTURES.map(async ({ file }) => [
    `/${file}`, await readFile(path.join(directory, file)),
  ] as const)))
  const server = createServer((request, response) => {
    const data = files.get((request.url ?? '').split('?')[0])
    response.setHeader('Access-Control-Allow-Origin', '*') // MediaElementAudioSourceNode で別ポートの音を受け取る。
    if (!data || (request.method !== 'GET' && request.method !== 'HEAD')) {
      response.writeHead(404).end()
      return
    }
    response.setHeader('Content-Type', 'video/webm')
    response.setHeader('Accept-Ranges', 'bytes')
    const range = request.headers.range
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range)
      const start = match ? Number(match[1]) : data.length
      const end = match?.[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1
      if (start > end) {
        response.writeHead(416, { 'Content-Range': `bytes */${data.length}` }).end()
        return
      }
      response.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${data.length}`, 'Content-Length': end - start + 1 })
      response.end(request.method === 'HEAD' ? undefined : data.subarray(start, end + 1))
    } else {
      response.writeHead(200, { 'Content-Length': data.length })
      response.end(request.method === 'HEAD' ? undefined : data)
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const port = (server.address() as { port: number }).port
  return {
    url: ({ file }: (typeof FIXTURES)[number]) => `http://127.0.0.1:${port}/${file}`,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
      server.closeAllConnections()
    }),
  }
}

function installPlaybackProbe(frequencies: number[]) {
  const analysers = new Map<AudioContext, { node: AnalyserNode; bins: Float32Array<ArrayBuffer> }>()
  const tappedOutputs = new WeakMap<AudioNode, Set<number>>()
  const { connect, disconnect } = AudioNode.prototype
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    const result = Reflect.apply(connect, this, args)
    const context = this.context
    if (context instanceof AudioContext && args[0] === context.destination) {
      let analyser = analysers.get(context)
      if (!analyser) {
        const node = context.createAnalyser()
        node.fftSize = 4096
        node.smoothingTimeConstant = 0
        analyser = { node, bins: new Float32Array(node.frequencyBinCount) }
        analysers.set(context, analyser)
      }
      // 出力先を置き換えず、実際に出力へ送られた信号だけを並列で測る。
      const output = Number(args[1] ?? 0)
      Reflect.apply(connect, this, [analyser.node, output])
      const outputs = tappedOutputs.get(this) ?? new Set<number>()
      outputs.add(output)
      tappedOutputs.set(this, outputs)
    }
    return result
  } as typeof connect
  AudioNode.prototype.disconnect = function (this: AudioNode, ...args: unknown[]) {
    Reflect.apply(disconnect, this, args)
    const outputs = tappedOutputs.get(this)
    if (!outputs) return
    const context = this.context
    const [destination, output] = args
    if (!args.length) outputs.clear()
    else if (typeof destination === 'number') outputs.delete(destination)
    else if (context instanceof AudioContext && destination === context.destination) {
      // 出力先を指定して外した場合、観測側だけにつながったままにしない。
      for (const index of outputs) {
        if (output !== undefined && index !== Number(output)) continue
        Reflect.apply(disconnect, this, [analysers.get(context)!.node, index])
        outputs.delete(index)
      }
    }
  } as typeof disconnect

  const probe: Window['dakPlayback'] = {
    videos: [], aim: null, scene: null, renderCount: 0,
    findVisibleVideo(accept = () => true) {
      let found: HTMLVideoElement | undefined
      // 0.77.1 も VideoMesh の ShaderMaterial の map uniform に VideoTexture を渡す。
      // Suspense が非表示にした旧映像は対象外。
      probe.scene?.traverseVisible((object) => {
        if (found || !(object as Mesh).isMesh) return
        const material = (object as Mesh).material as ShaderMaterial
        if (!material?.isShaderMaterial || !material.visible) return
        const texture = material.uniforms.map?.value as VideoTexture | undefined
        const video = texture?.image
        if (texture?.isVideoTexture && video instanceof HTMLVideoElement && accept(video)) found = video
      })
      return found
    },
    sourceUrl(video) {
      const url = URL.parse(video.src)
      url?.searchParams.delete('_ck')
      return url?.href ?? null
    },
    measureAudio() {
      const peak = frequencies.map(() => -Infinity)
      let contexts = 0
      for (const [context, { node, bins }] of analysers) {
        if (context.state !== 'running') continue
        contexts++
        node.getFloatFrequencyData(bins)
        frequencies.forEach((frequency, i) => {
          const bin = Math.round(frequency * node.fftSize / context.sampleRate)
          peak[i] = Math.max(peak[i], bins[bin - 1], bins[bin], bins[bin + 1])
        })
      }
      return { contexts, tones: frequencies.map((frequency, i) => ({ frequency, db: Number.isFinite(peak[i]) ? peak[i] : null })) }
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

async function click(page: Page, point: Vec3, deadline = Infinity) {
  await setAim(page, aimAt(point))
  if (performance.now() > deadline) throw new Error('操作 UI を出してから 2 秒以内にボタンを押せませんでした')
  // PointerLockControls を抜けても raycast は画面の中心から飛ぶ。
  await page.mouse.click(VIEWPORT.width / 2, VIEWPORT.height / 2)
  await page.evaluate(() => document.exitPointerLock())
}

async function submitUrl(page: Page, value: string) {
  const input = page.locator(`${OVERLAY} input[type=text]`)
  await input.fill(value, { timeout: 5_000 })
  await input.press('Enter', { timeout: 5_000 })
  await input.waitFor({ state: 'hidden', timeout: 5_000 })
}

async function readyVideoIndex(page: Page, url: string, paused = false) {
  // 同じ URL に戻るとキャッシュ内の要素が再利用される。添字ではなく表示中の src で待つ。
  const handle = await page.waitForFunction(({ url, paused }) => {
    const { videos, findVisibleVideo, sourceUrl } = window.dakPlayback
    const video = findVisibleVideo((element) => sourceUrl(element) === url && element.paused === paused &&
      element.readyState >= element.HAVE_CURRENT_DATA && !element.error && videos.includes(element))
    // waitForFunction は falsy だと待ち続けるので、添字 0 もオブジェクトに入れて返す。
    return video ? { index: videos.indexOf(video) } : null
  }, { url, paused }, { timeout: 15_000 })
  try {
    const result = await handle.jsonValue()
    if (!result) throw new Error(`指定した再生状態の動画要素を取得できませんでした: ${url}`)
    return result.index
  } finally {
    await handle.dispose()
  }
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

async function observe(page: Page) {
  return page.evaluate(async ({ threshold }) => {
    const probe = window.dakPlayback
    const times = new Map<HTMLVideoElement, { previous: number; visible: boolean; advanced: boolean; moved: boolean }>()
    const audio: { elapsedMs: number; contexts: number; tones: ToneSample[] }[] = []
    const started = performance.now()
    const renderStart = probe.renderCount
    const sample = () => {
      for (const video of probe.videos) {
        const current = video.currentTime
        const visible = probe.findVisibleVideo((element) => element === video) !== undefined
        const last = times.get(video)
        times.set(video, {
          previous: current, visible,
          advanced: !!last && (last.advanced || (visible && last.visible && current > last.previous)),
          moved: !!last && (last.moved || current !== last.previous),
        })
      }
      audio.push({ elapsedMs: Math.round(performance.now() - started), ...probe.measureAudio() })
    }
    // ループの境目で時刻が戻るため、観測区間の前後だけでなく途中でも測る。
    sample()
    const timer = window.setInterval(sample, 100)
    await new Promise<void>((resolve) => window.setTimeout(resolve, 1_000))
    window.clearInterval(timer)
    sample()
    const tones = audio[0].tones.map(({ frequency }, i) => {
      const levels = audio.flatMap(({ tones }) => tones[i].db ?? [])
      return {
        frequency, peakDb: levels.length ? Math.max(...levels) : null,
        audibleSamples: levels.filter((db) => db >= threshold).length,
      }
    })
    return {
      renderFrames: probe.renderCount - renderStart,
      standby: probe.standbyVisible(),
      audio: { thresholdDb: threshold, tones, samples: audio },
      videos: probe.videos.map((video) => ({
        src: video.src, sourceUrl: probe.sourceUrl(video), visible: times.get(video)?.visible ?? false,
        paused: video.paused, muted: video.muted, currentTime: video.currentTime, readyState: video.readyState,
        error: video.error ? `${video.error.code}: ${video.error.message}` : null,
        advanced: times.get(video)?.advanced ?? false,
        moved: times.get(video)?.moved ?? false,
      })),
    }
  }, { threshold: AUDIBLE_DB })
}

type Observation = Awaited<ReturnType<typeof observe>>

function requireStandby({ standby }: Observation, expected: boolean) {
  if (standby !== expected) throw new Error(expected ? '待ち受けが出ていません' : '再生中に待ち受けが出ています')
}

function requireVisibleUrl({ videos }: Observation, url: string) {
  const visible = videos.filter((video) => video.visible)
  if (visible.length !== 1 || visible[0].sourceUrl !== url) throw new Error(`表示中の動画が ${url} に切り替わりませんでした`)
}

function requirePlaying({ videos }: Observation, index: number) {
  const video = videos[index]
  if (!video?.visible || video.paused || !video.advanced || video.error) throw new Error('表示中の動画の再生時刻が進みませんでした')
}

function requireTone({ audio }: Observation, frequency: number, expected: boolean) {
  const tone = audio.tones.find((entry) => entry.frequency === frequency)
  if (!tone || audio.samples.length < 3 || audio.samples.some(({ contexts }) => contexts === 0)) {
    throw new Error('出力の音を観測できませんでした')
  }
  // 再生中は一瞬だけ鳴っても合格にせず、無音の確認では短い混入も見逃さない。
  if (expected ? tone.audibleSamples <= audio.samples.length / 2 : tone.audibleSamples !== 0) {
    throw new Error(expected ? `${frequency} Hz の音が続けて出ませんでした` : `${frequency} Hz の音が残っています`)
  }
}

async function jpeg(page: Page, canvas: Locator) {
  // ビューポート内に固定されたキャンバス。SwiftShader で連続描画を待つのではなく、その領域を撮る。
  const clip = await canvas.boundingBox({ timeout: 10_000 })
  if (!clip) throw new Error('撮影するキャンバスの位置を取得できませんでした')
  for (let quality = 80; quality >= MIN_QUALITY; quality -= 10) {
    const image = await page.screenshot({ type: 'jpeg', quality, clip, timeout: 15_000,
      style: `${OVERLAY}, ${OVERLAY} * { visibility: hidden !important }` })
    if (image.byteLength <= MAX_BYTES) return { image, quality }
  }
  throw new Error(`品質 ${MIN_QUALITY} でも JPEG が上限の ${MAX_BYTES} バイトを超えます`)
}

type StepResult = {
  step: string
  passed: boolean
  observation: Observation | null
  pageErrors: string[]
  consoleErrors: string[]
  errors: string[]
  image: { path: string; quality: number; bytes: number } | null
}

type Check = (state: Observation) => void

async function run(page: Page, { preview, out, stateDir, badInput }: ReturnType<typeof readArgs>, a: string, b: string, steps: StepResult[]) {
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  const [toneA, toneB] = FIXTURES.map(({ frequency }) => frequency)
  await page.addInitScript(installPlaybackProbe, [toneA, toneB])
  await page.goto(preview.href, { waitUntil: 'domcontentloaded' })
  const canvas = page.locator('canvas').first()
  await canvas.waitFor({ state: 'visible', timeout: 60_000 })
  // capture.ts と同じく GLB とテクスチャを待つ。URL の入力中だけ DevEnvironment の DOM が見える。
  await page.waitForTimeout(12_000)
  await page.addStyleTag({
    content: `body * { visibility: hidden !important; transition: none !important }
      canvas, ${OVERLAY}, ${OVERLAY} * { visibility: visible !important }`,
  })
  async function step(name: string, action: () => Promise<void>, ...checks: Check[]) {
    const errors: string[] = []
    async function attempt(action: () => void | Promise<void>) {
      try { await action() } catch (error) { errors.push(errorMessage(error)) }
    }
    const imagePath = path.resolve(stateDir, `${steps.length + 1}-${name}.jpg`)
    let captured: StepResult['image'] = null
    const capture = async () => {
      const { image, quality } = await jpeg(page, canvas)
      await writeFile(imagePath, image)
      captured = { path: imagePath, quality, bytes: image.byteLength }
      if (name === 'play' && !errors.length && !pageErrors.length) {
        await mkdir(path.dirname(out), { recursive: true })
        await writeFile(out, image)
      }
    }
    await attempt(action)
    await attempt(() => setAim(page, null))
    if (name === 'open-controls') await attempt(capture) // 帯が自動で隠れる前に撮る。
    let observation: Observation | null = null
    await attempt(async () => {
      const state = observation = await observe(page)
      if (!errors.length) for (const check of checks) await attempt(() => check(state))
    })
    if (name !== 'open-controls') await attempt(capture)
    // 不正な URL で出る console.error は診断用。未捕捉の例外だけを不合格にする。
    const passed = errors.length === 0 && pageErrors.length === 0
    steps.push({ step: name, passed, observation, pageErrors: [...pageErrors], consoleErrors: consoleErrors.splice(0), errors, image: captured })
    console.log(JSON.stringify({ step: name, passed, errors, pageErrors }))
    return passed
  }

  // UI が保持する playing は、URL が無い初期状態でも真。動画要素の paused とは別。
  let playing = true
  async function button(point: Vec3) {
    if (!playing) {
      await click(page, point)
      return
    }
    await page.waitForTimeout(4_000) // 3 秒で帯が隠れた後に、板を押して帯を出し直す。
    await click(page, SURFACE)
    await click(page, point, performance.now() + 2_000)
  }

  let index = -1
  const inputUrl = async (url: string) => {
    await button(URL_BUTTON)
    await submitUrl(page, url)
  }
  const enterVideo = async (url: string) => {
    await inputUrl(url)
    index = await readyVideoIndex(page, url, !playing)
  }
  const visible = (url: string): Check => (state) => requireVisibleUrl(state, url)
  const advancing: Check = (state) => requirePlaying(state, index)
  const standby = (expected: boolean): Check => (state) => requireStandby(state, expected)
  const tone = (frequency: number, expected = true): Check => (state) => requireTone(state, frequency, expected)
  const stationary: Check = ({ videos }) => {
    if (!videos[index]?.paused || videos[index].moved) throw new Error('一時停止中に再生時刻が変わりました')
  }

  if (!await step('initial', async () => {}, (state) => {
    if (state.videos.length !== 0) throw new Error('初期状態で動画要素が作られています')
  }, standby(true))) return 1
  if (!await step('open-controls', () => click(page, SURFACE))) return 1
  if (!await step('play', () => enterVideo(a), visible(a), advancing, standby(false), tone(toneA))) return 1
  if (!await step('pause', async () => {
    await button(PLAY_PAUSE)
    await waitPaused(page, index, true)
    playing = false
    await page.waitForTimeout(250) // 出力のバッファと FFT の窓から停止直前の音が抜けるのを待つ。
  }, stationary, standby(true), tone(toneA, false), tone(toneB, false))) return 1
  const pressPlay = async () => {
    await button(PLAY_PAUSE)
    await waitPaused(page, index, false)
    playing = true
  }
  if (!await step('resume', pressPlay, visible(a), advancing, standby(false), tone(toneA))) return 1
  if (!await step('switch-to-b', () => enterVideo(b), visible(b), advancing, standby(false), tone(toneB))) return 1
  if (!await step('return-to-a', () => enterVideo(a), visible(a), advancing, standby(false), tone(toneA), tone(toneB, false))) return 1
  if (!await step('bad-input', async () => {
    await inputUrl(badInput)
    await page.waitForTimeout(5_000)
    await waitForVideoToDisappear(page)
  }, (state) => {
    if (state.renderFrames === 0) throw new Error('不正な URL の入力後に描画フレームがありません')
    if (state.videos.some((video) => !video.visible && !video.paused && !video.muted)) {
      throw new Error('見えていない動画の要素が音を出したまま再生しています')
    }
  }, standby(true))) return 1
  if (!await step('stop', async () => {
    await enterVideo(a)
    const state = await observe(page)
    requirePlaying(state, index)
    requireTone(state, toneA, true)
    await button(STOP)
    await waitPaused(page, index, true)
    await waitForVideoToDisappear(page)
    playing = false
  }, standby(true))) return 1
  if (!await step('url-after-stop', () => enterVideo(a), visible(a), stationary, standby(true))) return 1
  if (!await step('play-after-stop', pressPlay, visible(a), advancing, standby(false), tone(toneA))) return 1
  return 0
}

async function main(argv: string[]) {
  const options = readArgs(argv)
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
    console.error('check-playback: 環境変数 PLAYWRIGHT_BROWSERS_PATH がありません（Chromium の置き場所を指定してください）')
    return 1
  }
  await mkdir(options.stateDir, { recursive: true })
  const reportPath = path.resolve(options.stateDir, 'playback.json')
  const directory = await mkdtemp(path.join(tmpdir(), 'dak-playback-'))
  const report = { passed: false, fixtures: [] as string[], steps: [] as StepResult[], error: null as string | null }
  try {
    const browser = await chromium.launch({ args: [
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required',
    ] })
    let fixtures: Awaited<ReturnType<typeof serveFixtures>> | undefined
    try {
      await recordFixtures(browser, directory)
      fixtures = await serveFixtures(directory)
      const [a, b] = FIXTURES.map(fixtures.url)
      report.fixtures = [a, b]
      const page = await browser.newPage({ viewport: VIEWPORT })
      const result = await run(page, options, a, b, report.steps)
      report.passed = result === 0
      return result
    } finally {
      try { await browser.close() } finally { await fixtures?.close() }
    }
  } catch (error) {
    report.passed = false
    report.error = errorMessage(error)
    throw error
  } finally {
    try {
      await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`)
      console.log(reportPath)
    } finally {
      await rm(directory, { recursive: true })
    }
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
