/** Assistant reasoning disclosure, independent of Tool-call presentation. */
import { useState } from 'react'
import { DisclosureRow, IconThinkOutline14 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import a11yCss from './accessibility.module.css'
import css from './ReasoningRow.module.css'

/**
 * The reasoning's one-line outline for the collapsed row: the first
 * non-empty line with heading/emphasis markers stripped, so the reader can
 * tell what the thinking is about WITHOUT expanding (user 拍板 2026-10-18:
 * a collapsed row must preview its content, not just name its type).
 */
function outlineOf(text: string): string {
  for (const raw of text.split('\n')) {
    const line = raw.trim()
      .replace(/^#+\s*/, '')
      .replace(/^\*\*(.+)\*\*$/, '$1')
      .trim()
    if (line !== '') return line
  }
  return ''
}

/**
 * Render one assistant reasoning block as the Think disclosure row.
 * RichBlocks process-area contract (v2, user 拍板 2026-10-18): the collapsed
 * row is icon + title + a one-line content outline (first line of the
 * reasoning, ellipsized) — the body itself still only appears after an
 * explicit click; a running row additionally keeps its 运行中 state tag.
 * The process area is a status indicator, but a collapsed row must preview
 * its content rather than only naming its type.
 * @param props.text - complete or streaming reasoning text.
 * @param props.running - whether this block is the streaming tail.
 * @param props.t - conversation locale seat for the status tag.
 * @returns the reasoning disclosure.
 */
export function ReasoningRow({ text, running, t }: { text: string; running: boolean; t: ChatViewSlotProps['t'] }) {
  const [expanded, setExpanded] = useState(false)
  const outline = outlineOf(text)

  return (
    <div className={css.root} data-variant="think" data-state={running ? 'running' : 'ok'}>
      {running && <span className={a11yCss.visuallyHidden}>{t('row.running')}</span>}
      <DisclosureRow
        rowClassName={css.row}
        leadingClassName={css.leading}
        titleClassName={css.title}
        chevronClassName={css.chevron}
        icon={<IconThinkOutline14 size={14} />}
        title={t('row.think')}
        open={expanded}
        expandable
        expandOnRowClick
        onToggle={() => { setExpanded(value => !value) }}
        collapsedContent={(
          <>
            {outline !== '' && <span className={css.outline}>{outline}</span>}
            {running && (
              <span className={`${css.stateTag} ${css.stateRunning}`}>
                <span className={css.statePulse} aria-hidden />{t('row.running')}
              </span>
            )}
          </>
        )}
      >
        <div className={css.thinkBody}>{text}</div>
      </DisclosureRow>
    </div>
  )
}
