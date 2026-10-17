import { memo, useMemo } from 'react'
import type { ChatNodeViewProps, TurnTailOwnerProps } from '../contract/slots.ts'
import { AssistantMarkdown } from './AssistantMarkdown.tsx'
import { useProcessView } from './process-view-context.ts'

/** Streaming, settled, and interrupted Assistant states share one keyed renderer instance. */
export const AssistantNodeView = memo(function AssistantNodeView({
  node, useTurnData, openFile, loadImage, loadVideo, fileMentions, sendPrompt, t,
}: ChatNodeViewProps<'assistant-step'>) {
  const data = node.data
  const turn = node.location.kind === 'turn' || node.location.kind === 'step'
    ? node.location.turn
    : undefined
  const processView = useProcessView()
  // RichBlocks process area (v2): any managed turn — running or closed —
  // hides its reasoning rows while collapsed; the live card / summary bar is
  // the single door into the whole process. Tool-free turns are unmanaged
  // (isTurnCollapsed false), so their reasoning rows stay visible.
  const hideReasoning = turn !== undefined && processView.isTurnCollapsed(turn.turn)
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
  return (
    <AssistantMarkdown
      blocks={data.blocks}
      streaming={data.status === 'running'}
      interrupted={data.status === 'interrupted'}
      loadImage={loadImage}
      loadVideo={loadVideo}
      mentions={mentions}
      onUiAction={sendPrompt}
      hideReasoning={hideReasoning}
      t={t}
    />
  )
})
