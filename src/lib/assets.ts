import type { AreaName } from './areas.ts'

/** `public/<区画>/<ファイル名>` の URL。`baseUrl` は `useXRift()` の値（末尾が `/`）。 */
export function assetUrl(baseUrl: string, area: AreaName, file: string): string {
  return `${baseUrl}${area}/${file}`
}
