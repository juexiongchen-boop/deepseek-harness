import { useEffect, useMemo, useState } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { BaseBoxShapeUtil, HTMLContainer, toDomPrecision, useEditor, useIsEditing } from 'tldraw'
import { fetchCowartWorkspaceText } from '../cowartClient.js'
import {
  MARKDOWN_DOC_DEFAULT_H,
  MARKDOWN_DOC_DEFAULT_W,
  MARKDOWN_DOC_LABEL,
  MARKDOWN_DOC_SHAPE_TYPE,
  markdownDocShapeProps
} from './markdownDocSchema.js'

// ---------------------------------------------------------------------------
// Markdown 原生卡片：画布内渲染 .md/.txt 源文件。
// 预览态 pointer-events none（画布手势不受影响）；双击进入编辑态后可选字复制。
// 首帧用 props.cachedHtml 秒开；挂载后经 read-text 端点拉源文件重新渲染，
// mtime 变化时回写 cachedHtml/mtime 进形状 props（随画布快照持久化）。
// ---------------------------------------------------------------------------

export function isMarkdownDocShape(shape) {
  return shape?.type === MARKDOWN_DOC_SHAPE_TYPE
}

marked.setOptions({ gfm: true, breaks: true })

// 白名单：标准 markdown 标签 + 少量属性；script/style/iframe/表单一律剥掉
const PURIFY_CONFIG = {
  ALLOWED_TAGS: [
    'a', 'abbr', 'b', 'blockquote', 'br', 'code', 'del', 'details', 'summary',
    'div', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins',
    'kbd', 'li', 'ol', 'p', 'pre', 's', 'span', 'strong', 'sub', 'sup',
    'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul', 'input'
  ],
  ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'checked', 'type', 'align', 'class'],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i
}

export function renderMarkdownToSafeHtml(text) {
  return DOMPurify.sanitize(marked.parse(text ?? ''), PURIFY_CONFIG)
}

function MarkdownDocShape({ shape }) {
  const editor = useEditor()
  const isEditing = useIsEditing(shape.id)
  const [liveHtml, setLiveHtml] = useState(null) // null = 未拉到源文件
  const [loadError, setLoadError] = useState(null)
  const sourcePath = shape.props.sourcePath
  const cachedHtml = shape.props.cachedHtml

  useEffect(() => {
    if (!sourcePath) return undefined
    const controller = new AbortController()
    fetchCowartWorkspaceText(sourcePath, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return
        const html = renderMarkdownToSafeHtml(result.text)
        setLiveHtml(html)
        setLoadError(null)
        // 源文件更新过（或首次渲染）→ 回写缓存
        if (result.mtimeMs !== shape.props.mtime || !shape.props.cachedHtml) {
          editor.updateShapes([
            {
              id: shape.id,
              type: shape.type,
              props: { ...shape.props, cachedHtml: html, mtime: result.mtimeMs }
            }
          ])
        }
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setLoadError(error instanceof Error ? error.message : String(error))
      })
    return () => controller.abort()
    // 只在源路径/形状 id 变化时重拉；mtime 回写不触发重拉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourcePath, shape.id])

  const html = liveHtml ?? cachedHtml ?? ''

  return (
    <HTMLContainer className="cowart-markdown-doc-container" id={shape.id}>
      <div
        className="cowart-markdown-doc-body"
        style={{ width: toDomPrecision(shape.props.w), height: toDomPrecision(shape.props.h) }}
      >
        <div className="cowart-markdown-doc-header">
          <span className="cowart-markdown-doc-title">{shape.props.name || MARKDOWN_DOC_LABEL}</span>
          <span className="cowart-markdown-doc-state">
            {isEditing ? '选字模式 · 点击画布空白处退出' : '双击进入选字'}
          </span>
        </div>
        <div
          className="cowart-markdown-doc-viewport"
          style={isEditing ? { pointerEvents: 'auto', userSelect: 'text', cursor: 'text' } : undefined}
        >
          {loadError && !html ? (
            <div className="cowart-markdown-doc-error">
              <span>源文件读取失败</span>
              <span className="cowart-markdown-doc-error-detail">{loadError}</span>
            </div>
          ) : (
            <div
              className="cowart-markdown-doc-content"
              // eslint-disable-next-line react/no-danger
              dangerouslySetInnerHTML={{ __html: html || '<p class="cowart-markdown-doc-empty">（空文档）</p>' }}
            />
          )}
        </div>
      </div>
    </HTMLContainer>
  )
}

export class MarkdownDocShapeUtil extends BaseBoxShapeUtil {
  static type = MARKDOWN_DOC_SHAPE_TYPE
  static props = markdownDocShapeProps

  getDefaultProps() {
    return {
      w: MARKDOWN_DOC_DEFAULT_W,
      h: MARKDOWN_DOC_DEFAULT_H,
      name: MARKDOWN_DOC_LABEL,
      sourcePath: '',
      cachedHtml: '',
      mtime: 0
    }
  }

  canEdit() {
    return true
  }

  component(shape) {
    return <MarkdownDocShape shape={shape} />
  }

  getIndicatorPath(shape) {
    const path = new Path2D()
    path.rect(0, 0, shape.props.w, shape.props.h)
    return path
  }
}
