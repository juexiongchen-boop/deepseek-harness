/**
 * 成果日历 entry component (sidebar footer action). Renders the trigger row
 * and, while open, the floating calendar card + per-day results popover —
 * anchored to the trigger's right edge, re-measured on resize so it tracks
 * sidebar width changes (wide column, rail, and drag resizes).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import clsx from 'clsx'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionSummary } from '@deepseek-ai/dsh-client-runtime/client'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CalendarArtifacts, CalendarRootInjected } from './contract.ts'
import css from './CalendarRoot.module.css'

const WEEKS = ['一', '二', '三', '四', '五', '六', '日']
const CELLS_PER_MONTH = 42
/** Calendar card width; the results popover sits right beside it. */
const CARD_WIDTH = 210
const CARD_GAP = 12

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** Local-timezone YYYY-MM-DD key for a ms timestamp. */
function localDateKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** HH:MM label for a ms timestamp. */
function timeLabel(ts: number): string {
  const d = new Date(ts)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function heatOf(count: number) {
  if (count === 0) return css.h0
  if (count <= 2) return css.h1
  if (count <= 5) return css.h2
  if (count <= 9) return css.h3
  return css.h4
}

/** Calendar glyph (no calendar icon exists in the primitives set). */
function CalendarGlyph(): JSX.Element {
  return (
    <svg className={css.glyph} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
      <path d="M7.5 13.5h2.5M14 13.5h2.5M7.5 17h2.5M14 17h2.5" />
    </svg>
  )
}

export type CalendarRootProps = PropsRuntime<'sidebar.footer.action'> & CalendarRootInjected

/** The floating calendar card + results popover as one anchored fragment. */
export function CalendarRoot({ wide, useSessions, loadArtifacts, openSession }: CalendarRootProps) {
  const sessions = useSessions(s => s)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const resultsRef = useRef<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const [anchorLeft, setAnchorLeft] = useState(0)
  const [month, setMonth] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })
  const [selected, setSelected] = useState<string | null>(null)
  const [resultsOpen, setResultsOpen] = useState(false)
  const [wsFilter, setWsFilter] = useState<string>('all')
  const [includeSub, setIncludeSub] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [artifactMap, setArtifactMap] = useState<Record<string, CalendarArtifacts>>({})
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({})

  // Anchor the floating layers to the trigger's right edge (tracks the
  // sidebar column through collapse/expand and drag resizes).
  const updateAnchor = useCallback(() => {
    const el = triggerRef.current
    if (el !== null) setAnchorLeft(el.getBoundingClientRect().right + CARD_GAP)
  }, [])
  useEffect(() => {
    const el = triggerRef.current
    if (el === null) return
    const observer = new ResizeObserver(updateAnchor)
    observer.observe(el)
    window.addEventListener('resize', updateAnchor)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateAnchor)
    }
  }, [updateAnchor])

  // Sessions → per-day buckets under the active filters.
  const { dayMap, workspaces } = useMemo(() => {
    const map = new Map<string, SessionSummary[]>()
    const wss = new Map<string, string>()
    for (const id of sessions.ids) {
      const summary = sessions.byId[id]
      if (summary === undefined || summary.blank) continue
      if (summary.cwd !== undefined && !wss.has(summary.cwd)) {
        const label = summary.cwd.split(/[\\/]/).filter(Boolean).pop() ?? summary.cwd
        wss.set(summary.cwd, label)
      }
      if (summary.origin === 'subagent' && !includeSub) continue
      if (wsFilter !== 'all' && summary.cwd !== wsFilter) continue
      const key = localDateKey(summary.updatedAt)
      const list = map.get(key)
      if (list === undefined) map.set(key, [summary])
      else list.push(summary)
    }
    return { dayMap: map, workspaces: [...wss.entries()] }
  }, [sessions, includeSub, wsFilter])

  const todayKey = localDateKey(Date.now())

  // Monday-start grid for the active month.
  const cells = useMemo(() => {
    const start = new Date(month.getFullYear(), month.getMonth(), 1)
    start.setDate(1 - ((start.getDay() + 6) % 7))
    const out: { key: string; day: number; inMonth: boolean; count: number }[] = []
    const cursor = new Date(start)
    for (let i = 0; i < CELLS_PER_MONTH; i++) {
      const key = localDateKey(cursor.getTime())
      out.push({
        key,
        day: cursor.getDate(),
        inMonth: cursor.getMonth() === month.getMonth(),
        count: dayMap.get(key)?.length ?? 0,
      })
      cursor.setDate(cursor.getDate() + 1)
    }
    return out
  }, [month, dayMap])

  const dayList = selected === null ? [] : dayMap.get(selected) ?? []
  const selectedDate = selected === null ? null : new Date(`${selected}T00:00:00`)
  const weekday = selectedDate === null ? '' : `周${WEEKS[(selectedDate.getDay() + 6) % 7]}`

  const shiftMonth = (delta: number): void => {
    setMonth(current => new Date(current.getFullYear(), current.getMonth() + delta, 1))
  }
  const goToday = (): void => {
    const now = new Date()
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1))
    setSelected(todayKey)
    setResultsOpen(true)
  }
  const onCellClick = (key: string): void => {
    if (key === selected && resultsOpen) {
      setResultsOpen(false)
      return
    }
    setSelected(key)
    setResultsOpen(true)
  }
  const toggleTrigger = (): void => {
    if (open) {
      // 收起整层成果日历（含当日成果弹窗）。
      setResultsOpen(false)
      setOpen(false)
      return
    }
    // 每次打开都回到「当天」：月份定位到本月，并清除上次查看的日期。
    const now = new Date()
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1))
    setSelected(null)
    setResultsOpen(false)
    setOpen(true)
  }

  // 点击日历卡片与成果弹窗之外的区域时，先退出最上层：
  // 成果弹窗开着就先关成果弹窗；成果弹窗已关时才收日历卡片。
  // 一次点击只关一层，不会跳过成果弹窗直接把日历收掉。
  useEffect(() => {
    if (!open && !resultsOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (triggerRef.current?.contains(target) === true) return
      if (panelRef.current?.contains(target) === true) return
      if (resultsRef.current?.contains(target) === true) return
      if (resultsOpen) setResultsOpen(false)
      else setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => { document.removeEventListener('pointerdown', onPointerDown) }
  }, [open, resultsOpen])
  const onToggleCard = (id: string): void => {
    setExpanded(prev => ({ ...prev, [id]: !prev[id] }))
    if (artifactMap[id] !== undefined || loadingMap[id] === true) return
    setLoadingMap(prev => ({ ...prev, [id]: true }))
    void loadArtifacts(id as SessionSummary['id'])
      .then((artifacts) => { setArtifactMap(prev => ({ ...prev, [id]: artifacts })) })
      .catch(() => {})
      .finally(() => { setLoadingMap(prev => ({ ...prev, [id]: false })) })
  }

  const trigger = (
    <Tooltip label="成果日历" delayMs={500} disabled={wide}>
      <button
        ref={triggerRef}
        type="button"
        className={clsx(css.trigger, !wide && css.triggerRail, open && css.triggerActive)}
        aria-label="成果日历"
        aria-expanded={open}
        onClick={toggleTrigger}
      >
        <CalendarGlyph />
        {wide && <span className={css.triggerLabel}>成果日历</span>}
      </button>
    </Tooltip>
  )

  return (
    <>
      {trigger}
      {open && (
        <section ref={panelRef} className={css.panel} style={{ left: anchorLeft }}>
          <div className={css.calNav}>
            <span className={css.monthLabel}>{`${month.getFullYear()}年${month.getMonth() + 1}月`}</span>
            <button type="button" className={css.todayBtn} onClick={goToday}>今天</button>
            <button type="button" className={css.navBtn} aria-label="上个月" onClick={() => { shiftMonth(-1) }}>‹</button>
            <button type="button" className={css.navBtn} aria-label="下个月" onClick={() => { shiftMonth(1) }}>›</button>
          </div>
          <div className={css.weekRow}>
            {WEEKS.map(day => <div key={day} className={css.wd}>{day}</div>)}
          </div>
          <div className={css.grid}>
            {cells.map((cell) => {
              const isSelected = cell.key === selected
              const isToday = cell.key === todayKey
              // 正在查看其他日期时，今天的日格隐藏数字、只留圆圈标记。
              const viewingOther = selected !== null && selected !== todayKey
              const cls = clsx(
                css.cell,
                heatOf(cell.count),
                !cell.inMonth && css.dim,
                isToday && css.today,
                isSelected && css.selected,
              )
              return (
                <button
                  key={cell.key}
                  type="button"
                  className={cls}
                  onClick={() => { onCellClick(cell.key) }}
                  title={cell.inMonth ? `${cell.key}${cell.count > 0 ? ` · ${cell.count} 项成果` : ''}` : undefined}
                >
                  {isToday && (
                    <span className={css.todayMark}>{viewingOther ? '' : cell.day}</span>
                  )}
                  {isSelected && !isToday && <span className={css.dnum}>{cell.day}</span>}
                </button>
              )
            })}
          </div>
          <div className={css.legend} title="悬停日期可查看该日成果数量">
            <span>少</span>
            <span className={clsx(css.sw, css.l0)} />
            <span className={clsx(css.sw, css.l1)} />
            <span className={clsx(css.sw, css.l2)} />
            <span className={clsx(css.sw, css.l3)} />
            <span className={clsx(css.sw, css.l4)} />
            <span>多</span>
          </div>
        </section>
      )}
      {resultsOpen && selected !== null && selectedDate !== null && (
        <section ref={resultsRef} className={css.results} style={{ left: anchorLeft + CARD_WIDTH + CARD_GAP }}>
          <div className={css.detailHead}>
            <span className={css.dateBig}>{`${selectedDate.getMonth() + 1}月${selectedDate.getDate()}日`}</span>
            <span className={css.dateSub}>{weekday}</span>
            <button type="button" className={css.iconBtn} aria-label="收起" onClick={() => { setResultsOpen(false) }}>
              <svg className={css.xGlyph} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div className={css.detailFilters}>
            <span className={css.filtersLabel}>筛选</span>
            <div className={css.chips}>
              <button type="button" className={clsx(css.chip, wsFilter === 'all' && css.chipOn)} onClick={() => { setWsFilter('all') }}>全部</button>
              {workspaces.map(([cwd, label]) => (
                <button key={cwd} type="button" className={clsx(css.chip, wsFilter === cwd && css.chipOn)} onClick={() => { setWsFilter(cwd) }}>
                  {label}
                </button>
              ))}
            </div>
            <button type="button" className={clsx(css.toggle, includeSub && css.toggleOn)} onClick={() => { setIncludeSub(v => !v) }}>
              <span className={css.switch} />
              含子代理
            </button>
          </div>
          <div className={css.detailList}>
            {dayList.length === 0 && (
              <div className={css.empty}>
                这一天没有记录成果
                <br />
                （点击其他高亮日期查看）
              </div>
            )}
            {dayList.map((summary) => {
              const id = summary.id
              const isOpen = expanded[id] === true
              const artifacts = artifactMap[id]
              const loading = loadingMap[id] === true
              const fileCount = artifacts?.files.length ?? 0
              return (
                <div key={id} className={clsx(css.card, isOpen && css.cardOpen)}>
                  <button type="button" className={css.cardHead} onClick={() => { onToggleCard(id) }}>
                    <svg className={clsx(css.chev, isOpen && css.chevOpen)} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
                    <span className={css.title}>{summary.title ?? summary.displayTitle}</span>
                    {summary.cwd !== undefined && (
                      <span className={css.wsTag}>
                        {workspaces.find(([cwd]) => cwd === summary.cwd)?.[1] ?? summary.cwd}
                      </span>
                    )}
                    {artifacts !== undefined && <span className={css.fileBadge}>📄{fileCount}</span>}
                    <span className={css.time}>{timeLabel(summary.updatedAt)}</span>
                  </button>
                  {isOpen && (
                    <div className={css.cardBody}>
                      {loading && <div className={css.summary}>正在读取会话内容…</div>}
                      {!loading && artifacts === undefined && <div className={css.summary}>无法读取该会话的内容。</div>}
                      {!loading && artifacts !== undefined && (
                        <>
                          <div className={css.summary}>{artifacts.lastAssistantText ?? '（该会话没有留下文字总结）'}</div>
                          {fileCount > 0 && (
                            <>
                              <div className={css.filesLabel}>{`产出文件（${fileCount}）`}</div>
                              {artifacts.files.map(file => (
                                <div key={`${file.path}@${file.time}`} className={css.fileRow} title={file.path}>{file.path}</div>
                              ))}
                            </>
                          )}
                        </>
                      )}
                      <div className={css.cardActions}>
                        <button type="button" className={css.openBtn} onClick={() => { openSession(id) }}>打开会话</button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}
    </>
  )
}
