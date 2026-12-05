/* patch-file 块级手术的单元自测：读真实 cordis.patch.yml 验证查找/启停/增删（纯内存，不写盘）。 */
import { readFile } from 'node:fs/promises'
import { findEntryBlocks, setEntryDisabled, removeEntry, upsertEntry, rawScalar, rawMapping, entryBlockText } from '../host/patch-file.js'
import { entryToYaml } from '../host/entry-yaml.js'

const FILE = 'C:/Users/<username>/.dsh/profiles/web/cordis.patch.yml'
const HOME = 'C:/Users/<username>/.dsh/cordis.patch.yml'
let failed = 0
function assert(cond, label) {
  if (cond) { console.log(`  ok  ${label}`) } else { failed++; console.log(`FAIL  ${label}`) }
}

const text = await readFile(FILE, 'utf8')
const home = await readFile(HOME, 'utf8')

// 1. 找块
const blocks = findEntryBlocks(text)
const ids = blocks.map((b) => b.id)
console.log('profile entries:', ids.join(', '))
for (const want of ['canvas', 'knowledge-graph', 'open-pencil', 'mcp-pencil', 'mcp-dms', 'mcp-umeng', 'mcp-audit', 'mcp-figma', 'mcp-qmd']) {
  assert(ids.includes(want), `findEntryBlocks 找到 ${want}`)
}
const homeIds = findEntryBlocks(home).map((b) => b.id)
console.log('home entries:', homeIds.join(', '))
assert(homeIds.includes('session-query-sqlite'), 'home 找到 session-query-sqlite')
assert(homeIds.includes('bilibili-mcp'), 'home 找到 live 的 bilibili-mcp')
// 合成场景：父级 insert 被注释的归档条目不应被识别
const archived = '# 已下线\n#- insert:\n    - id: mcp-old\n      name: \'@deepseek-ai/dsh-mcp-client\'\n\n- id: live-top\n  config:\n    x: 1\n'
const archivedIds = findEntryBlocks(archived).map((b) => b.id)
assert(!archivedIds.includes('mcp-old'), '父级被注释的条目不识别')
assert(archivedIds.includes('live-top'), '顶层 patch 行正常识别')

// 2. 禁用/启用往返
const disabled = setEntryDisabled(text, 'mcp-figma', true)
assert(disabled !== text, '禁用 mcp-figma 产生改动')
assert(/- id: mcp-figma\n\s+disabled: true/.test(disabled), '禁用行插在 id 之后')
const reenabled = setEntryDisabled(disabled, 'mcp-figma', false)
assert(reenabled === text, '禁用后再启用完全还原')
assert(setEntryDisabled(text, 'no-such', true) === null, '未知条目返回 null')

// 3. 删除（独占 insert 段 → 连同段与上方注释）
const removed = removeEntry(text, 'mcp-qmd')
assert(!/- id: mcp-qmd/.test(removed), '删除后 mcp-qmd 块消失')
assert(!/qmd 本地知识库检索引擎/.test(removed), '删除连同 insert 段上方注释')
assert(/- id: mcp-figma/.test(removed), '其他条目不受影响')
// 共享 insert 段的条目只删自身块
const removedPencil = removeEntry(text, 'mcp-pencil')
assert(!/- id: mcp-pencil/.test(removedPencil), '共享段删除目标消失')
assert(/- id: open-pencil/.test(removedPencil), '共享段邻居保留')
assert(/- insert:/.test(removedPencil), '共享段的 insert 行保留')

// 4. raw 提取
assert(rawScalar(text, 'mcp-dms', 'url') === 'http://127.0.0.1:8787/mcp', 'rawScalar url')
const rawHeaders = rawMapping(text, 'mcp-dms', 'headers')
assert(rawHeaders && rawHeaders.Authorization.startsWith('!!js'), 'dms headers 保留 !!js')
const rawEnv = rawMapping(text, 'mcp-figma', 'env')
assert(rawEnv && rawEnv.FIGMA_API_KEY === '!!js process.env.FIGMA_API_KEY', 'figma env 保留 !!js')
assert(rawEnv.IMAGE_DIR === "'F:/DeepseekHarness/figma_image'", 'figma IMAGE_DIR 原样')

// 5. upsert 替换（保留 !!js 的 env 文本）
const figmaYaml = entryToYaml({
  id: 'mcp-figma', serverName: 'figma', transport: 'stdio',
  command: 'npx', args: ['-y', 'figma-developer-mcp', '--stdio'],
  env: [
    { key: 'FIGMA_API_KEY', value: '!!js process.env.FIGMA_API_KEY' },
    { key: 'IMAGE_DIR', value: 'F:/DeepseekHarness/figma_image' },
  ],
})
const replaced = upsertEntry(text, 'mcp-figma', figmaYaml)
assert(replaced.includes('FIGMA_API_KEY: !!js process.env.FIGMA_API_KEY'), 'upsert 保留 !!js')
assert((replaced.match(/- id: mcp-figma/g) ?? []).length === 1, 'upsert 不重复条目')
assert(/- id: mcp-qmd/.test(replaced), 'upsert 后其他条目仍在')
// 缩进回归：替换必须保持原块缩进（否则条目脱出 insert 段变成顶层 patch 行）
assert(/\n {4}- id: mcp-figma\n {6}name:/.test(replaced), 'upsert 替换保持 4 空格缩进')
assert(/\n {10}FIGMA_API_KEY:/.test(replaced), 'upsert env 键缩进正确')

// 6. upsert 新增（追加新 insert 段）
const bossYaml = entryToYaml({
  id: 'mcp-boss', serverName: 'boss', transport: 'stdio',
  command: 'boss-mcp', args: [], env: [{ key: 'PYTHONUTF8', value: '1' }],
})
const added = upsertEntry(text, 'mcp-boss', bossYaml)
assert(/- insert:\n\s+- id: mcp-boss/.test(added), '新增条目落在 insert 段')
assert(/command: 'boss-mcp'/.test(added), '新增含命令')
assert(/PYTHONUTF8: '1'/.test(added), '新增含 env')

// 7. entryToYaml 的 http 形态
const dmsYaml = entryToYaml({
  id: 'mcp-dms', serverName: 'dms', transport: 'streamable-http',
  url: 'http://127.0.0.1:8787/mcp',
  headers: [{ key: 'Authorization', value: '!!js `Bearer ${process.env.DMS_MCP_TOKEN}`' }],
})
assert(dmsYaml.includes('transport: streamable-http'), 'http transport')
assert(dmsYaml.includes('Authorization: !!js `Bearer ${process.env.DMS_MCP_TOKEN}`'), 'http header !!js 原样')

// 8. entryBlockText
const block = entryBlockText(text, 'mcp-pencil')
assert(block.trimStart().startsWith('- id: mcp-pencil'), '块文本起点')
assert(block.includes('serverName: pencil'), '块文本内容')

console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILURES`)
process.exit(failed === 0 ? 0 : 1)
