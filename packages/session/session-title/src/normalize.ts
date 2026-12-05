/** Title text normalization and UTF-8-safe truncation. */

/** Operating-system-command escape sequences, including unterminated tails. */
const OSC_SEQUENCE = /(?:\u001B\]|\u009D)(?:(?!\u0007|\u001B\\)[\s\S])*(?:\u0007|\u001B\\|$)/gu
/** Control-sequence-introducer escapes such as SGR color codes. */
const CSI_SEQUENCE = /(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]/gu
/** Remaining two-byte ESC control sequences. */
const ESC_SEQUENCE = /\u001B[@-_]/gu
/** Non-whitespace C0/C1 control characters. */
const CONTROL_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu
/** Directional and invisible controls that can make a displayed title deceptive. */
const DIRECTIONAL_CONTROL = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu

/** Reject an invalid public text limit. */
function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`)
  }
}

/** Remove controls and produce one trimmed, whitespace-normalized line. */
function cleanTitleText(input: string): string {
  return input
    .replace(OSC_SEQUENCE, '')
    .replace(CSI_SEQUENCE, '')
    .replace(ESC_SEQUENCE, '')
    .replace(CONTROL_CHARACTER, '')
    .replace(DIRECTIONAL_CONTROL, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * Truncate a string to a UTF-8 byte budget without splitting a Unicode code point.
 * @param input - normalized title text.
 * @param maxBytes - positive UTF-8 byte budget.
 * @returns the longest leading code-point prefix within the budget.
 */
export function truncateTitleUtf8(input: string, maxBytes: number): string {
  assertPositiveInteger('maxBytes', maxBytes)
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input
  let used = 0
  let output = ''
  for (const character of input) {
    const bytes = Buffer.byteLength(character, 'utf8')
    if (used + bytes > maxBytes) break
    output += character
    used += bytes
  }
  return output
}

/**
 * Normalize one accepted session title and enforce its UTF-8 byte budget.
 * @param input - untrusted title text.
 * @param maxBytes - positive maximum encoded size.
 * @returns a terminal-safe one-line title, possibly empty after sanitization.
 */
export function normalizeSessionTitle(input: string, maxBytes: number): string {
  return truncateTitleUtf8(cleanTitleText(input), maxBytes).trimEnd()
}

/**
 * Known load-failure report prefixes (client `chat.loadError` locales). A first
 * human message that IS a pasted error report would otherwise become a useless
 * fallback title like "历史加载失败：history unavailable".
 */
const ERROR_REPORT_PREFIX = /^(?:历史加载失败|Failed to load history)\s*[:：]/iu
/** Error signatures marking the leading sentence as a pasted failure report. */
const ERROR_REPORT_HINT = /(?:history unavailable|corrupt session log)/iu
/** How deep into the text the hint may appear before it counts as intentional prose. */
const ERROR_REPORT_HINT_WINDOW = 200

/**
 * Strip a leading pasted error report so the fallback derives from the user's
 * actual words. Only the first sentence (up to the first `。` or newline) is
 * dropped; when nothing meaningful remains the result is empty and no fallback
 * title is appended (the session keeps its cwd-derived display title).
 */
function stripErrorReportPrefix(input: string): string {
  const trimmed = input.trimStart()
  // 客户端报错横幅开头（中英 locale 固定串），无歧义：剥掉首句；
  // 整段就是一句报错（无句边界）→ 全部剥掉，返回空
  if (ERROR_REPORT_PREFIX.test(trimmed)) {
    const boundary = /^[^。\n]*[。\n]\s*/u.exec(trimmed)
    return boundary ? trimmed.slice(boundary[0].length) : ''
  }
  // 裸贴报错（无前缀）：仅当存在句边界（。或换行）时才剥首句——没有句边界的
  // 长文正常提及这些词（如「定位 history unavailable 的组件」）不得误伤
  if (ERROR_REPORT_HINT.test(trimmed.slice(0, ERROR_REPORT_HINT_WINDOW)) && /[。\n]/u.test(trimmed)) {
    return trimmed.replace(/^[^。\n]*[。\n]\s*/u, '')
  }
  return input
}

/**
 * Derive the deterministic first-prompt fallback.
 * @param input - text from the first eligible human message.
 * @param maxWords - positive whitespace-delimited word cap.
 * @param maxBytes - positive UTF-8 byte cap.
 * @returns the normalized leading words within both limits.
 */
export function fallbackSessionTitle(input: string, maxWords: number, maxBytes: number): string {
  assertPositiveInteger('maxWords', maxWords)
  const words = cleanTitleText(stripErrorReportPrefix(input)).split(' ').filter(Boolean).slice(0, maxWords)
  return truncateTitleUtf8(words.join(' '), maxBytes).trimEnd()
}
