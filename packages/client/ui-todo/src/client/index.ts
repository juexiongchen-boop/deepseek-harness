/**
 * 待办事项 plugin, browser half: fills the sidebar shell's `sidebar.todo`
 * seat (a fixed-height section between the workbench and the workspace
 * browser, sibling of both). Data lives in the host todoBoard Remote's
 * GLOBAL SQLite store (~/.dsh/todo-board.db) — the same list in every
 * workspace. The current session's cwd (when any) is forwarded only as a
 * legacy per-workspace migration hint.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the ui-sidebar SlotMap merge ('sidebar.todo').
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: pulls the ui-conversation SlotMap merge ('conversation.input.dock').
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the ui-layout SlotMap merge ('shell.overlay').
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the `ctx.remote` Context merge.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the generated todoBoard Remote namespace merge.
import type {} from '@deepseek-ai/dsh-todo-board/remote'
import type { TodoItem } from '@deepseek-ai/dsh-todo-board/types'
import type { FocusStripRegistrationInjected, TodoBoardRegistrationInjected, TodoCardsRegistrationInjected } from './contract.ts'
import { TodoBoard } from './TodoBoard.tsx'
import { FocusStrip } from './FocusStrip.tsx'
import { TodoCards } from './cards/TodoCards.tsx'
import { en, zh, type TodoKey } from './locales.ts'

export type {
  FocusStripHooks,
  FocusStripInjected,
  FocusStripRegistrationInjected,
  TodoBoardHooks,
  TodoBoardInjected,
  TodoBoardRegistrationInjected,
  TodoCardsHooks,
  TodoCardsInjected,
  TodoCardsRegistrationInjected,
} from './contract.ts'
export type { TodoKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The todo-board section copy. */
    todo: TodoKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'todo'

/** Required services: the slot registry, the sessions runtime, the Remote carrier, the todoBoard namespace, and copy. */
export const inject = ['slots', 'sessions', 'remote', 'remote.todoBoard', 'locale']

/**
 * Derive the CURRENT session's cwd as a {@link HostObservable}. It switches
 * whenever the selection (or its cwd) changes, and reads `undefined` while no
 * session is current or the session has no cwd.
 * @param ctx - client root context.
 */
function currentCwd(ctx: ClientContext): HostObservable<string | undefined> {
  const listeners = new Set<() => void>()

  const read = (): string | undefined => {
    const list = ctx.sessions.list.getSnapshot()
    const id = list.current
    if (id === undefined) return undefined
    return list.byId[id]?.cwd
  }

  let snapshot = read()
  ctx.sessions.list.subscribe(() => {
    const next = read()
    if (next === snapshot) return
    snapshot = next
    for (const listener of [...listeners]) listener()
  })

  return {
    getSnapshot: () => snapshot,
    subscribe: (fn: () => void): (() => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
  }
}

/**
 * Change counter fed by the host's `todoBoard/changed` broadcast (the
 * payload type and Events declaration come from
 * `@deepseek-ai/dsh-todo-board/types`, the forwarded-event allowlist entry
 * from api-remotes): every event — and every connection reset, which may
 * have skipped events while the socket was down — bumps the counter, and
 * the section reloads the ideas list. A background incubation result
 * therefore surfaces without a manual refresh.
 * @param ctx - client root context.
 */
function boardChangeVersion(ctx: ClientContext): HostObservable<number> {
  const listeners = new Set<() => void>()
  let snapshot = 0
  const bump = (): void => {
    snapshot += 1
    for (const listener of [...listeners]) listener()
  }

  // The effect scope owns the dispose `$on` hands back (plugin teardown
  // unsubscribes).
  ctx.effect(
    () => ctx.remote.$on('todoBoard/changed', bump),
    'ui-todo: todoBoard/changed subscription',
  )
  ctx.on('connection/reset', bump)

  return {
    getSnapshot: () => snapshot,
    subscribe: (fn: () => void): (() => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
  }
}

/**
 * Client plugin body: register the todo-board section once the sidebar shell
 * has declared the seat.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-todo: dictionaries')

  const cwd = currentCwd(ctx)
  const boardVersion = boardChangeVersion(ctx)
  const remote = ctx.remote.todoBoard

  ctx.slots.inject('sidebar.todo', () => ctx.slots.register({
    name: 'sidebar.todo',
    locale: NS,
    inject: (): TodoBoardRegistrationInjected => ({
      hooks: { cwd, boardVersion },
      listIdeas: async (dir) => {
        const carried = await remote.listIdeas(dir !== undefined ? { cwd: dir } : {})
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value.ideas
      },
      listBoard: async (dir) => {
        const carried = await remote.list(dir !== undefined ? { cwd: dir } : {})
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value.items
      },
      add: async (dir, text, category): Promise<TodoItem> => {
        const carried = await remote.add(
          dir !== undefined
            ? (category !== undefined ? { cwd: dir, text, category } : { cwd: dir, text })
            : (category !== undefined ? { text, category } : { text }),
        )
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value.item
      },
      toggle: async (dir, id): Promise<TodoItem> => {
        const carried = await remote.toggle(dir !== undefined ? { cwd: dir, id } : { id })
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value.item
      },
      setFocus: async (dir, id, focused) => {
        const carried = await remote.setFocus(dir !== undefined ? { cwd: dir, id, focused } : { id, focused })
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value
      },
      edit: async (dir, id, text): Promise<TodoItem> => {
        const carried = await remote.edit(dir !== undefined ? { cwd: dir, id, text } : { id, text })
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value.item
      },
      remove: async (dir, id): Promise<void> => {
        const carried = await remote.remove(dir !== undefined ? { cwd: dir, id } : { id })
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
      },
      clearDone: async (dir): Promise<void> => {
        const carried = await remote.clearDone(dir !== undefined ? { cwd: dir } : {})
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
      },
      addThought: async (dir, todoId, text) => {
        const carried = await remote.addThought(dir !== undefined ? { cwd: dir, todoId, text } : { todoId, text })
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value.thought
      },
      confirmProposal: async (dir, proposalId) => {
        const carried = await remote.confirmProposal(dir !== undefined ? { cwd: dir, proposalId } : { proposalId })
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value.proposal
      },
      rejectProposal: async (dir, proposalId, reason) => {
        const carried = await remote.rejectProposal(dir !== undefined ? { cwd: dir, proposalId, reason } : { proposalId, reason })
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value
      },
      requestIncubate: async (dir, id): Promise<void> => {
        const carried = await remote.requestIncubate(
          dir !== undefined
            ? (id !== undefined ? { cwd: dir, id } : { cwd: dir })
            : (id !== undefined ? { id } : {}),
        )
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
      },
    }),
  }, TodoBoard))

  // 聚焦细条：composer 卡片上方独占一行（'conversation.input.dock' 的文档语义正是
  // 「需要自己一行的内容，如 todo strip」）。纯展示今日聚焦 + 快速记录，不做聚焦操作。
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'todo-focus-strip',
    order: -10,
    locale: NS,
    inject: (): FocusStripRegistrationInjected => ({
      hooks: { boardVersion },
      list: async () => {
        const carried = await remote.list({})
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value.items
      },
      add: async (text) => {
        const carried = await remote.add({ text })
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value.item
      },
    }),
  }, FocusStrip))

  // 三张卡（晨间/收尾/周报）挂在 frame 级浮层座位：'shell.overlay' 是 list 座位、
  // 默认点击穿透，卡片自己的遮罩再把指针事件接回来。小助手通过 window 事件
  // 'todoBoard/open-card' 打开完整卡（M5b），应用内入口走同一条路。
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'todo-cards',
    locale: NS,
    inject: (): TodoCardsRegistrationInjected => ({
      hooks: { boardVersion },
      morningCard: async () => {
        const carried = await remote.morningCard({})
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value
      },
      eveningCard: async () => {
        const carried = await remote.eveningCard({})
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value
      },
      weeklyReport: async (weekOffset) => {
        const carried = await remote.weeklyReport(weekOffset !== undefined ? { weekOffset } : {})
        if (!carried.ok) throw new Error(carried.error.message)
        if (!carried.value.ok) throw new Error(carried.value.error.message)
        return carried.value.value
      },
      actions: {
        add: async (text, category) => {
          const carried = await remote.add(category !== undefined ? { text, category } : { text })
          if (!carried.ok) throw new Error(carried.error.message)
          if (!carried.value.ok) throw new Error(carried.value.error.message)
          return carried.value.value.item
        },
        toggle: async (id) => {
          const carried = await remote.toggle({ id })
          if (!carried.ok) throw new Error(carried.error.message)
          if (!carried.value.ok) throw new Error(carried.value.error.message)
          return carried.value.value.item
        },
        setFocus: async (id, focused) => {
          const carried = await remote.setFocus({ id, focused })
          if (!carried.ok) throw new Error(carried.error.message)
          if (!carried.value.ok) throw new Error(carried.value.error.message)
          return carried.value.value
        },
        addHarvest: async (todoId, text) => {
          const carried = await remote.addHarvest({ todoId, text })
          if (!carried.ok) throw new Error(carried.error.message)
          if (!carried.value.ok) throw new Error(carried.value.error.message)
        },
        rollover: async (id, action) => {
          const carried = await remote.rollover({ id, action })
          if (!carried.ok) throw new Error(carried.error.message)
          if (!carried.value.ok) throw new Error(carried.value.error.message)
        },
        dismissDueBanner: async () => {
          const carried = await remote.dismissDueBanner({})
          if (!carried.ok) throw new Error(carried.error.message)
          if (!carried.value.ok) throw new Error(carried.value.error.message)
        },
      },
    }),
  }, TodoCards))
}
