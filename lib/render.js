/**
 * Markdown rendering of one snapshot.
 *
 * This is the deterministic fallback: a report always exists even when no model
 * writes one, and every number in it comes from the snapshot. Nothing here
 * guesses — a section with no data says so instead of padding itself with
 * something that merely looks like progress.
 */
import { localClock } from './dates.js'

/** Render an epoch timestamp as `HH:mm`, or an em dash when absent. */
const clock = (time) => (Number.isFinite(time) ? localClock(time) : '—')

/** `YYYY-MM-DD` of a day window's start, in local time. */
function dayKeyOf(time) {
  const date = new Date(time)
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The basename of a path, for compact listings. */
function baseName(path) {
  const parts = String(path).split(/[\\/]/).filter(Boolean)
  return parts.at(-1) ?? String(path)
}

/** A session's display name, falling back through title → directory → id. */
function sessionName(session) {
  if (typeof session.title === 'string' && session.title.length > 0) return session.title
  const directory = baseName(session.cwd)
  return directory.length > 0 ? directory : session.id
}

/**
 * Give every session a name that is unique within the report.
 *
 * Sessions started in the same working directory often share a title, and five
 * identical rows in a table tell the reader nothing; the tail of the id is what
 * actually distinguishes them.
 */
function uniqueNames(sessions) {
  const counts = new Map()
  for (const session of sessions) {
    const name = sessionName(session)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const names = new Map()
  for (const session of sessions) {
    const name = sessionName(session)
    names.set(session.id, counts.get(name) > 1 ? `${name}·${String(session.id).slice(-4)}` : name)
  }
  return names
}

/** Escape a value for a Markdown table cell. */
const cell = (value) => String(value).replace(/\|/g, '\\|').replace(/\n/g, ' ')

/**
 * Render a snapshot as a Markdown report.
 * @param {object} snapshot - the collector's output.
 * @param {object} [options] - rendering bounds.
 * @param {number} [options.maxFiles] - file rows to list.
 * @param {number} [options.maxCommits] - commit rows to list.
 * @param {number} [options.maxSessions] - session rows to list.
 * @param {boolean} [options.includeStats] - whether to append the data summary.
 * @param {{ done: Array<object>, doing: Array<object>, note: Array<object> }} [options.entries]
 *   - lines the person typed by hand for this day.
 * @returns {string}
 */
export function renderMarkdown(snapshot, options = {}) {
  const maxFiles = options.maxFiles ?? 20
  const maxCommits = options.maxCommits ?? 20
  const maxSessions = options.maxSessions ?? 20
  const includeStats = options.includeStats !== false
  const entries = options.entries ?? { done: [], doing: [], note: [] }
  const { stats, sessions, files, commits, todos } = snapshot
  const names = uniqueNames(sessions)
  const lines = []

  lines.push(`# 日报 · ${dayKeyOf(snapshot.from)}`)
  lines.push('')
  // The window is half-open, so its end clock reads 00:00 of the next day;
  // naming it 24:00 keeps the header honest without implying a second day.
  const endClock = clock(snapshot.to) === '00:00' ? '24:00' : clock(snapshot.to)
  lines.push(`> ${clock(snapshot.from)} – ${endClock} · ${stats.sessions} 个会话 · ${stats.turns} 轮对话`)
  lines.push('')

  // 今日完成 — only things that actually closed: commits and completed todos.
  // A busy session is not an accomplishment, so nothing else is listed here.
  lines.push('## 今日完成')
  lines.push('')
  let doneLines = 0
  for (const entry of entries.done) {
    lines.push(`- ${entry.text}`)
    doneLines += 1
  }
  for (const commit of commits.slice(0, maxCommits)) {
    lines.push(`- 提交 \`${commit.hash}\` ${commit.subject}`)
    doneLines += 1
  }
  for (const todo of todos.filter((item) => item.status === 'completed').slice(0, 15)) {
    lines.push(`- 完成待办:${todo.content}`)
    doneLines += 1
  }
  if (doneLines === 0) lines.push('- 没有记录到已完成的提交或待办')
  lines.push('')

  // 进行中
  const ongoing = todos.filter((todo) => todo.status === 'in_progress' || todo.status === 'pending')
  if (ongoing.length > 0 || entries.doing.length > 0) {
    lines.push('## 进行中')
    lines.push('')
    for (const entry of entries.doing) lines.push(`- ${entry.text}`)
    for (const todo of ongoing.slice(0, 15)) {
      lines.push(`- ${todo.status === 'in_progress' ? '进行中' : '待开始'}:${todo.content}`)
    }
    lines.push('')
  }

  // 在做的事 — the one section that uses the session excerpts: what each
  // session was actually asked to do, in the user's own words.
  const narrated = sessions.filter((session) => session.excerpts.length > 0)
  if (narrated.length > 0) {
    lines.push('## 在做的事')
    lines.push('')
    for (const session of narrated.slice(0, 10)) {
      const name = names.get(session.id) ?? session.id
      lines.push(`- **${name}** — ${session.excerpts[0]}`)
      for (const extra of session.excerpts.slice(1, 3)) lines.push(`  - ${extra}`)
    }
    lines.push('')
  }

  // 改动 — grouped by the directory the files live in. A flat list of twenty
  // absolute paths from three different projects is a wall of text; the reader
  // wants "these seven files in lib/, these six in scripts/", and the full path
  // only once per group.
  if (files.length > 0) {
    lines.push('## 改动文件')
    lines.push('')
    const groups = new Map()
    for (const entry of files) {
      const path = String(entry.file)
      const cut = path.lastIndexOf('/')
      const dir = cut > 0 ? path.slice(0, cut) : path
      const name = cut > 0 ? path.slice(cut + 1) : path
      if (!groups.has(dir)) groups.set(dir, [])
      groups.get(dir).push({ name, count: entry.count })
    }
    const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
    let shown = 0
    for (const [dir, items] of ordered) {
      if (shown >= maxFiles) break
      lines.push(`- **${dir}**`)
      for (const item of items) {
        if (shown >= maxFiles) break
        lines.push(`  - \`${item.name}\`${item.count > 1 ? `(${item.count} 个会话改过)` : ''}`)
        shown += 1
      }
    }
    if (files.length > shown) lines.push(`- …… 另有 ${files.length - shown} 个文件`)
    lines.push('')
  }

  // 阻塞
  const blocked = sessions.flatMap((session) => session.errors.map((error) => ({ session, error })))
  if (blocked.length > 0) {
    lines.push('## 遇到的错误')
    lines.push('')
    for (const { session, error } of blocked.slice(0, 8)) {
      lines.push(`- ${names.get(session.id) ?? session.id}:${error}`)
    }
    lines.push('')
  }

  // 会话明细
  if (sessions.length > 0) {
    lines.push('## 会话明细')
    lines.push('')
    lines.push('| 会话 | 开始 | 提问 | 轮次 | 工具调用 |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const session of sessions.slice(0, maxSessions)) {
      lines.push(
        `| ${cell(names.get(session.id) ?? session.id)} | ${clock(session.firstActivity)} | ${session.userMessages} | ${session.turns} | ${session.toolCalls} |`,
      )
    }
    if (sessions.length > maxSessions) lines.push(`| …… 另有 ${sessions.length - maxSessions} 个会话 | | | | |`)
    lines.push('')
  }

  if (entries.note.length > 0) {
    lines.push('## 备注')
    lines.push('')
    for (const entry of entries.note) lines.push(`- ${entry.text}`)
    lines.push('')
  }

  if (includeStats) {
    lines.push('## 数据概览')
    lines.push('')
    lines.push(`- 会话 ${stats.sessions} 个,轮次 ${stats.turns},提问 ${stats.userMessages} 条,工具调用 ${stats.toolCalls} 次`)
    lines.push(`- 改动文件 ${stats.filesChanged} 个,Git 提交 ${stats.commits} 次`)
    lines.push(`- 待办完成 ${stats.todosDone} 项,未完成 ${stats.todosOpen} 项`)
    lines.push('')
  }

  return lines.join('\n').trimEnd() + '\n'
}
