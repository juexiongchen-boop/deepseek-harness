/**
 * Magic-byte media detection shared by the `show_image`/`show_video` tools and
 * the auto-display hook. These are pure, backend-independent sniffers: the
 * attachment service re-validates the exact same bytes on `saveImage`/`saveVideo`,
 * so a wrong extension can never mislabel a stored attachment — the sniffed type
 * wins and the declared type follows it.
 * @module @deepseek-ai/dsh-tool-fs/media
 */

import type { ImageMediaType, VideoMediaType } from '@deepseek-ai/dsh-attachment'

/** Extensions the auto-display scanner treats as image candidates. */
export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif',
])

/** Extensions the auto-display scanner treats as video candidates. */
export const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mp4', '.m4v', '.webm', '.mov',
])

/** Union of every candidate extension the scanner admits before sniffing bytes. */
export const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  ...IMAGE_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
])

/** JPEG/PNG/WebP/GIF from their leading magic bytes, or null. */
export function sniffImageType(data: Uint8Array): ImageMediaType | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length >= 4 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png'
  if (data.length >= 12
    && data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46
    && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50) return 'image/webp'
  if (data.length >= 4 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x38) return 'image/gif'
  return null
}

/** WebM (EBML) or ISO-BMFF (mp4/mov, `ftyp` at offset 4) from magic bytes, or null. */
export function sniffVideoType(data: Uint8Array): VideoMediaType | null {
  if (data.length >= 4 && data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) return 'video/webm'
  if (data.length >= 12 && data[4] === 0x66 && data[5] === 0x74 && data[6] === 0x79 && data[7] === 0x70) {
    const brand = String.fromCharCode(...data.subarray(8, 12))
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  }
  return null
}

/** One sniffed media kind and its canonical media type. */
export type DetectedMedia =
  | { kind: 'image'; mediaType: ImageMediaType }
  | { kind: 'video'; mediaType: VideoMediaType }

/** Sniff image first, then video; null when the bytes are neither. */
export function sniffMedia(data: Uint8Array): DetectedMedia | null {
  const image = sniffImageType(data)
  if (image !== null) return { kind: 'image', mediaType: image }
  const video = sniffVideoType(data)
  if (video !== null) return { kind: 'video', mediaType: video }
  return null
}
