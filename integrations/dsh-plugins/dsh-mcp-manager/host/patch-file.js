/**
 * Block-level text surgery for cordis patch YAML files.
 *
 * The patch files are hand-maintained: comments describe the entry below them,
 * and `!!js` expressions carry secrets by reference. A parse-and-reserialize
 * cycle would destroy both, so every write here is a text-level operation:
 * locate the `- id: <entryId>` block, then replace / amend / delete exactly
 * those lines. New entries are generated as raw YAML text by the caller, so
 * `!!js` pass-through is preserved verbatim.
 */

/** Match a `- id: <name>` entry opener at any indent (skips commented lines). */
const ENTRY_OPEN = /^(\s*)- id:\s*([A-Za-z0-9_.@/-]+)\s*$/

/**
 * An indented opener is only live when its nearest non-blank ancestor line
 * (strictly smaller indent) is itself uncommented — a block whose `- insert:`
 * parent is commented out (the file's way of archiving an entry) is dead text
 * and must not be managed.
 */
function isLiveEntry(lines, index, indentWidth) {
  if (indentWidth === 0) return true
  for (let i = index - 1; i >= 0; i--) {
    const line = lines[i]
    if (line.trim() === '') continue
    const width = /^(\s*)/.exec(line)[1].length
    if (width >= indentWidth) continue
    return !/^\s*#/.test(line)
  }
  return true
}

/**
 * Locate every entry block in a patch file.
 * A block starts at its `- id:` line and ends right before the next line whose
 * indent is at most the opener's indent and that is not blank or a comment.
 * Comment lines immediately preceding the opener are reported separately so
 * deletions can take them along; when the entry is the sole occupant of a
 * `- insert:` section, the section line and its own comment block are
 * included in that deletion range too.
 * @param {string} text patch file content
 * @returns {Array<{id: string, start: number, end: number, commentStart: number, indent: string}>}
 *   line ranges are [start, end) indexes into the file's line array.
 */
export function findEntryBlocks(text) {
  const lines = text.split(/\r?\n/)
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const m = ENTRY_OPEN.exec(lines[i])
    if (!m) continue
    const indent = m[1]
    const id = m[2]
    if (!isLiveEntry(lines, i, indent.length)) continue
    // Walk backwards over contiguous comment lines directly above the opener.
    let commentStart = i
    while (commentStart > 0 && /^\s*#/.test(lines[commentStart - 1])) commentStart--
    let end = i + 1
    while (end < lines.length) {
      const line = lines[end]
      if (line.trim() === '' || /^\s*#/.test(line)) { end++; continue }
      const lineIndent = /^(\s*)/.exec(line)[1]
      if (lineIndent.length <= indent.length) break
      end++
    }
    // Sole occupant of a `- insert:` section → the deletion range grows to
    // the section line and the comments describing that section.
    if (commentStart > 0) {
      const above = lines[commentStart - 1]
      const insertMatch = /^(\s*)- insert:\s*$/.exec(above)
      if (insertMatch && insertMatch[1].length < indent.length) {
        const siblings = lines.slice(commentStart, end).some((l, off) => {
          const sm = ENTRY_OPEN.exec(l)
          return sm !== null && commentStart + off !== i
        })
        if (!siblings) {
          commentStart--
          while (commentStart > 0 && /^\s*#/.test(lines[commentStart - 1])) commentStart--
        }
      }
    }
    blocks.push({ id, start: i, end, commentStart, indent })
  }
  return blocks
}

/** Read one entry's raw block text (without preceding comments). */
export function entryBlockText(text, entryId) {
  const lines = text.split(/\r?\n/)
  const block = findEntryBlocks(text).find((b) => b.id === entryId)
  if (!block) return null
  return lines.slice(block.start, block.end).join('\n')
}

/** Splice helper: replace lines [start, end) with the given replacement lines. */
function spliceLines(text, start, end, replacement) {
  const lines = text.split(/\r?\n/)
  const next = [...lines.slice(0, start), ...replacement, ...lines.slice(end)]
  return next.join('\n')
}

/**
 * Enable or disable an entry by adding/removing a `disabled: true` line right
 * under its `- id:` opener. Returns null when the entry is unknown.
 */
export function setEntryDisabled(text, entryId, disabled) {
  const lines = text.split(/\r?\n/)
  const block = findEntryBlocks(text).find((b) => b.id === entryId)
  if (!block) return null
  const disabledLine = `${block.indent}  disabled: true`
  const body = lines.slice(block.start + 1, block.end)
  const has = body.some((l) => new RegExp(`^${block.indent}\\s+disabled:\\s*true\\s*$`).test(l))
  if (disabled && !has) {
    return spliceLines(text, block.start + 1, block.start + 1, [disabledLine])
  }
  if (!disabled && has) {
    const kept = body.filter((l) => !new RegExp(`^${block.indent}\\s+disabled:\\s*true\\s*$`).test(l))
    return spliceLines(text, block.start + 1, block.end, kept)
  }
  return text // already in the desired state
}

/**
 * Remove an entry block together with its immediately preceding comment lines.
 * Returns null when the entry is unknown.
 */
export function removeEntry(text, entryId) {
  const block = findEntryBlocks(text).find((b) => b.id === entryId)
  if (!block) return null
  return spliceLines(text, block.commentStart, block.end, [])
}

/**
 * Replace an existing entry block (comments above it are kept), or append a
 * fresh top-level `- insert:` section when the entry is new.
 * @param {string} text patch file content
 * @param {string} entryId target entry id
 * @param {string} blockText raw YAML lines for the entry, starting at `- id:`
 *   at column 0 with relative indentation; the replacement re-indents every
 *   line by the existing block's own indent so the entry stays inside its
 *   `- insert:` section.
 */
export function upsertEntry(text, entryId, blockText) {
  const block = findEntryBlocks(text).find((b) => b.id === entryId)
  const blockLines = blockText.replace(/\n+$/, '').split('\n')
  if (block) {
    const reindented = blockLines.map((l) => (l.trim() === '' ? l : `${block.indent}${l}`))
    return spliceLines(text, block.start, block.end, reindented)
  }
  const trimmed = text.replace(/\s+$/, '')
  return `${trimmed}\n\n# 由 MCP 管理台新增\n- insert:\n${blockLines.map((l) => `    ${l}`).join('\n')}\n`
}

/**
 * Extract the raw (unevaluated) value of a scalar config key from an entry
 * block, e.g. `!!js process.env.X` stays verbatim. Only single-line values
 * are recovered; multi-line structures yield null and callers fall back to
 * the loader's evaluated config.
 */
export function rawScalar(text, entryId, key) {
  const block = entryBlockText(text, entryId)
  if (block === null) return null
  const re = new RegExp(`^\\s+${key}:\\s*(.+?)\\s*$`, 'm')
  const m = re.exec(block)
  return m ? m[1] : null
}

/**
 * Extract raw env/header values of an entry as { KEY: rawValue }. Handles the
 * two-level `env:` / `headers:` mapping style used in cordis patch files.
 */
export function rawMapping(text, entryId, key) {
  const block = entryBlockText(text, entryId)
  if (block === null) return null
  const lines = block.split('\n')
  const out = {}
  let inMap = false
  let mapIndent = -1
  for (const line of lines) {
    const head = new RegExp(`^(\\s*)${key}:\\s*$`).exec(line)
    if (head) {
      inMap = true
      mapIndent = head[1].length
      continue
    }
    if (!inMap) continue
    if (line.trim() === '') continue
    const indent = /^(\s*)/.exec(line)[1].length
    if (indent <= mapIndent) break
    const kv = /^\s*([A-Za-z0-9_]+):\s*(.*?)\s*$/.exec(line)
    if (kv) out[kv[1]] = kv[2]
  }
  return inMap ? out : null
}
