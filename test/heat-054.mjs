/**
 * Independent 0.5.4 QA for the recording heatmap (owned by e-test).
 * The VM harness below is seeded from ui-050's proven renderer, with a
 * pin-able calendar clock and fresh heat-only scenarios.
 *
 * Run: node test/heat-054.mjs (when Chrome is available it also runs
 * test/heat-054-browser.mjs for the geometry that a VM cannot measure).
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

// ───────────────────────── 0.5.4 independent heat assertions (e-test) ─────────────────────────
// The product now shows the whole natural year of the selected day:
// - one 53/54-column year in the wide layout;
// - two stacked bands in the narrow layout (typically Jan–Jun, Jul–Dec),
//   together covering the very same year grid, never 27 rolling weeks.
// These assertions drive the rendered VM tree; real-browser geometry is in
// test/preview/heat-054.mjs / the preview audit (outside this file).

const heatGridList = (rows, variant) => flatten(heatSection(rows, variant)).filter((n) => classesOf(n).includes('dsh-dr-heatgrid'))
const heatBands = (rows, variant) => flatten(heatSection(rows, variant)).filter((n) => classesOf(n).includes('dsh-dr-heatband'))
const allHeatCells = (rows, variant) => flatten(heatSection(rows, variant)).filter((n) => classesOf(n).includes('dsh-dr-hm'))
const heatMonthNodesAll = (rows, variant) => flatten(heatSection(rows, variant)).filter((n) => classesOf(n).includes('dsh-dr-heatmonth'))
const isHeatButton = (cell) => cell?.type === 'button'
const isFutureSpan = (cell) => cell?.type === 'span' && cellClasses(cell).includes('is-future')
const isOutSpan = (cell) => cell?.type === 'span' && cellClasses(cell).includes('is-outyear')
const monthTexts = (rows, variant) => heatMonthNodesAll(rows, variant).map((n) => textOf(n))
const gridColumns = (grid) => String(grid?.props?.style?.gridTemplateColumns ?? '')
const heatWeekTotal = (rows, variant) => heatGridList(rows, variant).reduce((sum, g) => sum + Number(g.props?.['data-heat-weeks'] ?? 0), 0)
const parseMonthSpan = (node) => {
  const raw = String(node.props?.style?.gridColumn ?? '')
  const m = /^(\d+)\s*\/\s*span\s+(\d+)$/.exec(raw)
  return m ? { col: Number(m[1]), span: Number(m[2]) } : null
}
const firstHeatButtonDate = (rows, variant) => {
  const b = allHeatCells(rows, variant).find(isHeatButton)
  return b?.props?.['data-date']
}
const tabStops = (rows, variant) => allHeatCells(rows, variant).filter((n) => isHeatButton(n) && n.props?.tabIndex === 0).map((n) => n.props?.['data-date'])
const pressHeatKey = async (rows, variant, fromDate, key, expectedDate) => {
  const cells = allHeatCells(rows, variant)
  const from = cellOf(cells, fromDate)
  const target = cellOf(cells, expectedDate)
  installFocusTargets(rows)
  const before = focused.length
  const event = keyEvent(key)
  from?.props?.onKeyDown?.(event)
  await sleep(10)
  const ok = event.prevented === true && focused.length === before + 1 && focused[before] === target?.props?.id &&
    sandbox.document.activeElement?.id === target?.props?.id && isHeatButton(target)
  check(`0.5.4 heat ${variant}: ${fromDate} ${key} → ${expectedDate}`,
    ok, `prevented=${event.prevented} focused=${focused.slice(before).join(',')} want=${target?.props?.id}`)
}
const rejectHeatKey = (rows, variant, fromDate, key) => {
  const cells = allHeatCells(rows, variant)
  const from = cellOf(cells, fromDate)
  installFocusTargets(rows)
  const before = focused.length
  const event = keyEvent(key)
  from?.props?.onKeyDown?.(event)
  check(`0.5.4 heat ${variant}: ${fromDate} ${key} rejected (inert target)`,
    event.prevented === false && focused.length === before, `prevented=${event.prevented} extraFocus=${focused.length - before}`)
}

console.log('\n0.5.4 heat: the default day (12-17) opens the whole natural year, earliest clickable 01-01')
{
  pinClock(2026, 12, 17)
  baseline({ reports: [heatRow('2026-12-17', 2, 1), heatRow('2026-01-01', 0, 0), heatRow('2025-12-31', 1, 0)] })
  const rows = await renderTab()
  check('0.5.4 default: selected day is 2026-12-17', selectNamed(rows, '选择日期')?.props?.value === '2026-12-17', String(selectNamed(rows, '选择日期')?.props?.value))
  for (const variant of ['wide', 'narrow']) {
    const meta = heatMetaOf(rows, variant)
    const cells = allHeatCells(rows, variant)
    const buttons = cells.filter(isHeatButton)
    const inYearButtons = buttons.filter((b) => String(b.props?.['data-date']).startsWith('2026-'))
    check(`0.5.4 ${variant}: meta is 2026 年`, meta === '2026 年', meta)
    check(`0.5.4 ${variant}: 53 week columns (2026: Thu start + 365 days)`, heatWeekTotal(rows, variant) === 53 && (variant === 'wide' ? gridColumns(heatGridList(rows, variant)[0]) === 'repeat(53, minmax(0, 1fr))' : heatGridList(rows, variant).length === 2), `${heatWeekTotal(rows, variant)} ${heatGridList(rows, variant).map(gridColumns).join(' | ')}`)
    check(`0.5.4 ${variant}: 371 calendar cells cover Mon 2025-12-29 … Sun 2027-01-03`, cells.length === 371 && cells[0]?.props?.['data-date'] === '2025-12-29' && cells[cells.length - 1]?.props?.['data-date'] === '2027-01-03', `len=${cells.length} first=${cells[0]?.props?.['data-date']} last=${cells[cells.length - 1]?.props?.['data-date']}`)
    check(`0.5.4 ${variant}: earliest clickable day is 2026-01-01 (not 2025-12-29)`, firstHeatButtonDate(rows, variant) === '2026-01-01', String(firstHeatButtonDate(rows, variant)))
    check(`0.5.4 ${variant}: 351 natural-year dates up to today are clickable buttons (365 − 14 future)`, inYearButtons.length === 351 && inYearButtons.every((b) => b.props?.disabled !== true && typeof b.props?.onClick === 'function'), `count=${inYearButtons.length}`)
    check(`0.5.4 ${variant}: Dec 17 is today+selected and the single roving tab stop`, cellOf(cells, '2026-12-17')?.props?.className?.includes('is-today') && cellOf(cells, '2026-12-17')?.props?.className?.includes('is-selected') && JSON.stringify(tabStops(rows, variant)) === '["2026-12-17"]', `tabStops=${tabStops(rows, variant).join(',')}`)
    check(`0.5.4 ${variant}: dates after today (Dec 18–31) are inert future spans, no onClick/tabIndex`, ['2026-12-18', '2026-12-25', '2026-12-31'].every((d) => isFutureSpan(cellOf(cells, d)) && cellOf(cells, d)?.props?.onClick === undefined && cellOf(cells, d)?.props?.tabIndex === undefined), JSON.stringify(['2026-12-18', '2026-12-31'].map((d) => ({ d, future: isFutureSpan(cellOf(cells, d)), cls: cellOf(cells, d)?.props?.className }))))
    check(`0.5.4 ${variant}: no old “近 27 周” / “27 weeks” wording`, !/27\s*周|近\s*27|27\s*weeks|rolling/i.test(textOf(heatSection(rows, variant))), textOf(heatSection(rows, variant)).slice(0, 120))
  }
  {
    const bands = heatBands(rows, 'narrow')
    const grids = heatGridList(rows, 'narrow')
    const narrowCells = allHeatCells(rows, 'narrow')
    const wideCells = allHeatCells(rows, 'wide')
    check('0.5.4 narrow: two stacked bands (Jan–Jun + Jul–Dec), not one 53-column strip', bands.length === 2 && bands[0].props?.['data-heat-band'] === '1' && bands[1].props?.['data-heat-band'] === '2', `bands=${bands.length}`)
    check('0.5.4 narrow: band weeks 26 + 27 = 53 and both announce data-heat-weeks', bands.map((b) => b.props?.['data-heat-weeks']).join('+') === '26+27' && grids.map((g) => g.props?.['data-heat-weeks']).join('+') === '26+27', `${bands.map((b) => b.props?.['data-heat-weeks']).join('+')} / grids ${grids.map((g) => g.props?.['data-heat-weeks']).join('+')}`)
    check('0.5.4 narrow: grid template columns are 26 then 27, not one grid of 53', grids.length === 2 && gridColumns(grids[0]) === 'repeat(26, minmax(0, 1fr))' && gridColumns(grids[1]) === 'repeat(27, minmax(0, 1fr))', grids.map(gridColumns).join(' | '))
    check('0.5.4 narrow+wide cover exactly the same 371 dates in the same order (no day lost or duplicated)', narrowCells.length === wideCells.length && narrowCells.every((c, i) => c.props?.['data-date'] === wideCells[i]?.props?.['data-date']), `narrow=${narrowCells.length} wide=${wideCells.length}`)
    check('0.5.4 narrow: month labels are Jan–Jun in band 1 and Jul–Dec in band 2', JSON.stringify(monthTexts(rows, 'narrow')) === JSON.stringify(['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']), monthTexts(rows, 'narrow').join(','))
    check('0.5.4 wide: all twelve month labels are present once', JSON.stringify(monthTexts(rows, 'wide')) === JSON.stringify(['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']), monthTexts(rows, 'wide').join(','))
    // Every month label must sit on a unique grid column inside its band,
    // and its span must fit that band's column count.
    let labelProblems = []
    for (const [bi, band] of bands.entries()) {
      const weeks = Number(band.props?.['data-heat-weeks'] ?? 0)
      const labels = flatten(band).filter((n) => classesOf(n).includes('dsh-dr-heatmonth'))
      const cols = new Set()
      for (const n of labels) {
        const span = parseMonthSpan(n)
        if (span === null || cols.has(span.col) || span.col < 1 || span.span < 1) labelProblems.push(`${bi + 1}:${textOf(n)}@${JSON.stringify(span)}`)
        else cols.add(span.col)
      }
    }
    check('0.5.4 narrow: each month label has a unique column in its own band and a positive span', labelProblems.length === 0, labelProblems.join(' | '))
  }
  // Cross-band arrows: the Monday starting band 2 and the previous Monday at
  // the end of band 1 must find each other by their shared button id.
  check('0.5.4 default narrow: band 2 starts at Monday 2026-06-29 (first cell after split)', allHeatCells(rows, 'narrow')[26 * 7]?.props?.['data-date'] === '2026-06-29', String(allHeatCells(rows, 'narrow')[26 * 7]?.props?.['data-date']))
  await pressHeatKey(rows, 'narrow', '2026-06-29', 'ArrowLeft', '2026-06-22')
  await pressHeatKey(rows, 'narrow', '2026-06-22', 'ArrowRight', '2026-06-29')
  // Clicking the earliest day selects 01-01 and moves the selected marker.
  {
    const cells = allHeatCells(rows, 'narrow')
    const jan1 = cellOf(cells, '2026-01-01')
    jan1?.props?.onClick?.()
    await sleep(15)
    const next = await rerender()
    check('0.5.4 click 01-01: date picker moves to 2026-01-01', selectNamed(next, '选择日期')?.props?.value === '2026-01-01', String(selectNamed(next, '选择日期')?.props?.value))
    check('0.5.4 click 01-01: selected marker moves to 01-01 in both layouts', cellOf(allHeatCells(next, 'narrow'), '2026-01-01')?.props?.className?.includes('is-selected') && cellOf(allHeatCells(next, 'wide'), '2026-01-01')?.props?.className?.includes('is-selected'))
  }
  fakeNow = null
}

console.log('\n0.5.4 heat: today=2026-01-26 month labels in both narrow bands never collide or clip')
{
  pinClock(2026, 1, 26)
  baseline({ reports: [heatRow('2026-01-26', 0, 0)] })
  const rows = await renderTab()
  const bands = heatBands(rows, 'narrow')
  check('0.5.4 Jan-26: narrow still has two bands with week counts 26 and 27', bands.map((b) => b.props?.['data-heat-weeks']).join('+') === '26+27', bands.map((b) => b.props?.['data-heat-weeks']).join('+'))
  const actual = bands.map((band) => flatten(band).filter((n) => classesOf(n).includes('dsh-dr-heatmonth')).map((n) => ({ text: textOf(n), ...parseMonthSpan(n) })))
  check('0.5.4 Jan-26: band 1 labels 1月–6月 and band 2 labels 7月–12月', JSON.stringify(actual.map((list) => list.map((m) => m.text))) === JSON.stringify([['1月', '2月', '3月', '4月', '5月', '6月'], ['7月', '8月', '9月', '10月', '11月', '12月']]), JSON.stringify(actual.map((list) => list.map((m) => m.text))))
  const cols1 = actual[0].map((m) => m.col)
  const cols2 = actual[1].map((m) => m.col)
  check('0.5.4 Jan-26: no two labels share a column inside either band', new Set(cols1).size === cols1.length && new Set(cols2).size === cols2.length, `${cols1.join(',')} | ${cols2.join(',')}`)
  check('0.5.4 Jan-26: Jul=col1 span5 and Aug=col5 (not both col1)', actual[1][0].col === 1 && actual[1][0].span === 4 && actual[1][1].col === 5, JSON.stringify(actual[1].slice(0, 2)))
  let clip = []
  for (const [bi, list] of actual.entries()) {
    const weeks = Number(bands[bi].props?.['data-heat-weeks'])
    for (const m of list) if (!(m.col >= 1 && m.span >= 1 && m.col <= weeks)) clip.push(`${bi + 1}:${m.text}@${m.col}+${m.span}>${weeks}`)
  }
  check('0.5.4 Jan-26: every label starts inside its own band and has a positive span', clip.length === 0, clip.join(' | '))
  check('0.5.4 Jan-26: band 2 starts at the Monday of the July 1 week, so the June tail is not lost', allHeatCells(rows, 'narrow')[26 * 7]?.props?.['data-date'] === '2026-06-29' && cellOf(allHeatCells(rows, 'narrow'), '2026-07-01') !== undefined, String(allHeatCells(rows, 'narrow')[26 * 7]?.props?.['data-date']))
  check('0.5.4 Jan-26: 01-01 is clickable and 12-31 is an inert future cell when today is Jan 26', isHeatButton(cellOf(allHeatCells(rows, 'narrow'), '2026-01-01')) && isFutureSpan(cellOf(allHeatCells(rows, 'narrow'), '2026-12-31')), '')
  check('0.5.4 Jan-26: today Jan 26 is the selected day and roving tab stop', cellOf(allHeatCells(rows, 'narrow'), '2026-01-26')?.props?.className?.includes('is-today') && tabStops(rows, 'narrow').includes('2026-01-26'), tabStops(rows, 'narrow').join(','))
  fakeNow = null
}

console.log('\n0.5.4 heat: first paint with date="" still has a valid year (no “ 年” empty grid)')
{
  pinClock(2027, 1, 2)
  baseline()
  const { first, settled } = await firstPaintThenSettle()
  check('0.5.4 first paint: wide meta labels 2027 年 (not " 年")', heatMetaOf(first, 'wide') === '2027 年' && heatMetaOf(first, 'narrow') === '2027 年', `${heatMetaOf(first, 'wide')} / ${heatMetaOf(first, 'narrow')}`)
  check('0.5.4 first paint: wide grid is a valid repeat(53) grid with 371 cells', gridColumns(heatGridList(first, 'wide')[0]) === 'repeat(53, minmax(0, 1fr))' && allHeatCells(first, 'wide').length === 371, `${gridColumns(heatGridList(first, 'wide')[0])} cells=${allHeatCells(first, 'wide').length}`)
  check('0.5.4 first paint: wide/narrow month labels are the twelve real months, not "1月"×53', JSON.stringify(monthTexts(first, 'wide')) === JSON.stringify(['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月']) && JSON.stringify(monthTexts(first, 'narrow')) === JSON.stringify(['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月']), monthTexts(first, 'wide').join(','))
  check('0.5.4 first paint: no empty-year placeholder in the card', heatMetaOf(first, 'wide').trim() === '2027 年' && heatMetaOf(first, 'narrow').trim() === '2027 年', textOf(heatSection(first, 'wide')).slice(0, 80))
  check('0.5.4 first paint settles to today 2027-01-02', selectNamed(settled, '选择日期')?.props?.value === '2027-01-02', String(selectNamed(settled, '选择日期')?.props?.value))
  fakeNow = null
}

console.log('\n0.5.4 heat: cross-year today 2027-01-02 — whole 2027, twelve months, only today highlighted, roving keyboard')
{
  pinClock(2027, 1, 2)
  baseline({ reports: [heatRow('2027-01-02', 1, 1), heatRow('2026-12-31', 4, 4)] })
  const rows = await renderTab()
  for (const variant of ['wide', 'narrow']) {
    const cells = allHeatCells(rows, variant)
    check(`0.5.4 2027-01-02 ${variant}: meta 2027 年 and 53 week columns`, heatMetaOf(rows, variant) === '2027 年' && heatWeekTotal(rows, variant) === 53, `${heatMetaOf(rows, variant)} ${heatWeekTotal(rows, variant)}`)
    check(`0.5.4 2027-01-02 ${variant}: Jan–Dec all present, Jan appears once (never spans both bands)`, JSON.stringify(monthTexts(rows, variant)) === JSON.stringify(['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月']), monthTexts(rows, variant).join(','))
    check(`0.5.4 2027-01-02 ${variant}: 2027-01-02 is today, selected and the only tab stop`, cellOf(cells, '2027-01-02')?.props?.className?.includes('is-today') && cellOf(cells, '2027-01-02')?.props?.className?.includes('is-selected') && JSON.stringify(tabStops(rows, variant)) === '["2027-01-02"]', tabStops(rows, variant).join(','))
    check(`0.5.4 2027-01-02 ${variant}: 2026-12-31 is an out-of-year span and NOT today (today is only 2027-01-02)`, isOutSpan(cellOf(cells, '2026-12-31')) && !cellOf(cells, '2026-12-31')?.props?.className?.includes('is-today') && !cellOf(cells, '2026-12-31')?.props?.onClick, cellOf(cells, '2026-12-31')?.props?.className)
    check(`0.5.4 2027-01-02 ${variant}: 2027-01-01 is clickable (yesterday) but not highlighted as today`, isHeatButton(cellOf(cells, '2027-01-01')) && !cellOf(cells, '2027-01-01')?.props?.className?.includes('is-today'), '')
    check(`0.5.4 2027-01-02 ${variant}: every later 2027 day is an inert future span`, ['2027-01-03', '2027-02-01', '2027-12-31'].every((d) => isFutureSpan(cellOf(cells, d)) && cellOf(cells, d)?.props?.onClick === undefined && cellOf(cells, d)?.props?.tabIndex === undefined), '')
    check(`0.5.4 2027-01-02 ${variant}: all 365 natural-year dates exist, 2026 spill is out-of-year`, cells.filter((c) => String(c.props?.['data-date']).startsWith('2027-')).length === 365 && cells.filter(isOutSpan).every((c) => !String(c.props?.['data-date']).startsWith('2027-')), '')
  }
  {
    const bands = heatBands(rows, 'narrow')
    check('0.5.4 2027-01-02 narrow: bands are 26 + 27 = 53, both ending in December, never cut at “Jan in both bands”', bands.map((b) => b.props?.['data-heat-weeks']).join('+') === '26+27' && monthTexts(rows, 'narrow').filter((t) => t === '1月').length === 1, `${bands.map((b) => b.props?.['data-heat-weeks']).join('+')} / Jan×${monthTexts(rows, 'narrow').filter((t) => t === '1月').length}`)
    const ncells = allHeatCells(rows, 'narrow')
    const wcells = allHeatCells(rows, 'wide')
    check('0.5.4 2027-01-02 narrow: same 371 dates as wide in same order', ncells.length === wcells.length && ncells.every((c, i) => c.props?.['data-date'] === wcells[i]?.props?.['data-date']), `${ncells.length}/${wcells.length}`)
    // In 2027 July 1 falls on a Thursday inside the col that starts Mon Jun 28: that whole column is in band 2. Cross-band horizontal arrow must still land on the target button's id.
    const junction = ncells[26 * 7]?.props?.['data-date']
    check('0.5.4 2027-01-02 narrow: band 2 starts with Monday 2027-06-28', junction === '2027-06-28', String(junction))
    rejectHeatKey(rows, 'narrow', '2027-01-01', 'ArrowUp')
    rejectHeatKey(rows, 'wide', '2027-01-01', 'ArrowUp')
  }
  fakeNow = null
}

console.log('\n0.5.4 heat: selected 2025-12-31 shows the whole 2025 natural year (no 2026 spill labelled as today)')
{
  pinClock(2026, 12, 17)
  baseline({ reports: [heatRow('2026-12-17', 2, 1), heatRow('2025-12-31', 3, 1), heatRow('2025-01-01', 0, 0)] })
  let rows = await renderTab()
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: '2025-12-31' } })
  await sleep(20)
  rows = await rerender()
  check('0.5.4 2025: date picker drives selection to 2025-12-31', selectNamed(rows, '选择日期')?.props?.value === '2025-12-31', String(selectNamed(rows, '选择日期')?.props?.value))
  for (const variant of ['wide', 'narrow']) {
    const cells = allHeatCells(rows, variant)
    const buttons = cells.filter(isHeatButton)
    check(`0.5.4 2025 ${variant}: meta 2025 年 and 53 week columns`, heatMetaOf(rows, variant) === '2025 年' && heatWeekTotal(rows, variant) === 53, `${heatMetaOf(rows, variant)} ${heatWeekTotal(rows, variant)}`)
    check(`0.5.4 2025 ${variant}: all 365 days of 2025 exist and are clickable (past year, none future)`, buttons.filter((b) => String(b.props?.['data-date']).startsWith('2025-')).length === 365 && cells.every((c) => !isFutureSpan(c)), `buttons=${buttons.length}`)
    check(`0.5.4 2025 ${variant}: earliest clickable is 2025-01-01, not the Monday spill 2024-12-30`, firstHeatButtonDate(rows, variant) === '2025-01-01', String(firstHeatButtonDate(rows, variant)))
    check(`0.5.4 2025 ${variant}: 2025-12-31 is selected + roving tab stop; Dec 31 not dropped by 54-col error`, cellOf(cells, '2025-12-31')?.props?.className?.includes('is-selected') && JSON.stringify(tabStops(rows, variant)) === '["2025-12-31"]' && isHeatButton(cellOf(cells, '2025-12-31')), tabStops(rows, variant).join(','))
    check(`0.5.4 2025 ${variant}: 2026-01-01 is out-of-year span with no today marker, no click`, isOutSpan(cellOf(cells, '2026-01-01')) && !cellOf(cells, '2026-01-01')?.props?.className?.includes('is-today') && cellOf(cells, '2026-01-01')?.props?.onClick === undefined, cellOf(cells, '2026-01-01')?.props?.className)
    check(`0.5.4 2025 ${variant}: weekdays spill after Dec 31 is out-of-year span (ends 2026-01-04)`, cells.length === 371 && cells[cells.length - 1]?.props?.['data-date'] === '2026-01-04' && isOutSpan(cells[cells.length - 1]), `${cells.length} ${cells[cells.length - 1]?.props?.['data-date']}`)
    check(`0.5.4 2025 ${variant}: exactly the twelve 2025 months are labelled`, JSON.stringify(monthTexts(rows, variant)) === JSON.stringify(['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月']), monthTexts(rows, variant).join(','))
  }
  check('0.5.4 2025 narrow: two bands with 53 columns total and identical dates to wide', heatBands(rows, 'narrow').map((b) => b.props?.['data-heat-weeks']).join('+') === '26+27' && allHeatCells(rows, 'narrow').length === 371, heatBands(rows, 'narrow').map((b) => b.props?.['data-heat-weeks']).join('+'))
  fakeNow = null
}

console.log('\n0.5.4 heat: leap year 2012 (Sunday start) needs 54 columns so 12-31 is never dropped')
{
  pinClock(2012, 12, 31)
  baseline({ reports: [heatRow('2012-12-31', 2, 0), heatRow('2012-02-29', 1, 0)] })
  const rows = await renderTab()
  check('0.5.4 leap 2012: selected 2012-12-31', selectNamed(rows, '选择日期')?.props?.value === '2012-12-31', String(selectNamed(rows, '选择日期')?.props?.value))
  for (const variant of ['wide', 'narrow']) {
    const cells = allHeatCells(rows, variant)
    const grids = heatGridList(rows, variant)
    const widths = variant === 'wide' ? [54] : [26, 28]
    check(`0.5.4 leap 2012 ${variant}: meta 2012 年, grid columns sum 54 (2012-01-01 Sunday + leap 366 days)`, heatMetaOf(rows, variant) === '2012 年' && grids.length === widths.length && grids.every((g, i) => gridColumns(g) === `repeat(${widths[i]}, minmax(0, 1fr))`) && grids.reduce((s, g) => s + Number(g.props?.['data-heat-weeks'] ?? 0), 0) === 54, grids.map(gridColumns).join(' | '))
    check(`0.5.4 leap 2012 ${variant}: 378 cells from Mon 2011-12-26 to Sun 2013-01-06`, cells.length === 378 && cells[0]?.props?.['data-date'] === '2011-12-26' && cells[377]?.props?.['data-date'] === '2013-01-06', `len=${cells.length} first=${cells[0]?.props?.['data-date']} last=${cells[377]?.props?.['data-date']}`)
    check(`0.5.4 leap 2012 ${variant}: all 366 leap-year days including 2012-02-29 and 2012-12-31 are clickable buttons`, cells.filter(isHeatButton).filter((b) => String(b.props?.['data-date']).startsWith('2012-')).length === 366 && isHeatButton(cellOf(cells, '2012-02-29')) && isHeatButton(cellOf(cells, '2012-12-31')), `buttons2012=${cells.filter(isHeatButton).filter((b) => String(b.props?.['data-date']).startsWith('2012-')).length}`)
    check(`0.5.4 leap 2012 ${variant}: Dec 31 is selected and the roving tab stop; Jan 1 is first clickable`, cellOf(cells, '2012-12-31')?.props?.className?.includes('is-selected') && JSON.stringify(tabStops(rows, variant)) === '["2012-12-31"]' && firstHeatButtonDate(rows, variant) === '2012-01-01', `stops=${tabStops(rows, variant).join(',')} first=${firstHeatButtonDate(rows, variant)}`)
    check(`0.5.4 leap 2012 ${variant}: all twelve months labelled once`, JSON.stringify(monthTexts(rows, variant)) === JSON.stringify(['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月']), monthTexts(rows, variant).join(','))
  }
  check('0.5.4 leap 2012 narrow: bands are 26 + 28 (not 27-week rolling), total 378 cells', heatBands(rows, 'narrow').map((b) => b.props?.['data-heat-weeks']).join('+') === '26+28' && allHeatCells(rows, 'narrow').length === 378, heatBands(rows, 'narrow').map((b) => b.props?.['data-heat-weeks']).join('+'))
  fakeNow = null
}

console.log('\n0.5.4 heat: idle recorded days, today ring vs selected ring, level buckets, roving keyboard and future rejection')
{
  pinClock(2026, 12, 17)
  baseline({ reports: [heatRow('2026-12-15', 0, 0), heatRow('2026-12-16', 0, 0), heatRow('2026-12-17', 2, 1), heatRow('2025-12-31', 99, 99)] })
  const rows = await renderTab()
  check('0.5.4 zero-activity recorded days still count: 3 recorded, best streak 3, earlier-year 99 excluded', heatSumOf(rows, 'wide') === '今年已记录 3 天 · 最长连续 3 天' && heatSumOf(rows, 'narrow') === heatSumOf(rows, 'wide'), `${heatSumOf(rows, 'wide')} / ${heatSumOf(rows, 'narrow')}`)
  for (const variant of ['wide', 'narrow']) {
    const cells = allHeatCells(rows, variant)
    const idle = cellOf(cells, '2026-12-16')
    check(`0.5.4 ${variant}: a recorded day with zero activity keeps is-recorded and level 0`, idle?.props?.className?.includes('is-recorded') && idle?.props?.['data-level'] === '0' && isHeatButton(idle) && idle?.props?.title?.includes('已记录') && idle?.props?.title?.includes('当天没有活动'), `${idle?.props?.className} lvl=${idle?.props?.['data-level']}`)
    check(`0.5.4 ${variant}: today and selected rings can coexist on 12-17`, cellOf(cells, '2026-12-17')?.props?.className?.includes('is-today') && cellOf(cells, '2026-12-17')?.props?.className?.includes('is-selected') && !cellOf(cells, '2026-12-16')?.props?.className?.includes('is-today'), '')
    check(`0.5.4 ${variant}: unrecorded clickable days have no is-recorded`, !cellOf(cells, '2026-12-14')?.props?.className?.includes('is-recorded') && isHeatButton(cellOf(cells, '2026-12-14')), '')
    check(`0.5.4 ${variant}: today rings/selected month label etc are not duplicated`, monthTexts(rows, variant).length === 12, String(monthTexts(rows, variant).length))
  }
  // One roving tab stop per variant; no future span is in the arrow path.
  for (const variant of ['wide', 'narrow']) {
    const stops = tabStops(rows, variant)
    check(`0.5.4 ${variant}: exactly one heat tab stop (today/selected), others -1`, stops.length === 1 && stops[0] === '2026-12-17', stops.join(','))
    await pressHeatKey(rows, variant, '2026-12-17', 'ArrowLeft', '2026-12-10')
    await pressHeatKey(rows, variant, '2026-12-17', 'ArrowUp', '2026-12-16')
    rejectHeatKey(rows, variant, '2026-12-17', 'ArrowDown')
  }
  fakeNow = null
}

console.log('\n0.5.4 heat: migrated 0.5.2 idle-recording and five level buckets (score = sessions + commits)')
{
  pinClock(2026, 5, 14)
  baseline({ reports: [heatRow('2026-05-01', 0, 0), heatRow('2026-05-02', 2, 0), heatRow('2026-05-03', 3, 0), heatRow('2026-05-04', 6, 0), heatRow('2026-05-05', 10, 0), heatRow('2026-05-06', 0, 0), heatRow('2026-05-07', 1, 0)] })
  const rows = await renderTab()
  const cells = allHeatCells(rows, 'narrow')
  const expected = [['2026-05-01', '0', true], ['2026-05-02', '1', false], ['2026-05-03', '2', false], ['2026-05-04', '3', false], ['2026-05-05', '4', false], ['2026-05-06', '0', true], ['2026-05-07', '1', false]]
  check('0.5.4 levels: score 0→0, 2→1, 3→2, 6→3, 10→4 (boundaries included)',
    expected.every(([key, level]) => cellOf(cells, key)?.props?.['data-level'] === level),
    expected.map(([key, level]) => `${key}:${cellOf(cells, key)?.props?.['data-level']}≠${level}`).join(' '))
  check('0.5.4 levels: only zero-activity recorded days carry is-recorded, in both zero buckets and both layouts',
    ['narrow', 'wide'].every((variant) => expected.every(([key, , idle]) => cellClasses(cellOf(allHeatCells(rows, variant), key)).includes('is-recorded') === idle)), expected.map(([key, , idle]) => `${key}:${idle}`).join(','))
  check('0.5.4 levels: seven consecutive recorded days → 已记录 7 天 · 最长连续 7 天 in both layouts', heatSumOf(rows, 'narrow') === '今年已记录 7 天 · 最长连续 7 天' && heatSumOf(rows, 'wide') === heatSumOf(rows, 'narrow'), `${heatSumOf(rows, 'narrow')} / ${heatSumOf(rows, 'wide')}`)
  check('0.5.4 levels: active day 05-03 (3) shows level 2 and is not idle-recorded; quiet day 05-01 title explains recorded-with-no-activity',
    cellOf(cells, '2026-05-03')?.props?.['data-level'] === '2' && !cellClasses(cellOf(cells, '2026-05-03')).includes('is-recorded') && cellOf(cells, '2026-05-01')?.props?.title === '2026-05-01 · 已记录 · 当天没有活动 · 点击查看这一天' && cellOf(cells, '2026-05-01')?.props?.['aria-label'] === '2026-05-01 · 已记录 · 当天没有活动',
    `${cellOf(cells, '2026-05-01')?.props?.title}`)
  check('0.5.4 levels: an unrecorded day is a level 0 button without is-recorded; past-year report is out-of-year span in both layouts', ['narrow', 'wide'].every((variant) => { const c = cellOf(allHeatCells(rows, variant), '2025-12-31'); return isOutSpan(c) && c?.props?.onClick === undefined }) && !cellClasses(cellOf(cells, '2026-04-30')).includes('is-recorded'), '')
  fakeNow = null
}

console.log('\n0.6.0 heat: the year switcher walks back through report years and never moves the selected day')
{
  pinClock(2026, 12, 17)
  // 2012 is the leap year that begins on a Sunday, so its grid needs the 54th
  // column (the same case heat-052 already proves). It doubles as the earliest
  // report year here, which is what pins the ‹ button at the far end.
  baseline({ reports: [heatRow('2026-12-17', 2, 1), heatRow('2025-06-15', 1, 0), heatRow('2012-02-29', 3, 0), heatRow('2012-12-31', 1, 1)] })
  const rows = await renderTab()
  const yearBtn = (rs, variant, aria) => buttonsOf(flatten(heatSection(rs, variant))).find((b) => b.props?.['aria-label'] === aria)
  check('0.6.0 default: prev enabled (earliest report year 2012 < 2026), next disabled at the current year',
    yearBtn(rows, 'wide', '上一年')?.props?.disabled !== true && yearBtn(rows, 'wide', '下一年')?.props?.disabled === true,
    `prev=${yearBtn(rows, 'wide', '上一年')?.props?.disabled} next=${yearBtn(rows, 'wide', '下一年')?.props?.disabled}`)
  yearBtn(rows, 'wide', '上一年')?.props?.onClick?.()
  await sleep(15)
  let step = await rerender()
  check('0.6.0 back one year: meta reads 2025 年 in both layouts, selected day is still 2026-12-17',
    heatMetaOf(step, 'wide') === '2025 年' && heatMetaOf(step, 'narrow') === '2025 年' && selectNamed(step, '选择日期')?.props?.value === '2026-12-17',
    `${heatMetaOf(step, 'wide')} / selected=${selectNamed(step, '选择日期')?.props?.value}`)
  check('0.6.0 2025 grid: 365 in-year dates, all clickable (a past year ends at 12-31, none future)',
    ['narrow', 'wide'].every((variant) => allHeatCells(step, variant).filter((c) => isHeatButton(c) && String(c.props?.['data-date']).startsWith('2025-')).length === 365),
    `narrow=${allHeatCells(step, 'narrow').filter((c) => isHeatButton(c) && String(c.props?.['data-date']).startsWith('2025-')).length} wide=${allHeatCells(step, 'wide').filter((c) => isHeatButton(c) && String(c.props?.['data-date']).startsWith('2025-')).length}`)
  check('0.6.0 2025 grid: 2024-12-31 and 2026-01-01 are inert out-of-year spans',
    ['narrow', 'wide'].every((variant) => isOutSpan(cellOf(allHeatCells(step, variant), '2024-12-31')) && isOutSpan(cellOf(allHeatCells(step, variant), '2026-01-01')) && cellOf(allHeatCells(step, variant), '2026-01-01')?.props?.onClick === undefined), '')
  // is-recorded only marks a day that has a report but zero activity; an
  // active recorded day carries its level instead.
  check('0.6.0 2025 grid: 2025-06-15 is a level-1 button (recorded with activity), still not the selected day',
    cellOf(allHeatCells(step, 'wide'), '2025-06-15')?.props?.['data-level'] === '1' && !cellClasses(cellOf(allHeatCells(step, 'wide'), '2025-06-15')).includes('is-selected'),
    `level=${cellOf(allHeatCells(step, 'wide'), '2025-06-15')?.props?.['data-level']}`)
  // Walk all the way back to the earliest report year (2012).
  for (let i = 0; i < 13; i += 1) {
    yearBtn(step, 'wide', '上一年')?.props?.onClick?.()
    await sleep(10)
    step = await rerender()
  }
  check('0.6.0 earliest year 2012: meta 2012 年, prev now disabled, next re-enabled',
    heatMetaOf(step, 'wide') === '2012 年' && yearBtn(step, 'wide', '上一年')?.props?.disabled === true && yearBtn(step, 'wide', '下一年')?.props?.disabled !== true,
    `meta=${heatMetaOf(step, 'wide')} prev=${yearBtn(step, 'wide', '上一年')?.props?.disabled} next=${yearBtn(step, 'wide', '下一年')?.props?.disabled}`)
  check('0.6.0 earliest year 2012: leap grid uses 54 columns and holds both 02-29 and 12-31',
    heatWeekTotal(step, 'wide') === 54 && cellOf(allHeatCells(step, 'wide'), '2012-02-29') !== undefined && cellOf(allHeatCells(step, 'wide'), '2012-12-31') !== undefined,
    `weeks=${heatWeekTotal(step, 'wide')}`)
  check('0.6.0 earliest year 2012: 02-29 is a level-2 button (3 activity) and 12-31 a level-1 button',
    cellOf(allHeatCells(step, 'wide'), '2012-02-29')?.props?.['data-level'] === '2' && cellOf(allHeatCells(step, 'wide'), '2012-12-31')?.props?.['data-level'] === '1',
    `feb=${cellOf(allHeatCells(step, 'wide'), '2012-02-29')?.props?.['data-level']} dec=${cellOf(allHeatCells(step, 'wide'), '2012-12-31')?.props?.['data-level']}`)
  // Jumping forward to the current year: 2026 is an ordinary year (Thu start,
  // 365 days) so it fits in 53 columns, and the switcher re-locks ‹ ›.
  for (let i = 0; i < 14; i += 1) {
    yearBtn(step, 'wide', '下一年')?.props?.onClick?.()
    await sleep(10)
    step = await rerender()
  }
  check('0.6.0 back at the current year: meta 2026 年, next disabled again, selected day never moved',
    heatMetaOf(step, 'wide') === '2026 年' && yearBtn(step, 'wide', '下一年')?.props?.disabled === true && selectNamed(step, '选择日期')?.props?.value === '2026-12-17',
    `${heatMetaOf(step, 'wide')} selected=${selectNamed(step, '选择日期')?.props?.value}`)
  // Clicking a recorded day in a switched year selects it and snaps the grid
  // back to that day's year.
  cellOf(allHeatCells(step, 'wide'), '2026-01-01')?.props?.onClick?.()
  await sleep(15)
  step = await rerender()
  check('0.6.0 click a grid day: selection follows and the year switcher stays on the clicked day year',
    selectNamed(step, '选择日期')?.props?.value === '2026-01-01' && heatMetaOf(step, 'wide') === '2026 年' && cellOf(allHeatCells(step, 'wide'), '2026-01-01')?.props?.className?.includes('is-selected'),
    `selected=${selectNamed(step, '选择日期')?.props?.value} meta=${heatMetaOf(step, 'wide')}`)
  fakeNow = null
}

console.log('\n0.6.0 heat: with no reports at all the switcher is pinned to today year (both buttons disabled)')
{
  pinClock(2026, 12, 17)
  baseline({ reports: [] })
  const rows = await renderTab()
  const yearBtn = (rs, variant, aria) => buttonsOf(flatten(heatSection(rs, variant))).find((b) => b.props?.['aria-label'] === aria)
  check('0.6.0 no reports: meta is today year 2026 年 and both switcher buttons are disabled',
    heatMetaOf(rows, 'wide') === '2026 年' && yearBtn(rows, 'wide', '上一年')?.props?.disabled === true && yearBtn(rows, 'wide', '下一年')?.props?.disabled === true,
    `${heatMetaOf(rows, 'wide')} prev=${yearBtn(rows, 'wide', '上一年')?.props?.disabled} next=${yearBtn(rows, 'wide', '下一年')?.props?.disabled}`)
  fakeNow = null
}

console.log(`\nheat-054: ${okCount} ok / ${failures.length} FAIL`)
if (failures.length > 0) {
  for (const failure of failures) console.log(`  FAILED: ${failure}`)
  process.exitCode = 1
} else {
  // The VM proves the DOM shape, labels and keyboard behaviour. Real pixels
  // (fixed-size grid columns, month-span clipping, host horizontal overflow)
  // need Chrome: keep that in its own file so it can also run alone.
  //   node test/heat-054-browser.mjs
  const browser = spawnSync(process.execPath, [fileURLToPath(new URL('./heat-054-browser.mjs', import.meta.url))], { stdio: 'inherit' })
  if (browser.error !== undefined || browser.status !== 0) {
    console.log(`heat browser geometry failed (${browser.error?.message ?? `exit ${browser.status ?? browser.signal}`})`)
    process.exitCode = 1
  }
}
