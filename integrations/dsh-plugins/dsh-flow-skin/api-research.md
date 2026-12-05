# DSH Web 客户端插件 API 调研报告

> 调研对象：F:\DeepseekHarness\deepseek-harness（monorepo，客户端代码在 apps/web 和 packages/client/* 下）
> 方式：只读源码，未修改任何文件。所有结论附文件路径 + 行号 + 关键代码摘录。

```mermaid
flowchart TD
  subgraph Boot["模块系统 packages/client/modules"]
    ML["window.__ModuleLoader__.load(id, factory)"] --> REQ["makeRequire: seed → static → memoized factory"]
  end
  subgraph Slots["slot 系统 ui-slots + runtime/slots.ts"]
    CORE["SlotCore 纯注册表<br/>kind: single/list/keyed/chain"] --> REG["SlotRegistry cordis 服务<br/>ctx.slots.register / inject"]
  end
  subgraph Chat["ui-conversation"]
    CV["ChatView 平铺节点流<br/>data-chat-flow"] --> SEAT["ChatNodeSeat<br/>conversation.chat.node keyed"]
    SEAT --> TT["turn-tail 节点<br/>conversation.chat.turnTail chain"]
    ROOT2["ConversationRoot"] --> COMP["conversation.composer chain<br/>fallback = composer.bar InputBar"]
  end
  classDef boot fill:#e0e7ff,stroke:#4338ca,stroke-width:2px,color:#0f172a
  classDef slot fill:#ede9fe,stroke:#6d28d9,stroke-width:2px,color:#0f172a
  classDef chat fill:#dcfce7,stroke:#15803d,stroke-width:2px,color:#0f172a
  class ML,REQ boot
  class CORE,REG slot
  class CV,SEAT,TT,ROOT2,COMP chat
```

---

## 1. slot 系统

**核心实现**：
- `packages/client/ui-slots/src/index.ts`（SlotCore 纯注册表，含注册语义、声明台账、加载期校验、卸载级联）
- `packages/client/runtime/src/client/slots.ts`（cordis Service 包装层 SlotRegistry，提供 `ctx.slots.register / inject / renderSlot / snapshot / subscribe / entriesOfSlot`）

**kind / scope 两个轴**（`ui-slots/src/index.ts:88, 91`）：

```ts
/** Slot cardinality: single occupant, ordered list, key-dispatched, or selector-routed chain. */
export type SlotKind = 'single' | 'list' | 'keyed' | 'chain'
/** Slot data context: global, current-session-optional, or strict session-bound. */
export type SlotScope = 'root' | 'session-maybe' | 'session'
```

**注册姿势**：`ctx.slots.inject(key, callback)`（`runtime/src/client/slots.ts:143`）等待某 slot 被声明后同步执行回调，声明坍缩时自动处置。插件的标准注册姿势：

```ts
// ui-conversation/src/client/chat/register-node-renderers.ts:16-17
ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
  { name: 'conversation.chat.node', key: 'user', locale: NS }, UserMessageNodeView))
```

**遮蔽（shadowing）语义**（`ui-slots/src/index.ts:799-823`）：single/keyed/list 同 cell 多 entry 共存于不同 priority，升序排序后**最低 priority 者渲染**；同 cell 同 priority 重复注册抛错。chain 无遮蔽，由 `select` 选择器竞选。

**完整 slot name 清单**：

| slot | kind/scope | 声明处 |
|---|---|---|
| `root` | single/root | `runtime/src/client/slots.ts:41`（⚠️ 注释明令禁止注册：会遮蔽整个 AppFrame；要全局浮层请用 `shell.overlay`） |
| `sidebar` / `conversation` / `details` / `shell.sidepanel` / `shell.overlay` | single/…（overlay 是 list/root） | `packages/client/ui-layout/src/client/index.ts:49-97` |
| `sidebar.workspaces` | single/root | `ui-sidebar/src/client/contract/slots.ts:24`（ui-workspace 占用） |
| `sidebar.settings` | single/root | 同文件 `:30`（ui-settings 占用） |
| `sidebar.footer.action` | list/root | 同文件 `:35` |
| `sidebar.workbench` | list/root | 同文件 `:44`（工作台：成果日历/看板/画布等工具插件挂这里） |
| `sidebar.todo` | single/root | 同文件 `:52`（ui-todo 占用） |
| `conversation.session` | single/session | `ui-conversation/src/client/contract/slots.ts:44` |
| `conversation.session.header` | single/session | `:52` |
| `conversation.session.header.actions` | list/session | `:63` |
| `conversation.session.header.utilities` | list/session | `:68` |
| `conversation.view` | list/session（视图页签环） | `:76` |
| **`conversation.chat.node`** | keyed/session，hookContext=nodeKey | `:78-85` |
| `conversation.chat.commandview` | keyed/session | `:94` |
| **`conversation.chat.turnTail`** ✅ | **chain**/session，owner=`TurnTailOwnerProps` | `:101` |
| **`conversation.chat.assistant-actions`** | list/session，owner=`{ messageId }` | `:109-113` |
| `conversation.details.tool` | single/session | `:124` |
| **`conversation.composer`** ✅ | **chain**/session，owner=`ComposerChainProps` | `:132` |
| `conversation.hero.workspace` / `conversation.hero.agentPreset` | single/root | `:139-145` |
| `conversation.input.overlay` | 在 ui-input-trigger 包 merge（`:146-150` 注释说明依赖方向约束） | ui-input-trigger |
| `conversation.input.dock` | list/session，owner=`InputZone` | `:161`（卡上方整行，排队/待办/goal 条） |
| `conversation.composer.dock` | list/session | `:170`（卡下方统计行，官方占用者 StatsLine） |
| `conversation.input.left` / `conversation.input.right` | list/session | `:179, 187`（卡内工具行左右端） |
| **`conversation.composer.bar`** | single/session-maybe（InputBar 本体座位） | `:201` |
| `conversation.input.plan` / `conversation.input.model` | single/session | `:211, 221`（工具行具名座位） |
| `tool.call.toolview` | keyed/session | `ui-tool/src/client/apply.ts:28` |

**重要辨析**：没有叫 `turn-tail` 的 slot；turn-tail 是消息流里的一个**节点 kind**（`conversation.chat.node` 的 key `'turn-tail'`），它内部再声明 `conversation.chat.turnTail`（chain）和 `conversation.chat.assistant-actions`（list）两个子 slot：

```ts
// register-node-renderers.ts:40-48
ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
  name: 'conversation.chat.node',
  key: 'turn-tail',
  locale: NS,
  children: {
    'conversation.chat.turnTail': { kind: 'chain', scope: 'session' },
    'conversation.chat.assistant-actions': { kind: 'list', scope: 'session' },
  },
}, TurnTailNodeView))
```

**`conversation.chat.node` 的 SlotMap 条目**（`slots.ts:78-85`）：

```ts
'conversation.chat.node': {
  kind: 'keyed'
  scope: 'session'
  owner: ChatNodeOwnerProps
  keyProps: { [Kind in ChatNodeKind]: { node: ChatNode<Kind> } }
  hookContext: string
  inject: ChatNodeTurnDataInjected
}
```

**ChatNodeViewProps 完整字段构成**（`slots.ts:372-373`）：

```ts
/** Full props of one registered keyed Chat business renderer. */
export type ChatNodeViewProps<Kind extends ChatNodeKind = ChatNodeKind> =
  PropsRuntime<'conversation.chat.node', Kind> & PropsLocale<'conversation'>
```

展开后 = 以下份额的交集：

```ts
// ① owner 份额 ChatNodeOwnerProps（slots.ts:356-369，由 ChatNodeSeat 在渲染点传入）
export interface ChatNodeOwnerProps {
  selectedCallId?: CallId | undefined   // 共享 details store 选中的工具调用
  cwd?: string | undefined              // 会话工作区根，工具摘要显示相对路径
  openFile: (path: string) => void
  inspectCall: (callId: CallId) => void
  forkAt: (seq: number) => void
  loadImage: (attachment: ImageAttachmentRef) => Promise<string>   // 会话授权的历史图
  loadVideo: (attachment: VideoAttachmentRef) => Promise<string>
  fileMentions: (owner: TurnTailOwnerProps) => MarkdownFileMentions | undefined
}

// ② keyProps（按 kind 分派）：{ node: ChatNode<Kind> } —— node.data 类型见下

// ③ slot 级 inject：hooks.turnData → 组件侧 useTurnData（slots.ts:344-353）
export type UseChatNodeTurnData = <Key extends Extract<keyof ConversationTurnDataMap, string>>(
  key: Key,
) => Readonly<ConversationTurnDataMap[Key]> | undefined
export interface ChatNodeTurnDataInjected {
  hooks: { turnData: SlotHookFactory<'conversation.chat.node', UseChatNodeTurnData> }
}

// ④ session 标准套件（runtime/src/client/index.ts:130-136）
interface SessionStandardProps {
  useSession: SnapshotSelectorHook<ConversationSnapshot>
  sessionId: SessionId
  useProjection: UseProjection
}

// ⑤ global 标准套件（runtime/src/client/index.ts:146-150）
interface GlobalStandardProps {
  useSessions: SnapshotSelectorHook<SessionListState>
  useWorkspaces: SnapshotSelectorHook<WorkspaceListState>
}

// ⑥ PropsLocale<'conversation'>：t（namespace 绑定的翻译函数）
```

**`node.data` 结构**（`ui-conversation/src/client/contract/chat-nodes.ts`，按 kind 分派）：

```ts
// 'assistant-step'（:21-29）
export interface AssistantChatData {
  readonly status: 'running' | 'settled' | 'interrupted'
  readonly turn: number
  readonly step: number
  readonly blocks: readonly AssistantBlock[]
  readonly time: number
  readonly usage?: unknown
  readonly finalNode?: AssistantMessageNode
}

// 'turn-tail'（:54-64）
export interface TurnTailChatData {
  readonly turn: number
  readonly seq: number
  readonly time: number
  readonly closing: FinalAssistantChatData | null  // 该轮最后一个定稿 assistant
  readonly branchUnavailable: boolean
  readonly ttftMs?: number
  readonly tokensPerSecond?: number
}

// 其余：'user'/'steering' → UserMessageNode；'context' → ContextMessageNode；
// 'tool-call' → ToolChatData{ root: ToolCallBlock }；'model-retry' → RetryChatData；
// 'turn-error' / 'turn-max-tokens' / 'compaction' / 'manual-compaction' / 'unknown' 等
// ChatNodeDataMap 是 merge 可扩展的注册表（:7）
```

**`useTurnData` 绑定工厂**（`ui-conversation/src/client/apply.ts:78-90`）：

```ts
const CHAT_NODE_INJECT: ChatNodeTurnDataInjected = {
  hooks: {
    turnData: ({ useSession }, nodeKey) => function useTurnData(key) {
      return useSession((snapshot) => {
        const location = snapshot.chat.nodes.get(nodeKey)?.location
        return location?.kind === 'turn' || location?.kind === 'step'
          ? location.turn.data.get(key)
          : undefined
      })
    },
  },
}
```

`ConversationTurnDataMap` 由各插件 merge 扩展（如 ui-deliverables 注册 `'deliverables'` key，`ui-deliverables/src/client/turn-deliverables.ts:136`）。

## 2. chain 系统与官方 composer

**chain API 不是 `ctx.chain`**——它就是 slot 的一种 kind（`kind: 'chain'`）。注册时必填纯函数路由选择器（`ui-slots/src/index.ts:246-257`）：

```ts
/** Chain-entry selector: ... the first non-null return elects its entry
 *  and becomes the component's `matched` prop; `null` passes to the next
 *  entry; all-null falls to the owner's ChainRenderOpts fallback.
 *  MUST be pure — a function of the owner props only ... */
export type ChainSelect<O extends object, M> = (owner: O) => M | null
```

渲染侧（`ui-slots/src/index.ts:233-244, 357`）：

```ts
export interface ChainRenderOpts {
  fallback?: ReactNode
  /** Keep the fallback permanently mounted: an election hides it (wrapped,
   *  display:none) instead of unmounting it ... Sole consumer today: the
   *  'conversation.composer' chain. */
  overlay?: boolean
}
// PropsRenderSlots 中：
renderSlotChain: <K extends ChainKeysOf<S>>(key: K, owner: OwnerOf<K>, opts?: ChainRenderOpts) => ReactNode
```

**`conversation.composer` chain 存在**，声明在 `ui-conversation/src/client/apply.ts:202`：

```ts
'conversation.composer': { kind: 'chain', scope: 'session' },
'conversation.composer.bar': { kind: 'single', scope: 'session-maybe' },
```

渲染点在 `ui-conversation/src/client/skeleton/ConversationRoot.tsx:171-175`：

```tsx
const composer = renderSlotChain(
  'conversation.composer',
  { interactions: pending, session },
  { fallback: composerBar, overlay: true },
)
```

chain 货币（owner props）类型（`slots.ts:560-564`）：

```ts
export interface ComposerChainProps {
  interactions: readonly PendingInteraction[]
  session: ConversationSnapshot | undefined
}
```

现有 chain 入选者：
- 审批面板 `ApprovalPanel`：`apply.ts:374`，`selectApproval`（`:108-109`）+ priority 1
- 用户提问 `QuestionComposer`：`ui-user-questions/src/client/index.ts:57`，`select: selectQuestion`

fallback 是 `conversation.composer.bar` 槽位上的 **InputBar**（`apply.ts:279` 注册）。

**官方 composer 实现**：`packages/client/ui-conversation/src/client/skeleton/InputBar.tsx`（957 行）。关键 DOM 结构：

```tsx
// InputBar.tsx:799-805 —— 卡片容器
<div ref={cardRef}
  className={clsx(css.card, workspaceTrigger && css.cardWorkspaceTrigger)}
  data-composer-card
  onClick={workspaceTrigger ? onRequestWorkspace : undefined}>

// :832-868 —— 双层文字结构
<div ref={scrollRef} className={css.scroll} data-input-scroll>
  <div className={css.grow}>
    <div aria-hidden className={css.backdrop} data-input-backdrop>{backdrop}</div>
    <textarea ref={inputRef} className={css.input}
      data-phase={input?.phase ?? 'inert'}   // :844
      ... />
    <div ref={mirrorRef} aria-hidden className={css.mirror} data-input-mirror>{`${draft}\n`}</div>
  </div>
</div>

// :871-935 —— 工具行
<div className={css.row}>
  <div className={css.tools}>
    <button className={css.add} aria-label={t('input.commands')} ...><IconPlusOutline16 /></button>  // +号命令菜单
    <div className={css.modes}>{accessSelect}{renderSlot('conversation.input.plan', { locked })}</div>
    {leftItems}   // conversation.input.left 槽内容
  </div>
  <div className={css.trailing}>
    {renderSlot('conversation.input.model', { locked: modelSeatLocked })}
    {rightItems}  // conversation.input.right 槽内容
    {interruptible && <button className={css.primary} aria-label={t('input.stop')} .../>}
    <button className={css.primary} aria-label={primaryLabel} .../>   // 发送主按钮
  </div>
</div>
```

外层座位在 ConversationRoot（`ConversationRoot.tsx:181-185`），其高度发布为 CSS 变量供浮动控件避让（`:46-48`）：

```tsx
const composerSeat = (
  <div ref={seatResizeRef} className={css.composerSeat} data-composer-seat="">
    {composer}
  </div>
)
// :47  scroller.style.setProperty('--dsh-composer-height', `${seat.offsetHeight}px`)
```

**语音录制**：不在 InputBar 内，由 `ui-voice-input` 包注册进两个 slot（`packages/client/ui-voice-input/src/client/index.ts:305-310`）：

```ts
ctx.slots.inject('conversation.input.right', () => ctx.slots.register(
  { name: 'conversation.input.right', id: 'voice-mic', order: 5 }, ...))
ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register(
  { name: 'conversation.input.overlay', id: 'voice-live', order: 5 }, ...))
```

**附件**：`AttachmentRail` + `DropOverlay` + `ImageLightbox/VideoLightbox`（`@deepseek-ai/dsh-client-ui-attachment` 包），图片进出走 `ComposerBarInjected` 的 `addImages/removeImage/draftImages`（`slots.ts:495-535`）。

## 3. assistant-step 官方组件

文件：`packages/client/ui-conversation/src/client/chat/AssistantNodeView.tsx`（注册于 `register-node-renderers.ts:23`，key `'assistant-step'`）。**它只渲染 `AssistantMarkdown`**：

```tsx
// AssistantNodeView.tsx:6-34
export const AssistantNodeView = memo(function AssistantNodeView({
  node, useTurnData, openFile, loadImage, loadVideo, fileMentions, t,
}: ChatNodeViewProps<'assistant-step'>) {
  const data = node.data
  const tail = useTurnData('turn-tail')
  // ...仅当自己是定稿轮的收尾消息时才解析 fileMentions
  return (
    <AssistantMarkdown
      blocks={data.blocks}
      streaming={data.status === 'running'}
      interrupted={data.status === 'interrupted'}
      loadImage={loadImage} loadVideo={loadVideo} mentions={mentions} t={t}
    />
  )
})
```

`AssistantMarkdown`（同目录 `AssistantMarkdown.tsx`）按 blocks 顺序渲染：`MarkdownText`（text）、`ReasoningRow`（reasoning）、`ImageGallery`/`VideoGallery`（连续同类型合并成组，`:74-104`）、`JsonBlock` 兜底；**tool-call block 不在此渲染**（`:106-107` 直接 break，由 ui-tool 分组渲染）；根容器 `<div className={css.root} data-streaming={streaming || undefined}><div className={css.body}>...`。

**附属功能其实都在 turn-tail 节点上**（`TurnTailNodeView.tsx`），不在 assistant-step 里：

```tsx
// TurnTailNodeView.tsx:35-52
return (
  <div className={css.root} data-turn-tail={data.turn} data-time-hover-root>
    {tail}   {/* renderSlotChain('conversation.chat.turnTail', owner) —— 产物 chips */}
    <MessageIconActions
      text={assistantText(closing.blocks)}
      time={closing.time} runMs={runMs} ttftMs={data.ttftMs} tokensPerSecond={data.tokensPerSecond}
      clock="end"
      onBranch={() => { forkAt(closing.finalNode.seq) }}
      branchUnavailable={data.branchUnavailable || hasLaterChatNode}
      extraActions={assistantActions}   {/* renderSlot('conversation.chat.assistant-actions', { messageId }) */}
      t={t}
    />
  </div>
)
```

- **轮次操作行** = `MessageIconActions`（`MessageIconActions.tsx`）：复制按钮（copy→check 1s 反馈，`writeClipboard`）、分支 fork 按钮（`onBranch`/`branchUnavailable`）、时钟（`· Ran for 15s · TTFT 1.2s · 34 tok/s`）。**没有重试按钮**——重试是 `model-retry` 节点的倒计时行（`MessageItem.tsx:56-120` ModelRetryItem）。
- **产物 chips**：`conversation.chat.turnTail` chain，官方占用者是 ui-deliverables 的 `ProducedFiles`（`ui-deliverables/src/client/index.ts:41-52`，`select: selectProducedFiles`）。
- **工具调用分组**：ui-tool 包的 `ToolCallTree`（注册到 `conversation.chat.node` key `'tool-call'`，`ui-tool/src/client/apply.ts:23-30`），它还声明子 slot `tool.call.toolview`（keyed，bash/read/file-mutation/search/web/todo/ask-question 各有原子 toolview）。
- **消息级附加动作**：`conversation.chat.assistant-actions` list，官方占用者 ui-message-feedback 的赞/踩（`ui-message-feedback/src/client/index.ts:60-77`，id `'feedback'`）。

**「接回」途径（由易到难）**：
1. **chain 落选即回落**：turnTail/composer chain 的 select 返回 null 即回落官方渲染；组件报错被 entry boundary 捕获上报（chain 崩溃不退位，`ui-slots/src/index.ts:1082-1106`）。
2. **子组件 export**：`AssistantMarkdown`、`MessageIconActions`、`ProducedFiles` 都是命名 export，接管组件可直接 import 复用再包一层。
3. **keyed 遮蔽**：对 `conversation.chat.node` 的 `'assistant-step'` key 用更高 priority 注册接管组件（低 priority 渲染）；官方组件仍在册，你的 disposer 一撤就自动回落——即 `dsh-chat-slot-takeover` 技能的玩法。
4. **turn-tail 整条接管**：key `'turn-tail'` 同理可遮蔽，但要自己接回 `renderSlotChain('conversation.chat.turnTail')` + `MessageIconActions`，否则产物 chips 和复制/分支全丢。

## 4. turn 容器与消息流 DOM

**没有 turn 容器组件**——消息流是**平铺的节点列表**。`ChatView.tsx:382-398` 对 `order` 里每个 nodeKey 渲染一个 `ChatNodeSeat`，不存在包一层 turn 的容器。「一轮对话」的尾部锚点就是 turn-tail 节点本身。

```tsx
// ChatView.tsx:366-368, 382-398
<div className={css.root}>
  <div ref={listRef} className={css.scroll}>
    <div ref={columnRef} className={css.column} data-chat-flow="">
      {order.map(nodeKey => (
        <ChatNodeSeat key={nodeKey} nodeKey={nodeKey} useSession={useSession}
          selectedCallId={selectedCallId} cwd={cwd} openFile={openFile}
          inspectCall={inspectCall} forkAt={forkAt} loadImage={loadImage}
          loadVideo={loadVideo} fileMentions={fileMentions} renderSlot={renderSlot} t={t} />
      ))}
```

每个节点的 DOM 包裹（`ChatNodeSeat.tsx:43-60`）：

```tsx
<div
  className={css.flowItem}
  data-chat-anchor-key={routedNode.key}
  data-chat-flow-key={routedNode.key}
  data-chat-flow-kind={routedNode.kind}
>
  {renderSlot('conversation.chat.node', routedOwner, {
    entryKey: routedNode.kind,
    hookContext: nodeKey,
    fallback: <JsonBlock ... />,   // 未知 kind 的 JSON 兜底
  })}
</div>
```

- **user/steering 气泡**：`MessageItem.module.css` 的 `.userRow > .userStack > .bubble`，带 `data-pending-steering`、`data-ref-chip="subagent|skill"`（`MessageItem.tsx:201-208, 173`），右对齐 + IconActions（clock="start"）。
- **assistant**：`AssistantMarkdown` 的 `css.root[data-streaming] > css.body`。
- **turn-tail**：`data-turn-tail={turn}` + `data-time-hover-root`。
- **滚动宿主**：ConversationRoot 的 `data-conversation-scroll`（`ConversationRoot.tsx:190`）。
- **运行中指示器**：`css.turnStatus`（"Deep diving..."，`ChatView.tsx:130-140`）；回到底部按钮 `css.toBottom`（`:409-424`）。

## 5. 皮肤 token 系统

**`ctx.theme.registerSkin(definition)`**（`ui-theme/src/client/index.ts:284-297`）：

```ts
/** One selectable visual skin — an orthogonal, whole-interface style ...
 *  keyed on `body[data-ds-skin='<id>']`. */
export interface SkinDefinition {
  /** Skin id (the setSkin argument; `default` is reserved for "no skin"). */
  id: string
  /** Force this color scheme while the skin is active ... */
  colorScheme?: 'light' | 'dark'
  /** Bilingual display label for the Appearance row. */
  label: { zh: string; en: string }
}

// ThemeRuntime.registerSkin（:284-297）：
// 重复 id 抛错；'default' 保留；返回 disposer；
// dispose 激活中的皮肤会把皮肤重置回 default
registerSkin(definition: SkinDefinition): () => void
```

配套 API：
- `register(ThemeDefinition)`（`:324-339`）：主题 = `{id, colorScheme, tokens}`，tokens 是 alias 层覆盖
- `overrideTokens(source, tokens)`（`:357-366`）：按来源叠 token 层，值必须是 `{light, dark}` 对，裸字符串抛教学性错误（`:417-437`）
- `setTheme(id)` / `setSkin(id)`（`:252-275`）、`getTheme()`、`theme/change` 事件

**token 清单**：
- 内置 inspect 目录 13 个（`index.ts:150-164` BUILTIN_INSPECT_TOKENS）：`--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1/2`、`--dsw-alias-bg-overlay`、`--dsw-alias-border-l1/l2`、`--dsw-alias-brand-primary`、`--dsw-alias-label-primary/secondary`、`--dsw-alias-state-error/success/warn-primary`、`--dsw-specific-sidebar-fill`
- 完整 token 全集在 `ui-theme/src/styles/design-platform.css`（实测枚举）：
  - `--dsw-alias-*` 约 78 个：bg-base / bg-layer-1~3 / bg-mask-1~3 / bg-mask-drop / bg-mask-photo / bg-module-platform / bg-multi-select / bg-overlay / bg-skeleton；border-inverted / inverted2 / l1~l4 / l2-darkmode-thin；brand-primary / brand-primary-invert / brand-text；button-contrast-fill / elevated-fill / floating-fill / floating-hover / ghost-active-border/fill/hover / hover-fg / hover-fill / info-fill / info-hover / primary-dimmed / primary-fill / primary-hover / tool-bar-fill / tool-bar-fill-invisible / tool-bar-hover；interactive-bg-active / hover / hover-accent / hover-danger / hover-solid；label-caption / dimmed / primary / primary-bluish / primary-dimmed / primary-foreground / primary-inverted / secondary / tertiary；markdown-citation / code-block / code-block-banner / code-segment-selected / code-segment-unselected / inline-code / placeholder / tag；scrollbar-bg-l1/l2 / scrollbar-hover-l1/l2；state-business-primary/tertiary / state-error-primary/secondary / state-success-primary/secondary/tertiary / state-warn-label / state-warn-primary/secondary/tertiary；toast-bg / tooltip-bg
  - `--dsw-specific-*` 11 个：bubble、bubble-highlight、input-major、login-input、menu、selector、sidebar-fill、sidebar-nav-item-active、sidebar-nav-item-active-accent、sidebar-nav-item-hover、tip

**`body[data-ds-skin]` 设置时机**：`ui-layout/src/client/theme-presenter.ts:44-63`：

```ts
// theme-presenter.ts:13, 20
export const DARK_ATTRIBUTE = 'data-ds-dark-theme'
export const SKIN_ATTRIBUTE = 'data-ds-skin'

// :44-60 apply(snapshot)
const skinDef = snapshot.skins.find(s => s.id === snapshot.skin)
const scheme = skinDef?.colorScheme ?? snapshot.active.colorScheme
document.documentElement.style.colorScheme = scheme
if (scheme === 'dark') body.setAttribute(DARK_ATTRIBUTE, '')
else body.removeAttribute(DARK_ATTRIBUTE)
if (skinDef !== undefined) body.setAttribute(SKIN_ATTRIBUTE, skinDef.id)
else body.removeAttribute(SKIN_ATTRIBUTE)   // 无皮肤/default 时移除属性
for (const [name, value] of Object.entries(snapshot.active.tokens)) {
  body.style.setProperty(name, value)   // active.tokens 写成 body 内联 CSS 变量
}
```

调用点：`ui-layout/src/client/index.ts:169-176`——启动即 `presenter.apply(ctx.theme.getTheme())`，并订阅 `theme/change` 持续同步；fiber 卸载时 `presenter.dispose()` 全量回收。

官方示例皮肤注册（`ui-theme/src/client/index.ts:472-476`）：

```ts
const disposeNeumorphism = theme.registerSkin({
  id: 'neumorphism',
  colorScheme: 'light',
  label: { zh: '新拟态', en: 'Neumorphism' },
})
// 样式在 ui-theme/src/styles/neumorphism.css，keyed on body[data-ds-skin='neumorphism']
```

## 6. sidebar / 右下浮层

**侧栏外壳**：`packages/client/ui-sidebar/src/client/SidebarRoot.tsx` + `SidebarRoot.module.css`。
- 类名：`.root` / `.collapsed` / `.quietBars` / `.wide` / `.railIn` / `.iconButton` / `.regionArea` / `.footArea` / `.fading` 等
- 时钟是外壳自带的 `useClock()`（`SidebarRoot.tsx:37-55`，整秒对齐 HH:MM:SS）
- 折叠 = 滑动 + 交叉淡入淡出，56px rail 模式
- 声明的子 slot（`ui-sidebar/src/client/contract/slots.ts:24-52`）：

| slot | 占用者 | 内容 |
|---|---|---|
| `sidebar.workspaces`（single） | ui-workspace | 工作区/会话浏览区（搜索、列表、对话框） |
| `sidebar.todo`（single） | ui-todo | 待办板块（计数徽章 + 清单 + 输入） |
| `sidebar.workbench`（list） | 各工具插件 | 工作台：成果日历/看板/画布等入口卡 |
| `sidebar.settings`（single） | ui-settings | 底部设置入口 |
| `sidebar.footer.action`（list） | 可选 | 设置旁的附加动作 |

**右下浮层**：都注册进 **`shell.overlay`**（list/root slot），由 AppFrame 渲染（`ui-layout/src/client/AppFrame.tsx:210-211`）：

```tsx
<div className={css.overlayLayer} data-shell-overlay>
  {renderSlot('shell.overlay', {})}
</div>
```

- **用量监控**：`ui-usage-monitor/src/client/UsageMonitorPopup.tsx`，注册 `id:'usage-monitor', order:100`（`client/index.ts:80-94`），数据来自 `tokenUsage` projection + `remote.usageMonitor.balance`
- **版本历史**：`ui-git-history/src/client/GitHistoryPopup.tsx`，注册 `id:'git-history', order:90`（`client/index.ts:74-99`），数据来自 `remote.gitHistory.log/branches/status`
- 两者 module.css 类名几乎同构：`.card / .pill / .header / .dragging / .dot`（z-index 1000、可拖拽浮卡、pointer-events:auto）

**CSS Modules 哈希前缀对照**（已用构建产物实证，模式 `<hash>_<local>`，hash 按 module.css 文件维度生成）：
- `Hs9FYq_` → `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css`。实证（`ui-conversation/lib/client.js` 内 `\0dsh-css:...ConversationRoot.module.css.mjs` 段）：`.Hs9FYq_root{background:var(--dsw-alias-bg-base);--dsh-chat-content-width:748px;--dsh-composer-card-max-width:calc(var(--dsh-chat-content-width) + 32px);...}`
- `AmGqDq_` → `packages/client/ui-sidebar/src/client/SidebarRoot.module.css`。实证：`.AmGqDq_root{--dsh-sidebar-inline-padding:12px;height:100%;...background:var(--dsw-specific-sidebar-fill);...}`
- 注意：这些类不进 `apps/web/dist` 的主 CSS——插件 CSS 内联在各自 `lib/client.js` 里，随 `__ModuleLoader__` 工厂物化时注入 `<style data-plugin=...>`（`modules/src/client/system.ts:41-51` claimStyles）。

## 7. 客户端插件加载机制

**`window.__ModuleLoader__.load({id, factory})`**：`packages/client/modules/src/client/system.ts:86-96` 安装注册槽；bundle 到达只是登记 factory，首次 require/import 时才物化（同步、memoize，`:114-133`）：

```ts
// system.ts:86-96
const win = globalThis as DshWindow
if (win.__ModuleLoader__ !== undefined) throw new Error('...double boot?')
win.__ModuleLoader__ = {
  load: (handoff: ClientPluginHandoff): void => {
    if (this.factories.has(handoff.id)) throw new Error(`...duplicate factory registration for "${handoff.id}"`)
    this.factories.set(handoff.id, handoff.factory)
  },
}
```

**`require(spec)` 能拿到的**（`makeRequire`，`:142-156`；查找序：seed → static → 已物化记录 → 已注册 factory 递归物化，失败抛错）：

1. **seed/static 平台模块**（`packages/client/web/src/seed.ts:29-40`，全集就这 10 个）：

```ts
return {
  'react': React,
  'react/jsx-runtime': ReactJsxRuntime,
  'react-dom': ReactDom,
  'react-dom/client': ReactDomClient,
  '@deepseek-ai/cordis': Cordis,
  '@deepseek-ai/dsh-client-ui-slots': UiSlots,
  '@deepseek-ai/dsh-client-web-react': WebReact,
  '@deepseek-ai/dsh-client-ui-primitives': UiPrimitives,
  '@deepseek-ai/dsh-client-ui-attachment': UiAttachment,
  '@deepseek-ai/dsh-client-schema-form': SchemaForm,
} satisfies Record<PlatformModule, unknown>
```

2. 其他**插件包的 client bundle**（如 `@deepseek-ai/dsh-client-ui-conversation`，按 boot graph 惰性 arrive + materialize）——跨插件值引用受 bundle purity gate 限制，官方姿态是跨插件走 cordis 服务而不是 import。

**ctx 上的服务**（cordis `declare module '@deepseek-ai/cordis'` merge 到 `Context`）：
- 核心常驻（`runtime/src/client/index.ts:169-180`）：`slots`（SlotRegistry）、`sessions`（ISessions）、`workspaces`（IWorkspaces）、`conversationEvents`、`conversationViews`
- 插件提供层：`theme`、`locale`、`layout`、`settings`、`settingsScope`、`connection`、`remote`（+ `remote.usageMonitor` / `remote.gitHistory` / `remote.todoBoard` / `remote.messageFeedback` / `remote.goals` / `remote.commands` / `remote.pluginInventory` 等 Typert Remote 子面）、`inputTriggers`、`commandUi`、`loader`、`modules`、`typert`
- 可选服务（`ctx.get` 取用，缺席即关功能）：`chatFileMentions`（`ui-conversation/.../slots.ts:309-314`，由 ui-deliverables provide）

各包依赖实测（`export const inject = [...]`）：

```
runtime:            connection, typert, remote, remote.commands
ui-layout:          slots, theme
ui-theme:           slots, locale, connection, remote, settingsScope
ui-sidebar:         slots, layout, sessions, workspaces, locale
ui-usage-monitor:   slots, sessions, remote, remote.usageMonitor
ui-git-history:     slots, sessions, remote, remote.gitHistory
ui-deliverables:    slots, locale, conversationEvents, connection
ui-tool:            slots
ui-message-feedback: slots, remote, remote.messageFeedback, locale
ui-voice-input:     slots
ui-user-questions:  slots, locale
ui-workspace:       slots, sessions, workspaces, locale
ui-todo:            slots, sessions, remote, remote.todoBoard, locale
ui-commands:        inputTriggers, sessions, remote, remote.commands, locale
ui-skill/ui-subagent: inputTriggers, sessions, slots, locale (, remote)
hmr:                loader, modules
```

插件入口签名：

```ts
export const inject = ['slots', ...]          // 依赖声明
export function apply(ctx: ClientContext) {   // 插件体
  ctx.slots.inject('some.slot', () => ctx.slots.register({ name: 'some.slot', ... }, Component))
}
```

---

## 附：对「结构性改造聊天 UI」最直接的结论

1. **改 composer 外观**：遮蔽 `conversation.composer.bar`（single，换 priority）而不是动 `conversation.composer` chain——chain 的 overlay 语义会保护官方 InputBar 的草稿 DOM。
2. **改消息卡片**：对 `conversation.chat.node` 的目标 key（`'assistant-step'` / `'user'` / `'turn-tail'`）注册更高 priority 的接管组件；组件内 import 复用 `AssistantMarkdown` / `MessageIconActions` 保住附属功能。
3. **加产物/动作**：用 `conversation.chat.turnTail`（chain + select）和 `conversation.chat.assistant-actions`（list + order），纯增量不遮蔽。
4. **加全局浮层**：`shell.overlay`（list，root scope），参照 ui-usage-monitor / ui-git-history 的写法。
5. **换肤**：`ctx.theme.registerSkin` + 按 `body[data-ds-skin='<id>']` 写 CSS；改 token 用 `overrideTokens(source, { name: { light, dark } })`。
