/** Video container inspection: magic-byte sniffing plus bundled-ffprobe metadata. */

import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { AttachmentError } from '@deepseek-ai/dsh-attachment'
import type { VideoMediaType } from '@deepseek-ai/dsh-attachment'

// ffprobe-static is CommonJS with no type declarations; load the bundled
// binary path through the ESM-CJS bridge instead of an ambient module.
const require = createRequire(import.meta.url)
const ffprobePath = require('ffprobe-static').path as string
const execFileAsync = promisify(execFile)

/** Intrinsic metadata probed from a valid video container. */
export interface DetectedVideo {
  mediaType: VideoMediaType
  width?: number
  height?: number
  durationMs?: number
}

/** EBML header shared by Matroska-family containers (webm/mkv). */
const EBML = [0x1a, 0x45, 0xdf, 0xa3] as const
/** ISO-BMFF box type `ftyp` at byte offset 4 (after the 4-byte box size). */
const FTYP = [0x66, 0x74, 0x79, 0x70] as const

/**
 * Sniff a video container's media type from its leading magic bytes without
 * decoding. ISO-BMFF (mp4/mov) files begin with an `ftyp` box whose major
 * brand distinguishes QuickTime (`qt  `) from MP4; Matroska-family files
 * (webm/mkv) share the EBML header and are treated as webm, the browser-
 * playable member of the family.
 * @param data - leading encoded bytes.
 * @returns the detected media type, or null when the bytes are not a known container.
 */
export function sniffVideoType(data: Uint8Array): VideoMediaType | null {
  if (data.length >= 4
    && data[0] === EBML[0] && data[1] === EBML[1] && data[2] === EBML[2] && data[3] === EBML[3]) {
    return 'video/webm'
  }
  if (data.length >= 12
    && data[4] === FTYP[0] && data[5] === FTYP[1] && data[6] === FTYP[2] && data[7] === FTYP[3]) {
    const brand = String.fromCharCode(...data.subarray(8, 12))
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  }
  return null
}

/**
 * Validate one video container's media type from its bytes.
 * @param data - complete encoded video bytes.
 * @returns the detected media type.
 * @throws AttachmentError `INVALID_VIDEO` when the bytes are not a known container.
 */
export function detectVideo(data: Uint8Array): VideoMediaType {
  if (data.byteLength === 0) throw new AttachmentError('Video is empty.', 'INVALID_VIDEO')
  const mediaType = sniffVideoType(data)
  if (mediaType === null) throw new AttachmentError('Unsupported or malformed video data.', 'INVALID_VIDEO')
  return mediaType
}

/** Minimal ffprobe JSON report fields the probe reads. */
interface FfprobeStream {
  codec_type?: string
  width?: number
  height?: number
  duration?: string
}

/** Container-level ffprobe format record. */
interface FfprobeFormat {
  duration?: string
}

/** Root ffprobe `-print_format json` report. */
interface FfprobeReport {
  streams?: FfprobeStream[]
  format?: FfprobeFormat
}

/**
 * Probe one on-disk video file with the bundled ffprobe and return its
 * intrinsic display metadata where the container discloses it. Metadata is
 * best-effort: an unprobeable file yields an empty result and the browser
 * derives the missing fields from the loaded element. The caller already
 * verified the container type by magic bytes.
 * @param file - absolute path to the complete encoded video bytes.
 * @returns intrinsic width/height/duration where disclosed.
 */
export async function probeVideoFile(file: string): Promise<Omit<DetectedVideo, 'mediaType'>> {
  try {
    const { stdout } = await execFileAsync(ffprobePath, [
      '-v', 'error',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      file,
    ], { maxBuffer: 8 * 1024 * 1024, windowsHide: true })
    const report = JSON.parse(stdout) as FfprobeReport
    const stream = report.streams?.find(s => s.codec_type === 'video')
    const duration = report.format?.duration ?? stream?.duration
    const durationMs = duration !== undefined && duration !== ''
      ? Math.round(Number(duration) * 1000)
      : undefined
    return {
      ...(stream?.width !== undefined ? { width: stream.width } : {}),
      ...(stream?.height !== undefined ? { height: stream.height } : {}),
      ...(durationMs !== undefined && Number.isFinite(durationMs) ? { durationMs } : {}),
    }
  } catch {
    // Best-effort metadata: an unprobeable container still stores and plays
    // (or fails visibly) through the browser's own codec support.
    return {}
  }
}

/**
 * Probe one in-memory video's intrinsic metadata, staging the bytes to a
 * private temporary file so ffprobe can seek freely (moov-at-end files).
 * @param data - complete encoded video bytes.
 * @returns intrinsic width/height/duration where disclosed.
 */
export async function probeVideo(data: Uint8Array): Promise<Omit<DetectedVideo, 'mediaType'>> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-video-'))
  const file = join(dir, 'probe.bin')
  try {
    await writeFile(file, data)
    return await probeVideoFile(file)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
