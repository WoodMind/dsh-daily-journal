import { manualDescription } from './manual.js'
import { localClock } from './dates.js'

/**
 * iCalendar export for one day's report.
 *
 * macOS Calendar imports a `.ics` file directly, and an all-day event is the
 * right shape for a daily report: it sits in the month grid without claiming
 * a time slot, and its description can carry the whole Markdown body. Writing
 * iCalendar by hand keeps the plugin dependency-free — the format is a few
 * lines of folded text, and a library would only hide which fields a reader
 * actually relies on.
 *
 * Two details the format punishes:
 * - Every line must be at most 75 OCTETS, folded with CRLF + one space. Bytes,
 *   not characters: a Chinese summary is 3 bytes per glyph, so a naive
 *   character-based fold produces files that some readers reject.
 * - Text values escape `\` `;` `,` and newline. A summary containing a comma
 *   silently truncates otherwise.
 */

/** Fold one content line to the iCalendar 75-octet limit. */
function fold(line) {
  const bytes = Buffer.from(line, 'utf8')
  if (bytes.length <= 75) return line
  const parts = []
  let start = 0
  let limit = 75
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length)
    // Never split a multi-byte sequence: step back off continuation bytes.
    while (end > start && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1
    parts.push(bytes.subarray(start, end).toString('utf8'))
    start = end
    // Continuation lines lose one octet to the leading space.
    limit = 74
  }
  return parts.join('\r\n ')
}

/** Escape a text value. */
function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
}

/** `YYYYMMDD` for an all-day `DATE` value. */
function dateValue(date) {
  return String(date).replace(/-/g, '')
}

/**
 * The event summary for one report.
 *
 * A calendar row is read at a glance in a month grid, so the summary carries
 * the one thing that distinguishes a productive day from an idle one; the
 * detail belongs in the description.
 * @param {object} report - a stored report record.
 * @param {string} [prefix] - leading text, usually the product name.
 * @returns {string}
 */
export function summaryOf(report, prefix = '日报') {
  const stats = report?.stats ?? {}
  const parts = []
  if (Number.isFinite(stats.commits) && stats.commits > 0) parts.push(`${stats.commits} 次提交`)
  if (Number.isFinite(stats.filesChanged) && stats.filesChanged > 0) parts.push(`${stats.filesChanged} 个文件`)
  if (Number.isFinite(stats.sessions) && stats.sessions > 0) parts.push(`${stats.sessions} 个会话`)
  return parts.length === 0 ? `${prefix} · ${report?.date ?? ''}` : `${prefix} · ${parts.join(' · ')}`
}

/** How many accomplishments a calendar popover shows before it says "and more". */
const CALENDAR_ITEMS = 6

/** How long one line of the calendar body may get before it is elided. */
const CALENDAR_LINE = 72

/** Remove Markdown decoration and fold whitespace into single spaces. */
function plainText(value) {
  return String(value ?? '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Elide a line that is too long to read in a narrow popover. */
function clipLine(text, max = CALENDAR_LINE) {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

/** The first sentence of a meeting summary, the way the report states it. */
function firstSentence(text) {
  const flat = plainText(text)
  if (flat === '') return ''
  const match = flat.match(/^[^。！？!?]*[。！？!?]?/)
  const sentence = (match?.[0] ?? flat).trim()
  if (sentence.length < 2) return ''
  return sentence
}

/** The day's 会议 lines: `HH:MM–HH:MM · subject`, plus the summary's first sentence. */
function meetingLines(snapshot) {
  const lines = []
  for (const meeting of Array.isArray(snapshot.meetings) ? snapshot.meetings : []) {
    if (meeting === null || typeof meeting !== 'object') continue
    const start = Number.isFinite(meeting.start) ? localClock(meeting.start) : '—'
    const end = Number.isFinite(meeting.end) ? localClock(meeting.end) : '—'
    const subject = plainText(meeting.subject) || '线上会议'
    lines.push(clipLine(`${start}–${end} · ${subject}`))
    // Only a finished summary is shown; a day without notes says so plainly.
    const summary = typeof meeting.summary === 'string' ? firstSentence(meeting.summary) : ''
    lines.push(`  纪要：${clipLine(summary === '' ? '暂无纪要' : summary)}`)
  }
  return lines
}

/**
 * The day's 今日要点 for the digest: the first sentence of each meeting that
 * carries finished notes, up to three. `render.js`'s rule-based highlights are
 * not stored in the snapshot, and rebuilding them from commits/todos would
 * restate the 今日完成 list line for line — so the digest shows the meeting
 * outcome sentences, which nothing else carries. A day without meeting notes
 * gets no 要点 section rather than a padded one.
 * @param {object} report - a stored report record.
 * @returns {string[]}
 */
function highlightsOf(report) {
  const seen = new Set()
  /** @type {string[]} */
  const out = []
  for (const meeting of Array.isArray(report?.snapshot?.meetings) ? report.snapshot.meetings : []) {
    if (meeting === null || typeof meeting !== 'object') continue
    const sentence = firstSentence(meeting.summary)
    if (sentence === '') continue
    const item = clipLine(`${plainText(meeting.subject) || '线上会议'}：${sentence}`)
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length === 3) break
  }
  return out
}

/**
 * The event body for one report.
 *
 * A calendar entry is read in a small popover, so this is a digest rather than
 * the whole Markdown: one line of numbers, then what got finished. The lines
 * are plain text (no backticks a calendar cannot render), each item appears
 * once, and a long day ends with "另有 N 项" instead of a sentence cut in the
 * middle. The full report is one click away in the panel.
 * @param {object} report - a stored report record.
 * @param {number} [limit] - maximum characters, before escaping.
 * @returns {string}
 */
export function descriptionOf(report, limit = 1200) {
  // A manually edited body is the person's report now: the calendar popover
  // shows that text instead of the snapshot digest it replaced.
  if (typeof report?.manualMarkdown === 'string') return manualDescription(report.manualMarkdown, limit)
  const stats = report?.stats ?? {}
  const entries = report?.entries ?? {}
  const snapshot = report?.snapshot ?? {}

  const handDone = (Array.isArray(entries.done) ? entries.done : []).map(plainText).filter(Boolean)
  const handDoing = (Array.isArray(entries.doing) ? entries.doing : []).map(plainText).filter(Boolean)
  const handmade = handDone.length > 0 || handDoing.length > 0

  /** @type {string[]} */
  let done = []
  if (handmade) {
    done = [...new Set(handDone)]
  } else if (Array.isArray(snapshot.commits) || Array.isArray(snapshot.todos)) {
    // A commit seen through two spellings of the same directory (a macOS
    // path and its differently-cased twin) is still one commit.
    const seen = new Set()
    for (const commit of Array.isArray(snapshot.commits) ? snapshot.commits : []) {
      const subject = plainText(commit?.subject)
      const key = commit?.hash ?? subject
      if (subject.length === 0 || seen.has(key)) continue
      seen.add(key)
      done.push(subject)
    }
    for (const todo of Array.isArray(snapshot.todos) ? snapshot.todos : []) {
      if (todo?.status !== 'completed') continue
      const content = plainText(todo.content).replace(/^完成待办\s*[:：]\s*/, '')
      if (content.length === 0 || seen.has(content)) continue
      seen.add(content)
      done.push(content)
    }
  } else {
    // Older records have no snapshot; their rendered body is all there is.
    const body = String(report?.markdown ?? '')
    const section = body.split(/^## /m).find((part) => part.startsWith('今日完成'))
    if (section !== undefined) {
      for (const raw of section.split('\n')) {
        const line = raw.trim()
        if (!line.startsWith('- ')) continue
        const text = plainText(line.slice(2))
          .replace(/^提交\s+[0-9a-f]{4,40}\s+/, '')
          .replace(/^完成待办\s*[:：]\s*/, '')
        if (text.length > 0) done.push(text)
      }
    }
  }
  // Reading the fallback must not undo the dedupe either.
  done = [...new Set(done)]
  const doing = handmade ? [...new Set(handDoing)] : []

  const lines = []
  const overview = []
  if (Number.isFinite(stats.sessions) && stats.sessions > 0) overview.push(`${stats.sessions} 个会话`)
  if (Number.isFinite(stats.turns) && stats.turns > 0) overview.push(`${stats.turns} 轮对话`)
  if (Number.isFinite(stats.filesChanged) && stats.filesChanged > 0) overview.push(`${stats.filesChanged} 个文件`)
  if (Number.isFinite(stats.commits) && stats.commits > 0) overview.push(`${stats.commits} 次提交`)
  if (overview.length > 0) lines.push(overview.join(' · '))

  const sections = []
  const highlights = highlightsOf(report)
  if (highlights.length > 0) sections.push({ heading: '今日要点', items: highlights })
  if (done.length > 0) sections.push({ heading: '今日完成', items: done })
  // Meetings sit between the accomplishments and 在做的事, per the digest order.
  const meetings = meetingLines(snapshot)
  if (meetings.length > 0) sections.push({ heading: '会议', items: meetings, raw: true })
  if (doing.length > 0) sections.push({ heading: '在做的事', items: doing })
  if (sections.length === 0) lines.push('', '没有记录到已完成的提交或待办')

  let left = CALENDAR_ITEMS
  let hidden = 0
  for (const section of sections) {
    if (section.raw === true) {
      // Meeting rows already carry their own time and notes; they do not
      // consume the accomplishment budget and print as-is.
      if (lines.length > 0) lines.push('')
      lines.push(section.heading)
      lines.push(...section.items)
      continue
    }
    const shown = section.items.slice(0, Math.max(0, left))
    hidden += section.items.length - shown.length
    left -= shown.length
    if (shown.length === 0) continue
    if (lines.length > 0) lines.push('')
    lines.push(section.heading)
    for (const item of shown) lines.push(`• ${clipLine(item)}`)
  }

  if (hidden > 0) {
    if (lines.length > 0) lines.push('')
    lines.push(`… 另有 ${hidden} 项，详见日报`)
  }

  let text = lines.join('\n').trim()
  if (text.length > limit) {
    // Cut at a line boundary so the body never ends in the middle of a word.
    const cut = text.lastIndexOf('\n', limit - 1)
    text = cut > 0 ? `${text.slice(0, cut)}\n…` : `${text.slice(0, limit - 1)}…`
  }
  return text
}

/**
 * Render one report as an iCalendar document with a single all-day event.
 * @param {object} report - a stored report record.
 * @param {object} [options] - export options.
 * @param {string} [options.prefix] - summary prefix.
 * @param {string} [options.calendarName] - the calendar the event belongs to.
 * @param {boolean} [options.alarm] - whether to add a reminder.
 * @returns {string} the `.ics` text.
 */
export function renderIcs(report, options = {}) {
  const date = String(report?.date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`report date "${date}" must be YYYY-MM-DD`)
  const prefix = options.prefix ?? '日报'
  const calendarName = options.calendarName ?? 'DSH 日报'
  // DTSTAMP must be UTC; DTSTART/DTEND for an all-day event are floating dates.
  const stamp = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`
  const start = dateValue(date)
  // DTEND is exclusive: the day after, computed on the local calendar.
  const [year, month, day] = date.split('-').map(Number)
  const end = new Date(year, month - 1, day + 1)
  const endValue = `${end.getFullYear()}${String(end.getMonth() + 1).padStart(2, '0')}${String(end.getDate()).padStart(2, '0')}`

  const description = descriptionOf(report)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DeepSeek Harness//Daily Report//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(calendarName)}`,
    'BEGIN:VEVENT',
    `UID:daily-report-${date}@dsh.local`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${start}`,
    `DTEND;VALUE=DATE:${endValue}`,
    `SUMMARY:${escapeText(summaryOf(report, prefix))}`,
  ]
  if (description.length > 0) lines.push(`DESCRIPTION:${escapeText(description)}`)
  if (options.alarm === true) {
    lines.push('BEGIN:VALARM', 'TRIGGER:-PT0M', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(prefix)}`, 'END:VALARM')
  }
  lines.push('STATUS:CONFIRMED', 'TRANSP:TRANSPARENT', 'END:VEVENT', 'END:VCALENDAR')
  return `${lines.map(fold).join('\r\n')}\r\n`
}
