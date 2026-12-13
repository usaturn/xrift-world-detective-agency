/// <reference types="vite/client" />
/**
 * 開発環境用エントリーポイント
 *
 * ローカル開発時（npm run dev）に使用されます。
 * 本番ビルド（npm run build）では使用されません。
 */

import { XRiftProvider } from '@xrift/world-components'
import type { CameraConfig, PhysicsConfig } from '@xrift/world-components'
import { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { World } from './World'
import xriftConfig from '../xrift.json'

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element not found')

const devModule = import.meta.env.DEV ? await import('@xrift/world-components/dev') : null
if (!devModule) throw new Error('xrift-port-dev-only: This entry point is for development only')
const { DevEnvironment } = devModule

const worldConfig = xriftConfig.world as {
  physics?: PhysicsConfig
  camera?: CameraConfig
  outputBufferType?: string
}

// 開発時だけの道具（撮影用の視点の指定と、当たり判定の表示。docs/porting.md）。
// vite build では import.meta.env.DEV が偽に置き換わり、この分岐と動的 import ごと消える
const ViewOverride = import.meta.env.DEV ? lazy(() => import('./dev/ViewOverride')) : null
const ColliderOverlay = import.meta.env.DEV ? lazy(() => import('./dev/ColliderOverlay')) : null

// ?view=px,py,pz,tx,ty,tz（カメラの位置と注視点。three.js の座標）。有限の数 6 つでなければ無視する
function parseView(value: string | null): [number, number, number, number, number, number] | null {
  if (value === null) return null
  const parts = value.split(',')
  if (parts.length !== 6 || !parts.every((part) => /^-?\d+(\.\d+)?$/.test(part))) return null
  const [px, py, pz, tx, ty, tz] = parts.map(Number)
  return [px, py, pz, tx, ty, tz]
}

const query = new URLSearchParams(window.location.search)
const view = parseView(query.get('view'))
const showColliders = query.get('colliders') === '1'

createRoot(rootElement).render(
  <XRiftProvider baseUrl="/">
    <DevEnvironment
      physicsConfig={worldConfig.physics}
      camera={worldConfig.camera}
      outputBufferType={worldConfig.outputBufferType}
    >
      <World />
      {ViewOverride !== null && view !== null && (
        <Suspense fallback={null}>
          <ViewOverride view={view} />
        </Suspense>
      )}
      {ColliderOverlay !== null && showColliders && (
        <Suspense fallback={null}>
          <ColliderOverlay />
        </Suspense>
      )}
    </DevEnvironment>
  </XRiftProvider>,
)
