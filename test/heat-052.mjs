/**
 * Independent 0.5.2 QA for the recording heatmap (owned by e-test).
 * The VM harness below is seeded from ui-050's proven renderer, with a
 * pin-able calendar clock and fresh heat-only scenarios.
 *
 * Run: node test/heat-052.mjs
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
  return {
    date: row.date,
    updatedAt: row.updatedAt ?? Date.now(),
    stats: { sessions: 0, turns: 0, filesChanged: 0, commits: 0, ...stats },
    pushes: server.pushes,
    ...(server.range ? { from: server.range.from, to: server.range.to } : {}),
    ...(server.manualMarkdown !== null && server.manualMarkdown !== undefined ? { manualMarkdown: server.manualMarkdown } : {}),
    markdown: server.manualMarkdown ?? (typeof server.markdown === 'function' ? server.markdown(row.date) : (server.markdown ?? markdownFor(row.date))),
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
        if (server.reportEditFails) return reply(500, { ok: false, code: 'save-failed' })
        if (payload?.reset === true) server.manualMarkdown = null
        else if (typeof payload?.markdown === 'string') server.manualMarkdown = payload.markdown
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

// ───────────────────────── 0.5.2 independent heat assertions ─────────────────────────
// Everything below is written by e-test from the public heat contract and the
// actual rendered DOM, not from e-ui's assertions in test/client.mjs.

const pad2 = (n) => String(n).padStart(2, '0')
const plusDay = (key, delta) => {
  const [y, m, d] = key.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`
}
const mondayOfKey = (key) => {
  const [y, m, d] = key.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return plusDay(key, -((dt.getUTCDay() + 6) % 7))
}
const heatRow = (date, sessions = 0, commits = 0) => ({
  date, status: 'ready', updatedAt: 1700000000000, stats: { sessions, commits, turns: 0, filesChanged: 0 },
})
const wholeYearMonths = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
const heatSection = (rows, variant) => rowsByClass(rows, `dsh-dr-heat-${variant}`)[0]
const heatPart = (rows, variant, cls) => flatten(heatSection(rows, variant)).filter((n) => classesOf(n).includes(cls))
const heatMetaOf = (rows, variant) => textOf(heatPart(rows, variant, 'dsh-dr-heatmeta')[0])
const heatSumOf = (rows, variant) => textOf(heatPart(rows, variant, 'dsh-dr-heatsum')[0])
const heatMonthNodes = (rows, variant) => heatPart(rows, variant, 'dsh-dr-heatmonth')
const heatMonthInfo = (rows, variant) => heatMonthNodes(rows, variant).map((n) => ({
  text: textOf(n), col: String(n.props?.style?.gridColumn ?? ''), key: n.props?.key,
}))
const cellOf = (cells, date) => cells.find((n) => n.props?.['data-date'] === date)
const cellClasses = (cell) => classesOf(cell)
const cellsOfVariant = (rows, variant) => heatCellsOf(rowsByClass(rows, `dsh-dr-heatgrid`)[variant === 'narrow' ? 0 : 1])
const checkDates = (label, cells, start, count) => {
  const dates = cells.map((n) => n.props?.['data-date'])
  let mismatch = -1
  for (let i = 0; i < count; i += 1) {
    if (dates[i] !== plusDay(start, i)) { mismatch = i; break }
  }
  const ok = dates.length === count && mismatch === -1
  check(label, ok, `len=${dates.length} first=${dates[0]} last=${dates[dates.length - 1]} mismatch=${mismatch} expectedStart=${start} expectedCount=${count}`)
}

/** Like renderTab, but keeps the very first paint before any effect ran. */
async function firstPaintThenSettle() {
  React.resetCells()
  React.reset()
  React.effects.length = 0
  const tab = slotRegs.find((r) => r.spec.name === 'sidebar.right.pane.tab')
  const props = tab.spec.inject('session-123')
  const first = flatten(tab.component(props))
  let rows = first
  for (let pass = 0; pass < 4; pass += 1) {
    for (const runEffect of React.effects.splice(0)) runEffect()
    await sleep(30)
    React.reset()
    rows = flatten(tab.component(props))
  }
  return { first, settled: rows }
}

function installFocusTargets(rows) {
  focusables.clear()
  for (const node of buttonsOf(rows)) {
    const id = node.props?.id
    if (typeof id !== 'string' || id.length === 0) continue
    const element = { id }
    element.focus = () => {
      sandbox.document.activeElement = element
      focused.push(id)
    }
    focusables.set(id, element)
  }
}
const keyEvent = (key) => {
  const event = { key, prevented: false, preventDefault() { this.prevented = true } }
  return event
}
function keyAccepted(label, rows, variant, fromDate, key, targetDate) {
  const cells = cellsOfVariant(rows, variant)
  const from = cellOf(cells, fromDate)
  const target = cellOf(cells, targetDate)
  const before = focused.length
  sandbox.document.activeElement = null
  const event = keyEvent(key)
  from?.props?.onKeyDown?.(event)
  check(label,
    event.prevented === true && focused.length === before + 1 &&
      focused[before] === target?.props?.id && sandbox.document.activeElement?.id === target?.props?.id &&
      typeof target?.props?.onClick === 'function',
    `from=${fromDate} key=${key} prevented=${event.prevented} got=${focused.slice(before).join(',')} want=${target?.props?.id}`)
}
function keyRejected(label, rows, variant, fromDate, key) {
  const cells = cellsOfVariant(rows, variant)
  const from = cellOf(cells, fromDate)
  const before = focused.length
  const event = keyEvent(key)
  from?.props?.onKeyDown?.(event)
  check(label, event.prevented === false && focused.length === before, `from=${fromDate} key=${key} prevented=${event.prevented} extraFocus=${focused.length - before}`)
}

console.log('\n0.5.2 heat: first paint with no selected date (P2 candidate ②)')
{
  pinClock(2027, 1, 2)
  baseline()
  const { first, settled } = await firstPaintThenSettle()
  const firstWide = heatSection(first, 'wide')
  const firstWideCells = heatCellsOf(heatGrids(first)[1])
  const firstWideMonths = heatMonthNodes(first, 'wide').map(textOf)
  check('first paint with date="" still labels the wide card as 2027 年', heatMetaOf(first, 'wide') === '2027 年', `meta=${JSON.stringify(heatMetaOf(first, 'wide'))}`)
  check('first paint builds the natural 2027 year (53 week columns), not an empty-year grid',
    firstWide !== undefined && String(heatGrids(first)[1]?.props?.style?.gridTemplateColumns ?? '') === 'repeat(53, minmax(0, 1fr))',
    String(heatGrids(first)[1]?.props?.style?.gridTemplateColumns ?? ''))
  checkDates('first paint wide cells cover the real 2027 grid from Monday 2026-12-28', firstWideCells, '2026-12-28', 371)
  check('first paint wide months are the real twelve months, never a year of 1月-only fallback labels',
    JSON.stringify(firstWideMonths) === JSON.stringify(wholeYearMonths), firstWideMonths.join(','))
  check('after effects settle the picker date falls back to today', selectNamed(settled, '选择日期')?.props?.value === '2027-01-02', String(selectNamed(settled, '选择日期')?.props?.value))
  fakeNow = null
}

console.log('\n0.5.2 heat: rolling 27 weeks across New Year, natural-year 2027, and roving keyboard')
{
  const today = '2027-01-02'
  pinClock(2027, 1, 2)
  baseline()
  server.reports = [
    heatRow('2026-06-01', 5, 5), // before the rolling window: must not count
    heatRow('2025-12-31', 2, 0), // neither window: must not count
    heatRow('2026-12-30', 1, 0),
    heatRow('2026-12-31', 1, 0),
    heatRow('2027-01-01', 1, 0),
    heatRow('2027-01-02', 1, 0),
    heatRow('2027-01-03', 9, 9), // future: excluded
    heatRow('2027-01-09', 9, 9), // future: excluded
  ]
  let rows = await renderTab()
  const narrowCells = cellsOfVariant(rows, 'narrow')
  const wideCells = cellsOfVariant(rows, 'wide')
  const monday = mondayOfKey(today)
  const narrowStart = plusDay(monday, -26 * 7)

  check('narrow summary counts the four New-Year days and a streak of four', heatSumOf(rows, 'narrow') === '已记录 4 天 · 最长连续 4 天', heatSumOf(rows, 'narrow'))
  check('narrow meta names the rolling range 2026–2027', heatMetaOf(rows, 'narrow') === '近 27 周 · 2026–2027', heatMetaOf(rows, 'narrow'))
  check('wide 2027 counts only 1/1 and 1/2 of that streak', heatSumOf(rows, 'wide') === '已记录 2 天 · 最长连续 2 天', heatSumOf(rows, 'wide'))
  check('wide meta names the selected natural year 2027', heatMetaOf(rows, 'wide') === '2027 年', heatMetaOf(rows, 'wide'))
  checkDates('narrow grid is 27 Monday-start weeks from 2026-06-29 through 2027-01-03 (today week included, future Sunday visible)', narrowCells, narrowStart, 27 * 7)
  checkDates('wide 2027 is 53 Monday-start weeks from 2026-12-28 through 2028-01-02', wideCells, '2026-12-28', 53 * 7)
  check('grid accessible labels mirror their summaries', heatGrids(rows)[0]?.props?.['aria-label'] === heatSumOf(rows, 'narrow') && heatGrids(rows)[1]?.props?.['aria-label'] === heatSumOf(rows, 'wide'))
  check('grid column templates are 27 and 53 weeks', String(heatGrids(rows)[0]?.props?.style?.gridTemplateColumns ?? '') === 'repeat(27, minmax(0, 1fr))' && String(heatGrids(rows)[1]?.props?.style?.gridTemplateColumns ?? '') === 'repeat(53, minmax(0, 1fr))')

  const narrowMonths = heatMonthInfo(rows, 'narrow')
  const wideMonths = heatMonthInfo(rows, 'wide')
  const narrowCols = narrowMonths.map((m) => m.col)
  const narrowKeys = narrowMonths.map((m) => String(m.key))
  check('narrow cross-year month labels keep only one label for the opening 6月/7月 column (P2 candidate ①)',
    narrowMonths[0]?.text === '6月' && !narrowMonths.some((m) => m.text === '7月') && narrowMonths.every((m) => ['6月', '8月', '9月', '10月', '11月', '12月', '1月'].includes(m.text)),
    narrowMonths.map((m) => `${m.text}@${m.col}#${m.key}`).join(' / '))
  check('narrow month columns are unique and increase; keys are unique', new Set(narrowCols).size === narrowCols.length && new Set(narrowKeys).size === narrowKeys.length && narrowCols.every((c, i) => i === 0 || Number(c) > Number(narrowCols[i - 1])) && narrowCols[0] === '1' && narrowCols[narrowCols.length - 1] === '27', narrowMonths.map((m) => `${m.text}@${m.col}#${m.key}`).join(' / '))
  check('wide 2027 month labels are Jan..Dec in order with unique columns and keys',
    JSON.stringify(wideMonths.map((m) => m.text)) === JSON.stringify(wholeYearMonths) && new Set(wideMonths.map((m) => m.col)).size === 12 && new Set(wideMonths.map((m) => String(m.key))).size === 12,
    wideMonths.map((m) => `${m.text}@${m.col}#${m.key}`).join(' / '))

  const narrowToday = cellOf(narrowCells, today)
  check('narrow today is one real button that is both is-today and is-selected, with the only tab stop and aria-current',
    narrowToday?.type === 'button' && cellClasses(narrowToday).includes('is-today') && cellClasses(narrowToday).includes('is-selected') &&
      narrowToday?.props?.tabIndex === 0 && narrowToday?.props?.['aria-current'] === 'date' &&
      narrowCells.filter((c) => c.props?.tabIndex === 0).length === 1,
    `${narrowToday?.type} ${cellClasses(narrowToday).join(' ')} tab=${narrowToday?.props?.tabIndex}`)
  check('narrow today shows the active-day tooltip and matching aria-label',
    narrowToday?.props?.title === '2027-01-02 · 会话 1 · 提交 0 · 点击查看这一天' && narrowToday?.props?.['aria-label'] === '2027-01-02 · 会话 1 · 提交 0',
    `${narrowToday?.props?.title} / ${narrowToday?.props?.['aria-label']}`)
  const activeRecorded = cellOf(narrowCells, '2026-12-31')
  check('a recorded active day shows session/commit counts and is not marked as an idle recorded day',
    activeRecorded?.props?.title === '2026-12-31 · 会话 1 · 提交 0 · 点击查看这一天' && !cellClasses(activeRecorded).includes('is-recorded') && activeRecorded?.props?.['data-level'] === '1',
    `${activeRecorded?.props?.title} / ${cellClasses(activeRecorded).join(' ')}`)
  const unrecorded = cellOf(narrowCells, '2026-12-29')
  check('an unrecorded day is a button that says 没有记录 and has no is-recorded class',
    unrecorded?.type === 'button' && unrecorded?.props?.title === '2026-12-29 · 没有记录 · 点击查看这一天' && unrecorded?.props?.['aria-label'] === '2026-12-29 · 没有记录' && !cellClasses(unrecorded).includes('is-recorded'),
    `${unrecorded?.props?.title} / ${cellClasses(unrecorded).join(' ')}`)

  const future = cellOf(narrowCells, '2027-01-03')
  check('the future Sunday is a non-clickable inert span with the 尚未到来 tooltip',
    future?.type === 'span' && cellClasses(future).includes('is-future') && !cellClasses(future).includes('is-outyear') &&
      future?.props?.onClick === undefined && future?.props?.tabIndex === undefined && future?.props?.title === '2027-01-03 · 尚未到来' && future?.props?.['aria-label'] === '2027-01-03 · 尚未到来',
    `${future?.type} ${cellClasses(future).join(' ')} title=${future?.props?.title}`)
  const outNarrow = cellOf(narrowCells, '2026-06-01')
  check('narrow has no cell for the report before its window and the excluded report is not counted', outNarrow === undefined && !heatSumOf(rows, 'narrow').includes('5 天'), String(outNarrow))

  const wideToday = cellOf(wideCells, today)
  const wideOut = cellOf(wideCells, '2026-12-31')
  const wideOutFuture = cellOf(wideCells, '2028-01-01')
  const wideJan1 = cellOf(wideCells, '2027-01-01')
  check('wide 2027 today is is-today/is-selected with the sole tab stop and aria-current', wideToday?.props?.tabIndex === 0 && wideToday?.props?.['aria-current'] === 'date' && wideCells.filter((c) => c.props?.tabIndex === 0).length === 1, `tab=${wideToday?.props?.tabIndex}`)
  check('wide 2027 Jan 1 is a real past button with counts and no selected state', wideJan1?.type === 'button' && !cellClasses(wideJan1).includes('is-selected') && wideJan1?.props?.['aria-current'] === undefined && wideJan1?.props?.title === '2027-01-01 · 会话 1 · 提交 0 · 点击查看这一天', `${wideJan1?.type} ${wideJan1?.props?.title}`)
  check('wide 2027 paints 2026-12-31 (a report outside the natural year) as an inert out-of-year placeholder, not a button with counts',
    wideOut?.type === 'span' && cellClasses(wideOut).includes('is-outyear') && cellClasses(wideOut).includes('is-future') === false &&
      wideOut?.props?.['aria-hidden'] === 'true' && wideOut?.props?.title === undefined && wideOut?.props?.['aria-label'] === undefined &&
      wideOut?.props?.onClick === undefined && wideOut?.props?.tabIndex === undefined && wideOut?.props?.['data-level'] === undefined,
    `${wideOut?.type} ${cellClasses(wideOut).join(' ')} title=${wideOut?.props?.title} level=${wideOut?.props?.['data-level']}`)
  check('future-and-out-of-year 2028 spill is out-of-year inert only, never clickable', wideOutFuture?.type === 'span' && cellClasses(wideOutFuture).includes('is-outyear') && wideOutFuture?.props?.onClick === undefined, `${wideOutFuture?.type} ${cellClasses(wideOutFuture).join(' ')}`)

  // Keyboard: real DOM semantics of the roving grid, including focus targets.
  installFocusTargets(rows)
  keyAccepted('narrow ArrowUp from today moves focus to Jan 1', rows, 'narrow', today, 'ArrowUp', '2027-01-01')
  keyAccepted('narrow ArrowLeft from today moves focus to Dec 26', rows, 'narrow', today, 'ArrowLeft', '2026-12-26')
  keyRejected('narrow ArrowDown from today refuses the future Jan 3', rows, 'narrow', today, 'ArrowDown')
  keyRejected('narrow ArrowRight from today refuses beyond the grid', rows, 'narrow', today, 'ArrowRight')
  keyRejected('narrow ArrowLeft at the first cell is refused', rows, 'narrow', narrowStart, 'ArrowLeft')
  keyAccepted('wide 2027 ArrowUp from today moves focus to Jan 1', rows, 'wide', today, 'ArrowUp', '2027-01-01')
  keyRejected('wide 2027 ArrowRight from today refuses next-week future Jan 9', rows, 'wide', today, 'ArrowRight')
  keyRejected('wide 2027 ArrowDown from today refuses future Jan 3', rows, 'wide', today, 'ArrowDown')
  keyRejected('wide 2027 ArrowLeft from the first row is refused', rows, 'wide', today, 'ArrowLeft')
  check('rejected arrow keys leave the still-focused target visually on the last accepted cell and mutate nothing', sandbox.document.activeElement?.id === cellOf(wideCells, '2027-01-01')?.props?.id, String(sandbox.document.activeElement?.id))

  // Clicking a day moves the selection and redraws the natural-year card.
  cellOf(narrowCells, '2026-12-31')?.props?.onClick?.()
  await sleep(30)
  rows = await rerender({ passes: 4 })
  let nextNarrow = cellsOfVariant(rows, 'narrow')
  let nextWide = cellsOfVariant(rows, 'wide')
  check('clicking 2026-12-31 moves the date picker to that day', selectNamed(rows, '选择日期')?.props?.value === '2026-12-31', String(selectNamed(rows, '选择日期')?.props?.value))
  const selectedDec31 = cellOf(nextNarrow, '2026-12-31')
  const todayAfter = cellOf(nextNarrow, today)
  check('after the click Dec 31 owns is-selected/aria-current/tabIndex=0 while today only keeps is-today',
    selectedDec31?.props?.tabIndex === 0 && selectedDec31?.props?.['aria-current'] === 'date' && cellClasses(selectedDec31).includes('is-selected') &&
      todayAfter?.props?.tabIndex === -1 && todayAfter?.props?.['aria-current'] === undefined && cellClasses(todayAfter).includes('is-today') &&
      !cellClasses(todayAfter).includes('is-selected') && nextNarrow.filter((c) => c.props?.tabIndex === 0).length === 1,
    `selectedTab=${selectedDec31?.props?.tabIndex} todayClasses=${cellClasses(todayAfter).join(' ')}`)
  check('narrow summary is unchanged by selecting another day in the same rolling window', heatSumOf(rows, 'narrow') === '已记录 4 天 · 最长连续 4 天', heatSumOf(rows, 'narrow'))
  check('choosing 2026-12-31 redraws the wide card as natural year 2026 with 53 weeks from 2025-12-29', heatMetaOf(rows, 'wide') === '2026 年' && String(heatGrids(rows)[1]?.props?.style?.gridTemplateColumns ?? '') === 'repeat(53, minmax(0, 1fr))', heatMetaOf(rows, 'wide'))
  checkDates('wide 2026 starts on Monday 2025-12-29 and ends 2027-01-03', nextWide, '2025-12-29', 371)
  check('wide 2026 summary counts its own natural-year reports only (3 days: 2026-06-01, 12-30, 12-31; best streak 2; not 2027)', heatSumOf(rows, 'wide') === '已记录 3 天 · 最长连续 2 天', heatSumOf(rows, 'wide'))
  check('wide 2026 month labels are the full Jan..Dec with unique cols/keys', JSON.stringify(heatMonthInfo(rows, 'wide').map((m) => m.text)) === JSON.stringify(wholeYearMonths) && new Set(heatMonthInfo(rows, 'wide').map((m) => m.col)).size === 12, heatMonthInfo(rows, 'wide').map((m) => m.text).join(','))
  const wideSel2026 = cellOf(nextWide, '2026-12-31')
  const wideTodayOut = cellOf(nextWide, '2027-01-02')
  check('wide 2026 selected day gets the only tab stop and aria-current', wideSel2026?.props?.tabIndex === 0 && wideSel2026?.props?.['aria-current'] === 'date' && nextWide.filter((c) => c.props?.tabIndex === 0).length === 1, `tab=${wideSel2026?.props?.tabIndex}`)
  check('today in 2027 is an out-of-year placeholder in the wide 2026 grid (no today ring, no tab stop, no aria-current)',
    wideTodayOut?.type === 'span' && cellClasses(wideTodayOut).includes('is-outyear') && !cellClasses(wideTodayOut).includes('is-today') && wideTodayOut?.props?.tabIndex === undefined && wideTodayOut?.props?.['aria-current'] === undefined,
    `${wideTodayOut?.type} ${cellClasses(wideTodayOut).join(' ')} tab=${wideTodayOut?.props?.tabIndex}`)

  // Switch the selected day to 2025-12-31 while "today" remains 2027-01-02.
  // The date input is the public control a user would use for a distant day.
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: '2025-12-31' } })
  await sleep(30)
  rows = await rerender({ passes: 4 })
  const wide2025 = cellsOfVariant(rows, 'wide')
  check('selecting 2025-12-31 shows the 2025 natural year, 53 weeks from Monday 2024-12-30', heatMetaOf(rows, 'wide') === '2025 年' && String(heatGrids(rows)[1]?.props?.style?.gridTemplateColumns ?? '') === 'repeat(53, minmax(0, 1fr))', `${heatMetaOf(rows, 'wide')} ${String(heatGrids(rows)[1]?.props?.style?.gridTemplateColumns ?? '')}`)
  checkDates('wide 2025 covers Monday 2024-12-30 through 2026-01-04', wide2025, '2024-12-30', 371)
  check('wide 2025 labels all twelve months and counts only its one 2025 report', JSON.stringify(heatMonthInfo(rows, 'wide').map((m) => m.text)) === JSON.stringify(wholeYearMonths) && heatSumOf(rows, 'wide') === '已记录 1 天 · 最长连续 1 天', `${heatMonthInfo(rows, 'wide').map((m) => m.text).join(',')} / ${heatSumOf(rows, 'wide')}`)
  const sel2025 = cellOf(wide2025, '2025-12-31')
  check('2025-12-31 is a real selected button with the sole tab stop/aria-current and no is-today anywhere in the past-year wide grid',
    sel2025?.type === 'button' && cellClasses(sel2025).includes('is-selected') && sel2025?.props?.tabIndex === 0 && sel2025?.props?.['aria-current'] === 'date' &&
      wide2025.filter((c) => c.props?.tabIndex === 0).length === 1 && wide2025.filter((c) => cellClasses(c).includes('is-today')).length === 0,
    `${sel2025?.type} tab=${sel2025?.props?.tabIndex} todayCount=${wide2025.filter((c) => cellClasses(c).includes('is-today')).length}`)
  check('wide 2025 leading/trailing days outside 2025 are inert out-of-year spans',
    ['2024-12-30', '2025-01-01', '2026-01-01', '2026-01-04'].every((key) => {
      const cell = cellOf(wide2025, key)
      return key === '2025-01-01'
        ? cell?.type === 'button' && !cellClasses(cell).includes('is-outyear')
        : cell?.type === 'span' && cellClasses(cell).includes('is-outyear') && cell?.props?.['aria-hidden'] === 'true' && cell?.props?.onClick === undefined
    }),
    ['2024-12-30', '2025-01-01', '2026-01-01', '2026-01-04'].map((key) => `${key}:${cellOf(wide2025, key)?.type}:${cellClasses(cellOf(wide2025, key)).join('+')}`).join(' | '))
  check('narrow keeps today’s rolling window while 2025 is selected', heatSumOf(rows, 'narrow') === '已记录 4 天 · 最长连续 4 天' && heatMetaOf(rows, 'narrow') === '近 27 周 · 2026–2027', `${heatSumOf(rows, 'narrow')} / ${heatMetaOf(rows, 'narrow')}`)
  installFocusTargets(rows)
  keyRejected('wide 2025 ArrowDown from Dec 31 refuses out-of-year Jan 1 2026', rows, 'wide', '2025-12-31', 'ArrowDown')
  keyAccepted('wide 2025 ArrowUp from Dec 31 reaches Dec 30', rows, 'wide', '2025-12-31', 'ArrowUp', '2025-12-30')
  keyAccepted('wide 2025 ArrowLeft from Dec 31 reaches Dec 24', rows, 'wide', '2025-12-31', 'ArrowLeft', '2025-12-24')
  keyRejected('wide 2025 ArrowRight from Dec 31 refuses beyond the grid', rows, 'wide', '2025-12-31', 'ArrowRight')
  fakeNow = null
}

console.log('\n0.5.2 heat: idle recorded days, today ring vs selected ring, and level buckets')
{
  pinClock(2026, 5, 14)
  baseline()
  server.reports = [
    heatRow('2024-12-31', 9, 9), // outside every visible window
    heatRow('2025-12-31', 2, 0), // narrow only; wide 2026 shows it as out-of-year
    heatRow('2026-05-11', 0, 0),
    heatRow('2026-05-12', 0, 0),
    heatRow('2026-05-13', 3, 1),
    heatRow('2026-05-14', 0, 0), // today, selected, zero activity
    heatRow('2026-05-15', 7, 7), // future, excluded
  ]
  let rows = await renderTab()
  let narrowCells = cellsOfVariant(rows, 'narrow')
  let wideCells = cellsOfVariant(rows, 'wide')
  check('narrow summary counts the prior-year day plus four May days with best streak four', heatSumOf(rows, 'narrow') === '已记录 5 天 · 最长连续 4 天', heatSumOf(rows, 'narrow'))
  check('wide 2026 counts May 11–14 only — not the 2025 report, not the future one', heatSumOf(rows, 'wide') === '已记录 4 天 · 最长连续 4 天', heatSumOf(rows, 'wide'))
  checkDates('narrow grid begins on Monday 26 weeks before today’s week and ends with its Sunday', narrowCells, plusDay(mondayOfKey('2026-05-14'), -26 * 7), 189)

  const quiet = cellOf(narrowCells, '2026-05-11')
  const quietTip = '2026-05-11 · 已记录 · 当天没有活动'
  check('a zero-activity recorded day stays level 0 but is visibly distinct with is-recorded', quiet?.props?.['data-level'] === '0' && cellClasses(quiet).includes('is-recorded') && quiet?.type === 'button', `${quiet?.props?.['data-level']} ${cellClasses(quiet).join(' ')}`)
  check('its tooltip explains recorded-with-no-activity and ends with the click hint; aria-label is the same tip', quiet?.props?.title === `${quietTip} · 点击查看这一天` && quiet?.props?.['aria-label'] === quietTip, `${quiet?.props?.title} / ${quiet?.props?.['aria-label']}`)
  const todayCell = cellOf(narrowCells, '2026-05-14')
  check('today here is idle-recorded too: is-recorded + is-today + is-selected coexist and it owns the tab stop', todayCell?.props?.['data-level'] === '0' && ['is-recorded', 'is-today', 'is-selected'].every((c) => cellClasses(todayCell).includes(c)) && todayCell?.props?.tabIndex === 0 && todayCell?.props?.['aria-current'] === 'date', cellClasses(todayCell).join(' '))
  const active = cellOf(narrowCells, '2026-05-13')
  check('a day with 3 sessions + 1 commit is level 2, shows both counts, and is not idle-recorded', active?.props?.['data-level'] === '2' && active?.props?.title === '2026-05-13 · 会话 3 · 提交 1 · 点击查看这一天' && !cellClasses(active).includes('is-recorded'), `${active?.props?.['data-level']} ${active?.props?.title}`)
  const notRecorded = cellOf(narrowCells, '2026-05-10')
  check('the adjacent unrecorded Sunday is a button that does not claim to be recorded', notRecorded?.type === 'button' && !cellClasses(notRecorded).includes('is-recorded') && notRecorded?.props?.['data-level'] === '0' && notRecorded?.props?.title === '2026-05-10 · 没有记录 · 点击查看这一天', `${notRecorded?.props?.title} ${cellClasses(notRecorded).join(' ')}`)
  const priorYearNarrow = cellOf(narrowCells, '2025-12-31')
  const priorYearWide = cellOf(wideCells, '2025-12-31')
  check('the prior-year report is a real narrow button but an inert out-of-year wide placeholder', priorYearNarrow?.type === 'button' && priorYearNarrow?.props?.['data-level'] === '1' && priorYearWide?.type === 'span' && cellClasses(priorYearWide).includes('is-outyear') && priorYearWide?.props?.onClick === undefined, `${priorYearNarrow?.type}/${priorYearWide?.type}`)
  check('wide 2026 recorded-cell presentation includes the three idle days but not active May 13', ['2026-05-11', '2026-05-12', '2026-05-14'].every((key) => cellClasses(cellOf(wideCells, key)).includes('is-recorded')) && !cellClasses(cellOf(wideCells, '2026-05-13')).includes('is-recorded'), ['2026-05-11', '2026-05-12', '2026-05-13', '2026-05-14'].map((key) => `${key}:${cellClasses(cellOf(wideCells, key)).includes('is-recorded')}`).join(' '))
  fakeNow = null
}

console.log('\n0.5.2 heat: all five level buckets (score = sessions + commits)')
{
  pinClock(2026, 5, 14)
  baseline()
  server.reports = [
    heatRow('2026-05-01', 0, 0),
    heatRow('2026-05-02', 2, 0),
    heatRow('2026-05-03', 3, 0),
    heatRow('2026-05-04', 6, 0),
    heatRow('2026-05-05', 10, 0),
    heatRow('2026-05-06', 0, 0),
    heatRow('2026-05-07', 1, 0),
  ]
  const rows = await renderTab()
  const cells = cellsOfVariant(rows, 'narrow')
  const expectedLevels = [['2026-05-01', '0', true], ['2026-05-02', '1', false], ['2026-05-03', '2', false], ['2026-05-04', '3', false], ['2026-05-05', '4', false], ['2026-05-06', '0', true], ['2026-05-07', '1', false]]
  check('level buckets: score 0→data-level 0, 2→1, 3→2, 6→3, 10→4 (boundaries included)',
    expectedLevels.every(([key, level]) => cellOf(cells, key)?.props?.['data-level'] === level),
    expectedLevels.map(([key, level]) => `${key}:${cellOf(cells, key)?.props?.['data-level']}(want ${level})`).join(' '))
  check('only zero-activity recorded days carry is-recorded, across both zero buckets',
    expectedLevels.every(([key, , idle]) => cellClasses(cellOf(cells, key)).includes('is-recorded') === idle),
    expectedLevels.map(([key, , idle]) => `${key}:${cellClasses(cellOf(cells, key)).includes('is-recorded')}`).join(' '))
  check('seven consecutive recorded days set both summaries to 已记录 7 天 · 最长连续 7 天', heatSumOf(rows, 'narrow') === '已记录 7 天 · 最长连续 7 天' && heatSumOf(rows, 'wide') === '已记录 7 天 · 最长连续 7 天', `${heatSumOf(rows, 'narrow')} / ${heatSumOf(rows, 'wide')}`)
  fakeNow = null
}

console.log('\n0.5.2 heat: month collision example today=2026-01-26')
{
  pinClock(2026, 1, 26)
  baseline()
  server.reports = [heatRow('2026-01-26', 2, 0)]
  const rows = await renderTab()
  const months = heatMonthInfo(rows, 'narrow')
  const cols = months.map((m) => m.col)
  const keys = months.map((m) => String(m.key))
  check('narrow opening 7月 is kept, the same-column 8月 label is dropped, later months remain through 1月',
    months[0]?.text === '7月' && !months.some((m) => m.text === '8月') && ['9月', '10月', '11月', '12月', '1月'].every((t) => months.some((m) => m.text === t) && months.filter((m) => m.text === t).length === 1),
    months.map((m) => `${m.text}@${m.col}#${m.key}`).join(' / '))
  check('no two narrow month labels share a column or React key', new Set(cols).size === cols.length && new Set(keys).size === keys.length && cols.every((c, i) => i === 0 || Number(c) > Number(cols[i - 1])), months.map((m) => `${m.text}@${m.col}#${m.key}`).join(' / '))
  const todayCell = cellOf(cellsOfVariant(rows, 'narrow'), '2026-01-26')
  check('the selected/today cell stays a single tab stop and the 7月 column is not duplicated in the DOM', todayCell?.props?.tabIndex === 0 && heatMonthNodes(rows, 'narrow').length === months.length && months.filter((m) => m.col === '1').length === 1, `tab=${todayCell?.props?.tabIndex} col1=${months.filter((m) => m.col === '1').length}`)
  fakeNow = null
}

console.log('\n0.5.2 heat: leap-year 2012 needs 54 columns so 12-31 is never dropped')
{
  pinClock(2012, 12, 31)
  baseline()
  server.reports = [heatRow('2012-02-29', 1, 0)]
  const rows = await renderTab()
  const wide = cellsOfVariant(rows, 'wide')
  check('wide 2012 uses 54 columns / 378 cells starting Monday 2011-12-26 (leap year begins on Sunday)', String(heatGrids(rows)[1]?.props?.style?.gridTemplateColumns ?? '') === 'repeat(54, minmax(0, 1fr))' && wide.length === 378 && wide[0]?.props?.['data-date'] === '2011-12-26', `${String(heatGrids(rows)[1]?.props?.style?.gridTemplateColumns ?? '')} n=${wide.length} first=${wide[0]?.props?.['data-date']}`)
  check('wide 2012 includes every own day through 2012-12-31 and labels all twelve months', cellOf(wide, '2012-01-01')?.type === 'button' && cellOf(wide, '2012-12-31')?.type === 'button' && cellOf(wide, '2012-12-31')?.props?.tabIndex === 0 && cellOf(wide, '2012-12-31')?.props?.['aria-current'] === 'date' && JSON.stringify(heatMonthInfo(rows, 'wide').map((m) => m.text)) === JSON.stringify(wholeYearMonths) && heatSumOf(rows, 'wide') === '已记录 1 天 · 最长连续 1 天', `last=${cellOf(wide, '2012-12-31')?.type} ${heatMonthInfo(rows, 'wide').map((m) => m.text).join(',')} / ${heatSumOf(rows, 'wide')}`)
  check('wide 2012 inert filler before Jan 1 and after Dec 31 stays out-of-year', cellOf(wide, '2011-12-26')?.type === 'span' && cellClasses(cellOf(wide, '2011-12-26')).includes('is-outyear') && cellOf(wide, '2013-01-01')?.type === 'span' && cellClasses(cellOf(wide, '2013-01-01')).includes('is-outyear'), `${cellOf(wide, '2011-12-26')?.type}/${cellOf(wide, '2013-01-01')?.type}`)
  fakeNow = null
}

console.log(`\nheat-052: ${okCount} ok / ${failures.length} FAIL`)
if (failures.length > 0) {
  for (const failure of failures) console.log(`  FAILED: ${failure}`)
  process.exitCode = 1
}
