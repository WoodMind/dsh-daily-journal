/**
 * Markdown rendering of one snapshot.
 *
 * This is the deterministic fallback: a report always exists even when no model
 * writes one, and every number in it comes from the snapshot. Nothing here
 * guesses — a section with no data says so instead of padding itself with
 * something that merely looks like progress.
 *
 * Since 0.6.0 the report reads top-down in four sections:
 *   ## 今日要点 — 3–5 result-first sentences, assembled by rules (or supplied
 *                 wholesale by options.highlights, the reserved AI hook);
 *   ## 关键进展 — 完成 / 在做 / 待办, the shape of the day at a glance;
 *   ## 风险点   — session errors, pending backlog, failed meeting reads;
 *                 omitted entirely on a risk-free day;
 *   ## 明细     — the full per-category record, folded in a <details> block
 *                 (unfolded for the docx format, which has no HTML containers).
 */
import { localClock } from './dates.js'
import { CATEGORY_LABELS, DEFAULT_CATEGORIES, categoriesOf } from './categories.js'

/** How many highlight sentences the rule-based 今日要点 emits at most. */
const MAX_HIGHLIGHTS = 5

/** A pending backlog above this many items is a risk signal, not noise. */
const PENDING_RISK_THRESHOLD = 5

/** How many names a risk line lists before folding into "等 N 个/场". */
const RISK_NAMES_SHOWN = 3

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
 * One line of the category overview (the 分类概览 at the head of 明细): the
 * counts of a category and up to three highlights, taken from what actually
 * closed that day.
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
 * The first sentence of a meeting summary, for a 今日要点 candidate. Text
 * without sentence punctuation keeps its head, cut at the cap so one long
 * paragraph cannot swallow the whole section.
 * @param {unknown} text - the raw summary.
 * @returns {string} a single folded sentence, or '' when there is nothing.
 */
function firstSentence(text) {
  const flat = highlightText(text)
  if (flat === '') return ''
  const match = flat.match(/^[^。！？!?]*[。！？!?]?/)
  let sentence = (match?.[0] ?? flat).trim()
  if (sentence.length < 2) return ''
  if (sentence.length > 100) sentence = `${sentence.slice(0, 100)}……`
  return sentence
}

/** Whether the day contains anything at all — activity, not just results. */
function dayHasActivity(snapshot, entries) {
  const stats = snapshot.stats
  if (stats !== null && typeof stats === 'object') {
    const keys = ['sessions', 'turns', 'userMessages', 'toolCalls', 'filesChanged', 'commits', 'todosDone', 'todosOpen']
    if (keys.some((key) => Number(stats[key]) > 0)) return true
  }
  if ((snapshot.sessions ?? []).length > 0) return true
  if ((snapshot.commits ?? []).length > 0) return true
  if ((snapshot.todos ?? []).length > 0) return true
  if ((snapshot.meetings ?? []).length > 0) return true
  const hand = entries ?? {}
  return (hand.done ?? []).length > 0 || (hand.doing ?? []).length > 0 || (hand.note ?? []).length > 0
}

/**
 * The rule-based 今日要点: up to five result-first sentences assembled from
 * what the snapshot already states, in source priority:
 *   1. hand-written done lines — the person's own outcome sentences;
 *   2. completed todos;
 *   3. commits, aggregated per repository so ten commits to one project read
 *      as one outcome instead of ten rows;
 *   4. the first sentence of each meeting's finished summary.
 * Every number is the snapshot's own count; nothing is composed, inflated or
 * invented. The caller decides what to do when this returns [].
 * @param {object} snapshot - the collector's output.
 * @param {Array<{key: string, label: string, builtin: boolean}>} list - category definitions in report order.
 * @param {Map<string, object>} groups - category key → bucket (from categoryGroups).
 * @returns {string[]} highlight bodies, without the leading `- `.
 */
function ruleHighlights(snapshot, list, groups) {
  const candidates = []
  const seen = new Set()
  const push = (text) => {
    const item = highlightText(text)
    if (item.length === 0 || seen.has(item)) return
    seen.add(item)
    candidates.push(item)
  }
  for (const category of list) {
    const group = groups.get(category.key)
    if (group === undefined) continue
    for (const entry of group.entriesDone) push(entry.text)
  }
  for (const category of list) {
    const group = groups.get(category.key)
    if (group === undefined) continue
    for (const todo of group.todosDone) push(`完成待办：${todo.content}`)
  }
  const perRepo = new Map()
  for (const commit of Array.isArray(snapshot.commits) ? snapshot.commits : []) {
    const repo = typeof commit.repo === 'string' ? commit.repo : ''
    const bucket = perRepo.get(repo) ?? { count: 0, subject: '' }
    bucket.count += 1
    if (bucket.subject === '') bucket.subject = commit.subject
    perRepo.set(repo, bucket)
  }
  const repos = [...perRepo.entries()].sort((a, b) => b[1].count - a[1].count)
  for (const [repo, bucket] of repos) {
    const where = repo.length > 0 ? `（${baseName(repo)}）` : ''
    if (bucket.count === 1 && highlightText(bucket.subject) !== '') push(`完成提交：${bucket.subject}`)
    else push(`完成 ${bucket.count} 次提交${where}`)
  }
  for (const meeting of Array.isArray(snapshot.meetings) ? snapshot.meetings : []) {
    if (meeting === null || typeof meeting !== 'object') continue
    const sentence = firstSentence(meeting.summary)
    if (sentence === '') continue
    const subject = highlightText(meeting.subject) || '线上会议'
    push(`${subject}：${sentence}`)
  }
  return candidates.slice(0, MAX_HIGHLIGHTS)
}

/**
 * The rule-based 风险点: sessions that hit errors, a pending backlog over
 * threshold, and meeting reads that failed. A day without any of them gets an
 * empty list — the caller then omits the section entirely, in line with the
 * report's "no data, no padding" rule.
 * @param {object} snapshot - the collector's output.
 * @param {Map<string, string>} names - session id → unique display name.
 * @returns {string[]} Markdown list items (with the leading `- `), possibly empty.
 */
function riskLines(snapshot, names) {
  const risks = []
  const sessions = Array.isArray(snapshot.sessions) ? snapshot.sessions : []
  const errorSessions = sessions.filter((session) => Array.isArray(session.errors) && session.errors.length > 0)
  if (errorSessions.length > 0) {
    const total = errorSessions.reduce((sum, session) => sum + session.errors.length, 0)
    const shown = errorSessions.slice(0, RISK_NAMES_SHOWN).map((session) => names.get(session.id) ?? session.id)
    const tail = errorSessions.length > RISK_NAMES_SHOWN ? ` 等 ${errorSessions.length} 个会话` : ''
    risks.push(`- ${errorSessions.length} 个会话出现错误（已记录 ${total} 条）：${shown.join('、')}${tail}`)
  }
  const todos = Array.isArray(snapshot.todos) ? snapshot.todos : []
  const pending = todos.filter((todo) => todo.status !== 'completed' && todo.status !== 'in_progress')
  if (pending.length > PENDING_RISK_THRESHOLD) {
    risks.push(`- 待开始待办积压 ${pending.length} 项（超过 ${PENDING_RISK_THRESHOLD} 项），注意排期`)
  }
  const status = snapshot.meetingStatus
  if (status !== null && typeof status === 'object' && status.ok === false) {
    risks.push('- 腾讯会议信息读取失败，今天的会议可能有遗漏')
  }
  const meetings = Array.isArray(snapshot.meetings) ? snapshot.meetings : []
  const failed = meetings.filter(
    (meeting) => meeting !== null && typeof meeting === 'object' && meeting.summaryStatus === 'unavailable',
  )
  if (failed.length > 0) {
    const shown = failed
      .slice(0, RISK_NAMES_SHOWN)
      .map((meeting) => `「${highlightText(meeting.subject) || '线上会议'}」`)
    const tail = failed.length > RISK_NAMES_SHOWN ? ` 等 ${failed.length} 场会议` : ''
    risks.push(`- ${failed.length} 场会议的纪要读取失败：${shown.join('、')}${tail}`)
  }
  return risks
}

/**
 * Render a snapshot as a Markdown report.
 *
 * Layout (0.6.0): header + window line, then 今日要点 → 关键进展 → 风险点
 * (only when there is risk) → 明细 (the full record, folded by default).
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
 * @param {string[]} [options.highlights]
 *   - AI 整理接入点（第一期预留，不实装大模型）：外部算好的要点句数组。传入
 *     非空数组时整体替换规则版「今日要点」；不传或为空数组时走规则版提炼。
 *     硬约束：调用方只能基于当天 snapshot 里已有的事实提炼要点——不新增事实、
 *     不改数字，一切数字以 snapshot 为准。
 * @param {string} [options.format]
 *   - 'docx' 时「明细」不用 <details> 折叠（docx 解析器不认 HTML 容器，标签会
 *     漏成普通文本），直接输出普通小节；其余取值（含缺省）按 markdown 输出折叠区。
 * @returns {string}
 */
export function renderMarkdown(snapshot, options = {}) {
  const maxCommits = options.maxCommits ?? 20
  const maxNarrated = options.maxNarrated ?? 6
  const maxMeetings = options.maxMeetings ?? 20
  const entries = options.entries ?? { done: [], doing: [], note: [] }
  const repos = options.repos ?? []
  const foldDetail = options.format !== 'docx'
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

  // 今日要点 — the shape of the day in a few result-first sentences. The rule
  // version assembles them from the snapshot; options.highlights (the reserved
  // AI hook) replaces them wholesale when provided.
  const given = Array.isArray(options.highlights)
    ? options.highlights.map((item) => highlightText(item)).filter((item) => item.length > 0)
    : []
  let highlightItems
  if (given.length > 0) {
    highlightItems = given.slice(0, MAX_HIGHLIGHTS)
  } else {
    highlightItems = ruleHighlights(snapshot, list, groups)
    if (highlightItems.length === 0) {
      highlightItems = [dayHasActivity(snapshot, entries) ? '今日暂无可提炼的结果句。' : '今日没有记录。']
    }
  }
  lines.push('## 今日要点')
  lines.push('')
  for (const item of highlightItems) lines.push(`- ${item}`)
  lines.push('')

  // 关键进展 — 完成 / 在做 / 待办, flat across categories (the per-category
  // breakdown lives in 明细). Session narration folds into 在做. Empty
  // buckets are skipped; a day with nothing to report gets no section.
  const doneEntryLines = []
  const doneTodoLines = []
  const commitLines = []
  const doingEntryLines = []
  const doingTodoLines = []
  const pendingTodoLines = []
  const seenDoneTodo = new Set()
  const seenCommitHash = new Set()
  const seenDoingTodo = new Set()
  const seenPendingTodo = new Set()
  for (const category of list) {
    const group = groups.get(category.key)
    if (group === undefined) continue
    for (const entry of group.entriesDone) doneEntryLines.push(`- ${highlightText(entry.text)}`)
    for (const todo of group.todosDone) {
      const text = highlightText(todo.content)
      if (text.length === 0 || seenDoneTodo.has(text)) continue
      seenDoneTodo.add(text)
      doneTodoLines.push(`- 完成待办：${text}`)
    }
    for (const commit of group.commits) {
      const hash = String(commit.hash ?? '')
      if (hash.length > 0) {
        if (seenCommitHash.has(hash)) continue
        seenCommitHash.add(hash)
      }
      commitLines.push(`- 提交 \`${commit.hash}\` ${highlightText(commit.subject)}`)
    }
    for (const entry of group.entriesDoing) doingEntryLines.push(`- ${highlightText(entry.text)}`)
    for (const todo of group.todosOpen) {
      const text = highlightText(todo.content)
      if (text.length === 0) continue
      if (todo.status === 'in_progress') {
        if (seenDoingTodo.has(text)) continue
        seenDoingTodo.add(text)
        doingTodoLines.push(`- ${text}`)
      } else {
        if (seenPendingTodo.has(text)) continue
        seenPendingTodo.add(text)
        pendingTodoLines.push(`- ${text}`)
      }
    }
  }
  const doneItems = [...doneEntryLines]
  doneItems.push(...doneTodoLines.slice(0, 15))
  if (doneTodoLines.length > 15) doneItems.push(`- …… 另有 ${doneTodoLines.length - 15} 项待办`)
  // 0.6.1: the left band keeps only summarising lines. The per-commit rows
  // (commitLines) used to be listed here one by one, which duplicated the
  // detail card's 完成 block; now the band says how many commits happened and
  // the per-commit detail lives only in 明细.
  if (commitLines.length > 0) doneItems.push(`- 完成 ${commitLines.length} 次提交`)

  const doingItems = [...doingEntryLines, ...doingTodoLines.slice(0, 15)]
  if (doingTodoLines.length > 15) doingItems.push(`- …… 另有 ${doingTodoLines.length - 15} 项待办`)
  // One line per session: what it was asked to do, in the user's own words
  // when there is an excerpt, otherwise just its size.
  const talkItems = []
  for (const session of allSessions.slice(0, maxNarrated)) {
    const name = names.get(session.id) ?? session.id
    const first = Array.isArray(session.excerpts) ? session.excerpts[0] : undefined
    talkItems.push(
      typeof first === 'string' && first.length > 0
        ? `- **${name}** — ${first}`
        : `- **${name}**（${session.turns} 轮对话）`,
    )
  }
  if (allSessions.length > maxNarrated) talkItems.push(`- …… 另有 ${allSessions.length - maxNarrated} 个会话`)
  doingItems.push(...talkItems)

  const pendingItems = pendingTodoLines.slice(0, 15)
  if (pendingTodoLines.length > 15) pendingItems.push(`- …… 另有 ${pendingTodoLines.length - 15} 项待开始`)

  const progressSections = [
    ['### 完成', doneItems],
    ['### 在做', doingItems],
    ['### 待办', pendingItems],
  ].filter(([, items]) => items.length > 0)
  if (progressSections.length > 0) {
    lines.push('## 关键进展')
    lines.push('')
    for (const [heading, items] of progressSections) {
      lines.push(heading)
      lines.push('')
      lines.push(...items)
      lines.push('')
    }
  }

  // 风险点 — only when there is risk to report.
  const risks = riskLines(snapshot, names)
  if (risks.length > 0) {
    lines.push('## 风险点')
    lines.push('')
    lines.push(...risks)
    lines.push('')
  }

  // 明细 — the full record: the per-category overview (every current category,
  // including an empty one, so a missing line never reads as "this category
  // did not exist") and each non-empty category's blocks, exactly as they were
  // rendered before 0.6.0. Markdown folds the whole thing; the docx format has
  // no HTML containers, so options.format === 'docx' emits it unfolded.
  const detail = []
  detail.push('### 分类概览')
  detail.push('')
  for (const category of list) detail.push(`- ${groupSummary(groups.get(category.key))}`)
  detail.push('')
  for (const category of list) {
    const group = groups.get(category.key)
    if (isEmptyGroup(group)) continue

    detail.push(`## ${group.label}`)
    detail.push('')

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
    const doneItemsDetail = []
    for (const entry of group.entriesDone) doneItemsDetail.push(`- ${highlightText(entry.text)}`)
    for (const commit of group.commits.slice(0, maxCommits)) {
      doneItemsDetail.push(`- 提交 \`${commit.hash}\` ${highlightText(commit.subject)}`)
    }
    if (group.commits.length > maxCommits) doneItemsDetail.push(`- …… 另有 ${group.commits.length - maxCommits} 次提交`)
    for (const todo of group.todosDone.slice(0, 15)) doneItemsDetail.push(`- 完成待办：${highlightText(todo.content)}`)
    if (group.todosDone.length > 15) doneItemsDetail.push(`- …… 另有 ${group.todosDone.length - 15} 项待办`)
    if (doneItemsDetail.length > 0) blocks.push(['### 完成', doneItemsDetail])

    // 进行中 — hand-written in-progress lines and todos that are actually
    // in_progress. Todos nobody has started get their own 待开始 block below,
    // matching the two separate counters in the overview.
    const todosInProgress = group.todosOpen.filter((todo) => todo.status === 'in_progress')
    const todosPending = group.todosOpen.filter((todo) => todo.status !== 'in_progress')
    const doingItemsDetail = []
    for (const entry of group.entriesDoing) doingItemsDetail.push(`- ${highlightText(entry.text)}`)
    for (const todo of todosInProgress.slice(0, 15)) doingItemsDetail.push(`- ${highlightText(todo.content)}`)
    if (todosInProgress.length > 15) doingItemsDetail.push(`- …… 另有 ${todosInProgress.length - 15} 项待办`)
    if (doingItemsDetail.length > 0) blocks.push(['### 进行中', doingItemsDetail])

    const pendingItemsDetail = todosPending.slice(0, 15).map((todo) => `- ${highlightText(todo.content)}`)
    if (todosPending.length > 15) pendingItemsDetail.push(`- …… 另有 ${todosPending.length - 15} 项待开始`)
    if (pendingItemsDetail.length > 0) blocks.push(['### 待开始', pendingItemsDetail])

    // 在做 — one line per session: what it was asked to do, in the user's own
    // words when there is an excerpt, otherwise just its size.
    const talkItemsDetail = []
    for (const session of group.sessions.slice(0, maxNarrated)) {
      const name = names.get(session.id) ?? session.id
      const first = Array.isArray(session.excerpts) ? session.excerpts[0] : undefined
      talkItemsDetail.push(
        typeof first === 'string' && first.length > 0
          ? `- **${name}** — ${first}`
          : `- **${name}**（${session.turns} 轮对话）`,
      )
    }
    if (group.sessions.length > maxNarrated) talkItemsDetail.push(`- …… 另有 ${group.sessions.length - maxNarrated} 个会话`)
    if (talkItemsDetail.length > 0) blocks.push(['### 在做', talkItemsDetail])

    if (group.entriesNote.length > 0) {
      blocks.push(['### 备注', group.entriesNote.map((entry) => `- ${highlightText(entry.text)}`)])
    }

    for (const [heading, items] of blocks) {
      detail.push(heading)
      detail.push('')
      detail.push(...items)
      detail.push('')
    }
  }

  lines.push('## 明细')
  lines.push('')
  if (foldDetail) {
    const bits = []
    const sessionCount = stats?.sessions ?? allSessions.length
    const commitCount = stats?.commits ?? (Array.isArray(snapshot.commits) ? snapshot.commits.length : 0)
    const meetingCount = Array.isArray(snapshot.meetings) ? snapshot.meetings.length : 0
    if (Number(sessionCount) > 0) bits.push(`${sessionCount} 个会话`)
    if (Number(commitCount) > 0) bits.push(`${commitCount} 次提交`)
    if (meetingCount > 0) bits.push(`${meetingCount} 场会议`)
    const summaryText = bits.length > 0 ? `完整记录（${bits.join(' · ')}）` : '完整记录'
    lines.push('<details>')
    lines.push(`<summary>${summaryText}</summary>`)
    lines.push('')
    lines.push(...detail)
    lines.push('</details>')
  } else {
    lines.push(...detail)
  }

  return lines.join('\n').trimEnd() + '\n'
}