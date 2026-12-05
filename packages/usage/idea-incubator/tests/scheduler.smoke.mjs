/**
 * Scheduler smoke: drives IncubatorScheduler with a fake clock and a fake
 * timer queue — no real waiting. Covers drain chaining (pool of 3 → 3 chained
 * passes → stops), event triggering, idempotent booking (5 events → 1
 * reservation), mid-pass deferral, the daily quota (cap → only the fallback
 * interval runs → UTC-day rollover re-arms), and the quota-exempt fallback.
 * 用法：node --no-warnings tests/scheduler.smoke.mjs
 */
import { IncubatorScheduler } from '../lib/scheduler.js'

const CHAIN = 10 * 60_000
const STARTUP = 30_000
const INTERVAL = 12 * 3600_000

let failed = 0
const check = (name, cond) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); if (!cond) failed = 1 }

/** Fake clock + timer queue; advance(ms) fires due callbacks in time order. */
function makeFake(startIso = '2026-10-14T08:00:00Z') {
  let now = Date.parse(startIso)
  let seq = 0
  const queue = []
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)) }
  const timers = {
    set(fn, ms) { const id = ++seq; queue.push({ id, at: now + ms, fn, every: 0 }); return id },
    clear(h) { const i = queue.findIndex(t => t.id === h); if (i >= 0) queue.splice(i, 1) },
    setEvery(fn, ms) { const id = ++seq; queue.push({ id, at: now + ms, fn, every: ms }); return id },
    clearEvery(h) { const i = queue.findIndex(t => t.id === h); if (i >= 0) queue.splice(i, 1) },
  }
  const advance = async (ms) => {
    const target = now + ms
    for (;;) {
      const due = queue.filter(t => t.at <= target).sort((a, b) => a.at - b.at)
      if (due.length === 0) break
      const t = due[0]
      now = t.at
      if (t.every) { t.at = now + t.every } else { queue.splice(queue.indexOf(t), 1) }
      t.fn()
      await flush() // let the async pass settle so drain bookings land in the queue
    }
    now = target
    await flush()
  }
  return {
    now: () => now,
    timers,
    advance,
    oneShots: () => queue.filter(t => t.every === 0).length,
  }
}

const makeScheduler = (fake, onPass, over = {}) => new IncubatorScheduler({
  chainDelayMs: CHAIN,
  maxRunsPerDay: 24,
  startupDelayMs: STARTUP,
  intervalMs: INTERVAL,
  onPass,
  timers: fake.timers,
  now: fake.now,
  ...over,
})

/* 1. 连拍排空：池子 3 条 → startup+drain+drain → 空池自停 */
{
  let pool = 3
  const triggers = []
  const fake = makeFake()
  const s = makeScheduler(fake, async (trigger) => {
    triggers.push(trigger)
    pool--
    return { hasMore: pool > 0 }
  })
  s.start()
  await fake.advance(STARTUP)
  check('startup pass ran', triggers.join() === 'startup')
  check('drain booked after productive pass', fake.oneShots() === 1)
  await fake.advance(CHAIN)
  await fake.advance(CHAIN)
  check('drained 3 passes total', triggers.join() === 'startup,drain,drain')
  check('chain stopped when pool emptied', fake.oneShots() === 0)
  await fake.advance(10 * CHAIN)
  check('no further passes on empty pool', triggers.length === 3)
  s.stop()
}

/* 2+3. 事件触发 & 幂等预约：5 个事件 = 1 次预约，到点跑一拍 */
{
  const triggers = []
  const fake = makeFake()
  const s = makeScheduler(fake, async (trigger) => { triggers.push(trigger); return { hasMore: false } })
  s.start()
  await fake.advance(STARTUP)
  triggers.length = 0
  for (let i = 0; i < 5; i++) s.notifyChange()
  check('five events collapse into one booking', fake.oneShots() === 1)
  await fake.advance(CHAIN - 1)
  check('event pass waits out the cooldown', triggers.length === 0)
  await fake.advance(1)
  check('event pass fires after cooldown', triggers.join() === 'event')
  check('no chain after unproductive pass', fake.oneShots() === 0)
  s.stop()
}

/* 4. 拍运行中来的预约顺延到拍结束后 */
{
  const triggers = []
  const fake = makeFake()
  let s
  s = makeScheduler(fake, async (trigger) => {
    triggers.push(trigger)
    if (trigger === 'requested') s.notifyChange() // 事件在拍运行中到达
    return { hasMore: false }
  })
  s.start()
  await fake.advance(STARTUP)
  triggers.length = 0
  s.requestNow()
  await fake.advance(1)
  check('requested pass ran immediately', triggers.join() === 'requested')
  check('mid-pass event deferred into one booking', fake.oneShots() === 1)
  await fake.advance(CHAIN)
  check('deferred pass fires after the pass ended', triggers.join() === 'requested,deferred')
  s.stop()
}

/* 5+6. 日上限与兜底：到顶后自动拍停摆、兜底照跑、次日重置 */
{
  const triggers = []
  const fake = makeFake()
  let more = true // 配额阶段让池子一直有货；到顶后关掉,避免兜底拍的 drain 干扰断言
  const s = makeScheduler(fake, async (trigger) => { triggers.push(trigger); return { hasMore: more } }, { maxRunsPerDay: 2, intervalMs: INTERVAL })
  s.start()
  await fake.advance(STARTUP) // startup (1) → drain booked
  await fake.advance(CHAIN)   // drain (2) → quota hit, chain booking refused
  check('quota caps automatic passes at 2', triggers.join() === 'startup,drain')
  check('no booking after quota exhausted', fake.oneShots() === 0)
  s.notifyChange()
  check('event not booked past quota', fake.oneShots() === 0)
  more = false
  await fake.advance(INTERVAL)
  check('fallback interval runs despite the cap', triggers.join() === 'startup,drain,interval')
  check('fallback pass does not chain past the cap', fake.oneShots() === 0)
  await fake.advance(26 * 3600_000) // 跨天(途中再有若干次兜底拍)
  const before = triggers.length
  s.notifyChange()
  check('event booking re-arms next day', fake.oneShots() === 1)
  await fake.advance(CHAIN)
  check('event pass runs after day rollover', triggers.length === before + 1 && triggers.at(-1) === 'event')
  s.stop()
}

console.log(failed === 0 ? 'SMOKE OK' : 'SMOKE FAILED')
process.exit(failed)
