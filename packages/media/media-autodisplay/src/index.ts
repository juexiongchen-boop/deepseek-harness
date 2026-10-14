/**
 * Auto-display media generated during a turn.
 *
 * At the end of every completed turn, this plugin scans the session's working
 * directory for image/video files created or modified during that turn, commits
 * them through the attachment store, and appends a plugin-source context
 * message carrying the media blocks. The chat UI renders those blocks inline
 * (an ImageGallery/VideoGallery), so generated media shows up without the model
 * having to remember a `read_image` call.
 *
 * Detection is a bounded filesystem walk keyed off the session `cwd` + file
 * mtime: `ctx.fs` exposes no mtime and the shell tools do not emit
 * `fs/observed`, so the walk is the only signal that reliably catches media
 * produced by subprocesses (e.g. a downloaded Seedream image). It therefore
 * assumes a local-backend filesystem where the session cwd is a real absolute
 * path the Node runtime can open.
 *
 * @module @deepseek-ai/dsh-media-autodisplay
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type {
  ImageMediaType,
  VideoMediaType,
} from '@deepseek-ai/dsh-attachment'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'media-autodisplay'

/** The durable attachment store that commits and verifies media bytes. */
export const inject = ['attachments']

/** Plugin config (all optional — `Config` supplies the defaults). */
export interface Config {
  /** Disable the auto-display behavior entirely (default false). */
  disabled?: boolean
  /** Maximum directory depth for the end-of-turn media scan. */
  maxDepth?: number
  /** Maximum number of media files committed and displayed per turn. */
  maxFiles?: number
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  disabled: z.boolean().default(false),
  maxDepth: z.number().default(10),
  maxFiles: z.number().default(12),
})

/** Directory basenames the scan never descends into. */
const DEFAULT_SKIP_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  '.dsh',
  '.next',
  'dist',
  'build',
  'coverage',
  '.cache',
  'out',
  '.venv',
  '__pycache__',
  'canvas',
])

/** Clamp a numeric config value into a positive-safe integer fallback range. */
function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(value)))
}

const IMAGE_EXT: Readonly<Record<string, ImageMediaType>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

const VIDEO_EXT: Readonly<Record<string, VideoMediaType>> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
}

interface FoundMedia {
  path: string
  mediaType: ImageMediaType | VideoMediaType
}

interface TurnState {
  turnStart: number
  displayed: Set<string>
}

/**
 * Recursively find media files at or under `root` whose mtime is at or after
 * `sinceMs`. Descends at most `maxDepth` levels, collects at most `maxFiles`
 * files, and skips the configured directory basenames. Never throws.
 */
async function walk(
  root: string,
  sinceMs: number,
  maxDepth: number,
  maxFiles: number,
  skipDirs: ReadonlySet<string>,
  out: FoundMedia[],
): Promise<void> {
  if (out.length >= maxFiles) return
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (out.length >= maxFiles) return
    const full = join(root, entry.name)
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue
      if (maxDepth <= 0) continue
      await walk(full, sinceMs, maxDepth - 1, maxFiles, skipDirs, out)
      continue
    }
    if (!entry.isFile()) continue
    const lower = extname(entry.name).toLowerCase()
    const mediaType = IMAGE_EXT[lower] ?? VIDEO_EXT[lower]
    if (mediaType === undefined) continue
    try {
      const info = await stat(full)
      if (info.mtimeMs < sinceMs) continue
    } catch {
      continue
    }
    out.push({ path: full, mediaType })
  }
}

/**
 * Read and durably commit one media file, returning its inline content block.
 * Returns `undefined` when the store does not accept the media type or the
 * file exceeds the deployment's per-image/per-video byte limit.
 */
async function commitMedia(ctx: Context, found: FoundMedia): Promise<ContentBlock | undefined> {
  const attachments = ctx.attachments
  if (attachments === undefined) return undefined
  const name = basename(found.path)
  if (found.mediaType.startsWith('image/')) {
    const mediaType = found.mediaType as ImageMediaType
    if (!attachments.imageLimits.mediaTypes.includes(mediaType)) return undefined
    const data = await readFile(found.path)
    if (data.byteLength > attachments.imageLimits.maxImageBytes) return undefined
    const ref = await attachments.saveImage({ data, mediaType, name })
    return { type: 'image', attachment: ref }
  }
  const mediaType = found.mediaType as VideoMediaType
  if (!attachments.videoLimits.mediaTypes.includes(mediaType)) return undefined
  const data = await readFile(found.path)
  if (data.byteLength > attachments.videoLimits.maxVideoBytes) return undefined
  const ref = await attachments.saveVideo({ data, mediaType, name })
  return { type: 'video', attachment: ref }
}

/**
 * Register end-of-turn media auto-display. The scan and append are deferred one
 * microtask past `turn/end` so they never re-enter the session append in flight,
 * and every failure path is fail-soft: a scan/commit/append error never faults
 * the turn.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.disabled === true) return
  const skipDirs = DEFAULT_SKIP_DIRS
  const maxDepth = clampInt(config.maxDepth, 1, 32, 10)
  const maxFiles = clampInt(config.maxFiles, 1, 50, 12)
  const state = new WeakMap<Session, TurnState>()

  ctx.on('session/event', (session: Session, event: SessionEvent) => {
    if (event.type === 'turn/start') {
      const prior = state.get(session)
      state.set(session, { turnStart: Date.now(), displayed: prior?.displayed ?? new Set() })
      return
    }
    if (event.type !== 'turn/end') return
    // A turn that died on a provider/transport error produced nothing worth
    // surfacing; skip it rather than re-display stale media.
    if (event.data.reason.kind === 'error') return
    const cwd = session.header.cwd
    if (cwd === undefined) return
    const turnState = state.get(session) ?? { turnStart: Date.now() - 10 * 60 * 1000, displayed: new Set() }
    state.set(session, turnState)

    queueMicrotask(() => {
      void (async () => {
        const found: FoundMedia[] = []
        // Allow a small slack so files committed a hair before turn/start still count.
        await walk(cwd, turnState.turnStart - 2000, maxDepth, maxFiles, skipDirs, found)
        const blocks: ContentBlock[] = []
        for (const media of found) {
          if (turnState.displayed.has(media.path)) continue
          try {
            const block = await commitMedia(ctx, media)
            if (block !== undefined) {
              blocks.push(block)
              turnState.displayed.add(media.path)
            }
          } catch {
            // Unreadable/uncommittable media is ignored, never fatal.
          }
        }
        if (blocks.length === 0) return
        try {
          session.append('user/message', createUserMessage({
            content: blocks,
            source: { kind: 'plugin', plugin: name },
          }), { surfaceOp: 'append' })
        } catch {
          // The session may have been disposed between the turn end and the microtask.
        }
      })()
    })
  })
}
