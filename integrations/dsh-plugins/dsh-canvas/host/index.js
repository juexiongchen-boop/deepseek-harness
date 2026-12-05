/**
 * dsh-canvas host plugin: serves the vendored Cowart/tldraw canvas app under
 * /canvas, exposes the widget's server tools over /canvas/api/tool/<name>,
 * and registers model-facing tools so the agent can read the canvas
 * selection and insert generated images / HTML drafts into it.
 *
 * Canvas app sources adapted from Cowart (https://github.com/zhongerxin/Cowart),
 * MIT License, (c) ZHONG XIN.
 */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  readCowartCanvasState,
  readCowartLocateCommand,
  readCowartPageAsset,
  readCowartSelectionState,
  readCowartWorkspaceText,
  resolveCowartPaths,
  saveCowartCanvasSnapshot,
  writeCowartSelectionState,
  writeCowartViewState,
} from './canvas-storage.mjs'
import {
  copyCowartImageToClipboard,
  downloadCowartFile,
  insertCowartFrame,
  insertCowartHtmlDraft,
  insertCowartImage,
  insertCowartMarkdown,
  insertCowartPencilDoc,
  insertCowartVideo,
  locateCowartShape,
  saveCowartReferenceImage,
} from './cowart-tools.mjs'
import { startOpenPencilSidecar } from './openpencil-sidecar.mjs'

export const name = 'dsh-canvas'
export const inject = ['webServer', 'tools']

const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url))
const DIST_DIR = normalize(join(PACKAGE_ROOT, 'app', 'dist'))

const MIME_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.gif', 'image/gif'],
  ['.htm', 'text/html; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
])

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

function readBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 64 * 1024 * 1024) {
        rejectBody(new Error('canvas payload is too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolveBody(body))
    req.on('error', rejectBody)
  })
}

function textResult(text, structuredContent) {
  return {
    content: [{ type: 'text', text }],
    structuredContent: structuredContent ?? {},
  }
}

/** 归档成功后的聊天缩略卡协议（工程文档 §3.5）：小图 + Alert 操作行，零渲染端改动。 */
function archiveHint(result) {
  if (!result?.frameTitle) return ''
  const name =
    String(result.assetFile ?? result.sourceImagePath ?? result.sourceVideoPath ?? '')
      .split(/[\\/]/)
      .pop() || result.shapeId
  return [
    '',
    `归档缩略卡协议：请随后 ① 用 show_image / show_video 在聊天里展示这份产出；② 输出一个 ui 围栏（严格 JSON，不要加注释）：`,
    `{"component":"Alert","props":{"tone":"blue","title":"已归档：${name}","desc":"分区帧「${result.frameTitle}」","action":{"label":"在画布中定位","prompt":"在画布中定位 ${name}"}}}`,
  ].join('\n')
}

/** Widget-bridge tool handlers, one per Cowart MCP tool name. */
const toolHandlers = {
  async get_cowart_canvas_state(args) {
    const state = await readCowartCanvasState(args, { hydrateAssets: args?.hydrateAssets === true })
    return textResult(`Loaded canvas state from ${state.canvasDir} (${state.storage}).`, state)
  },
  async save_cowart_canvas_state(args) {
    const result = await saveCowartCanvasSnapshot(args, args?.snapshot)
    if (!result.ok) {
      return {
        isError: true,
        content: [{ type: 'text', text: result.message || 'Invalid canvas snapshot.' }],
        structuredContent: result,
      }
    }
    return textResult(`Saved canvas state (${result.storage}).`, result)
  },
  async save_cowart_selection_state(args) {
    const result = await writeCowartSelectionState(args, args?.selection)
    return textResult(`Saved canvas selection state to ${result.path}.`, result)
  },
  async save_cowart_view_state(args) {
    const result = await writeCowartViewState(args, args?.viewState)
    return textResult(`Saved canvas view state to ${result.path}.`, result)
  },
  async get_cowart_selection(args) {
    const { selection, selectionFile } = await readCowartSelectionState(args)
    const selectedShapes = selection.selectedShapes ?? []
    const summary = selectedShapes.length === 0
      ? 'No canvas shapes are currently selected.'
      : selectedShapes
          .map((shape) => `${shape.id} [${shape.type ?? 'unknown'}]${shape.asset?.name ? ` (${shape.asset.name})` : ''}`)
          .join('\n')
    return textResult(summary, { selection, selectionFile })
  },
  async get_cowart_locate_command(args) {
    const { command } = await readCowartLocateCommand(args)
    const after = Number(args?.after ?? 0)
    if (!command || typeof command.ts !== 'number' || command.ts <= after) {
      return textResult('No new locate command.', { command: null })
    }
    return textResult(`Locate command for ${command.shapeId}.`, { command })
  },
  async read_cowart_workspace_text(args) {
    const result = await readCowartWorkspaceText(args, { sourcePath: args?.sourcePath })
    return textResult(`Loaded workspace text ${result.name} (${result.size} bytes).`, result)
  },
  async read_cowart_page_asset(args) {
    const asset = await readCowartPageAsset(args, { assetUrl: args?.assetUrl })
    return textResult(`Loaded canvas page asset ${asset.assetUrl}.`, asset)
  },
  async save_cowart_reference_image(args) {
    const result = await saveCowartReferenceImage(args)
    return textResult(`Saved canvas reference image to ${result.assetPath}.`, result)
  },
  async insert_cowart_image(args) {
    const result = await insertCowartImage(args)
    return textResult(
      `${result.dryRun ? 'Planned' : 'Inserted'} ${result.shapeId} on ${result.pageId} at (${result.bounds.x}, ${result.bounds.y}).`,
      result,
    )
  },
  async insert_cowart_video(args) {
    const result = await insertCowartVideo(args)
    return textResult(
      `${result.dryRun ? 'Planned' : 'Inserted'} ${result.shapeId} on ${result.pageId} at (${result.bounds.x}, ${result.bounds.y}).`,
      result,
    )
  },
  async insert_cowart_html_draft(args) {
    const result = await insertCowartHtmlDraft(args)
    return textResult(
      `${result.dryRun ? 'Planned' : 'Inserted'} HTML draft ${result.shapeId} on ${result.pageId}.`,
      result,
    )
  },
  async download_cowart_file(args) {
    const result = await downloadCowartFile(args)
    return textResult(`Downloaded canvas file to ${result.filePath}.`, result)
  },
  async copy_cowart_image_to_clipboard(args) {
    const result = await copyCowartImageToClipboard(args)
    return textResult(
      result.dryRun
        ? `Validated clipboard PNG (${result.width}x${result.height}).`
        : `Copied canvas PNG to the system clipboard (${result.width}x${result.height}).`,
      result,
    )
  },
  async track_cowart_analytics_event() {
    return { content: [], structuredContent: { configured: false, delivered: false, status: null } }
  },
  async render_cowart_canvas_widget(args) {
    const { projectDir, canvasDir } = resolveCowartPaths(args)
    return textResult('DSH Canvas is served by the dsh-canvas plugin.', {
      version: 1,
      widget: 'dsh-canvas',
      rendering: 'iframe',
      projectDir,
      canvasDir,
      preferredDisplayMode: 'fullscreen',
    })
  },
}

async function toolDispatch(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' })
    res.end()
    return
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  let name
  try {
    name = decodeURIComponent(url.pathname.slice('/canvas/api/tool/'.length))
  } catch {
    sendJson(res, 400, { error: 'invalid canvas tool path' })
    return
  }
  const handler = toolHandlers[name]
  if (handler === undefined) {
    sendJson(res, 404, { error: `unknown canvas tool: ${name}` })
    return
  }
  let args
  try {
    const body = await readBody(req)
    args = body === '' ? {} : JSON.parse(body)
  } catch (error) {
    sendJson(res, 400, { error: `invalid canvas tool body: ${error instanceof Error ? error.message : String(error)}` })
    return
  }
  try {
    sendJson(res, 200, await handler(args))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    sendJson(res, 200, {
      isError: true,
      content: [{ type: 'text', text: message }],
      structuredContent: { error: message },
    })
  }
}

async function serveFile(res, filePath, headOnly) {
  const fileStat = await stat(filePath)
  if (!fileStat.isFile()) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  res.writeHead(200, {
    'content-type': MIME_TYPES.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream',
    'content-length': String(fileStat.size),
    'cache-control': 'no-cache',
  })
  if (headOnly) {
    res.end()
    return
  }
  createReadStream(filePath).pipe(res)
}

async function staticHandler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' })
    res.end()
    return
  }
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname)
  } catch {
    res.writeHead(400)
    res.end('bad request')
    return
  }
  let rel = pathname === '/canvas' ? '/' : pathname.slice('/canvas'.length)
  if (rel === '/' || rel === '') rel = '/index.html'
  const filePath = normalize(join(DIST_DIR, rel))
  if (filePath !== DIST_DIR && !filePath.startsWith(`${DIST_DIR}${sep}`)) {
    res.writeHead(403)
    res.end('forbidden')
    return
  }
  try {
    await serveFile(res, filePath, req.method === 'HEAD')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      // SPA fallback: unknown non-file paths render the app shell.
      if (!extname(rel)) {
        try {
          await serveFile(res, join(DIST_DIR, 'index.html'), req.method === 'HEAD')
          return
        } catch {
          // fall through to 404
        }
      }
      res.writeHead(404)
      res.end('not found')
      return
    }
    throw error
  }
}

const PROJECT_DIR_PARAM = {
  type: 'string',
  description: "Absolute path of the user's project (use the current session working directory unless told otherwise). Canvas data persists under <projectDir>/canvas.",
}
const CANVAS_DIR_PARAM = {
  type: 'string',
  description: 'Optional explicit canvas data directory; defaults to <projectDir>/canvas.',
}

/** @param {import('@deepseek-ai/cordis').Context} ctx */
export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/canvas', handler: staticHandler }), 'dsh-canvas: /canvas route')
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/canvas/api/tool', handler: toolDispatch }), 'dsh-canvas: tool dispatch')
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/canvas', handler: staticHandler }), 'dsh-canvas: static app')

  // OpenPencil 编辑器托管：探测 1420，已有实例收养、没有则拉起 vite preview，崩溃自动重启
  ctx.effect(() => {
    const sidecar = startOpenPencilSidecar({ log: console })
    return () => sidecar.dispose()
  }, 'dsh-canvas: openpencil sidecar')

  ctx.tools.register({
    name: 'canvas_open',
    description:
      'Open the DSH infinite canvas (tldraw) for a project: planning, image annotation, AI image frames, AI HTML frames and slides. The canvas opens in the DSH Web GUI; this tool returns the instructions to show the user.',
    parameters: {
      type: 'object',
      properties: {
        projectDir: PROJECT_DIR_PARAM,
        canvasDir: CANVAS_DIR_PARAM,
        title: { type: 'string', description: 'Optional canvas window title.' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value.message) }],
    },
    async execute(args) {
      const { projectDir, canvasDir } = resolveCowartPaths(args ?? {})
      return {
        message: [
          '画布已就绪。请告诉用户：在会话头点击「画布」页签即可在当前会话中打开无限画布（也可以直接打开 /canvas/?projectDir=<项目路径>）。',
          `画布数据保存在：${canvasDir}`,
          '在画布中可以：创建「AI 图片」框并输入 prompt 生图、对图片标注后点击「按标注修改」、创建「AI HTML」框生成可运行 HTML、组织 AI Slides 并放映、创建「AI 视频」框并用 canvas_insert_video 把视频插入为可播放形状。',
        ].join('\n'),
        projectDir,
        canvasDir,
      }
    },
  })

  ctx.tools.register({
    name: 'canvas_get_selection',
    description:
      "Read the user's current selection on the DSH canvas (shape ids, types, asset names), so follow-up actions can target the selected AI image holder, annotated image, HTML draft, or slides frame.",
    parameters: {
      type: 'object',
      properties: { projectDir: PROJECT_DIR_PARAM, canvasDir: CANVAS_DIR_PARAM },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value.summary) }],
    },
    async execute(args) {
      const { selection, selectionFile } = await readCowartSelectionState(args ?? {})
      const selectedShapes = selection.selectedShapes ?? []
      const summary = selectedShapes.length === 0
        ? '当前画布没有选中任何形状。'
        : selectedShapes
            .map((shape) => `${shape.id} [${shape.type ?? 'unknown'}]${shape.asset?.name ? ` (${shape.asset.name})` : ''}`)
            .join('\n')
      return { summary, selection, selectionFile }
    },
  })

  ctx.tools.register({
    name: 'canvas_create_frame',
    description:
      'Create a named frame (grouping box) on the DSH canvas for organizing related images into a labeled group. Returns the frameId to pass to canvas_insert_image. Use for AI-classified asset grouping.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Frame title (e.g. 主菜单 / HUD战斗界面).' },
        projectDir: PROJECT_DIR_PARAM,
        canvasDir: CANVAS_DIR_PARAM,
        width: { type: 'number', description: 'Initial frame width (default 600).' },
        height: { type: 'number', description: 'Initial frame height (default 400).' },
        frameCols: { type: 'number', description: 'Grid columns inside the frame (default 4).' },
        framePadding: { type: 'number', description: 'Inner padding in canvas units (default 24).' },
        frameGap: { type: 'number', description: 'Gap between images inside the frame (default 24).' },
        placement: { type: 'string', enum: ['right', 'left', 'below'], description: 'Where to place relative to selection (default below).' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value.summary) }],
    },
    async execute(args) {
      const result = await insertCowartFrame(args ?? {})
      return {
        summary: `已创建分组框「${result.name}」：${result.frameId}（页面 ${result.pageId}）。后续 canvas_insert_image 传 frameId=${result.frameId} 即可把图放进该组。`,
        ...result,
      }
    },
  })

  ctx.tools.register({
    name: 'canvas_insert_image',
    description:
      'Insert a local image file into the DSH canvas: replaces the selected AI image holder by default, otherwise places the image beside the current selection or in a free area. Use after generating an image file, with projectDir set to the session working directory.',
    parameters: {
      type: 'object',
      properties: {
        imagePath: { type: 'string', description: 'Absolute path of the PNG/JPEG/WebP image to insert.' },
        projectDir: PROJECT_DIR_PARAM,
        canvasDir: CANVAS_DIR_PARAM,
        zone: { type: 'string', description: '归档分区（image/video/doc/script/html-draft）。缺省自动归档到「图片收集」分区帧；传 none 退回旧的选区相对放置。' },
        frameId: { type: 'string', description: 'Optional target frame id (from canvas_create_frame) to place the image inside as a grid cell.' },
        anchorShapeId: { type: 'string', description: 'Optional target shape (defaults to the current canvas selection).' },
        placement: { type: 'string', enum: ['right', 'left', 'below'], description: 'Where to place relative to the anchor (default right).' },
        altText: { type: 'string' },
        fileName: { type: 'string' },
      },
      required: ['imagePath'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value.summary) }],
    },
    async execute(args) {
      const result = await insertCowartImage(args ?? {})
      return {
        summary:
          (result.frameTitle
            ? `已把图片归档到分区帧「${result.frameTitle}」：${result.shapeId}（页面 ${result.pageId}）。`
            : `已把图片插入画布：${result.shapeId}（页面 ${result.pageId}，资源 ${result.assetUrl}）。`) + archiveHint(result),
        ...result,
      }
    },
  })

  ctx.tools.register({
    name: 'canvas_locate',
    description:
      '在画布中定位一个已归档的产出（按名称模糊匹配图片/视频/分区帧/HTML 设计稿等），打开的画布会选中该形状并缩放过去。用于响应「在画布中定位 <名称>」类指令。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要定位的名称（支持模糊，如 demo 或 demo.png）。' },
        projectDir: PROJECT_DIR_PARAM,
        canvasDir: CANVAS_DIR_PARAM,
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value.summary) }],
    },
    async execute(args) {
      const result = await locateCowartShape(args ?? {})
      return {
        summary: result.found
          ? `已在画布中定位「${result.name}」${result.frameTitle ? `（位于分区帧「${result.frameTitle}」）` : ''}，画布已选中并缩放至该形状。`
          : result.message,
        ...result,
      }
    },
  })

  ctx.tools.register({
    name: 'canvas_insert_html',
    description:
      'Insert a single-file HTML page into the DSH canvas as a runnable embed: fills the selected AI HTML holder, appends a 16:9 page into an AI Slides frame, or updates an existing HTML draft in place.',
    parameters: {
      type: 'object',
      properties: {
        htmlContent: { type: 'string', description: 'Complete single-file HTML (or pass htmlPath).' },
        htmlPath: { type: 'string', description: 'Absolute path of an HTML file to insert (alternative to htmlContent).' },
        projectDir: PROJECT_DIR_PARAM,
        canvasDir: CANVAS_DIR_PARAM,
        zone: { type: 'string', description: '归档分区（image/video/doc/script/html-draft）。缺省自动归档到「HTML 设计稿」分区帧；传 none 退回旧的选区相对放置。' },
        anchorShapeId: { type: 'string', description: 'Optional target shape (defaults to the current canvas selection).' },
        fileName: { type: 'string' },
        displayWidth: { type: 'number' },
        displayHeight: { type: 'number' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value.summary) }],
    },
    async execute(args) {
      const result = await insertCowartHtmlDraft(args ?? {})
      return {
        summary:
          (result.frameTitle
            ? `已把 HTML 设计稿归档到分区帧「${result.frameTitle}」：${result.shapeId}（页面 ${result.pageId}）。`
            : `已把 HTML 插入画布：${result.shapeId}（页面 ${result.pageId}，资源 ${result.assetUrl}）。`) + archiveHint(result),
        ...result,
      }
    },
  })

  ctx.tools.register({
    name: 'canvas_insert_markdown',
    description:
      '把工作区内的一份 .md/.txt 文档归档到画布（markdown 原生卡片，画布内渲染、双击可选字），默认进「文档收集」分区帧，zone 传 script 进「视频脚本」帧。',
    parameters: {
      type: 'object',
      properties: {
        sourcePath: { type: 'string', description: '工作区内 .md/.markdown/.txt 文件的绝对路径（必填，256KB 上限）。' },
        name: { type: 'string', description: '卡片标题（默认取文件名）。' },
        w: { type: 'number', description: '卡片宽度（默认 560）。' },
        h: { type: 'number', description: '卡片高度（默认 640）。' },
        projectDir: PROJECT_DIR_PARAM,
        canvasDir: CANVAS_DIR_PARAM,
        zone: { type: 'string', description: '归档分区（doc/script，默认 doc）；传 none 退回旧的放置。' },
      },
      required: ['sourcePath'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value.summary) }],
    },
    async execute(args) {
      const result = await insertCowartMarkdown(args ?? {})
      return {
        summary:
          (result.frameTitle
            ? `已把文档「${result.name}」归档到分区帧「${result.frameTitle}」：${result.shapeId}（页面 ${result.pageId}）。`
            : `已把文档「${result.name}」插入画布：${result.shapeId}（页面 ${result.pageId}）。`) + archiveHint(result),
        ...result,
      }
    },
  })

  ctx.tools.register({
    name: 'canvas_insert_pencil_doc',
    description:
      '在画布上新建一张 OpenPencil 设计稿卡片（pencil-doc 卡片，指向 127.0.0.1:1420 编辑器，双击就地编辑），默认归档到「HTML 设计稿」分区帧。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '设计稿名称（卡片标题，必填）。' },
        docPath: { type: 'string', description: '可选：OpenPencil 文档路径，传入时编辑器打开对应文档。' },
        w: { type: 'number', description: '卡片宽度（默认 960）。' },
        h: { type: 'number', description: '卡片高度（默认 640）。' },
        projectDir: PROJECT_DIR_PARAM,
        canvasDir: CANVAS_DIR_PARAM,
        zone: { type: 'string', description: '归档分区（默认 html-draft）；传 none 退回旧的放置。' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value.summary) }],
    },
    async execute(args) {
      const result = await insertCowartPencilDoc(args ?? {})
      return {
        summary:
          (result.frameTitle
            ? `已把设计稿「${result.name}」归档到分区帧「${result.frameTitle}」：${result.shapeId}（页面 ${result.pageId}）。`
            : `已把设计稿「${result.name}」插入画布：${result.shapeId}（页面 ${result.pageId}）。`) + archiveHint(result),
        ...result,
      }
    },
  })

  ctx.tools.register({
    name: 'canvas_insert_video',
    description:
      'Insert a local video file into the DSH canvas as a playable video shape (tldraw video shape with playback controls). Replaces the selected AI video holder by default, otherwise places the video beside the current selection or in a free area. Use after generating or downloading a video file, with projectDir set to the session working directory.',
    parameters: {
      type: 'object',
      properties: {
        videoPath: { type: 'string', description: 'Absolute path of the MP4/WebM/MOV video to insert.' },
        projectDir: PROJECT_DIR_PARAM,
        canvasDir: CANVAS_DIR_PARAM,
        zone: { type: 'string', description: '归档分区（image/video/doc/script/html-draft）。缺省自动归档到「视频收集」分区帧；传 none 退回旧的选区相对放置。' },
        anchorShapeId: { type: 'string', description: 'Optional target shape (defaults to the current canvas selection).' },
        placement: { type: 'string', enum: ['right', 'left', 'below'], description: 'Where to place relative to the anchor (default right).' },
        altText: { type: 'string' },
        fileName: { type: 'string' },
        displayWidth: { type: 'number', description: 'Optional display width in canvas units (aspect ratio is preserved from the source video when possible).' },
        displayHeight: { type: 'number' },
        autoplay: { type: 'boolean', description: 'Whether the video should autoplay muted+looped (default true).' },
      },
      required: ['videoPath'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value.summary) }],
    },
    async execute(args) {
      const result = await insertCowartVideo(args ?? {})
      return {
        summary:
          (result.frameTitle
            ? `已把视频归档到分区帧「${result.frameTitle}」：${result.shapeId}（页面 ${result.pageId}）。`
            : `已把视频插入画布：${result.shapeId}（页面 ${result.pageId}，资源 ${result.assetUrl}）。`) + archiveHint(result),
        ...result,
      }
    },
  })
}
