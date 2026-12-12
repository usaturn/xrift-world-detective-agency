import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import type { PlacementFile } from '../../../src/lib/placement.ts'
import { checkOutput, collectBundle, convertBundle, loadWorld } from '../../convert/index.ts'
import { defaultOutPublic, defaultOutSrc, serializePlacementFile, writeOutputs } from '../../convert/output.ts'
import { readDirectoryLayout } from './directory.ts'
import { directoryTexture, menuTexture, nameplateTexture, noticeTexture, signBandTexture } from './textures.ts'
import { buildUnlitGlb } from './unlit-glb.ts'
import type { UnlitMaterialSpec } from './unlit-glb.ts'

const area = 'signage'
const frame = 'bar-menu-frame'
const corridor = 'corridor-signs'
const band = 'sign-band'
const menu = 'bar-menu.jpg'
const models = [frame, corridor, band]
const maxPublicBytes = 3 * 1024 * 1024

interface OutputDirs {
  readonly outPublic: string
  readonly outSrc: string
}

const finalDirs: OutputDirs = { outPublic: defaultOutPublic(area), outSrc: defaultOutSrc(area) }

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function requireFont(): void {
  let families: string
  try {
    families = execFileSync('fc-list', [':family=IPAPGothic', 'family'], { encoding: 'utf8' })
  } catch (error) {
    throw new Error(`fc-list で IPAPGothic を確認できません: ${describe(error)}`)
  }
  if (families.trim() === '') throw new Error('IPAPGothic がありません')
}

function material(image: Buffer, mimeType: UnlitMaterialSpec['mimeType'], tint: number, blend = false): UnlitMaterialSpec {
  return { image, mimeType, tint: [tint, tint, tint], blend }
}

async function stageUnlit(
  world: ReturnType<typeof loadWorld>, dirs: OutputDirs, bundle: string, name: string, materials: Map<string, UnlitMaterialSpec>,
): Promise<void> {
  const includeMesh = [...materials.keys()]
  const scene = collectBundle(world, { bundle, includeMesh })
  const model = `${name}.glb`
  for (const placement of scene.placements) {
    if (placement.colliders.length > 0 || placement.seats.length > 0) {
      throw new Error(`${name}: 配置 '${placement.id}' に当たり判定または座席があります`)
    }
  }
  const placements: PlacementFile = {
    area,
    model,
    source: {
      revision: world.revision, bundle, slot: null, placements: [],
      includeMeshes: includeMesh, excludeMeshes: [], meshes: scene.meshes,
    },
    placements: scene.placements,
  }
  writeOutputs([
    { path: path.join(dirs.outPublic, model), data: await buildUnlitGlb(scene, materials) },
    { path: path.join(dirs.outSrc, `${name}.json`), data: serializePlacementFile(placements) },
  ])
}

// まだ無いディレクトリも、存在する親までたどってシンボリックリンクを解決する。
function physicalPath(absolute: string): string {
  try {
    return fs.realpathSync(absolute)
  } catch (error) {
    const parent = path.dirname(absolute)
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === absolute) throw error
    return path.join(physicalPath(parent), path.basename(absolute))
  }
}

function assertPreviewSeparate(previewDir: string): void {
  const preview = physicalPath(path.resolve(previewDir))
  for (const dir of [finalDirs.outPublic, finalDirs.outSrc]) {
    const relative = path.relative(physicalPath(path.resolve(dir)), preview)
    if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)) {
      throw new Error(`--preview-dir は生成物の出力先 '${dir}' の外にしてください`)
    }
  }
}

function publish(staged: OutputDirs): void {
  const stagedFiles = (from: string, to: string, files: string[]) => files.map((file) => ({
    path: path.join(to, file), data: fs.readFileSync(path.join(from, file)),
  }))
  const assets = stagedFiles(staged.outPublic, finalDirs.outPublic, [...models.map((name) => `${name}.glb`), menu])
  const total = assets.reduce((sum, asset) => sum + asset.data.byteLength, 0)
  if (total > maxPublicBytes) throw new Error(`public/signage の生成物が ${maxPublicBytes} バイトを超えます（${total} バイト）`)
  const outputs = [...assets, ...stagedFiles(staged.outSrc, finalDirs.outSrc, models.map((name) => `${name}.json`))]
  writeOutputs(outputs)
  for (const output of outputs) console.log(`${output.path}: ${output.data.byteLength} バイト`)
  console.log(`${finalDirs.outPublic} の生成物の合計: ${total} バイト`)
}

async function build(source: string, previewDir?: string): Promise<void> {
  requireFont()
  if (previewDir !== undefined) assertPreviewSeparate(previewDir)
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'signage-build-'))
  const dirs = { outPublic: path.join(temp, 'public'), outSrc: path.join(temp, 'src') }
  try {
    await convertBundle({ source, area, bundle: 'bar-menu/frame', name: frame, ...dirs })

    const image = (file: string) => path.join(source, 'assets', 'images', file)
    const layout = readDirectoryLayout(source)
    const [directoryPng, bandPng, menuJpeg] = await Promise.all([
      directoryTexture(layout), signBandTexture(image('signage/sign-band.png'), layout), menuTexture(image('bar-menu/menu.png')),
    ])
    const corridorImages = [
      ['Nameplate1', 'corridor/nameplate-01.png', nameplateTexture, 0.85],
      ['Nameplate2', 'corridor/nameplate-02.png', nameplateTexture, 0.85],
      ['Nameplate3', 'corridor/nameplate-03.png', nameplateTexture, 0.85],
      ['CorridorAd1', 'nagaya/notice-1.png', noticeTexture, 0.9],
      ['CorridorAd2', 'nagaya/notice-2.png', noticeTexture, 0.9],
    ] as const
    const corridorMaterials = new Map<string, UnlitMaterialSpec>(await Promise.all(
      corridorImages.map(async ([name, file, texture, tint]) => [
        name, material(await texture(image(file)), 'image/jpeg', tint),
      ] as const),
    ))
    corridorMaterials.set('DirectoryBoard', material(directoryPng, 'image/png', 1))
    const bandMaterials = new Map([['SignBand', material(bandPng, 'image/png', 0.95, true)]])
    fs.writeFileSync(path.join(dirs.outPublic, menu), menuJpeg)

    const world = loadWorld(source)
    await stageUnlit(world, dirs, 'shell/bundles/corridor-v1', corridor, corridorMaterials)
    await stageUnlit(world, dirs, 'shell/bundles/office-v1', band, bandMaterials)

    const failed: string[] = []
    for (const name of models) {
      const report = await checkOutput({ source, area, name, ...dirs })
      for (const line of report.lines) console.log(line)
      for (const error of report.errors) console.error(error)
      if (!report.passed) failed.push(name)
    }
    if (failed.length > 0) throw new Error(`照合に不合格: ${failed.join(', ')}`)

    if (previewDir !== undefined) {
      writeOutputs([
        { path: path.join(previewDir, 'directory.png'), data: directoryPng },
        { path: path.join(previewDir, 'sign-band.png'), data: bandPng },
      ])
    }
    publish(dirs)
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

function cliArgs(): { source: string; previewDir?: string } | undefined {
  const usage = '使い方: node tools/areas/signage/build.ts --source <移植元の checkout> [--preview-dir <dir>]'
  try {
    const { values } = parseArgs({
      options: { source: { type: 'string' }, 'preview-dir': { type: 'string' } },
    })
    if (values.source && values['preview-dir'] !== '') return { source: values.source, previewDir: values['preview-dir'] }
  } catch (error) {
    console.error(describe(error))
  }
  console.error(usage)
  return undefined
}

const args = cliArgs()
if (args === undefined) {
  process.exitCode = 2
} else {
  try {
    await build(args.source, args.previewDir)
  } catch (error) {
    console.error(describe(error))
    process.exitCode = 1
  }
}
