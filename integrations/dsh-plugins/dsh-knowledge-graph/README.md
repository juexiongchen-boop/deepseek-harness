# dsh-knowledge-graph

LLM Wiki 知识图谱插件：扫描知识库 vault 的 `knowledge/**` 与 `atlas/index.md`，
把 `[[wikilink]]` 引用建成节点+边图，实时监听 vault 内容增删改，经 SSE 推送。

- **入口**：侧边栏「工作台」区的一张卡片（图标 + 名字 + 说明）。
- **面板**：点击后从右侧滑出抽屉，力导向图按页面类型分色渲染。
- **实时更新**：`fs.watch`（recursive）+ 3 秒轮询兜底；检测到增删改时，
  卡片显示「有更新」徽标，抽屉内实时重绘并列出变化文件。

## 配置

```yaml
- id: knowledge-graph
  name: 'dsh-knowledge-graph'
  config:
    vaultRoot: 'F:/Cursor/LLM_wiki/obsidian_LLM-wiki'
    pollIntervalMs: 3000
```

`vaultRoot` 为必填（知识库 vault 根目录，需含 `knowledge/`、`atlas/`）。

## 变化检测边界

只对 vault 自身的 Markdown 内容（文件集合 + mtime + size + 内容哈希）做 diff，
不做全局文件系统 diff —— 别处的改动不会被误判为知识库更新。
