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
import type { Vec3 } from './lib/coords'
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

// ?view=px,py,pz,tx,ty,tz、?aim=tx,ty,tz（three.js の座標）。不正な指定は無視する。
function parseCoordinates(value: string | null, length: number): number[] | null {
  const parts = value?.split(',')
  if (parts?.length !== length || parts.some((part) => !/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(part))) return null
  const numbers = parts.map(Number)
  return numbers.every(Number.isFinite) ? numbers : null
}

const query = new URLSearchParams(window.location.search)
const view = parseCoordinates(query.get('view'), 6) as readonly [...Vec3, ...Vec3] | null
const aim = parseCoordinates(query.get('aim'), 3) as Vec3 | null
const showColliders = query.get('colliders') === '1'
const showStats = query.get('stats') === '1'

// 本番ビルドでは import.meta.env.DEV が偽に置き換わり、動的 import ごと消える。
const ViewOverride = import.meta.env.DEV && (view || aim) ? lazy(() => import('./dev/ViewOverride')) : null
const ColliderOverlay = import.meta.env.DEV && showColliders ? lazy(() => import('./dev/ColliderOverlay')) : null
const RenderStats = import.meta.env.DEV && showStats ? lazy(() => import('./dev/RenderStats')) : null

createRoot(rootElement).render(
  <XRiftProvider baseUrl="/">
    <DevEnvironment
      physicsConfig={worldConfig.physics}
      camera={worldConfig.camera}
      outputBufferType={worldConfig.outputBufferType}
    >
      <World />
      {ViewOverride !== null && (
        <Suspense fallback={null}>
          <ViewOverride view={view} aim={aim} />
        </Suspense>
      )}
      {ColliderOverlay !== null && (
        <Suspense fallback={null}>
          <ColliderOverlay />
        </Suspense>
      )}
      {RenderStats !== null && (
        <Suspense fallback={null}>
          <RenderStats />
        </Suspense>
      )}
    </DevEnvironment>
  </XRiftProvider>,
)
