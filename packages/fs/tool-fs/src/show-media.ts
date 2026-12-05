/**
 * Model-facing `show_image` / `show_video` tools: display a media file INLINE in
 * the chat, independent of whether the routed model can itself accept images.
 *
 * `read_image` exists to put an image into MODEL context and is therefore gated
 * on an image-capable route; `show_image` / `show_video` exist only to make a
 * produced asset visible to the USER, so they carry no vision gate. Each tool
 * durably commits the file through the attachment store and defers a media
 * block as a plugin-source context message, which the chat UI renders inline.
 * @module @deepseek-ai/dsh-tool-fs/show-media
 */

import { basename, extname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {
  ImageMediaType,
  VideoMediaType,
} from '@deepseek-ai/dsh-attachment'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-fs'
import { resolveRegularReadTarget } from './read-target.ts'
import { imageMediaTypeForPath } from './read-image.ts'

/** Browser-playable video formats accepted by the `show_video` tool. */
const VIDEO_EXT: Readonly<Record<string, VideoMediaType>> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
}

/**
 * Map a model-supplied path to its declared video media type by extension.
 * @param filePath - path whose extension identifies the container.
 * @returns the supported video media type, or undefined for other extensions.
 */
export function videoMediaTypeForPath(filePath: string): VideoMediaType | undefined {
  return VIDEO_EXT[extname(filePath).toLowerCase()]
}

/** Canonical outcome declared by both show tools. */
export interface ShowMediaValue {
  path: string
  mediaType: ImageMediaType | VideoMediaType
  bytes: number
}

/**
 * Read a file, commit it as an attachment, and defer its media block so the
 * chat renders it inline. Returns the canonical summary value for the tool
 * result. Fails with a typed error when the path is not a supported media file
 * or the deployment does not accept the media type.
 */
async function showMediaFile(
  ctx: Context,
  exec: ToolRunContext,
  filePath: string,
  kind: 'image' | 'video',
): Promise<ShowMediaValue> {
  const trimmed = filePath.trim()
  if (trimmed.length === 0) throw new Error('file_path must be a non-empty string')

  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    throw new Error(`cannot show "${trimmed}": no attachment service is mounted`)
  }

  const { target } = await resolveRegularReadTarget(ctx, exec, trimmed)

  let block: ContentBlock
  let mediaType: ImageMediaType | VideoMediaType
  let bytes: number

  if (kind === 'image') {
    const mt = imageMediaTypeForPath(trimmed)
    if (mt === undefined) {
      throw new Error(`cannot show "${trimmed}": show_image only accepts PNG/JPEG/WebP/GIF files`)
    }
    if (!attachments.imageLimits.mediaTypes.includes(mt)) {
      throw new Error(`cannot show "${trimmed}": ${mt} is not accepted by this deployment`)
    }
    const byteCap = Math.min(attachments.imageLimits.maxImageBytes, attachments.imageLimits.maxMessageImageBytes)
    const data = await ctx.fs.readBytes(target, exec.signal, byteCap)
    const ref = await attachments.saveImage({ data, mediaType: mt, name: basename(target.displayPath) })
    mediaType = ref.mediaType
    bytes = ref.bytes
    block = { type: 'image', attachment: ref }
  } else {
    const mt = videoMediaTypeForPath(trimmed)
    if (mt === undefined) {
      throw new Error(`cannot show "${trimmed}": show_video only accepts MP4/WebM/MOV files`)
    }
    if (!attachments.videoLimits.mediaTypes.includes(mt)) {
      throw new Error(`cannot show "${trimmed}": ${mt} is not accepted by this deployment`)
    }
    const byteCap = Math.min(attachments.videoLimits.maxVideoBytes, attachments.videoLimits.maxMessageVideoBytes)
    const data = await ctx.fs.readBytes(target, exec.signal, byteCap)
    const ref = await attachments.saveVideo({ data, mediaType: mt, name: basename(target.displayPath) })
    mediaType = ref.mediaType
    bytes = ref.bytes
    block = { type: 'video', attachment: ref }
  }

  // The deferred context message is what the chat renders inline, so the media
  // shows up even when the routed model cannot accept image input itself.
  exec.deferContext(createUserMessage({
    content: [block],
    source: { kind: 'plugin', plugin: 'tool-fs', displayOnly: true },
  }))

  return { path: target.displayPath, mediaType, bytes }
}

/** Text summary for the tool result; the media itself rides the deferred context. */
function formatShowOutput(value: ShowMediaValue): ContentBlock[] {
  return [{ type: 'text', text: `Displayed ${value.path} (${value.mediaType}, ${value.bytes} bytes)` }]
}

/**
 * Register `show_image` and `show_video` into the given context. Unlike
 * `read_image`, these tools never gate on the routed model's input modalities.
 * @param ctx - execution-scoped context with filesystem, tools and attachments mounted.
 */
export function applyShowMediaTools(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'show_image',
    description: 'Display a local PNG/JPEG/WebP/GIF image inline in the chat. Use after generating an image file so the user can see it, regardless of whether the current model can accept images.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the image file, resolved by the filesystem backend.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          mediaType: { type: 'string', required: true },
          bytes: { type: 'integer', required: true },
        },
      },
      render: (_args, value: ShowMediaValue) => formatShowOutput(value),
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ShowMediaValue> {
      return showMediaFile(ctx, exec, args.file_path, 'image')
    },
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        title: `Show image ${args.file_path}`,
        kind: 'read',
        locations: [{ path: args.file_path }],
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'show_video',
    description: 'Display a local MP4/WebM/MOV video inline in the chat. Use after generating a video file so the user can see it.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the video file, resolved by the filesystem backend.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          mediaType: { type: 'string', required: true },
          bytes: { type: 'integer', required: true },
        },
      },
      render: (_args, value: ShowMediaValue) => formatShowOutput(value),
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ShowMediaValue> {
      return showMediaFile(ctx, exec, args.file_path, 'video')
    },
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        title: `Show video ${args.file_path}`,
        kind: 'read',
        locations: [{ path: args.file_path }],
      }
    },
  }))
}
