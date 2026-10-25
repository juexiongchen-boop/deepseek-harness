/**
 * Sidebar shell: column geometry only. Collapse is a slide plus crossfade:
 * content freezes at its expanded width (inline style) and fades out in place
 * while the sliding column (AppFrame grid tracks) clips it — nothing reflows
 * mid-slide. At settle the wide-only content unmounts and the four upper
 * controls enter the 56px rail from the same horizontal offset (one icon each,
 * same top-down order) on one fade that ends with the slide. The bottom-pinned
 * settings control only fades. The workspace/session browsing region below
 * the live clock is the `sidebar.workspaces` registrant's,
 * and the foot holds `sidebar.settings` plus `sidebar.footer.action`; the shell
 * hands them the wide flag (plus an expand request callback for the browser).
 *
 * The column also owns whether the scroll regions nested in it draw a
 * scrollbar at all: the shell tracks the pointer and rebinds ui-theme's
 * scrollbar indirection away while it is elsewhere, so a list the user is not
 * pointing at carries no bar.
 */
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  FishLogo,
  IconPanelLeftOutline16,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { SidebarRootComponentProps } from './contract/slots.ts'
import css from './SidebarRoot.module.css'

/** Wide-content unmount delay; matches the 150ms wide-content fade-out. */
const COLLAPSE_SETTLE_MS = 150

/**
 * Live clock text (HH:MM:SS) reticking on each second boundary. The first
 * timeout lands on the next whole second and each later one re-arms against
 * the actual clock, so the display neither drifts nor sits up to a second
 * stale the way a naive 1000ms interval would.
 */
function useClock(): { time: string; date: string } {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer: number | undefined
    const tick = (): void => {
      setNow(new Date())
      timer = window.setTimeout(tick, 1000 - (Date.now() % 1000))
    }
    timer = window.setTimeout(tick, 1000 - (Date.now() % 1000))
    return () => { window.clearTimeout(timer) }
  }, [])
  const pad = (n: number): string => String(n).padStart(2, '0')
  return {
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
    date: now.toLocaleDateString(undefined, {
      year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
    }),
  }
}

/**
 * How long the column's scrollbars stay drawn after the pointer leaves it.
 * The bar is a pointer affordance here, and hiding it on the leave event
 * itself makes it blink out while the pointer is only crossing the column's
 * edge — on the way to the conversation, or around a portalled menu.
 */
const SCROLLBAR_LINGER_MS = 2000

/**
 * Render the sidebar column shell.
 * @param props - composed slot props (runtime share + injected callbacks, contract/slots.ts).
 * @returns the sidebar element tree.
 */
export function SidebarRoot({
  collapsed,
  width,
  toggleSidebar,
  t,
  renderSlot,
}: SidebarRootComponentProps) {
  const clock = useClock()
  // The content column stays VISIBLE while the collapse animates (fading via
  // .fading .contentColumn), then hides at settle — it never unmounts, so the
  // todo board and workspace browser keep their state across the fold.
  const [settled, setSettled] = useState(collapsed)
  useEffect(() => {
    if (!collapsed) { setSettled(false); return }
    const timer = window.setTimeout(() => { setSettled(true) }, COLLAPSE_SETTLE_MS)
    return () => { window.clearTimeout(timer) }
  }, [collapsed])
  const wide = !collapsed || !settled

  // Freeze the content at its expanded width while it fades out (collapsed
  // && wide): the sliding column then clips it instead of reflowing it.
  const lastWideWidth = useRef(width)
  if (!collapsed) lastWideWidth.current = width

  // Scrollbars in the column follow the pointer (.quietBars rebinds them
  // away): drawn while it is inside, and for SCROLLBAR_LINGER_MS after it
  // leaves. A pointer that returns within that window cancels the pending
  // hide rather than restarting from a hidden bar.
  const column = useRef<HTMLDivElement>(null)
  const [pointerInside, setPointerInside] = useState(false)
  const lingerTimer = useRef<number | undefined>(undefined)
  const armLinger = (): void => {
    if (lingerTimer.current !== undefined) return
    lingerTimer.current = window.setTimeout(() => {
      lingerTimer.current = undefined
      setPointerInside(false)
    }, SCROLLBAR_LINGER_MS)
  }
  const cancelLinger = (): void => {
    window.clearTimeout(lingerTimer.current)
    lingerTimer.current = undefined
  }
  // Leaving is decided by the column's BOX, not by DOM containment, and only
  // while the bars are drawn. ui-settings renders its full-viewport panel as a
  // fixed-position DESCENDANT of this column, so a pointer moved onto that
  // panel — or onto the conversation once it closes — fires no `pointerleave`
  // here, and the bars would stay drawn over a column nobody is pointing at.
  // The element's own leave stays as the one signal geometry cannot give: a
  // pointer that leaves the window emits no further moves.
  useEffect(() => {
    if (!pointerInside) return
    const onMove = (event: PointerEvent): void => {
      const rect = column.current?.getBoundingClientRect()
      /* v8 ignore next -- the listener only exists while the column is mounted and revealed. */
      if (rect === undefined) return
      const inside = event.clientX >= rect.left && event.clientX < rect.right
        && event.clientY >= rect.top && event.clientY < rect.bottom
      if (inside) cancelLinger()
      else armLinger()
    }
    document.addEventListener('pointermove', onMove)
    return () => {
      document.removeEventListener('pointermove', onMove)
      cancelLinger()
    }
  }, [pointerInside])

  return (
    <div
      ref={column}
      className={clsx(
        css.root, !wide && css.collapsed,
        collapsed && wide && css.fading, !pointerInside && css.quietBars,
      )}
      style={wide ? { width: collapsed ? lastWideWidth.current : width } : undefined}
      onPointerEnter={() => {
        cancelLinger()
        setPointerInside(true)
      }}
      onPointerLeave={() => { armLinger() }}
    >
      {/* Icon rail: always mounted, in both column states. The workbench
          tool icons up top (each opens the occupant's own floating panel),
          a spacer, then the footer actions and settings seat pinned to the
          bottom. The settings/footer seats always receive wide:false — they
          live in the rail permanently, so they always render their icon
          form. The expand toggle only guests at the rail top while the
          content column is folded (its home is the clock row). */}
      <div className={css.railColumn}>
        {!wide && (
          <Tooltip label={t('toggle.open')} delayMs={500}>
            <button
              type="button"
              className={clsx(css.iconButton, css.toggle)}
              aria-label={t('toggle.open')}
              onClick={() => { toggleSidebar() }}
            >
              {/* Resting state is the whale mark; hovering swaps in the
                  panel icon (the expand affordance). */}
              <FishLogo className={css.railFish} size={24} />
              <IconPanelLeftOutline16 className={css.panelIcon} size={18} />
            </button>
          </Tooltip>
        )}
        <div className={css.workbenchRail}>
          {renderSlot('sidebar.workbench', { wide, variant: 'rail' })}
        </div>
        <div className={css.railSpacer} />
        <div className={css.railFoot}>
          {renderSlot('sidebar.footer.action', { wide: false })}
          {renderSlot('sidebar.settings', { wide: false })}
        </div>
      </div>

      {/* Content column: live clock, todo board, workspace browser. Hidden
          (display:none, never unmounted) once the collapse settles, so the
          regions keep their scroll/data state across the fold; the collapse
          crossfade runs on this column's opacity. */}
      <div className={clsx(css.contentColumn, !wide && css.contentHidden)}>
        <div className={css.logoRow}>
          <div className={css.clock} aria-label={clock.time}>
            <span className={css.clockTime}>{clock.time}</span>
            <span className={css.clockDate}>{clock.date}</span>
          </div>
          {/* The fold toggle lives beside the clock: it folds THIS column
              (todo + workspace browser), leaving the icon rail in place. */}
          <Tooltip label={t('toggle.collapse')} delayMs={500}>
            <button
              type="button"
              className={clsx(css.iconButton, css.toggle)}
              aria-label={t('toggle.collapse')}
              onClick={() => { toggleSidebar() }}
            >
              <IconPanelLeftOutline16 className={css.panelIcon} size={16} />
            </button>
          </Tooltip>
        </div>

        {/* Todo board: a capped-height section between the clock and the
            workspace browser; the occupant (ui-todo) owns the whole section —
            header, scrollable list, add input — so an unoccupied seat renders
            nothing at all. */}
        {renderSlot('sidebar.todo', { wide })}

        {/* The browsing region fills the content column below the todo
            board; the shell hands it the live wide flag. */}
        <div className={css.regionArea}>
          {renderSlot('sidebar.workspaces', {
            wide,
            expandSidebar: () => { if (collapsed) toggleSidebar() },
          })}
        </div>
      </div>
    </div>
  )
}
