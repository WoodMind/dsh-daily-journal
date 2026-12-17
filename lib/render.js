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
import { CATEGORY_LABELS, DEFAULT_CATEGORIES, categoriesOf } from './categories.js'

/**
 * The category definitions this render should use.
 *
 * `undefined` means the three built-ins. An explicit list is honoured in its
 * own order and with its own labels, including an empty list (a scoped report
 * whose scope names no current category renders only the header). Definitions
 * may be objects `{ key, label }` or plain keys.
 * @param {unknown} categories - caller-supplied definitions.
 * @returns {Array<{key: string, label: string, builtin: boolean}>}
 */
function renderCategories(categories) {
  if (categories === undefined || categories === null || !Array.isArray(categories)) {
    return DEFAULT_CATEGORIES.map((category) => ({ ...category }))
  }
  const out = []
  const seen = new Set()
  for (const item of categories) {
    const key = typeof item === 'string' ? item : item?.key
    if (typeof key !== 'string' || key.length === 0 || seen.has(key)) continue
    seen.add(key)
    const label =
      typeof item === 'object' && item !== null && typeof item.label === 'string' && item.label.length > 0
        ? item.label
        : (CATEGORY_LABELS[key] ?? key)
    out.push({ key, label, builtin: CATEGORY_LABELS[key] !== undefined })
  }
  return out
}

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

/**
 * A highlight is shown in full: the summary is the only place a reader who
 * never opens the tab sees an outcome, so a half-sentence ending in "…" is
 * worse than a second line of text. Only whitespace is folded so the bullet
 * stays a single Markdown item.
 */
function highlightText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/** A meeting's length, written the way a person would say it. */
function durationText(minutes) {
  const total = Number(minutes)
  if (!Number.isFinite(total) || total <= 0) return '时长未知'
  if (total < 1) return '不足 1 分钟'
  const rounded = Math.round(total)
  if (rounded < 60) return `${rounded} 分钟`
  const hours = Math.floor(rounded / 60)
  const rest = rounded % 60
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`
}

/** The empty bucket of one category. */
function emptyGroup(key, label) {
  return {
    key,
    label,
    sessions: [],
    commits: [],
    entriesDone: [],
    entriesDoing: [],
    entriesNote: [],
    todosDone: [],
    todosOpen: [],
    meetings: [],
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
 * @param {Array<{ key: string, label?: string }>} [categories] - category definitions in report order; defaults to the three built-ins.
 * @returns {Map<string, object>} category key → that category's items.
 */
export function categoryGroups(snapshot, entries = {}, repos = [], categories) {
  const list = renderCategories(categories)
  const keys = list.map((category) => category.key)
  const groups = new Map(list.map((category) => [category.key, emptyGroup(category.key, category.label)]))
  const firstKey = keys[0]
  const workKey = keys.includes('work') ? 'work' : firstKey
  const researchKey = keys.includes('research') ? 'research' : keys[keys.length - 1]
  const pick = (path) => {
    if (groups.size === 0) return []
    let hits = []
    try {
      hits = categoriesOf(path, repos, keys)
        .map((key) => groups.get(key))
        .filter((group) => group !== undefined)
    } catch {
      // A stored directory rule that names a category no current category
      // list contains must not make an old report un-renderable.
      hits = []
    }
    if (hits.length > 0) return hits
    const fallback = groups.get(researchKey) ?? groups.get(firstKey)
    return fallback === undefined ? [] : [fallback]
  }
  for (const session of snapshot.sessions ?? []) for (const group of pick(session.cwd)) group.sessions.push(session)
  for (const commit of snapshot.commits ?? []) for (const group of pick(commit.repo)) group.commits.push(commit)
  for (const todo of snapshot.todos ?? []) {
    // Old (0.1.x) reports stored todos without a path. Those were work
    // checklists, not research, so an absent path must not silently move the
    // whole list into 个人研究 after the stored snapshot is re-rendered.
    const targets = typeof todo.cwd === 'string' && todo.cwd.length > 0 ? pick(todo.cwd) : [groups.get(workKey)].filter((group) => group !== undefined)
    for (const group of targets) {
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
      // A line stored before categories were renamed or removed keeps its old
      // key: it belongs to the first category of the current list.
      const key = groups.has(entry.category) ? entry.category : firstKey
      const group = groups.get(key)
      if (group !== undefined) group[field].push(entry)
    }
  }
  // A meeting is work by default. The collector only stores meetings that
  // actually ended inside the day window, so the list is already bounded;
  // sorting here keeps a snapshot stored by an older writer stable on reweave.
  const meetings = (Array.isArray(snapshot.meetings) ? snapshot.meetings : [])
    .filter((meeting) => meeting !== null && typeof meeting === 'object' && Number.isFinite(meeting.start))
    .slice()
    .sort((a, b) => a.start - b.start)
  const meetingGroup = groups.get(workKey)
  if (meetingGroup !== undefined) for (const meeting of meetings) meetingGroup.meetings.push(meeting)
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
    group.todosOpen.length === 0 &&
    group.meetings.length === 0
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
  // Only todos that are actually in progress are called that. A checklist
  // item nobody has started yet is "待开始", and the summary must not inflate
  // the day by counting it as work underway; the detail lines already draw
  // this distinction.
  const doing = group.entriesDoing.length + group.todosOpen.filter((todo) => todo.status === 'in_progress').length
  const pending = group.todosOpen.filter((todo) => todo.status !== 'in_progress').length
  const counts = []
  if (group.sessions.length > 0) counts.push(`${group.sessions.length} 个会话`)
  if (group.commits.length > 0) counts.push(`${group.commits.length} 次提交`)
  if (group.meetings.length > 0) counts.push(`${group.meetings.length} 场会议`)
  if (done > 0) counts.push(`完成 ${done} 项`)
  if (doing > 0) counts.push(`进行中 ${doing} 项`)
  if (pending > 0) counts.push(`待开始 ${pending} 项`)
  if (counts.length === 0) return `**${group.label}**：今天没有记录。`

  const highlights = []
  const seen = new Set()
  const sources = [
    ...group.entriesDone.map((entry) => entry.text),
    ...group.meetings.map((meeting) => meeting.subject ?? '线上会议'),
    ...group.commits.map((commit) => commit.subject),
    ...group.todosDone.map((todo) => todo.content),
  ]
  for (const source of sources) {
    const item = highlightText(source)
    if (item.length === 0 || seen.has(item)) continue
    seen.add(item)
    highlights.push(item)
    if (highlights.length === 3) break
  }
  const head = `**${group.label}**：${counts.join(' · ')}`
  return highlights.length > 0 ? `${head}。重点：${highlights.join(' ｜ ')}` : `${head}。`
}

/**
 * Render a snapshot as a Markdown report.
 * @param {object} snapshot - the collector's output.
 * @param {object} [options] - rendering bounds.
 * @param {number} [options.maxCommits] - commit rows to list per category.
 * @param {number} [options.maxNarrated] - sessions to describe per category.
 * @param {number} [options.maxMeetings] - meeting rows to list per category.
 * @param {{ done: Array<object>, doing: Array<object>, note: Array<object> }} [options.entries]
 *   - lines the person typed by hand for this day.
 * @param {Array<{ path: string, category?: string }>} [options.repos]
 *   - configured directories, whose category overrides the path guess.
 * @param {Array<{ key: string, label: string, builtin: boolean }>} [options.categories]
 *   - the current category definitions, in report order.
 * @returns {string}
 */
export function renderMarkdown(snapshot, options = {}) {
  const maxCommits = options.maxCommits ?? 20
  const maxNarrated = options.maxNarrated ?? 6
  const maxMeetings = options.maxMeetings ?? 20
  const entries = options.entries ?? { done: [], doing: [], note: [] }
  const repos = options.repos ?? []
  const { stats } = snapshot
  const allSessions = snapshot.sessions ?? []
  const names = uniqueNames(allSessions)
  const list = renderCategories(options.categories)
  const groups = categoryGroups(snapshot, entries, repos, list)
  const lines = []

  lines.push(`# 日报 · ${dayKeyOf(snapshot.from)}`)
  lines.push('')
  // The window is half-open, so its end clock reads 00:00 of the next day;
  // naming it 24:00 keeps the header honest without implying a second day.
  const endClock = clock(snapshot.to) === '00:00' ? '24:00' : clock(snapshot.to)
  lines.push(`> ${clock(snapshot.from)} – ${endClock} · ${stats?.sessions ?? allSessions.length} 个会话 · ${stats?.turns ?? 0} 轮对话`)
  lines.push('')

  // 总结 — one line per current category (including a newly added empty one).
  // A missing line would read as "this category did not exist" instead of
  // "nothing happened in it".
  lines.push('## 总结')
  lines.push('')
  for (const category of list) lines.push(`- ${groupSummary(groups.get(category.key))}`)
  lines.push('')

  for (const category of list) {
    const group = groups.get(category.key)
    // An empty category is still named in the summary; the detail sections
    // skip it so the body stays as short as the day actually was.
    if (isEmptyGroup(group)) continue

    lines.push(`## ${group.label}`)
    lines.push('')

    const blocks = []

    // 腾讯会议 — only meetings that actually ended inside this local day, read
    // from the user's Tencent Meeting account via the read-only `tmeet` CLI.
    // A failed or unavailable CLI leaves this block out entirely: a temporary
    // auth problem must not be reported as "no meetings happened".
    if (group.meetings.length > 0) {
      const meetingItems = group.meetings.slice(0, maxMeetings).map((meeting) => {
        const start = Number.isFinite(meeting.start) ? localClock(meeting.start) : '—'
        const end = Number.isFinite(meeting.end) ? localClock(meeting.end) : '—'
        const minutes = Number.isFinite(meeting.durationMinutes)
          ? meeting.durationMinutes
          : (meeting.end - meeting.start) / 60000
        const subject = highlightText(meeting.subject) || '线上会议'
        const row = `- ${start}–${end} · ${subject}（${durationText(minutes)}）`
        // A meeting may carry the notes Tencent Meeting generated for it. Only
        // the finished summary is shown — raw speaker points, todos and names
        // stay in the snapshot. A snapshot from before notes existed has
        // neither field and keeps exactly the row it always had.
        const summary = typeof meeting.summary === 'string' ? highlightText(meeting.summary) : ''
        if (summary !== '') return `${row}\n  - 会议摘要：${summary}`
        if (meeting.summaryStatus === 'empty') return `${row}\n  - 暂无会议纪要（腾讯会议未生成元宝纪要）`
        if (meeting.summaryStatus === 'unavailable') return `${row}\n  - 会议纪要暂时读取失败，可稍后重新生成日报`
        return row
      })
      if (group.meetings.length > maxMeetings) meetingItems.push(`- …… 另有 ${group.meetings.length - maxMeetings} 场会议`)
      blocks.push(['### 腾讯会议', meetingItems])
    }

    // 完成 — only things that actually closed: hand-written lines, commits and
    // completed todos. A busy session is not an accomplishment.
    const doneItems = []
    for (const entry of group.entriesDone) doneItems.push(`- ${highlightText(entry.text)}`)
    for (const commit of group.commits.slice(0, maxCommits)) {
      doneItems.push(`- 提交 \`${commit.hash}\` ${highlightText(commit.subject)}`)
    }
    if (group.commits.length > maxCommits) doneItems.push(`- …… 另有 ${group.commits.length - maxCommits} 次提交`)
    for (const todo of group.todosDone.slice(0, 15)) doneItems.push(`- 完成待办：${highlightText(todo.content)}`)
    if (group.todosDone.length > 15) doneItems.push(`- …… 另有 ${group.todosDone.length - 15} 项待办`)
    if (doneItems.length > 0) blocks.push(['### 完成', doneItems])

    // 进行中 — hand-written in-progress lines and todos that are actually
    // in_progress. Todos nobody has started get their own 待开始 block below,
    // matching the two separate counters in the summary.
    const todosInProgress = group.todosOpen.filter((todo) => todo.status === 'in_progress')
    const todosPending = group.todosOpen.filter((todo) => todo.status !== 'in_progress')
    const doingItems = []
    for (const entry of group.entriesDoing) doingItems.push(`- ${highlightText(entry.text)}`)
    for (const todo of todosInProgress.slice(0, 15)) doingItems.push(`- ${highlightText(todo.content)}`)
    if (todosInProgress.length > 15) doingItems.push(`- …… 另有 ${todosInProgress.length - 15} 项待办`)
    if (doingItems.length > 0) blocks.push(['### 进行中', doingItems])

    const pendingItems = todosPending.slice(0, 15).map((todo) => `- ${highlightText(todo.content)}`)
    if (todosPending.length > 15) pendingItems.push(`- …… 另有 ${todosPending.length - 15} 项待开始`)
    if (pendingItems.length > 0) blocks.push(['### 待开始', pendingItems])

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
      blocks.push(['### 备注', group.entriesNote.map((entry) => `- ${highlightText(entry.text)}`)])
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
