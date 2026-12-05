/**
 * 想法孵化器扩展冒烟：直接驱动 TodoBoardService 的 5 个新 Remote 方法。
 * 覆盖：addThought / listIdeas / confirmProposal / rejectProposal（打回→意见沉淀为
 * rejection 想法+退回待孵化）/ requestIncubate（校验+发事件）/ remove 级联删除。
 * 用法：node --no-warnings tests/incubator-methods.smoke.mjs
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { Context } = await import('@deepseek-ai/cordis')
const { TodoBoardService } = await import('@deepseek-ai/dsh-todo-board')

let failed = 0
const check = (name, cond) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); if (!cond) failed = 1 }

const dir = mkdtempSync(join(tmpdir(), 'todo-incubator-'))
const ctx = new Context()
const svc = new TodoBoardService(ctx, { dbPath: join(dir, 'board.db') })

// 变更广播捕获：契约形状 { kind: 'todo'|'thought'|'proposal'|'status', todoId, at }
const broadcasts = []
ctx.on('todoBoard/changed', (payload) => { broadcasts.push(payload) })

const a = await svc.add({ text: '做一个关卡编辑器' })
const id = a.value.item.id
check('broadcast: todo kind on add', broadcasts.length === 1 && broadcasts[0].kind === 'todo' && broadcasts[0].todoId === id && typeof broadcasts[0].at === 'number')

// addThought
const empty = await svc.addThought({ todoId: id, text: '   ' })
check('addThought rejects empty text', !empty.ok && empty.error.code === 'invalid')
const badTodo = await svc.addThought({ todoId: 'nope', text: 'x' })
check('addThought rejects unknown todo', !badTodo.ok)
const t1 = await svc.addThought({ todoId: id, text: ' 支持撤销重做 ' })
check('addThought trims and stores', t1.ok && t1.value.thought.text === '支持撤销重做' && t1.value.thought.source === 'user')
check('broadcast: thought kind with payload shape',
  broadcasts.length === 2 && broadcasts[1].kind === 'thought' && broadcasts[1].todoId === id && typeof broadcasts[1].at === 'number')

// listIdeas: default status pending, thought attached, no pending proposal
const ideas1 = await svc.listIdeas({})
const idea1 = ideas1.value.ideas.find(i => i.id === id)
check('listIdeas shows pending + thought', idea1?.incubationStatus === 'pending' && idea1.thoughtCount === 1 && idea1.pendingProposal === undefined)

// requestIncubate: emits the signal for a pickable todo; refuses done/unknown
let signaled = undefined
ctx.on('idea-incubator/requested', (payload) => { signaled = payload.todoId })
const req1 = await svc.requestIncubate({ id })
check('requestIncubate signals the todo', req1.ok && req1.value.todoId === id && signaled === id)
const reqBad = await svc.requestIncubate({ id: 'nope' })
check('requestIncubate refuses unknown todo', !reqBad.ok && reqBad.error.code === 'invalid')
const reqPool = await svc.requestIncubate({})
check('requestIncubate pool pick works', reqPool.ok && reqPool.value.todoId === id)

// 模拟孵化器写回一条待确认方案（真实写回走 idea-incubator 的 submitProposal，这里直接落库）
const { DatabaseSync } = await import('node:sqlite')
const raw = new DatabaseSync(join(dir, 'board.db'))
raw.prepare(
  `INSERT INTO proposals (id, todo_id, requirement, plan, risks, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
).run('p1', id, '需求', '方案', '风险', Date.now())
raw.close()

const ideas2 = await svc.listIdeas({})
check('listIdeas surfaces pending proposal', ideas2.value.ideas.find(i => i.id === id)?.pendingProposal?.id === 'p1')

// rejectProposal: 打回 → 意见成为 rejection 想法，todo 退回待孵化
const rejBad = await svc.rejectProposal({ proposalId: 'p1', reason: '  ' })
check('rejectProposal rejects empty reason', !rejBad.ok)
const rej = await svc.rejectProposal({ proposalId: 'p1', reason: '方案太重，先做最小闭环' })
check('rejectProposal succeeds', rej.ok && rej.value.proposal.status === 'rejected' && rej.value.thought.source === 'rejection')
check('broadcast: status kind after rejection', broadcasts.length === 3 && broadcasts[2].kind === 'status' && broadcasts[2].todoId === id)
const ideas3 = await svc.listIdeas({})
const idea3 = ideas3.value.ideas.find(i => i.id === id)
check('todo back to pending with rejection thought', idea3?.incubationStatus === 'pending' && idea3.thoughtCount === 2 && idea3.thoughts[1].source === 'rejection')
check('no pending proposal after rejection', idea3?.pendingProposal === undefined)
const rejAgain = await svc.rejectProposal({ proposalId: 'p1', reason: 'again' })
check('double rejection refused', !rejAgain.ok)

// confirmProposal: 再来一条方案并确认
const raw2 = new DatabaseSync(join(dir, 'board.db'))
raw2.prepare(
  `INSERT INTO proposals (id, todo_id, requirement, plan, risks, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
).run('p2', id, '需求v2', '方案v2', '无', Date.now())
raw2.close()
const conf = await svc.confirmProposal({ proposalId: 'p2' })
check('confirmProposal succeeds', conf.ok && conf.value.proposal.status === 'confirmed' && typeof conf.value.proposal.confirmedAt === 'number')
check('broadcast: status kind after confirm', broadcasts.length === 4 && broadcasts[3].kind === 'status' && broadcasts[3].todoId === id)
const ideas4 = await svc.listIdeas({})
check('todo now confirmed', ideas4.value.ideas.find(i => i.id === id)?.incubationStatus === 'confirmed')
const confAgain = await svc.confirmProposal({ proposalId: 'p2' })
check('double confirm refused', !confAgain.ok)

// remove 级联：todo 删除带走 thoughts/proposals
await svc.remove({ id })
const { DatabaseSync: DB2 } = await import('node:sqlite')
const raw3 = new DB2(join(dir, 'board.db'))
const left = raw3.prepare('SELECT (SELECT COUNT(*) FROM thoughts WHERE todo_id = ?) + (SELECT COUNT(*) FROM proposals WHERE todo_id = ?) AS n').get(id, id)
check('remove cascades thoughts+proposals', left.n === 0)
raw3.close()

console.log(failed === 0 ? 'SMOKE OK' : 'SMOKE FAILED')
process.exit(failed)
