/**
 * 待办事项 section component (sidebar.todo occupant). Renders the section
 * header (title + open-count badge + pending-proposal badge + clear-done
 * action), the fixed-height scrollable list, and the add input.
 *
 * 想法孵化器 face: every todo can accumulate thoughts (click a row to expand
 * the thought list + append box); a todo whose incubation produced a proposal
 * (`incubationStatus === 'proposed'`) pins to the top with an amber highlight
 * and opens the proposal card on click — approve / reject-with-reason, both
 * settled through the todoBoard Remote. Rejection folds the todo back to
 * `pending` with the reason appended as a `rejection`-sourced thought, so the
 * next incubation pass picks it up again. Pending todos expose a 「立即孵化」
 * action in the expanded area that signals the host-plane incubator.
 *
 * The board is global: the same list shows in every workspace and works even
 * with no session open. The cwd hook is only forwarded to the host as a
 * legacy per-workspace migration hint.
 */
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import clsx from 'clsx'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { IconCheckOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { IdeaItem } from '@deepseek-ai/dsh-todo-board/types'
import type { TodoBoardHooks, TodoBoardInjected } from './contract.ts'
import css from './TodoBoard.module.css'

export type TodoBoardProps = PropsRuntime<'sidebar.todo'> & TodoBoardInjected & TodoBoardHooks & PropsLocale<'todo'>

/**
 * Display ordering: proposals awaiting a decision pin to the top, then open
 * items newest-first, then completed newest-first.
 * @param items - raw list as loaded/kept in state.
 * @returns the rendered order.
 */
function displayOrder(items: readonly IdeaItem[]): IdeaItem[] {
  const proposed = items.filter(i => !i.done && i.incubationStatus === 'proposed').sort((a, b) => b.createdAt - a.createdAt)
  const open = items.filter(i => !i.done && i.incubationStatus !== 'proposed').sort((a, b) => b.createdAt - a.createdAt)
  const done = items.filter(i => i.done).sort((a, b) => b.createdAt - a.createdAt)
  return [...proposed, ...open, ...done]
}

/** In-progress inline edit: the row being rewritten and its draft text. */
interface EditingState {
  id: string
  draft: string
}

/** Terminal decision reached inside the proposal card this opening. */
type CardDecision = 'confirmed' | 'rejected'

/* v2 three-color convergence: the four line icons (paths lifted verbatim from
   the accepted design spec UI-DESIGN-SPEC.html) — 11px, stroke 1.5,
   currentColor, round caps/joins. Color comes from the parent via the CSS. */
const ICON_PROPS = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  className: css.icon,
} as const

/** 清单 line icon: the header's open-count badge. */
function ListIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <path d="M8 6h13M8 12h13M8 18h13M3.5 6l1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2" />
    </svg>
  )
}

/** 时钟 line icon: the header's awaiting-decision badge. */
function ClockIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 3" />
    </svg>
  )
}

/** 灯泡 line icon: accumulated-thought badges and user thoughts. */
function BulbIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1.1 1.3 1.3 2.2h4.6c.2-.9.7-1.7 1.3-2.2A6 6 0 0 0 12 3z" />
    </svg>
  )
}

/** 回退箭头 line icon: rejection thoughts folded back into the pool. */
function BackIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <path d="M9 14l-4-4 4-4M5 10h9a5 5 0 0 1 0 10h-3" />
    </svg>
  )
}

/** 星标 line icon: today's focus (filled by the .starOn class). */
function StarIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS} className={css.starIcon}>
      <path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />
    </svg>
  )
}

/** 清理 line icon: the header's clear-completed action. */
function SweepIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS} width={13} height={13}>
      <path d="M4 7h16M9.5 7V5h5v2M6.5 7l.9 12.2A1.4 1.4 0 0 0 8.8 20.5h6.4a1.4 1.4 0 0 0 1.4-1.3L17.5 7M10.5 11v5M13.5 11v5" />
    </svg>
  )
}

/** Local 'YYYY-MM-DD' — the same key the host stores in `focus_date`. */
function localDateKey(ms: number): string {
  const d = new Date(ms)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 类别标记: solid dot (work), lighter dot (idea), hollow ring (reflection). */
function CategoryMark({ category }: { category: IdeaItem['category'] }): JSX.Element {
  return (
    <i
      className={clsx(
        css.catMark,
        category === 'work' && css.catWork,
        category === 'idea' && css.catIdea,
        category === 'reflection' && css.catReflection,
      )}
      aria-hidden
    />
  )
}

/** The sidebar todo-board section. */
export function TodoBoard({
  useCwd, useBoardVersion, listIdeas, add, toggle, setFocus, edit, remove, clearDone,
  addThought, confirmProposal, rejectProposal, requestIncubate, t,
}: TodoBoardProps): JSX.Element {
  const cwd = useCwd(u => u)
  // Bumped by the host's todoBoard/changed broadcast (and connection reset):
  // background incubation results reload into the list on their own.
  const boardVersion = useBoardVersion(v => v)
  const [items, setItems] = useState<IdeaItem[]>([])
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<EditingState | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  // Incubator face state.
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [thoughtDraft, setThoughtDraft] = useState('')
  const [cardId, setCardId] = useState<string | null>(null)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectDraft, setRejectDraft] = useState('')
  const [decision, setDecision] = useState<CardDecision | null>(null)
  // The reason of a rejected decision this opening, echoed inside the red
  // terminal bar (per the accepted preview's state ④).
  const [decisionReason, setDecisionReason] = useState('')
  // Snapshot of the proposal being decided. After approve/reject the host
  // broadcasts `todoBoard/changed` and the refetched item no longer carries
  // the settled proposal (listIdeas returns only the latest *pending* one),
  // which would unmount the card before its terminal bar is ever seen.
  const [decisionProposal, setDecisionProposal] = useState<NonNullable<IdeaItem['pendingProposal']> | null>(null)
  const [busy, setBusy] = useState(false)

  // Load on mount and reload when the workspace cwd arrives/changes (the
  // host may have merged that workspace's legacy board in between) or the
  // host broadcasts a board change. Any in-flight edit is dropped — its
  // draft predates the reload.
  useEffect(() => {
    setEditing(null)
    let stale = false
    listIdeas(cwd)
      .then((loaded) => { if (!stale) setItems(loaded) })
      .catch(() => { if (!stale) setItems([]) })
    return () => { stale = true }
  }, [cwd, boardVersion, listIdeas])

  const patchItem = useCallback((id: string, patch: (item: IdeaItem) => IdeaItem): void => {
    setItems(prev => prev.map(i => (i.id === id ? patch(i) : i)))
  }, [])

  const submit = useCallback((): void => {
    const text = draft.trim()
    if (text === '') return
    setDraft('')
    add(cwd, text)
      .then((item) => {
        setItems(prev => [...prev, { ...item, incubationStatus: 'pending', thoughts: [], thoughtCount: 0 }])
        // The new item renders at the top of the open partition; bring it
        // into view instead of leaving the list scrolled at older entries.
        listRef.current?.scrollTo({ top: 0 })
      })
      .catch(() => { /* the input is cleared; a failed add stays invisible */ })
  }, [cwd, draft, add])

  const onToggle = useCallback((id: string): void => {
    toggle(cwd, id)
      .then((item) => { patchItem(id, prev => ({ ...prev, done: item.done })) })
      .catch(() => {})
  }, [cwd, toggle, patchItem])

  /**
   * Star / unstar today's focus. The sidebar stars and the morning card's
   * rolled-over stars are the same state source; the host rejects a fourth
   * open focus item, and the UI grays the remaining stars when three are set.
   */
  const onFocus = useCallback((id: string, focused: boolean): void => {
    setFocus(cwd, id, focused)
      .then(({ item }) => { patchItem(id, prev => ({ ...prev, focusDate: item.focusDate })) })
      .catch(() => {})
  }, [cwd, setFocus, patchItem])

  const onRemove = useCallback((id: string): void => {
    remove(cwd, id)
      .then(() => {
        setItems(prev => prev.filter(i => i.id !== id))
        setExpandedId(cur => (cur === id ? null : cur))
        setCardId(cur => (cur === id ? null : cur))
      })
      .catch(() => {})
  }, [cwd, remove])

  const onClearDone = useCallback((): void => {
    clearDone(cwd)
      .then(() => { setItems(prev => prev.filter(i => !i.done)) })
      .catch(() => {})
  }, [cwd, clearDone])

  /**
   * Commit the in-flight edit. Empty or unchanged drafts are discarded
   * without a round-trip; a failed write keeps the original text.
   */
  const commitEdit = useCallback((): void => {
    setEditing((current) => {
      if (current === null) return null
      const original = items.find(i => i.id === current.id)
      const text = current.draft.trim()
      if (original !== undefined && text !== '' && text !== original.text) {
        edit(cwd, current.id, text)
          .then((item) => { patchItem(item.id, prev => ({ ...prev, text: item.text })) })
          .catch(() => { /* keep the stored text on failure */ })
      }
      return null
    })
  }, [cwd, items, edit, patchItem])

  /* ── 想法孵化器 interactions ─────────────────────────────────────────── */

  const toggleExpanded = useCallback((id: string): void => {
    setThoughtDraft('')
    setExpandedId(cur => (cur === id ? null : id))
  }, [])

  const openCard = useCallback((id: string): void => {
    setCardId(id)
    setRejectOpen(false)
    setRejectDraft('')
    setDecision(null)
    setDecisionReason('')
    setDecisionProposal(null)
  }, [])

  const closeCard = useCallback((): void => { setCardId(null); setDecisionProposal(null) }, [])

  const submitThought = useCallback((id: string): void => {
    const text = thoughtDraft.trim()
    if (text === '') return
    setThoughtDraft('')
    addThought(cwd, id, text)
      .then((thought) => {
        patchItem(id, prev => ({
          ...prev,
          thoughts: [...prev.thoughts, thought],
          thoughtCount: prev.thoughtCount + 1,
        }))
      })
      .catch(() => { /* the input is cleared; a failed thought stays invisible */ })
  }, [cwd, thoughtDraft, addThought, patchItem])

  const onIncubate = useCallback((id: string): void => {
    requestIncubate(cwd, id)
      .then(() => { patchItem(id, prev => ({ ...prev, incubationStatus: 'incubating' })) })
      .catch(() => {})
  }, [cwd, requestIncubate, patchItem])

  const card = cardId === null ? undefined : items.find(i => i.id === cardId)
  // While a decision is being settled (or after it, once the broadcast
  // refetch has dropped the settled proposal), render from the snapshot.
  const proposal = card?.pendingProposal ?? (decision !== null || busy ? decisionProposal ?? undefined : undefined)

  const onApprove = useCallback((): void => {
    if (card === undefined || proposal === undefined || busy) return
    setBusy(true)
    setDecisionProposal(proposal)
    confirmProposal(cwd, proposal.id)
      .then((confirmed) => {
        patchItem(card.id, prev => ({ ...prev, incubationStatus: 'confirmed', pendingProposal: confirmed }))
        setDecision('confirmed')
      })
      .catch(() => {})
      .finally(() => { setBusy(false) })
  }, [cwd, card, proposal, busy, confirmProposal, patchItem])

  const onReject = useCallback((): void => {
    const reason = rejectDraft.trim()
    if (card === undefined || proposal === undefined || reason === '' || busy) return
    setBusy(true)
    setDecisionProposal(proposal)
    rejectProposal(cwd, proposal.id, reason)
      .then(({ proposal: rejected, thought }) => {
        patchItem(card.id, prev => ({
          ...prev,
          incubationStatus: 'pending',
          thoughts: [...prev.thoughts, thought],
          thoughtCount: prev.thoughtCount + 1,
          pendingProposal: rejected,
        }))
        setRejectOpen(false)
        setDecisionReason(reason)
        setDecision('rejected')
      })
      .catch(() => {})
      .finally(() => { setBusy(false) })
  }, [cwd, card, proposal, rejectDraft, busy, rejectProposal, patchItem])

  const openCount = items.reduce((n, i) => n + (i.done ? 0 : 1), 0)
  const hasDone = items.some(i => i.done)
  const pendingCount = items.filter(i => !i.done && i.incubationStatus === 'proposed' && i.pendingProposal !== undefined).length
  // 今日聚焦: date-keyed, so yesterday's stars read as unfocused without cleanup.
  const today = localDateKey(Date.now())
  const focusCount = items.filter(i => !i.done && i.focusDate === today).length
  const focusFull = focusCount >= 3

  return (
    <section className={css.root} aria-label={t('title')}>
      <div className={css.header}>
        <span className={css.title}>{t('title')}</span>
        {openCount > 0 && <span className={css.badge}><ListIcon />{openCount}</span>}
        {pendingCount > 0 && (
          <span className={clsx(css.badge, css.badgePending)} title={t('pending.badge')}><ClockIcon />{pendingCount}</span>
        )}
        <span className={css.focusBadge} title={focusFull ? t('focus.full') : t('focus.star')}>
          <StarIcon />{t('focus.badge', { count: focusCount })}
        </span>
        <span className={css.spacer} />
        <button
          type="button"
          className={css.clearDone}
          title={t('clearDone')}
          aria-label={t('clearDone')}
          disabled={!hasDone}
          onClick={onClearDone}
        >
          <SweepIcon />
        </button>
      </div>
      <div className={css.box}>
        <div className={css.list} ref={listRef}>
          {items.length === 0 ? (
            <div className={css.empty}>
              <span className={css.emptyGlyph}><ListIcon /></span>
              <span>{t('empty')}</span>
            </div>
          ) : (
            displayOrder(items).map((item) => {
              const isProposed = !item.done && item.incubationStatus === 'proposed' && item.pendingProposal !== undefined
              const isExpanded = expandedId === item.id
              const isDue = !item.done && typeof item.dueAt === 'number' && localDateKey(item.dueAt) === today
              const isFocused = !item.done && item.focusDate === today
              const starDisabled = !isFocused && focusFull
              return (
                <div key={item.id} className={clsx(css.rowWrap, isProposed && css.rowWrapPending)}>
                  <div
                    className={clsx(css.item, item.done && css.done, isDue && css.itemDue)}
                    onClick={() => {
                      if (editing !== null) return
                      if (isProposed) openCard(item.id)
                      else toggleExpanded(item.id)
                    }}
                    onDoubleClick={() => {
                      if (editing?.id !== item.id) setEditing({ id: item.id, draft: item.text })
                    }}
                  >
                    {/* 待确认行不再画盒子图标（用户 2026-10-25：多余）。留 16px 空占位，
                        保证行首类别标记与其它行对齐，而不是被图标撑开或错位。 */}
                    {isProposed ? (
                      <span className={css.iconSpacer} aria-hidden />
                    ) : (
                      <button
                        type="button"
                        className={css.check}
                        title={item.done ? t('markUndone') : t('markDone')}
                        aria-label={item.done ? t('markUndone') : t('markDone')}
                        onClick={(e) => { e.stopPropagation(); onToggle(item.id) }}
                      >
                        {item.done ? <IconCheckOutline16 size={10} /> : null}
                      </button>
                    )}
                    <CategoryMark category={item.category} />
                    {editing?.id === item.id ? (
                      <>
                        <input
                          className={css.editInput}
                          value={editing.draft}
                          maxLength={200}
                          autoFocus
                          onFocus={(e) => { e.target.select() }}
                          onChange={(e) => { setEditing({ id: item.id, draft: e.target.value }) }}
                          onBlur={commitEdit}
                          onClick={(e) => { e.stopPropagation() }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEdit()
                            else if (e.key === 'Escape') setEditing(null)
                          }}
                        />
                        <button
                          type="button"
                          className={css.editConfirm}
                          title={t('edit.confirm')}
                          aria-label={t('edit.confirm')}
                          // Keep the input focused through the press so blur does
                          // not commit before this click handler runs.
                          onMouseDown={(e) => { e.preventDefault() }}
                          onClick={(e) => { e.stopPropagation(); commitEdit() }}
                        >
                          <IconCheckOutline16 size={12} />
                        </button>
                      </>
                    ) : (
                      <>
                        <span className={css.label} title={`${item.text} · ${t('edit.hint')}`}>{item.text}</span>
                        {isDue && <span className={css.duePill}>{t('due.today')}</span>}
                        {item.thoughtCount > 0 && (
                          <span className={css.ideaBadge} aria-hidden><BulbIcon />{item.thoughtCount}</span>
                        )}
                        {isProposed && <span className={css.pillPending}>{t('status.proposed')}</span>}
                        {!item.done && item.incubationStatus === 'incubating' && (
                          <span className={css.pillIncubating}>{t('status.incubating')}</span>
                        )}
                        {!item.done && item.incubationStatus === 'confirmed' && (
                          <span className={css.pillConfirmed}>{t('status.confirmed')}</span>
                        )}
                        {!item.done && (
                          <button
                            type="button"
                            className={clsx(css.star, isFocused ? css.starOn : starDisabled ? css.starMuted : css.starOff)}
                            title={isFocused ? t('focus.unstar') : starDisabled ? t('focus.full') : t('focus.star')}
                            aria-label={isFocused ? t('focus.unstar') : t('focus.star')}
                            aria-pressed={isFocused}
                            disabled={starDisabled}
                            onClick={(e) => { e.stopPropagation(); onFocus(item.id, !isFocused) }}
                          >
                            <StarIcon />
                          </button>
                        )}
                        <button
                          type="button"
                          className={css.delete}
                          title={t('delete')}
                          aria-label={t('delete')}
                          onClick={(e) => { e.stopPropagation(); onRemove(item.id) }}
                        >
                          ✕
                        </button>
                      </>
                    )}
                  </div>
                  {isProposed && <div className={css.pendingHint}>{t('pending.hint')}</div>}
                  {isExpanded && !isProposed && (
                    <div className={css.expand} onClick={(e) => { e.stopPropagation() }}>
                      {item.thoughts.length > 0 && (
                        <div className={css.thoughtList}>
                          {item.thoughts.map(th => (
                            <div key={th.id} className={clsx(css.thought, th.source === 'rejection' && css.thoughtRejection)}>
                              {th.source === 'rejection' ? <BackIcon /> : <BulbIcon />}
                              {th.text}
                            </div>
                          ))}
                        </div>
                      )}
                      <div className={css.thoughtRow}>
                        <input
                          className={css.thoughtInput}
                          value={thoughtDraft}
                          maxLength={200}
                          placeholder={t('thoughts.placeholder')}
                          aria-label={t('thoughts.placeholder')}
                          onChange={(e) => { setThoughtDraft(e.target.value) }}
                          onKeyDown={(e) => { if (e.key === 'Enter') submitThought(item.id) }}
                        />
                        <button
                          type="button"
                          className={css.thoughtAdd}
                          disabled={thoughtDraft.trim() === ''}
                          onClick={() => { submitThought(item.id) }}
                        >
                          {t('thoughts.add')}
                        </button>
                      </div>
                      {!item.done && item.incubationStatus === 'pending' && (
                        <div className={css.expandActions}>
                          <button
                            type="button"
                            className={css.incubateButton}
                            onClick={() => { onIncubate(item.id) }}
                          >
                            {t('incubate.now')}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
        <div className={css.inputRow}>
          <input
            className={css.input}
            value={draft}
            maxLength={200}
            placeholder={t('input.placeholder')}
            onChange={(e) => { setDraft(e.target.value) }}
            onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
          />
          <button
            type="button"
            className={css.addButton}
            title={t('add')}
            aria-label={t('add')}
            disabled={draft.trim() === ''}
            onClick={submit}
          >
            ＋
          </button>
        </div>
      </div>
      {card !== undefined && proposal !== undefined && (
        <div
          className={css.mask}
          onClick={(e) => { if (e.target === e.currentTarget) closeCard() }}
        >
          <div className={css.card} role="dialog" aria-label={`${t('card.title.prefix')}${card.text}`}>
            <div className={css.cardHead}>
              <span className={css.cardIcon} aria-hidden>📦</span>
              <div className={css.cardTitleWrap}>
                <span className={css.cardTitle}>{t('card.title.prefix')}{card.text}</span>
                <span className={css.cardMeta}>
                  <BulbIcon />{card.thoughtCount} · {new Date(proposal.createdAt).toLocaleString()}
                </span>
              </div>
              {decision === 'confirmed' && <span className={clsx(css.pillConfirmed, css.pillBig)}>{t('status.confirmed')}</span>}
              {decision === 'rejected' && <span className={clsx(css.pillRejected, css.pillBig)}>{t('status.rejected')}</span>}
              {decision === null && <span className={clsx(css.pillPending, css.pillBig)}>{t('status.proposed')}</span>}
              <button
                type="button"
                className={css.cardClose}
                title={t('card.close')}
                aria-label={t('card.close')}
                onClick={closeCard}
              >
                ✕
              </button>
            </div>
            <div className={css.cardBody}>
              {card.thoughts.length > 0 && (
                <details className={css.thoughts}>
                  <summary>{t('card.thoughts')}（{card.thoughts.length}）</summary>
                  {card.thoughts.map(th => (
                    <div key={th.id} className={clsx(css.thought, th.source === 'rejection' && css.thoughtRejection)}>
                      {th.source === 'rejection' ? <BackIcon /> : <BulbIcon />}
                      {th.text}
                    </div>
                  ))}
                </details>
              )}
              <div className={css.section}>
                <b>{t('card.requirement')}</b>
                {proposal.requirement}
              </div>
              <div className={css.section}>
                <b>{t('card.plan')}</b>
                {proposal.plan}
              </div>
              <div className={css.section}>
                <b>{t('card.risks')}</b>
                {proposal.risks}
              </div>
            </div>
            {decision === null && (
              <div className={css.cardFoot}>
                <button type="button" className={css.approveButton} disabled={busy} onClick={onApprove}>
                  {t('card.approve')}
                </button>
                <button
                  type="button"
                  className={css.rejectButton}
                  disabled={busy}
                  onClick={() => { setRejectOpen(o => !o) }}
                >
                  {t('card.reject')}
                </button>
                <span className={css.cardNote}>{t('card.note')}</span>
              </div>
            )}
            {decision === null && rejectOpen && (
              <div className={css.rejectBox}>
                <label>{t('card.reject.label')}</label>
                <div className={css.rejectRow}>
                  <input
                    className={css.rejectInput}
                    value={rejectDraft}
                    maxLength={200}
                    autoFocus
                    placeholder={t('card.reject.placeholder')}
                    onChange={(e) => { setRejectDraft(e.target.value) }}
                    onKeyDown={(e) => { if (e.key === 'Enter') onReject() }}
                  />
                  <button
                    type="button"
                    className={css.rejectConfirm}
                    disabled={busy || rejectDraft.trim() === ''}
                    onClick={onReject}
                  >
                    {t('card.reject.confirm')}
                  </button>
                </div>
              </div>
            )}
            {decision === 'confirmed' && <div className={css.resultOk}>{t('card.approved')}</div>}
            {decision === 'rejected' && <div className={css.resultNo}>{t('card.rejected', { reason: decisionReason })}</div>}
          </div>
        </div>
      )}
    </section>
  )
}
