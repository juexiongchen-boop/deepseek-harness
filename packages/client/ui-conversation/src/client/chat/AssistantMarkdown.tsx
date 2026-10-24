// AssistantMarkdown: renders assistant blocks in order — markdown text body,
// reasoning as the figma Think summary row (expand = indented gray text),
// other-block JSON fallback. Tool-call heads are NOT rendered here: the chat
// view groups them into tool rows through its keyed toolview slot (figma
// step-summary flow). Shared by finalized nodes and the streaming partial;
// the turn-level loading dots live in the chat view's tail, not here.
// Finalized content (text) nodes append IconActions once their turn ends
// (`time` is omitted for mid-turn narration and while the turn still runs);
// their branch action is enabled only when the node is also the completed
// turn's transcript tail. Think / tool-head-only nodes stay chrome-free.

import { memo, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import type { AssistantBlock } from '@deepseek-ai/dsh-client-runtime/client'
import { JsonBlock, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MarkdownFileMentions, UiBindResolver, UiEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import { ImageGallery, type ImageLoader, VideoGallery, type VideoLoader } from '@deepseek-ai/dsh-client-ui-attachment'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { messageImageLabels, messageVideoLabels } from '../image-labels.ts'
import { DocumentAnswerContext } from './document-answer-context.ts'
import { ReasoningRow } from './ReasoningRow.tsx'
import css from './AssistantMarkdown.module.css'

export interface AssistantMarkdownProps {
  blocks: readonly AssistantBlock[]
  streaming: boolean
  /** Frozen partial of an aborted turn: rendered with a stopped marker. */
  interrupted?: boolean | undefined
  /** Session-authorized durable image loader. */
  loadImage?: ImageLoader
  /** Session-authorized durable video loader. */
  loadVideo?: VideoLoader
  /** Resolved prose file mentions for this Assistant's closing turn. */
  mentions?: MarkdownFileMentions | undefined
  /** ```ui action dispatch: sends the action prompt into this session. */
  onUiAction?: ((prompt: string) => void) | undefined
  /** ```ui live-binding resolver (modular answer P1), built at ChatView level from session projections. */
  bindResolver?: UiBindResolver | undefined
  /** Bumped when any bound projection source changes; re-executes the settled render so live modules repaint. */
  bindTick?: number | undefined
  /** B 通道 auto progress/flow entries; forwarded to the LAST text block only (one progress card per closing answer). */
  autoBindEntries?: readonly UiEntry[] | undefined
  /** RichBlocks process area: a collapsed managed turn hides its reasoning rows. */
  hideReasoning?: boolean | undefined
  /**
   * Narration fold (v3, user 拍板 2026-10-18): a collapsed managed turn also
   * hides the TEXT of its non-answer steps — mid-turn 过程性结论 belongs
   * inside the process card, not loose in the flow. Media blocks stay
   * visible: they are deliverables, not narration.
   */
  hideText?: boolean | undefined
  /** The owning view's locale seat, passed down as a plain prop. */
  t: ChatViewSlotProps['t']
}

/** Reasoning block as the Think variant summary row (figma 39:28304). */
export const AssistantMarkdown = memo(function AssistantMarkdown({
  blocks, streaming, interrupted, loadImage, loadVideo, mentions, onUiAction, bindResolver, bindTick, autoBindEntries,
  hideReasoning = false, hideText = false, t,
}: AssistantMarkdownProps) {
  const imageLoader = loadImage ?? (() => Promise.reject(new Error(t('image.serviceUnavailable'))))
  const videoLoader = loadVideo ?? (() => Promise.reject(new Error(t('video.serviceUnavailable'))))
  // 对话体验重构 P2: a turn container's answer section opts out of the
  // settle-time card regrouping — the closing answer flows as one document.
  const documentAnswer = useContext(DocumentAnswerContext)
  // Stable per locale revision (t identity changes on switch): a fresh object
  // per render would rebuild MarkdownText's component table every chunk.
  const codeLabels = useMemo(() => ({ copyLabel: t('copy'), copiedLabel: t('copied') }), [t])
  const last = blocks.length - 1
  // B 通道: 注入实例只给最后一个可见文本块(收尾答案的末尾一张进度卡)。
  let lastTextIndex = -1
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    if (block?.kind === 'text' && block.text.trim() !== '') lastTextIndex = i
  }
  // Tool-call heads render as tool rows in the chat view's grouping pass, and a
  // whitespace-only text block paints nothing either: a node whose remaining
  // blocks are only those would paint an empty shell between tool groups — an
  // invisible shell still consumes the column's 16px gap (the :empty rule in
  // ChatView.module.css only matches a TRULY childless flow item), so a run of
  // these seats stacks into a blank band between the process card and the
  // answer. Skip the shell unless something visible remains; the post-loop
  // guard below is the structural half of the same rule.
  const isVisibleBlock = (block: AssistantBlock): boolean => {
    if (block.kind === 'tool-call') return false
    if (hideReasoning && block.kind === 'reasoning') return false
    if (hideText && block.kind === 'text') return false
    if (block.kind === 'text' && block.text.trim() === '') return false
    return true
  }
  const hasVisible = streaming
    || interrupted === true
    || blocks.some(isVisibleBlock)
  if (!hasVisible) return null
  const rendered: ReactNode[] = []
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    if (block === undefined) continue
    switch (block.kind) {
      case 'text':
        // Narration fold: the whole block hides; media stays (deliverables).
        if (hideText) break
        rendered.push(
          <MarkdownText
            key={i}
            text={block.text}
            streaming={streaming}
            codeLabels={codeLabels}
            fileMentions={mentions}
            onUiAction={onUiAction}
            bindResolver={bindResolver}
            bindTick={bindTick}
            autoBindEntries={i === lastTextIndex ? autoBindEntries : undefined}
            modularizePlan={!documentAnswer}
          />,
        )
        break
      case 'reasoning':
        if (hideReasoning) break
        rendered.push(<ReasoningRow key={i} text={block.text} running={streaming && i === last} t={t} />)
        break
      case 'image': {
        // Consecutive image blocks share one gallery so several images tile
        // into rows instead of each opening a one-image group of its own.
        // Keyed by the group's FIRST block index: a streaming append that
        // extends the group then only grows `images` instead of remounting
        // the gallery under a shifted key.
        const start = i
        const group = [block]
        while (i + 1 < blocks.length) {
          const next = blocks[i + 1]
          if (next === undefined || next.kind !== 'image') break
          group.push(next)
          i += 1
        }
        rendered.push(<ImageGallery key={start} images={group} load={imageLoader} align="start" labels={messageImageLabels(t)} />)
        break
      }
      case 'video': {
        // Consecutive video blocks share one gallery so several stack into a
        // column instead of each opening a one-video group of its own.
        const start = i
        const group = [block]
        while (i + 1 < blocks.length) {
          const next = blocks[i + 1]
          if (next === undefined || next.kind !== 'video') break
          group.push(next)
          i += 1
        }
        rendered.push(<VideoGallery key={start} videos={group} load={videoLoader} align="start" labels={messageVideoLabels(t)} />)
        break
      }
      // Grouped into tool rows by ChatView; hasVisible above skips an empty shell.
      case 'tool-call':
        break
      default:
        rendered.push(
          <JsonBlock
            key={i}
            label={t('message.unknownBlock')}
            payload={block.block}
            truncatedLabel={total => t('json.truncated', { total })}
          />,
        )
    }
  }
  // Structural backstop: whatever the blocks claimed, if every renderer
  // declined, the shell itself must go — a childless flow item is the only
  // form the column's :empty rule can take out of the gap.
  if (rendered.length === 0 && !streaming && interrupted !== true) return null
  return (
    <div className={css.root} data-streaming={streaming || undefined}>
      <div className={css.body}>
        {rendered}
        {interrupted && <span className={css.stopped}>{t('message.stopped')}</span>}
      </div>
    </div>
  )
})
