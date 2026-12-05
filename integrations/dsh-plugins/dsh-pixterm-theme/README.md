# dsh-pixterm-theme

**Pixel Terminal Blue — Light & Dark** — a complete skin family for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web GUI.

![整体效果：白底像素终端](docs/screenshot1.png)

复古像素终端风 × 图标蓝 `#4176E6` × 纯白纸面，并附带一套**保持同规格的暗色终端**。这不只是一套"换皮"，而是一套围绕**阅读效率与可交互性**重新设计过的界面语言。

两个皮肤共用同一套设计语言（同一份 CSS 规则模板），只有配色值不同：

| 皮肤 | 样式 ID | 颜色方案 | 基底 |
| --- | --- | --- | --- |
| 像素终端 | `pixterm` | 强制浅色 | 纯白纸面 + 蓝色像素元素 |
| 像素终端·暗色 | `pixterm-dark` | 强制深色 | 深蓝黑终端 + 蓝色像素元素 |

## 暗色皮肤：按 Figma 设计稿重写（2026-09-05）

暗色皮肤已改为**严格按 Figma 设计稿实现**（文件 `260u1uCg4kGMc7r9BU3hOc`，节点「像素终端-暗色」4:2），不再沿用浅色皮肤的像素终端规则：

- **深空蓝底 + 长春花蓝文字梯度** — 基底 `#0a0e1a` / 浮层 `#0e1322`；文字 `#e8edfb`（主）/ `#9db0d9`（次）/ `#adb2b8`（弱）/ `#818181`（分组标签）；描边 `#2a3864`（分隔）/ `#4176e6`（强调）。
- **去掉旧像素终端特征** — 无 CRT 扫描线、无 Press Start 2P 标题、无文字投影、无直角、无 step 跳变过渡；保留 VT323 字体（设计稿本身指定 VT323，正文 14px / 字距 .34px）。
- **圆角系统** — 按钮/卡片/输入卡统一 6px 圆角（设计稿 cornerRadius=6）。
- **用户气泡** — `#1f62ff` 蓝底 + `#a8bbf2` 文字 + 6px 圆角 + 硬投影 `6px 6px 0 #05070f`（设计稿中唯一保留的硬投影）。
- **白色输入卡** — 深色界面中的白色悬浮卡片：6px 圆角、双层柔和投影、占位文字 `#7ba0e2`、触发器 `#9db0d9` 文字 + 1px 蓝描边。
- **页签** — 激活 `#7ea6f5` + 2px `#4176e6` 下划线；未激活 `#adb2b8` 50% 透明度。
- **浮动 pill**（版本历史/用量监控）— `#034188` 深藍底 + 6px 圆角 + `#e8edfb` 文字。
- **侧边栏时钟** — `#ffd012` 黄色 30px，日期 `#9db0d9` 12px。
- **全屏径向辉光** — `#4176e6` 0% → 16%（设计稿自带，保留）。
- 底部输入区背景渐变 `#0d1526 → #101b33 → #14264d`。

设计稿数据提取产物与验证截图见 `F:\DeepseekHarness\WorkingFile\figma-extract\`。

## 字符背景：全窗口 ASCII 艺术层（pixterm-dark 专属）

暗色皮肤的整个窗口背景是一幅**纯代码字符组成的镜像双雕塑**（灵感来自 REZTOKIA「CREATIVE ECSTASY」字符画海报的技法：图像 → 亮度/剪影密度 → ` .,:;|/\(){}[]<>#&@$` 字符梯度）。它以 `<pre>` 图层挂在 body 下（`position: fixed; z-index: -1`，垫在所有内容之下），JS 按 `background-size: cover` 语义实时计算字号，让字符画**铺满整个视口**（溢出裁切）；聊天区、侧边栏、右侧 dock 面板等大表面在暗色下从实色 `#0a0e1a` 降为半透明（每区域只保留一层 75% 透明度的面纱，内层容器全部透明，避免透明度叠加把背景埋掉）。hero（新会话）视图的中央保留自己的星芒动画，两侧栏位仍透出字符纹理。**只在「像素终端·暗色」风格下出现**——切换任何其他风格，同步循环会立刻把层移除。

**自定义替换**：设置 → 「字符背景」页签 → 选择图片 → 浏览器本地把它转换成字符画（剪影模式适合透明底/深色主体，亮度模式适合照片海报，宽度 40–160 列可调）→ 预览满意后「确认替换背景」。自定义图案存 `localStorage["dsh-pixterm-theme:ascii-bg:v1"]`，即时生效；「恢复默认雕塑」一键还原。

离线转换脚本（用于重新生成默认图案）：`F:\DeepseekHarness\WorkingFile\ascii-bg-extract\img2ascii.ps1`（box-average 真区域采样，支持 `-AlphaInvert` 透明剪影与 `-PixelThreshold` 覆盖率两种模式）。

> ⚠️ 部署注意：`profiles/web/node_modules/dsh-pixterm-theme` 是**实体拷贝**（非 junction），改完 `WorkingFile/dsh-pixterm-theme/client/client.js` 后要手动复制过去再刷新页面。

> 切换方式：设置 → 通用设置 → 外观 → 风格，选择「像素终端·暗色」。暗色皮肤只作用于 `body[data-ds-skin='pixterm-dark']`，不影响默认/新拟态等其他风格。

## 设计点

### 🎮 风格：一台蓝色的像素终端

- **像素字体** — 全局 VT323，主标题 Press Start 2P（中文自动回退系统字体，排版不乱）
- **CRT 质感** — 全屏细扫描线 + 边缘淡蓝暗角，像一张微微发亮的老打印纸
- **像素控件** — 全局方角、按钮底部 2px 蓝色描边（无全框、无投影）、`steps()` 段落式按压动效、像素滚动条

### 📖 阅读：让标题和重点"跳出来"

长篇 Agent 回复最怕读不出层次。这套主题用**加粗 + 硬投影**把关键信息图形化：

- **主标题即图形锚点** — 所有主标题使用 Press Start 2P 像素体，加粗并带 `4px 4px 0` 错位硬投影。标题不再只是"大一点的字"，而是页面里一个个凸起的色块，扫一眼就能抓住结构
- **选中态即重点** — 激活的标签页、当前会话、列表选中项统一**粗体 + 主题蓝**；蓝底选中卡一律反白，当前位置永远一眼可辨
- **引用块蓝边条** — 重点结论用 4px 蓝色左边条 + 淡蓝底托住，和正文形成明确的"这是重点"信号
- **用户气泡带投影** — 你的消息是白色卡片 + 蓝边 + `6px 6px 0` 硬投影，在白底对话流里和 Agent 的回复形成清晰的"谁在说"分界

![阅读层级：标题投影、引用蓝条、代码框、气泡投影](docs/screenshot2.png)

### 🖱️ 交互：能点的，一眼可见

白底界面最容易让人分不清"哪里能点"。这套主题给所有可交互内容加上**点击提示边框**，让可操作性成为视觉语言的一部分：

- **可点必有下边描边** — 按钮、开关卡片、工具行统一只加 2px 蓝色**底部描边**，去掉全描边框和硬投影，视觉更轻；按下时底部描边换色（`steps()`），仍有明确反馈
- **文字必无框** — 标签页、标题、图标、纯文字一律去除描边。有下边描边即可点，无描边即阅读，规则简单到不需要思考
- **选中即反白** — 选中的卡片 / 段落按钮变为蓝底白字加粗，开关状态、当前视图（对话 / 轨迹 / Turns / Calls）无需寻找小圆点

![交互提示：设置页的开关卡片与选中反白](docs/screenshot3.png)

![交互提示：轨迹视图的工具行与选中段落](docs/screenshot4.png)

![交互提示：Dock 面板里带提示边框的可点卡片](docs/screenshot5.png)

### 🔵 色彩：一种蓝，用到底

整套皮肤只有一个主角——取自一枚图标的 `#4176E6`：品牌色、提示边框、选区、焦点框、选中态、标题全部统一；状态色（错误 / 警告 / 成功）压低饱和度做配角，不与主蓝抢戏。

### ⬜ 基底：一整张白纸

侧栏、头部、聊天区、输入框、气泡、文件树、悬停卡片、设置页、Dock 面板（Explorer / 终端）全部统一为纯白，蓝色像素元素点缀其上；输入框背后只保留一条柔和的蓝色纵向渐变，作为整张纸唯一的"氛围光"。

> 像素字体来自 Google Fonts（VT323 / Press Start 2P），离线环境自动回退等宽字体，布局与配色不受影响。
> 主题通过 DSH 主题服务的 `overrideTokens` 叠层和一张注入样式表实现，**不修改任何产品文件**——禁用或卸载即恢复默认界面。

## 安装

```bash
# 直接从 GitHub 安装（推荐，无需发布 npm）
dsh plugin --profile web add github:juexiongchen-boop/dsh-pixterm-theme

# 本地目录安装（开发 / 离线分享）
dsh plugin --profile web add <path-to-dsh-pixterm-theme>

# 或发布到 npm 后
dsh plugin --profile web add dsh-pixterm-theme
```

安装后重启 `dsh web` 并刷新页面即生效。

## 卸载 / 停用

```bash
dsh plugin --profile web remove dsh-pixterm-theme
```

重启后界面恢复原样，无任何残留。

## 发布到 npm（可选）

```bash
cd dsh-pixterm-theme
npm publish --access public
```

> 如果 `dsh-pixterm-theme` 名字被占用，改成你的专属名字（如 `@yourname/dsh-pixterm-theme`），
> 记得同步修改 `package.json` 的 `name`、`cordis.patch.yml` 里的 `name` 字段。

## 工作原理

| 文件 | 作用 |
| --- | --- |
| `cordis.patch.yml` | 向 profile 组合插入一行 `pixterm-theme` 插件 |
| `host/index.js` | 宿主侧空插件（皮肤不需要宿主能力） |
| `client/client.js` | 浏览器侧：① 用 `theme.registerSkin` 注册 `pixterm`（浅色）与 `pixterm-dark`（深色）两个皮肤；② 注入一张同时含两套 `body[data-ds-skin]` 作用域规则的样式表（同一模板、两套配色） |

两个副作用都挂在插件 fiber 上，停用即整体回滚。

## License

MIT
