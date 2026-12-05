import { memo, useMemo } from 'react'
import type { ChatNodeViewProps, TurnTailOwnerProps } from '../contract/slots.ts'
import { AssistantMarkdown } from './AssistantMarkdown.tsx'
import { NarrationProcessRow } from './NarrationProcessRow.tsx'
import { useProcessView } from './process-view-context.ts'

/** Streaming, settled, and interrupted Assistant states share one keyed renderer instance. */
export const AssistantNodeView = memo(function AssistantNodeView({
  node, useTurnData, openFile, loadImage, loadVideo, fileMentions, sendPrompt, bindResolver, bindTick, autoBindEntries, t,
}: ChatNodeViewProps<'assistant-step'>) {
  const data = node.data
  const turn = node.location.kind === 'turn' || node.location.kind === 'step'
    ? node.location.turn
    : undefined
  const processView = useProcessView()
  const hideReasoning = turn !== undefined && processView.isTurnCollapsed(turn.turn)
  const narration = processView.isNarrationStep(node.key)
  const hideText = hideReasoning && narration
  const outline = useMemo(() => {
    if (!narration) return ''
    for (const block of data.blocks) {
      if (block.kind !== 'text') continue
      for (const raw of block.text.split('\n')) {
        const line = raw.trim().replace(/^#+\s*/, '').replace(/^\*\*(.+)\*\*$/, '$1').trim()
        if (line !== '') return line
      }
    }
    return ''
  }, [data.blocks, narration])
  const tail = useTurnData('turn-tail')
  const owner = useMemo<TurnTailOwnerProps | undefined>(() => {
    if (turn?.status !== 'closed' || data.finalNode === undefined) return undefined
    if (tail?.closing?.finalNode.seq !== data.finalNode.seq) return undefined
    return { turn, seq: data.finalNode.seq, openFile }
  }, [data.finalNode, openFile, tail, turn])
  const mentions = useMemo(
    () => owner === undefined ? undefined : fileMentions(owner),
    [fileMentions, owner],
  )
  const content = (
    <AssistantMarkdown
      blocks={data.blocks}
      streaming={data.status === 'running'}
      interrupted={data.status === 'interrupted'}
      loadImage={loadImage}
      loadVideo={loadVideo}
      mentions={mentions}
      onUiAction={sendPrompt}
      bindResolver={bindResolver}
      bindTick={bindTick}
      // Only the closing answer receives auto-bind entries; narration never
      // grows a second progress card inside its stage-summary row.
      autoBindEntries={owner !== undefined ? autoBindEntries : undefined}
      hideReasoning={hideReasoning}
      hideText={hideText}
      t={t}
    />
  )
  // Confirmed mid-turn text stays at its original process position. The row
  // defaults to a one-line outline and reveals the original content on demand.
  if (narration && !hideReasoning) {
    return <NarrationProcessRow outline={outline} t={t}>{content}</NarrationProcessRow>
  }
  return content
})
