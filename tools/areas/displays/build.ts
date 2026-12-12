import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import { OVERLAY_IMAGE, SOURCE_FRAMES } from '../../../src/areas/displays/frames.ts'
import type { DisplayImage } from '../../../src/areas/displays/frames.ts'
import { collectBundle, loadWorld } from '../../convert/index.ts'
import { round6 } from '../../convert/scene.ts'

const root = path.resolve(import.meta.dirname, '../../..')
const imageDir = 'public/displays'
const surfaceFile = 'src/areas/displays/surfaces/partition-display.json'
const bundle = 'shell/bundles/partition-v1'
const renderer = 'PartitionDisplay'

function partitionSurface(source: string) {
  const world = loadWorld(source)
  if (world.revision === null) throw new Error(`移植元の checkout の HEAD を取得できません: ${source}`)

  const { placements, nodes } = collectBundle(world, { bundle, includeMesh: [renderer] })
  if (placements.length !== 1) throw new Error(`${bundle} の配置が 1 件ではありません: ${placements.length} 件`)
  if (nodes.length !== 1) throw new Error(`${renderer} の node が 1 つではありません: ${nodes.length} 個`)

  const [{ position, rotation, scale }] = placements
  const [{ relative, primitives }] = nodes
  if (primitives.length !== 1) throw new Error(`${renderer} の primitive が 1 つではありません: ${primitives.length} 個`)
  const [{ positions, uvs, indices }] = primitives
  return {
    source: { revision: world.revision, bundle, renderer },
    placement: { position, rotation, scale },
    relative,
    positions: Array.from(positions, round6),
    uvs: Array.from(uvs, round6),
    indices: Array.from(indices),
  }
}

async function resizeImage(source: string, image: DisplayImage) {
  const input = sharp(path.join(source, image.source))
  const { width, height } = await input.metadata()
  if (width * image.height !== height * image.width) {
    throw new Error(`${image.source}: 元画像（${width}×${height}）と出力（${image.width}×${image.height}）の縦横比が違います`)
  }
  const data = await input.resize(image.width, image.height).png({ compressionLevel: 9 }).toBuffer()
  return { file: `${imageDir}/${image.file}`, data }
}

async function build(source: string) {
  const surface = Buffer.from(`${JSON.stringify(partitionSurface(source))}\n`)
  const images = []
  for (const image of [...SOURCE_FRAMES.flatMap((frame) => frame.images), OVERLAY_IMAGE]) {
    images.push(await resizeImage(source, image))
  }

  // 移植元の読み込みと変換をすべて終えるまで、出力には触れない。
  await mkdir(path.join(root, imageDir), { recursive: true })
  await mkdir(path.dirname(path.join(root, surfaceFile)), { recursive: true })
  for (const { file, data } of [...images, { file: surfaceFile, data: surface }]) {
    await writeFile(path.join(root, file), data)
    console.log(`${file}: ${data.byteLength} バイト`)
  }
  console.log(`${imageDir}/ 合計: ${images.reduce((sum, { data }) => sum + data.byteLength, 0)} バイト`)
}

function sourceArgument() {
  const { values } = parseArgs({ options: { source: { type: 'string' } } })
  if (!values.source) throw new Error('--source が必要です')
  return values.source
}

async function main() {
  let source: string
  try {
    source = sourceArgument()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    console.error('使い方: node tools/areas/displays/build.ts --source <移植元の checkout>')
    process.exitCode = 2
    return
  }

  try {
    await build(source)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}

await main()
