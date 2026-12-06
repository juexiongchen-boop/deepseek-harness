// @vitest-environment jsdom
/** RecoveryDock: single-card status, lazy details, epoch-bound acknowledgement, diagnostics, and registration. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-web-react'
import {
  createSnapshotStore, EMPTY_CHAT_SNAPSHOT, EMPTY_CONVERSATION_VIEWS,
} from '@deepseek-ai/dsh-client-runtime/client'
import type {
  ConversationSnapshot, SessionId, SessionRecoverySnapshot,
} from '@deepseek-ai/dsh-client-runtime/client'
import type { SessionEvent } from '@deepseek-ai/dsh-client-connection/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { InputState } from '../src/client/input/contract.ts'
import { zh } from '../src/client/locales.ts'
import {
  RecoveryDock, recoveryDockEntry, type RecoveryDockInjected, type RecoveryDockProps,
} from '../src/client/recovery/RecoveryDock.tsx'

const SID = 'recovery-ui' as SessionId
const INPUT_STATE: InputState = { draft: '', imageIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
const t = makeTranslate(zh, commonZh)

function recovery(over: Partial<SessionRecoverySnapshot> = {}): SessionRecoverySnapshot {
  return {
    epoch: 4, state: 'detected', attempt: 1, pendingCount: 2,
    currentStep: '停止旧写路径', revision: 'rev-4', ...over,
  }
}

function snapshotOf(value: SessionRecoverySnapshot | null): ConversationSnapshot {
  return {
    sessionId: SID, views: EMPTY_CONVERSATION_VIEWS, chat: EMPTY_CHAT_SNAPSHOT,
    nodes: [], turnTimings: new Map(), turnEnds: new Map(), partial: null, runningCalls: [],
    pending: [], queue: [], running: false, composerPhase: 'active', removed: false,
    recovery: value, openState: 'open', openError: null, hasMore: false, loadingOlder: false,
    promptError: null, blank: false, subagent: null, lastAgentError: null,
  }
}

const RETAINED_EVENT = {
  type: 'user/message', seq: 8, time: 100,
  data: { message: { content: [{ type: 'text', text: '保留正文' }] } },
} as SessionEvent

function bench(value: SessionRecoverySnapshot | null, over: {
  loadDetails?: RecoveryDockInjected['loadDetails']
  acknowledge?: RecoveryDockInjected['acknowledge']
} = {}) {
  const session = createSnapshotStore(snapshotOf(value))
  const loadDetails = vi.fn<RecoveryDockInjected['loadDetails']>(async () => ({
    ok: true, value: { events: [RETAINED_EVENT] },
  }))
  const acknowledge = vi.fn<RecoveryDockInjected['acknowledge']>(async () => ({
    ok: true, value: { acknowledged: true },
  }))
  const props: RecoveryDockProps = {
    sessionId: SID,
    useSession: bindSnapshotSelector(session),
    useSessions: (() => { throw new Error('unused') }) as never,
    useWorkspaces: (() => { throw new Error('unused') }) as never,
    useProjection: (() => undefined) as never,
    useInput: (() => INPUT_STATE) as never,
    inputActions: { setDraft: () => {}, submit: () => {}, addImages: () => true, removeImage: () => {}, pruneImages: () => {} },
    session: session.getSnapshot(),
    input: INPUT_STATE,
    loadDetails: over.loadDetails ?? loadDetails,
    acknowledge: over.acknowledge ?? acknowledge,
    t,
  }
  const view = render(<RecoveryDock {...props} />)
  return { view, props, loadDetails, acknowledge, session }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('RecoveryDock', () => {
  it('renders nothing without recovery and never reads event bodies', () => {
    const { view, props } = bench(null)
    expect(view.container.innerHTML).toBe('')
    expect(props.loadDetails).not.toHaveBeenCalled()
    expect(props.acknowledge).not.toHaveBeenCalled()
  })

  it('shows one status card and loads details only after a keyboard-reachable gesture', async () => {
    const { view, props } = bench(recovery())
    expect(view.getByRole('heading', { name: '检测到写入游标过期' })).toBeTruthy()
    expect(view.getByText('当前一步：停止旧写路径')).toBeTruthy()
    expect(view.getByText('自动尝试 1 次')).toBeTruthy()
    expect(view.getByText('待核对事件 2 条')).toBeTruthy()
    expect(view.queryByText('user/message')).toBeNull()
    expect(props.loadDetails).not.toHaveBeenCalled()

    const details = view.getByRole('button', { name: '查看恢复详情' })
    details.focus()
    expect(document.activeElement).toBe(details)
    fireEvent.click(details)
    await waitFor(() => {
      expect(props.loadDetails).toHaveBeenCalledWith({ sessionId: SID, epoch: 4 })
    })
    expect(await view.findByText('user/message')).toBeTruthy()
    expect(view.getByText(/保留正文/)).toBeTruthy()
    expect(details.getAttribute('aria-expanded')).toBe('true')

    fireEvent.click(details)
    expect(view.queryByText('user/message')).toBeNull()
  })

  it('acknowledges review with the exact epoch and waits for Host ready instead of inventing it', async () => {
    const { view, props } = bench(recovery({ state: 'review', currentStep: '核对旧尾部' }))
    expect(props.loadDetails).not.toHaveBeenCalled()
    const button = view.getByRole('button', { name: '知悉旧尾部未恢复，继续' })
    fireEvent.click(button)
    await waitFor(() => {
      expect(props.acknowledge).toHaveBeenCalledWith({ sessionId: SID, epoch: 4 })
    })
    expect(await view.findByText('已确认，等待会话进入已恢复状态。')).toBeTruthy()
    expect(view.getByRole('heading', { name: '历史已恢复，请核对旧尾部' })).toBeTruthy()
    expect(button).toHaveProperty('disabled', true)
    expect(props.loadDetails).not.toHaveBeenCalled()
  })

  it('surfaces acknowledge failure without changing recovery state', async () => {
    const acknowledge = vi.fn<RecoveryDockInjected['acknowledge']>(async () => ({
      ok: false,
      error: { code: 'session-recovery-conflict', message: '旧 epoch 已失效', details: { sessionId: SID } },
    }))
    const { view } = bench(recovery({ state: 'review' }), { acknowledge })
    fireEvent.click(view.getByRole('button', { name: '知悉旧尾部未恢复，继续' }))
    expect(await view.findByRole('alert')).toHaveProperty('textContent', '旧 epoch 已失效')
    expect(view.getByRole('heading', { name: '历史已恢复，请核对旧尾部' })).toBeTruthy()
  })

  it('keeps manual diagnostics actionable with code, revision, and copy feedback', async () => {
    const writeText = vi.fn(async (_text: string) => undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { view } = bench(recovery({
      state: 'manual', currentStep: '核对持有者诊断', diagnosticCode: 'FOREIGN_ALIVE', revision: 'rev-manual',
    }))
    const copy = view.getByRole('button', { name: '复制诊断' })
    fireEvent.click(copy)
    await waitFor(() => { expect(writeText).toHaveBeenCalledOnce() })
    expect(writeText.mock.calls[0]?.[0]).toContain('FOREIGN_ALIVE')
    expect(writeText.mock.calls[0]?.[0]).toContain('rev-manual')
    expect(view.getByRole('button', { name: '已复制' })).toBeTruthy()

    fireEvent.click(view.getByRole('button', { name: '查看恢复详情' }))
    expect(await view.findByText('FOREIGN_ALIVE')).toBeTruthy()
    expect(view.getByText('rev-manual')).toBeTruthy()
  })

  it('offers selectable diagnostic text when the clipboard is unavailable', async () => {
    vi.stubGlobal('navigator', {})
    const { view } = bench(recovery({ state: 'manual', diagnosticCode: 'OWNER_UNKNOWN' }))
    fireEvent.click(view.getByRole('button', { name: '复制诊断' }))
    const fallback = await view.findByLabelText('可选中的诊断文本')
    expect(fallback).toHaveProperty('value', expect.stringContaining('OWNER_UNKNOWN'))
    expect(document.activeElement).toBe(fallback)
  })

  it('registers at input-dock order 15 and unwraps both unary responses', async () => {
    expect(recoveryDockEntry.name).toBe('conversation-recovery-dock')
    expect(recoveryDockEntry.inject).toEqual(['slots', 'conversation', 'sessions'])
    const register = vi.fn((_options: unknown, _component: unknown) => () => undefined)
    const inject = vi.fn((_name: string, callback: () => () => void) => callback())
    const recoveryDetails = vi.fn(async () => ({ ok: true as const, value: { events: [RETAINED_EVENT] } }))
    const recoveryAcknowledge = vi.fn(async () => ({ ok: true as const, value: { acknowledged: true as const } }))
    recoveryDockEntry.apply({
      slots: { inject, register },
      sessions: { scope: () => ({ get: () => ({ recoveryDetails, recoveryAcknowledge }) }) },
    } as never)
    expect(inject).toHaveBeenCalledWith('conversation.input.dock', expect.any(Function))
    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'conversation.input.dock', id: 'recovery', order: 15 }),
      RecoveryDock,
    )
    const registration = register.mock.calls[0]?.[0] as { inject: (sessionId: SessionId) => RecoveryDockInjected }
    const face = registration.inject(SID)
    await expect(face.loadDetails({ sessionId: SID, epoch: 4 })).resolves.toEqual({
      ok: true, value: { events: [RETAINED_EVENT] },
    })
    await expect(face.acknowledge({ sessionId: SID, epoch: 4 })).resolves.toEqual({
      ok: true, value: { acknowledged: true },
    })
    expect(recoveryDetails).toHaveBeenCalledWith(4)
    expect(recoveryAcknowledge).toHaveBeenCalledWith(4)
  })
})
