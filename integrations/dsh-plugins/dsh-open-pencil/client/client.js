/* dsh-open-pencil client bundle: hand-written lazy-CJS factory for the DSH
   web module table. Registers a workbench entry card that opens a right-edge
   independent fixed drawer embedding the local
   OpenPencil web editor (http://127.0.0.1:1420) in an iframe.

   设计目标：用户在同一画面里手动编辑设计稿，DSH agent 经 mcp__pencil__*
   工具读写同一份活文档 —— AI 改动画布实时可见，无需刷新。
   头部状态徽标来自 host 的 /open-pencil/status（编辑器进程 + MCP 连接）。 */
window.__ModuleLoader__.load({
  id: "dsh-open-pencil",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const React = require("react");
    const e = React.createElement;
    const { useEffect, useRef, useState, useCallback } = React;

    const STYLE_ID = "dsh-op-style";
    const EDITOR_URL = "http://127.0.0.1:1420/";
    // 防缓存：用户浏览器可能缓存着旧 dev 模式的 index.html（同端口历史遗留），
    // 带版本参数的 iframe src 强制重新协商，升级构建后改这个值即可失效旧缓存。
    const EDITOR_IFRAME_URL = EDITOR_URL + "?v=prod2";
    const STATUS_URL = "/open-pencil/status";
    const SAVE_URL = "/open-pencil/save";
    const AUTOSAVE_URL = "/open-pencil/autosave";
    const POLL_MS = 10000;

    const CSS = `
.dsh-op-card{box-sizing:border-box;display:flex;align-items:center;gap:10px;width:100%;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit;text-align:left}
.dsh-op-card:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:transparent}
.dsh-op-card-active{background:var(--dsw-alias-interactive-bg-hover);border-color:transparent}
.dsh-op-cardText{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-op-cardTitle{font-size:13px;font-weight:600;line-height:18px;white-space:nowrap;overflow:hidden}
.dsh-op-cardDesc{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden}
.dsh-op-dots{flex:none;margin-left:auto;display:flex;align-items:center;gap:5px}
.dsh-op-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#9ca3af)}
.dsh-op-dot-on{background:#22c55e}
.dsh-op-dot-warn{background:#f59e0b}
.dsh-op-railIcon{position:relative;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-op-railIcon:hover{background:var(--dsw-alias-button-hover-fill);color:var(--dsw-alias-button-hover-fg)}
.dsh-op-railIcon-active{background:var(--dsw-alias-button-hover-fill);color:var(--dsw-alias-button-hover-fg)}
.dsh-op-railIcon .dsh-op-dot{position:absolute;top:3px;right:3px;width:6px;height:6px}
.dsh-op-panel{position:fixed;top:0;right:0;bottom:0;z-index:900;width:min(1180px,94vw);display:flex;flex-direction:column;box-sizing:border-box;border-left:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-shadow-lv3)}
.dsh-op-panel.dsh-op-docked{position:static;width:auto;height:100%;z-index:auto;border-left:none;box-shadow:none}
.dsh-op-panel.dsh-op-docked .dsh-op-header{padding-right:76px}/* 视口右上角常驻悬浮按钮组让位 */
.dsh-op-header{flex:none;display:flex;align-items:center;gap:10px;height:44px;padding:0 12px 0 16px;box-sizing:border-box;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}
.dsh-op-title{flex:none;font-size:13.5px;font-weight:600;white-space:nowrap}
.dsh-op-badges{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden}
.dsh-op-badge{flex:none;font-size:10.5px;line-height:1;padding:4px 8px;border-radius:999px;white-space:nowrap;border:1px solid transparent}
.dsh-op-badge-ok{background:rgba(34,197,94,.12);color:#16a34a;border-color:rgba(34,197,94,.3)}
.dsh-op-badge-warn{background:rgba(245,158,11,.12);color:#b45309;border-color:rgba(245,158,11,.3)}
.dsh-op-badge-off{background:rgba(107,114,128,.12);color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2)}
.dsh-op-spacer{flex:1}
.dsh-op-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;height:26px;min-width:26px;padding:0 8px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer;font-family:inherit;white-space:nowrap}
.dsh-op-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-op-body{flex:1;min-height:0;position:relative;background:#1e1e1e}
.dsh-op-frame{width:100%;height:100%;border:none;display:block}
.dsh-op-offline{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:13px;text-align:center;padding:0 32px}
.dsh-op-offline code{font-size:11.5px;padding:3px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
`;

    function PencilGlyph(props) {
      const size = props.size || 18;
      return e("svg", { width: size, height: size, viewBox: "0 0 18 18", fill: "none", "aria-hidden": "true" },
        e("path", { d: "M3 14.5 4.2 11 12 3.2a1.7 1.7 0 0 1 2.4 0l.4.4a1.7 1.7 0 0 1 0 2.4L7 13.8 3 14.5Z", stroke: "currentColor", "stroke-width": 1.3, "stroke-linejoin": "round" }),
        e("path", { d: "M10.8 4.4 13.6 7.2", stroke: "currentColor", "stroke-width": 1.3 }));
    }

    /** 状态轮询：编辑器进程 + MCP 服务器/浏览器连接。 */
    function usePencilStatus() {
      const [status, setStatus] = useState({ editor: { ok: false }, mcp: { ok: false, appConnected: false }, checked: false });
      useEffect(() => {
        let closed = false;
        const tick = async () => {
          try {
            const res = await fetch(STATUS_URL, { cache: "no-store" });
            if (!res.ok) throw new Error("http " + res.status);
            const body = await res.json();
            if (!closed) setStatus({
              editor: body.editor || { ok: false },
              mcp: body.mcp || { ok: false, appConnected: false },
              autosave: body.autosave || null,
              checked: true,
            });
          } catch {
            if (!closed) setStatus({ editor: { ok: false }, mcp: { ok: false, appConnected: false }, autosave: null, checked: true });
          }
        };
        tick();
        const timer = setInterval(tick, POLL_MS);
        return () => { closed = true; clearInterval(timer); };
      }, []);
      return status;
    }

    function StatusBadges({ status }) {
      const editorOk = !!status.editor.ok;
      const mcpOk = !!status.mcp.ok;
      const aiLinked = !!status.mcp.appConnected;
      // 自动保存徽标：host 巡检快照（autosave.lastRun）。
      const asRun = status.autosave && status.autosave.lastRun;
      let asClass = "dsh-op-badge-off";
      let asLabel = "自动保存待机";
      let asTitle = "编辑器未连接 AI 通道时自动保存不工作";
      if (aiLinked) {
        if (!asRun) {
          asClass = "dsh-op-badge-ok";
          asLabel = "自动保存就绪";
          asTitle = "宿主每 15s 巡检一次：Untitled 文档自动绑定到 设计目录/autosave/，有路径的文档由编辑器 3s 防抖落盘";
        } else if (asRun.error && asRun.error !== "no-app" && asRun.error !== "no-mcp" && asRun.error !== "mcp-down") {
          asClass = "dsh-op-badge-warn";
          asLabel = "自动保存异常";
          asTitle = "最近巡检出错：" + asRun.error;
        } else if (asRun.error) {
          asLabel = "自动保存待机";
          asTitle = "编辑器未连接，巡检暂停";
        } else {
          const t = new Date(asRun.at);
          const hh = String(t.getHours()).padStart(2, "0");
          const mm = String(t.getMinutes()).padStart(2, "0");
          const ss = String(t.getSeconds()).padStart(2, "0");
          asClass = "dsh-op-badge-ok";
          asLabel = "自动保存 " + hh + ":" + mm + ":" + ss;
          const detail = [];
          if (asRun.bound && asRun.bound.length) detail.push("新绑定：" + asRun.bound.join("；"));
          if (asRun.restored && asRun.restored.length) detail.push("已接回：" + asRun.restored.join("；"));
          if (asRun.skipped) detail.push("编辑器自存中 ×" + asRun.skipped);
          asTitle = "最近巡检 " + asRun.at + (detail.length ? "；" + detail.join("；") : "；无待处理文档");
        }
      }
      return e("span", { className: "dsh-op-badges" },
        e("span", { className: "dsh-op-badge " + (editorOk ? "dsh-op-badge-ok" : "dsh-op-badge-off") },
          editorOk ? "编辑器在线" : "编辑器离线"),
        e("span", { className: "dsh-op-badge " + (aiLinked ? "dsh-op-badge-ok" : mcpOk ? "dsh-op-badge-warn" : "dsh-op-badge-off") },
          aiLinked ? "AI 已连接" : mcpOk ? "AI 待连接" : "AI 离线"),
        e("span", { className: "dsh-op-badge " + asClass, title: asTitle }, asLabel),
      );
    }

    function OpenPencilPanel({ onClose, docked }) {
      const status = usePencilStatus();
      const [frameKey, setFrameKey] = useState(0);
      const [frameLoaded, setFrameLoaded] = useState(false);
      const [saveState, setSaveState] = useState(null); // null | {saving:true} | {ok:bool, msg}
      const editorOk = !!status.editor.ok;
      const aiLinked = !!status.mcp.appConnected;
      const reload = useCallback(() => { setFrameLoaded(false); setFrameKey((k) => k + 1); }, []);
      const openExternal = useCallback(() => { window.open(EDITOR_URL, "_blank", "noopener"); }, []);

      // 保存走 host → MCP save_file → 浏览器把字节 PUT 回 host 落盘设计目录
      // （iframe 里浏览器禁用文件保存对话框，这是唯一的落盘通路）。
      const save = useCallback(async () => {
        const name = window.prompt("保存文件名（落盘到设计目录 F:\\DeepseekHarness\\Design\\Pencil）", "untitled.pen");
        if (name === null) return;
        setSaveState({ saving: true });
        try {
          const res = await fetch(SAVE_URL, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name }),
          });
          const body = await res.json().catch(() => ({}));
          setSaveState(body.ok ? { ok: true, msg: body.path || "已保存" } : { ok: false, msg: body.error || "保存失败" });
        } catch (err) {
          setSaveState({ ok: false, msg: String(err && err.message || err) });
        }
        setTimeout(() => setSaveState(null), 8000);
      }, []);

      return e("aside", { className: "dsh-op-panel" + (docked ? " dsh-op-docked" : ""), role: "dialog", "aria-label": "OpenPencil 设计" },
        e("div", { className: "dsh-op-header" },
          e(PencilGlyph, { size: 16 }),
          e("span", { className: "dsh-op-title" }, "OpenPencil 设计"),
          e(StatusBadges, { status }),
          saveState && e("span", {
            className: "dsh-op-badge " + (saveState.saving ? "dsh-op-badge-warn" : saveState.ok ? "dsh-op-badge-ok" : "dsh-op-badge-warn"),
            title: saveState.msg || "",
          }, saveState.saving ? "保存中…" : saveState.ok ? "已保存" : "保存失败"),
          e("span", { className: "dsh-op-spacer" }),
          e("button", {
            type: "button", className: "dsh-op-btn",
            title: aiLinked ? "保存到设计目录" : "需 AI 通道已连接（编辑器打开设计稿后自动连接）",
            disabled: !aiLinked || (saveState && saveState.saving),
            style: (!aiLinked) ? { opacity: 0.45, cursor: "not-allowed" } : undefined,
            onClick: save,
          }, "保存"),
          e("button", { type: "button", className: "dsh-op-btn", title: "重新加载编辑器", onClick: reload }, "刷新"),
          e("button", { type: "button", className: "dsh-op-btn", title: "在独立窗口打开", onClick: openExternal }, "新窗口"),
          e("button", { type: "button", className: "dsh-op-btn", onClick: onClose }, "关闭"),
        ),
        e("div", { className: "dsh-op-body" },
          editorOk
            ? e("iframe", {
                key: frameKey,
                className: "dsh-op-frame",
                src: EDITOR_IFRAME_URL,
                title: "OpenPencil 设计编辑器",
                allow: "clipboard-read; clipboard-write",
                onLoad: () => setFrameLoaded(true),
              })
            : e("div", { className: "dsh-op-offline" },
                e("div", null, "OpenPencil 编辑器未运行。"),
                e("div", null, "先在终端启动："),
                e("code", null, "F:\\DeepseekHarness\\tools\\open-pencil\\start-editor.ps1"),
                e("div", null, "启动后本面板会自动检测到并显示「编辑器在线」，再点「刷新」。"),
                e("button", { type: "button", className: "dsh-op-btn", onClick: reload }, "重试加载"),
              ),
        ),
      );
    }

    function OpenPencilEntry({ variant }) {
      const rail = variant === "rail";
      const [open, setOpen] = useState(false);
      const status = usePencilStatus();

      // 页面关闭/刷新前的兜底：通知 host 立刻跑一轮自动保存巡检。
      // beacon 不等待响应，host 收到即异步落盘，赶在页面销毁前发出即可。
      useEffect(() => {
        const flush = () => {
          try {
            if (navigator.sendBeacon) {
              navigator.sendBeacon(AUTOSAVE_URL, new Blob(["{}"], { type: "application/json" }));
            } else {
              void fetch(AUTOSAVE_URL, { method: "POST", keepalive: true });
            }
          } catch { /* 页面销毁阶段，失败可忽略 */ }
        };
        window.addEventListener("pagehide", flush);
        return () => window.removeEventListener("pagehide", flush);
      }, []);

      const editorOk = !!status.editor.ok;
      const aiLinked = !!status.mcp.appConnected;
      const desc = !editorOk ? "编辑器离线 · 点我看启动方法"
        : aiLinked ? "编辑器在线 · AI 已连接活文档"
        : "编辑器在线 · AI 待连接";

      return React.createElement(
        React.Fragment,
        null,
        React.createElement("button", {
          type: "button",
          className: rail
            ? ("dsh-op-railIcon" + (open ? " dsh-op-railIcon-active" : ""))
            : ("dsh-op-card" + (open ? " dsh-op-card-active" : "")),
          title: "OpenPencil 设计编辑器 · " + desc,
          "aria-label": "OpenPencil 设计编辑器",
          "aria-expanded": open,
          onClick: () => {
            setOpen((v) => !v);
          },
        },
          e(PencilGlyph, { size: 18 }),
          !rail && e("span", { className: "dsh-op-cardText" },
            e("span", { className: "dsh-op-cardTitle" }, "OpenPencil 设计"),
            e("span", { className: "dsh-op-cardDesc" }, desc),
          ),
          !rail && e("span", { className: "dsh-op-dots" },
            e("span", { className: "dsh-op-dot" + (editorOk ? " dsh-op-dot-on" : ""), title: "编辑器进程" }),
            e("span", { className: "dsh-op-dot" + (aiLinked ? " dsh-op-dot-on" : status.mcp.ok ? " dsh-op-dot-warn" : ""), title: "AI (MCP) 连接" }),
          ),
          rail && e("span", { className: "dsh-op-dot" + (editorOk ? (aiLinked ? " dsh-op-dot-on" : " dsh-op-dot-warn") : ""), title: desc }),
        ),
        open && e(OpenPencilPanel, { onClose: () => setOpen(false), docked: false }),
      );
    }

    const inject = ["slots"];

    function apply(ctx) {
      ctx.effect(() => {
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.dataset.plugin = "dsh-open-pencil";
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => style.remove();
      }, "open-pencil: styles");

      // The standalone workbench entry is replaced by OpenMontage; Canvas retains this plugin host.


    }

    exports.apply = apply;
    exports.inject = inject;
    exports.name = "dsh-open-pencil";
    return module.exports;
  },
});
