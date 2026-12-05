/**
 * 全局待办板冒烟：直接驱动沙盒构建出的 @deepseek-ai/dsh-todo-board。
 * 覆盖：① 默认路径 = <dsh-home>/todo-board.db（全局，不含 cwd）；
 * ② 显式 dbPath 下全套 CRUD；③ 旧工作区库自动并入全局并改名 .migrated。
 * 用法：node --no-warnings tests/todo-global.smoke.mjs
 */
import { mkdtempSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const { Context } = await import('@deepseek-ai/cordis')
const { TodoBoardService } = await import('@deepseek-ai/dsh-todo-board')

let failed = 0
const check = (name, cond) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); if (!cond) failed = 1 }

// ① 默认路径断言
const { dshHomePath } = await import('@deepseek-ai/dsh-home-paths')
const ctxProbe = new Context()
const probe = new TodoBoardService(ctxProbe)
check('default path = dshHomePath(todo-board.db)', probe.dbPath === dshHomePath('todo-board.db'))

// ② CRUD（显式 dbPath，绝不碰真实全局库）
const dir = mkdtempSync(join(tmpdir(), 'todo-global-'))
const dbPath = join(dir, 'global.db')
const ctx = new Context()
const svc = new TodoBoardService(ctx, { dbPath })

const empty = await svc.list({})
check('empty list reads []', empty.ok && empty.value.items.length === 0)
check('list does not create the file', !existsSync(dbPath))

const a = await svc.add({ text: 'global first item' })
check('add returns item', a.ok && a.value.item.text === 'global first item')
const id1 = a.value.item.id

const b = await svc.add({ cwd: undefined, text: 'no cwd works too' })
check('add without cwd succeeds', b.ok)

const t = await svc.toggle({ id: id1 })
check('toggle done=true', t.ok && t.value.item.done === true)

const e = await svc.edit({ id: id1, text: '  renamed  ' })
check('edit trims text', e.ok && e.value.item.text === 'renamed')

const bad = await svc.toggle({ id: 'nonexistent' })
check('unknown id -> invalid', !bad.ok && bad.error.code === 'invalid')

// ③ 旧工作区库迁移
const legacyWs = join(dir, 'legacy-ws')
mkdirSync(join(legacyWs, '.dsh'), { recursive: true })
const legacyPath = join(legacyWs, '.dsh', 'todo-board.db')
const legacy = new DatabaseSync(legacyPath)
legacy.exec('CREATE TABLE todos (id TEXT PRIMARY KEY, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)')
legacy.prepare('INSERT INTO todos VALUES (?, ?, ?, ?)').run('legacy-1', 'legacy workspace todo', 1, 1000)
legacy.close()

const after = await svc.list({ cwd: legacyWs })
const texts = after.value.items.map(i => i.text)
check('legacy rows merged into global', after.ok && texts.includes('legacy workspace todo'))
check('legacy file renamed .migrated', !existsSync(legacyPath) && existsSync(legacyPath + '.migrated'))

const again = await svc.list({ cwd: legacyWs })
check('second list does not re-merge', again.value.items.length === after.value.items.length)

const c = await svc.clearDone({})
check('clearDone removed completed', c.ok && c.value.removed === 2)
const finalList = await svc.list({})
check('one open item remains', finalList.value.items.length === 1)

process.exit(failed)
