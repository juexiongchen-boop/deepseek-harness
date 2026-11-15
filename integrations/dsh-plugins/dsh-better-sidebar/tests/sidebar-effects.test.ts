// @vitest-environment jsdom

import { Fragment, act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context, SidebarJobView, SidebarSessionList } from '../src/context-types.ts'
import { SIDEBAR_PREFS_DEFAULTS, type SidebarPrefs } from '../src/prefs-shared.ts'
import { createSidebarStore, type SidebarStore } from '../src/client/state.ts'

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  IconCloseFill14: () => null,
  Tooltip: ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children),
}))
vi.mock('../src/client/split-pane.tsx', () => ({ Workbench: () => null }))
vi.mock('../src/client/OrphanedTab.tsx', () => ({ OrphanedTab: () => null }))
vi.mock('../src/client/RenderBoundary.tsx', () => ({
  RenderBoundary: ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children),
}))
vi.mock('../src/client/conversation-draft.ts', () => ({ appendToDraft: vi.fn() }))
vi.mock('../src/client/api.ts', () => ({
  api: { sessionCwd: vi.fn(), agentPtyClose: vi.fn(), ptyClose: vi.fn() },
}))

import { Sidebar } from '../src/client/Sidebar.tsx'

const SESSION_ID = 'session-a'

interface SessionFeed {
  list: {
    getSnapshot: () => SidebarSessionList
    subscribe: (listener: () => void) => () => void
  }
  publish: (next: SidebarSessionList) => void
  snapshot: () => SidebarSessionList
}

function createSessionFeed(): SessionFeed {
  let snapshot: SidebarSessionList = {
    current: SESSION_ID,
    byId: {
      [SESSION_ID]: { id: SESSION_ID, displayTitle: 'Session A', cwd: '/workspace' },
    },
    jobsBySession: {},
  }
  const listeners = new Set<() => void>()
  return {
    list: {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    publish: (next) => {
      snapshot = next
      for (const listener of [...listeners]) listener()
    },
    snapshot: () => snapshot,
  }
}

class SilentWebSocket {
  onmessage: ((event: MessageEvent) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {}
  close(): void {}
}

interface MountedSidebar {
  store: SidebarStore
  feed: SessionFeed
  openTab: ReturnType<typeof vi.fn>
}

const mounted: Array<{ root: Root; container: HTMLElement }> = []

async function mountSidebar(prefOverrides: Partial<SidebarPrefs> = {}): Promise<MountedSidebar> {
  const store = createSidebarStore()
  store.setPrefs({ ...SIDEBAR_PREFS_DEFAULTS, ...prefOverrides })
  store.setSession(SESSION_ID)
  const feed = createSessionFeed()
  const openTab = vi.fn()
  const ctx = {
    locale: {
      subscribe: () => () => {},
      getSnapshot: () => ({ active: 'en' }),
    },
    sessions: { list: feed.list },
    betterSidebar: { getTabs: () => [], isTabEnabled: () => true, openTab },
  } as unknown as Context

  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted.push({ root, container })
  await act(async () => {
    root.render(createElement(Sidebar, { ctx, store }))
  })
  return { store, feed, openTab }
}

function publishSubagent(feed: SessionFeed): void {
  const previous = feed.snapshot()
  act(() => {
    feed.publish({
      ...previous,
      byId: {
        ...previous.byId,
        child: {
          id: 'child',
          displayTitle: 'Child',
          origin: 'subagent',
          parentId: SESSION_ID,
        },
      },
    })
  })
}

function publishJob(feed: SessionFeed): void {
  const previous = feed.snapshot()
  const job: SidebarJobView = {
    id: 'pwsh-1',
    kind: 'pwsh',
    label: 'Test job',
    status: 'running',
    startedAt: 1,
  }
  act(() => {
    feed.publish({ ...previous, jobsBySession: { [SESSION_ID]: [job] } })
  })
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('WebSocket', SilentWebSocket)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(async () => {
  for (const item of mounted.splice(0)) {
    await act(async () => { item.root.unmount() })
    item.container.remove()
  }
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Sidebar automatic-open effects', () => {
  it('does not expand or open the Subagent page for a new subagent by default', async () => {
    const { store, feed, openTab } = await mountSidebar()
    expect(store.getSnapshot().state?.panelOpen).toBe(false)
    publishSubagent(feed)
    expect(store.getSnapshot().state?.panelOpen).toBe(false)
    expect(openTab).not.toHaveBeenCalled()
  })

  it('retains subagent auto-open when autoOpenSubagent is explicitly true', async () => {
    const { store, feed, openTab } = await mountSidebar({ autoOpenSubagent: true })
    publishSubagent(feed)
    expect(store.getSnapshot().state?.panelOpen).toBe(true)
    expect(openTab).toHaveBeenCalledOnce()
    expect(openTab).toHaveBeenCalledWith(expect.objectContaining({ type: 'subagent' }))
  })

  it('does not expand or open the Jobs page for a new background job by default', async () => {
    const { store, feed, openTab } = await mountSidebar()
    expect(store.getSnapshot().state?.panelOpen).toBe(false)
    publishJob(feed)
    expect(store.getSnapshot().state?.panelOpen).toBe(false)
    expect(openTab).not.toHaveBeenCalled()
  })

  it('retains background-job auto-open when autoOpenJobs is explicitly true', async () => {
    const { store, feed, openTab } = await mountSidebar({ autoOpenJobs: true })
    publishJob(feed)
    expect(store.getSnapshot().state?.panelOpen).toBe(true)
    expect(openTab).toHaveBeenCalledOnce()
    expect(openTab).toHaveBeenCalledWith(expect.objectContaining({ type: 'subagent' }))
  })
})
