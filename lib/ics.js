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

/**
 * The event body for one report.
 *
 * Deliberately not the whole Markdown. A calendar entry is read in a small
 * popover and most readers collapse a long description, so the full report
 * would be there-but-unread. What survives is the part worth seeing on the
 * day: what got finished, and the one-line counts. The report file itself is
 * one keystroke away in the panel.
 * @param {object} report - a stored report record.
 * @param {number} [limit] - maximum characters, before escaping.
 * @returns {string}
 */
export function descriptionOf(report, limit = 1200) {
  const lines = []
  const done = Array.isArray(report?.entries?.done) ? report.entries.done : []
  for (const text of done) lines.push(`完成:${text}`)
  const doing = Array.isArray(report?.entries?.doing) ? report.entries.doing : []
  for (const text of doing) lines.push(`在做:${text}`)

  // Fall back to the rendered body's first bullets when nothing was written by
  // hand — a day with commits and no notes still deserves more than a count.
  if (lines.length === 0) {
    const body = String(report?.markdown ?? '')
    const section = body.split(/^## /m).find((part) => part.startsWith('今日完成'))
    if (section !== undefined) {
      for (const raw of section.split('\n')) {
        const line = raw.trim()
        if (line.startsWith('- ')) lines.push(line.slice(2))
      }
    }
  }

  const stats = report?.stats ?? {}
  const counts = []
  if (Number.isFinite(stats.commits) && stats.commits > 0) counts.push(`${stats.commits} 次提交`)
  if (Number.isFinite(stats.filesChanged) && stats.filesChanged > 0) counts.push(`${stats.filesChanged} 个文件`)
  if (Number.isFinite(stats.toolCalls) && stats.toolCalls > 0) counts.push(`${stats.toolCalls} 次工具调用`)
  if (counts.length > 0) lines.push('', counts.join(' · '))

  const text = lines.join('\n').trim()
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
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
