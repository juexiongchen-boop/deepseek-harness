# dsh-mcp-manager

DSH 的 MCP 统一管理台：把 profile 里所有 `@deepseek-ai/dsh-mcp-client` 实例收进一个面板管起来。

## 能力

- **状态总览**：每个 MCP 一张卡片——连通状态灯（绿=已连通 / 琥珀=未连通重连中 / 红=加载失败 / 灰=已禁用）、工具数量、传输方式、端点/命令
- **启停**：禁用/启用单个 MCP，写入 `cordis.patch.yml` 后由内核 `watchUserPatches` 事务化热生效，**无需重启 DSH**
- **重连**：disable→enable 文件往返强制重建 fiber（同 config 的 loader.update 是 no-op）
- **增删改**：表单化新增/编辑/删除 MCP 条目；`!!js` 密钥引用原样保留，注释不丢

## 结构

```
host/index.js       Cordis 插件：/mcp-manager/* HTTP 路由（list / set-enabled / reconnect / upsert / remove）
host/patch-file.js  cordis.patch.yml 块级文本手术（保留注释与 !!js）
host/entry-yaml.js  条目 → YAML 文本生成
client/client.js    侧栏工作台卡片 + 右侧抽屉面板
tests/              patch-file 单元自测（node tests/patch-file.test.mjs）
```

## 部署

包本体经 `profiles/web/node_modules/dsh-mcp-manager`（junction）解析；条目加在
`~/.dsh/profiles/web/cordis.patch.yml` 的 insert 段（见本包 `cordis.patch.yml`），
`config.patchPaths` 列出允许管理的 patch 文件。写入即热生效；面板显示
「已写入，重启后生效」时说明 watcher 未应用。

## 状态判据

fiber `active` ≠ 已连通：`failOnStartupError: false` 时首次连接失败也会激活并进入重连循环。
面板的「连通」= fiber active **且** 注册工具数 > 0。
