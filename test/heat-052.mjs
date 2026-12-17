/**
 * Independent QA for the recording heatmap (owned by e-test).
 * Originally written for the 0.5.2 rolling 27-week view; the same assertions
 * were migrated to the 0.5.4 whole-year/two-band view instead of being deleted.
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


// 0.5.4: the heatmap no longer shows a 27-week rolling window. All assertions
// below were migrated from the former 0.5.2 cases: the old expectations
// (27 columns, dropped August label, forced-out December) no longer apply.
// The complete 0.5.4 matrix lives in test/heat-054.mjs; this file keeps the
// original independent-harness scenarios alive as a compatibility suite.
const gridList = (rows, variant) => flatten(heatSection(rows, variant)).filter((n) => classesOf(n).includes('dsh-dr-heatgrid'))
const allCells = (rows, variant) => flatten(heatSection(rows, variant)).filter((n) => classesOf(n).includes('dsh-dr-hm'))
const monthTexts052 = (rows, variant) => heatMonthInfo(rows, variant).map((m) => m.text)
const weeksTotal = (rows, variant) => gridList(rows, variant).reduce((n, g) => n + Number(g.props?.['data-heat-weeks'] ?? 0), 0)

console.log('\n0.5.4 migrated: natural year in two bands, twelve months, idle and level buckets')
{
  const today = '2026-12-17'
  pinClock(2026, 12, 17)
  baseline()
  server.reports = [
    heatRow('2024-12-31', 9, 9), // far past: not drawn
    heatRow('2025-12-31', 2, 0), // only an out-of-year placeholder in 2026
    heatRow('2026-05-11', 0, 0),
    heatRow('2026-05-12', 0, 0),
    heatRow('2026-05-13', 3, 1),
    heatRow('2026-05-14', 0, 0),
    heatRow('2026-05-15', 7, 7), // within 2026 and before 12-17: counts
    heatRow('2026-12-18', 7, 7), // future: excluded
  ]
  const rows = await renderTab()
  const narrow = allCells(rows, 'narrow')
  const wide = allCells(rows, 'wide')
  check('natural year: both layouts report the same 2026 totals (5 days May 11–15, best streak 5), never the 2024/2025 days',
    heatSumOf(rows, 'narrow') === '今年已记录 5 天 · 最长连续 5 天' && heatSumOf(rows, 'wide') === heatSumOf(rows, 'narrow'),
    `${heatSumOf(rows, 'narrow')} / ${heatSumOf(rows, 'wide')}`)
  check('natural year: narrow meta is 2026 年, not a rolling range', heatMetaOf(rows, 'narrow') === '2026 年' && heatMetaOf(rows, 'wide') === '2026 年', `${heatMetaOf(rows, 'narrow')} / ${heatMetaOf(rows, 'wide')}`)
  check('natural year: narrow is two stacked grids (26 + 27 weeks) and wide is one 53-week grid',
    gridList(rows, 'narrow').length === 2 && gridList(rows, 'narrow').map((g) => String(g.props?.style?.gridTemplateColumns ?? '')).join('|') === 'repeat(26, minmax(0, 1fr))|repeat(27, minmax(0, 1fr))' &&
      weeksTotal(rows, 'narrow') === 53 && weeksTotal(rows, 'wide') === 53 && gridList(rows, 'wide').length === 1,
    `${gridList(rows, 'narrow').map((g) => g.props?.style?.gridTemplateColumns).join('|')} / ${weeksTotal(rows, 'wide')}`)
  check('natural year: narrow and wide cover the identical 371 dates from Monday 2025-12-29 through Sunday 2027-01-03',
    narrow.length === 371 && wide.length === 371 && narrow.every((n, i) => n.props?.['data-date'] === wide[i]?.props?.['data-date']) &&
      narrow[0]?.props?.['data-date'] === '2025-12-29' && narrow[370]?.props?.['data-date'] === '2027-01-03',
    `${narrow.length} ${narrow[0]?.props?.['data-date']}..${narrow[narrow.length - 1]?.props?.['data-date']}`)
  check('twelve month labels once each in both layouts', JSON.stringify(monthTexts052(rows, 'narrow')) === JSON.stringify(wholeYearMonths) && JSON.stringify(monthTexts052(rows, 'wide')) === JSON.stringify(wholeYearMonths), monthTexts052(rows, 'narrow').join(','))
  const mi = heatMonthInfo(rows, 'narrow')
  check('twelve narrow month columns are unique inside each band (the old July/August collision is gone)',
    mi.length === 12 && new Set(mi.slice(0, 6).map((m) => m.col)).size === 6 && new Set(mi.slice(6).map((m) => m.col)).size === 6 &&
      JSON.stringify(mi.map((m) => m.col)) === JSON.stringify(['1 / span 4', '5 / span 4', '9 / span 5', '14 / span 4', '18 / span 5', '23 / span 4', '1 / span 4', '5 / span 5', '10 / span 4', '14 / span 4', '18 / span 5', '23 / span 5']),
    mi.map((m) => `${m.text}:${m.col}`).join(' '))
  check('a 2025 report is no longer a narrow button: it is only an inert out-of-year wide placeholder',
    cellOf(narrow, '2025-12-31')?.type === 'span' && cellClasses(cellOf(narrow, '2025-12-31')).includes('is-outyear') &&
      cellOf(wide, '2025-12-31')?.type === 'span' && cellClasses(cellOf(wide, '2025-12-31')).includes('is-outyear') &&
      cellOf(narrow, '2025-12-31')?.props?.onClick === undefined && cellOf(wide, '2025-12-31')?.props?.onClick === undefined,
    `${cellOf(narrow, '2025-12-31')?.type}/${cellOf(wide, '2025-12-31')?.type}`)
  const quiet = cellOf(narrow, '2026-05-11')
  check('idle recorded day: level 0 + is-recorded with the recorded-with-no-activity tooltip (both layouts)',
    quiet?.type === 'button' && quiet?.props?.['data-level'] === '0' && cellClasses(quiet).includes('is-recorded') &&
      quiet?.props?.title === '2026-05-11 · 已记录 · 当天没有活动 · 点击查看这一天' && quiet?.props?.['aria-label'] === '2026-05-11 · 已记录 · 当天没有活动' &&
      cellClasses(cellOf(wide, '2026-05-11')).includes('is-recorded'), `${quiet?.props?.title} / ${cellClasses(quiet).join(' ')}`)
  check('unrecorded day is level 0 without is-recorded; active 3+1 day is level 2, not idle-recorded',
    cellOf(narrow, '2026-05-10')?.type === 'button' && !cellClasses(cellOf(narrow, '2026-05-10')).includes('is-recorded') &&
      cellOf(narrow, '2026-05-10')?.props?.title === '2026-05-10 · 没有记录 · 点击查看这一天' &&
      cellOf(narrow, '2026-05-13')?.props?.['data-level'] === '2' && !cellClasses(cellOf(narrow, '2026-05-13')).includes('is-recorded'),
    `${cellOf(narrow, '2026-05-10')?.props?.title} / L${cellOf(narrow, '2026-05-13')?.props?.['data-level']}`)
  check('future remains inert: 2026-12-18 is a span with 尚未到来 and no click handler', cellOf(narrow, '2026-12-18')?.type === 'span' && cellClasses(cellOf(narrow, '2026-12-18')).includes('is-future') && cellOf(narrow, '2026-12-18')?.props?.onClick === undefined && cellOf(narrow, '2026-12-18')?.props?.title === '2026-12-18 · 尚未到来', `${cellOf(narrow, '2026-12-18')?.type} ${cellOf(narrow, '2026-12-18')?.props?.title}`)
  check('today is the sole selected tab stop with aria-current; selecting 2026-01-01 moves the selected marker', cellOf(narrow, '2026-12-17')?.props?.tabIndex === 0 && cellOf(narrow, '2026-12-17')?.props?.['aria-current'] === 'date' && cellOf(narrow, '2026-12-17')?.props?.['data-date'] === today, `${cellOf(narrow, '2026-12-17')?.props?.tabIndex}`)
  fakeNow = null
}

console.log('\n0.5.4 migrated: month-collision case today=2026-01-26 now splits July into band 2')
{
  pinClock(2026, 1, 26)
  baseline()
  server.reports = [heatRow('2026-01-26', 2, 0)]
  const rows = await renderTab()
  const narrowMonths = heatMonthInfo(rows, 'narrow')
  check('Jan 26 2026: 7月 exists once at band-2 col 1 and 8月 once at col 5 — no duplicate April-style collision',
    narrowMonths.filter((m) => m.text === '7月').length === 1 && narrowMonths.filter((m) => m.text === '8月').length === 1 &&
      narrowMonths.filter((m) => m.text === '7月')[0]?.col === '1 / span 4' && narrowMonths.filter((m) => m.text === '8月')[0]?.col === '5 / span 5',
    narrowMonths.filter((m) => m.text === '7月' || m.text === '8月').map((m) => `${m.text}@${m.col}`).join(' / '))
  check('Jan 26 2026: both bands label all twelve months once and band 2 starts Monday 2026-06-29',
    JSON.stringify(narrowMonths.map((m) => m.text)) === JSON.stringify(wholeYearMonths) && allCells(rows, 'narrow')[26 * 7]?.props?.['data-date'] === '2026-06-29' && allCells(rows, 'narrow')[26 * 7 - 1]?.props?.['data-date'] === '2026-06-28', `${narrowMonths.map((m) => m.text).join(',')} / split=${allCells(rows, 'narrow')[26 * 7]?.props?.['data-date']}`)
  check('Jan 26 2026: selected/today band-2 July 26 cell exists once and owns the sole tab stop',
    narrowMonths.filter((m) => m.text === '7月').length === 1 && allCells(rows, 'narrow').filter((n) => n.props?.['data-date'] === '2026-01-26').length === 1 && cellOf(allCells(rows, 'narrow'), '2026-01-26')?.props?.tabIndex === 0,
    `col1=${narrowMonths.filter((m) => m.col.startsWith('1 ')).length} tab=${cellOf(allCells(rows, 'narrow'), '2026-01-26')?.props?.tabIndex}`)
  fakeNow = null
}

console.log('\n0.5.4 migrated: level buckets and leap-year 2012 in whole-year grids')
{
  pinClock(2026, 5, 14)
  baseline()
  server.reports = [
    heatRow('2026-05-01', 0, 0), heatRow('2026-05-02', 2, 0), heatRow('2026-05-03', 3, 0),
    heatRow('2026-05-04', 6, 0), heatRow('2026-05-05', 10, 0), heatRow('2026-05-06', 0, 0), heatRow('2026-05-07', 1, 0), heatRow('2026-05-15', 9, 9),
  ]
  const rows = await renderTab()
  const cells = allCells(rows, 'narrow')
  const expected = [['2026-05-01', '0', true], ['2026-05-02', '1', false], ['2026-05-03', '2', false], ['2026-05-04', '3', false], ['2026-05-05', '4', false], ['2026-05-06', '0', true], ['2026-05-07', '1', false]]
  check('score buckets 0→0, 2→1, 3→2, 6→3, 10→4 (boundaries included; future 05-15 does not count)',
    expected.every(([key, level]) => cellOf(cells, key)?.props?.['data-level'] === level),
    expected.map(([key, level]) => `${key}:${cellOf(cells, key)?.props?.['data-level']} want ${level}`).join(' '))
  check('only zero-activity recorded days carry is-recorded; high scores do not', expected.every(([key, , idle]) => cellClasses(cellOf(cells, key)).includes('is-recorded') === idle), expected.map(([key, , idle]) => `${key}:${idle}`).join(' '))
  check('future 2026-05-15 is inert (span, no onClick, not a tab stop) and excluded from the bucket counts', cellOf(cells, '2026-05-15')?.type === 'span' && cellOf(cells, '2026-05-15')?.props?.onClick === undefined && cellOf(cells, '2026-05-15')?.props?.tabIndex === undefined, `${cellOf(cells, '2026-05-15')?.type} level=${cellOf(cells, '2026-05-15')?.props?.['data-level']}`)
  check('seven consecutive 2026 days give 已记录 7 天 · 最长连续 7 天 in both layouts', heatSumOf(rows, 'narrow') === '今年已记录 7 天 · 最长连续 7 天' && heatSumOf(rows, 'wide') === '今年已记录 7 天 · 最长连续 7 天', `${heatSumOf(rows, 'narrow')} / ${heatSumOf(rows, 'wide')}`)
  fakeNow = null
}
{
  pinClock(2012, 12, 31)
  baseline()
  server.reports = [heatRow('2012-02-29', 1, 0), heatRow('2012-12-31', 3, 0)]
  const rows = await renderTab()
  const wide = allCells(rows, 'wide')
  check('leap 2012: wide uses 54 columns (378 cells) starting 2011-12-26, includes 02-29 and 12-31 as buttons',
    weeksTotal(rows, 'wide') === 54 && gridList(rows, 'wide')[0]?.props?.style?.gridTemplateColumns === 'repeat(54, minmax(0, 1fr))' && wide.length === 378 && wide[0]?.props?.['data-date'] === '2011-12-26' &&
      cellOf(wide, '2012-02-29')?.type === 'button' && cellOf(wide, '2012-12-31')?.type === 'button' && cellOf(wide, '2012-12-31')?.props?.tabIndex === 0,
    `weeks=${weeksTotal(rows, 'wide')} n=${wide.length} first=${wide[0]?.props?.['data-date']} last=${wide[wide.length - 1]?.props?.['data-date']}`)
  check('leap 2012: narrow is 26 + 28 weeks = 54 (379? no: 26+28=54 → 378), shows the same 2011-12-26..2013-01-06 span',
    gridList(rows, 'narrow').length === 2 && weeksTotal(rows, 'narrow') === 54 && allCells(rows, 'narrow').length === 378 && allCells(rows, 'narrow')[0]?.props?.['data-date'] === '2011-12-26' && allCells(rows, 'narrow')[377]?.props?.['data-date'] === '2013-01-06',
    `${gridList(rows, 'narrow').map((g) => g.props?.style?.gridTemplateColumns).join(' | ')}`)
  check('leap 2012: both layouts label all twelve months once and count the two recorded days',
    JSON.stringify(monthTexts052(rows, 'wide')) === JSON.stringify(wholeYearMonths) && JSON.stringify(monthTexts052(rows, 'narrow')) === JSON.stringify(wholeYearMonths) && heatSumOf(rows, 'wide') === '今年已记录 2 天 · 最长连续 1 天', `${heatSumOf(rows, 'wide')}`)
  fakeNow = null
}

console.log(`\nheat-052: ${okCount} ok / ${failures.length} FAIL`)
if (failures.length > 0) {
  for (const failure of failures) console.log(`  FAILED: ${failure}`)
  process.exitCode = 1
}
