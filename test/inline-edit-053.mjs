/**
 * Independent 0.5.3 QA for per-item in-place editing (owned by e-test).
 * The VM harness below is seeded from the proven ui-050/heat-052 renderer,
 * with a pin-able calendar clock and fresh inline-edit scenarios.
 *
 * Run: node test/inline-edit-053.mjs
 */
/**
 * The panel, rendered outside a browser — rewritten for the new IA.
 *
 * The client file is plain React with no build step, so it can be run in a
 * `vm` against a tiny hook implementation and a fake `fetch`. That makes the
 * panel testable at all — and it is the only place where the wiring between
 * the date picker, the reading view, the management view and the report body
 * can be checked as a whole.
 *
 * The hook stand-in keeps state, memo slots AND dependency arrays per hook
 * index, the way React does: `useEffect(fn, [date])` only fires again when the
 * date changes. That matters here because switching date deliberately resets
 * the selected report tab, and a fake that re-ran every effect on every render
 * would reset it every time.
 *
 * The assertions are about what a reader sees: which view is on screen, which
 * tabs exist, what is disabled and why, what a confirmation asks, what the
 * toast says, and what the error banner reads when the server refuses.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let loaded = null

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))

/**
 * A React stand-in with real enough semantics for one component.
 *
 * `cells` holds every hook slot between renders, so a rerender keeps the state
 * the panel set and a `useEffect` whose dependency array did not change does
 * not run again. `resetCells()` throws that state away, which is how a fresh
 * mount is simulated.
 */
function makeReact() {
  const cells = []
  let cursor = 0
  const React = {
    cells,
    reset() { cursor = 0 },
    // A fresh mount is an unmount plus a mount: tear the previous effects
    // down the way React does, so cleanup functions (toast timer, sign-in
    // poller) are really exercised instead of silently piling up.
    resetCells() {
      for (const cell of cells) {
        if (cell && typeof cell.cleanup === 'function') cell.cleanup()
      }
      cells.length = 0
      cursor = 0
    },
    createElement: (type, props, ...children) => {
      // Mirror React: children are also exposed on props.children.
      const flat = children.length === 1 ? children[0] : children
      return { type, props: { ...(props ?? {}), children: flat }, children }
    },
    useState(initial) {
      const i = cursor++
      if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial
      return [cells[i], (next) => { cells[i] = typeof next === 'function' ? next(cells[i]) : next }]
    },
    useCallback(fn, deps) {
      const i = cursor++
      const prev = cells[i]
      if (prev !== undefined && sameDeps(prev.deps, deps)) return prev.fn
      cells[i] = { fn, deps: Array.isArray(deps) ? deps.slice() : undefined }
      return fn
    },
    useMemo(fn, deps) {
      const i = cursor++
      const prev = cells[i]
      if (prev !== undefined && sameDeps(prev.deps, deps)) return prev.value
      const value = fn()
      cells[i] = { value, deps: Array.isArray(deps) ? deps.slice() : undefined }
      return value
    },
    useEffect(fn, deps) {
      const i = cursor++
      const prev = cells[i]
      if (prev !== undefined && sameDeps(prev.deps, deps)) return
      const cell = { deps: Array.isArray(deps) ? deps.slice() : undefined, cleanup: undefined }
      const oldCleanup = prev?.cleanup
      cells[i] = cell
      React.effects.push(() => {
        if (typeof oldCleanup === 'function') oldCleanup()
        const result = fn()
        if (typeof result === 'function') cell.cleanup = result
      })
    },
    effects: [],
  }
  return React
}
const React = makeReact()

const pad = (value) => String(value).padStart(2, '0')
const localDate = (time) => {
  const now = new Date(time)
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
/**
 * A pin-able clock. `fakeNow` is a timestamp or null; the panel reads this
 * Date inside its VM, while test-side helpers keep the real clock.
 */
let fakeNow = null
class TestDate extends Date {
  constructor(...args) {
    if (args.length === 0) super(fakeNow ?? Date.now())
    else super(...args)
  }
  static now() { return fakeNow ?? Date.now() }
}
const pinClock = (y, m, d) => { fakeNow = new Date(y, m - 1, d, 12, 0, 0).getTime() }
const TODAY = localDate(Date.now())
const YESTERDAY = localDate(Date.now() - 86400000)
/** The short form the build button uses. */
const shortDateOf = (date) => date.slice(5)
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const weekdayOf = (date) => WEEKDAYS[new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))).getDay()]
const longDateOf = (date) => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`

/** Markdown shaped like the real generator: a summary, categorised `###` groups, prose and a table. */
function markdownFor(date) {
  return [
    `# 日报 · ${date}`,
    '',
    '> 4 个会话 · 5 轮',
    '',
    '## 总结',
    '',
    '- **工作**：4 个会话 · 5 轮 · 12 个文件 重点：重排了工具栏分组 ｜ 把 `index.js` 的 ics 导出接上',
    '- **学习**：2 条笔记',
    '- **个人研究**：1 个提交',
    '',
    '## 工作',
    '',
    '### 完成',
    '',
    '- 重排了工具栏分组',
    '- `index.js` 加了 ics 导出',
    '',
    '### 进行中',
    '',
    '- 核对 tabs 键盘可达',
    '',
    '### 待开始',
    '',
    '- 补一条回滚说明',
    '',
    '### 在做',
    '',
    '- 整理日报面板',
    '',
    '### 备注',
    '',
    '- 今天优先处理主流程',
    '',
    '## 学习',
    '',
    '### 备注',
    '',
    '- 读了 aria tabs 模式',
    '',
    '## 个人研究',
    '',
    '### 完成',
    '',
    '- 拆分 collector 的重试逻辑',
    '',
    '## 其他',
    '',
    '这一段没有三级标题。',
    '',
    '| 文件 | 次数 |',
    '| --- | --- |',
    '| a.js | 3 |',
    '| b.js | 1 |',
    '',
  ].join('\n')
}

/** Every GET the panel makes, so a test can say it asked again. */
const routes = []
/** Every POST the panel makes, so a test can say what was sent. */
const posts = []
/** Deferred sandbox timers: the panel schedules a 5s toast dismissal. */
const timers = new Map()
let timerSeq = 0
/** The one-time authorization URL the fake host hands the panel while pending. */
const TMEET_AUTH_URL = 'https://meeting.tencent.com/authorize?code=one-time-ticket'

/** What the fake server answers with; the tests change it per case. */
const server = {
  reports: [],
  repos: [],
  entries: [],
  targets: [],
  pushes: [],
  config: {},
  failWith: '',
  listFails: false,
  getFails: false,
  holdPost: false,
  holdList: false,
  buildAddsReport: false,
  exportFile: '/tmp/report.md',
  icsCalendar: { ok: true },
  pushResults: [],
  probeStatus: null,
  range: null,
  markdown: null,
  // 0.5.1 report body editing: a single shown-day manual override, and a
  // switch for the save-failure path.
  manualMarkdown: null,
  reportEditFails: false,
  // 0.5.3 independent inline-edit races: per-day report text, held/failed POSTs.
  perDateEdits: false,
  manualByDate: {},
  markdownByDate: {},
  releaseReportEditPost: null,
  holdReportEditPost: false,
  releaseEntryPost: null,
  holdEntryEditPost: false,
  entryPostFails: false,
  releasePost: null,
  releaseList: null,
  holdEntries: false,
  failEntries: false,
  heldEntries: [],
  tmeet: { enabled: false, last: null },
  tmeetFails: false,
  tmeetPostFails: false,
  // Tencent Meeting sign-in: what GET /tmeet-login answers, and the scripted
  // answers for the next GETs (the poller consumes them one by one).
  tmeetLogin: { state: 'idle', url: null, code: null, error: null },
  tmeetLoginStart: { state: 'pending', url: TMEET_AUTH_URL, code: null, error: null },
  tmeetLoginQueue: [],
  tmeetLoginFails: false,
  tmeetLoginPostFails: false,
  tmeetLoginLogoutFails: false,
  // 0.5.0 categories: mutable fake state, so the panel's sequential actions
  // render from the same list the real host would return.
  categories: [
    { key: 'work', label: '工作', builtin: true },
    { key: 'study', label: '学习', builtin: true },
    { key: 'research', label: '个人研究', builtin: true },
  ],
  calendarCategories: [],
  categoryPostFail: null,
  categorySeq: 0,
}

function reportFor(row) {
  const stats = row.stats ?? {}
  const manual = server.perDateEdits
    ? (server.manualByDate[row.date] ?? null)
    : (server.manualMarkdown ?? null)
  const byDate = server.markdownByDate[row.date]
  const source = manual ?? (byDate !== undefined ? byDate : (typeof server.markdown === 'function' ? server.markdown(row.date) : (server.markdown ?? markdownFor(row.date))))
  return {
    date: row.date,
    updatedAt: row.updatedAt ?? Date.now(),
    stats: { sessions: 0, turns: 0, filesChanged: 0, commits: 0, ...stats },
    pushes: server.pushes,
    ...(server.range ? { from: server.range.from, to: server.range.to } : {}),
    ...(manual !== null && manual !== undefined ? { manualMarkdown: manual } : {}),
    markdown: source,
  }
}

/**
 * The `<style>` elements the panel injects.
 *
 * Enough of a document for `installPanelCss` to work, and no more: a second
 * `apply` on a hot reload must update the existing sheet, not stack another.
 */
const styleTags = []
// Elements the panel may move focus to. `document.getElementById` only knows
// the stylesheet in this sandbox, so tests register stand-ins here.
const focusables = new Map()
const sandbox = {
  window: { __ModuleLoader__: { load: (spec) => { loaded = spec } } },
  document: {
    baseURI: 'dsh-app://app/',
    activeElement: null,
    createElement: (tag) => {
      const element = { tagName: tag, id: '', textContent: '' }
      styleTags.push(element)
      return element
    },
    getElementById: (id) => styleTags.find((element) => element.id === id) ?? focusables.get(id) ?? null,
    head: { appendChild: () => {} },
  },
  setTimeout: (fn, ms) => {
    timerSeq += 1
    timers.set(timerSeq, { fn, ms })
    return timerSeq
  },
  clearTimeout: (id) => { timers.delete(id) },
  fetch: async (url, init) => {
    const full = String(url)
    const method = full.slice(full.indexOf('daily-report/api/') + 'daily-report/api/'.length)
    const path = method.split('?')[0]
    routes.push(method)
    const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) })
    if (init?.method === 'POST') {
      const payload = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
      posts.push({ path, body: payload })
      if (server.failWith.length > 0) return reply(500, { ok: false, error: server.failWith })
      if (server.holdPost) {
        server.holdPost = false
        await new Promise((resolve) => { server.releasePost = resolve })
      }
      if (path === 'tmeet') {
        if (server.tmeetPostFails) return reply(500, { ok: false, error: 'tmeet save boom' })
        server.tmeet = { ...(server.tmeet ?? { last: null }), enabled: payload?.enabled === true }
        return reply(200, { ok: true, tmeet: server.tmeet })
      }
      if (path === 'tmeet-login') {
        if (server.tmeetLoginPostFails) return reply(500, { ok: false, error: 'tmeet login boom' })
        if (payload?.action === 'start') {
          if (server.tmeet?.enabled !== true) return reply(400, { ok: false, code: 'disabled' })
          server.tmeetLogin = { ...server.tmeetLoginStart }
          return reply(200, { ok: true, login: server.tmeetLogin })
        }
        if (payload?.action === 'cancel') {
          server.tmeetLogin = { state: 'cancelled', url: null, code: null, error: null }
          return reply(200, { ok: true, login: server.tmeetLogin })
        }
        if (payload?.action === 'logout') {
          if (server.tmeetLoginLogoutFails) return reply(502, { ok: false, code: 'logout-failed', error: 'tmeet logout boom' })
          // The host has already cleared the local credentials by the time it
          // answers; the next GET /tmeet returns the signed-out last sync.
          server.tmeetLogin = { state: 'idle', url: null, code: null, error: null }
          server.tmeet = { ...(server.tmeet ?? { last: null }), last: { ok: false, code: 'not-logged-in', error: '', at: Date.now() } }
          return reply(200, { ok: true, login: server.tmeetLogin })
        }
        return reply(400, { ok: false, error: 'bad action' })
      }
      if (path === 'build') {
        if (server.buildAddsReport) {
          const row = { date: payload.date, status: 'ready', updatedAt: Date.now(), stats: { sessions: 2, turns: 3, filesChanged: 4, commits: 1 } }
          server.reports = server.reports.filter((r) => r.date !== payload.date).concat([row])
          return reply(200, { ok: true, report: reportFor(row), file: '/tmp/report.md' })
        }
        return reply(200, { ok: true, file: '/tmp/report.md' })
      }
      if (path === 'report-edit') {
        if (server.holdReportEditPost) {
          server.holdReportEditPost = false
          await new Promise((resolve) => { server.releaseReportEditPost = resolve })
        }
        if (server.reportEditFails) return reply(500, { ok: false, code: 'save-failed' })
        // Mirror index.js's MAX_REPORT_MARKDOWN guard so the single-line UI's
        // only-too-long path is exercised against the same 400 the host sends.
        if (payload?.reset !== true && typeof payload?.markdown === 'string' && payload.markdown.length > 200000) {
          return reply(400, { ok: false, code: 'invalid-markdown', error: 'markdown must be non-empty and at most 200000 characters' })
        }
        if (payload?.reset === true) {
          if (server.perDateEdits) delete server.manualByDate[payload.date]
          else server.manualMarkdown = null
        } else if (typeof payload?.markdown === 'string') {
          if (server.perDateEdits) server.manualByDate[payload.date] = payload.markdown
          else server.manualMarkdown = payload.markdown
        }
        const row = server.reports.find((r) => r.date === payload?.date)
        return reply(200, { ok: true, report: reportFor(row ?? { date: payload?.date }) })
      }
      if (path === 'export') return reply(200, { ok: true, file: server.exportFile })
      if (path === 'ics') return reply(200, { ok: true, file: '/tmp/report.ics', calendar: server.icsCalendar })
      if (path === 'push') return reply(200, { ok: true, results: server.pushResults })
      if (path === 'categories') {
        if (server.categoryPostFail) {
          const fail = server.categoryPostFail
          return reply(fail.status ?? 400, fail.body ?? { ok: false, code: 'fake-failure', error: '分类保存失败' })
        }
        if (payload?.op === 'rename') {
          const row = server.categories.find((cat) => cat.key === payload.key)
          if (row) row.label = String(payload.label ?? '').trim()
        } else if (payload?.op === 'add') {
          server.categorySeq += 1
          server.categories.push({ key: `custom-${server.categorySeq}`, label: String(payload.label ?? '').trim(), builtin: false })
        } else if (payload?.op === 'remove') {
          server.categories = server.categories.filter((cat) => cat.key !== payload.key)
        } else if (payload?.op === 'calendar-scope') {
          server.calendarCategories = Array.isArray(payload.categories) ? payload.categories.slice() : []
        }
        return reply(200, { ok: true, categories: server.categories, calendarCategories: server.calendarCategories })
      }
      if (path === 'targets') {
        if (payload?.op === 'remove') {
          server.targets = server.targets.filter((t) => t.id !== payload.id)
          return reply(200, { ok: true })
        }
        if (typeof payload?.id === 'string' && payload.id.length > 0) {
          const existing = server.targets.find((t) => t.id === payload.id)
          if (existing === undefined) return reply(404, { ok: false, code: 'unknown-target', error: 'not found' })
          if (payload.enabled !== undefined) existing.enabled = Boolean(payload.enabled)
          if (Array.isArray(payload.categories)) existing.categories = payload.categories.slice()
          return reply(200, { ok: true, target: existing })
        }
        if (Array.isArray(payload?.categories)) {
          // New target: keep the fields the UI needs after the response.
          const clean = String(payload?.url ?? '').replace(/^https?:\/\//, '')
          const created = { id: `t-new-${server.targets.length + 1}`, kind: payload?.kind, label: clean.split('/')[0], enabled: true, url: `…/${clean.slice(-4)}`, categories: payload.categories.slice() }
          server.targets.push(created)
          return reply(200, { ok: true, target: created })
        } else {
          const clean = String(payload?.url ?? '').replace(/^https?:\/\//, '')
          const created = { id: `t-new-${server.targets.length + 1}`, kind: payload?.kind, label: clean.split('/')[0], enabled: true, url: `…/${clean.slice(-4)}`, categories: [] }
          server.targets.push(created)
          return reply(200, { ok: true, target: created })
        }
      }
      if (path === 'repos') {
        if (payload?.op === 'remove') {
          server.repos = server.repos.filter((r) => r.id !== payload.id)
        } else if (payload?.op === 'check') {
          return reply(200, { ok: true, status: server.probeStatus ?? server.repos.map((r) => ({ path: r.path, ok: true, count: 3 })) })
        } else if (Array.isArray(payload?.categories)) {
          const target = server.repos.find((row) => row.id === payload.id || row.path === payload.path)
          if (target !== undefined) target.categories = payload.categories.slice()
        } else {
          const path2 = String(payload?.path ?? '')
          server.repos.push({ id: 'r-new', path: path2, label: path2.split('/').filter(Boolean).pop() ?? path2, display: path2, enabled: true, categories: [] })
        }
        return reply(200, { ok: true })
      }
      if (path === 'entries') {
        if (server.holdEntryEditPost) {
          server.holdEntryEditPost = false
          await new Promise((resolve) => { server.releaseEntryPost = resolve })
        }
        if (server.entryPostFails) return reply(500, { ok: false, error: 'entries write boom' })
        if (typeof payload?.text === 'string' && payload.text.trim().length > 500) {
          return reply(400, { ok: false, error: 'entry text is too long (max 500 characters)' })
        }
        if (payload?.op === 'remove') {
          server.entries = server.entries.filter((e) => e.id !== payload.id)
          return reply(200, { ok: true, entries: server.entries.filter((e) => e.date === payload.date) })
        }
        if (typeof payload?.id === 'string' && payload.id.length > 0) {
          const existing = server.entries.find((e) => e.id === payload.id)
          if (existing === undefined) return reply(404, { ok: false, code: 'unknown-entry', error: 'not found' })
          if (payload.kind !== undefined) existing.kind = payload.kind
          if (payload.text !== undefined) existing.text = payload.text
          if (payload.category !== undefined) existing.category = payload.category
          return reply(200, { ok: true, entry: existing, entries: server.entries.filter((e) => e.date === existing.date) })
        } else {
          const created = { id: `e-new-${server.entries.length + 1}`, date: payload.date, kind: payload.kind, text: payload.text, category: payload.category }
          server.entries.push(created)
          return reply(200, { ok: true, entry: created, entries: server.entries.filter((e) => e.date === payload.date) })
        }
      }
      if (path === 'schedule') {
        server.config = { ...server.config, scheduleEnabled: payload?.enabled !== false, scheduleTime: payload?.time ?? '09:00' }
        return reply(200, { ok: true, config: server.config })
      }
      return reply(200, { ok: true })
    }
    if (path === 'tmeet') {
      if (server.tmeetFails) return reply(500, { ok: false, error: 'tmeet boom' })
      return reply(200, { ok: true, tmeet: server.tmeet })
    }
    if (path === 'tmeet-login') {
      if (server.tmeetLoginFails) return reply(500, { ok: false, error: 'tmeet login boom' })
      if (server.tmeetLoginQueue.length > 0) server.tmeetLogin = { ...server.tmeetLoginQueue.shift() }
      return reply(200, { ok: true, login: server.tmeetLogin })
    }
    if (path === 'list') {
      if (server.holdList) {
        server.holdList = false
        await new Promise((resolve) => { server.releaseList = resolve })
      }
      if (server.listFails) return reply(403, { ok: false, error: 'forbidden' })
      return reply(200, { ok: true, reports: server.reports })
    }
    if (path === 'get') {
      if (server.getFails) return reply(500, { ok: false, error: 'boom' })
      const wanted = decodeURIComponent(method.slice(method.indexOf('date=') + 5))
      const row = server.reports.find((r) => r.date === wanted)
      if (row === undefined) return reply(404, { ok: false, error: 'not found' })
      return reply(200, { ok: true, report: reportFor(row) })
    }
    if (path === 'entries') {
      const wanted = decodeURIComponent(method.slice(method.indexOf('date=') + 5))
      const snapshot = server.entries.filter((e) => e.date === wanted)
      const fail = server.failEntries === true
      if (fail) server.failEntries = false
      if (server.holdEntries) {
        await new Promise((resolve) => { server.heldEntries.push({ resolve }) })
      }
      if (fail) return reply(500, { ok: false, error: 'entries boom' })
      return reply(200, { ok: true, entries: snapshot })
    }
    if (path === 'targets') return reply(200, { ok: true, targets: server.targets })
    if (path === 'repos') return reply(200, { ok: true, repos: server.repos })
    if (path === 'categories') return reply(200, { ok: true, categories: server.categories, calendarCategories: server.calendarCategories })
    if (path === 'config') return reply(200, { ok: true, config: server.config })
    return reply(404, { ok: false, error: 'not found' })
  },
  console, URL, JSON, Date: TestDate, String, Number, Array, Object, Set, Promise, Math,
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(code, sandbox)
const exports = loaded.factory((n) => { if (n === 'react') return React; throw new Error(n) })

const slotRegs = []
const layoutCalls = []
// Sidebar-browser probe the bundle may soft-read via ctx.get('sidebarRight').
// Its behaviour is swapped per case; `sidebarOpens` records every hand-off.
const sidebarOpens = []
let sidebarMode = 'ok'
let sidebarPresent = true
const sidebarRightStub = {
  openTab(kind, payload) {
    sidebarOpens.push({ kind, payload })
    if (sidebarMode === 'throw') throw new Error('sidebar boom')
    if (sidebarMode === 'reject') return Promise.reject(new Error('sidebar denied'))
    if (sidebarMode === 'async-ok') return Promise.resolve()
    return undefined
  },
}
// A rejected openTab must be caught by the bundle, never surface globally.
const unhandled = []
process.on('unhandledRejection', (reason) => { unhandled.push(reason) })
const ctx = {
  effect(fn) { fn() },
  locale: { active: 'zh', register: () => () => {} },
  slots: { inject: (_n, cb) => cb(), register: (spec, component) => { slotRegs.push({ spec, component }); return () => {} } },
  inject: (_deps, cb) => cb({ get: (name) => (name === 'sidebarRightTabs' ? { register: () => () => {} } : undefined) }),
  get: (name) => {
    if (name === 'layout') return { selectPanel: (value) => { layoutCalls.push(value) } }
    if (name === 'sidebarRight') return sidebarPresent ? sidebarRightStub : undefined
    return undefined
  },
}
exports.apply(ctx)
// A hot-reloaded bundle runs `apply` again on a page that already has the
// sheet; the second run must update it rather than stack another copy.
exports.apply(ctx)

/** Flatten a tree, calling function components so their output is visible. */
function flatten(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const n of node) flatten(n, out); return out }
  if (typeof node === 'string' || typeof node === 'number') { out.push({ text: String(node) }); return out }
  if (typeof node === 'object') {
    if (typeof node.type === 'function') {
      return flatten(node.type(node.props), out)
    }
    out.push(node)
    for (const child of node.children ?? []) flatten(child, out)
  }
  return out
}

const failures = []
let okCount = 0
function check(name, condition, detail = '') {
  if (condition) {
    okCount += 1
    console.log(`  ok   ${name}`)
    return
  }
  failures.push(`${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
  console.log(`  FAIL ${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
}

/**
 * Render one slot component and let its effects settle.
 *
 * @param {Function} component - the component registered in the slot.
 * @param {object} props - what the slot would inject.
 * @param {object} options - `fresh` starts from an empty panel (a new mount),
 *   `passes` is how many render/effect rounds to run.
 * @returns {Promise<Array<object>>} the flattened tree of the last round.
 */
async function renderComponent(component, props, { fresh = true, passes = 4 } = {}) {
  if (fresh) React.resetCells()
  React.reset()
  React.effects.length = 0
  let rows = []
  for (let pass = 0; pass < passes; pass += 1) {
    const effectFns = React.effects.splice(0)
    for (const runEffect of effectFns) runEffect()
    await sleep(30)
    React.reset()
    rows = flatten(component(props))
  }
  return rows
}

async function renderTab({ fresh = true, passes = 4 } = {}) {
  const tab = slotRegs.find((r) => r.spec.name === 'sidebar.right.pane.tab')
  const tabProps = tab.spec.inject('session-123')
  return renderComponent(tab.component, tabProps, { fresh, passes })
}

/** Re-render without discarding the state the panel already holds. */
async function rerender({ passes = 2 } = {}) {
  return renderTab({ fresh: false, passes })
}

/** Put the fake server back to a healthy, report-on-yesterday state. */
function baseline(overrides = {}) {
  server.reports = [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 4, turns: 5, filesChanged: 12, commits: 1 } }]
  server.repos = [{ id: 'r-aaa', path: '/Users/liyu/Desktop/插件', label: '插件', display: '~/Desktop/插件', enabled: true, categories: ['research'] }]
  server.entries = [
    { id: 'e-aaa', date: YESTERDAY, kind: 'done', text: '把面板重写了一遍', category: 'work' },
    { id: 'e-bbb', date: YESTERDAY, kind: 'note', text: '明天再补测试', category: 'research' },
  ]
  server.targets = [
    { id: 't-aaa', kind: 'feishu', label: 'open.feishu.cn', enabled: true, url: '…/abc…456', categories: [] },
    { id: 't-bbb', kind: 'wecom', label: 'qyapi.weixin.qq.com', enabled: false, url: '…/send', categories: ['work'] },
  ]
  server.pushes = [{ target: 'open.feishu.cn', ok: true, at: Date.now() }]
  server.config = { scheduleEnabled: true, scheduleTime: '09:00', calendarEnabled: true, calendarName: 'DSH 日报' }
  server.failWith = ''
  server.listFails = false
  server.getFails = false
  server.holdPost = false
  server.holdList = false
  server.buildAddsReport = false
  server.exportFile = '/tmp/report.md'
  server.icsCalendar = { ok: true }
  server.pushResults = []
  server.probeStatus = null
  server.range = null
  server.markdown = null
  server.manualMarkdown = null
  server.reportEditFails = false
  server.perDateEdits = false
  server.manualByDate = {}
  server.markdownByDate = {}
  server.releaseReportEditPost = null
  server.holdReportEditPost = false
  server.releaseEntryPost = null
  server.holdEntryEditPost = false
  server.entryPostFails = false
  server.releasePost = null
  server.releaseList = null
  server.tmeet = { enabled: false, last: null }
  server.tmeetFails = false
  server.tmeetPostFails = false
  server.tmeetLogin = { state: 'idle', url: null, code: null, error: null }
  server.tmeetLoginStart = { state: 'pending', url: TMEET_AUTH_URL, code: null, error: null }
  server.tmeetLoginQueue = []
  server.tmeetLoginFails = false
  server.tmeetLoginPostFails = false
  server.tmeetLoginLogoutFails = false
  server.categories = [
    { key: 'work', label: '工作', builtin: true },
    { key: 'study', label: '学习', builtin: true },
    { key: 'research', label: '个人研究', builtin: true },
  ]
  server.calendarCategories = []
  server.categoryPostFail = null
  server.categorySeq = 0
  Object.assign(server, overrides)
  posts.length = 0
  routes.length = 0
  timers.clear()
  layoutCalls.length = 0
  sidebarOpens.length = 0
  sidebarMode = 'ok'
  sidebarPresent = true
}

const buttonsOf = (rows) => rows.filter((n) => n.type === 'button')
/**
 * Everything a node renders, however deeply it nests.
 *
 * A button is not always one string child: tabs are a label plus a count, the
 * export button is a label plus an icon, and matching on `children[0]` alone
 * would have said their text was "[object Object]".
 */
const textOf = (node) => {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}
const labelOf = (node) => textOf(node)
const textsOf = (rows) => rows.filter((n) => n.text !== undefined).map((n) => n.text)
const hasText = (rows, needle) => textsOf(rows).some((text) => text.includes(needle))
const findButton = (rows, label) => buttonsOf(rows).find((n) => labelOf(n) === label)
/** Date arrows append the target day to their accessible name ("前一天 · 12-14"); base names still find them. */
const iconButton = (rows, ariaLabel) => buttonsOf(rows).find((n) => n.props?.['aria-label'] === ariaLabel || String(n.props?.['aria-label'] ?? '').startsWith(`${ariaLabel} · `))
/** The flattened children of a node, whichever shape createElement stored them in. */
const childList = (node) => {
  const children = node?.props?.children
  if (children === undefined) return []
  return Array.isArray(children) ? children : [children]
}
/** A tab is identified by its label child (the count sits in a second child). */
const tabOf = (rows, name) => buttonsOf(rows).find((n) => n.props?.role === 'tab' && textOf(childList(n)[0]) === name)
const tabCount = (rows, name) => textOf(childList(tabOf(rows, name))[1])
const selectsOf = (rows) => rows.filter((n) => n.type === 'select')
const inputsOf = (rows) => rows.filter((n) => n.type === 'input')
const formsOf = (rows) => rows.filter((n) => n.type === 'form')
const selectNamed = (rows, ariaLabel) => selectsOf(rows).find((n) => n.props?.['aria-label'] === ariaLabel)
/** The text of every option of a select, however the children are nested. */
const optionTexts = (select) =>
  (select?.children ?? []).flat(Infinity).map((option) => String(option?.children?.[0] ?? ''))
const classesOf = (n) => String(n?.props?.className ?? '').split(/\s+/).filter(Boolean)
const rowsByClass = (rows, cls) => rows.filter((n) => classesOf(n).includes(cls))
const dangerButton = (rows) => buttonsOf(rows).find((n) => labelOf(n) === '删除' && classesOf(n).includes('dsh-dr-danger-solid'))
/** Toast is the only role=status node outside a loading wrapper. */
const toastOf = (rows) => rows.find((n) => n.props?.role === 'status' && n.props?.['aria-live'] === 'polite')
const focused = []
const flushFrames = () => {
  for (const [id, timer] of [...timers.entries()]) {
    if (timer.ms < 5000) {
      timers.delete(id)
      timer.fn()
    }
  }
}
const fireToastTimer = () => {
  for (const [id, timer] of [...timers.entries()]) {
    if (timer.ms >= 5000) {
      timers.delete(id)
      timer.fn()
      return true
    }
  }
  return false
}
const openManage = async () => {
  let rows = await rerender()
  tabOf(rows, '设置')?.props?.onClick()
  await sleep(10)
  return rerender()
}
const openManagePane = async (name) => {
  let rows = await openManage()
  tabOf(rows, name)?.props?.onClick()
  await sleep(10)
  return rerender()
}

const settle = async (ms = 30) => { await sleep(ms); return rerender() }
const dialogOf = (rows) => rows.find((n) => n.props?.role === 'dialog')
const kindButtons = (rows) => buttonsOf(rows).filter((n) => classesOf(n).includes('dsh-dr-kindbtn'))
const pickButtons = (rows) => buttonsOf(rows).filter((n) => classesOf(n).includes('dsh-dr-pick'))
const groupCards = (rows) => rowsByClass(rows, 'dsh-dr-group')
const heatGrids = (rows) => rowsByClass(rows, 'dsh-dr-heatgrid')
const heatCellsOf = (grid) => flatten(grid).filter((n) => classesOf(n).includes('dsh-dr-hm'))
/** 0.5.4 splits a narrow year into two heat grids; busy/race guards apply to both bands. */
const allHeatCells = (rows) => heatGrids(rows).flatMap((grid) => heatCellsOf(grid))
/** Simulate typing: call the controlled input's onChange and re-render. */
const typeInto = async (node, value, ms = 10) => {
  node?.props?.onChange?.({ target: { value } })
  await sleep(ms)
  return rerender()
}
const openSheet = async () => {
  const rows = await renderTab()
  findButton(rows, '＋ 记一条')?.props?.onClick?.()
  await sleep(10)
  return rerender()
}
const selectTab = async (rows, name) => {
  tabOf(rows, name)?.props?.onClick?.()
  await sleep(10)
  return rerender()
}

// ───────────────────────── 0.5.3 independent helpers ─────────────────────────
const byClass = (rows, cls) => rowsByClass(rows, cls)
const itemNodes = (rows) => byClass(rows, 'dsh-dr-item')
const postBodies = (path) => posts.filter((p) => p.path === path).map((p) => p.body)
const press = async (node) => { node?.props?.onClick?.({ preventDefault() {} }); await sleep(20); return rerender() }
const submit = async (node) => {
  node?.props?.onSubmit?.({ preventDefault() {} })
  await sleep(60)
  return rerender()
}
const errorText = (rows) => rowsByClass(rows, 'dsh-dr-inlineerror').concat(rowsByClass(rows, 'dsh-dr-sheeterror'), rowsByClass(rows, 'dsh-dr-banner')).map(textOf).join(' | ')
const changeValue = async (node, value, ms = 10) => {
  node?.props?.onChange?.({ target: { value } })
  await sleep(ms)
  return rerender()
}
const keyDown = async (node, key, extra = {}) => {
  const event = { key, shiftKey: false, prevented: false, stopped: false, preventDefault() { this.prevented = true }, stopPropagation() { this.stopped = true }, ...extra }
  await (node?.props?.onKeyDown?.(event))
  await sleep(20)
  return { event, rows: await rerender() }
}
/** Register rendered controls by DOM id as stand-in focus targets (inputs too). */
function installFocusTargets(rows) {
  focusables.clear()
  focused.length = 0
  sandbox.document.activeElement = null
  for (const node of rows) {
    const id = node.props?.id
    if (typeof id !== 'string' || id.length === 0) continue
    if (!['button', 'textarea', 'input', 'select'].includes(node.type) && node.props?.tabIndex === undefined) continue
    const element = { id }
    element.focus = () => {
      sandbox.document.activeElement = element
      focused.push(id)
    }
    focusables.set(id, element)
  }
}
const activeId = () => sandbox.document.activeElement?.id ?? null
const itemEditBtn = (rows, snippet, kind = 'md') => rows.find((n) =>
  n.props?.['data-report-edit-item'] === 'edit' && n.props?.['data-item-kind'] === kind &&
  String(n.props?.['aria-label'] ?? '').includes(snippet))
const itemEditorOf = (rows) => rows.find((n) => n.props?.['data-report-edit-item'] === 'editor')
const itemInputOf = (rows) => rows.find((n) => n.props?.['data-report-edit-item'] === 'input')
const itemErrorOf = (rows) => rows.find((n) => n.props?.['data-report-edit-item'] === 'error')
const itemActionOf = (rows, action) => rows.find((n) => n.type === 'button' && n.props?.['data-report-edit-item'] === action)
const panelUid = (rows) => {
  for (const node of rows) {
    const match = /^(drj-\d+)-/.exec(String(node.props?.id ?? ''))
    if (match) return match[1]
  }
  return null
}
const refreshBtnOf = (rows) => rows.find((n) => n.type === 'button' && String(n.props?.id ?? '').endsWith('-refresh'))
const reportOpenBtns = (rows) => rows.filter((n) => n.props?.['data-report-edit'] === 'open')
/** Open one inline editor, then flush the real focus hand-off queued by nextFrame. */
async function openItemEditor(rows, snippet, kind = 'md') {
  const button = itemEditBtn(rows, snippet, kind)
  if (button === undefined) throw new Error(`inline pencil not found: ${kind} ${snippet}`)
  installFocusTargets(rows)
  rows = await press(button)
  installFocusTargets(rows)
  flushFrames()
  return rows
}
/** Poll a predicate against fresh renders (real fetch responses settle on microtasks). */
async function waitForRows(predicate, tries = 24) {
  let rows = await rerender()
  for (let i = 0; i < tries; i += 1) {
    if (predicate(rows)) return rows
    await sleep(12)
    rows = await rerender()
  }
  return rows
}
function twoDayMarkdown(date, label) {
  return [
    `# 日报 · ${date}`,
    '',
    '## 总结',
    '',
    `- **工作**：${label} 摘要`,
    '',
    '## 工作',
    '',
    '### 完成',
    '',
    `- ${label} 原始文字`,
    '',
  ].join('\n')
}
function twoDayRows() {
  return [YESTERDAY, localDate(Date.now() - 2 * 86400000)].map((date) => ({
    date, status: 'ready', updatedAt: Date.now(), stats: { sessions: 1, turns: 1, filesChanged: 1, commits: 0 },
  }))
}
function withCreatedAt(entries = []) {
  return [
    { id: 'e-aaa', date: YESTERDAY, kind: 'done', text: '把面板重写了一遍', category: 'work', createdAt: 1730000000123 },
    { id: 'e-bbb', date: YESTERDAY, kind: 'note', text: '明天再补测试', category: 'research', createdAt: 1730000000456 },
    ...entries,
  ]
}
function markdownForInline(date) {
  return [
    `# 日报 · ${date}`,
    '',
    '> 6 个会话 · 9 轮',
    '',
    '## 总结',
    '',
    '- **工作**：重排了工具栏分组 ｜ 修复了 inline 编辑',
    '- **学习**：读完一章书',
    '',
    '## 工作',
    '',
    '### 完成',
    '',
    '- 重排了工具栏分组',
    '  - 子项：保留缩进',
    '    - 孙项：保留两层缩进',
    '- 第二条完成项',
    '  - 第二条的子项',
    '',
    '1. 第一件有序事项',
    '2. 第二件有序事项',
    '',
    '### 完成（续）',
    '',
    '> 引用里的段落不可误改',
    '',
    '普通段落第一行',
    '',
    '- 另一组里的 bullet',
    '',
    '## 学习',
    '',
    '### 完成',
    '',
    '- 学习里的条目',
    '',
    '## 其他',
    '',
    '其他分类的一段话',
    '',
    '',
    '| 文件 | 次数 |',
    '| --- | --- |',
    '| a.js | 3 |',
    '',
  ].join('\n')
}

// ───────────────────────── 0.5.3 independent scenarios ─────────────────────────
const DAY_OLDER = localDate(Date.now() - 2 * 86400000)
const EMPTY_MESSAGE = '这一条不能为空。'
const STALE_MESSAGE = '这一条的内容已经变了，请取消后重新编辑。'

async function summaryChromeTests() {
  baseline({ markdown: markdownForInline(YESTERDAY) })
  let rows = await renderTab()
  const summary = rows.find((n) => n.props?.['data-report-edit'] === 'summary-readonly')
  const inSummary = summary ? flatten(summary) : []
  check('0.5.3 summary is a read-only digest (marker, badge, no buttons/clicks)',
    summary?.props?.['data-summary-readonly'] === 'true' &&
    inSummary.some((n) => n.props?.['data-report-edit'] === 'readonly-tag') &&
    !inSummary.some((n) => n.type === 'button' || n.type === 'textarea' || n.type === 'input' || typeof n.props?.onClick === 'function'),
    JSON.stringify(inSummary.filter((n) => n.type === 'button').map(textOf)))
  check('0.5.3 summary keeps its readable text and has no pencil',
    textOf(summary).includes('工作') && textOf(summary).includes('重排了工具栏分组') &&
    !inSummary.some((n) => n.props?.['data-report-edit-item'] === 'edit'))

  const open = rows.find((n) => n.type === 'button' && n.props?.['data-report-edit'] === 'open')
  const foot = rows.find((n) => classesOf(n).includes('dsh-dr-detailfoot'))
  check('0.5.3 advanced Markdown editor is the single entry inside detailfoot',
    open !== undefined && foot !== undefined && flatten(foot).includes(open) &&
    rows.filter((n) => n.props?.['data-report-edit'] === 'open').length === 1 &&
    !inSummary.includes(open) && textOf(open).includes('高级编辑（Markdown）') &&
    open.props?.id.endsWith('-report-edit') && open.props?.['aria-haspopup'] === 'dialog' &&
    String(open.props?.['aria-controls'] ?? '').endsWith('-reportedit'),
    JSON.stringify(open?.props ?? null))
  check('0.5.3 no reset entry before the report is hand edited',
    !rows.some((n) => n.type === 'button' && n.props?.['data-report-edit'] === 'reset-open') &&
    !rows.some((n) => n.props?.['data-report-edit'] === 'reset-question'))
  check('0.5.3 detail foot explains per-item pencil editing, not whole-report editing',
    textOf(foot).includes('点每条后面的铅笔'))
}

async function markdownSuccessTests() {
  baseline({ markdown: markdownForInline(YESTERDAY) })
  let rows = await renderTab()
  let pencil = itemEditBtn(rows, '重排了工具栏分组')
  const returnId = pencil?.props?.id
  check('0.5.3 markdown row exposes pencil hooks and accessible name',
    pencil?.props?.['data-item-kind'] === 'md' && pencil?.props?.id === `${panelUid(rows)}-itemedit-${pencil?.props?.['data-item-key']}` &&
    /编辑这一条：/.test(String(pencil?.props?.['aria-label'] ?? '')),
    JSON.stringify(pencil?.props ?? null))

  rows = await openItemEditor(rows, '重排了工具栏分组')
  let input = itemInputOf(rows)
  check('0.5.3 clicking a markdown pencil opens one prefilled inline textarea',
    itemEditorOf(rows) !== undefined && input?.props?.value === '重排了工具栏分组' &&
    input?.props?.['aria-label'] === '这一条的内容' && input?.props?.id === `${panelUid(rows)}-itemedit-input` &&
    rows.filter((n) => n.props?.['data-report-edit-item'] === 'editor').length === 1)
  check('0.5.3 inline textarea receives focus after opening', activeId() === input?.props?.id, activeId())

  rows = await changeValue(itemInputOf(rows), '重排了工具栏分组，并理顺顺序')
  check('0.5.3 typing updates the controlled inline draft', itemInputOf(rows)?.props?.value === '重排了工具栏分组，并理顺顺序')
  const before = postBodies('report-edit').length
  rows = await press(itemActionOf(rows, 'save'))
  installFocusTargets(rows)
  flushFrames()
  let savedPosts = postBodies('report-edit')
  let saved = savedPosts.at(-1)
  check('0.5.3 save sends one report-edit with the date and only that line rewritten',
    savedPosts.length === before + 1 && saved?.date === YESTERDAY &&
    String(saved?.markdown ?? '').includes('- 重排了工具栏分组，并理顺顺序\n') &&
    String(saved?.markdown ?? '').includes('  - 子项：保留缩进\n') &&
    String(saved?.markdown ?? '').includes('- 第二条完成项\n') &&
    String(saved?.markdown ?? '').includes('普通段落第一行'),
    JSON.stringify(saved)?.slice(0, 240))
  check('0.5.3 successful inline save closes the editor and shows the returned text',
    itemEditorOf(rows) === undefined && hasText(rows, '重排了工具栏分组，并理顺顺序') &&
    typeof server.manualMarkdown === 'string' && server.manualMarkdown.includes('- 重排了工具栏分组，并理顺顺序\n'))
  check('0.5.3 focus returns to the same pencil after a successful save', activeId() === returnId,
    `${activeId()} vs ${returnId}; pencils=${rows.filter((n) => n.props?.['data-report-edit-item'] === 'edit' && n.props?.['data-item-kind'] === 'md').map((n) => n.props?.id).join(',')}; focusables=${[...focusables.keys()].filter((x) => x.includes('itemedit')).join(',')}; timers=${[...timers.values()].map((t) => t.ms).join(',')}`)
  check('0.5.3 manualMarkdown reveals the reset entry in the detail footer',
    rows.some((n) => n.type === 'button' && n.props?.['data-report-edit'] === 'reset-open' &&
      n.props?.id === `${panelUid(rows)}-detail-reset` && textOf(n) === '恢复自动生成'))

  // The returned report now carries manualMarkdown; editing that same tree again must work.
  rows = await openItemEditor(rows, '理顺顺序')
  check('0.5.3 edited item can be opened again from the manualMarkdown tree',
    itemInputOf(rows)?.props?.value === '重排了工具栏分组，并理顺顺序')
  rows = await changeValue(itemInputOf(rows), '重排了工具栏分组，二次保存生效')
  rows = await press(itemActionOf(rows, 'save'))
  installFocusTargets(rows)
  flushFrames()
  check('0.5.3 second inline save on manualMarkdown succeeds and shows the new text',
    postBodies('report-edit').length === before + 2 &&
    String(server.manualMarkdown).includes('- 重排了工具栏分组，二次保存生效\n') &&
    itemEditorOf(rows) === undefined && hasText(rows, '二次保存生效') &&
    activeId() === returnId,
    `active=${activeId()} return=${returnId}`)
  check('0.5.3 saving one inline item preserves untouched sibling content',
    String(server.manualMarkdown).includes('- 第二条完成项\n') &&
    String(server.manualMarkdown).includes('| a.js | 3 |') &&
    String(server.manualMarkdown).includes('- 学习里的条目\n'))
}

async function validationFailureTests() {
  // Empty markdown edit: local refusal, no POST, draft and focus retained.
  baseline({ markdown: markdownForInline(YESTERDAY) })
  let rows = await renderTab()
  rows = await openItemEditor(rows, '第二条完成项')
  const inputId = itemInputOf(rows)?.props?.id
  rows = await changeValue(itemInputOf(rows), '   ')
  const beforeEmpty = postBodies('report-edit').length
  rows = await press(itemActionOf(rows, 'save'))
  installFocusTargets(rows)
  flushFrames()
  check('0.5.3 empty inline draft is refused locally without a POST',
    postBodies('report-edit').length === beforeEmpty && itemErrorOf(rows) !== undefined &&
    textOf(itemErrorOf(rows)) === EMPTY_MESSAGE,
    JSON.stringify(itemErrorOf(rows) ? textOf(itemErrorOf(rows)) : null))
  check('0.5.3 empty refusal keeps the draft, editor and input focus',
    itemInputOf(rows)?.props?.value === '   ' && itemEditorOf(rows) !== undefined && activeId() === inputId,
    `${JSON.stringify(itemInputOf(rows)?.props?.value)} active=${activeId()}`)

  // Whole-report host limit (MAX_REPORT_MARKDOWN=200000): a single 200001-char
  // replacement makes the PUT-equivalent payload too long; the fake answers the
  // exact 400 the real host does. The draft must survive and focus stay put.
  const hugeDraft = '长'.repeat(200001)
  rows = await changeValue(itemInputOf(rows), hugeDraft, 1)
  const beforeLong = postBodies('report-edit').length
  rows = await press(itemActionOf(rows, 'save'))
  installFocusTargets(rows)
  flushFrames()
  check('0.5.3 over-limit inline markdown gets the host-shaped 400 and keeps the huge draft',
    postBodies('report-edit').length === beforeLong + 1 &&
    itemInputOf(rows)?.props?.value === hugeDraft && itemEditorOf(rows) !== undefined &&
    itemErrorOf(rows) !== undefined && textOf(itemErrorOf(rows)) === '保存失败，请重试。' &&
    server.manualMarkdown === null,
    `draftLen=${itemInputOf(rows)?.props?.value?.length} err=${JSON.stringify(itemErrorOf(rows) ? textOf(itemErrorOf(rows)) : null)}`)
  check('0.5.3 over-limit markdown error returns focus to the inline input',
    activeId() === inputId, activeId())

  // A 500 from the save endpoint: readable failure, then retry from the same draft.
  baseline({ markdown: markdownForInline(YESTERDAY), reportEditFails: true })
  rows = await renderTab()
  rows = await openItemEditor(rows, '第二条完成项')
  rows = await changeValue(itemInputOf(rows), '失败后还要保留的草稿')
  const beforeFail = postBodies('report-edit').length
  rows = await press(itemActionOf(rows, 'save'))
  installFocusTargets(rows)
  flushFrames()
  check('0.5.3 failed inline save shows the friendly error, keeps draft/editor and refocuses input',
    postBodies('report-edit').length === beforeFail + 1 &&
    textOf(itemErrorOf(rows)) === '保存失败，请重试。' &&
    itemInputOf(rows)?.props?.value === '失败后还要保留的草稿' && itemEditorOf(rows) !== undefined &&
    activeId() === itemInputOf(rows)?.props?.id && server.manualMarkdown === null,
    `err=${JSON.stringify(itemErrorOf(rows) ? textOf(itemErrorOf(rows)) : null)} active=${activeId()} input=${itemInputOf(rows)?.props?.id} draft=${JSON.stringify(itemInputOf(rows)?.props?.value)} posts=${postBodies('report-edit').length - beforeFail}`)
  server.reportEditFails = false
  rows = await press(itemActionOf(rows, 'save'))
  installFocusTargets(rows)
  flushFrames()
  check('0.5.3 retrying the same failed inline draft succeeds and closes the editor',
    postBodies('report-edit').length === beforeFail + 2 &&
    String(server.manualMarkdown).includes('- 失败后还要保留的草稿\n') &&
    itemEditorOf(rows) === undefined && hasText(rows, '失败后还要保留的草稿') &&
    activeId() === returnIdFor(rows, '失败后还要保留的草稿'),
    `active=${activeId()}`)
}

/** The pencil id for an item (used after a save has rendered it with a stable id). */
function returnIdFor(rows, snippet) {
  return itemEditBtn(rows, snippet)?.props?.id
}

async function busyLockTests() {
  baseline({
    reports: twoDayRows(), perDateEdits: true, entries: withCreatedAt(),
    markdownByDate: { [YESTERDAY]: twoDayMarkdown(YESTERDAY, 'A 日条目'), [DAY_OLDER]: twoDayMarkdown(DAY_OLDER, 'B 日条目') },
  })
  let rows = await renderTab()
  const firstSelect = selectNamed(rows, '选择日期')
  check('0.5.3 race baseline starts on the latest report day with two days listed',
    firstSelect?.props?.value === YESTERDAY && optionTexts(firstSelect).length === 3 &&
    optionTexts(firstSelect).some((x) => x.includes('昨天')) && optionTexts(firstSelect).some((x) => x.includes(DAY_OLDER.slice(5))),
    `${firstSelect?.props?.value} ${JSON.stringify(optionTexts(firstSelect))}`)
  let pencil = itemEditBtn(rows, 'A 日条目')
  const returnId = pencil?.props?.id
  const preOpenRows = rows
  rows = await openItemEditor(rows, 'A 日条目')
  rows = await changeValue(itemInputOf(rows), 'A 日新稿（保存中）')
  const busyBefore = postBodies('report-edit').length
  const originalSave = itemActionOf(rows, 'save')
  server.holdReportEditPost = true
  rows = await press(originalSave)

  const editorInput = itemInputOf(rows)
  check('0.5.3 while saving, inline input/save/cancel are disabled and label reads 正在保存……',
    editorInput?.props?.disabled === true && itemActionOf(rows, 'save')?.props?.disabled === true &&
    itemActionOf(rows, 'cancel')?.props?.disabled === true &&
    textOf(itemActionOf(rows, 'save')) === '正在保存……' &&
    editorInput?.props?.value === 'A 日新稿（保存中）',
    `input=${editorInput?.props?.disabled} save=${JSON.stringify(itemActionOf(rows, 'save')?.props?.disabled)} text=${textOf(itemActionOf(rows, 'save'))}`)

  const sel = selectNamed(rows, '选择日期')
  const prev = iconButton(rows, '前一天')
  const next = iconButton(rows, '后一天')
  const todayBtn = findButton(rows, '今天')
  check('0.5.3 while saving, date select / prev / next / today are disabled',
    sel?.props?.disabled === true && prev?.props?.disabled === true && next?.props?.disabled === true && todayBtn?.props?.disabled === true,
    `sel=${sel?.props?.disabled} prev=${prev?.props?.disabled} next=${next?.props?.disabled} today=${todayBtn?.props?.disabled}`)

  const narrowCells = allHeatCells(rows)
  const heatButtons = narrowCells.filter((n) => n.type === 'button')
  const viewTabs = rows.filter((n) => n.type === 'button' && n.props?.role === 'tab' && String(n.props?.id ?? '').includes('-view-'))
  check('0.5.3 while saving, every current heat cell button and both top view tabs are disabled',
    heatButtons.length > 0 && heatButtons.every((n) => n.props?.disabled === true) &&
    viewTabs.length === 2 && viewTabs.every((n) => n.props?.disabled === true),
    `heat=${heatButtons.length}/${heatButtons.filter((n) => n.props?.disabled === true).length} tabs=${viewTabs.map((n) => n.props?.disabled).join(',')}`)

  // Even direct invocation of each guarded handler must not leave the page/save.
  sel?.props?.onChange?.({ target: { value: DAY_OLDER } })
  await sleep(5); rows = await rerender()
  check('0.5.3 date-select handler refuses to change day while item save is busy',
    selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && itemInputOf(rows)?.props?.value === 'A 日新稿（保存中）')
  iconButton(rows, '后一天')?.props?.onClick?.()
  await sleep(5); rows = await rerender()
  check('0.5.3 prev/next/today handlers refuse to change day while item save is busy',
    selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && itemEditorOf(rows) !== undefined &&
    itemInputOf(rows)?.props?.value === 'A 日新稿（保存中）')
  const heatTarget = allHeatCells(rows).find((n) => n.type === 'button' && n.props?.['data-date'] === DAY_OLDER)
  heatTarget?.props?.onClick?.()
  await sleep(5); rows = await rerender()
  check('0.5.3 clicking the heat cell for another day cannot switch day or clear the draft during save',
    heatTarget !== undefined && selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && itemEditorOf(rows) !== undefined &&
    itemInputOf(rows)?.props?.value === 'A 日新稿（保存中）', `target=${!!heatTarget}`)
  rows.find((n) => n.type === 'button' && n.props?.id === `${panelUid(rows)}-view-manage`)?.props?.onClick?.()
  await sleep(5); rows = await rerender()
  check('0.5.3 switching to the manage view cannot clear the draft during an item save',
    rowsByClass(rows, 'dsh-dr-settings').length === 0 && selectNamed(rows, '选择日期')?.props?.value === YESTERDAY &&
    itemInputOf(rows)?.props?.value === 'A 日新稿（保存中）' && itemEditorOf(rows) !== undefined)

  // Double invocation: both a stale closure captured before the first render and
  // the freshly-rendered disabled save must be no-ops while the first POST hangs.
  originalSave.props?.onClick?.({ preventDefault() {} })
  itemActionOf(rows, 'save')?.props?.onClick?.({ preventDefault() {} })
  await sleep(15); rows = await rerender()
  const esc = await keyDown(itemInputOf(rows), 'Escape')
  rows = esc.rows
  check('0.5.3 double-saving and Escape while busy do not POST/cancel or clear the draft',
    postBodies('report-edit').length === busyBefore + 1 && esc.event.prevented === true && esc.event.stopped === true &&
    itemEditorOf(rows) !== undefined && itemInputOf(rows)?.props?.value === 'A 日新稿（保存中）',
    `posts=${postBodies('report-edit').length} prevented=${esc.event.prevented} stopped=${esc.event.stopped}`)

  server.releaseReportEditPost?.()
  server.releaseReportEditPost = null
  installFocusTargets(preOpenRows)
  rows = await waitForRows((r) => itemEditorOf(r) === undefined && selectNamed(r, '选择日期')?.props?.value === YESTERDAY)
  flushFrames()
  const after = postBodies('report-edit')
  check('0.5.3 releasing the held save updates only yesterday and keeps the view there',
    after.length === busyBefore + 1 &&
    String(server.manualByDate[YESTERDAY] ?? '').includes('- A 日新稿（保存中）\n') &&
    server.manualByDate[DAY_OLDER] === undefined && hasText(rows, 'A 日新稿（保存中）') &&
    itemEditorOf(rows) === undefined)
  check('0.5.3 successful busy save returns focus to the same pencil', activeId() === returnId, `${activeId()} vs ${returnId}`)
}

async function rejectedOldDayTests() {
  baseline({
    reports: twoDayRows(), perDateEdits: true, entries: withCreatedAt(),
    markdownByDate: { [YESTERDAY]: twoDayMarkdown(YESTERDAY, 'A 日条目'), [DAY_OLDER]: twoDayMarkdown(DAY_OLDER, 'B 日条目') },
  })
  let rows = await renderTab()
  rows = await openItemEditor(rows, 'A 日条目')
  rows = await changeValue(itemInputOf(rows), 'A 日差一点写坏 B')
  server.holdReportEditPost = true
  server.reportEditFails = true
  const before = postBodies('report-edit').length
  rows = await press(itemActionOf(rows, 'save'))
  check('0.5.3 old-day save is in flight while the page initially stays on A',
    selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && itemEditorOf(rows) !== undefined &&
    itemInputOf(rows)?.props?.value === 'A 日差一点写坏 B')

  // e-ui's final contract refuses every route to another day while an item
  // save is in flight. Use the *current* (busy) heat cell, as a real click
  // would; it must be disabled and its handler must be a no-op. No B GET, no
  // second POST, and A's draft/editor must stay exactly where they are.
  const heatB = allHeatCells(rows).find((n) => n.type === 'button' && n.props?.['data-date'] === DAY_OLDER)
  const routesBefore = routes.length
  const bDate = DAY_OLDER.slice(5)
  check('0.5.3 rejected-day scenario has a disabled current heat cell for the other day',
    heatB !== undefined && heatB.props?.disabled === true, JSON.stringify(heatB?.props ?? null))
  heatB?.props?.onClick?.()
  await sleep(12)
  rows = await rerender()
  check('0.5.3 clicking another heat cell during a held save is a no-op (no day change, GET, POST or draft loss)',
    selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && itemEditorOf(rows) !== undefined &&
    itemInputOf(rows)?.props?.value === 'A 日差一点写坏 B' && postBodies('report-edit').length === before + 1 &&
    routes.length === routesBefore && !routes.slice(routesBefore).some((r) => r.includes(bDate) || r.includes(DAY_OLDER)),
    `date=${selectNamed(rows, '选择日期')?.props?.value} editor=${!!itemEditorOf(rows)} routes=${routes.slice(routesBefore).join(',')} posts=${postBodies('report-edit').length - before}`)
  check('0.5.3 while busy the other-day heat cell and both top view tabs stay disabled',
    heatB?.props?.disabled === true &&
    rows.filter((n) => n.type === 'button' && String(n.props?.id ?? '').includes('-view-')).every((n) => n.props?.disabled === true))

  // Now reject A's held save. The error must surface on A, the editor/draft
  // must stay, and focus must return to A's inline input.
  server.releaseReportEditPost?.()
  server.releaseReportEditPost = null
  rows = await waitForRows((r) => itemErrorOf(r) !== undefined && itemInputOf(r)?.props?.disabled === false, 30)
  flushFrames()
  server.reportEditFails = false
  check('0.5.3 rejected save stays on A with a readable error, the draft and the editor',
    selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && itemEditorOf(rows) !== undefined &&
    textOf(itemErrorOf(rows)) === '保存失败，请重试。' &&
    itemInputOf(rows)?.props?.value === 'A 日差一点写坏 B' &&
    server.manualByDate[YESTERDAY] === undefined && server.manualByDate[DAY_OLDER] === undefined,
    `date=${selectNamed(rows, '选择日期')?.props?.value} err=${itemErrorOf(rows) ? textOf(itemErrorOf(rows)) : 'none'} draft=${JSON.stringify(itemInputOf(rows)?.props?.value)}`)
  check('0.5.3 rejected save returns focus to A\'s inline input without loading B',
    activeId() === itemInputOf(rows)?.props?.id && !hasText(rows, 'B 日条目 原始文字') &&
    !routes.some((r) => r.includes(bDate) || r.includes(DAY_OLDER)),
    `active=${activeId()} input=${itemInputOf(rows)?.props?.id} routes=${routes.filter((r) => r.includes(DAY_OLDER)).join(',')}`)

  // Cancel A's failed editor, then move to B deliberately. No stale error or
  // old draft may leak into B's freshly opened editor or its focus.
  rows = await press(itemActionOf(rows, 'cancel'))
  flushFrames()
  check('0.5.3 cancelling the failed editor posts nothing and keeps the failed draft off the server',
    itemEditorOf(rows) === undefined && postBodies('report-edit').length === before + 1 &&
    server.manualByDate[YESTERDAY] === undefined)
  const heatBCurrent = allHeatCells(rows).find((n) => n.type === 'button' && n.props?.['data-date'] === DAY_OLDER)
  check('0.5.3 after the failed save the other-day heat cell is enabled again',
    heatBCurrent !== undefined && heatBCurrent.props?.disabled !== true)
  heatBCurrent?.props?.onClick?.()
  rows = await waitForRows((r) => selectNamed(r, '选择日期')?.props?.value === DAY_OLDER &&
    itemEditBtn(r, 'B 日条目') !== undefined && itemEditBtn(r, 'B 日条目')?.props?.disabled === false, 30)
  check('0.5.3 switching to B after cancelling A shows B\'s own report and clears A\'s error',
    selectNamed(rows, '选择日期')?.props?.value === DAY_OLDER && hasText(rows, 'B 日条目 原始文字') &&
    itemEditorOf(rows) === undefined && itemErrorOf(rows) === undefined &&
    !hasText(rows, '保存失败，请重试。') && !hasText(rows, 'A 日差一点写坏 B'),
    `date=${selectNamed(rows, '选择日期')?.props?.value} hasB=${hasText(rows, 'B 日条目 原始文字')} err=${itemErrorOf(rows) ? textOf(itemErrorOf(rows)) : 'none'}`)

  // A fresh editor on B is clean: B's own text, clean error slot, focus on its input.
  rows = await openItemEditor(rows, 'B 日条目')
  const bInputId = itemInputOf(rows)?.props?.id
  check('0.5.3 a new editor opened on B after the old rejection is clean and focused',
    itemInputOf(rows)?.props?.value === 'B 日条目 原始文字' && itemErrorOf(rows) === undefined &&
    activeId() === bInputId,
    `active=${activeId()} input=${bInputId} draft=${JSON.stringify(itemInputOf(rows)?.props?.value)} err=${itemErrorOf(rows) ? textOf(itemErrorOf(rows)) : 'none'}`)
  check('0.5.3 no lingering error text or toast pollutes B editor',
    !hasText(rows, '保存失败，请重试。') && !hasText(rows, 'A 日差一点写坏 B'))

  rows = await changeValue(itemInputOf(rows), 'B 日自己的新文字')
  const beforeSaveB = postBodies('report-edit').length
  rows = await press(itemActionOf(rows, 'save'))
  installFocusTargets(rows)
  flushFrames()
  check('0.5.3 saving B after the failed A attempt updates B only, leaving A untouched',
    postBodies('report-edit').length === beforeSaveB + 1 &&
    String(server.manualByDate[DAY_OLDER] ?? '').includes('- B 日自己的新文字\n') &&
    server.manualByDate[YESTERDAY] === undefined && hasText(rows, 'B 日自己的新文字') &&
    selectNamed(rows, '选择日期')?.props?.value === DAY_OLDER &&
    itemEditorOf(rows) === undefined)
}

async function refreshStaleTests() {
  baseline({ markdown: markdownForInline(YESTERDAY) })
  let rows = await renderTab()
  const returnId = itemEditBtn(rows, '重排了工具栏分组')?.props?.id
  const preOpen = rows
  rows = await openItemEditor(rows, '重排了工具栏分组')
  rows = await changeValue(itemInputOf(rows), '草稿不能覆盖新正文')
  const before = postBodies('report-edit').length

  // A manual/forced refresh returns fresh JSON and a new record object with the
  // same markdown. It must not silently discard the unsaved inline draft.
  server.markdown = markdownForInline(YESTERDAY)
  rows = await press(refreshBtnOf(rows))
  rows = await waitForRows((r) => refreshBtnOf(r)?.props?.disabled === false && itemEditorOf(r) !== undefined, 40)
  check('0.5.3 refresh with the same markdown source keeps the inline editor and its unsaved draft',
    itemEditorOf(rows) !== undefined && itemInputOf(rows)?.props?.value === '草稿不能覆盖新正文' &&
    itemErrorOf(rows) === undefined && postBodies('report-edit').length === before,
    `editor=${!!itemEditorOf(rows)} draft=${JSON.stringify(itemInputOf(rows)?.props?.value)} err=${itemErrorOf(rows) ? textOf(itemErrorOf(rows)) : 'none'}`)

  // Simulate another tab rebuilding this day while the pencil editor is open:
  // a new bullet is inserted before the edited one, so the old line numbers move.
  server.markdown = markdownForInline(YESTERDAY).replace('- 重排了工具栏分组\n', '- 刷新后的新前置条目\n- 重排了工具栏分组\n')
  rows = await press(refreshBtnOf(rows))
  rows = await waitForRows((r) => hasText(r, '刷新后的新前置条目') && refreshBtnOf(r)?.props?.disabled === false, 40)
  check('0.5.3 refresh lands rebuilt text while keeping the inline editor and its unsaved draft (no POST)',
    hasText(rows, '刷新后的新前置条目') && itemEditorOf(rows) !== undefined &&
    itemInputOf(rows)?.props?.value === '草稿不能覆盖新正文' && itemErrorOf(rows) === undefined &&
    postBodies('report-edit').length === before,
    `editor=${!!itemEditorOf(rows)} draft=${JSON.stringify(itemInputOf(rows)?.props?.value)} hasNew=${hasText(rows, '刷新后的新前置条目')} err=${itemErrorOf(rows) ? JSON.stringify(textOf(itemErrorOf(rows))) : 'none'} posts=${postBodies('report-edit').length - before}`)
  check('0.5.3 refresh leaves both the refreshed source and the server text untouched while the draft is unsaved',
    String(server.markdown).includes('- 刷新后的新前置条目\n- 重排了工具栏分组\n') &&
    server.manualMarkdown === null && hasText(rows, '重排了工具栏分组'))

  // The original line moved under the editor. Saving must hit the raw guard:
  // no POST, no overwrite of a different line, an explicit stale message, and
  // focus stays on the draft input.
  rows = await press(itemActionOf(rows, 'save'))
  check('0.5.3 stale raw after refresh refuses to POST and shows the stale-row message',
    postBodies('report-edit').length === before && itemEditorOf(rows) !== undefined &&
    itemErrorOf(rows) !== undefined && textOf(itemErrorOf(rows)) === STALE_MESSAGE &&
    itemInputOf(rows)?.props?.value === '草稿不能覆盖新正文' && server.manualMarkdown === null,
    `posts=${postBodies('report-edit').length - before} err=${itemErrorOf(rows) ? JSON.stringify(textOf(itemErrorOf(rows))) : 'none'}`)
  check('0.5.3 stale refusal focuses the inline input and leaves the refreshed source intact',
    activeId() === itemInputOf(rows)?.props?.id &&
    String(server.markdown).includes('- 刷新后的新前置条目\n- 重排了工具栏分组\n') &&
    !String(server.markdown).includes('草稿不能覆盖新正文'))
  check('0.5.3 stale refusal keeps the new first bullet intact in the UI',
    hasText(rows, '刷新后的新前置条目') && hasText(rows, '重排了工具栏分组') && hasText(rows, '这一条的内容已经变了，请取消后重新编辑。'),
    `new=${hasText(rows, '刷新后的新前置条目')} old=${hasText(rows, '重排了工具栏分组')} msg=${hasText(rows, '这一条的内容已经变了，请取消后重新编辑。')} texts=${textsOf(rows).filter((x) => x.includes('条目') || x.includes('内容') || x.includes('变了')).join('|').slice(0, 300)}`)

  // Escape cancels without writing. Re-register the pre-open rows so the
  // return-focus target includes the exact pencil that opened the editor.
  installFocusTargets(preOpen)
  const esc = await keyDown(itemInputOf(rows), 'Escape')
  rows = esc.rows
  flushFrames()
  check('0.5.3 Escape from a stale editor cancels without a POST and returns focus to a pencil',
    itemEditorOf(rows) === undefined && postBodies('report-edit').length === before &&
    activeId() === returnId &&
    rows.some((n) => n.props?.id === activeId() && n.props?.['data-report-edit-item'] === 'edit'),
    `active=${activeId()} returnId=${returnId}`)
  rows = await openItemEditor(rows, '刷新后的新前置条目')
  check('0.5.3 reopening after cancellation shows the refreshed source, not the discarded draft',
    itemInputOf(rows)?.props?.value === '刷新后的新前置条目' && itemEditorOf(rows) !== undefined &&
    !JSON.stringify(rows).includes('草稿不能覆盖新正文') && postBodies('report-edit').length === before)
}

async function quickAddTests() {
  baseline({ markdown: markdownForInline(YESTERDAY) })
  let rows = await renderTab()
  rows = await openItemEditor(rows, '第二条完成项')
  rows = await changeValue(itemInputOf(rows), '开菜单前的旧草稿')
  const addBtn = findButton(rows, '＋ 记一条')
  check('0.5.3 quick-add button is available beside an open inline editor', addBtn !== undefined)
  rows = await press(addBtn)
  check('0.5.3 opening ＋ 记一条 closes the inline editor and clears its draft before text moves',
    itemEditorOf(rows) === undefined && dialogOf(rows) !== undefined && !hasText(rows, '开菜单前的旧草稿') &&
    postBodies('report-edit').length === 0)

  const sheetTa = rows.find((n) => n.type === 'textarea' && String(n.props?.id ?? '').endsWith('-sheet-text'))
  rows = await changeValue(sheetTa, '提交一条新的手动录入')
  const entryPostsBefore = postBodies('entries').length
  rows = await press(findButton(rows, '记下来'))
  rows = await waitForRows((r) => dialogOf(r) === undefined && hasText(r, '提交一条新的手动录入'), 30)
  check('0.5.3 submitting the quick-add sheet writes only entries and leaves the discarded inline edit unposted',
    postBodies('entries').length === entryPostsBefore + 1 &&
    postBodies('report-edit').length === 0 &&
    itemEditorOf(rows) === undefined && hasText(rows, '提交一条新的手动录入') &&
    server.entries.some((e) => e.text === '提交一条新的手动录入'),
    `entries=${postBodies('entries').length} reportEdit=${postBodies('report-edit').length}`)
  check('0.5.3 old inline draft is not resurrected after quick-add submit',
    !hasText(rows, '开菜单前的旧草稿'))
}

await main()

async function main() {
  await summaryChromeTests()
  await markdownSuccessTests()
  await validationFailureTests()
  await busyLockTests()
  await rejectedOldDayTests()
  await refreshStaleTests()
  await quickAddTests()
  console.log(`\ninline-edit-053: ${okCount} ok / ${failures.length} FAIL`)
  if (failures.length > 0) {
    for (const failure of failures) console.log(`  - ${failure}`)
    process.exitCode = 1
  }
}
