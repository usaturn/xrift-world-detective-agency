// リポジトリの root で実行: node tools/areas/cityscape/build.ts --source <移植元の checkout>

import { parseArgs } from 'node:util'
import type { Vec3 } from '../../../src/lib/coords.ts'
import { ConvertError, loadWorld } from '../../convert/index.ts'
import { rotateVector } from '../../convert/math.ts'
import { collectCityscape } from './collect.ts'

function readSourceArg(): string {
  let source: string | undefined
  try {
    source = parseArgs({ options: { source: { type: 'string' } } }).values.source
  } catch (error) {
    throw new ConvertError(error instanceof Error ? error.message : String(error))
  }
  if (!source?.trim()) throw new ConvertError('--source に移植元の checkout を指定してください')
  return source
}

function formatVector(vector: Vec3): string {
  return vector.map((value) => {
    const rounded = value.toFixed(4)
    return rounded === '-0.0000' ? '0.0000' : rounded
  }).join(',')
}

try {
  const scene = collectCityscape(loadWorld(readSourceArg()))
  const ads = scene.materials.filter(({ ad }) => ad !== null).length
  console.log(`nodes=${scene.nodes.length} materials=${scene.materials.length} ads=${ads}`)
  for (const node of scene.nodes) {
    const facing = rotateVector(node.rotation, [0, 0, 1])
    console.log(`${node.name}\tpos=${formatVector(node.position)}\tfacing=${formatVector(facing)}`)
  }
} catch (error) {
  if (!(error instanceof ConvertError)) throw error
  console.error(error.message)
  process.exitCode = 1
}
