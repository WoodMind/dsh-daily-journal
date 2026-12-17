/**
 * Helpers for a user-edited report body (`manualMarkdown`).
 *
 * The stored `markdown` is what the panel, exports and push targets read, but
 * a manually edited report must also survive category-scoped delivery: a push
 * target or a calendar scope may only see the `## <label>` sections of the
 * categories it names. These helpers keep that filtering pure and fail closed:
 * text that cannot be split into level-two sections never leaves the panel.
 */

/** A level-two ATX heading: `## <label>`. Deeper headings stay inside a section. */
const SECTION_HEADING = /^##[ \t]+(.*\S)[ \t]*$/

/** A fenced code opener: up to 3 spaces, then three or more backticks or tildes. */
const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})(.*)$/

/**
 * Whether a line leaves an HTML comment open. Comments do not nest; several
 * `<!-- ... -->` pairs on one line are fine, an unmatched `<!--` is not.
 * @param {string} line
 * @returns {boolean}
 */
function endsInComment(line) {
  let rest = line
  for (;;) {
    const open = rest.indexOf('<!--')
    if (open === -1) return false
    const close = rest.indexOf('-->', open + 4)
    if (close === -1) return true
    rest = rest.slice(close + 3)
  }
}

/**
 * Split a manual Markdown body into its level-two sections.
 * Everything before the first `## ` heading is preamble and is not returned,
 * so the report title or a hand-written summary line cannot ride along into a
 * category-scoped payload.
 * @param {string} markdown - the manual body.
 * @returns {Array<{ label: string, markdown: string }>} sections in document order; `markdown` includes the heading line.
 */
export function manualSections(markdown) {
  const text = typeof markdown === 'string' ? markdown : ''
  const sections = []
  let current
  // A `## label` inside a fenced code block or a multi-line HTML comment is
  // not a heading. Treating it as one would cut a section short and could
  // move code/discussion text into another category's scoped output — so the
  // scanner tracks both, including a closing fence no shorter than its opener.
  let fence
  let inComment = false
  for (const line of text.split(/\r?\n/)) {
    let heading = null
    if (fence !== undefined) {
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
      if (closing !== null && closing[1][0] === fence.char && closing[1].length >= fence.length) fence = undefined
    } else if (inComment) {
      const close = line.indexOf('-->')
      if (close !== -1) inComment = endsInComment(line.slice(close + 3))
    } else {
      const opening = FENCE_OPENING.exec(line)
      // CommonMark: a backtick fence's info string may not contain a backtick.
      // A line like ```js``` is inline code, not an opener — treating it as an
      // unclosed fence would swallow every later heading into this section.
      const invalidBacktickInfo = opening !== null && opening[1][0] === '`' && opening[2].includes('`')
      if (opening !== null && !invalidBacktickInfo) {
        fence = { char: opening[1][0], length: opening[1].length }
      } else {
        heading = SECTION_HEADING.exec(line)
        if (heading === null && endsInComment(line)) inComment = true
      }
    }
    if (heading !== null) {
      current = { label: heading[1].trim(), lines: [line] }
      sections.push(current)
      continue
    }
    if (current !== undefined) current.lines.push(line)
  }
  return sections.map((section) => ({ label: section.label, markdown: section.lines.join('\n').trimEnd() }))
}

/**
 * The text a category-scoped reader may see from a manual report body.
 *
 * Only `## <label>` sections whose label is one of the chosen categories are
 * kept, under a fresh `# 日报 · <date>` title. The full preamble, the `## 总结`
 * section and every other category — built-in or not — are dropped. A body
 * without usable sections yields only the title.
 * @param {string} markdown - the manual body.
 * @param {Array<{ label: string }>} chosen - categories in scope.
 * @param {string} date - the report date (`YYYY-MM-DD`).
 * @returns {string} the scoped Markdown.
 */
export function scopedManualMarkdown(markdown, chosen, date) {
  const labels = new Set(
    (Array.isArray(chosen) ? chosen : [])
      .map((category) => (typeof category?.label === 'string' ? category.label.trim() : ''))
      .filter((label) => label.length > 0),
  )
  const header = `# 日报 · ${date}`
  const kept = manualSections(markdown)
    .filter((section) => labels.has(section.label))
    .map((section) => section.markdown)
  return kept.length === 0 ? `${header}\n` : `${header}\n\n${kept.join('\n\n')}\n`
}

/** Strip the most common Markdown decoration from one line for a plain-text popover. */
function plainLine(line) {
  return line
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A plain-text digest of a manual body for the calendar event description.
 * @param {string} markdown - the manual body (already category-filtered for a scoped event).
 * @param {number} [limit] - maximum characters.
 * @returns {string}
 */
export function manualDescription(markdown, limit = 1200) {
  const text = typeof markdown === 'string' ? markdown : ''
  const lines = []
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim()
    if (trimmed.length === 0) {
      if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('')
      continue
    }
    const heading = /^#{1,6}[ \t]+(.*)$/.exec(trimmed)
    const body = heading !== null ? heading[1] : trimmed.replace(/^[-*+][ \t]+/, '').replace(/^\d+\.[ \t]+/, '')
    const plain = plainLine(body)
    if (plain.length > 0) lines.push(plain)
  }
  let out = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  if (out.length > limit) {
    const cut = out.lastIndexOf('\n', limit - 1)
    out = cut > 0 ? `${out.slice(0, cut)}\n…` : `${out.slice(0, limit - 1)}…`
  }
  return out
}
