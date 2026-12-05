/**
 * Generate the raw YAML block text for one mcp-client entry from structured
 * panel data. Values that start with `!!js ` are emitted verbatim so secret
 * indirections (`!!js process.env.X`) survive an edit round-trip.
 */

/** Quote a scalar for YAML unless it is an !!js expression. */
function scalar(value) {
  if (typeof value !== 'string') return String(value)
  if (value.startsWith('!!js ')) return value
  // Single-quote and escape embedded quotes; safe for every scalar we emit.
  return `'${value.replace(/'/g, "''")}'`
}

function mappingLines(key, entries, indent) {
  if (!entries || entries.length === 0) return []
  const lines = [`${indent}${key}:`]
  for (const { key: k, value } of entries) {
    if (!k) continue
    lines.push(`${indent}  ${k}: ${scalar(value)}`)
  }
  return lines.length > 1 ? lines : []
}

/**
 * @param {object} entry panel payload
 * @param {string} entry.id loader entry id (e.g. `mcp-boss`)
 * @param {string} entry.serverName public tool namespace (e.g. `boss`)
 * @param {'stdio'|'streamable-http'} entry.transport
 * @param {string} [entry.command] stdio executable
 * @param {string[]} [entry.args] stdio arguments
 * @param {Array<{key:string,value:string}>} [entry.env] stdio env vars
 * @param {string} [entry.url] streamable-http endpoint
 * @param {Array<{key:string,value:string}>} [entry.headers] http headers
 * @param {boolean} [entry.failOnStartupError]
 * @param {boolean} [entry.disabled] write `disabled: true` under the id
 * @returns {string} YAML block starting at `- id:`, no leading indent.
 */
export function entryToYaml(entry) {
  const lines = [`- id: ${entry.id}`]
  if (entry.disabled) lines.push('  disabled: true')
  lines.push(`  name: '@deepseek-ai/dsh-mcp-client'`)
  lines.push('  config:')
  lines.push(`    serverName: ${entry.serverName}`)
  lines.push(`    transport: ${entry.transport}`)
  if (entry.transport === 'streamable-http') {
    lines.push(`    url: ${scalar(entry.url ?? '')}`)
    lines.push(...mappingLines('headers', entry.headers, '    '))
  } else {
    lines.push(`    command: ${scalar(entry.command ?? '')}`)
    if (entry.args && entry.args.length > 0) {
      lines.push(`    args: [${entry.args.map(scalar).join(', ')}]`)
    }
    lines.push(...mappingLines('env', entry.env, '    '))
  }
  if (entry.failOnStartupError) lines.push('    failOnStartupError: true')
  return lines.join('\n')
}

/** Suggest a loader entry id from a serverName (`boss` → `mcp-boss`). */
export function suggestEntryId(serverName) {
  return `mcp-${serverName}`
}
