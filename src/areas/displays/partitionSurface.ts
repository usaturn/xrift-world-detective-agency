import { BufferGeometry, Float32BufferAttribute } from 'three'
import type { Quat, Vec3 } from '../../lib/coords'

interface Transform {
  position: Vec3
  rotation: Quat
  scale: Vec3
}

function fail(path: string, expected: string): never {
  throw new Error(`partition-display.json の ${path}: ${expected} が必要です`)
}

function readRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, 'オブジェクト')
  return value as Record<string, unknown>
}

function readNumbers(value: unknown, path: string): number[] {
  if (!Array.isArray(value)) fail(path, '数の配列')
  return Array.from(value, (item: unknown, index) => {
    if (typeof item !== 'number' || !Number.isFinite(item)) fail(`${path}[${index}]`, '有限の数')
    return item
  })
}

function readVec3(value: unknown, path: string): Vec3 {
  const items = readNumbers(value, path)
  if (items.length !== 3) fail(path, '3 成分')
  return [items[0], items[1], items[2]]
}

function readQuat(value: unknown, path: string): Quat {
  const items = readNumbers(value, path)
  if (items.length !== 4) fail(path, '4 成分')
  return [items[0], items[1], items[2], items[3]]
}

function readTransform(value: unknown, path: string): Transform {
  const record = readRecord(value, path)
  return {
    position: readVec3(record.position, `${path}.position`),
    rotation: readQuat(record.rotation, `${path}.rotation`),
    scale: readVec3(record.scale, `${path}.scale`),
  }
}

function createComponentGeometries(positions: number[], uvs: number[], indices: number[]): BufferGeometry[] {
  const parents = Array.from({ length: positions.length / 3 }, (_, vertex) => vertex)
  function rootOf(vertex: number): number {
    while (parents[vertex] !== vertex) {
      parents[vertex] = parents[parents[vertex]]
      vertex = parents[vertex]
    }
    return vertex
  }

  for (let i = 0; i < indices.length; i += 3) {
    const root = rootOf(indices[i])
    parents[rootOf(indices[i + 1])] = root
    parents[rootOf(indices[i + 2])] = root
  }

  const components = new Map<number, number[]>()
  for (let i = 0; i < indices.length; i += 3) {
    const root = rootOf(indices[i])
    let component = components.get(root)
    if (component === undefined) {
      component = []
      components.set(root, component)
    }
    component.push(indices[i], indices[i + 1], indices[i + 2])
  }

  return Array.from(components.values(), (component) => {
    const vertexMap = new Map<number, number>()
    const localPositions: number[] = []
    const localUvs: number[] = []
    const localIndices = component.map((vertex) => {
      const existing = vertexMap.get(vertex)
      if (existing !== undefined) return existing
      const index = vertexMap.size
      vertexMap.set(vertex, index)
      const p = vertex * 3
      const uv = vertex * 2
      localPositions.push(positions[p], positions[p + 1], positions[p + 2])
      localUvs.push(uvs[uv], uvs[uv + 1])
      return index
    })

    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(localPositions, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(localUvs, 2))
    geometry.setIndex(localIndices)
    geometry.computeBoundingSphere()
    return geometry
  })
}

export function createPartitionSurface(data: unknown): {
  geometries: BufferGeometry[]
  placement: Transform
  relative: Transform
} {
  const record = readRecord(data, '(root)')
  const placement = readTransform(record.placement, 'placement')
  const relative = readTransform(record.relative, 'relative')
  const positions = readNumbers(record.positions, 'positions')
  const uvs = readNumbers(record.uvs, 'uvs')
  const indices = readNumbers(record.indices, 'indices')
  if (positions.length % 3 !== 0) fail('positions', '頂点ごとに 3 成分')
  const vertexCount = positions.length / 3
  if (uvs.length !== 2 * vertexCount) fail('uvs', '頂点ごとに 2 成分')
  if (indices.length % 3 !== 0) fail('indices', '三角形ごとに 3 つの頂点番号')
  indices.forEach((value, index) => {
    if (!Number.isInteger(value) || value < 0 || value >= vertexCount) {
      fail(`indices[${index}]`, `0 以上 ${vertexCount} 未満の整数`)
    }
  })

  return { geometries: createComponentGeometries(positions, uvs, indices), placement, relative }
}
