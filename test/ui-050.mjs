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
  console, URL, JSON, Date, String, Number, Array, Object, Set, Promise, Math,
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
function check(name, condition, detail = '') {
  if (condition) {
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

// ───────────────────────────── 0.5.0 independent checks ─────────────────────
const byClass = (rows, cls) => rowsByClass(rows, cls)
const itemNodes = (rows) => byClass(rows, 'dsh-dr-item')
const chipByText = (rows, label) => byClass(rows, 'dsh-dr-chip').find((n) => textOf(n) === label)
const postBodies = (path) => posts.filter((p) => p.path === path).map((p) => p.body)
const fieldInput = (rows, predicate) => inputsOf(rows).find(predicate)
const press = async (node) => { node?.props?.onClick?.({ preventDefault() {} }); await sleep(20); return rerender() }
const submit = async (node) => {
  node?.props?.onSubmit?.({ preventDefault() {} })
  await sleep(60)
  return rerender()
}
const manageRows = async (tab) => openManagePane(tab)
const errorText = (rows) => rowsByClass(rows, 'dsh-dr-inlineerror').concat(rowsByClass(rows, 'dsh-dr-sheeterror'), rowsByClass(rows, 'dsh-dr-banner')).map(textOf).join(' | ')

const baselineCategories = () => [
  { key: 'work', label: '工作', builtin: true },
  { key: 'study', label: '学习', builtin: true },
  { key: 'research', label: '个人研究', builtin: true },
]

async function categoriesReadAndScopeTests() {
  baseline({
    categories: baselineCategories().concat([{ key: 'reading', label: '阅读', builtin: false }]),
    calendarCategories: ['work'],
  })
  let rows = await renderTab()
  rows = await manageRows('分类')
  console.log('\n0.5.0 UI categories: load + built-in protection + calendar scope')
  check('configured category tab is visible and lists all four categories', byClass(rows, 'dsh-dr-catrow').length === 4 && hasText(rows, '阅读'), `rows=${byClass(rows, 'dsh-dr-catrow').length}`)
  check('settings category tab count reflects host categories', tabCount(rows, '分类') === '4', tabCount(rows, '分类'))
  const workRow = byClass(rows, 'dsh-dr-catrow').find((n) => textOf(n).startsWith('工作'))
  const readingRow = byClass(rows, 'dsh-dr-catrow').find((n) => textOf(n).includes('阅读'))
  check('built-in category is labelled and has no delete button', byClass(flatten(workRow), 'dsh-dr-catlock').some((n) => textOf(n) === '默认分类') && buttonsOf(flatten(workRow)).every((b) => labelOf(b) !== '删除'))
  check('custom category exposes rename and delete controls', buttonsOf(flatten(readingRow)).some((b) => labelOf(b) === '改名') && buttonsOf(flatten(readingRow)).some((b) => labelOf(b) === '删除'))
  const chipsInScope = () => byClass(rows, 'dsh-dr-chip')
  let scopeChips = chipsInScope()
  check('calendar scope chips mirror calendarCategories from GET categories', chipsInScope().length === 4 && textOf(chipsInScope().find((n) => n.props?.['aria-pressed'])) === '工作')
  const researchChip = scopeChips.find((n) => textOf(n) === '个人研究')
  rows = await press(researchChip)
  const scopePosts = postBodies('categories').filter((body) => body?.op === 'calendar-scope')
  check('clicking a category chip posts calendar-scope with both old and new keys', JSON.stringify(scopePosts[scopePosts.length - 1]?.categories) === JSON.stringify(['work', 'research']), JSON.stringify(scopePosts))
  check('fake host persisted the calendar scope and the UI redraws both chips pressed', JSON.stringify(server.calendarCategories) === JSON.stringify(['work', 'research']) && chipsInScope().filter((n) => n.props?.['aria-pressed'] === true).map(textOf).join(',') === '工作,个人研究')
}

async function categoriesMutationTests() {
  console.log('\n0.5.0 UI categories: rename / add / delete happy paths and errors')
  baseline()
  let rows = await renderTab()
  rows = await manageRows('分类')
  let renameReading = buttonsOf(rows).find((b) => String(b.props?.id ?? '').endsWith('-cat-renamebtn-study'))
  rows = await press(renameReading)
  let renameInput = fieldInput(rows, (n) => String(n.props?.id ?? '').endsWith('-cat-rename-study'))
  check('clicking 改名 opens an inline input prefilled with the current label', renameInput !== undefined && renameInput.props?.value === '学习')
  rows = await typeInto(renameInput, '读书')
  const renameForm = byClass(rows, 'dsh-dr-catedit')[0]
  rows = await submit(renameForm)
  const renamePost = postBodies('categories').filter((b) => b?.op === 'rename').pop()
  check('confirming rename posts the key and trimmed label', renamePost?.key === 'study' && renamePost?.label === '读书', JSON.stringify(renamePost))
  check('renamed label is shown without a stale input', byClass(rows, 'dsh-dr-catedit').length === 0 && hasText(rows, '读书') && !byClass(rows, 'dsh-dr-catrow').some((n) => textOf(n).startsWith('学习')))

  rows = await press(buttonsOf(rows).find((b) => labelOf(b) === '＋ 添加分类'))
  let addForm = byClass(rows, 'dsh-dr-addform')[0]
  const addInput = inputsOf(flatten(addForm)).find((n) => n.props?.['aria-label'] === '分类名称')
  rows = await typeInto(addInput, '阅读')
  rows = await submit(byClass(rows, 'dsh-dr-addform')[0])
  const addPost = postBodies('categories').filter((b) => b?.op === 'add').pop()
  check('adding a category posts the trimmed label and shows it as custom', addPost?.label === '阅读' && byClass(rows, 'dsh-dr-catrow').some((n) => textOf(n).includes('阅读') && textOf(n).includes('我添加的')))
  check('category count increments after add', tabCount(rows, '分类') === '4', tabCount(rows, '分类'))

  const customRow = byClass(rows, 'dsh-dr-catrow').find((n) => textOf(n).includes('阅读'))
  rows = await press(buttonsOf(flatten(customRow)).find((b) => labelOf(b) === '删除'))
  check('delete asks for inline confirmation before posting', hasText(rows, '确认删除') || byClass(rows, 'dsh-dr-confirmrow').length > 0)
  // Server refuses a referenced category; the UI must keep the row and show the
  // localised category-in-use reason instead of silently dropping it.
  server.categoryPostFail = { status: 409, body: { ok: false, code: 'category-in-use', error: 'still referenced' } }
  rows = await press(byClass(rows, 'dsh-dr-confirmrow')[0] && buttonsOf(flatten(byClass(rows, 'dsh-dr-confirmrow')[0])).find((b) => labelOf(b) === '删除'))
  check('category-in-use error is mapped to the localised explanation and the row stays', errorText(rows).includes('这个分类仍被条目、目录、推送目标或日历范围使用') && byClass(rows, 'dsh-dr-catrow').some((n) => textOf(n).includes('阅读')), errorText(rows))
  server.categoryPostFail = null
  const confirmRow = byClass(rows, 'dsh-dr-confirmrow')[0]
  rows = await press(buttonsOf(flatten(confirmRow)).find((b) => labelOf(b) === '删除'))
  check('clearing the server error lets a retry delete the category and remove its row', !server.categories.some((c) => c.key === 'custom-1') && !byClass(rows, 'dsh-dr-catrow').some((n) => textOf(n).includes('阅读')))
}

async function entryEditTests() {
  console.log('\n0.5.0 UI entries: inline edit validation, failure retention, save')
  baseline({
    entries: [
      { id: 'e-aaa', date: YESTERDAY, kind: 'done', text: '把面板重写了一遍', category: 'work', createdAt: 111 },
      { id: 'e-bbb', date: YESTERDAY, kind: 'note', text: '明天再补测试', category: 'research', createdAt: 222 },
    ],
  })
  let rows = await renderTab()
  rows = await manageRows('手动录入')
  check('manage entries pane renders two editable rows with side actions', itemNodes(rows).length === 2 && buttonsOf(rows).filter((b) => labelOf(b) === '编辑').length === 2)
  const editA = buttonsOf(rows).find((b) => String(b.props?.id ?? '').endsWith('-edit-e-aaa'))
  rows = await press(editA)
  let editForm = byClass(rows, 'dsh-dr-editform')[0]
  let textarea = rows.find((n) => n.type === 'textarea' && String(n.props?.id ?? '').endsWith('-edit-text'))
  check('clicking 编辑 opens one inline form prefilled with entry text/kind/category', byClass(rows, 'dsh-dr-editform').length === 1 && textarea?.props?.value === '把面板重写了一遍' && byClass(rows, 'dsh-dr-itemediting').length === 1)
  rows = await typeInto(textarea, '   ')
  check('blank edit disables submit', byClass(rows, 'dsh-dr-editform')[0]?.props?.children?.find?.((c) => c?.props?.className === 'dsh-dr-formactions')?.props?.children?.find?.((c) => c?.props?.type === 'submit')?.props?.disabled === true)
  rows = await submit(byClass(rows, 'dsh-dr-editform')[0])
  check('forced submit of blank edit is rejected locally and posts nothing', errorText(rows).includes('内容不能为空') && postBodies('entries').length === 0 && byClass(rows, 'dsh-dr-editform').length === 1, errorText(rows))
  textarea = rows.find((n) => n.type === 'textarea' && String(n.props?.id ?? '').endsWith('-edit-text'))
  rows = await typeInto(textarea, '  修改后的工作复盘  ')
  const kindSelect = selectNamed(rows, '这一笔是')
  rows = await (async () => { kindSelect?.props?.onChange?.({ target: { value: 'note' } }); await sleep(10); return rerender() })()
  const categorySelect = selectNamed(rows, '归到')
  rows = await (async () => { categorySelect?.props?.onChange?.({ target: { value: 'research' } }); await sleep(10); return rerender() })()
  check('edit selects offer current categories and keep chosen values', selectNamed(rows, '这一笔是')?.props?.value === 'note' && selectNamed(rows, '归到')?.props?.value === 'research' && optionTexts(selectNamed(rows, '归到')).includes('个人研究'))
  server.failWith = 'entries boom'
  rows = await submit(byClass(rows, 'dsh-dr-editform')[0])
  check('failed edit keeps the form, typed text and original entry; shows the error', errorText(rows).includes('entries boom') && byClass(rows, 'dsh-dr-editform').length === 1 && rows.find((n) => n.type === 'textarea' && String(n.props?.id ?? '').endsWith('-edit-text'))?.props?.value === '  修改后的工作复盘  ' && server.entries.find((e) => e.id === 'e-aaa')?.text === '把面板重写了一遍', errorText(rows))
  server.failWith = ''
  rows = await submit(byClass(rows, 'dsh-dr-editform')[0])
  const editPost = postBodies('entries').filter((b) => b?.id === 'e-aaa').pop()
  check('successful edit posts id/date with trimmed text and chosen kind/category', editPost?.date === YESTERDAY && editPost?.text === '修改后的工作复盘' && editPost?.kind === 'note' && editPost?.category === 'research' && editPost?.createdAt === undefined, JSON.stringify(editPost))
  check('saved entry replaces the row text and closes the edit form with a toast', byClass(rows, 'dsh-dr-editform').length === 0 && hasText(rows, '修改后的工作复盘') && hasText(rows, '已保存修改。') && server.entries.find((e) => e.id === 'e-aaa')?.createdAt === 111)

  // Cancel must not post and must restore the original row.
  rows = await press(buttonsOf(rows).find((b) => String(b.props?.id ?? '').endsWith('-edit-e-bbb')))
  await sleep(5)
  rows = await rerender()
  const cancel = buttonsOf(byClass(rows, 'dsh-dr-editform')[0] ? flatten(byClass(rows, 'dsh-dr-editform')[0]) : rows).find((b) => labelOf(b) === '取消')
  rows = await press(cancel)
  check('cancel closes the editor without posting and leaves the original text', byClass(rows, 'dsh-dr-editform').length === 0 && postBodies('entries').filter((b) => b?.id === 'e-bbb').length === 0 && hasText(rows, '明天再补测试'))
}

async function targetScopeUiTests() {
  console.log('\n0.5.0 UI push targets: per-target category chips and new-target categories')
  baseline({ categories: baselineCategories() })
  let rows = await renderTab()
  rows = await manageRows('推送地址')
  check('target rows show 全部类别 for empty scope and the named category for a scoped target', byClass(rows, 'dsh-dr-range').map(textOf).join(' | ') === '全部类别 | 工作', byClass(rows, 'dsh-dr-range').map(textOf).join(' | '))
  const targetItem = (label) => itemNodes(rows).find((n) => textOf(n).includes(label))
  let feishu = targetItem('open.feishu.cn')
  let chip = byClass(flatten(feishu), 'dsh-dr-chip').find((n) => textOf(n) === '个人研究')
  rows = await press(chip)
  const togglePost = postBodies('targets').filter((b) => b?.id === 't-aaa').pop()
  check('clicking a target chip posts {id,categories} only for that target', JSON.stringify(togglePost) === JSON.stringify({ id: 't-aaa', categories: ['research'] }), JSON.stringify(togglePost))
  feishu = targetItem('open.feishu.cn')
  check('the updated target range shows 个人研究 and the other target keeps 工作', byClass(flatten(feishu), 'dsh-dr-range').map(textOf).join('') === '个人研究' && JSON.stringify(server.targets.find((t) => t.id === 't-bbb')?.categories) === JSON.stringify(['work']))
  rows = await press(byClass(flatten(feishu), 'dsh-dr-chip').find((n) => textOf(n) === '个人研究'))
  feishu = targetItem('open.feishu.cn')
  check('toggling the only selected target chip off returns it to 全部类别', byClass(flatten(feishu), 'dsh-dr-range').map(textOf).join('') === '全部类别' && JSON.stringify(server.targets.find((t) => t.id === 't-aaa')?.categories) === JSON.stringify([]))

  // Add a WeCom target with one chosen category via the real form and chips.
  rows = await press(buttonsOf(rows).find((b) => labelOf(b) === '＋ 添加地址'))
  let form = byClass(rows, 'dsh-dr-addform')[0]
  let urlInput = inputsOf(flatten(form)).find((n) => n.props?.type !== 'checkbox')
  rows = await typeInto(urlInput, 'https://example.test/hook')
  form = byClass(rows, 'dsh-dr-addform')[0]
  const kindSelect = selectsOf(flatten(form)).find((sel) => optionTexts(sel).includes('Webhook'))
  kindSelect?.props?.onChange?.({ target: { value: 'wecom' } })
  await sleep(10)
  rows = await rerender()
  form = byClass(rows, 'dsh-dr-addform')[0]
  const studyChip = byClass(flatten(form), 'dsh-dr-chip').find((n) => textOf(n) === '学习')
  rows = await press(studyChip)
  form = byClass(rows, 'dsh-dr-addform')[0]
  check('new-target form lets multiple categories be selected before save', byClass(flatten(form), 'dsh-dr-chip').find((n) => textOf(n) === '学习')?.props?.['aria-pressed'] === true)
  rows = await submit(byClass(rows, 'dsh-dr-addform')[0])
  const addPost = postBodies('targets').filter((b) => b?.url === 'https://example.test/hook').pop()
  check('new WeCom target posts its selected categories', addPost?.kind === 'wecom' && JSON.stringify(addPost?.categories) === JSON.stringify(['study']), JSON.stringify(addPost))
  const newItem = targetItem('example.test')
  check('new target appears with its selected category and active badge', newItem !== undefined && byClass(flatten(newItem), 'dsh-dr-range').map(textOf).join('') === '学习' && server.targets.some((t) => t.label === 'example.test' && JSON.stringify(t.categories) === JSON.stringify(['study'])))
  rows = await rerender()
  form = byClass(rows, 'dsh-dr-addform')[0]
  check('chips for the new target use dynamic categories including renamed/custom labels when present', form === undefined || byClass(flatten(form), 'dsh-dr-chip').some((n) => textOf(n) === '学习'))
}

/** Register every rendered control by its DOM id as a stand-in focus target. */
function installFocusTargets(rows) {
  for (const row of rows) {
    const id = row.props?.id
    if (typeof id !== 'string' || id.length === 0) continue
    if (row.type !== 'button' && row.type !== 'textarea') continue
    const element = focusables.get(id) ?? { id }
    element.id = id
    element.focus = () => {
      sandbox.document.activeElement = element
      focused.push(id)
    }
    focusables.set(id, element)
  }
}

// 0.5.1 independent report-edit regression: focus continuity in the reset
// confirmation, Escape priority, a failed save and a clean cancel, using a
// real render of the component and the fake host's report-edit route.
async function reportEditFocusAndErrorTests() {
  const ORIGINAL = '# 日报 · 手工正文\n\n## 工作\n\n- 原始手工正文\n'
  const DRAFT = `${ORIGINAL}- 尚未保存的草稿\n`
  baseline()
  server.manualMarkdown = ORIGINAL
  let rows = await renderTab()
  const hook = (value) => rows.find((n) => n.props?.['data-report-edit'] === value)
  check('0.5.1: a manual report shows the edit entry and manual marker', hook('open') !== undefined && hook('manual') !== undefined)
  installFocusTargets(rows)
  hook('open')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  installFocusTargets(rows)
  flushFrames()
  check('0.5.1: the editor opens with the manual report markdown and focuses the textarea',
    hook('dialog') !== undefined && hook('input')?.props?.value === ORIGINAL && sandbox.document.activeElement?.id === hook('input')?.props?.id)

  // Make a dirty draft, then open the reset confirmation.
  hook('input')?.props?.onChange?.({ target: { value: DRAFT } })
  await sleep(10)
  rows = await rerender()
  installFocusTargets(rows)
  hook('reset')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  installFocusTargets(rows)
  flushFrames()
  const cancelId = hook('reset-cancel')?.props?.id
  check('0.5.1: entering reset confirmation focuses a button inside the confirmation group',
    hook('reset-question') !== undefined && hook('reset-confirm') !== undefined &&
    sandbox.document.activeElement?.id === cancelId && cancelId !== undefined)

  // Escape while focus is inside the dialog: only leave the confirmation,
  // keep the dialog and the unsaved draft, and return focus to 恢复自动生成.
  rows.find((n) => n.type === 'div' && classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  await sleep(10)
  rows = await rerender()
  installFocusTargets(rows)
  flushFrames()
  check('0.5.1: Escape in reset confirmation keeps the dialog and draft, returns focus to reset',
    hook('dialog') !== undefined && hook('reset-confirm') === undefined && hook('reset-question') === undefined &&
    hook('input')?.props?.value === DRAFT && sandbox.document.activeElement?.id === hook('reset')?.props?.id,
    JSON.stringify({ dialog: hook('dialog') !== undefined, confirm: hook('reset-confirm') !== undefined, question: hook('reset-question') !== undefined, draft: hook('input')?.props?.value, active: sandbox.document.activeElement?.id, resetId: hook('reset')?.props?.id }))
  check('0.5.1: Escape in reset confirmation posts nothing', posts.filter((p) => p.path === 'report-edit').length === 0)

  // The explicit Cancel in the confirmation has the same focus target.
  hook('reset')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  installFocusTargets(rows)
  flushFrames()
  hook('reset-cancel')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  installFocusTargets(rows)
  flushFrames()
  check('0.5.1: cancelling reset confirmation keeps the dialog/draft and focuses the reset button again',
    hook('dialog') !== undefined && hook('reset-confirm') === undefined && hook('input')?.props?.value === DRAFT &&
    sandbox.document.activeElement?.id === hook('reset')?.props?.id)

  // Failed save: keep dialog and draft, show an alert, and report the exact body.
  server.reportEditFails = true
  const editsBeforeFail = posts.filter((p) => p.path === 'report-edit').length
  hook('save')?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  installFocusTargets(rows)
  flushFrames()
  const failedPost = posts.filter((p) => p.path === 'report-edit').pop()
  const alerts = rows.filter((n) => n.props?.role === 'alert').map(textOf)
  check('0.5.1: a failed save keeps the dialog and draft, shows 保存失败，请重试。 and posts the draft once',
    hook('dialog') !== undefined && hook('input')?.props?.value === DRAFT &&
    alerts.includes('保存失败，请重试。') && posts.filter((p) => p.path === 'report-edit').length === editsBeforeFail + 1 &&
    failedPost?.body?.date === YESTERDAY && failedPost?.body?.markdown === DRAFT)
  server.reportEditFails = false

  // Cancel discards the draft, closes the dialog and returns focus to the
  // element that opened it, without an extra request.
  const beforeCancel = posts.filter((p) => p.path === 'report-edit').length
  hook('cancel')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  installFocusTargets(rows)
  flushFrames()
  check('0.5.1: cancel closes the dialog without a request and returns focus to the edit entry',
    hook('dialog') === undefined && posts.filter((p) => p.path === 'report-edit').length === beforeCancel &&
    sandbox.document.activeElement?.id === hook('open')?.props?.id)
}

async function main() {
  await categoriesReadAndScopeTests()
  await categoriesMutationTests()
  await entryEditTests()
  await targetScopeUiTests()
  await reportEditFocusAndErrorTests()
  console.log(`\n0.5.0 independent UI checks: ${passed + failures.length} total, ${passed} ok, ${failures.length} FAIL`)
  if (failures.length > 0) {
    for (const f of failures) console.log('  failed: ' + f)
    process.exitCode = 1
  }
}

// The copied harness's check() prints but does not keep a separate pass count;
// count printed "ok" lines by wrapping console.log would be brittle. Track the
// successful checks in our own thin wrapper instead.
let passed = 0
const originalCheck = check
check = function (name, condition, detail) {
  const before = failures.length
  originalCheck(name, condition, detail)
  if (failures.length === before) passed += 1
}

await main()
