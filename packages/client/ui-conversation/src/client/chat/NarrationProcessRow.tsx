import { useState, type ReactNode } from 'react'
import { DisclosureRow } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import css from './NarrationProcessRow.module.css'

/**
 * A confirmed mid-turn assistant text step. It keeps its original process
 * position and opens its full content with the parent process card. Readers
 * can still collapse this independent summary without affecting sibling rows.
 */
export function NarrationProcessRow({ outline, children, t }: {
  outline: string
  children: ReactNode
  t: ChatViewSlotProps['t']
}): ReactNode {
  const [expanded, setExpanded] = useState(true)
  return (
    <div className={css.root} data-process-narration="">
      <DisclosureRow
        rowClassName={css.row}
        leadingClassName={css.leading}
        titleClassName={css.title}
        chevronClassName={css.chevron}
        icon={(
          <svg viewBox="0 0 24 24" className={css.icon} aria-hidden="true">
            <path d="M4 5h16M4 12h16M4 19h10" />
          </svg>
        )}
        title={t('process.narration')}
        open={expanded}
        expandable
        expandOnRowClick
        onToggle={() => { setExpanded(value => !value) }}
        collapsedContent={outline === '' ? undefined : <span className={css.outline}>{outline}</span>}
      >
        <div className={css.body}>{children}</div>
      </DisclosureRow>
    </div>
  )
}
