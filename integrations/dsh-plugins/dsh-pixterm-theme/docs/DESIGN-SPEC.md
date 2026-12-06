# 像素终端皮肤家族 · 设计规范（DESIGN-SPEC）

> **文档即实现**：本规范所有数值均直接提取自 `client/client.js`（PALETTES 表 + buildCss 模板 + buildDarkExtras 覆盖层），代码是唯一事实来源。改代码后必须同步本文档。
> 配套可视化规范页：`WorkingFile_session35_task像素终端皮肤设计规范整理/pixterm-design-spec.html`（浏览器打开可逐块对照真实控件复刻）。
> 最近整理：2026-10（session35）。

---

## 0. 总览

| 皮肤 | skin id | colorScheme | 设计来源 | 基底 |
| --- | --- | --- | --- | --- |
| 像素终端（浅色） | `pixterm` | 强制 light | 原创「白底像素终端」 | 纯白纸面 + `#4176E6` 像素蓝 |
| 像素终端·暗色 | `pixterm-dark` | 强制 dark | Figma「像素终端-暗色」（文件 `260u1uCg4kGMc7r9BU3hOc`，节点 4:2，后续按 319:2 / 327:3 / 342:2 / 342:787 / 342:2459 / 351:2642 / 398:306 / 398:777 / 398:830 扩展） | 深空蓝黑 `#0A0E1A` + 玻璃发光 |

**实现机制**：两皮肤共用一份规则模板 `buildCss(skinId, palette)`，全部颜色走 palette 引用，结构性规则零漂移；暗色再叠 `buildDarkExtras()` 全量覆盖层实现 Figma 稿。所有规则作用域锁死在 `body[data-ds-skin='pixterm'| 'pixterm-dark']`，经 `theme.registerSkin` 注册、单张 `<style>` 注入，副作用挂插件 fiber，停用即整体回滚，**不改任何产品文件**。

**两皮肤的关系一句话**：同一套「终端蓝」语言，浅色是「复古像素 CRT」，暗色是「现代玻璃终端」——暗色明确**删除**了浅色的像素特征（扫描线、Press Start 2P 标题、文字投影、直角、steps 跳变），只保留 VT323 字体与 `#4176E6` 主蓝。

---

## 0.1 Zero-Stroke 原则（2026-10-31 拍板，**优先于本文档其余所有描边条目**）

> 用户拍板：「去掉边缘描边，不要在矩形框添加描边处理」。本节推翻后续章节里一切「用 border 画边」的写法（§3.1 气泡/卡片/弹窗/按钮描边列、§5.2 底描边 hover、§6.1「可点必有下边描边」等）；那些条目保留作历史记录，**以本节为准**。

**三条原则**

1. **不画边** —— 皮肤不再为任何矩形元素设置 `border`：四边闭合的框、单边线、装饰线一律不设。
2. **层次靠底色与投影** —— 面与面的区分来自「底更亮/更暗」或「偏移硬投影」（像素语言保留：硬投影、直角、等宽字、块状底）。
3. **状态靠底色与图形** —— hover / 按下 / 选中 / 完成用底色深浅、文字色与图形表达，不用描边、不用下划线。

**实现结构**（`client/client.js`）

- 皮肤自有规则里的 `border` 声明已直接删除（按钮 2px 蓝底边、用户气泡 2px、`pre` 2px、深色玻璃卡 2px 白边、深色气泡 1px、终端卡/卡片家族/思考/上下文 1px、任务弹窗、复制 chip 底边、选中态同色边框、ASCII 设置面板 6 处）。
- 新增 `buildZeroStroke()` 覆盖层（拼接在 CSS 末尾，双皮肤前缀 `sel()` 逐皮肤展开，切忌写成 `L + ', ' + D + ' 后缀'`）：以皮肤作用域覆盖 shell 与同屏插件自带描边——输入卡、待办盒/勾选/删除、面板列沿（侧栏 / rail / dock）、文件树行、桌宠气泡；不改对方源码。
- 键盘焦点从 `border` 迁到 `outline: 2px solid #4176E6`（`outline-offset: 1px`），去掉边框不牺牲无障碍。

**补偿表达对照**

| 面 | 去边后靠什么 |
| --- | --- |
| 用户气泡 / 代码块 / 正文卡 | 硬投影 `6px 6px 0`（深色：白外发光 + 蓝内发光） |
| 输入卡 | `0 6px 18px rgba(28,44,86,.08)`（深色 `0 8px 22px rgba(0,0,0,.42)`） |
| 待办盒 | 浅色 `4px 4px 0 #DBE3F7`；深色 `4px 4px 0 #05070F` |
| 待办勾选框 | 未选 = 淡蓝实心块（浅 `rgba(65,118,230,.14)` / 深 `rgba(126,166,245,.18)`）；已选 = `#4176E6` 底 + 白勾；行 hover 时白纱 `rgba(255,255,255,.34)` |
| 面板列沿 | 底色差：侧栏 / rail / dock 加浅色 `rgba(65,118,230,.035)`（深色 `rgba(126,166,245,.045)`） |
| 今日聚焦条 | 琥珀底 `rgba(245,158,11,.12)` |
| 表格 | 只留横向行线（去竖线） |

**白名单（不算矩形描边，保留）**：`blockquote` 左竖条 4px、`hr` 顶线、滚动条 2px 透明内缩（技术手段）、桌宠状态光环 `.dsp-ring`（桌宠插件自身状态指示）。

### 0.1.1 分区级例外（2026-10-31 第二轮修订）

> 用户反馈：左栏 / 聊天区 / 右侧 dock / 底部 dock 四区只靠淡底色差，界限不清。修订准则：**「元素之间」零描边，「区域之间」画一条线**——线只用来分割版面区域，绝不回到卡片、控件、行上。

| 边界 | 选择器（加倍类名压 sweep） | 线 |
| --- | --- | --- |
| 左栏 \\| 聊天区 | `._8ApusW_sidebarCol._8ApusW_sidebarCol` | `border-right: 1px solid` 浅 `#C3D1F2` / 深 `#2A3864` |
| 聊天区 \\| 右侧 dock | `.W-zNGW_panel.W-zNGW_panel` | `border-left: 1px solid` 同上 |
| 聊天区 \\| 底部 dock | `.W-zNGW_bottomPanel.W-zNGW_bottomPanel` | `border-top: 1px solid` 同上（展开可见） |

原先靠 `rgba(65,118,230,.035)` 淡底色区分侧栏/dock 的做法已撤掉，避免「线 + 底」双重编码。左栏内部（图标 rail 与列表）不画线，视为同一区域；若需要可另加 `AmGqDq_railColumn` 右沿。

实测（2026-10-31 第二轮）：可见描边 1 → 3（三条分区线 + 白名单桌宠环），输入卡 / 标签栏 / 文件树行仍为 0。

## 0.2 顶栏带统一 Top-Band（2026-10-31，layout 节奏）

> 用户反馈：知识图谱图标列 / 待办会话侧栏列 / 会话区标题栏 / 模式·session log·better-sidebar 展开按钮 高度混乱。
> 实测原状：同一顶边存在 **44 / 34 / 32 / 56 / 28 / 26** 六种高度，起点也不齐（rail 从 12 起、时钟从 6 起、其余 0 起）。

**统一刻度（唯一两档纵向尺寸 + 控件档）**

| 刻度 | 值 | 适用 |
| --- | --- | --- |
| BAND | 56px（＝侧栏时钟块改动前原高，其余列向它对齐）| 每个区域第一行：会话标题栏、右侧 dock 标签栏、底部 dock 标签栏、侧栏时钟块 |
| CTL | 28px | 模式 / session log / 工作区按钮 / 待办面板头 / better-sidebar 展开按钮 |
| ROW | 34px | 会话行、文件树行、待办行（不变） |
| ICON | 32×32 | rail 图标（40 带内上下各 4） |
| PAD | 12px | 顶栏内左右边距（原 12/20/28 混用） |

换算：**唯一对齐基准 = 时钟块中心线 `y = 34`**（时钟自 6 起、56 高）。标题行 32 → padding-top 18；dock 标签栏 padding-top 12 + 标签 44；图标 32 → 上留 18；控件 28 → top 20。**带高不由 28px 控件倒推**；取值史：40（否：太小）→ 48（否：非原值）→ 44（否：时钟位置不对）→ **56＝时钟块改动前原高（定版）**。

**实现要点**（`buildTopBand()`，拼在 `buildZeroStroke()` 之后）

- 会话标题栏：左右内边距保持原值 20/28，`padding-top: 18px`（标题行 32 → 18..50，中心 34），`height: 56px`；
- dock 标签栏与底部 dock 标签栏：`height: 56px` + `padding-top: 12px`；标签 `height: 44px`（内容 12..56，中心 34）；
- rail：`padding-top 16`（图标组自带 2px 内边距，32px 图标落在 18..50、中心 y=34）；
- 时钟块：**完全不动** —— 位置自 6px 起、高度 56、字号 26/30 与 12/16 全为改动前原值（实测上提 6px 会把高度撑成 62，反破坏原值）；
- 待办面板头：`26 → 28`；
- better-sidebar 展开按钮组：`position: fixed`，用 `top 20 / right 12` 让它中心线对齐 y=34。**DOM 上它不是标题栏的子元素，纯 CSS 无法收进标题栏（原 H3=A 需改 better-sidebar 插件），此处取"带内居中"的等效做法。**

**实测（两套皮肤）**：时钟 `6..62 cy34`；标题行（注入真实 titleRow 测得）`18..50 cy34`；dock 标签 `12..56 cy34`；底部 tabList 同构；rail 首图标 `18..50 cy34`；toggle `20..48 cy34` —— 全部压在同一条 y=34 线上。待办头 28、会话行 / 文件行 34 不变。

---
## 0.3 沙箱验收回灌批次（2026-10-31，commit e9314524f3）

> 本批 12 项全部先在独立沙箱实例（profile `pixterm-sandbox`，端口 3081，独立 DSH_HOME，皮肤指向沙箱副本）逐项实测，用户验收后按文件复制回灌。
>
> **第四批（2026-10-31，同流程）**：只动左栏与分区宽度——图标列 56→48、图标列底色改为与 composer 背板同源、白段下移到 90%。
>
> **第五批（2026-10-31，纠错批次）**：上一批的「侧栏轨道 313→305 覆盖」把侧栏内容裁掉 8px 并让拖拽手柄失效，**已整条撤销**（根因与结论写进 §0.3.2）；同时右侧插件侧栏（`dsh-better-sidebar`）默认宽度 30%→20% 并加了一次性迁移。改的是另一个插件，不属本规范范围。
>
> **第六批（2026-10-31）**：修「折叠右侧插件面板时 Session log 被悬浮开关压住」（见 §0.3.1 #8）；右侧插件侧栏默认宽度 20%→**24%**（另一个插件，不属本规范范围）。

### 0.3.1 布局节奏 / 顶栏带

| # | 对象 | 最终值 | 备注 |
| --- | --- | --- | --- |
| 1 | dock 标签栏 `.W-zNGW_tabBar` | `height 68px` + `padding-top: 0`；标签 `.W-zNGW_tab` `height 68` 且内容居中 | 选中背景块与图标/文字同心，中心 **y=34**；顶部无空白条 |
| 2 | 底部 dock 标签栏 | 同上 68px | — |
| 3 | 会话标题栏 | `height: auto` + `padding-top: 18px`（titleRow 32 → 18..50） | **不能写死高度**：真实会话是两行（titleRow 32 + 对话/轨迹 tabs 32），写死 56 会裁掉第二行 |
| 4 | 侧栏时钟块 | `height: 56px` 保持；`> span:last-child { display: none }` | 只留时分秒；块高与位置未变，中心仍 **y=34** |
| 5 | 待办面板头 | 只留标题 + 「清除已完成」按钮；`.R2qilq_badge` / `.badgePending` / `.focusBadge` 全部 `display:none` | 头高见 #7 |
| 6 | 待办 + 工作区 | `.R2qilq_root { margin-top: -14px }` | 时钟↔待办间距 14 → 0，整列（含 `.AmGqDq_regionArea`）同步上移 |
| 7 | 待办面板头高度 | `height: 32px` + flex 居中 | 与会话标题行（titleRow 32）等高 |
| 8 | 折叠态右侧面板让位（第六批） | `@container style(--dsh-sidebar-width: 0px) { 会话标题栏 header { padding-right: 100px } }` | better-sidebar 折叠时把两个悬浮开关（展开底部面板 / 展开侧边栏）钉在窗口右上角：`28 + 4 + 28 = 60` + 右边距 12 = **占 72px**；而折叠态 `--dsh-sidebar-width` 归 0、聊天列铺到窗口右沿 → 会话头右侧工具簇（标准模式 / Session log）被压在开关下（实测 Session log 按钮 `1461..1572` vs 开关 `1528..1588`，重叠 28px）。右内边距 28 → **100**（让出 72）后 Session log 右沿 1500，与开关留 28px 空隙 |

对齐基准仍是**侧栏时钟块中心线 y = 34**；本批新增的 dock 标签栏（68 → 中心 34）加入这条线。

**容器查询为什么用 `--dsh-sidebar-width`**：折叠态唯一可靠的 DOM 信号就是 `documentElement` 上的这个内联变量归 0（展开时等于面板宽度，如 384px）。`@container style(...)` 在 Chrome 111+ 原生支持，无需 `container-type`；面板展开时变量非 0，查询不匹配 → 展开态零影响。**注意**：这是皮肤作用域修复（只治 pixterm / pixterm-dark）；其它皮肤同样存在该重叠，全局修得让 better-sidebar 在折叠态预留 72px 条带（代价是折叠时聊天区永久少 72px）。

### 0.3.2 左栏配色（知识图谱图标列）

- **底色与聊天区 composer 背板同源**（第四批修订，2026-10-31）：两处共用同一条蓝白渐变公式，白色（透明）段刻意下压到 **90%**，蓝只在最后 10% 的窄带内起势；浅/深两套参数走同一组停靠点。
  - 浅色：`linear-gradient(180deg, rgba(207,221,248,0) 0%, rgba(207,221,248,0) 90%, #EEF3FD 94%, #E3ECFC 97%, #D3E0F9 100%)`
  - 深色：`linear-gradient(180deg, rgba(13,21,38,0) 0%, rgba(13,21,38,0) 90%, #0D1526 94%, #101B33 97%, #14264D 100%)`
  - 聊天区背板（`[data-phase="active"] div:has(> [data-composer-card])`）走同一公式，参数名 `composerGradTop / Grad1 / Grad2 / Grad3`，停靠点同为 `0% / 90% / 94% / 97% / 100%`。
  - 停靠点迭代：`0/38/72/100`（原）→ 白到 `50%`（`68/85/100`）→ 白到 `78%`（`86/93/100`）→ **白到 `90%`（`94/97/100`）**。白段每次下移后，蓝三档按比例压进剩余窄带，不留无色空档。
- **列宽锁定 48px**：`.AmGqDq_railColumn { width: 48px; box-sizing: border-box }`（左侧 47 + 右沿 1px 描边 = 48）。
- **展开态绝不覆盖 `._8ApusW_frame` 的 grid 轨道**（第五批修订，2026-10-31，`commit` 见下）：侧栏宽度是 **JS 状态**驱动的双份事实——`panels.sidebar`（`ui-layout` 默认 313）既写进 frame 的**内联** `grid-template-columns`，又通过 `renderSlot('sidebar', { width })` 传给**内容**。用 CSS `!important` 覆盖轨道会让两者打架：
  - 内容仍按 313 渲染、列只有 305 → **待办面板右侧被裁 8px**；
  - 拖拽手柄写的是 JS 状态，被 `!important` 吃掉 → **侧栏拖不动**。
  - 结论：展开态轨道交还原生（313 默认，可拖 **264–420**）；只改 `._8ApusW_sidebarCol` 宽度同样无效（内联轨道不变 → 中间留白条）。
- **只允许覆盖折叠态轨道**：`._8ApusW_frame:has(.AmGqDq_collapsed) { grid-template-columns: 48px minmax(0px,1fr) 0 0 }` + `._8ApusW_sidebarCol:has(.AmGqDq_collapsed) { width: auto; min-width: 0 }` + `.AmGqDq_root.AmGqDq_collapsed { width: 47px }`。折叠态**没有拖拽手柄**，且必须与图标列 48 同宽，覆盖是安全的。
  - 框架事实（别忘）：`ui-layout` 的侧栏宽度**不落盘**（无 localStorage/设置项），刷新必回默认值——想要「默认更窄」只能改框架常量 `columns.ts` 的 `SIDEBAR_DEFAULT`，改皮肤无效。
- 折叠态：`.AmGqDq_collapsed .AmGqDq_railColumn { width: 100%; border-right: 0 }`——整列就是图标列，实测 **47**（48 轨道 − 1），且不画内部线（避免与列侧分区线叠成双线）。
- **图标档位**：列内按钮热区 `36×36`、svg 字形 `20×20`（换算 `36 = 20 + 8×2`、`48 = 36 + 6×2`）；`padding-top: 14px`（图标组再带 2px）使首个图标中心仍是 **y=34**。
- **图标间距**：`.AmGqDq_workbenchRail` / `.AmGqDq_railFoot` 的 `gap: 9px`（原 6px）——相邻图标 top 步进 `45 = 36 + 9`；间距只影响堆叠，不影响首图标位置与中心线。
  - 迭代记录：原始 18/32 → 试过 24/40（偏大）→ 定版 **20/36**；图标间距 6 → 12（过疏）→ 定版 **9px**；列宽 56 → **48px**（第四批）。
- 展开态：`.AmGqDq_root:not(.AmGqDq_collapsed) .AmGqDq_railColumn { border-right: 1px solid }`（浅 `#C3D1F2` / 深 `#2A3864`）——图标列与待办/会话列表之间的分隔线；折叠态不画（整列就是图标列）。
- 图标列底部按钮：`.AmGqDq_railFoot button:not(:hover) { background-color: transparent }`——皮肤通用规则给 `[data-slot="sidebar.footer.action"] > button` 钉了 `#FFFFFF`，会把渐变打断；用 `:not(:hover)` 保留 hover 蓝底白图标。

### 0.3.3 今日聚焦条 `.lfZoaq_strip`

- 底色：**实色**（`background-color: #FFFFFF`）+ `linear-gradient(90deg, #FCE3BA 0%, #FFF3DD 55%, #FFFFFF 100%)`；去掉原来的 `rgba(245,158,11,.12)` 半透明琥珀底。
- 标题 `.lfZoaq_eyebrow`：`#FF7654`（星标 svg 随 `currentColor`）。
- 空态 `.lfZoaq_empty`（用 `:has()` 判定）：`#B8860B` 金黄。

**实测（回灌后 3080）**：header `0..86`；dock tab `0..68` 中心 34；rail **48 宽**（展开 48 / 折叠 47）+ 蓝白渐变（白到 90%）+ 右沿 1px + 图标热区 36 / 字形 20；frame 轨道 **313 / 807**（折叠 48），侧栏可拖 **264–420**、待办面板右边距 12px 不裁切；时钟 `6..62` 中心 34、仅 1 行可见；待办头 `62..94` h32、文字只剩「待办事项」；待办根/工作区 `62` / `326`；聚焦条底色 `#FFF` + 渐变、标题 `rgb(255,118,84)`、空态 `rgb(184,134,11)`。

---
### 0.1.2 轮次卡与侧栏配色（2026-10-31 第三轮修订）

> 用户三处调整：① 对话轮次要「描边 + 投影」双层；② 用户消息气泡改浅蓝；③ 左栏图标列与待办列在背景色上分开。

1. **对话轮次卡 `[data-turn-id]`（`.turnContainer`）——只有投影，没有描边**（第四轮修订：用户试过"描边+投影"后认为投影太浅、描边可去）。shell 自带的 `border: 1px solid border-l2` 被显式清掉（`border: 0 !important`），层次全部由白底 + 加深加大的柔和投影承担：
   - 浅色：`background #FFFFFF` + `border: 2px solid #B9CBF0`，`box-shadow: none`
   - 深色：`border: 2px solid #0D1C3D`，`box-shadow: none`（不加底色，避免盖住 ASCII 背景层）
   - 历史：第三轮＝1px 描边 + `0 10px 28px/.07` 浅投影；第四轮＝去描边 + `0 18px 48px rgba(28,44,86,.18)`；第五轮＝收小 + 饱和蓝 `rgba(23,58,150)`；第六轮＝零模糊 `6px 6px 0` 硬投影；第七轮＝去投影改 2px 同色描边；第八轮＝3px 描边 + 6px 硬投影；第九轮＝2px 描边 + 2px 投影；第十轮＝投影偏移 3px；**第十一轮＝投影整层再去掉，只留 2px 同色描边**（当前定版）。
   - 轮次卡内部的分隔线（`.turnHeader` 的 border-bottom）按 D4 仍然去掉。
   - 注意：Zero-Stroke sweep 的关键词表不含 `Container`，轮次卡的边由本条规则显式管理（现在是 0）。
2. **用户消息气泡浅蓝**：浅色 `palette.bubble` 由 `#FFFFFF` 改 `#EEF3FD`（`--dsw-specific-bubble`，复制 chip 同源）；暗色气泡本来就是 `rgba(31,98,255,.8)` 蓝底，不动。硬投影 `6px 6px 0 #C3D1F2` 保留。
3. **左栏图标列浅蓝底**：`.AmGqDq_railColumn`（知识图谱 / OpenMontage / 看板 / 插件管理 / 设置）——浅色 `#F7FAFF`（第十一轮：原 `rgba(65,118,230,.06)` 偏暗，掺白提亮但仍保留蓝调）、深色 `rgba(126,166,245,.11)`，与右侧待办 / 会话列表（`#FFFFFF`）形成两列背景差；栏内不画线。

**验收断言**（探针在 live GUI 上遍历可见元素）：白名单外，`body[data-ds-skin]` 下可见描边元素数必须为 **0**；两套皮肤都过；Tab 焦点 outline 可见；布局位移 ≤ 2px。实测（2026-10-31）：72 → 1（仅 `.dsp-ring`）。

---

## 1. 色彩系统

### 1.1 共享 token（PALETTES 对照表）

| token | 浅色 pixterm | 暗色 pixterm-dark | 用途 |
| --- | --- | --- | --- |
| bgBase | `#FFFFFF` | `#0A0E1A` | 基底（聊天区/header/xterm/dock） |
| bgLayer1 | `#FFFFFF` | `#0E1322` | 浮层 1（hover 抬升、复制 chip） |
| bgLayer2 | `#FFFFFF` | `#141A30` | 浮层 2 |
| bgOverlay | `#FFFFFF` | `#161D38` | 覆盖层 |
| borderL1 | `#C3D1F2` | `#2A3864` | 一级描边（分隔线、表格、滚动块） |
| borderL2 | `#4176E6` | `#4176E6` | 二级描边（强调） |
| brandPrimary | `#4176E6` | `#4176E6` | 主蓝：按钮底线/选中/焦点/光标 |
| pressedBorder | `#2F5FD0` | `#6C9BF2` | 按压态描边 |
| headingColor | `#4176E6` | `#7EA6F5` | 标题/选中文字 |
| labelPrimary | `#1C2C56` | `#E8EDFB` | 主文字 |
| labelSecondary | `#5674C4` | `#ADB2B8` | 次文字 |
| stateError | `#D93B4A` | `#FF4D4F` | 错误 |
| stateSuccess | `#1288A8` | `#3ECFB4` | 成功 |
| stateWarn | `#C98F1B` | `#F0B64A` | 警告 |
| sidebarFill | `#FFFFFF` | `#0A0E1A` | 侧栏填充 |
| inputMajor | `#FFFFFF` | `#0E1322` | 输入框底 |
| bubble | `#FFFFFF` | `#1F62FF`（注①） | 用户气泡底 |
| hardShadow | `#C3D1F2` | `#05070F` | 硬投影色 |
| headingShadow | `#C3D1F2` | `rgba(65,118,230,.40)` | 主标题投影 |
| subHeadingShadow | `#D5E0F8` | `rgba(65,118,230,.22)` | 副标题投影 |
| codeBg | `#E3EBFC` | `#141A30` | 行内代码底 |
| blockquoteBg | `#E3EBFC` | `#101A33` | 引用块底 |
| linkColor / linkHover | `#2F5FD0` / `#4176E6` | `#7EA6F5` / `#9DB8F7` | 链接 |
| copyText | `#4176E6` | `#7EA6F5` | 复制按钮文字 |
| pressedFg | `#FFFFFF` | `#FFFFFF` | 按压反白文字 |
| selectionBg / Fg | `#4176E6` / `#FFFFFF` | `#4176E6` / `#FFFFFF` | 选区 |
| scrollTrack / Thumb | `#E9EFFC` / `#C3D1F2` | `#0E1322` / `#2A3864` | 滚动条（轨道透明） |
| scanline | `rgba(23,52,120,.05)` | `rgba(126,166,245,.06)`（注②） | CRT 扫描线 |
| vignette | `rgba(65,118,230,.10)` | `rgba(65,118,230,.16)`（注②） | 边缘暗角 |
| composerGradTop→3 | 透明 → `#EEF3FD` → `#E3ECFC` → `#D3E0F9` | 透明 → `#0D1526` → `#101B33` → `#14264D` | 输入区背景渐变（0%/38%/72%/100%） |

> 注①：暗色气泡在 buildDarkExtras 第 7 节被覆盖为 `rgba(31,98,255,.8)` + 玻璃发光（见 §3.2），palette 值仅作 token 别名。
> 注②：暗色的扫描线/暗角在 buildDarkExtras 第 1 节被 `display:none` 移除（Figma 稿无 CRT 层）。

### 1.2 暗色 Figma 专有 token（buildDarkExtras 硬编码）

| 值 | 用途 |
| --- | --- |
| `#FFD012` | 全部标题色（h1–h6）、侧栏时钟 30px 数字 |
| `#7EA6F5` | 激活页签/激活会话项文字、ASCII 背景字色（`.38` 透明度） |
| `#ADB2B8` 50% 透明 | 未激活页签 |
| `#AFAFAF` | 三级弱灰文字（会话项、markdown strong、label-tertiary） |
| `#E0E0E0` | markdown 正文、卡片族 banner 浅灰底、终端输出文字 |
| `#818181` | 卡片族 banner 文字（cwd/命令/路径） |
| `#6280B8` 60% | markdown 正文卡容器底（玻璃） |
| `#73AFFF` | 玻璃卡内 code/blockquote 文字 + 2px 下划线/底边 |
| `#DEE6FF` | 用户气泡文字（bubbleInk） |
| `#034188` | 浮动 pill 底（版本历史/用量监控） |
| `#B0C6FF` + `#1C2C56` | composer chips / 引用 chips 底+字 |
| `#353638` + `#859DE6` | 终端卡片族底色 + 1px 描边（TerminalBlock / CodeBlock / Read / Search / Diff / Web / Think / 上下文注入） |
| `#3899E8`（hover `#2F86D4`） | 卡片族复制按钮 |
| `#FF4D4F` | 退出码/信号状态（纯文字无底色） |
| `#3268E2` | 任务选择弹窗选中行整行蓝底 |
| `#679EFE` | 选中工作区标题 |
| `rgba(255,255,255,.08)` | 激活会话项底色 |
| `#9DB0D9` | composer 触发器文字（trigger/modes/tools） |
| `#7BA0E2` | composer 占位文字 |

### 1.3 色彩纪律（红线）

- 浅色 = **一种蓝用到底**：`#4176E6` 承包品牌/提示边框/选区/焦点/选中/标题；状态色压饱和做配角。
- 暗色 = **双强调色**：主蓝 `#4176E6`（描边/下划线/结构）+ 标题黄 `#FFD012`（仅标题与时钟，禁止扩散到其他角色）。
- 新规则**只允许**引用 palette/alias token 或登记进 §1.2 的 Figma 值；禁止新增散落硬编码色。

---

## 2. 字体系统

### 2.1 字体族

| 角色 | 浅色 | 暗色 |
| --- | --- | --- |
| 全局 | `VT323, Microsoft YaHei, monospace` | 同左（Figma 稿本身指定 VT323） |
| 主标题 h1/h2 | `Press Start 2P, VT323, …` | VT323（不用 Press Start 2P） |

Google Fonts 导入（`Press+Start+2P` + `VT323`），离线自动回退等宽字体，布局配色不受影响。

### 2.2 字级表

| 场景 | 浅色 | 暗色 |
| --- | --- | --- |
| 全局基准 | 17px / 字距 .02em | 14px / 字距 1px |
| h1 | Press Start 2P，700，投影 4px 4px 0，行高 1.7 | 28px / 600 / lh 30px / ls .0208em / `#FFD012` / 投影 3px 3px 0 `rgba(8,29,56,.6)` |
| h2 | 同上 | 24px / 600 / lh 30px（其余同 h1） |
| h3 / h4 | 700 + 大写 + ls .1em + 投影 2px 2px 0 | 20px / 18px，600，lh 30px |
| h5 / h6 | 同 h3 | 16px / 14px，600，lh 30px |
| markdown 正文 | 继承全局 | 16px / w150 / lh 28px / ls 1.5px / `#E0E0E0`；strong `#AFAFAF` w400 |
| markdown 段落/标题间距 | 继承 | 段落上下 3px；标题上 36px 下 3px；列表左缩进 18px |
| 会话标题（header 当前 crumb） | 加粗+主题蓝 | 16px / 400 / lh 24px / ls 1px / `#E8EDFB` |
| 用户气泡 | 继承 | 16px / w200 / lh 27px / ls 1px / `#DEE6FF` |
| 终端卡片族 | 继承 | 12px / lh 18px / ls .0833em / `#E8EDFB`；复制按钮 13px/18px |
| 侧栏时钟 | 继承 | 时分秒 30px ls .5px `#FFD012`；日期 12px `#FFFFFF` |

---

## 3. 几何：圆角 / 描边 / 阴影 / 光效

### 3.1 对照表

| 元素 | 浅色 | 暗色 |
| --- | --- | --- |
| 全局圆角 | **0（全直角）** | **6px**（Figma cornerRadius=6） |
| composer 发送/停止/语音按钮 | 直角 | 12px |
| 白色 composer 卡 | — | 21px + 双层柔和投影 `0 2px 8px rgba(0,0,0,.04), 0 4px 12px rgba(0,0,0,.02)` |
| 用户气泡 | 直角 + 2px 蓝框 + **硬投影 6px 6px 0** | **24px** + 1px 白描边 + 玻璃发光（注③） |
| markdown 正文卡 | — | 24px + 2px 白描边 + 白外发光 `0 0 24px .6` + 蓝内发光 ×2 + `backdrop-blur(2px)` + padding 30px |
| 终端卡片族（terminal/code/read/search/diff/web/think/context） | `pre`：2px L1 框 + 硬投影 6px 6px 0 | 9px + 1px `#859DE6`；banner 上圆角 8px；复制按钮 6px |
| 任务选择弹窗 | — | 18px + `rgba(255,255,255,.06)` 描边 |
| 浮动 pill | — | 6px |
| 按钮描边 | ~~**仅 2px 底部蓝线**~~ **已废除（§0.1 Zero-Stroke）**：按钮无任何边，状态只走底色 | **完全平**（无边框无投影），hover 抬 `#0E1322` |
| 输入框 | 无边框，focus 时 `box-shadow: 0 2px 0 主蓝` 下划线 | 同规则（沿用模板） |
| 页签选中 | 底部 `::after` 主蓝条 | 2px `#4176E6` 下划线 + 文字 `#7EA6F5` |
| 引用块 | 4px 蓝左边条 + 淡蓝底 | 玻璃卡内：去左边条，改 2px `#73AFFF` 底边 |
| 代码块 `pre` | 2px L1 框 + 硬投影 6px 6px 0 | 1px `#2A3864`，无投影（卡片族内更弱到无边） |
| `hr` / 表格 | 2px / L1 色 | 1px / `#2A3864` |
| 焦点框 | 文本无 outline；真按钮 `2px solid 主蓝, offset 1px` | 同左 |

> 注③：暗色气泡发光 = `0 0 24px rgba(255,255,255,.6)` + `inset 0 -9px 18px rgba(92,184,255,1)` + `inset 0 0 12px rgba(92,184,255,1)` + `inset 0 0 13.9px #FFF`，padding 24px。**Figma 稿唯一保留硬投影的旧描述已过期**，当前实现为玻璃发光。

### 3.2 光效层

| 层 | 浅色 | 暗色 |
| --- | --- | --- |
| CRT 扫描线 | `::before` 全屏 `repeating-linear-gradient(0deg, scanline 0 2px, transparent 2px 4px)`，z-index 2147483000 | **移除** |
| 边缘暗角 | `::after` radial ellipse 50% 40% | **移除** |
| 会话台头 | 实色白 | `linear-gradient(180deg, #0A0E1A 70%, transparent 100%)`，无边线，绝对定位盖内容 |
| 输入区渐变 | 浅蓝纵向渐变（纸面唯一氛围光） | 深蓝纵向渐变 `#0D1526→#101B33→#14264D` |

---

## 4. 动效

| 场景 | 浅色 | 暗色 |
| --- | --- | --- |
| 按钮过渡 | `.12s steps(3)`（border-bottom-color / background-color）——段落式像素跳变 | `.15s cubic-bezier(.4,0,.2,1)`（background/color/border-color）——平滑现代缓动 |
| 按压反馈 | 底描边换 `pressedBorder` 色 | hover 抬升 `#0E1322`（无按压换色） |

设计意图：浅色用 steps() 模拟终端刷新跳变；暗色按 Figma 稿走标准 material 缓动。

---

## 5. 悬浮态（Hover）设计规范

> 皮肤翻车重灾区。本节是**全量 hover 规则清单 + 防翻车红线**，改任何 hover 行为前先读。

### 5.1 总原则

1. **hover 只动颜色，不动几何** — 无位移、无缩放、无描边增减；像素终端语言里 hover 是「照亮」，不是「变形」。
2. **浅色 hover 刻意弱反馈** — 白纸上不做 hover 灰斑；强反馈留给 `:active`（底描边换 `#2F5FD0`）和选中反白。
3. **暗色 hover 一律「抬一层」** — 平按钮 hover 从 bgBase 抬到 bgLayer1 `#0E1322`，与卡片浮层级数一致。
4. **选中态豁免 hover** — 选择器写成 `:not([aria-pressed="true"]):hover`，已选中的蓝底按钮 hover 不再叠色。

### 5.2 浅色 pixterm · hover 规则清单

> 本节写于 Zero-Stroke 之前：凡涉及「底描边 / 边框变化」的 hover 反馈，一律以 §0.1 为准——边框反馈已删除，改为底色层（行 hover 走 shell 的 accent veil，删除按钮走白纱 `rgba(255,255,255,.16)`）。

| 元素 | hover 行为 | 代码位置 / 说明 |
| --- | --- | --- |
| 普通按钮 | **无显式 hover 规则（刻意）** | buildCss 只给 transition `steps(3)`；反馈全交给 `:active` 底描边换色。shell 的 token 化 hover 在白底（bgLayer1=#FFF）上近乎不可见——这正是「白纸上不做灰斑」的设计选择 |
| 链接 | `#2F5FD0` → `#4176E6` | `a:hover` |
| 滚动条滑块 | → `#4176E6` | `::-webkit-scrollbar-thumb:hover`；轨道/角落永远透明 |
| 悬停预览卡 | `--dsw-hovercard-bg: #FFFFFF` | 跟随纸面 |
| 消息 hover 工具行（复制等） | 背景 = bubble `#FFF` + 2px 蓝底描边 | `[data-time-hover-root] … [aria-label^="复制"]` |
| todo 列表行 | 整行 `--todo-accent` 蓝底；label/delete 反白 `#FFF`；check 框描边变白；done 态 check 变白底蓝勾 | `ui-todo/TodoBoard.module.css`（见 §5.5） |

### 5.3 暗色 pixterm-dark · hover 规则清单

| 元素 | hover 行为 | 代码位置 / 说明 |
| --- | --- | --- |
| 平按钮（未选中） | 背景抬升 → `#0E1322`，`.15s cubic-bezier(.4,0,.2,1)` | `button:not([aria-pressed="true"]):hover` |
| 选中按钮 `aria-pressed="true"` | **hover 豁免，不再变化** | 选择器显式排除（总原则 4） |
| 卡片族复制按钮 | `#3899E8` → `#2F86D4` | 终端卡/CodeBlock/Read/Search/Diff 五处 hover 规则；注释明说「覆盖通用按钮 hover 灰底」 |
| 侧栏/设置操作按钮 | 背景抬升 → `#0E1322` | sidebar.settings / sidebar.footer.action |
| 字符背景设置页按钮 | 背景 → `var(--dsw-alias-bg-layer-1)` | `.dsh-pa-fileBtn/.dsh-pa-modeBtn:hover` |
| 链接 | `#7EA6F5` → `#9DB8F7` | `a:hover` |
| 滚动条滑块 | → `#4176E6` | 同浅色规则（模板共享） |
| todo 列表行 | 与浅色相同：整行蓝底 + 子元素反白 | `ui-todo/TodoBoard.module.css` |

### 5.4 hover 翻车红线（每条都来自真实踩坑）

1. **hover 背景色必须来自 palette/alias token**，禁止硬编码灰（`#f5f5f5` 类）——白底皮肤上灰斑即脏，暗底皮肤上灰块即补丁。
2. **整行填充式 hover 必须成对写「子元素反白」**，否则文字消失在蓝底上（ui-todo 注释原话："row contents must invert to white or they disappear against the fill"）。
3. **CSS Modules 里的双重类名是承重特异性**：`.item.item:hover .label.label` 不是笔误，删除单份会导致反白规则输给皮肤的全局规则。
4. **新增蓝色填充按钮后，必须检查 hover 选择器是否豁免 `aria-pressed="true"`**，否则选中态 hover 会叠出第三种蓝。
5. **暗色里组件库自带的 hover 灰底必须显式覆盖**，不能依赖「应该看不到」——案例：终端卡片复制按钮若不写 `#2F86D4` hover，会掉回 shell 通用灰底。
6. **hover 过渡曲线必须跟所在皮肤一致**（浅 `steps(3)` / 暗 `cubic-bezier(.4,0,.2,1)`），禁止出现第三种动效语言。
7. **done / 禁用态的 hover 要单独写**——案例：todo 已完成项的 check hover 是「白底蓝勾」，不是简单反白。

### 5.5 「行 hover × 行内子元素」组合态矩阵（todo 面板，2026-10-19 A2+B2 拍板落地）

行 hover 填 `--dsw-alias-button-hover-fill`（`#4176E6`，双皮肤同值）后，行内每个子元素的表现必须逐格定义，禁止「没人管」：

| 子元素 | 组合态表现 | 规则位置 |
| --- | --- | --- |
| 行本体 | 蓝底 `#4176E6` | `.item:hover`（组件自带） |
| label / delete 文字 | 反白 `#FFF` | pixterm 适配段（既有） |
| check 框 | 描边变白；done 态白底蓝勾 | pixterm 适配段（既有） |
| **delete:hover（A2）** | `rgba(255,255,255,.16)` 白纱 + 白图标 | `TodoBoard.module.css` 组合态修正段 |
| **待确认 pill（B2）** | 白底实色 + 深琥珀字 `#B45309` | 同上 |
| **孵化中/已确认 pill（B2）** | 白底实色 + 深蓝字 `#2F5FD0` | 同上 |
| **已驳回 pill（B2）** | 白底实色 + 红字 `#D93B4A` | 同上 |
| **ideaBadge 灯泡徽章（B2）** | 反白 `#FFF` | 同上 |
| **pendingHint 提示行（B2）** | 反白 `#FFF`；用 `:has(> .item:hover)` 锚定，直接悬停提示行本身不反白 | 同上 |

历史教训（2026-10 真实翻车，已修）：delete:hover 自带 `bg-overlay` 底（浅色=#FFF）+ 图标被反白规则锁白 → 白 on 白不可见；pill 的 12~14% 语义色 tint 叠蓝底 → 琥珀浑浊/蓝消失/红发紫。**凡是「整行填充式 hover」，行内所有自带 hover/状态色的子元素都必须成对重写。**

### 5.6 组合态矩阵 · 侧栏（工作区树 + 设置/底栏触发器，2026-10-19 落地）

| 元素 | 组合态表现 | 规则位置 |
| --- | --- | --- |
| 工作区行 projectRow hover | 6% 深纱 `interactive-bg-hover`（浅色弱反馈，符合 §5.1-2） | 组件自带 |
| 工作区行内操作钮（··· / ＋）hover | **14% 深纱 `interactive-bg-hover-accent` + 主文字色 `label-primary`** | `ui-workspace/rows/Rows.module.css`（根因修复：原「白 fg + 透明底」在一切浅色皮肤上白 on 白，全皮肤受益） |
| 会话行 sessionRow hover / selected | 同 6% 深纱 + pixterm 选中文字（粗体主题蓝 / 暗色 `#7EA6F5`） | 组件自带 + 皮肤规则 |
| **设置齿轮 / 底栏触发器 hover（仅浅色）** | **蓝底 `#4176E6` + 白图标** | pixterm `buildCss` 浅色专属段（根因：皮肤白底 `!important` 压住 shell 的 hover 蓝底但白色 fg 漏过 → 白 on 白；暗色保持平按钮抬升 `#0E1322` 语言不受影响） |
| 工作区头部图标钮（搜索/添加）hover | 蓝底 + 白图标（组件自带 fill+fg 成对，无需修） | `WorkspaceBrowser.module.css` |
| 选中工作区 | 文件夹图标 `folderActive` 主题蓝 + 标题粗体主题蓝 | 组件 + 皮肤规则 |

### 5.7 已知未覆盖区（风险台帐）

- 浅色普通按钮无 hover 反馈是**设计选择**，但若 shell 某组件自带硬编码 hover 灰底，会在白纸上显脏——发现后必须用皮肤规则压掉并登记到 §1/§5，而不是接受灰斑。
- hero（新会话）视图、Dock 面板卡片的 hover 行为目前完全继承 shell token 层，皮肤未做额外约束；后续如做整行填充式 hover，按 §5.4-2/3 成对写反白。

---

## 6. 交互语言（可点性规则）

浅色三律（README 已立、代码一致）：

1. ~~**可点必有下边描边** — 按钮/开关卡片/工具行统一 2px 蓝底描边~~ **已废除（§0.1 Zero-Stroke，2026-10-31）**：可点性改由底色与光标表达，任何矩形都不加描边。
2. **选中即反白** — `aria-pressed=true` 蓝底白字加粗，全部后代强制反白。
3. **图标按钮豁免** — `button:has(> svg:only-child)` 去框。

暗色对应规则：平按钮 + hover 抬升；选中页签/会话 = `#7EA6F5` 文字 + 8% 白底；弹窗选中行 = `#3268E2` 整行蓝底。

## 6.1 浅色时钟行液态背景（pixterm EXCLUSIVE）

- **唯一背景**：白底 + 高明度低饱和蓝 `#9DB8E8` 与浅青 `#B8E2E5`；四个有机色体持续 `clip-path` 形变、位移并交叠，辅以方向性低透明拖影。
- **柔化参数**：液态层 `filter: blur(12px) contrast(8) blur(7px) opacity(.58)`；底部渐隐 `mask-image: linear-gradient(to top, transparent 18.75%, #000 81.25%)`。
- **层级与布局**：液态层 `z-index:0`、时钟内容在上层；只装饰背景，不改变时钟行尺寸、文本位置、待办间距或折叠按钮。
- **稳定挂载钩子**：`clock-liquid` effect 找到时钟行后写入 `.dsh-pixterm-clock-liquid-row` 并插入 `.dsh-pixterm-clock-liquid`；`buildLightExtras()` 只通过这个稳定类关闭行 `::before / ::after` 的旧极光。禁止改用 `.AmGqDq_logoRow` 等会随构建变化的 CSS Module 哈希。
- **退出闭环**：切到非浅色皮肤或 effect 清理时，同时移除液态层与行级稳定类；深色 `canvas.dsh-pixterm-clock-flow` 及其他皮肤原生背景不受影响。

---

## 7. 暗色专属背景层（pixterm-dark EXCLUSIVE）

| 层 | 载体 | 说明 |
| --- | --- | --- |
| ASCII 雕塑背景 | `pre.dsh-pixterm-ascii-bg`（聊天区内 absolute inset 0, z 0） | 镜像双雕塑字符画，字色 `rgba(126,166,245,.38)`，JS 按 cover 语义算字号铺满聊天区；hero 相保留星芒动画 |
| 视频 ASCII 背景 | `canvas.dsh-pixterm-ascii-video` | three.js shader：视频帧→亮度 9 档→glyph atlas，字符梯度 `.: - = + * # % @`，单色相 218° 亮度 ramp .17→.93，120 列，不透明度 .45；CDN 加载失败自动降级 |
| 时钟行流光 | `canvas.dsh-pixterm-clock-flow` | 替换 shell 自带的四色 radial aurora，垫在侧栏时钟下 |
| 设置页「字符背景」 | Settings 页签（`.dsh-pa-*`） | 上传图片/视频→浏览器本地转字符画→预览→确认替换；存 `localStorage[dsh-pixterm-theme:ascii-bg:v1]`（模式/草稿/平移各有 key），可一键恢复默认雕塑 |

切换任何其他皮肤，同步循环立即移除这些层。

---

## 8. 布局特殊规则（暗色）

- 会话台头 `header`：`position:absolute; z-index:6` 盖在滚动内容之上（slot 外壳是 display:contents，定位必须打在 header 元素本身）；滚动体 `padding-top:76px`。
- header 无底边线、无 `::after` 蓝线（Figma 398:777 已去 stroke）。
- 聊天区大表面从实色降为半透明，透出 ASCII 背景，且每区域只保留一层 75% 面纱避免透明度叠加。

---

## 9. 主题红线（改皮肤前必读）

1. **作用域锁死**：一切规则以 `body[data-ds-skin='pixterm']` / `pixterm-dark` 开头，禁止裸写全局选择器影响其他皮肤。
2. **token-only 配色**：新增颜色先登记进 PALETTES（共享角色）或 §1.2 表格（暗色 Figma 专有），再在规则里引用。
3. **暗色不加像素特征**：扫描线 / Press Start 2P / 直角 / steps() / 硬投影属于浅色语言，暗色禁止回流（Figma 稿明确删除）。
4. **结构共享、值分家**：两皮肤共有的结构规则必须写进 `buildCss` 模板；只有暗色特有的才进 `buildDarkExtras`。
5. **fiber 回滚**：任何注入（样式表/背景层/设置页）必须挂 `ctx.effect`，停用插件即恢复默认界面。
6. **第三方包协同**：ui-todo 等业务包里有 pixterm 适配段（方角复选框/输入框/hover 蓝底反白），改皮肤交互语言时需同步检查 `packages/client/ui-todo/src/client/TodoBoard.module.css`。

---

## 10. 已知文档漂移（2026-10 整理时核对，代码为准）

| 条目 | README/注释说法 | 代码实际 |
| --- | --- | --- |
| 暗色气泡 | 6px 圆角 + 硬投影 `6px 6px 0 #05070F` | 24px 圆角 + 玻璃发光（§3.1 注③） |
| 暗色字距 | 注释「letter-spacing .34px」 | 全局 `1px`，markdown `1.5px` |
| 暗色次文字 | 注释锚点 `#9DB0D9` | palette `#ADB2B8`（`#9DB0D9` 仅用于 composer 触发器） |
| 暗色标题色注释 | 6d 注释写 `#EDFF45` | 实际 `#FFD012` |
| 暗色字体权重 | markdown `font-weight:150`、气泡 `200`、code `300` | 非常规字重，VT323 渲染正常但回退字体时表现为近似常规 |
