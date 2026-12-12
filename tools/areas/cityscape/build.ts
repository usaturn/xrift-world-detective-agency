// リポジトリの root で実行:
// node tools/areas/cityscape/build.ts --source <移植元の checkout> [--max-texture <px>] [--out <GLB のパス>]

import { parseArgs } from 'node:util'
import type { Vec3 } from '../../../src/lib/coords.ts'
import { ConvertError, DEFAULT_MAX_TEXTURE, loadWorld } from '../../convert/index.ts'
import { rotateVector } from '../../convert/math.ts'
import { collectCityscape } from './collect.ts'
import { writeCityscapeGlb } from './glb.ts'

function readArgs(): { source: string; maxTexture: number; out: string } {
  const options = {
    source: { type: 'string' },
    'max-texture': { type: 'string', default: String(DEFAULT_MAX_TEXTURE) },
    out: { type: 'string', default: 'public/cityscape/cityscape.glb' },
  } as const
  let args
  try {
    args = parseArgs({ options }).values
  } catch (error) {
    throw new ConvertError(error instanceof Error ? error.message : String(error))
  }
  const { source, 'max-texture': size, out } = args
  if (!source?.trim()) throw new ConvertError('--source に移植元の checkout を指定してください')
  if (!out.trim()) throw new ConvertError('--out に GLB のパスを指定してください')
  const maxTexture = Number(size)
  if (!/^\d+$/.test(size) || !Number.isSafeInteger(maxTexture) || maxTexture < 1) {
    throw new ConvertError('--max-texture に正の整数を指定してください')
  }
  return { source, maxTexture, out }
}

function formatVector(vector: Vec3): string {
  return vector.map((value) => {
    const rounded = value.toFixed(4)
    return rounded === '-0.0000' ? '0.0000' : rounded
  }).join(',')
}

try {
  const { source, maxTexture, out } = readArgs()
  const scene = collectCityscape(loadWorld(source))
  const ads = scene.materials.filter(({ ad }) => ad !== null).length
  console.log(`nodes=${scene.nodes.length} materials=${scene.materials.length} ads=${ads}`)
  for (const node of scene.nodes) {
    const facing = rotateVector(node.rotation, [0, 0, 1])
    console.log(`${node.name}\tpos=${formatVector(node.position)}\tfacing=${formatVector(facing)}`)
  }
  const report = await writeCityscapeGlb(scene, { maxTexture, out })
  for (const image of report.images) {
    console.log(`${image.name}\t${image.mimeType}\t${image.bytes} B`)
  }
  console.log(`${out}\t${report.bytes} B`)
} catch (error) {
  if (!(error instanceof ConvertError)) throw error
  console.error(error.message)
  process.exitCode = 1
}
