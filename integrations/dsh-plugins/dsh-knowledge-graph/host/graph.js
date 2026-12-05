/**
 * Knowledge-graph scan: build a wikilink node/edge graph from a vault's
 * `knowledge/**` markdown plus `atlas/index.md`. Pure functions — no watcher
 * or HTTP concern lives here, so the scan is independently testable.
 *
 * Node identity is the page title (file basename minus `.md`). Each node gets
 * two orthogonal classification signals:
 *   - `kind`   → document type, derived from its directory (concepts → concept,
 *                entities → entity, topics → topic, sources → source,
 *                questions → question, syntheses → synthesis, atlas → index).
 *   - `domain` → subject domain (AI/Agent, 游戏设计, 视觉生产, 工具/实体,
 *                成长/管理, 导航), derived from frontmatter `tags` (a curated
 *                tag→domain map), with directory rules (entities → 工具/实体,
 *                atlas → 导航) and per-title overrides for untagged pages.
 *
 * Edges are directed wikilink citations: page A linking `[[B]]` yields A → B,
 * resolved only when B names a known node (dangling links to un-created pages
 * are dropped). README.md files are skipped.
 */

import { readdir, readFile } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'

/** Directory-name → node kind (for coloring and legend). */
const KIND_BY_DIR = new Map([
  ['concepts', 'concept'],
  ['entities', 'entity'],
  ['topics', 'topic'],
  ['sources', 'source'],
  ['questions', 'question'],
  ['syntheses', 'synthesis'],
])

/**
 * Subject domains. The id is what ships on each node (`node.domain`); the
 * human labels live in the client so presentation stays out of the scanner.
 */
export const DOMAIN_IDS = ['ai', 'game', 'visual', 'tool', 'growth', 'meta']

/**
 * Curated tag → domain map. Keys are lower-cased frontmatter tags; values are
 * `[domainId, weight]`. Weight 3 = a tag that by itself names a subject domain
 * (e.g. `game-design`, `visual-production`, `management`); weight 2 = a strong
 * in-vault signal; weight 1 = a weak/ambient signal (method vocabulary like
 * `agent`/`workflow` that dominates this vault but does not by itself decide a
 * page's subject). Ambiguous craft tags (video editing, generic QA) are left
 * unmapped so they cannot tip a page away from its real subject.
 */
const TAG_DOMAIN = {
  // ── 游戏设计 ─────────────────────────────────────────────
  'game-design': ['game', 3], '游戏设计': ['game', 3],
  'game-testing': ['game', 3], 'game-operations': ['game', 3],
  'replayability': ['game', 3], 'reward-design': ['game', 3], '奖励设计': ['game', 3],
  'monetization': ['game', 3], 'retention': ['game', 3], '留存设计': ['game', 3],
  'virality': ['game', 3], 'puzzle': ['game', 3],
  'level-design': ['game', 3], 'difficulty-curve': ['game', 3],
  'roguelike': ['game', 3], 'mini-game': ['game', 3], 'indie-game': ['game', 3],
  'indie-dev': ['game', 3], 'gdd': ['game', 3],
  '游戏买量': ['game', 3], '买量': ['game', 3], '休闲游戏': ['game', 3],
  '游戏推广': ['game', 3], '独立游戏': ['game', 3], '耐玩性': ['game', 3],
  '彩绘世界': ['game', 3], 'challenge-mode': ['game', 3], 'dice-mechanics': ['game', 3],
  'player-behavior': ['game', 3], 'character-design': ['game', 3], 'case-study': ['game', 3],
  '体验曲线': ['game', 3], '创意策划': ['game', 3], '素材库': ['game', 3], '广告投放': ['game', 3],
  'flow': ['game', 2], 'frustration': ['game', 2], 'immersion': ['game', 2],
  'atmosphere': ['game', 2], 'feel': ['game', 2], 'emotion': ['game', 2],
  'engagement': ['game', 2], 'psychology': ['game', 2], 'decision-design': ['game', 2],
  'information-design': ['game', 2], 'design-methodology': ['game', 2],
  'idea-generation': ['game', 2], 'prototype': ['game', 2], 'speedrun': ['game', 2],
  // ── 视觉生产 ─────────────────────────────────────────────
  'visual-production': ['visual', 3], 'visual-effects': ['visual', 3],
  'visual-docs': ['visual', 3], 'image-generation': ['visual', 3],
  'ai-video': ['visual', 3], 'seedance': ['visual', 3], 'storyboard': ['visual', 3],
  'css-mask': ['visual', 3], 'webgl': ['visual', 3], 'coordinate-system': ['visual', 3],
  'interaction-design': ['visual', 3], 'html设计': ['visual', 3],
  'frontend': ['visual', 2], 'figma': ['visual', 2], 'prompt-library': ['visual', 2],
  'nextjs': ['visual', 2],
  'taste-skill': ['visual', 2],
  // ── 成长 / 管理 / 组织 ───────────────────────────────────
  'management': ['growth', 3], 'leadership': ['growth', 3], 'system-thinking': ['growth', 3],
  'career': ['growth', 3], 'capability': ['growth', 3], 'ai-era': ['growth', 3],
  'result': ['growth', 3], 'decision': ['growth', 3], 'system': ['growth', 3],
  'habit': ['growth', 3], 'ai-native': ['growth', 3], 'organization': ['growth', 3],
  '组织管理': ['growth', 3], '组织架构': ['growth', 3], '创业': ['growth', 3],
  '自进化': ['growth', 3], '组织记忆': ['growth', 3], 'yc': ['growth', 3],
  '上下文层': ['growth', 3], '护城河': ['growth', 3], '自动化': ['growth', 3],
  'self-improvement': ['growth', 2], '训练数据': ['growth', 2], '冷启动': ['growth', 2],
  '合成数据': ['growth', 2], 'shopify': ['growth', 2], 'slop': ['growth', 2],
  // ── AI / Agent 工程 ──────────────────────────────────────
  'agent-engineering': ['ai', 3], 'harness': ['ai', 3], 'agent-loop': ['ai', 3],
  'agent-architecture': ['ai', 3], 'agent-orchestration': ['ai', 3], 'multi-agent': ['ai', 3],
  'coordinator': ['ai', 3], 'orchestration': ['ai', 3], 'a2a': ['ai', 3],
  'mcp': ['ai', 3], 'webmcp': ['ai', 3], 'llm': ['ai', 3], 'llm-wiki': ['ai', 3],
  'knowledge-management': ['ai', 3], 'knowledge-graph': ['ai', 3], 'rag': ['ai', 3],
  'graphrag': ['ai', 3], 'hybrid-rag': ['ai', 3], 'eval': ['ai', 3],
  'eval设计': ['ai', 3], 'ai-pm': ['ai', 3], 'model-sense': ['ai', 3], 'code-sense': ['ai', 3],
  'prompt-sense': ['ai', 3], 'session-store': ['ai', 3], 'context-management': ['ai', 3],
  'session-management': ['ai', 3], 'dynamic-workflows': ['ai', 3], 'openai-sdk': ['ai', 3],
  'deepseek': ['ai', 3], 'ai-coding': ['ai', 3], 'ai-team': ['ai', 3], 'ai-history': ['ai', 3],
  'deep-learning': ['ai', 3], 'neural-network': ['ai', 3], 'neural-networks': ['ai', 3],
  'gpt': ['ai', 3], 'training': ['ai', 3], 'model': ['ai', 3], 'claude-md': ['ai', 3],
  'slash-commands': ['ai', 3], 'learn-claude-code': ['ai', 3], 'hermes': ['ai', 3],
  'hermes-agent': ['ai', 3], 'openclaw': ['ai', 3], 'openclaw-plugin': ['ai', 3],
  'codex': ['ai', 3], 'postgresql': ['ai', 3], 'vaf': ['ai', 3], 'vkf': ['ai', 3],
  'xiaomi': ['ai', 3], '动态工作流': ['ai', 3], '脑手解耦': ['ai', 3],
  'claude-code': ['ai', 2], 'ai-design': ['ai', 2],
  'product': ['ai', 2], 'coding': ['ai', 2], 'programming': ['ai', 2], 'engineering': ['ai', 2],
  'architecture': ['ai', 2], 'runtime': ['ai', 2], 'infrastructure': ['ai', 2],
  'automation': ['ai', 2], 'cron': ['ai', 2], 'persistence': ['ai', 2],
  'planning': ['ai', 2], 'protocol': ['ai', 2], 'interoperability': ['ai', 2],
  'skill': ['ai', 2], 'skills': ['ai', 2], 'teaching': ['ai', 2], 'learning': ['ai', 2],
  'learning-path': ['ai', 2], 'beginner': ['ai', 2], 'python': ['ai', 2],
  'subprocess': ['ai', 2], 'debugging': ['ai', 2], 'benchmark': ['ai', 2],
  'code-review': ['ai', 2], 'generated-code': ['ai', 2], 'dependency': ['ai', 2],
  'pnpm': ['ai', 2], 'team-collaboration': ['ai', 2], 'sandbox': ['ai', 2],
  'memory': ['ai', 2], 'browser': ['ai', 2], 'w3c': ['ai', 2], 'setup': ['ai', 2],
  'ingestion': ['ai', 2], 'wiki-maintenance': ['ai', 2], 'lint': ['ai', 2],
  'link-style': ['ai', 2], 'knowledge-migration': ['ai', 2], 'paradigm': ['ai', 2],
  'decomposition': ['ai', 2], 'security': ['ai', 2], 'secrets': ['ai', 2],
  'dependencies': ['ai', 2], 'operations': ['ai', 2], 'environment-variables': ['ai', 2],
  'search': ['ai', 2], 'credibility': ['ai', 2], 'china-network': ['ai', 2],
  'wsl2': ['ai', 2], 'webfetch': ['ai', 2],
  'agent': ['ai', 1], 'ai': ['ai', 1], 'evaluation': ['ai', 1],
  'ai-agent': ['ai', 1], 'ai-review': ['ai', 1],
}

/**
 * Per-title domain overrides for pages that lack a decisive `tags` signal
 * (or have no frontmatter at all). Keys are exact page titles.
 */
const TITLE_DOMAIN = {
  'HTML 分析文档设计方法': 'visual',
  'React Bits 调研': 'visual',
}

/**
 * Tie-break priority when two domains score equally: specific subject domains
 * beat the broad AI default. `tool` and `meta` are never tag-scored (directory
 * only), so they need no slot here.
 */
const DOMAIN_PRIORITY = ['game', 'visual', 'growth', 'ai']

/** Wikilink citation: `[[Target]]`, `[[Target|alias]]`, `[[Target#heading]]`. */
const WIKILINK = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g

/** A page title derived from its file path. */
function titleOf(filePath) {
  return basename(filePath, '.md')
}

/** Node kind from the file path relative to the vault root (uses `/`). */
function kindOf(relPath) {
  const parts = relPath.split('/')
  if (parts[0] === 'atlas') return 'index'
  if (parts[0] === 'knowledge' && parts.length >= 2) {
    return KIND_BY_DIR.get(parts[1]) ?? 'page'
  }
  return 'page'
}

/** Extract wikilink targets from one file's text, preserving order. */
export function extractLinks(text) {
  const targets = []
  for (const match of text.matchAll(WIKILINK)) {
    const target = match[1].trim()
    if (target !== '') targets.push(target)
  }
  return targets
}

/**
 * Parse YAML frontmatter (the `---`-fenced block at the top of a page) into a
 * small `{ domain, tags }` shape. Tolerates missing frontmatter and both inline
 * (`tags: [a, b]`) and block-list (`tags:\n  - a`) tag forms. An explicit
 * `domain:` field, when present, is authoritative.
 */
export function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (m === null) return { domain: null, tags: [] }
  const fm = m[1]

  let domain = null
  const dm = fm.match(/^domain:\s*(\S+)\s*$/m)
  if (dm !== null) domain = dm[1].trim().replace(/["']/g, '').toLowerCase()

  const tags = []
  const inline = fm.match(/^tags:\s*\[(.*)\]\s*$/m)
  if (inline !== null) {
    for (const raw of inline[1].split(',')) {
      const t = raw.trim().replace(/["']/g, '')
      if (t !== '') tags.push(t)
    }
  } else if (/^tags:\s*$/m.test(fm)) {
    const idx = fm.indexOf('tags:')
    const rest = fm.slice(idx + 'tags:'.length)
    for (const line of rest.split(/\r?\n/)) {
      const item = line.match(/^\s*-\s*(.+)$/)
      if (item !== null) tags.push(item[1].trim().replace(/["']/g, ''))
      else if (line.trim() === '') continue
      else break
    }
  }
  return { domain, tags }
}

/**
 * Classify a page's subject domain.
 *   1. explicit `domain:` frontmatter (authoritative);
 *   2. directory rules (atlas → meta, entities → tool);
 *   3. per-title override;
 *   4. weighted tag scoring (ties broken by DOMAIN_PRIORITY);
 *   5. fallback `meta` for atlas, `tool` for entities, else `ai`.
 */
export function domainOf(relPath, title, front) {
  if (front.domain !== null && DOMAIN_IDS.includes(front.domain)) return front.domain

  const parts = relPath.split('/')
  if (parts[0] === 'atlas') return 'meta'
  if (parts[0] === 'knowledge' && parts[1] === 'entities') return 'tool'
  if (parts[0] !== 'knowledge') return 'meta'

  if (TITLE_DOMAIN[title] !== undefined) return TITLE_DOMAIN[title]

  const scores = new Map()
  for (const raw of front.tags) {
    const tag = raw.trim().toLowerCase()
    const hit = TAG_DOMAIN[tag]
    if (hit === undefined) continue
    scores.set(hit[0], (scores.get(hit[0]) || 0) + hit[1])
  }
  if (scores.size > 0) {
    let best = null
    let bestScore = -1
    for (const id of DOMAIN_PRIORITY) {
      const s = scores.get(id) || 0
      if (s > bestScore) { bestScore = s; best = id }
    }
    return best ?? 'ai'
  }
  return 'ai'
}

/** Recursively list markdown files under a root (relative paths, sep-joined). */
async function listMarkdown(root) {
  const out = []
  const walk = async (dir) => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return // missing dir → no files
    }
    for (const entry of entries) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(abs)
      } else if (entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md') {
        out.push(relative(root, abs).split(sep).join('/'))
      }
    }
  }
  await walk(root)
  return out
}

/**
 * Scan the vault into a graph. Only `knowledge/**` and `atlas/**` participate.
 * Dangling links are dropped after all nodes are known. A missing vault root
 * yields an empty graph rather than throwing.
 */
export async function scanGraph(options) {
  const nodes = []
  const paths = []
  const titleSet = new Set()

  const knowledgeRoot = join(options.vaultRoot, 'knowledge')
  const atlasRoot = join(options.vaultRoot, 'atlas')

  // listMarkdown returns paths relative to the passed root; re-prefix with the
  // vault-relative directory so both `path` (vault-relative) and the absolute
  // read path are correct.
  for (const dirRel of await listMarkdown(knowledgeRoot)) {
    const relPath = `knowledge/${dirRel}`
    const abs = join(options.vaultRoot, relPath.split('/').join(sep))
    const title = titleOf(abs)
    if (titleSet.has(title)) continue
    titleSet.add(title)
    nodes.push({ id: title, kind: kindOf(relPath), path: relPath })
    paths.push(abs)
  }
  for (const dirRel of await listMarkdown(atlasRoot)) {
    const relPath = `atlas/${dirRel}`
    const abs = join(options.vaultRoot, relPath.split('/').join(sep))
    const title = titleOf(abs)
    if (titleSet.has(title)) continue
    titleSet.add(title)
    nodes.push({ id: title, kind: kindOf(relPath), path: relPath })
    paths.push(abs)
  }

  const edgeSet = new Set()
  const edges = []
  for (let i = 0; i < nodes.length; i++) {
    let text = ''
    try {
      text = await readFile(paths[i], 'utf8')
    } catch {
      continue
    }
    // Classify the node's subject domain from the same text read we already
    // do for links — no second read.
    nodes[i].domain = domainOf(nodes[i].path, nodes[i].id, parseFrontmatter(text))
    for (const target of extractLinks(text)) {
      if (!titleSet.has(target) || target === nodes[i].id) continue
      const key = `${nodes[i].id}\u0000${target}`
      if (edgeSet.has(key)) continue
      edgeSet.add(key)
      edges.push({ source: nodes[i].id, target })
    }
  }

  edges.sort((a, b) => (a.source + a.target).localeCompare(b.source + b.target))
  return { nodes, edges }
}
