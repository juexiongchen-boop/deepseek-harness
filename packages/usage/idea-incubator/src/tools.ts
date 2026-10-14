/**
 * Model-facing incubator tools: `incubator_pick` claims one pooled todo and
 * returns its text plus every accumulated thought; `incubator_submit_proposal`
 * writes the drafted proposal back and moves the todo to 待确认.
 *
 * Both tools talk DIRECTLY to the global board file (`<dsh-home>/todo-board.db`
 * by default) through node:sqlite, so they work in a background session with
 * no browser connected and never depend on the calling session's cwd.
 * @module @deepseek-ai/dsh-idea-incubator/tools
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { claimIdea, openBoard, submitProposal } from './store.ts'

/**
 * Called after a successful proposal write-back so the host can broadcast
 * `todoBoard/changed` (kind 'proposal') to clients. Bound by the plugin to a
 * root-context emit; tests may pass a capture closure.
 */
export type ProposalSubmittedHook = (todoId: string) => void

/** Registry-ready definitions for both incubator tools, bound to one board file. */
export function createIncubatorTools(
  dbPath: string,
  onProposalSubmitted?: ProposalSubmittedHook,
): Array<ReturnType<typeof defineTool>> {
  return [
    defineTool({
      name: 'incubator_pick',
      description:
        'Claim one todo from the idea pool for incubation. Picks the todo with the most '
        + 'accumulated thoughts (ties: oldest first), marks it 孵化中 so no other pass can '
        + 'claim it, and returns its full text plus every accumulated thought (user notes '
        + 'and past rejection feedback). Pass `todoId` to claim a specific pooled todo. '
        + 'Returns `claimed: false` when the pool is empty. After drafting the proposal, '
        + 'write it back with incubator_submit_proposal.',
      parameters: {
        todoId: {
          type: 'string',
          description: 'Optional id of a specific pooled todo to claim; omit to claim the best candidate.',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            claimed: { type: 'boolean', required: true },
            todoId: { type: 'string' },
            text: { type: 'string' },
            thoughts: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  text: { type: 'string', required: true },
                  source: { type: 'string', required: true },
                  createdAt: { type: 'integer', required: true },
                },
              },
            },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: value.claimed
            ? `Claimed todo ${value.todoId ?? ''} for incubation (${value.thoughts?.length ?? 0} thoughts).`
            : 'Idea pool is empty; nothing to incubate.',
        }],
      },
      execute(args) {
        const db = openBoard(dbPath)
        try {
          const idea = claimIdea(db, args.todoId === '' ? undefined : args.todoId)
          if (idea === undefined) return Promise.resolve({ claimed: false })
          return Promise.resolve({
            claimed: true,
            todoId: idea.todoId,
            text: idea.text,
            thoughts: idea.thoughts,
          })
        } finally {
          db.close()
        }
      },
      presentCall: args => ({
        card: 'generic',
        title: 'Claim idea for incubation',
        kind: 'other',
        rawInput: args.todoId ?? '(best candidate)',
      }),
    }),
    defineTool({
      name: 'incubator_submit_proposal',
      description:
        'Write back the drafted proposal for a todo currently being incubated (孵化中). '
        + 'Stores requirement/plan/risks as a 待确认 proposal the operator will confirm or '
        + 'reject, and moves the todo out of the pool. Call exactly once per incubation, '
        + 'after the analysis is complete. NEVER implement anything — proposal only.',
      parameters: {
        todoId: { type: 'string', required: true, description: 'The claimed todo id (from incubator_pick or the incubation task prompt).' },
        requirement: { type: 'string', required: true, description: '需求理解：这条待办要做什么、边界是什么。' },
        plan: { type: 'string', required: true, description: '方案：分步骤的实施建议（只到方案层，不写代码）。' },
        risks: { type: 'string', required: true, description: '风险与待定项；没有就写「无」。' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            proposalId: { type: 'string', required: true },
            todoId: { type: 'string', required: true },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: `Proposal ${value.proposalId} stored for todo ${value.todoId}; awaiting operator confirmation.`,
        }],
      },
      execute(args) {
        const db = openBoard(dbPath)
        try {
          const proposalId = submitProposal(db, {
            todoId: args.todoId,
            requirement: args.requirement,
            plan: args.plan,
            risks: args.risks,
          })
          // 后台出方案这一刻是面板最需要实时感知的节点：写库成功后立刻广播。
          onProposalSubmitted?.(args.todoId)
          return Promise.resolve({ proposalId, todoId: args.todoId })
        } finally {
          db.close()
        }
      },
      presentCall: args => ({
        card: 'generic',
        title: 'Submit incubation proposal',
        kind: 'other',
        rawInput: { todoId: args.todoId, requirement: args.requirement },
      }),
    }),
  ]
}
