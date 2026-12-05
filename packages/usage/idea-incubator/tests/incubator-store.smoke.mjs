/** Incubator store smoke: exercises the claim/submit/reconcile state machine against a temp db. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claimIdea, isClaimed, openBoard, releaseClaim, resetStaleClaims, submitProposal } from '../lib/store.js'

const dir = mkdtempSync(join(tmpdir(), 'incubator-smoke-'))
const dbPath = join(dir, 'todo-board.db')
const db = openBoard(dbPath)
const now = Date.now()
const ins = db.prepare('INSERT INTO todos (id, text, done, created_at) VALUES (?, ?, ?, ?)')
ins.run('a', '做关卡编辑器', 0, now - 3000)
ins.run('b', '做皮肤系统', 0, now - 2000)
ins.run('c', '已完成事项', 1, now - 1000)
const th = db.prepare('INSERT INTO thoughts (id, todo_id, text, source, created_at) VALUES (?, ?, ?, ?, ?)')
th.run('t1', 'a', '要支持撤销重做', 'user', now - 2500)
th.run('t2', 'a', '网格吸附', 'user', now - 2400)
th.run('t3', 'b', '先做色板', 'user', now - 1500)

let failures = 0
const check = (label, cond) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${label}`); if (!cond) failures++ }

// 1. best candidate = most thoughts (a, 2 thoughts) even though b is newer
const first = claimIdea(db)
check('claim picks most-thoughts todo', first?.todoId === 'a' && first.thoughts.length === 2)

// 2. second claim skips the incubating one and the done one
const second = claimIdea(db)
check('second claim skips incubating+done', second?.todoId === 'b')

// 3. specific claim of a non-pickable todo returns undefined
check('claim done todo refused', claimIdea(db, 'c') === undefined)
check('claim already-incubating refused', claimIdea(db, 'a') === undefined)

// 4. submit moves todo to proposed; duplicate submit throws
const pid = submitProposal(db, { todoId: 'a', requirement: '需求X', plan: '方案Y', risks: '无' })
check('submit returns proposal id', typeof pid === 'string' && pid.length > 0)
check('todo a now proposed (not claimed)', !isClaimed(db, 'a'))
let threw = false
try { submitProposal(db, { todoId: 'a', requirement: 'r', plan: 'p', risks: 'r' }) } catch { threw = true }
check('duplicate submit rejected', threw)

// 5. releaseClaim hands b back to the pool
releaseClaim(db, 'b')
check('releaseClaim returns b to pool', claimIdea(db, 'b')?.todoId === 'b')

// 6. stale recovery: age b's claim beyond the window, recover
db.prepare('UPDATE todos SET incubating_since = ? WHERE id = ?').run(now - 3 * 3600_000, 'b')
check('stale claim recovered', resetStaleClaims(db, 120 * 60_000) === 1)
check('b pickable again after recovery', claimIdea(db, 'b')?.todoId === 'b')

// 7. empty-trimmed proposal sections rejected
let threw2 = false
try { submitProposal(db, { todoId: 'b', requirement: '  ', plan: 'p', risks: 'r' }) } catch { threw2 = true }
check('blank requirement rejected', threw2)

// 8. tool-level: the model-facing submit tool fires the broadcast hook (b is still incubating)
const { createIncubatorTools } = await import('../lib/tools.js')
const hooked = []
const tools = createIncubatorTools(dbPath, (todoId) => hooked.push(todoId))
const submitTool = tools.find(t => t.name === 'incubator_submit_proposal')
const out = await submitTool.execute({ todoId: 'b', requirement: 'r', plan: 'p', risks: '无' }, {})
check('submit tool returns ids', out.todoId === 'b' && typeof out.proposalId === 'string')
check('submit tool fires broadcast hook once', hooked.length === 1 && hooked[0] === 'b')
check('b moved to proposed by tool', !isClaimed(db, 'b'))

db.close()
rmSync(dir, { recursive: true, force: true })
console.log(failures === 0 ? 'SMOKE OK' : `SMOKE FAILED (${failures})`)
process.exit(failures === 0 ? 0 : 1)
