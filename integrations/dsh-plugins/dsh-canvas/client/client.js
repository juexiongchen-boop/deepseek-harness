/* dsh-canvas client bundle: hand-written lazy-CJS factory for the DSH web
   module table (same shape tsdown emits). Registers the canvas as a session
   conversation view — a tab in the session header — that renders the canvas
   app (/canvas/) inline in the center view area, scoped to the current
   session's workspace (cwd). */
window.__ModuleLoader__.load({
  id: "dsh-canvas",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const React = require("react");
    const e = React.createElement;

    const css = [
      /* Full-bleed, fixed-height host (mirrors the trajectory view's .root):
         fills the conversation viewArea while the composer floats over it. */
      ".dsh-canvas-view{box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;height:100%;min-height:0;width:100%;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}",
      ".dsh-canvas-bar{flex:none;display:flex;align-items:center;gap:10px;height:36px;padding:0 8px 0 12px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}",
      ".dsh-canvas-bar svg{flex:none}",
      ".dsh-canvas-title{flex:1;min-width:0;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".dsh-canvas-topbtn{flex:none;display:inline-flex;align-items:center;justify-content:center;height:26px;min-width:26px;padding:0 8px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);font-size:12px;cursor:pointer;text-decoration:none;font-family:inherit}",
      ".dsh-canvas-topbtn:hover{background:var(--dsw-alias-button-hover-fill,#4176e6);color:var(--dsw-alias-button-hover-fg,#ffffff)}",
      ".dsh-canvas-frame{flex:1;border:none;width:100%;min-height:0;background:#fff}",
      ".dsh-canvas-empty{flex:1;display:flex;flex-direction:column;gap:8px;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary);font-size:13px;padding:24px;text-align:center}",
    ].join("");
    const styleTagId = "dsh-canvas/styles";
    if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(styleTagId) + "]") === null) {
      const tag = document.createElement("style");
      tag.dataset.plugin = "dsh-canvas";
      tag.dataset.pluginCss = styleTagId;
      tag.textContent = css;
      document.head.appendChild(tag);
    }

    function CanvasGlyph(props) {
      const size = props.size || 16;
      return e("svg", { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
        e("rect", { x: 1.5, y: 2.5, width: 13, height: 11, rx: 2, stroke: "currentColor", "stroke-width": 1.3 }),
        e("path", { d: "M4.5 10.2 6.8 7.6l1.9 2 1.6-1.7 1.2 2.3", stroke: "currentColor", "stroke-width": 1.3, "stroke-linecap": "round", "stroke-linejoin": "round" }),
        e("circle", { cx: 5.4, cy: 5.6, r: 0.9, fill: "currentColor" }));
    }

    /**
     * Session-scoped conversation view. The framework supplies `sessionId`
     * (SessionStandardProps) and `useSessions` (GlobalStandardProps); both
     * selections return primitives so the hook results stay referentially
     * stable across session-list updates.
     */
    function CanvasView(props) {
      const sessionId = props.sessionId;
      const useSessions = props.useSessions;
      const projectDir = useSessions((s) => {
        const summary = s.byId[sessionId];
        return summary && summary.cwd ? summary.cwd : "";
      });
      const title = useSessions((s) => {
        const summary = s.byId[sessionId];
        return summary && summary.displayTitle ? summary.displayTitle : "DSH Canvas";
      });

      let body;
      if (projectDir === "") {
        body = e("div", { className: "dsh-canvas-empty" },
          e("div", null, "画布需要关联一个带工作区的会话。"),
          e("div", null, "请先在左侧选择一个工作区（或新建会话并选择工作目录），再打开画布。"));
      } else {
        body = e("iframe", {
          key: sessionId,
          className: "dsh-canvas-frame",
          src: "/canvas/?sessionId=" + encodeURIComponent(sessionId)
            + "&projectDir=" + encodeURIComponent(projectDir)
            + "&title=" + encodeURIComponent(title),
          title: "DSH Canvas",
          allow: "clipboard-read; clipboard-write",
        });
      }

      return e("div", { className: "dsh-canvas-view", "data-conversation-composer-overlay": "" },
        e("div", { className: "dsh-canvas-bar" },
          e(CanvasGlyph, { size: 15 }),
          e("div", { className: "dsh-canvas-title" }, title),
          projectDir !== ""
            ? e("a", {
                className: "dsh-canvas-topbtn",
                href: "/canvas/?sessionId=" + encodeURIComponent(sessionId)
                  + "&projectDir=" + encodeURIComponent(projectDir),
                target: "_blank",
                rel: "noreferrer",
              }, "新窗口打开")
            : null),
        body);
    }

    /**
     * Client plugin body: register the canvas as a conversation view tab.
     * `ctx.slots.inject` defers registration until ui-conversation declares the
     * `conversation.view` slot, so load order cannot throw the undeclared-slot
     * error (the same pattern the previous sidebar.workbench registration used).
     * @param {import('@deepseek-ai/dsh-client-runtime/client').ClientContext} ctx
     */
    function apply(ctx) {
      ctx.slots.inject("conversation.view", () =>
        ctx.slots.register({
          name: "conversation.view",
          id: "canvas",
          order: 40,
          label: "画布",
          // 画布 tab 激活时 composer 停靠为 40px 细条（聚焦/输入时展开），
          // 画布工具栏不被悬浮遮挡（ui-conversation FR-5）。
          composerMode: "dock-slim",
        }, CanvasView),
      );
    }

    exports.apply = apply;
    exports.inject = ["slots"];
    exports.name = "dsh-canvas";
    return module.exports;
  },
});
