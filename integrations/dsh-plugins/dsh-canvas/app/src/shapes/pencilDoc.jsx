import { useEffect, useState } from 'react'
import { BaseBoxShapeUtil, HTMLContainer, createShapeId, toDomPrecision, useIsEditing } from 'tldraw'
import {
  PENCIL_DOC_DEFAULT_H,
  PENCIL_DOC_DEFAULT_W,
  PENCIL_DOC_LABEL,
  PENCIL_DOC_SHAPE_TYPE,
  PENCIL_EDITOR_ORIGIN,
  pencilDocShapeProps
} from './pencilDocSchema.js'

// ---------------------------------------------------------------------------
// OpenPencil 设计稿嵌入卡片
// 交互模型：预览态 iframe pointer-events none（画布拖拽/缩放/选中不受影响），
// 双击进入编辑态（canEdit=true → tldraw 原生 editing 流程）iframe 恢复可操作，
// 点击画布空白处退出编辑态。跨源 iframe 不做 DOM 访问，后续通信走 postMessage。
// 1420 离线时渲染占位卡（不阻塞画布），带重试按钮。
// ---------------------------------------------------------------------------

export function isPencilDocShape(shape) {
  return shape?.type === PENCIL_DOC_SHAPE_TYPE
}

/** 调试钩子：?pencilOrigin=http://127.0.0.1:<port> 可改指编辑器源（默认 1420）。 */
function resolveEditorOrigin() {
  try {
    const override = new URLSearchParams(window.location.search).get('pencilOrigin')
    if (override && /^https?:\/\//.test(override)) return override.replace(/\/+$/, '')
  } catch {
    // window 不可用时回退默认源
  }
  return PENCIL_EDITOR_ORIGIN
}

async function probeEditor(origin, signal) {
  try {
    await window.fetch(`${origin}/`, { mode: 'no-cors', cache: 'no-store', signal })
    return true
  } catch {
    return false
  }
}

export function createPencilDocShape(editor, id, shapeOverrides = {}) {
  const scale = editor.getResizeScaleFactor()
  const { meta, props, ...shapeRecordOverrides } = shapeOverrides
  const { scale: _scale, ...docProps } = props ?? {}

  return editor.createShape({
    ...shapeRecordOverrides,
    id,
    type: PENCIL_DOC_SHAPE_TYPE,
    meta: {
      cowartPencilDoc: true,
      ...meta
    },
    props: {
      w: PENCIL_DOC_DEFAULT_W * scale,
      h: PENCIL_DOC_DEFAULT_H * scale,
      docPath: '',
      name: PENCIL_DOC_LABEL,
      ...docProps
    }
  })
}

export function createPencilDocAtViewportCenter(editor) {
  const scale = editor.getResizeScaleFactor()
  const w = PENCIL_DOC_DEFAULT_W * scale
  const h = PENCIL_DOC_DEFAULT_H * scale
  const center = editor.getViewportPageBounds().center
  const id = createShapeId()

  createPencilDocShape(editor, id, {
    x: center.x - w / 2,
    y: center.y - h / 2,
    props: { w, h }
  })
  editor.select(id)
  editor.setCurrentTool('select.idle')
}

function PencilDocShape({ shape }) {
  const isEditing = useIsEditing(shape.id)
  const [loadState, setLoadState] = useState('loading') // loading | ready | offline
  const [attempt, setAttempt] = useState(0)
  const origin = resolveEditorOrigin()
  const docQuery = shape.props.docPath ? `&doc=${encodeURIComponent(shape.props.docPath)}` : ''
  const embedUrl = `${origin}/?embed=1${docQuery}`

  // 探测 1420：在线才挂 iframe（等 onLoad 转 ready）；离线渲染占位 + 重试
  useEffect(() => {
    const controller = new AbortController()
    setLoadState('loading')
    probeEditor(origin, controller.signal).then((up) => {
      if (controller.signal.aborted) return
      if (!up) setLoadState('offline')
    })
    return () => controller.abort()
  }, [origin, attempt])

  return (
    <HTMLContainer className="cowart-pencil-doc-container" id={shape.id}>
      <div
        className="cowart-pencil-doc-body"
        style={{ width: toDomPrecision(shape.props.w), height: toDomPrecision(shape.props.h) }}
      >
        <div className="cowart-pencil-doc-header">
          <span className="cowart-pencil-doc-title">{shape.props.name || PENCIL_DOC_LABEL}</span>
          <span className="cowart-pencil-doc-state">
            {loadState === 'offline'
              ? '编辑器未启动'
              : isEditing
                ? '编辑中 · 点击画布空白处退出'
                : '双击进入编辑'}
          </span>
        </div>
        <div className="cowart-pencil-doc-viewport">
          {loadState === 'offline' ? (
            <div className="cowart-pencil-doc-offline">
              <span className="cowart-pencil-doc-offline-text">
                OpenPencil 编辑器未启动（{origin.replace(/^https?:\/\//, '')}）
              </span>
              <button
                type="button"
                className="cowart-pencil-doc-offline-retry"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => setAttempt((value) => value + 1)}
              >
                重试
              </button>
            </div>
          ) : (
            <>
              <iframe
                className="cowart-pencil-doc-frame"
                draggable={false}
                frameBorder="0"
                key={`${origin}:${attempt}`}
                onLoad={() => setLoadState('ready')}
                referrerPolicy="no-referrer"
                src={embedUrl}
                tabIndex={isEditing ? 0 : -1}
                title={shape.props.name || PENCIL_DOC_LABEL}
                style={{ pointerEvents: isEditing ? 'auto' : 'none' }}
              />
              {loadState === 'loading' ? (
                <div className="cowart-pencil-doc-status">OpenPencil 加载中…</div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </HTMLContainer>
  )
}

export class PencilDocShapeUtil extends BaseBoxShapeUtil {
  static type = PENCIL_DOC_SHAPE_TYPE
  static props = pencilDocShapeProps

  getDefaultProps() {
    return {
      w: PENCIL_DOC_DEFAULT_W,
      h: PENCIL_DOC_DEFAULT_H,
      docPath: '',
      name: PENCIL_DOC_LABEL
    }
  }

  canEdit() {
    return true
  }

  component(shape) {
    return <PencilDocShape shape={shape} />
  }

  getIndicatorPath(shape) {
    const path = new Path2D()
    path.rect(0, 0, shape.props.w, shape.props.h)
    return path
  }
}
