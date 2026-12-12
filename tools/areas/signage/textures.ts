import sharp from 'sharp'
import type { Align, DirectoryLayout, Rgb } from './directory.ts'

const jpegQuality = 85
const anchors = { Left: 'start', Right: 'end', Center: 'middle' } satisfies Record<Align, string>

export function nameplateTexture(file: string): Promise<Buffer> {
  return sharp(file).jpeg({ quality: jpegQuality }).toBuffer()
}

export function noticeTexture(file: string): Promise<Buffer> {
  return sharp(file).resize(1024, 1024, { fit: 'inside' }).jpeg({ quality: jpegQuality }).toBuffer()
}

export function menuTexture(file: string): Promise<Buffer> {
  return sharp(file).resize({ width: 2048 }).jpeg({ quality: jpegQuality }).toBuffer()
}

function rgbHex(rgb: Rgb): string {
  return `#${rgb.map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;')
}

function svg(width: number, height: number, contents: string): Buffer {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${contents}</svg>`)
}

function rect(x: number, y: number, width: number, height: number, color: Rgb): string {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${rgbHex(color)}"/>`
}

function text(x: number, y: number, label: { text: string; size: number; align: Align; color: Rgb }): string {
  return `<text x="${x}" y="${y}" font-family="IPAPGothic" font-size="${label.size}" fill="${rgbHex(label.color)}" `
    + `text-anchor="${anchors[label.align]}" dominant-baseline="central">${escapeXml(label.text)}</text>`
}

export function directoryTexture(layout: DirectoryLayout): Promise<Buffer> {
  const [width, height] = layout.canvas
  const parts = [rect(0, 0, width, height, layout.background)]
  for (const rule of layout.rules) {
    parts.push(rect(layout.ruleLeft, height - rule.top, layout.ruleRight - layout.ruleLeft, rule.top - rule.bottom, rule.color))
  }

  const { heading, rows } = layout
  parts.push(text(width / 2 + heading.x, height / 2 - heading.y, heading))
  for (const { y, office, floor } of rows) {
    const lineY = height / 2 - y
    parts.push(text(width / 2 + office.x, lineY, office), text(width / 2 + floor.x, lineY, floor))
  }
  return sharp(svg(width, height, parts.join(''))).png().toBuffer()
}

export async function signBandTexture(file: string, layout: DirectoryLayout): Promise<Buffer> {
  const image = sharp(file)
  const { width, height } = await image.metadata()
  const sample = await image.clone().extract({
    left: Math.floor(0.29 * width),
    top: Math.floor(0.5 * height),
    width: 1,
    height: 1,
  }).toColourspace('srgb').removeAlpha().raw().toBuffer()
  const backing: Rgb = [sample[0] / 255, sample[1] / 255, sample[2] / 255]

  // 帯の面は 8 m × 1 m。左右・上下とも 1 m あたり 256 px。
  const pxPerMetre = 256
  const outWidth = 8 * pxPerMetre
  const outHeight = pxPerMetre
  const boxWidth = layout.band.width * pxPerMetre
  const boxHeight = layout.band.height * pxPerMetre
  const overlay = svg(outWidth, outHeight,
    rect((outWidth - boxWidth) / 2, (outHeight - boxHeight) / 2, boxWidth, boxHeight, backing)
    + text(outWidth / 2, outHeight / 2, {
      text: layout.officeName,
      align: 'Center',
      color: layout.band.color,
      size: layout.band.size * pxPerMetre,
    }),
  )
  return image.resize(outWidth, outHeight).composite([{ input: overlay }]).png().toBuffer()
}
