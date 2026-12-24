/**
 * Markdown rendering of one snapshot.
 *
 * This is the deterministic fallback: a report always exists even when no model
 * writes one, and every number in it comes from the snapshot. Nothing here
 * guesses — a section with no data says so instead of padding itself with
 * something that merely looks like progress.
 *
 * Since 0.6.0 the report reads top-down in four sections:
 *   ## 今日要点 — up to 5 result-first sentences, assembled by rules (or supplied
 *                 wholesale by options.highlights, the reserved AI hook);
 *   ## 关键进展 — 完成 / 在做 / 待办, the shape of the day at a glance;
 *   ## 风险点   — session errors, pending backlog, failed meeting reads;
 *                 omitted entirely on a risk-free day;
 *   ## 明细     — the full per-category record, folded in a <details> block
 *                 (unfolded for the docx format, which has no HTML containers).
 */
import { localClock } from './dates.js'
import { CATEGORY_LABELS, DEFAULT_CATEGORIES, categoriesOf } from './categories.js'

/**
 * How many highlight sentences the rule-based 今日要点 emits at most.
 *
 * The band is a summary, not a checklist (UI-060: 要点条数上限 5). Five
 * result sentences is the most the reader needs up front; a day with more
 * candidates keeps the highest-priority five, and the rest stays reachable
 * through 明细.
 */
const MAX_HIGHLIGHTS = 5

/**
 * 0.6.2: the readability gates for a commit subject. A subject matching any
 * of these is dropped from the highlight pool entirely — the rule layer never
 * tries to "wrap" a sentence that would read wrong (docs §2.4 step 5, §2.9).
 * These patterns decide what a highlight may NOT say: internal roles,
 * workflow/ledger jargon, bare identifiers, file paths, hashes, version
 * stacks, internal addresses, ticket numbers, and sentences with only an
 * action and no object.
 */
const INTERNAL_ROLE_RE = /\b(?:lead|qa-lead|qa|fe-[a-z0-9]+|子代理|验收|复核|签字|合流|交付|入库|复跑|全绿|architect)\b/i
// Ledger/workflow words that make a subject an internal record, not an
// outcome. Matched anywhere in the sentence (no \b — these are CJK).
const WORKFLOW_JARGON_RE = /登记|入库|签核|盘点|核对|清单|补提|复跑|校准|spec|依赖|兜底|合流|收口/
// Bare camelCase identifiers (versionStaff, projectStaff, routeTree,
// asyncUtilTimeout). No \b before a CJK-adjacent run — use a lookaround that
// treats CJK and punctuation as boundaries.
const BARE_IDENTIFIER_RE = /(?<![A-Za-z0-9])[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*(?![A-Za-z0-9])/
// ALL_CAPS_WITH_UNDERSCORES (MIGRATED_PAGES).
const SHOUTING_IDENTIFIER_RE = /(?<![A-Z0-9])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![A-Z0-9])/
// File paths, including bare `dir/file.ext` and `./x`, `~/x`, `C:\x`.
const FILE_PATH_RE = /(?:^|\s)(?:\/|~\/|[A-Za-z]:\\|\.{1,2}\/)[^\s]+|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\.[A-Za-z0-9]+/
// A bare 7-40 hex hash.
const COMMIT_HASH_RE = /(?<![0-9a-f])[0-9a-f]{7,40}(?![0-9a-f])/i
// Version stacks like 1.2.3.
const VERSION_STACK_RE = /\d+\.\d+(?:\.\d+)+/
// Internal IP addresses and host:port.
const INTERNAL_ADDRESS_RE = /(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?/
// Ticket numbers: TC-LG-01, QA-3, BUG-12, #42.
const TICKET_RE = /(?:TC-|QA-|BUG-|#)[A-Za-z0-9-]+/
// A sentence with only an action and no object (调整若干配置, 更新了一些内容,
// 修复若干问题). These have a vague quantifier and nothing else.
const NO_OBJECT_RE = /^(?:调整|更新|修复|处理|优化|完善|整理)\s*(?:若干|一些|部分|几个|相关)?\s*(?:配置|内容|问题|代码|文件|细节|逻辑)\s*$/
// The type/scope prefix stripped in step 1.
const TYPE_PREFIX_RE = /^(?:feat|fix|docs|web|test|chore|refactor|perf|style|build|ci|wip)\s*(?:\([^)]*\))?\s*[:：]\s*/i
// Process parentheses: a （…）/(…) group containing any internal role or
// workflow word is dropped whole, wherever it sits.
const PROCESS_PAREN_RE = /[（(][^）)]*(?:lead|qa-|fe-|子代理|验收|复核|签字|合流|交付|入库|复跑|全绿|亲自修|architect|用户实测反馈)[^）)]*[）)]/g
// Ticket parentheses: （TC-…）/(TC-…) etc.
const TICKET_PAREN_RE = /[（(](?:TC-|QA-|BUG-|#)[^）)]*[）)]/g

/**
 * 0.6.2: the terminology table (docs §2.4 step 4). Only substitutions that
 * carry the same meaning — never new facts. A word not in this table is never
 * guessed; it either passes the readability gates or the whole sentence is
 * dropped. Patterns use explicit CJK-aware boundaries instead of \b, which
 * does not treat CJK characters as word boundaries in JS regex.
 */
const TERM_TABLE = [
  [/header/gi, '顶栏'],
  [/sider/gi, '侧栏'],
  [/sidebar/gi, '侧栏'],
  [/e2e/gi, '端到端测试'],
  [/dev\s+server/gi, '本地开发服务'],
  [/账密/g, '账号密码'],
  [/已迁页/g, '已迁移页面'],
  [/扩面/g, '扩大覆盖范围'],
  [/AES\s*加密/g, '加密'],
  [/全量/g, '全部'],
  [/回归/g, '回归测试'],
]

/**
 * 0.6.2: phrase-level rewrites for the §3 target sentences. Applied BEFORE the
 * single-word TERM_TABLE so a multi-word phrase (e.g. `修复 P1 布局缺陷`) is
 * matched as a whole and not half-substituted by the word table. Only these
 * sentence templates exist — patterns outside the table are kept as-is and
 * never force-fitted (docs §2.4 step 6: "词表外句式原样保留，不硬套").
 */
const PHRASE_TABLE = [
  // §3 ex.1: 修复 P1 布局缺陷 → 修好了页面布局
  [/修复\s*(?:P\d+\s*)?布局缺陷/g, '修好了页面布局'],
  // §3 ex.1: header/sider → 顶栏和侧栏 (slash-joined pair)
  [/header\s*\/\s*sider/gi, '顶栏和侧栏'],
  // §3 ex.1: 钉死 → 固定住了
  [/钉死/g, '固定住了'],
  // §3 ex.1: 撑爆文档滚动 → 把正文撑出屏幕
  [/撑爆文档滚动/g, '把正文撑出屏幕'],
  // §3 ex.2: 接真实接口 → 接通了真实后端 (the §2.4 step-6 template)
  [/接真实接口/g, '接通了真实后端'],
  // §3 ex.2: 账密 AES 加密 → 账号密码加密登录
  [/账密\s*AES?\s*加密/g, '账号密码加密登录'],
  // §3 ex.3: e2e 扩面至 → 端到端测试的覆盖范围扩大到了
  [/e2e\s*扩面至/gi, '端到端测试的覆盖范围扩大到了'],
  // §3 ex.3: 扩面 → 扩大覆盖范围 (kept for non-`e2e 扩面至` cases)
  [/扩面/g, '扩大覆盖范围'],
  // §3 ex.3: 已迁页 → 已迁移页面
  [/已迁页/g, '已迁移页面'],
]

/**
 * 0.6.2: score a cleaned commit subject for its value as a highlight (docs
 * §2.5). Only used for ranking and picking a representative within a cluster;
 * never used to compose a sentence. Higher is better; below the admission
 * line (ADMISSION_SCORE) the commit does not become a highlight candidate.
 * @param {string} normalized - the cleaned subject.
 * @param {string} rawSubject - the original subject, to detect a docs: prefix.
 * @returns {number}
 */
function scoreCommit(normalized, rawSubject) {
  let score = 0
  // User-perceivable outcome verbs.
  if (/修复|修好|解决|接通|上线|支持|新增|回退|消除/.test(normalized)) score += 3
  // User-perceivable object / scenario.
  if (/登录|页面|布局|滚动|错误提示|入口|导出|性能|访问/.test(normalized)) score += 2
  // Perceivable scope / scale (docs §2.5: `N 页`, `扩至 N 个`, `全部`, `门禁`).
  // The `N 个…页` form (23 个已迁移页面) counts as a perceivable scope too.
  if (/\d+\s*个?[^，。；：]{0,6}页|扩至\s*\d+\s*个|全部|门禁/.test(normalized)) score += 1
  // Ledger/doc-type with no user-visible change.
  if (/^docs[:：]/i.test(String(rawSubject ?? '')) && !/修复|修好|解决|接通|上线|支持|新增/.test(normalized)) score -= 3
  // Internal workflow words lingering in the cleaned subject.
  if (/登记|复跑|校准|补提|合流|验收/.test(normalized)) score -= 2
  return score
}

/** The minimum score a cleaned commit must reach to become a highlight. */
const ADMISSION_SCORE = 3

/**
 * 0.6.2: cluster key for de-duplication (docs §2.5). Commits sharing a
 * `type(scope)` or a core object word (布局/scroll, 登录, e2e/测试) are the
 * same outcome cluster; only the highest-scoring member becomes a highlight.
 * @param {string} normalized - the cleaned subject.
 * @param {string} rawSubject - the original subject, for scope extraction.
 * @returns {string}
 */
function clusterKey(normalized, rawSubject) {
  const scope = String(rawSubject ?? '').match(/^(?:feat|fix|docs|web|test|chore|refactor|perf|style|build|ci|wip)\s*\(([^)]*)\)/i)?.[1] ?? ''
  if (scope.length > 0) return `scope:${scope.toLowerCase()}`
  // Core object words, including the scroll/layout synonyms the docs pair.
  const core = normalized.match(/布局|scroll|滚动|登录|e2e|端到端测试|测试|导出|性能|访问|入口/)
  return core === null ? `text:${normalized.slice(0, 12)}` : `core:${core[0].toLowerCase()}`
}

/**
 * 0.6.2: clean a commit subject into a highlight candidate, or return null
 * when the subject cannot pass the readability gates (docs §2.4). The
 * pipeline, in order:
 *   1. strip type/scope prefixes (loop until stable);
 *   2. drop process parentheses (whole group, wherever it sits);
 *   3. drop ticket/number parentheses;
 *   4. apply the terminology table;
 *   5. light rewrites (dash→colon, +并列取第一件, 修复X缺陷→修好了X,
 *      X接真实接口→X接通了真实后端, X改为Y→把X改成了Y);
 *   6. run the readability gates; return null on any failure.
 * @param {string} subject - the raw commit subject.
 * @returns {string | null}
 */
function normalizeCommitSubject(subject) {
  let text = String(subject ?? '').replace(/\s+/g, ' ').trim()
  if (text.length === 0) return null
  const raw = text
  // 1. strip type/scope prefix (repeatedly, in case of `feat: fix: ...`).
  let previous = ''
  while (previous !== text) {
    previous = text
    text = text.replace(TYPE_PREFIX_RE, '').trim()
  }
  if (text.length === 0) return null
  // 2. drop process and ticket parentheses.
  text = text.replace(PROCESS_PAREN_RE, '').replace(TICKET_PAREN_RE, '').trim()
  if (text.length === 0) return null
  // 3. phrase-level rewrites FIRST (docs §2.4 step 4 + the §3 target templates).
  //    These match whole multi-word phrases (`修复 P1 布局缺陷`, `e2e 扩面至`)
  //    before the single-word TERM_TABLE can half-substitute them.
  for (const [pattern, replacement] of PHRASE_TABLE) text = text.replace(pattern, replacement)
  // 4. terminology table (single-word substitutions).
  for (const [pattern, replacement] of TERM_TABLE) text = text.replace(pattern, replacement)
  // 5. light rewrites (docs §2.4 step 6). Only these sentence templates;
  //    patterns outside the table are kept as-is, never force-fitted.
  //    `+` parallel: take the first readable outcome, drop the rest.
  if (text.includes('+')) {
    const head = text.split('+')[0].trim()
    // Keep the head only when it still reads as an outcome; otherwise keep
    // the whole sentence and let the gates decide.
    if (head.length > 0 && !NO_OBJECT_RE.test(head)) text = head
  }
  //    `并` long sentence: truncate at a natural pause to ≤ 32 full-width
  //    chars, breaking at a comma or 顿号, no ellipsis.
  if (text.length > 32 && text.includes('并')) {
    const idx = text.indexOf('并')
    const head = text.slice(0, idx)
    const breakAt = Math.max(head.lastIndexOf('，'), head.lastIndexOf('、'))
    if (breakAt > 0 && breakAt <= 32) text = head.slice(0, breakAt)
  }
  //    dash → colon.
  text = text.replace(/——/g, '：')
  //    修复 X 缺陷 → 修好了 X：… (generic fallback for non-layout defects)
  text = text.replace(/^修复\s*(\S+?)\s*缺陷(?=[：:，,、\s]|$)/, '修好了$1')
  //    X 改为 Y → 把 X 改成了 Y
  text = text.replace(/(\S+?)\s*改为\s*(\S+)/g, '把$1改成了$2')
  //    CJK-adjacent slash → 顿号 (验证码/账密 → 验证码、账号密码)
  text = text.replace(/(?<=[\u4e00-\u9fff])\/(?=[\u4e00-\u9fff])/g, '、')
  //    collapse CJK-adjacent spaces left by the phrase rewrites
  text = text.replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, '$1')
  // 6. readability gates (docs §2.4 step 5). Any hit → drop the whole sentence.
  if (INTERNAL_ROLE_RE.test(text)) return null
  if (WORKFLOW_JARGON_RE.test(text)) return null
  const identifiers = (text.match(BARE_IDENTIFIER_RE) ?? []).length + (text.match(SHOUTING_IDENTIFIER_RE) ?? []).length
  if (identifiers >= 2) return null
  if (FILE_PATH_RE.test(text)) return null
  if (COMMIT_HASH_RE.test(text)) return null
  if (VERSION_STACK_RE.test(text)) return null
  if (INTERNAL_ADDRESS_RE.test(text)) return null
  if (TICKET_RE.test(text)) return null
  if (NO_OBJECT_RE.test(text)) return null
  // A sentence with no CJK and no recognizable outcome is engineering noise.
  if (/^[A-Za-z0-9\s.,;:!?()[\]{}<>'"`\-+/=_|\\@#$%^&*~]+$/.test(text)) return null
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (cleaned.length === 0) return null
  if (scoreCommit(cleaned, raw) < ADMISSION_SCORE) return null
  return cleaned
}

/**
 * 0.6.2: whether a meeting summary's first sentence is a real conclusion or
 * just meeting boilerplate (docs §2.4 / §2.3 P3). Sentences that are too
 * short, or that open with meta-discourse markers, are rejected.
 * @param {string} sentence - the first sentence of a meeting summary.
 * @returns {boolean}
 */
function isMeetingConclusion(sentence) {
  const s = String(sentence ?? '').trim()
  if (s.length < 12) return false
  if (/^(?:会议|本次|围绕|讨论了|介绍了|大家|我们|下面|接下来)/.test(s)) return false
  return true
}

/**
 * 0.6.2: normalize a highlight text for cross-source de-duplication (docs
 * §2.6 step 1): fold whitespace, strip leading/trailing punctuation, strip a
 * type prefix and process parentheses, unify full/half width.
 * @param {string} text
 * @returns {string}
 */
function normalizeHighlightText(text) {
  return String(text ?? '')
    .replace(/\s+/g, '')
    .replace(/^[，。！？、：；,.!?;:]+|[，。！？、：；,.!?;:]+$/g, '')
    .replace(TYPE_PREFIX_RE, '')
    .replace(PROCESS_PAREN_RE, '')
    .toLowerCase()
}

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
 * paragraph cannot swallow the whole section. A trailing 。 is stripped so
 * the caller can wrap the sentence in its own 「」 quote without doubling up.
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

/**
 * The rule-based 今日要点: up to MAX_HIGHLIGHTS (5) result-first sentences
 * assembled from what the snapshot already states, in source priority. The
 * band is a summary, not a checklist: five result sentences are the most the
 * reader needs up front, and anything further stays reachable through 明细.
 *   P0 hand-written done lines — the person's own outcome sentences, verbatim;
 *   P1 completed todos — 「待办「X」做完了」;
 *   P2 high-value commits — cleaned through normalizeCommitSubject (type prefix
 *      stripped, process parentheses dropped, terminology table applied,
 *      readability gates), ranked by scoreCommit, one per cluster;
 *   P3 meeting conclusions — 「subject」定了：first sentence, when the first
 *      sentence passes isMeetingConclusion;
 *   P4 risk fill — at most one, only a human-readable blocker description.
 * A day with nothing to distil returns [] — the caller then omits the whole
 * 今日要点 section (no placeholder sentence, no empty band).
 * @param {object} snapshot - the collector's output.
 * @param {Array<{key: string, label: string, builtin: boolean}>} list - category definitions in report order.
 * @param {Map<string, object>} groups - category key → bucket (from categoryGroups).
 * @returns {string[]} highlight bodies, without the leading `- `.
 */
function ruleHighlights(snapshot, list, groups) {
  /** One candidate: priority tier, normalized dedup key, final text. */
  const candidates = []
  const push = (tier, text, key) => {
    const item = highlightText(text)
    if (item.length === 0) return
    candidates.push({ tier, item, key: key ?? normalizeHighlightText(item) })
  }
  // P0 — hand-written done lines, verbatim (trailing period folded, no prefix).
  for (const category of list) {
    const group = groups.get(category.key)
    if (group === undefined) continue
    for (const entry of group.entriesDone) push(0, entry.text.replace(/[。.]$/, ''))
  }
  // P1 — completed todos.
  for (const category of list) {
    const group = groups.get(category.key)
    if (group === undefined) continue
    for (const todo of group.todosDone) push(1, `待办「${highlightText(todo.content)}」做完了`)
  }
  // P2 — high-value commits: clean, gate, score, cluster, take one per cluster.
  const commits = Array.isArray(snapshot.commits) ? snapshot.commits : []
  const cleaned = []
  for (const commit of commits) {
    if (commit === null || typeof commit !== 'object') continue
    const raw = String(commit.subject ?? '')
    const normalized = normalizeCommitSubject(raw)
    if (normalized === null) continue
    cleaned.push({
      time: Number(commit.time) || 0,
      raw,
      normalized,
      key: clusterKey(normalized, raw),
      score: scoreCommit(normalized),
    })
  }
  // Order within P2: score first; on a tie, the object that reads more
  // concrete wins (the doc's §2.5 "对象更具体/用户更可感" tie-break), and only
  // then the later commit (离下班最近的成果). A concrete-object commit carries
  // the object word in its raw subject, so a longer normalized sentence with a
  // concrete core is preferred; this is captured by (score, concrete, time).
  const concrete = (row) => (/布局|登录|滚动|页面|错误提示|入口|导出|性能|访问/.test(row.normalized) ? 1 : 0)
  cleaned.sort((a, b) => b.score - a.score || concrete(b) - concrete(a) || b.time - a.time)
  const clusterSeen = new Set()
  for (const row of cleaned) {
    if (clusterSeen.has(row.key)) continue
    clusterSeen.add(row.key)
    // 0.6.2 (docs §2.3/§2.9): a P2 highlight is the cleaned result sentence
    // itself, with no `完成提交：` prefix and no tally. The prefix made every
    // commit read as a ledger line and was the source of the `[提交]` chip.
    push(2, row.normalized)
  }
  // P3 — meeting conclusions, first sentence gated against boilerplate.
  for (const meeting of Array.isArray(snapshot.meetings) ? snapshot.meetings : []) {
    if (meeting === null || typeof meeting !== 'object') continue
    const sentence = firstSentence(meeting.summary)
    if (sentence === '' || !isMeetingConclusion(sentence)) continue
    const subject = highlightText(meeting.subject) || '线上会议'
    push(3, `「${subject}」定了：${sentence.replace(/[。！？!?]$/, '')}`)
  }
  // Order by tier, then by position within the tier; drop duplicate keys and
  // containment duplicates (a shorter sentence fully inside a longer one from
  // a higher tier is dropped); cap at MAX_HIGHLIGHTS (5).
  candidates.sort((a, b) => a.tier - b.tier)
  const result = []
  const takenKeys = new Set()
  for (const candidate of candidates) {
    if (result.length >= MAX_HIGHLIGHTS) break
    const key = normalizeHighlightText(candidate.item)
    if (takenKeys.has(key)) continue
    let contained = false
    for (const kept of result) {
      const keptKey = normalizeHighlightText(kept.item)
      if ((key.includes(keptKey) || keptKey.includes(key)) && key !== keptKey) {
        contained = true
        break
      }
    }
    if (contained) continue
    takenKeys.add(key)
    result.push(candidate)
  }
  return result.map((row) => row.item)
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
 * @param {number} [options.maxCommits] - hard cap on commit rows listed per
 *   category in the detail fold (default 200; a day rarely reaches it, and the
 *   fold exists precisely to hold the full record).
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
  const maxCommits = options.maxCommits ?? 200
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
  }
  // 0.6.2: a day with nothing to distil gets no 今日要点 section at all —
  // no placeholder sentence, no empty band. The report simply opens with
  // 关键进展. (options.highlights, when provided, always renders.)
  if (highlightItems.length > 0) {
    lines.push('## 今日要点')
    lines.push('')
    for (const item of highlightItems) lines.push(`- ${item}`)
    lines.push('')
  }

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
  // 0.6.2: the left band keeps only hand-written and todo outcome lines. The
  // per-commit rows (commitLines) used to be listed here one by one, then as a
  // bare 「完成 N 次提交」 summary — both were dropped: the same count already
  // appears in the detail fold's summary line, and a bare commit tally reads as
  // noise next to real outcomes. The per-commit detail lives only in 明细.
  void commitLines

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
    // 0.6.2: the detail fold is where the full record lives — every commit is
    // listed, up to a hard cap that only a truly extreme day (hundreds of
    // commits in one category) can reach. The cap, when hit, says so and
    // points at the database, so the count in the fold's summary line and the
    // rows listed here stay consistent.
    for (const commit of group.commits.slice(0, maxCommits)) {
      doneItemsDetail.push(`- 提交 \`${commit.hash}\` ${highlightText(commit.subject)}`)
    }
    if (group.commits.length > maxCommits) {
      doneItemsDetail.push(`- …… 另有 ${group.commits.length - maxCommits} 次提交（见数据库 reports 表）`)
    }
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
