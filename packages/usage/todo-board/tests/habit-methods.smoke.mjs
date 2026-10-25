/**
 * 习惯循环冒烟（M1+M2）：分类/截止/聚焦上限/完成流水/晨间卡/收尾卡/周报/滚入/流水不对称删除。
 * 用法：node --no-warnings tests/habit-methods.smoke.mjs
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const { Context } = await import('@deepseek-ai/cordis')
const { TodoBoardService } = await import('@deepseek-ai/dsh-todo-board')

let failed = 0
const check = (name, cond) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); if (!cond) failed = 1 }

const dir = mkdtempSync(join(tmpdir(), 'todo-habit-'))
const dbPath = join(dir, 'habit.db')
const ctx = new Context()
const svc = new TodoBoardService(ctx, { dbPath })

const events = []
ctx.on('todoBoard/changed', (p) => events.push(p))

const DAY = 86_400_000
const now = Date.now()
const todayStart = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime() })()
const dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime() }

/** Age one item's createdAt by N days (direct DB poke, as if recorded earlier). */
function age(id, days) {
  const db = new DatabaseSync(dbPath)
  db.prepare('UPDATE todos SET created_at = ? WHERE id = ?').run(dayStart(now) - days * DAY + 3600_000, id)
  db.close()
}

// ① 默认字段
const a = await svc.add({ text: '写周报' })
check('add defaults: category work / nulls', a.ok && a.value.item.category === 'work' && a.value.item.dueAt === null && a.value.item.focusDate === null && a.value.item.completedAt === null)
check('add emits changed event', events.length >= 1 && events.at(-1).kind === 'todo')

// ② 分类 + 截止
const b = await svc.add({ text: '灵感：插件去重', category: 'idea', dueAt: todayStart + 10 * 3600_000 })
check('add with category+due', b.ok && b.value.item.category === 'idea' && b.value.item.dueAt === todayStart + 10 * 3600_000)
const badCat = await svc.add({ text: 'x', category: 'urgent' })
check('invalid category rejected', !badCat.ok && badCat.error.code === 'invalid')
const badDue = await svc.add({ text: 'x', dueAt: -5 })
check('invalid dueAt rejected', !badDue.ok)

// ③ setCategory / setDue
const c1 = await svc.setCategory({ id: a.value.item.id, category: 'reflection' })
check('setCategory -> reflection', c1.ok && c1.value.item.category === 'reflection')
const d1 = await svc.setDue({ id: a.value.item.id, dueAt: todayStart + 12 * 3600_000 })
check('setDue sets deadline', d1.ok && d1.value.item.dueAt === todayStart + 12 * 3600_000)
const d2 = await svc.setDue({ id: a.value.item.id, dueAt: null })
check('setDue null clears', d2.ok && d2.value.item.dueAt === null)

// ④ 聚焦上限 3
const f1 = await svc.setFocus({ id: a.value.item.id, focused: true })
const f2 = await svc.setFocus({ id: b.value.item.id, focused: true })
const c = await svc.add({ text: '第三件' })
const f3 = await svc.setFocus({ id: c.value.item.id, focused: true })
check('focus 1..3 ok with running count', f1.ok && f1.value.focusCount === 1 && f2.ok && f3.ok && f3.value.focusCount === 3)
const d = await svc.add({ text: '第四件' })
const f4 = await svc.setFocus({ id: d.value.item.id, focused: true })
check('4th focus rejected', !f4.ok && f4.error.message.includes('3'))
const un = await svc.setFocus({ id: c.value.item.id, focused: false })
check('unstar frees the slot', un.ok && un.value.focusCount === 2)
const f4b = await svc.setFocus({ id: d.value.item.id, focused: true })
check('4th succeeds after unstar', f4b.ok && f4b.value.focusCount === 3)

// ⑤ 完成 → 流水快照
const beforeLedger = (() => { const db = new DatabaseSync(dbPath); const n = db.prepare('SELECT COUNT(*) AS n FROM completions').get().n; db.close(); return n })()
await svc.toggle({ id: a.value.item.id })
const afterLedger = (() => { const db = new DatabaseSync(dbPath); const rows = db.prepare('SELECT todo_id, text, category, harvest FROM completions').all(); db.close(); return rows })()
check('toggle writes one ledger row', afterLedger.length === beforeLedger + 1)
const ledgerRow = afterLedger.find((r) => r.todo_id === a.value.item.id)
check('ledger snapshots text/category', ledgerRow !== undefined && ledgerRow.text === '写周报' && ledgerRow.category === 'reflection' && ledgerRow.harvest === null)
const toggled = await svc.list({})
check('completedAt stamped on item', toggled.value.items.find((i) => i.id === a.value.item.id).completedAt !== null)
const focusOnDone = await svc.setFocus({ id: a.value.item.id, focused: true })
check('done item cannot be focused', !focusOnDone.ok)

// ⑥ 积累句
const emptyHarvest = await svc.addHarvest({ todoId: a.value.item.id, text: '   ' })
check('empty harvest rejected', !emptyHarvest.ok)
const longHarvest = await svc.addHarvest({ todoId: a.value.item.id, text: '热'.repeat(300) })
const longRow = (() => { const db = new DatabaseSync(dbPath); const r = db.prepare('SELECT harvest FROM completions WHERE todo_id = ?').get(a.value.item.id); db.close(); return r })()
check('harvest stored truncated to 200', longHarvest.ok && longRow.harvest.length === 200)
const setHarvest = await svc.addHarvest({ todoId: a.value.item.id, text: '热生效不是免死金牌' })
const setRow = (() => { const db = new DatabaseSync(dbPath); const r = db.prepare('SELECT harvest FROM completions WHERE todo_id = ?').get(a.value.item.id); db.close(); return r })()
check('harvest overwritten (one sentence per completion)', setHarvest.ok && setRow.harvest === '热生效不是免死金牌')
const harvestNoComplete = await svc.addHarvest({ todoId: d.value.item.id, text: 'x' })
check('harvest without completion -> invalid', !harvestNoComplete.ok)

// ⑦ 反勾 → 今日流水行删除
await svc.toggle({ id: a.value.item.id })
const afterUn = (() => { const db = new DatabaseSync(dbPath); const r = db.prepare('SELECT COUNT(*) AS n FROM completions WHERE todo_id = ?').get(a.value.item.id); db.close(); return r.n })()
check('untoggle deletes today ledger row', afterUn === 0)

// ⑧ 晨间卡（一次/天）：把聚焦项也放到昨天，验证滚入区带聚焦态
const e1 = await svc.add({ text: '昨天欠的' })
age(e1.value.item.id, 2)
age(d.value.item.id, 1)
const m1 = await svc.morningCard({})
check('morning shows on first call', m1.ok && m1.value.shown === true)
check('rolledOver includes pre-today open item', m1.value.rolledOver.some((i) => i.text === '昨天欠的'))
check('rolledOver carries focus star state', m1.value.rolledOver.some((i) => i.text === '第四件' && i.focusDate !== null))
check('dueToday includes today-deadline item', m1.value.dueToday.some((i) => i.text === '灵感：插件去重'))
check('morning card carries streak', m1.value.streak.current >= 1)
const m2 = await svc.morningCard({})
check('morning gate: second call shown=false', m2.ok && m2.value.shown === false)
check('dueBanner true with due rows', m1.value.dueBanner === true)
await svc.dismissDueBanner({})
const m3 = await svc.morningCard({})
check('dueBanner false after dismiss', m3.ok && m3.value.dueBanner === false)

// ⑨ 收尾卡
const v1 = await svc.eveningCard({})
check('evening shows on first call', v1.ok && v1.value.shown === true)
check('unfinishedBefore holds pre-today items', v1.value.unfinishedBefore.some((i) => i.text === '昨天欠的'))
check('recordedToday holds fresh items', v1.value.recordedToday.some((i) => i.text === '第三件'))
const v2 = await svc.eveningCard({})
check('evening gate: second call shown=false', v2.ok && v2.value.shown === false)

// ⑩ 滚入三动作
const r1 = await svc.rollover({ id: e1.value.item.id, action: 'today' })
check('rollover today is a no-op', r1.ok && r1.value.item.createdAt < todayStart)
const r2 = await svc.rollover({ id: e1.value.item.id, action: 'tomorrow' })
check('rollover tomorrow refreshes createdAt', r2.ok && r2.value.item.createdAt >= todayStart)
const v3 = await svc.eveningCard({})
check('after tomorrow: leaves unfinishedBefore', !v3.value.unfinishedBefore.some((i) => i.text === '昨天欠的'))
check('after tomorrow: enters recordedToday', v3.value.recordedToday.some((i) => i.text === '昨天欠的'))
const r3 = await svc.rollover({ id: d.value.item.id, action: 'drop' })
const listAfterDrop = await svc.list({})
check('rollover drop deletes item', r3.ok && !listAfterDrop.value.items.some((i) => i.text === '第四件'))
const rBad = await svc.rollover({ id: 'nope', action: 'tomorrow' })
check('rollover unknown id -> invalid', !rBad.ok)

// ⑪ 周报
await svc.toggle({ id: b.value.item.id })
await svc.addHarvest({ todoId: b.value.item.id, text: '需求要先穷举分叉' })
const w = await svc.weeklyReport({})
check('weekly ok and dates sane', w.ok && /^\d{4}-\d{2}-\d{2}$/.test(w.value.rangeStart) && w.value.rangeStart <= w.value.rangeEnd)
check('weekly counts completions', w.value.completed === 1)
check('weekly groups by category', w.value.doneByCategory.idea.some((i) => i.text === '灵感：插件去重'))
check('weekly harvest quotes present', w.value.harvests.some((q) => q.text === '需求要先穷举分叉' && q.todoText === '灵感：插件去重'))
check('weekly idea list carries status', w.value.ideas.some((i) => i.text === '灵感：插件去重' && typeof i.status === 'string'))
const wPrev = await svc.weeklyReport({ weekOffset: -1 })
check('previous week range is 7 days earlier', wPrev.ok && wPrev.value.rangeStart < w.value.rangeStart)

// ⑫ 流水在 clearDone 之后仍在
const cd = await svc.clearDone({})
const ledgerAfterClear = (() => { const db = new DatabaseSync(dbPath); const n = db.prepare('SELECT COUNT(*) AS n FROM completions').get().n; db.close(); return n })()
check('clearDone removes board rows', cd.ok && cd.value.removed >= 1)
check('ledger survives clearDone', ledgerAfterClear >= 1)
const wAfterClear = await svc.weeklyReport({})
check('weekly still reads cleared completions', wAfterClear.value.completed === 1)

// ⑬ 新建库不应产生 .habit.bak（备份只在迁移旧库时生成）
import { existsSync } from 'node:fs'
check('no stray .habit.bak on a fresh board', !existsSync(dbPath + '.habit.bak'))

console.log(`\n${failed === 0 ? 'ALL PASS' : 'SOME FAILED'}`)
process.exit(failed)
