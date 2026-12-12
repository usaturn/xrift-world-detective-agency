import { writeFileSync } from 'node:fs'
import { posix } from 'node:path'
import { parseArgs } from 'node:util'
import type { Vec3 } from '../../../src/lib/coords.ts'
import { toThreePosition, toThreeQuaternion } from '../../../src/lib/coords.ts'
import { checkOutput, convertBundle, ConvertError, loadWorld } from '../../convert/index.ts'
import type { World, WorldSlot } from '../../convert/world.ts'

const area = 'interactions'
const bundles = [
  { bundle: 'shell/bundles/door-leaves-v1', name: 'door-leaf-west', includeMesh: ['DoorLeafWest'] },
  { bundle: 'shell/bundles/door-leaves-v1', name: 'door-leaf-east', includeMesh: ['DoorLeafEast'] },
  { bundle: 'office/bundles/cleaning-droid-v1' },
  { bundle: 'office/bundles/recon-drone-v1' },
]
const usage = '使い方: node tools/areas/interactions/convert.ts --source <移植元の checkout>'

function readSource(): string {
  const { values } = parseArgs({
    options: { source: { type: 'string' } },
    strict: true,
    allowPositionals: false,
  })
  if (!values.source) throw new ConvertError(usage)
  return values.source
}

function seatKind(slot: WorldSlot, id: string): string {
  for (let parent = slot.parent; parent !== null; parent = parent.parent) {
    if (parent.prototype !== null && parent.prototype !== 'seat') return parent.prototype
  }
  throw new ConvertError(`座席 '${id}' の家具の prototype が見つかりません`)
}

function readVec3(value: unknown, fallback: Vec3, label: string): Vec3 {
  if (value === undefined) return fallback
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new ConvertError(`${label} は有限の数 3 つの配列でなければなりません`)
  }
  return [value[0], value[1], value[2]]
}

function round(value: number): number {
  const rounded = Number(value.toFixed(6))
  return rounded === 0 ? 0 : rounded
}

function collectSeats(world: World) {
  // loadWorld の索引は、展開した文書の順に Slot を保持している。
  const seats = []
  for (const [slotId, slot] of world.slots) {
    const components = slot.node.components ?? []
    if (!components.some(({ type }) => type?.split('.').at(-1) === 'AvatarAnchor')) continue

    const id = slotId.replace(/_[0-9a-f]{8}$/, '')
    const kind = seatKind(slot, id)
    const boxes = components.filter(({ type }) => type?.split('.').at(-1) === 'BoxCollider')
    if (boxes.length !== 1) {
      throw new ConvertError(`座席 '${id}' の BoxCollider は 1 つ必要です（${boxes.length} 件）`)
    }
    const fields = boxes[0].fields
    const offset = readVec3(fields?.Offset, [0, 0, 0], `座席 '${id}' の Offset`)
    const size = readVec3(fields?.Size, [1, 1, 1], `座席 '${id}' の Size`)
    seats.push({
      id,
      kind,
      position: toThreePosition(slot.world.position).map(round),
      rotation: toThreeQuaternion(slot.world.rotation).map(round),
      touch: {
        center: toThreePosition(offset).map(round),
        size: size.map((value, index) => round(value * slot.world.scale[index])),
      },
    })
  }
  if (seats.length === 0) throw new ConvertError('座席が見つかりません')
  return seats
}

async function main(): Promise<number> {
  try {
    const source = readSource()
    const world = loadWorld(source)
    const seats = collectSeats(world)

    for (const bundle of bundles) {
      const result = await convertBundle({ source, area, ...bundle })
      console.log(`GLB: ${result.glb}（${result.glbBytes} バイト）`)
      console.log(`配置: ${result.placementCount} 件`)
      console.log(`GLB に入れた mesh: ${result.meshes.join(', ')}`)
    }

    const data = { source: { revision: world.revision }, seats }
    writeFileSync('src/areas/interactions/seats.json', JSON.stringify(data, null, 2) + '\n')
    const counts = new Map<string, number>()
    for (const { kind } of seats) counts.set(kind, (counts.get(kind) ?? 0) + 1)
    for (const [kind, count] of counts) console.log(`座席 ${kind}: ${count} 件`)
    console.log(`座席合計: ${seats.length} 件`)

    let passed = true
    for (const { bundle, name } of bundles) {
      const report = await checkOutput({ source, area, name: name ?? posix.basename(bundle) })
      for (const line of report.lines) console.log(line)
      for (const error of report.errors) console.error(error)
      if (!report.passed) passed = false
    }
    return passed ? 0 : 1
  } catch (error) {
    if (!(error instanceof ConvertError)) throw error
    console.error(error.message)
    return 1
  }
}

process.exitCode = await main()
