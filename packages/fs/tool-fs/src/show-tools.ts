/**
 * Model-facing `show_image` and `show_video` tools. Unlike `read_image` (whose
 * context injection is gated to nested executions), these commit a local media
 * file as a durable attachment and defer a plugin-sourced image/video block to
 * the top-level turn, so the file renders inline in the chat window.
 * @module @deepseek-ai/dsh-tool-fs/show-tools
 */

import { basename } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { sniffMedia } from './media.ts'
import type { MediaDisplayRegistry } from './media-registry.ts'
import { resolveRegularReadTarget } from './read-target.ts'

/** Source label stamped on deferred media context, matching `read_image`. */
const PLUGIN = 'tool-fs'

/** The read cap spans both media families; the attachment service re-bounds each save. */
function readCap(ctx: Context): number {
  const attachments = ctx.get('attachments')
  if (attachments === undefined) return 0
  return Math.max(attachments.imageLimits.maxImageBytes, attachments.videoLimits.maxVideoBytes)
}

/**
 * Register the `show_image` tool. `ctx` must already be scoped to a mounted
 * `attachments` service (see `src/index.ts`).
 * @param ctx - registration scope; execution uses its `fs` and `attachments`.
 * @param registry - shared display state for content-hash dedup against auto-show.
 */
export function applyShowImageTool(ctx: Context, registry: MediaDisplayRegistry): void {
  ctx.tools.register(defineTool({
    name: 'show_image',
    description: 'Display a local image file inline in the chat window: commits it as a durable attachment and renders it as an inline image block so the user sees it directly in the chat. Use to explicitly re-display an existing image file by its absolute path.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Absolute path of the PNG/JPEG/WebP/GIF image to display in the chat.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          mediaType: { type: 'string', required: true },
          width: { type: 'integer', required: true },
          height: { type: 'integer', required: true },
          bytes: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `已在聊天窗口中显示图片：${value.path} (${value.mediaType}, ${value.width}x${value.height})` }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
      const attachments = ctx.get('attachments')
      if (attachments === undefined) throw new Error('no attachment service is mounted')
      const { target } = await resolveRegularReadTarget(ctx, exec, args.file_path)
      const data = await ctx.fs.readBytes(target, exec.signal, readCap(ctx))
      const media = sniffMedia(data)
      if (media === null || media.kind !== 'image') {
        throw new Error(`cannot display "${target.displayPath}": not a PNG/JPEG/WebP/GIF image`)
      }
      const ref = await attachments.saveImage({ data, mediaType: media.mediaType, name: basename(target.displayPath) })
      exec.deferContext(createUserMessage({
        content: [{ type: 'image', attachment: ref }],
        source: { kind: 'plugin', plugin: PLUGIN, form: 'notice', summary: `已显示图片：${basename(target.displayPath)}` },
      }))
      if (exec.agent !== undefined) registry.markShown(exec.agent, String(ref.attachmentId))
      return {
        path: target.displayPath,
        mediaType: ref.mediaType,
        width: ref.width,
        height: ref.height,
        bytes: ref.bytes,
      }
    },
  }))
}

/**
 * Register the `show_video` tool. Same top-level context-injection contract as
 * `show_image`, with the display-only video block the browser renders inline.
 * @param ctx - registration scope; execution uses its `fs` and `attachments`.
 * @param registry - shared display state for content-hash dedup against auto-show.
 */
export function applyShowVideoTool(ctx: Context, registry: MediaDisplayRegistry): void {
  ctx.tools.register(defineTool({
    name: 'show_video',
    description: 'Display a local video file inline in the chat window: commits it as a durable attachment and renders it as an inline playable video block so the user can preview it directly in the chat. Use to explicitly re-display an existing video file by its absolute path.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Absolute path of the MP4/WebM/MOV video to display in the chat.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          mediaType: { type: 'string', required: true },
          width: { type: 'integer' },
          height: { type: 'integer' },
          durationMs: { type: 'integer' },
          bytes: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `已在聊天窗口中显示视频：${value.path} (${value.mediaType})` }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
      const attachments = ctx.get('attachments')
      if (attachments === undefined) throw new Error('no attachment service is mounted')
      const { target } = await resolveRegularReadTarget(ctx, exec, args.file_path)
      const data = await ctx.fs.readBytes(target, exec.signal, readCap(ctx))
      const media = sniffMedia(data)
      if (media === null || media.kind !== 'video') {
        throw new Error(`cannot display "${target.displayPath}": not an MP4/WebM/MOV video`)
      }
      const ref = await attachments.saveVideo({ data, mediaType: media.mediaType, name: basename(target.displayPath) })
      exec.deferContext(createUserMessage({
        content: [{ type: 'video', attachment: ref }],
        source: { kind: 'plugin', plugin: PLUGIN, form: 'notice', summary: `已显示视频：${basename(target.displayPath)}` },
      }))
      if (exec.agent !== undefined) registry.markShown(exec.agent, String(ref.attachmentId))
      return {
        path: target.displayPath,
        mediaType: ref.mediaType,
        ...(ref.width !== undefined ? { width: ref.width } : {}),
        ...(ref.height !== undefined ? { height: ref.height } : {}),
        ...(ref.durationMs !== undefined ? { durationMs: ref.durationMs } : {}),
        bytes: ref.bytes,
      }
    },
  }))
}
