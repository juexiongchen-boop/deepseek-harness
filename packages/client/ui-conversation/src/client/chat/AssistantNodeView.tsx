import { memo, useMemo } from 'react'
import type { ChatNodeViewProps, TurnTailOwnerProps } from '../contract/slots.ts'
import { AssistantMarkdown } from './AssistantMarkdown.tsx'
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
  // RichBlocks process area (v2): any managed turn — running or closed —
  // hides its reasoning rows while collapsed; the live card / summary bar is
  // the single door into the whole process. Tool-free turns are unmanaged
  // (isTurnCollapsed false), so their reasoning rows stay visible.
  const hideReasoning = turn !== undefined && processView.isTurnCollapsed(turn.turn)
  // Narration fold (v3, user 拍板 2026-10-18): a collapsed managed turn also
  // hides the TEXT of its non-answer steps — mid-turn narration (过程性结论)
  // belongs inside the process card, not loose in the flow. The answer step
  // (closing content step; provisionally the latest while running) keeps
  // its text visible.
  const hideText = hideReasoning && processView.isNarrationStep(node.key)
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
      bindResolver={bindResolver}
      bindTick={bindTick}
      // B 通道门控: 只有「轮次收尾的内容节点」(owner 匹配)拿到注入实例,
      // 中途步骤与进行中的临时态不注入, 防止进度卡在每个步骤后重复出现。
      autoBindEntries={owner !== undefined ? autoBindEntries : undefined}
      hideReasoning={hideReasoning}
      hideText={hideText}
      t={t}
    />
  )
})
