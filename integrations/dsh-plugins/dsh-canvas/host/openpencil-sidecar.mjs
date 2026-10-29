// OpenPencil 编辑器托管（supervised sidecar，工程文档 §3.7）：
// dsh-canvas host 启动时探测 1420——已有实例则收养不重复拉起；没有则拉起
// vite preview（生产包，首载快）；看门狗周期探测，崩溃自动重启；插件卸载/dsh web
// 热重载时回收子进程（收养的实例外部进程不动）。
import { spawn } from "node:child_process"

const OPENPENCIL_DIR = "F:\\DeepseekHarness\\tools\\open-pencil"
const PROBE_ORIGIN = "http://127.0.0.1:1420"
const WATCHDOG_MS = 15_000
const PROBE_TIMEOUT_MS = 2_500

async function probeOpenPencil() {
  try {
    const res = await fetch(`${PROBE_ORIGIN}/`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    return res.status < 500
  } catch {
    return false
  }
}

export function startOpenPencilSidecar({ log = console } = {}) {
  let child = null
  let disposed = false
  let launching = false

  function launch() {
    if (disposed || child || launching) return
    launching = true
    try {
      child = spawn(
        "npx",
        ["vite", "preview", "--host", "127.0.0.1", "--port", "1420", "--strictPort"],
        {
          cwd: OPENPENCIL_DIR,
          env: { ...process.env, OPENPENCIL_DEV_ORIGIN: PROBE_ORIGIN },
          stdio: "ignore",
          shell: true,
          windowsHide: true,
        },
      )
      child.on("exit", (code) => {
        child = null
        launching = false
        if (!disposed) log.warn?.(`[dsh-canvas] OpenPencil sidecar exited (code=${code})，看门狗将重启`)
      })
      child.on("error", () => {
        child = null
        launching = false
      })
    } catch {
      child = null
      launching = false
    }
  }

  async function tick() {
    if (disposed) return
    const up = await probeOpenPencil()
    if (!up) launch()
  }

  const timer = setInterval(tick, WATCHDOG_MS)
  timer.unref?.()
  tick().then((up) => {
    if (!disposed) log.info?.(`[dsh-canvas] OpenPencil 1420 ${up ? "已收养现有实例" : "未运行，已拉起托管实例"}`)
  })

  return {
    dispose() {
      disposed = true
      clearInterval(timer)
      if (child) {
        try {
          child.kill()
        } catch {}
        child = null
      }
    },
  }
}
