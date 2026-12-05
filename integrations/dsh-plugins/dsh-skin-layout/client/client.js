/*
 * dsh-skin-layout —— 皮肤布局调度层（客户端）
 *
 * 解决的问题：聊天区每种消息是 keyed slot（conversation.chat.node）注册的渲染
 * 组件，同 key 全局只有一个渲染者。若每个皮肤插件各自抢同一个 key，必有一方
 * 永远输。本运行时一次性占住 user / steering / assistant-step 三个槽
 * （priority -100 遮蔽内置），内部维护「skinId → 布局包」注册表，按当前
 * body[data-ds-skin] 分发到该皮肤自带的组件；无布局包时回落到标准渲染
 * （复刻官方 MarkdownText 渲染），因此皮肤之间零接触、互不影响。
 *
 * 皮肤插件接入：
 *   const reg = window.__dshSkinLayout;
 *   if (reg) reg.registerSkinLayout('my-skin', { UserMessage, AssistantMessage });
 *   （返回注销函数；建议在插件 effect 的 dispose 里调用）
 *   组件 props 即官方 ChatNodeViewProps：{ node, useTurnData, openFile,
 *   loadImage, loadVideo, fileMentions, t }。
 */
window.__ModuleLoader__.load({
  id: "dsh-skin-layout",
  factory: function (require) {
    "use strict";
    var exports = {};
    var React = require("react");
    var e = React.createElement;
    var useSyncExternalStore = React.useSyncExternalStore;
    var useMemo = React.useMemo;

    // 官方 markdown 渲染件（可缺省时降级）
    var MarkdownText = null, JsonBlock = null, MessageText = null;
    try { var prim = require("@deepseek-ai/dsh-client-ui-primitives"); MarkdownText = prim.MarkdownText; JsonBlock = prim.JsonBlock; MessageText = prim.MessageText; } catch (err) { console.warn("[dsh-skin-layout] ui-primitives unavailable", err); }
    var ImageGallery = null, VideoGallery = null;
    try { var att = require("@deepseek-ai/dsh-client-ui-attachment"); ImageGallery = att.ImageGallery; VideoGallery = att.VideoGallery; } catch (err) { /* 附件库缺席时跳过图/视频块 */ }

    /* ---------------- 布局包注册表 ---------------- */
    var packs = new Map();   // skinId -> { UserMessage?, AssistantMessage? }
    var listeners = new Set();
    function emit() { listeners.forEach(function (f) { try { f(); } catch (_) {} }); }
    function registerSkinLayout(skinId, pack) {
      packs.set(skinId, pack || {});
      emit();
      return function () { if (packs.get(skinId) === (pack || {})) packs.delete(skinId); packs.delete(skinId); emit(); };
    }
    function subscribe(f) { listeners.add(f); return function () { listeners.delete(f); }; }

    // 皮肤切换 = body[data-ds-skin] 变化（React 外部状态，用 useSyncExternalStore 接）
    function useActivePack() {
      return useSyncExternalStore(
        function (cb) {
          var off = subscribe(cb);
          var mo = new MutationObserver(cb);
          mo.observe(document.body, { attributes: true, attributeFilter: ["data-ds-skin"] });
          return function () { off(); mo.disconnect(); };
        },
        function () {
          var skin = document.body.getAttribute("data-ds-skin") || "default";
          return packs.get(skin) || null;
        },
        function () { return null; }
      );
    }

    /* ---------------- 标准回落渲染（≈官方外观） ---------------- */
    function PlainText(props) { return e("span", null, props.text); }
    var Md = MarkdownText || PlainText;

    function contentParts(content) {
      var texts = [], images = [], videos = [], rest = [];
      (content || []).forEach(function (b) {
        if (b && b.type === "text" && typeof b.text === "string") texts.push(b.text);
        else if (b && b.type === "image") images.push(b);
        else if (b && b.type === "video") videos.push(b);
        else rest.push(b);
      });
      return { text: texts.join(""), images: images, videos: videos, rest: rest };
    }

    function FallbackUser(props) {
      var parts = contentParts(props.node && props.node.data && props.node.data.content);
      if (!parts.text && parts.rest.length === 0 && parts.images.length === 0) return null;
      return e("div", { className: "dsl-user-row", "data-time-hover-root": true },
        e("div", { className: "dsl-user-bubble" },
          parts.text ? e(Md, { text: parts.text }) : null,
          parts.images.length > 0 && ImageGallery ? e(ImageGallery, { images: parts.images, load: props.loadImage, align: "end" }) : null,
          parts.rest.map(function (b, i) {
            return JsonBlock ? e(JsonBlock, { key: i, label: "extra", payload: b }) : null;
          })
        )
      );
    }

    function FallbackReasoning(props) {
      return e("details", { className: "dsl-reasoning" },
        e("summary", null, props.running ? "思考中…" : "思考过程"),
        e("div", { className: "dsl-reasoning-body" }, props.text));
    }

    function FallbackAssistant(props) {
      var data = props.node && props.node.data || {};
      var blocks = data.blocks || [];
      var streaming = data.status === "running";
      var interrupted = data.status === "interrupted";
      var hasVisible = streaming || interrupted || blocks.some(function (b) { return b && b.kind !== "tool-call"; });
      if (!hasVisible) return null;
      var out = [];
      for (var i = 0; i < blocks.length; i++) {
        var b = blocks[i];
        if (!b) continue;
        if (b.kind === "text") out.push(e(Md, { key: i, text: b.text, streaming: streaming }));
        else if (b.kind === "reasoning") out.push(e(FallbackReasoning, { key: i, text: b.text, running: streaming && i === blocks.length - 1 }));
        else if (b.kind === "image" && ImageGallery) out.push(e(ImageGallery, { key: i, images: [b], load: props.loadImage, align: "start" }));
        else if (b.kind === "video" && VideoGallery) out.push(e(VideoGallery, { key: i, videos: [b], load: props.loadVideo, align: "start" }));
        else if (b.kind === "tool-call") { /* 由 ChatView 分组渲染 */ }
        else if (JsonBlock) out.push(e(JsonBlock, { key: i, label: "block", payload: b.block }));
      }
      return e("div", { className: "dsl-assistant", "data-streaming": streaming || undefined },
        e("div", { className: "dsl-assistant-body" }, out,
          interrupted ? e("span", { className: "dsl-stopped" }, "已停止") : null));
    }

    /* ---------------- 内置组件委托（回落正路：直接渲染 priority 0 的官方 entry） ---------------- */
    var ctxRef = null;
    var builtinCache = {};
    function builtinFor(key) {
      if (key in builtinCache) return builtinCache[key];
      var comp = null;
      try {
        var entries = ctxRef && ctxRef.slots && ctxRef.slots.entries
          ? ctxRef.slots.entries("conversation.chat.node") : [];
        for (var i = 0; i < entries.length; i++) {
          var en = entries[i];
          var k = en.options && en.options.key;
          var p = en.options && en.options.priority !== undefined ? en.options.priority : 0;
          if (k === key && p === 0 && en.component) { comp = en.component; break; }
        }
      } catch (_) { comp = null; }
      builtinCache[key] = comp;
      return comp;
    }

    /* ---------------- 调度组件 ---------------- */
    function makeDispatcher(packKey, slotKey, Fallback) {
      return function Dispatcher(props) {
        var pack = useActivePack();
        var Comp = pack && pack[packKey];
        if (Comp) return e(Comp, props);
        var builtin = builtinFor(slotKey);
        if (builtin) return e(builtin, props);          // 委托官方渲染（像素级原样）
        return e(Fallback, props);                       // 兜底复刻（内置拿不到时）
      };
    }
    var UserDispatcher = makeDispatcher("UserMessage", "user", FallbackUser);
    var SteeringDispatcher = makeDispatcher("UserMessage", "steering", FallbackUser);
    var AssistantDispatcher = makeDispatcher("AssistantMessage", "assistant-step", FallbackAssistant);

    /* ---------------- 回落外观 CSS（无布局包时≈官方） ---------------- */
    var CSS = [
      ".dsl-user-row { display: flex; justify-content: flex-end; margin: 10px 0; }",
      ".dsl-user-bubble { max-width: 78%; background: var(--dsw-specific-bubble, #1f62ff); color: var(--dsw-alias-label-primary, #fff); border-radius: 12px; padding: 8px 14px; white-space: pre-wrap; word-break: break-word; }",
      ".dsl-assistant { margin: 10px 0; }",
      ".dsl-assistant-body { color: var(--dsw-alias-label-primary, #e8edfb); line-height: 1.9; }",
      ".dsl-reasoning { margin: 4px 0; opacity: .8; font-size: 13px; }",
      ".dsl-reasoning-body { white-space: pre-wrap; padding: 6px 0; color: var(--dsw-alias-label-secondary, #9db0d9); }",
      ".dsl-stopped { opacity: .6; font-size: 12px; }",
    ].join("\n");

    /* ---------------- 挂载 ---------------- */
    function apply(ctx) {
      ctxRef = ctx;
      ctx.effect(function () {
        var style = document.createElement("style");
        style.dataset.plugin = "dsh-skin-layout";
        style.textContent = CSS;
        document.head.appendChild(style);
        return function () { style.remove(); };
      }, "skin-layout: styles");

      // priority -100：遮蔽内置（priority 0，同 key 同 priority 会 throw，不同则最低者渲染）
      // locale "conversation"：透传完整 props（含 t）。单槽失败不拖垮整体。
      var pairs = [["user", UserDispatcher], ["steering", SteeringDispatcher], ["assistant-step", AssistantDispatcher]];
      pairs.forEach(function (pair) {
        try {
          ctx.slots.inject("conversation.chat.node", function () {
            return ctx.slots.register({ name: "conversation.chat.node", key: pair[0], locale: "conversation", priority: -100 }, pair[1]);
          });
        } catch (err) { console.warn("[dsh-skin-layout] register " + pair[0] + " failed", err); }
      });
    }

    // 皮肤插件登记口（全局 + cordis 服务双通道，全局通道无加载时序问题）
    window.__dshSkinLayout = { registerSkinLayout: registerSkinLayout, version: "0.1.0" };
    console.log("[dsh-skin-layout] layout dispatcher registered");

    exports.apply = apply;
    exports.inject = ["slots"];
    exports.name = "dsh-skin-layout";
    return exports;
  },
});
