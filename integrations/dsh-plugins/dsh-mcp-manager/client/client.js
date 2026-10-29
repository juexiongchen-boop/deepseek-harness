/* dsh-mcp-manager client bundle: hand-written lazy-CJS factory for the DSH
   web module table. Registers a workbench entry card that opens the MCP
   manager panel (right sidepanel on the new kernel, fixed drawer fallback),
   backed by the host's `/mcp-manager/*` routes.

   面板能力：状态总览（连接阶段 + 工具数）、启停（热生效）、重连、
   新增/编辑/删除 MCP 服务器条目。所有写操作由 host 做 cordis.patch.yml
   块级文本手术 + include.refresh() 事务化热应用，无需重启 DSH。 */
window.__ModuleLoader__.load({
  id: "dsh-mcp-manager",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const React = require("react");
    const e = React.createElement;
    const { useEffect, useState, useCallback, useRef } = React;

    const STYLE_ID = "dsh-mcp-manager-style";
    const CSS = `
.dsh-mm-card{box-sizing:border-box;display:flex;align-items:center;gap:10px;width:100%;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit;text-align:left}
.dsh-mm-card:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:transparent}
.dsh-mm-cardText{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-mm-cardTitle{font-size:13px;font-weight:600;line-height:18px;white-space:nowrap;overflow:hidden}
.dsh-mm-cardDesc{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden}
.dsh-mm-badge{flex:none;margin-left:auto;font-size:10px;line-height:1;padding:3px 6px;border-radius:999px;background:var(--dsw-alias-brand-primary,#4176e6);color:#fff;white-space:nowrap}
.dsh-mm-railIcon{position:relative;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-mm-railIcon:hover{background:var(--dsw-alias-button-hover-fill);color:var(--dsw-alias-button-hover-fg)}
.dsh-mm-railIcon-active{background:var(--dsw-alias-button-hover-fill);color:var(--dsw-alias-button-hover-fg)}
.dsh-mm-panel{position:fixed;top:0;right:0;bottom:0;z-index:900;width:min(720px,88vw);display:flex;flex-direction:column;box-sizing:border-box;border-left:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-shadow-lv3)}
.dsh-mm-panel.dsh-mm-docked{position:static;width:auto;height:100%;z-index:auto;border-left:none;box-shadow:none}
.dsh-mm-panel.dsh-mm-docked .dsh-mm-header{padding-right:76px}
.dsh-mm-header{flex:none;display:flex;align-items:center;gap:10px;height:48px;padding:0 14px 0 18px;box-sizing:border-box;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}
.dsh-mm-title{flex:1;min-width:0;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-mm-body{flex:1;min-height:0;overflow-y:auto;padding:12px 16px 24px;display:flex;flex-direction:column;gap:10px}
.dsh-mm-hbtn{flex:none;display:inline-flex;align-items:center;justify-content:center;height:28px;min-width:28px;padding:0 8px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer;font-family:inherit}
.dsh-mm-hbtn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-mm-entry{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.dsh-mm-entry-off{opacity:.55}
.dsh-mm-row1{display:flex;align-items:center;gap:8px;min-width:0}
.dsh-mm-dot{flex:none;width:9px;height:9px;border-radius:50%}
.dsh-mm-dot-ok{background:#22c55e}
.dsh-mm-dot-warn{background:#f59e0b}
.dsh-mm-dot-err{background:#ef4444}
.dsh-mm-dot-off{background:#9ca3af}
.dsh-mm-name{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dsh-mm-idtag{font-size:10.5px;color:var(--dsw-alias-label-tertiary)}
.dsh-mm-tools{margin-left:auto;flex:none;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-mm-endpoint{font-size:11px;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,Consolas,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-mm-actions{display:flex;gap:6px;flex-wrap:wrap}
.dsh-mm-btn{display:inline-flex;align-items:center;height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font-size:11.5px;cursor:pointer;font-family:inherit}
.dsh-mm-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-mm-btn:disabled{opacity:.45;cursor:default}
.dsh-mm-btn-danger{color:#ef4444;border-color:rgba(239,68,68,.4)}
.dsh-mm-btn-primary{background:var(--dsw-alias-brand-primary,#4176e6);border-color:transparent;color:#fff}
.dsh-mm-error{padding:8px 12px;border:1px solid rgba(239,68,68,.4);border-radius:8px;background:rgba(239,68,68,.08);color:#ef4444;font-size:12px;white-space:pre-wrap}
.dsh-mm-empty{padding:32px 0;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:12.5px}
.dsh-mm-form{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:12px;display:flex;flex-direction:column;gap:8px}
.dsh-mm-form-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dsh-mm-field{display:flex;flex-direction:column;gap:3px}
.dsh-mm-label{font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-mm-input{box-sizing:border-box;width:100%;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:12px;font-family:inherit}
.dsh-mm-textarea{box-sizing:border-box;width:100%;min-height:64px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:12px;font-family:ui-monospace,Consolas,monospace;resize:vertical}
.dsh-mm-select{box-sizing:border-box;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:12px;font-family:inherit}
.dsh-mm-hint{font-size:10.5px;color:var(--dsw-alias-label-tertiary);line-height:1.5}
.dsh-mm-formrow{display:flex;gap:8px;justify-content:flex-end}
.dsh-mm-check{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-primary)}
`;

    // ---- 数据访问 ----

    async function api(action, payload) {
      const res = await fetch(`/mcp-manager/${action}`, {
        method: action === "list" ? "GET" : "POST",
        headers: action === "list" ? undefined : { "content-type": "application/json" },
        body: action === "list" ? undefined : JSON.stringify(payload ?? {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    }

    // env/headers：{KEY: raw} ↔ "KEY=value" 行文本
    function mapToLines(obj) {
      if (!obj) return "";
      return Object.entries(obj).map(([k, v]) => `${k}=${v}`).join("\n");
    }
    function linesToMap(text) {
      const out = [];
      for (const line of text.split("\n")) {
        const t = line.trim();
        if (!t) continue;
        const eq = t.indexOf("=");
        if (eq <= 0) continue;
        out.push({ key: t.slice(0, eq).trim(), value: t.slice(eq + 1).trim() });
      }
      return out;
    }

    const PHASE_LABEL = { active: "正常", loading: "连接中", pending: "等待中", failed: "失败", unloading: "卸载中" };
    // 状态语义：fiber active ≠ 已连通。mcp-client 首次连接失败也会激活
    // （进入重连循环），此时工具数为 0——只有 active 且工具数 > 0 才算真连通。
    function dotClass(entry) {
      if (!entry.enabled) return "dsh-mm-dot dsh-mm-dot-off";
      if (entry.fiberPhase === "failed") return "dsh-mm-dot dsh-mm-dot-err";
      if (entry.fiberPhase === "active" && entry.toolCount > 0) return "dsh-mm-dot dsh-mm-dot-ok";
      return "dsh-mm-dot dsh-mm-dot-warn";
    }
    function statusText(entry) {
      if (!entry.enabled) return "已禁用";
      if (entry.fiberPhase === "active" && entry.toolCount === 0) return "未连通（重连中）";
      return PHASE_LABEL[entry.fiberPhase] ?? "未连接";
    }
    function isConnected(entry) {
      return entry.enabled && entry.fiberPhase === "active" && entry.toolCount > 0;
    }
    function endpointText(entry) {
      if (entry.transport === "streamable-http") return entry.rawUrl ?? entry.config.url ?? "";
      const args = (entry.config.args ?? []).join(" ");
      return `${entry.config.command ?? ""}${args ? " " + args : ""}`;
    }

    // ---- 编辑表单 ----

    function EntryForm({ initial, onSaved, onCancel }) {
      const isNew = !initial;
      const [form, setForm] = useState(() => {
        if (isNew) {
          return { id: "", serverName: "", transport: "stdio", command: "", args: "", envText: "", url: "", headersText: "", failOnStartupError: false, disabled: false };
        }
        return {
          id: initial.id,
          serverName: initial.serverName,
          transport: initial.transport,
          command: initial.config.command ?? "",
          args: (initial.config.args ?? []).join(" "),
          envText: mapToLines(initial.rawEnv ?? initial.config.env),
          url: initial.rawUrl ?? initial.config.url ?? "",
          headersText: mapToLines(initial.rawHeaders ?? initial.config.headers),
          failOnStartupError: initial.config.failOnStartupError === true,
          disabled: !initial.enabled,
        };
      });
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      const set = (k) => (ev) => setForm((f) => ({ ...f, [k]: ev.target ? (ev.target.type === "checkbox" ? ev.target.checked : ev.target.value) : ev }));

      async function save() {
        setBusy(true);
        setError(null);
        try {
          const entry = {
            id: form.id.trim() || `mcp-${form.serverName.trim()}`,
            serverName: form.serverName.trim(),
            transport: form.transport,
            failOnStartupError: form.failOnStartupError,
            disabled: form.disabled,
          };
          if (form.transport === "streamable-http") {
            entry.url = form.url.trim();
            entry.headers = linesToMap(form.headersText);
          } else {
            entry.command = form.command.trim();
            entry.args = form.args.trim() ? form.args.trim().split(/\s+/) : [];
            entry.env = linesToMap(form.envText);
          }
          await api("upsert", { entry });
          onSaved();
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy(false);
        }
      }

      return e("div", { className: "dsh-mm-form" },
        e("div", { className: "dsh-mm-form-title" }, isNew ? "新增 MCP 服务器" : `编辑 ${initial.serverName}`),
        error && e("div", { className: "dsh-mm-error" }, error),
        e("div", { className: "dsh-mm-field" },
          e("span", { className: "dsh-mm-label" }, "条目 ID"),
          e("input", { className: "dsh-mm-input", value: form.id, disabled: !isNew, placeholder: "mcp-boss（留空自动按 serverName 生成）", onChange: set("id") }),
        ),
        e("div", { className: "dsh-mm-field" },
          e("span", { className: "dsh-mm-label" }, "serverName（工具命名空间，mcp__<serverName>__*）"),
          e("input", { className: "dsh-mm-input", value: form.serverName, placeholder: "boss", onChange: set("serverName") }),
        ),
        e("div", { className: "dsh-mm-field" },
          e("span", { className: "dsh-mm-label" }, "传输方式"),
          e("select", { className: "dsh-mm-select", value: form.transport, onChange: set("transport") },
            e("option", { value: "stdio" }, "stdio（本地子进程）"),
            e("option", { value: "streamable-http" }, "streamable-http（远程端点）"),
          ),
        ),
        form.transport === "stdio" && e(React.Fragment, null,
          e("div", { className: "dsh-mm-field" },
            e("span", { className: "dsh-mm-label" }, "命令"),
            e("input", { className: "dsh-mm-input", value: form.command, placeholder: "npx / boss-mcp / qmd", onChange: set("command") }),
          ),
          e("div", { className: "dsh-mm-field" },
            e("span", { className: "dsh-mm-label" }, "参数（空格分隔）"),
            e("input", { className: "dsh-mm-input", value: form.args, placeholder: "-y figma-developer-mcp --stdio", onChange: set("args") }),
          ),
          e("div", { className: "dsh-mm-field" },
            e("span", { className: "dsh-mm-label" }, "环境变量（每行 KEY=value，!!js 表达式原样保留）"),
            e("textarea", { className: "dsh-mm-textarea", value: form.envText, placeholder: "FIGMA_API_KEY=!!js process.env.FIGMA_API_KEY", onChange: set("envText") }),
          ),
        ),
        form.transport === "streamable-http" && e(React.Fragment, null,
          e("div", { className: "dsh-mm-field" },
            e("span", { className: "dsh-mm-label" }, "端点 URL"),
            e("input", { className: "dsh-mm-input", value: form.url, placeholder: "http://127.0.0.1:8787/mcp", onChange: set("url") }),
          ),
          e("div", { className: "dsh-mm-field" },
            e("span", { className: "dsh-mm-label" }, "请求头（每行 KEY=value，!!js 表达式原样保留）"),
            e("textarea", { className: "dsh-mm-textarea", value: form.headersText, placeholder: "Authorization=!!js `Bearer ${process.env.DMS_MCP_TOKEN}`", onChange: set("headersText") }),
          ),
        ),
        e("label", { className: "dsh-mm-check" },
          e("input", { type: "checkbox", checked: form.failOnStartupError, onChange: set("failOnStartupError") }),
          "启动失败时让插件加载失败（默认关闭，失败仅进入重连）",
        ),
        e("label", { className: "dsh-mm-check" },
          e("input", { type: "checkbox", checked: form.disabled, onChange: set("disabled") }),
          "保存为禁用状态",
        ),
        e("div", { className: "dsh-mm-hint" }, "保存后热生效，无需重启 DSH；改坏会自动回滚到上一版配置。"),
        e("div", { className: "dsh-mm-formrow" },
          e("button", { className: "dsh-mm-btn", onClick: onCancel, disabled: busy }, "取消"),
          e("button", { className: "dsh-mm-btn dsh-mm-btn-primary", onClick: save, disabled: busy || !form.serverName.trim() }, busy ? "保存中…" : "保存并生效"),
        ),
      );
    }

    // ---- 单条 MCP 卡片 ----

    function EntryCard({ entry, busy, onAction, onEdit }) {
      return e("div", { className: `dsh-mm-entry${entry.enabled ? "" : " dsh-mm-entry-off"}` },
        e("div", { className: "dsh-mm-row1" },
          e("span", { className: dotClass(entry) }),
          e("span", { className: "dsh-mm-name" }, entry.serverName || entry.id),
          e("span", { className: "dsh-mm-idtag" }, `${entry.id} · ${entry.transport} · ${statusText(entry)}`),
          e("span", { className: "dsh-mm-tools" }, entry.toolCount >= 0 ? `${entry.toolCount} 个工具` : ""),
        ),
        e("div", { className: "dsh-mm-endpoint", title: endpointText(entry) }, endpointText(entry)),
        e("div", { className: "dsh-mm-actions" },
          e("button", {
            className: "dsh-mm-btn", disabled: busy,
            onClick: () => onAction("set-enabled", { id: entry.id, enabled: !entry.enabled }),
          }, entry.enabled ? "禁用" : "启用"),
          e("button", {
            className: "dsh-mm-btn", disabled: busy || !entry.enabled,
            onClick: () => onAction("reconnect", { id: entry.id }),
          }, "重连"),
          e("button", { className: "dsh-mm-btn", disabled: busy, onClick: () => onEdit(entry) }, "编辑"),
          e("button", {
            className: "dsh-mm-btn dsh-mm-btn-danger", disabled: busy,
            onClick: () => {
              if (window.confirm(`确认删除 MCP 条目「${entry.id}」？删除后热生效，工具立即下线。`)) {
                onAction("remove", { id: entry.id });
              }
            },
          }, "删除"),
        ),
      );
    }

    // ---- 主面板 ----

    function McpManagerPanel({ onClose, docked }) {
      const [snapshot, setSnapshot] = useState(null);
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState(false);
      const [editing, setEditing] = useState(undefined); // undefined=收起, null=新增, entry=编辑
      const timer = useRef(null);

      const refresh = useCallback(async () => {
        try {
          setSnapshot(await api("list"));
          setError(null);
        } catch (err) {
          setError(err.message);
        }
      }, []);

      useEffect(() => {
        void refresh();
        timer.current = setInterval(() => { void refresh(); }, 5000);
        return () => clearInterval(timer.current);
      }, [refresh]);

      const runAction = useCallback(async (action, payload) => {
        setBusy(true);
        setError(null);
        try {
          const result = await api(action, payload);
          if (result && result.hotApplied === false) {
            setError("已写入配置文件，但本次未能热生效——重启 DSH 后生效。");
          }
          await refresh();
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy(false);
        }
      }, [refresh]);

      const entries = snapshot?.entries ?? [];
      const okCount = entries.filter(isConnected).length;

      return e("div", { className: `dsh-mm-panel${docked ? " dsh-mm-docked" : ""}` },
        e("div", { className: "dsh-mm-header" },
          e("span", { className: "dsh-mm-title" }, "MCP 管理台"),
          e("span", { className: "dsh-mm-idtag" }, snapshot ? `${okCount}/${entries.length} 连通` : "加载中…"),
          e("button", { className: "dsh-mm-hbtn", onClick: () => void refresh() }, "刷新"),
          e("button", { className: "dsh-mm-hbtn", onClick: () => setEditing(null) }, "+ 新增"),
          onClose && e("button", { className: "dsh-mm-hbtn", onClick: onClose }, "关闭"),
        ),
        e("div", { className: "dsh-mm-body" },
          error && e("div", { className: "dsh-mm-error" }, error),
          editing !== undefined && e(EntryForm, {
            initial: editing,
            onCancel: () => setEditing(undefined),
            onSaved: () => { setEditing(undefined); void refresh(); },
          }),
          entries.length === 0 && snapshot && e("div", { className: "dsh-mm-empty" }, "没有发现任何 mcp-client 条目"),
          entries.map((entry) => e(EntryCard, {
            key: entry.id, entry, busy,
            onAction: runAction,
            onEdit: (x) => setEditing(x),
          })),
        ),
      );
    }

    // ---- 侧栏入口卡片 ----

    function PlugGlyph({ size }) {
      return e("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" },
        e("path", { d: "M9 2v6M15 2v6M7 8h10v4a5 5 0 0 1-10 0V8zM12 17v5" }),
      );
    }

    let layoutService = null;

    function McpManagerEntry({ variant }) {
      const rail = variant === "rail";
      const [open, setOpen] = useState(false);
      const [summary, setSummary] = useState(null);

      useEffect(() => {
        let alive = true;
        const tick = async () => {
          try {
            const data = await api("list");
            if (!alive) return;
            const ok = data.entries.filter(isConnected).length;
            setSummary(`${ok}/${data.entries.length} 连通`);
          } catch {
            if (alive) setSummary(null);
          }
        };
        void tick();
        const t = setInterval(tick, 8000);
        return () => { alive = false; clearInterval(t); };
      }, []);

      // 面板固定用右侧浮层抽屉：shell.sidepanel 是单占位槽位（knowledge-graph
      // 已占用），管理台是按需开合的工具界面，不抢常驻席位。
      return e(React.Fragment, null,
        e("button", {
          className: rail
            ? ("dsh-mm-railIcon" + (open ? " dsh-mm-railIcon-active" : ""))
            : "dsh-mm-card",
          title: summary ? "MCP 管理 · " + summary : "MCP 管理",
          "aria-label": "MCP 管理",
          "aria-expanded": open,
          onClick: () => setOpen((v) => !v),
        },
          e(PlugGlyph, { size: 18 }),
          !rail && e("span", { className: "dsh-mm-cardText" },
            e("span", { className: "dsh-mm-cardTitle" }, "MCP 管理"),
          ),
          !rail && summary && e("span", { className: "dsh-mm-badge" }, summary),
        ),
        open && e(McpManagerPanel, { docked: false, onClose: () => setOpen(false) }),
      );
    }

    const inject = ["slots", "sessions", "layout"];

    function apply(ctx) {
      layoutService = ctx.layout || null;
      ctx.effect(() => {
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.dataset.plugin = "dsh-mcp-manager";
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => style.remove();
      }, "mcp-manager: styles");

      ctx.slots.inject("sidebar.workbench", () =>
        ctx.slots.register({
          name: "sidebar.workbench",
          id: "mcp-manager",
          order: 31,
          inject: () => ({}),
        }, McpManagerEntry),
      );
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.name = "dsh-mcp-manager";
    return module.exports;
  },
});
