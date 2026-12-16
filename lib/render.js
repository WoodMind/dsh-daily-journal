/**
 * Markdown rendering of one snapshot.
 *
 * This is the deterministic fallback: a report always exists even when no model
 * writes one, and every number in it comes from the snapshot. Nothing here
 * guesses — a section with no data says so instead of padding itself with
 * something that merely looks like progress.
 *
 * The report is written one life area at a time (work, study, personal
 * research) and opens with a three-line summary. A day of sessions folds into
 * hundreds of lines of raw material; the reader wants the shape of the day in
 * ten seconds, and the detail only when they go looking for it.
 */
import { localClock } from './dates.js'
import { CATEGORIES, CATEGORY_LABELS, categoriesOf } from './categories.js'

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

/** Keep a summary line short enough to read in one glance. */
function brief(text, max = 24) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (clean.length === 0) return ''
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/** The empty bucket of one category. */
function emptyGroup(key) {
  return {
    key,
    label: CATEGORY_LABELS[key],
    sessions: [],
    commits: [],
    entriesDone: [],
    entriesDoing: [],
    entriesNote: [],
    todosDone: [],
    todosOpen: [],
  }
}

/**
 * Fold a snapshot into the three categories.
 *
 * Sessions, commits and todos carry a path, so they are sorted by the longest
 * configured directory that covers them (and by the path guess when none was
 * configured). A directory may belong to several areas; its items then land in
 * each of them, so counts across categories need not add up to the day's
 * total. Hand-written entries carry their category directly.
 * @param {object} snapshot - the collector's output.
 * @param {{ done?: Array<object>, doing?: Array<object>, note?: Array<object> }} [entries] - hand-written lines.
 * @param {Array<{ path: string, categories?: string[] }>} [repos] - configured directories.
 * @returns {Map<string, object>} category key → that category's items.
 */
export function categoryGroups(snapshot, entries = {}, repos = []) {
  const groups = new Map(CATEGORIES.map((key) => [key, emptyGroup(key)]))
  const pick = (path) => {
    const hits = categoriesOf(path, repos)
      .map((key) => groups.get(key))
      .filter((group) => group !== undefined)
    return hits.length > 0 ? hits : [groups.get('research')]
  }
  for (const session of snapshot.sessions ?? []) for (const group of pick(session.cwd)) group.sessions.push(session)
  for (const commit of snapshot.commits ?? []) for (const group of pick(commit.repo)) group.commits.push(commit)
  for (const todo of snapshot.todos ?? []) {
    for (const group of pick(todo.cwd ?? '')) {
      if (todo.status === 'completed') group.todosDone.push(todo)
      else group.todosOpen.push(todo)
    }
  }
  const kinds = [
    ['done', 'entriesDone'],
    ['doing', 'entriesDoing'],
    ['note', 'entriesNote'],
  ]
  for (const [kind, field] of kinds) {
    for (const entry of entries[kind] ?? []) {
      const key = CATEGORIES.includes(entry.category) ? entry.category : 'work'
      groups.get(key)[field].push(entry)
    }
  }
  return groups
}

/** Whether a category has nothing at all to say. */
function isEmptyGroup(group) {
  return (
    group.sessions.length === 0 &&
    group.commits.length === 0 &&
    group.entriesDone.length === 0 &&
    group.entriesDoing.length === 0 &&
    group.entriesNote.length === 0 &&
    group.todosDone.length === 0 &&
    group.todosOpen.length === 0
  )
}

/**
 * One line of the summary: the counts of a category and up to three
 * highlights, taken from what actually closed that day.
 * @param {object} group - one category bucket.
 * @returns {string} a Markdown list item's body (without the leading `- `).
 */
function groupSummary(group) {
  const done = group.entriesDone.length + group.todosDone.length
  const doing = group.entriesDoing.length + group.todosOpen.length
  const counts = []
  if (group.sessions.length > 0) counts.push(`${group.sessions.length} 个会话`)
  if (group.commits.length > 0) counts.push(`${group.commits.length} 次提交`)
  if (done > 0) counts.push(`完成 ${done} 项`)
  if (doing > 0) counts.push(`进行中 ${doing} 项`)
  if (counts.length === 0) return `**${group.label}**：今天没有记录。`

  const highlights = []
  const seen = new Set()
  const sources = [
    ...group.entriesDone.map((entry) => entry.text),
    ...group.commits.map((commit) => commit.subject),
    ...group.todosDone.map((todo) => todo.content),
  ]
  for (const source of sources) {
    const item = brief(source)
    if (item.length === 0 || seen.has(item)) continue
    seen.add(item)
    highlights.push(item)
    if (highlights.length === 3) break
  }
  const head = `**${group.label}**：${counts.join(' · ')}`
  return highlights.length > 0 ? `${head}。重点：${highlights.join('、')}` : `${head}。`
}

/**
 * Render a snapshot as a Markdown report.
 * @param {object} snapshot - the collector's output.
 * @param {object} [options] - rendering bounds.
 * @param {number} [options.maxCommits] - commit rows to list per category.
 * @param {number} [options.maxNarrated] - sessions to describe per category.
 * @param {{ done: Array<object>, doing: Array<object>, note: Array<object> }} [options.entries]
 *   - lines the person typed by hand for this day.
 * @param {Array<{ path: string, category?: string }>} [options.repos]
 *   - configured directories, whose category overrides the path guess.
 * @returns {string}
 */
export function renderMarkdown(snapshot, options = {}) {
  const maxCommits = options.maxCommits ?? 20
  const maxNarrated = options.maxNarrated ?? 6
  const entries = options.entries ?? { done: [], doing: [], note: [] }
  const repos = options.repos ?? []
  const { stats } = snapshot
  const allSessions = snapshot.sessions ?? []
  const names = uniqueNames(allSessions)
  const groups = categoryGroups(snapshot, entries, repos)
  const lines = []

  lines.push(`# 日报 · ${dayKeyOf(snapshot.from)}`)
  lines.push('')
  // The window is half-open, so its end clock reads 00:00 of the next day;
  // naming it 24:00 keeps the header honest without implying a second day.
  const endClock = clock(snapshot.to) === '00:00' ? '24:00' : clock(snapshot.to)
  lines.push(`> ${clock(snapshot.from)} – ${endClock} · ${stats?.sessions ?? allSessions.length} 个会话 · ${stats?.turns ?? 0} 轮对话`)
  lines.push('')

  // 总结 — three lines, one per life area. Always all three: a missing line
  // would read as "this category did not exist today" instead of "nothing
  // happened in it".
  lines.push('## 总结')
  lines.push('')
  for (const key of CATEGORIES) lines.push(`- ${groupSummary(groups.get(key))}`)
  lines.push('')

  for (const key of CATEGORIES) {
    const group = groups.get(key)
    // An empty category is still named in the summary; the detail sections
    // skip it so the body stays as short as the day actually was.
    if (isEmptyGroup(group)) continue

    lines.push(`## ${group.label}`)
    lines.push('')

    const blocks = []

    // 完成 — only things that actually closed: hand-written lines, commits and
    // completed todos. A busy session is not an accomplishment.
    const doneItems = []
    for (const entry of group.entriesDone) doneItems.push(`- ${entry.text}`)
    for (const commit of group.commits.slice(0, maxCommits)) {
      doneItems.push(`- 提交 \`${commit.hash}\` ${commit.subject}`)
    }
    if (group.commits.length > maxCommits) doneItems.push(`- …… 另有 ${group.commits.length - maxCommits} 次提交`)
    for (const todo of group.todosDone.slice(0, 15)) doneItems.push(`- 完成待办：${todo.content}`)
    if (group.todosDone.length > 15) doneItems.push(`- …… 另有 ${group.todosDone.length - 15} 项待办`)
    if (doneItems.length > 0) blocks.push(['### 完成', doneItems])

    // 进行中
    const doingItems = []
    for (const entry of group.entriesDoing) doingItems.push(`- ${entry.text}`)
    for (const todo of group.todosOpen.slice(0, 15)) {
      doingItems.push(`- ${todo.status === 'in_progress' ? '进行中' : '待开始'}：${todo.content}`)
    }
    if (group.todosOpen.length > 15) doingItems.push(`- …… 另有 ${group.todosOpen.length - 15} 项待办`)
    if (doingItems.length > 0) blocks.push(['### 进行中', doingItems])

    // 在做 — one line per session: what it was asked to do, in the user's own
    // words when there is an excerpt, otherwise just its size.
    const talkItems = []
    for (const session of group.sessions.slice(0, maxNarrated)) {
      const name = names.get(session.id) ?? session.id
      const first = Array.isArray(session.excerpts) ? session.excerpts[0] : undefined
      talkItems.push(
        typeof first === 'string' && first.length > 0
          ? `- **${name}** — ${first}`
          : `- **${name}**（${session.turns} 轮对话）`,
      )
    }
    if (group.sessions.length > maxNarrated) talkItems.push(`- …… 另有 ${group.sessions.length - maxNarrated} 个会话`)
    if (talkItems.length > 0) blocks.push(['### 在做', talkItems])

    if (group.entriesNote.length > 0) {
      blocks.push(['### 备注', group.entriesNote.map((entry) => `- ${entry.text}`)])
    }

    for (const [heading, items] of blocks) {
      lines.push(heading)
      lines.push('')
      lines.push(...items)
      lines.push('')
    }
  }

  return lines.join('\n').trimEnd() + '\n'
}
