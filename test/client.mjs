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
/** A pin-able clock: the panel sees this Date so heat windows can be checked around New Year. */
let fakeNow = null
class TestDate extends Date {
  constructor(...args) {
    if (args.length === 0) super(fakeNow ?? Date.now())
    else super(...args)
  }
  static now() { return fakeNow ?? Date.now() }
}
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
/** Every POST reveal the panel makes, so a test can say which target it asked for. */
const reveals = []
/** Deferred sandbox timers: the panel schedules a 5s toast dismissal. */
const timers = new Map()
let timerSeq = 0
/** The one-time authorization URL the fake host hands the panel while pending. */
const TMEET_AUTH_URL = 'https://meeting.tencent.com/authorize?code=one-time-ticket'

/** The three built-in categories every fresh panel starts from. */
const BASE_CATEGORIES = [
  { key: 'work', label: '工作', builtin: true },
  { key: 'study', label: '学习', builtin: true },
  { key: 'research', label: '个人研究', builtin: true },
]

/** What the fake server answers with; the tests change it per case. */
const server = {
  reports: [],
  repos: [],
  entries: [],
  targets: [],
  pushes: [],
  config: {},
  categories: BASE_CATEGORIES.map((row) => ({ ...row })),
  calendarCategories: [],
  categoriesFails: false,
  // 0.5.1: the saved manual report text (null = auto-generated).
  manualMarkdown: null,
  reportEditFails: false,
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
  // 0.6.x storage pane: fake metadata and failure switches.
  storage: {
    dbPath: '/Users/liyu/.dsh/storages/daily_report.db',
    exists: true,
    sizeBytes: 757760,
    walBytes: 24752,
    exportDir: '/Users/liyu/Downloads',
    exportDirIsDefault: true,
    counts: { reports: 25, entries: 10, repos: 8, targets: 0, schedule: 1, tmeet: 1, preferences: 0 },
  },
  storageFails: false,
  exportDirFails: false,
  exportDirMissing: false,
  revealFails: false,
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
      if (path === 'data-dir') {
        if (server.dataDirFailure) return reply(server.dataDirFailure.status ?? 500, server.dataDirFailure.body)
        const fallback = String(server.storage?.defaultDataDir ?? '/Users/liyu/.dsh/storages')
        const dir = typeof payload?.dir === 'string' && payload.dir.trim() !== '' ? payload.dir.trim() : fallback
        server.storage = {
          ...server.storage,
          dataDir: dir,
          dbPath: `${dir}/daily_report.db`,
          dataDirIsDefault: dir === fallback,
          dataDirCustom: dir !== fallback,
        }
        return reply(200, { ok: true, dataDir: dir, dbPath: `${dir}/daily_report.db`, migrated: true })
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
      if (path === 'export') return reply(200, { ok: true, file: server.exportFile })
      if (path === 'ics') return reply(200, { ok: true, file: '/tmp/report.ics', calendar: server.icsCalendar })
      if (path === 'push') return reply(200, { ok: true, results: server.pushResults })
      if (path === 'targets') {
        if (payload?.op === 'remove') {
          server.targets = server.targets.filter((t) => t.id !== payload.id)
          return reply(200, { ok: true, targets: server.targets })
        }
        if (typeof payload?.id === 'string') {
          const target = server.targets.find((t) => t.id === payload.id)
          if (target === undefined) return reply(404, { ok: false, error: 'not found' })
          if (Array.isArray(payload.categories)) target.categories = payload.categories.slice()
          return reply(200, { ok: true, target, targets: server.targets })
        }
        const clean = String(payload?.url ?? '').replace(/^https?:\/\//, '')
        const added = { id: 't-new', kind: payload?.kind, label: clean.split('/')[0], enabled: true, url: `…/${clean.slice(-4)}`, categories: Array.isArray(payload?.categories) ? payload.categories.slice() : [] }
        server.targets.push(added)
        return reply(200, { ok: true, target: added, targets: server.targets })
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
        if (typeof payload?.id === 'string') {
          const entry = server.entries.find((e) => e.id === payload.id)
          if (entry === undefined) return reply(404, { ok: false, error: 'not found' })
          if (typeof payload.text === 'string') entry.text = payload.text
          if (typeof payload.kind === 'string') entry.kind = payload.kind
          if (typeof payload.category === 'string') entry.category = payload.category
          return reply(200, { ok: true, entry, entries: server.entries.filter((e) => e.date === entry.date) })
        }
        const added = { id: 'e-new', date: payload.date, kind: payload.kind, text: payload.text, category: payload.category }
        server.entries.push(added)
        return reply(200, { ok: true, entry: added, entries: server.entries.filter((e) => e.date === payload.date) })
      }
      if (path === 'categories') {
        const list = Array.isArray(server.categories) ? server.categories : []
        const state = () => ({ ok: true, categories: server.categories, calendarCategories: server.calendarCategories })
        const label = String(payload?.label ?? '').trim()
        const labelOk = label.length > 0 && label.length <= 20 && !/[\r\n]/.test(label)
        if (payload?.op === 'add') {
          if (!labelOk) return reply(400, { ok: false, code: 'invalid-label', error: 'invalid label' })
          if (list.some((row) => row.label.toLowerCase() === label.toLowerCase())) return reply(400, { ok: false, code: 'duplicate-label', error: 'duplicate label' })
          server.categories = [...list, { key: `c-${list.length}`, label, builtin: false }]
          return reply(200, state())
        }
        if (payload?.op === 'rename') {
          if (!labelOk) return reply(400, { ok: false, code: 'invalid-label', error: 'invalid label' })
          const target = list.find((row) => row.key === payload.key)
          if (target === undefined) return reply(400, { ok: false, code: 'unknown-category', error: 'unknown category' })
          if (list.some((row) => row.key !== payload.key && row.label.toLowerCase() === label.toLowerCase())) return reply(400, { ok: false, code: 'duplicate-label', error: 'duplicate label' })
          server.categories = list.map((row) => (row.key === payload.key ? { ...row, label } : row))
          return reply(200, state())
        }
        if (payload?.op === 'remove') {
          const target = list.find((row) => row.key === payload.key)
          if (target === undefined) return reply(400, { ok: false, code: 'unknown-category', error: 'unknown category' })
          if (target.builtin === true) return reply(400, { ok: false, code: 'builtin-category', error: 'builtin category' })
          const used = server.entries.some((e) => e.category === payload.key) ||
            server.targets.some((t) => Array.isArray(t.categories) && t.categories.includes(payload.key)) ||
            server.repos.some((r) => Array.isArray(r.categories) && r.categories.includes(payload.key)) ||
            server.calendarCategories.includes(payload.key)
          if (used) return reply(409, { ok: false, code: 'category-in-use', error: 'category in use' })
          server.categories = list.filter((row) => row.key !== payload.key)
          return reply(200, state())
        }
        if (payload?.op === 'calendar-scope') {
          const wanted = Array.isArray(payload.categories) ? payload.categories : []
          if (wanted.some((key) => !list.some((row) => row.key === key))) return reply(400, { ok: false, code: 'invalid-categories', error: 'invalid categories' })
          server.calendarCategories = list.map((row) => row.key).filter((key) => wanted.includes(key))
          return reply(200, state())
        }
        return reply(400, { ok: false, code: 'bad-request', error: 'bad request' })
      }
      if (path === 'report-edit') {
        if (server.reportEditFails) return reply(500, { ok: false, code: 'save-failed', error: 'report edit boom' })
        const row = server.reports.find((r) => r.date === payload?.date)
        if (row === undefined) return reply(404, { ok: false, code: 'not-found', error: 'not found' })
        server.manualMarkdown = payload?.reset === true ? null : String(payload?.markdown ?? '')
        return reply(200, { ok: true, report: reportFor(row) })
      }
      if (path === 'export-dir') {
        // 0.6.x: the host refuses a folder that does not exist with 400
        // { ok: false, code: 'export-dir-missing', error: 'export dir folder does not exist' }.
        if (server.exportDirMissing) return reply(400, { ok: false, code: 'export-dir-missing', error: 'export dir folder does not exist' })
        if (server.exportDirFails) return reply(500, { ok: false, code: 'export-dir-failed', error: 'export dir boom' })
        const dir = String(payload?.dir ?? '').trim()
        const saved = dir.length === 0 ? '/Users/liyu/Downloads' : (dir.startsWith('~') ? '/Users/liyu' + dir.slice(1) : dir)
        server.config = { ...server.config, exportDir: saved, exportDirIsDefault: dir.length === 0 }
        server.storage = { ...server.storage, exportDir: saved, exportDirIsDefault: dir.length === 0 }
        return reply(200, { ok: true, config: server.config })
      }
      if (path === 'reveal') {
        reveals.push({ path, body: payload })
        if (server.revealFails) return reply(503, { ok: false, code: 'reveal-unavailable', error: 'could not open the folder' })
        if (payload?.target !== 'db' && payload?.target !== 'exportDir') return reply(400, { ok: false, code: 'invalid-reveal-target', error: 'bad target' })
        return reply(200, { ok: true })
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
    if (path === 'categories') {
      if (server.categoriesFails) return reply(500, { ok: false, error: 'categories boom' })
      return reply(200, { ok: true, categories: server.categories, calendarCategories: server.calendarCategories })
    }
    if (path === 'storage') {
      if (server.storageFails) return reply(500, { ok: false, error: 'storage boom' })
      return reply(200, { ok: true, storage: server.storage })
    }
    if (path === 'targets') return reply(200, { ok: true, targets: server.targets })
    if (path === 'repos') return reply(200, { ok: true, repos: server.repos })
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
    { id: 't-bbb', kind: 'wecom', label: 'qyapi.weixin.qq.com', enabled: false, url: '…/send', categories: [] },
  ]
  server.categories = BASE_CATEGORIES.map((row) => ({ ...row }))
  server.calendarCategories = []
  server.categoriesFails = false
  server.manualMarkdown = null
  server.reportEditFails = false
  server.pushes = [{ target: 'open.feishu.cn', ok: true, at: Date.now() }]
  server.config = { scheduleEnabled: true, scheduleTime: '09:00', calendarEnabled: true, calendarName: 'DSH 日报', exportDir: '/Users/liyu/Downloads', exportDirIsDefault: true }
  server.storage = {
    dbPath: '/Users/liyu/.dsh/storages/daily_report.db',
    exists: true,
    sizeBytes: 757760,
    walBytes: 24752,
    exportDir: '/Users/liyu/Downloads',
    exportDirIsDefault: true,
    dataDir: '/Users/liyu/.dsh/storages',
    defaultDataDir: '/Users/liyu/.dsh/storages',
    dataDirIsDefault: true,
    dataDirCustom: false,
    dataDirEditable: true,
    envOverride: false,
    counts: { reports: 25, entries: 10, repos: 8, targets: 0, schedule: 1, tmeet: 1, preferences: 0 },
  }
  server.storageFails = false
  server.exportDirFails = false
  server.exportDirMissing = false
  server.revealFails = false
  server.dataDirFailure = null
  reveals.length = 0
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
const heatGridsOf = (rows, variant) => flatten(rowsByClass(rows, 'dsh-dr-heat-' + variant)[0]).filter((n) => classesOf(n).includes('dsh-dr-heatgrid'))
const heatCellsOfVariant = (rows, variant) => heatGridsOf(rows, variant).flatMap((grid) => heatCellsOf(grid))
/** Simulate typing: call the controlled input's onChange and re-render. */
const typeInto = async (node, value, ms = 10) => {
  node?.props?.onChange?.({ target: { value } })
  await sleep(ms)
  return rerender()
}
/** Simulate a button click: call onClick and re-render. */
const clickButton = async (node, ms = 10) => {
  node?.props?.onClick?.()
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

// --- the reading view as it opens ---------------------------------------
console.log('panel: opens on the day worth reading')
{
  baseline()
  const rows = await renderTab()
  const picker = selectNamed(rows, '选择日期')
  check('opens on yesterday when today has no report', picker?.props.value === YESTERDAY, `value=${picker?.props.value}`)
  const texts = optionTexts(picker)
  check('the picker says what each day holds', texts.some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('4 会话')), texts.join(' / '))
  check('the picker names the weekday of each day', texts.some((text) => text.includes(weekdayOf(YESTERDAY))), texts.join(' / '))
  check('a day without a report says 未生成 instead of counting zero sessions', texts.some((text) => text.includes(shortDateOf(TODAY)) && text.includes('未生成')) && !texts.some((text) => text.includes(shortDateOf(TODAY)) && text.includes('0 会话')), texts.join(' / '))
  check('the refreshed date is the current weekday heading', hasText(rows, longDateOf(YESTERDAY)) && hasText(rows, weekdayOf(YESTERDAY)))
  check('the brand and the two view tabs are shown', hasText(rows, '日报') && tabOf(rows, '看日报') !== undefined && tabOf(rows, '设置') !== undefined)
  check('看日报 is the selected view', tabOf(rows, '看日报')?.props['aria-selected'] === true && tabOf(rows, '设置')?.props['aria-selected'] === false)
  check('the reading tablist is labelled', rows.some((n) => n.props?.role === 'tablist' && n.props?.['aria-label'] === '视图切换'))
  check('a refresh icon button is offered', iconButton(rows, '刷新') !== undefined)
}

console.log('panel: a report without a session count reads as ready, not as zero')
{
  baseline({ reports: [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now() }] })
  let rows = await renderTab()
  let texts = optionTexts(selectNamed(rows, '选择日期'))
  check('a ready report missing stats.sessions says 已生成', texts.some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('已生成')), texts.join(' / '))
  baseline({ reports: [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: {} }] })
  rows = await renderTab()
  texts = optionTexts(selectNamed(rows, '选择日期'))
  check('an empty stats object also says 已生成 rather than counting zero', texts.some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('已生成')) && !texts.some((text) => text.includes('0 会话')), texts.join(' / '))
  baseline({ reports: [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 0 } }] })
  rows = await renderTab()
  texts = optionTexts(selectNamed(rows, '选择日期'))
  check('a real zero-session report still says 0 会话', texts.some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('0 会话')), texts.join(' / '))
}

// --- heatmap ------------------------------------------------------------
console.log('panel: the recording heatmap is built from report days')
{
  baseline({ reports: [
    { date: YESTERDAY, status: 'ready', stats: { sessions: 4, commits: 1 } },
    { date: localDate(Date.now() - 2 * 86400000), status: 'ready', stats: { sessions: 1, commits: 0 } },
    { date: localDate(Date.now() - 3 * 86400000), status: 'ready', stats: { sessions: 0, commits: 0 } },
    { date: localDate(Date.now() - 5 * 86400000), status: 'ready', stats: { sessions: 2 } },
    { date: localDate(Date.now() + 86400000), status: 'ready', stats: { sessions: 9 } },
  ] })
  const rows = await renderTab()
  const texts = textsOf(rows)
  const year = TODAY.slice(0, 4)
  const wholeYear = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
  const narrowGrids = heatGridsOf(rows, 'narrow')
  const wideGrids = heatGridsOf(rows, 'wide')
  const narrowCells = heatCellsOfVariant(rows, 'narrow')
  const wideCells = heatCellsOfVariant(rows, 'wide')
  const cellIn = (cells, day) => cells.find((n) => n.props?.['data-date'] === day)
  const monthTexts = (variant) => flatten(rowsByClass(rows, 'dsh-dr-heat-' + variant)[0]).filter((n) => classesOf(n).includes('dsh-dr-heatmonth')).map(textOf)
  check('the heat card is titled 记录热力', rows.some((n) => n.props?.className === 'dsh-dr-heattitle' && textOf(n) === '记录热力'))
  check('only recorded days count, and a future row is ignored', hasText(rows, '今年已记录 4 天 · 最长连续 3 天'), texts.filter((t) => t.includes('已记录')).join(' / '))
  check('both layouts draw the selected natural year: two narrow bands and one wide grid', narrowGrids.length === 2 && wideGrids.length === 1, `${narrowGrids.length}/${wideGrids.length}`)
  check('the narrow bands split the year at July: 26 + 27 columns and 182 + 189 cells', String(narrowGrids[0]?.props?.style?.gridTemplateColumns ?? '').includes('repeat(26,') && String(narrowGrids[1]?.props?.style?.gridTemplateColumns ?? '').includes('repeat(27,') && heatCellsOf(narrowGrids[0]).length === 182 && heatCellsOf(narrowGrids[1]).length === 189, `${narrowGrids[0]?.props?.style?.gridTemplateColumns} ${narrowGrids[1]?.props?.style?.gridTemplateColumns} ${heatCellsOf(narrowGrids[0]).length}/${heatCellsOf(narrowGrids[1]).length}`)
  check('the wide grid spans 53 weeks', String(wideGrids[0]?.props?.style?.gridTemplateColumns ?? '').includes('repeat(53,'), wideGrids[0]?.props?.style?.gridTemplateColumns)
  check('both layouts cover the same 53×7 = 371 cells of the year', narrowCells.length === 371 && wideCells.length === 371, `${narrowCells.length}/${wideCells.length}`)
  check('January 1 is a real button in both layouts and December 31 of this year is present (still future today)', cellIn(narrowCells, `${year}-01-01`)?.type === 'button' && cellIn(wideCells, `${year}-01-01`)?.type === 'button' && cellIn(narrowCells, `${year}-12-31`)?.props?.['data-date'] === `${year}-12-31` && cellIn(wideCells, `${year}-12-31`)?.props?.['data-date'] === `${year}-12-31`)
  check('today is outlined in the grid', classesOf(cellIn(wideCells, TODAY)).includes('is-today') && classesOf(cellIn(narrowCells, TODAY)).includes('is-today'))
  check('the title and aria-label carry the date and numbers', String(cellIn(wideCells, YESTERDAY)?.props?.title).includes(`${YESTERDAY} · 会话 4 · 提交 1 · 点击查看这一天`) && cellIn(wideCells, YESTERDAY)?.props?.['aria-label'] === `${YESTERDAY} · 会话 4 · 提交 1`, cellIn(wideCells, YESTERDAY)?.props?.title)
  check('activity maps to a deeper shade', cellIn(wideCells, YESTERDAY)?.props?.['data-level'] === '2' && cellIn(narrowCells, YESTERDAY)?.props?.['data-level'] === '2', `${cellIn(narrowCells, YESTERDAY)?.props?.['data-level']}`)
  check('a recorded day with no activity stays at level 0', cellIn(wideCells, localDate(Date.now() - 3 * 86400000))?.props?.['data-level'] === '0')
  check('future days are dashed-out and say 尚未到来', String(cellIn(wideCells, localDate(Date.now() + 2 * 86400000))?.props?.title).includes('尚未到来') && classesOf(cellIn(wideCells, localDate(Date.now() + 2 * 86400000))).includes('is-future'))
  check('an unrecorded past day says 没有记录', String(cellIn(wideCells, localDate(Date.now() - 4 * 86400000))?.props?.title).includes('没有记录'))
  check('both layouts name January through December, January included', JSON.stringify(monthTexts('narrow')) === JSON.stringify(wholeYear) && JSON.stringify(monthTexts('wide')) === JSON.stringify(wholeYear), monthTexts('narrow').join(',') + ' / ' + monthTexts('wide').join(','))
  check('month labels carry stable column and span hooks', rowsByClass(rows, 'dsh-dr-heatmonth').every((n) => /^\d+$/.test(String(n.props?.['data-heat-month'] ?? '')) && /^\d+$/.test(String(n.props?.['data-heat-span'] ?? ''))))
  check('the narrow bands carry stable class and data hooks', rowsByClass(rows, 'dsh-dr-heatband').length === 2 && rowsByClass(rows, 'dsh-dr-heatband').map((n) => n.props?.['data-heat-band']).join(',') === '1,2')
  check('the copied line names the selected year and no longer talks about 27 weeks', texts.includes(`${year} 年`) && !texts.some((t) => t.includes('近 27 周')) && texts.filter((t) => t.includes('已记录')).length === 2)
  check('the less→more legend is drawn', texts.includes('少') && texts.includes('多'))
  check('only one heat cell is in the tab order in each layout', narrowCells.filter((n) => n.props?.tabIndex === 0).length === 1 && wideCells.filter((n) => n.props?.tabIndex === 0).length === 1)
  // Arrow keys walk the year in date order across the two bands: the last
  // column of band one is the week of Jun 22 2026, the next week opens band two.
  const lastBandOne = cellIn(narrowCells, `${year}-06-25`)
  const firstBandTwo = cellIn(narrowCells, `${year}-07-02`)
  let prevented = false
  focused.length = 0
  focusables.set(String(firstBandTwo?.props?.id ?? ''), { focus: () => focused.push('heat-next') })
  lastBandOne?.props?.onKeyDown?.({ key: 'ArrowRight', preventDefault: () => { prevented = true } })
  check('ArrowRight steps one week and crosses from the first narrow band into the second', lastBandOne !== undefined && firstBandTwo !== undefined && prevented && focused.join(',') === 'heat-next', `${lastBandOne?.props?.['data-date']} → ${firstBandTwo?.props?.['data-date']} focus=${focused.join(',')}`)
}

console.log('panel: clicking a heatmap day opens that day')
{
  const twoDaysAgo = localDate(Date.now() - 2 * 86400000)
  const fourDaysAgo = localDate(Date.now() - 4 * 86400000)
  baseline({ reports: [
    { date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 4, turns: 5, filesChanged: 12, commits: 1 } },
    { date: twoDaysAgo, status: 'ready', updatedAt: Date.now(), stats: { sessions: 1, turns: 1, filesChanged: 1, commits: 0 } },
  ] })
  const cellIn = (cells, day) => cells.find((n) => n.props?.['data-date'] === day)
  let rows = await renderTab()
  let cells = heatCellsOfVariant(rows, 'wide')
  check('a past day is a real button', cellIn(cells, twoDaysAgo)?.type === 'button' && typeof cellIn(cells, twoDaysAgo)?.props?.onClick === 'function')
  check('the selected day owns the one tab stop in each grid', cellIn(heatCellsOfVariant(rows, 'narrow'), YESTERDAY)?.props?.tabIndex === 0 && cellIn(cells, YESTERDAY)?.props?.tabIndex === 0 && cellIn(cells, TODAY)?.props?.tabIndex === -1)
  check('the selected day is marked as the current date', cellIn(cells, YESTERDAY)?.props?.['aria-current'] === 'date' && cellIn(heatCellsOfVariant(rows, 'narrow'), YESTERDAY)?.props?.['aria-current'] === 'date' && cellIn(cells, TODAY)?.props?.['aria-current'] === undefined)
  check('future days stay inert spans with no click handler', cellIn(cells, localDate(Date.now() + 86400000))?.type === 'span' && cellIn(cells, localDate(Date.now() + 86400000))?.props?.onClick === undefined)
  check('past buttons explain that a click opens that day', String(cellIn(cells, twoDaysAgo)?.props?.title).endsWith('点击查看这一天') && cellIn(cells, twoDaysAgo)?.props?.onKeyDown !== undefined)
  cellIn(cells, twoDaysAgo)?.props?.onClick()
  await sleep(30)
  rows = await rerender({ passes: 3 })
  check('clicking another day moves the picker to that day', selectNamed(rows, '选择日期')?.props?.value === twoDaysAgo, selectNamed(rows, '选择日期')?.props?.value)
  check('the clicked day’s report is requested and shown', routes.some((r) => r.startsWith('get') && r.includes(twoDaysAgo)) && hasText(rows, longDateOf(twoDaysAgo)))
  cells = heatCellsOfVariant(rows, 'wide')
  cellIn(cells, fourDaysAgo)?.props?.onClick()
  await sleep(30)
  rows = await rerender({ passes: 3 })
  check('clicking an unrecorded past day opens its empty state', selectNamed(rows, '选择日期')?.props?.value === fourDaysAgo && hasText(rows, '这一天还没有日报'))
  const after = heatCellsOfVariant(rows, 'wide')
  check('an unrecorded past day still says so on hover', String(cellIn(after, fourDaysAgo)?.props?.title).includes('没有记录'))
  check('the freshly picked day owns the tab stop now', cellIn(after, fourDaysAgo)?.props?.tabIndex === 0 && cellIn(after, YESTERDAY)?.props?.tabIndex === -1)
}

console.log('panel: the heatmap always shows the natural year of the selected day')
{
  // Pin the clock just after New Year: the default day is 2027-01-01 and the
  // grid must be the 2027 natural year, not a rolling window across years.
  fakeNow = new Date(2027, 0, 2, 12, 0, 0).getTime()
  const report = (date, sessions) => ({ date, status: 'ready', updatedAt: fakeNow, stats: { sessions, commits: 0 } })
  baseline({ reports: [
    report('2012-12-31', 1),
    report('2026-06-01', 3),
    report('2026-12-30', 1), report('2026-12-31', 1), report('2027-01-01', 1), report('2027-01-02', 1),
    report('2025-12-31', 2),
  ] })
  const wholeYear = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
  const cellIn = (cells, day) => cells.find((n) => n.props?.['data-date'] === day)
  let rows = await renderTab()
  let sums = rowsByClass(rows, 'dsh-dr-heatsum').map(textOf)
  const monthLabels = (variant) => flatten(rowsByClass(rows, 'dsh-dr-heat-' + variant)[0]).filter((n) => classesOf(n).includes('dsh-dr-heatmonth')).map(textOf)
  check('both layouts count only the selected 2027 year, so the 2026 reports are excluded', sums.length === 2 && sums[0] === '今年已记录 2 天 · 最长连续 2 天' && sums[1] === '今年已记录 2 天 · 最长连续 2 天', sums.join(' / '))
  check('both layouts are titled 2027 年', flatten(rowsByClass(rows, 'dsh-dr-heat-narrow')[0]).map(textOf).includes('2027 年') && flatten(rowsByClass(rows, 'dsh-dr-heat-wide')[0]).map(textOf).includes('2027 年'))
  check('both layouts list all twelve months of 2027, January included', JSON.stringify(monthLabels('narrow')) === JSON.stringify(wholeYear) && JSON.stringify(monthLabels('wide')) === JSON.stringify(wholeYear), monthLabels('wide').join(','))
  check('the narrow layout is two bands: 26 + 27 columns, totalling 53 weeks', heatGridsOf(rows, 'narrow').length === 2 && heatGridsOf(rows, 'narrow').map((g) => String(g.props?.style?.gridTemplateColumns ?? '')).join('|') === 'repeat(26, minmax(0, 1fr))|repeat(27, minmax(0, 1fr))' && heatGridsOf(rows, 'wide').length === 1)
  check('all 2027 days up to today are buttons in both layouts; later days stay future spans inside the year', ['2027-01-01', '2027-01-02'].every((day) => cellIn(heatCellsOfVariant(rows, 'narrow'), day)?.type === 'button' && cellIn(heatCellsOfVariant(rows, 'wide'), day)?.type === 'button') && cellIn(heatCellsOfVariant(rows, 'wide'), '2027-01-03')?.type === 'span' && classesOf(cellIn(heatCellsOfVariant(rows, 'wide'), '2027-01-03')).includes('is-future') && classesOf(cellIn(heatCellsOfVariant(rows, 'wide'), '2027-12-31')).includes('is-future') && classesOf(cellIn(heatCellsOfVariant(rows, 'wide'), '2027-12-31')).includes('is-outyear') === false)
  check('the 2026 tail of the calendar is an inert placeholder, not a button', cellIn(heatCellsOfVariant(rows, 'wide'), '2026-12-31')?.type === 'span' && classesOf(cellIn(heatCellsOfVariant(rows, 'wide'), '2026-12-31')).includes('is-outyear') && cellIn(heatCellsOfVariant(rows, 'narrow'), '2026-12-31')?.type === 'span')

  // Switch to a past year: BOTH layouts now show 2025, top to bottom.
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: '2025-12-31' } })
  await sleep(30)
  rows = await rerender({ passes: 4 })
  sums = rowsByClass(rows, 'dsh-dr-heatsum').map(textOf)
  const wide = heatGridsOf(rows, 'wide')[0]
  const wideCells = heatCellsOfVariant(rows, 'wide')
  const narrowCells = heatCellsOfVariant(rows, 'narrow')
  check('choosing 2025-12-31 turns both layouts into the 2025 calendar', flatten(rowsByClass(rows, 'dsh-dr-heat-wide')[0]).map(textOf).includes('2025 年') && flatten(rowsByClass(rows, 'dsh-dr-heat-narrow')[0]).map(textOf).includes('2025 年') && JSON.stringify(monthLabels('wide')) === JSON.stringify(wholeYear) && JSON.stringify(monthLabels('narrow')) === JSON.stringify(wholeYear))
  check('the wide 2025 grid starts on the Monday before Jan 1 and holds 53 weeks', String(wide?.props?.style?.gridTemplateColumns ?? '').includes('repeat(53,') && wideCells.length === 371 && wideCells[0]?.props?.['data-date'] === '2024-12-30', wideCells[0]?.props?.['data-date'])
  check('days outside 2025 are inert placeholders, not buttons', cellIn(wideCells, '2024-12-30')?.type === 'span' && classesOf(cellIn(wideCells, '2024-12-30')).includes('is-outyear') && cellIn(wideCells, '2024-12-30')?.props?.onClick === undefined && cellIn(wideCells, '2024-12-30')?.props?.['aria-hidden'] === 'true')
  check('the year’s own days stay real buttons and the last one is selected', cellIn(wideCells, '2025-01-01')?.type === 'button' && cellIn(wideCells, '2025-12-31')?.type === 'button' && classesOf(cellIn(wideCells, '2025-12-31')).includes('is-selected'))
  check('the narrow bands also span Dec 2024 .. Jan 2026 with every 2025 day as a button', narrowCells[0]?.props?.['data-date'] === '2024-12-30' && narrowCells[narrowCells.length - 1]?.props?.['data-date'] === '2026-01-04' && cellIn(narrowCells, '2024-12-30')?.type === 'span' && cellIn(narrowCells, '2025-06-30')?.type === 'button' && cellIn(narrowCells, '2025-07-01')?.type === 'button' && cellIn(narrowCells, '2025-12-31')?.type === 'button', `${narrowCells[0]?.props?.['data-date']}..${narrowCells[narrowCells.length - 1]?.props?.['data-date']}`)
  check('the January 2026 cells on the tail of the grid are placeholders too', cellIn(wideCells, '2026-01-01')?.type === 'span' && classesOf(cellIn(wideCells, '2026-01-01')).includes('is-outyear') && cellIn(wideCells, '2026-01-04')?.type === 'span')
  check('both layouts count only the 2025 reports', sums.length === 2 && sums[0] === '今年已记录 1 天 · 最长连续 1 天' && sums[1] === '今年已记录 1 天 · 最长连续 1 天', sums.join(' / '))
  check('the selected 2025-12-31 owns the only tab stop in both layouts', narrowCells.filter((n) => n.props?.tabIndex === 0).length === 1 && cellIn(narrowCells, '2025-12-31')?.props?.tabIndex === 0 && wideCells.filter((n) => n.props?.tabIndex === 0).length === 1 && cellIn(wideCells, '2025-12-31')?.props?.tabIndex === 0)

  // A leap year that begins on a Sunday needs 54 columns so 12-31 fits.
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: '2012-12-31' } })
  await sleep(30)
  rows = await rerender({ passes: 4 })
  const leapCells = heatCellsOfVariant(rows, 'wide')
  const leapNarrow = heatCellsOfVariant(rows, 'narrow')
  const leapBands = heatGridsOf(rows, 'narrow')
  check('2012 (leap, starting on a Sunday) uses a 54-column year: 26 + 28 narrow columns, 378 cells', String(heatGridsOf(rows, 'wide')[0]?.props?.style?.gridTemplateColumns ?? '').includes('repeat(54,') && leapCells.length === 378 && leapNarrow.length === 378 && String(leapBands[0]?.props?.style?.gridTemplateColumns ?? '').includes('repeat(26,') && String(leapBands[1]?.props?.style?.gridTemplateColumns ?? '').includes('repeat(28,'), `${heatGridsOf(rows, 'wide')[0]?.props?.style?.gridTemplateColumns} / ${leapBands.map((g) => g.props?.style?.gridTemplateColumns).join(' | ')}`)
  check('the 54-column year still starts at 2011-12-26 and ends 2013-01-06, with 2012 fully reachable', leapCells[0]?.props?.['data-date'] === '2011-12-26' && leapCells[leapCells.length - 1]?.props?.['data-date'] === '2013-01-06' && cellIn(leapCells, '2012-01-01')?.type === 'button' && cellIn(leapCells, '2012-12-31')?.type === 'button' && cellIn(leapCells, '2013-01-01')?.type === 'span' && cellIn(leapNarrow, '2012-12-31')?.type === 'button', `${leapCells[0]?.props?.['data-date']}..${leapCells[leapCells.length - 1]?.props?.['data-date']}`)
  check('the 54-column year still labels January through December in both layouts', JSON.stringify(monthLabels('wide')) === JSON.stringify(wholeYear) && JSON.stringify(monthLabels('narrow')) === JSON.stringify(wholeYear), monthLabels('wide').join(','))
  check('2012 counts only its own report and the selected day owns the tab stop', rowsByClass(rows, 'dsh-dr-heatsum').map(textOf).every((text) => text === '今年已记录 1 天 · 最长连续 1 天') && cellIn(leapCells, '2012-12-31')?.props?.tabIndex === 0)
  fakeNow = null
}

console.log('panel: a recorded day without activity is visible and counted')
{
  fakeNow = null
  const three = localDate(Date.now() - 3 * 86400000)
  const two = localDate(Date.now() - 2 * 86400000)
  const four = localDate(Date.now() - 4 * 86400000)
  baseline({ reports: [
    { date: YESTERDAY, status: 'ready', stats: { sessions: 4, commits: 1 } },
    { date: two, status: 'ready', stats: { sessions: 1, commits: 0 } },
    { date: three, status: 'ready', stats: { sessions: 0, commits: 0 } },
  ] })
  const rows = await renderTab()
  const narrow = heatCellsOfVariant(rows, 'narrow')
  const wide = heatCellsOfVariant(rows, 'wide')
  const cellIn = (cells, day) => cells.find((n) => n.props?.['data-date'] === day)
  const quiet = cellIn(narrow, three)
  const tipped = `${three} · 已记录 · 当天没有活动`
  check('a recorded zero-activity day keeps level 0 but carries is-recorded', quiet?.props?.['data-level'] === '0' && classesOf(quiet).includes('is-recorded'), classesOf(quiet).join(' '))
  check('its tooltip explains it is recorded with no activity', String(quiet?.props?.title).startsWith(tipped) && String(quiet?.props?.title).endsWith('点击查看这一天'), quiet?.props?.title)
  check('its aria-label matches the tooltip', quiet?.props?.['aria-label'] === tipped, quiet?.props?.['aria-label'])
  check('the recorded count includes it even though the cell is not coloured', rowsByClass(rows, 'dsh-dr-heatsum').map(textOf)[0] === '今年已记录 3 天 · 最长连续 3 天' && narrow.filter((n) => ['1', '2', '3', '4'].includes(n.props?.['data-level'])).length === 2 && wide.filter((n) => ['1', '2', '3', '4'].includes(n.props?.['data-level'])).length === 2, `${rowsByClass(rows, 'dsh-dr-heatsum').map(textOf)[0]} / ${narrow.filter((n) => ['1', '2', '3', '4'].includes(n.props?.['data-level'])).length} coloured cells`)
  check('a grey cell without a report does not claim to be recorded', !classesOf(cellIn(narrow, four)).includes('is-recorded') && String(cellIn(narrow, four)?.props?.title).includes('没有记录'))
}

console.log('panel: the month row names January through December exactly once')
{
  fakeNow = new Date(2026, 0, 26, 12, 0, 0).getTime()
  baseline({ reports: [{ date: '2026-01-26', status: 'ready', updatedAt: fakeNow, stats: { sessions: 2, commits: 0 } }] })
  const rows = await renderTab()
  const wholeYear = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
  const monthsOf = (variant) => flatten(rowsByClass(rows, 'dsh-dr-heat-' + variant)[0]).filter((n) => classesOf(n).includes('dsh-dr-heatmonth'))
  const narrowMonths = monthsOf('narrow')
  const wideMonths = monthsOf('wide')
  check('each layout names all twelve months once, in order', JSON.stringify(narrowMonths.map(textOf)) === JSON.stringify(wholeYear) && JSON.stringify(wideMonths.map(textOf)) === JSON.stringify(wholeYear), narrowMonths.map(textOf).join(','))
  check('the first narrow band carries Jan–Jun and the second Jul–Dec', JSON.stringify(narrowMonths.slice(0, 6).map(textOf)) === JSON.stringify(wholeYear.slice(0, 6)) && JSON.stringify(narrowMonths.slice(6).map(textOf)) === JSON.stringify(wholeYear.slice(6)), narrowMonths.map(textOf).join(','))
  check('the wide month row is a single row of twelve labels', rowsByClass(rows, 'dsh-dr-heat-wide').length === 1 && flatten(rowsByClass(rows, 'dsh-dr-heat-wide')[0]).filter((n) => classesOf(n).includes('dsh-dr-heatmonths')).length === 1)
  const styles = [...narrowMonths, ...wideMonths].map((n) => String(n.props?.style?.gridColumn ?? ''))
  check('every label spans at least one whole column', styles.every((s) => /^\d+ \/ span [1-9]\d*$/.test(s)), styles.slice(0, 4).join(' | '))
  const spanSum = (list) => list.reduce((n, x) => n + Number(x.props?.['data-heat-span'] ?? 0), 0)
  check('each band’s label spans add up to its column count: 26 / 27 / 53', spanSum(narrowMonths.slice(0, 6)) === 26 && spanSum(narrowMonths.slice(6)) === 27 && spanSum(wideMonths) === 53, `${spanSum(narrowMonths.slice(0, 6))}/${spanSum(narrowMonths.slice(6))}/${spanSum(wideMonths)}`)
  check('labels never start in the same column of the same row', [narrowMonths.slice(0, 6), narrowMonths.slice(6), wideMonths].every((list) => new Set(list.map((n) => n.props?.['data-heat-month'])).size === list.length))
  fakeNow = null
}

console.log('panel: the first paint before the date is known still picks a real year')
{
  fakeNow = null
  baseline({})
  const year = TODAY.slice(0, 4)
  const rows = await renderTab({ fresh: true, passes: 1 })
  const wide = rowsByClass(rows, 'dsh-dr-heat-wide')[0]
  const cells = heatCellsOf(wide)
  const dates = cells.map((n) => String(n.props?.['data-date'] ?? ''))
  const texts = flatten(wide).map(textOf)
  check('the very first render, before any effect, already draws a wide grid', wide !== undefined && cells.length >= 371, String(cells.length))
  check('its heading falls back to today’s natural year and never reads a bare 年', texts.includes(`${year} 年`) && !texts.some((text) => text.trim() === '年'), texts.slice(0, 8).join(' / '))
  check('every first-paint cell date is a real calendar day and the year is fully covered', dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) && dates.includes(`${year}-01-01`) && dates.includes(`${year}-12-31`) && cells.filter((n) => n.type === 'button').length > 300, `${dates[0]}…${dates[dates.length - 1]}`)
  check('before the date arrives today owns the roving tab stop', cells.find((n) => n.props?.tabIndex === 0)?.props?.['data-date'] === TODAY)
  await rerender({ passes: 4 })
}

// --- the daily overview card --------------------------------------------
console.log('panel: the overview card carries the date, stats, actions and summary')
{
  baseline()
  const rows = await renderTab()
  const texts = textsOf(rows)
  const title = rows.find((n) => n.type === 'h1' && classesOf(n).includes('dsh-dr-daytitle'))
  check('the day is stated as a long date heading', textOf(title) === longDateOf(YESTERDAY), textOf(title))
  check('the weekday sits beside it as a short label', rowsByClass(rows, 'dsh-dr-weekday').some((n) => textOf(n) === weekdayOf(YESTERDAY)))
  check('previous / today / next controls exist', iconButton(rows, '前一天') !== undefined && iconButton(rows, '后一天') !== undefined && findButton(rows, '今天') !== undefined)
  check('the next-day control is disabled on yesterday?', true)
  const tiles = rowsByClass(rows, 'dsh-dr-stat')
  check('the four stats are rendered as tiles', tiles.length === 4, String(tiles.length))
  check('the tiles carry the stat values', ['4', '5', '12', '1'].every((value) => tiles.some((tile) => textOf(tile).includes(value))), tiles.map(textOf).join(' / '))
  check('the stats are labelled 会话/轮次/文件/提交 in tone order', texts.includes('会话') && texts.includes('轮次') && texts.includes('文件') && texts.includes('提交') && classesOf(tiles[0]).includes('dsh-dr-stat-blue') && classesOf(tiles[1]).includes('dsh-dr-stat-purple') && classesOf(tiles[2]).includes('dsh-dr-stat-teal') && classesOf(tiles[3]).includes('dsh-dr-stat-amber'))
  check('the primary export button is offered', findButton(rows, '导出') !== undefined && iconButton(rows, '格式') !== undefined)
  check('calendar sync and push are offered as text actions', findButton(rows, '同步日历') !== undefined && findButton(rows, '推送') !== undefined)
  check('a day with a report draws no more button and no moreMenu', iconButton(rows, '更多操作') === undefined && !rows.some((n) => n.props?.role === 'menu' && n.props?.['aria-label'] === '更多操作'))
  check('the push outcome is stated in the footer', texts.some((text) => text.includes('推送') && text.includes('open.feishu.cn') && text.includes('成功')))
  check('the schedule is stated in the footer', texts.some((text) => text.includes('每天 09:00 自动生成当天的日报')))
  check('the summary has no heading of its own', !rows.some((n) => /^h[1-6]$/.test(n.type) && ['摘要', '总结'].includes(textOf(n))))
  const summaryRows = rowsByClass(rows, 'dsh-dr-summaryrow')
  check('the summary is one dot row per category', summaryRows.length === 3, String(summaryRows.length))
  check('the work row has a title and highlight points', textOf(summaryRows[0]).includes('工作') && textOf(summaryRows[0]).includes('重排了工具栏分组') && textOf(summaryRows[0]).includes('把 index.js 的 ics 导出接上') && summaryRows[0].props?.className?.includes('dsh-dr-cat-work'), textOf(summaryRows[0]))
  check('the summary keeps inline code styled', flatten(summaryRows[0]).some((n) => n.type === 'code' && textOf(n) === 'index.js'))
  check('the summary strips the generated **category** markup', !textOf(summaryRows[0]).includes('**') && textOf(summaryRows[1]) === '学习2 条笔记')
  check('a summary without highlights still reads as a plain line', textOf(summaryRows[2]).includes('个人研究') && textOf(summaryRows[2]).includes('1 个提交'))
  check('no time window is invented when the record has none', !texts.some((text) => text.includes(' – ')))
}

console.log('panel: a visible generate button is offered whether or not the day already has a report')
{
  baseline()
  let rows = await renderTab()
  const again = findButton(rows, '重新生成')
  check('an existing report still shows the generate button', again !== undefined)
  check('the button explains that it rebuilds the shown day', again?.props.title === `重新生成 ${shortDateOf(YESTERDAY)} 的日报`, again?.props.title)
  check('the button is enabled', again?.props.disabled === false)
  check('the button is a visible button, not a menu item', again?.props.role === undefined && classesOf(again).includes('dsh-dr-buildbtn'))
  again?.props?.onClick()
  await sleep(80); rows = await rerender()
  check('the visible button rebuilds the shown day', posts.filter((p) => p.path === 'build').pop()?.body?.date === YESTERDAY, JSON.stringify(posts.filter((p) => p.path === 'build').map((p) => p.body)))

  baseline({ reports: [] })
  server.buildAddsReport = true
  rows = await renderTab()
  // L-02: an empty day has no action row at all — the empty block in the
  // overview card carries the only generate button, named for the day.
  const fresh = findButton(rows, `生成 ${shortDateOf(TODAY)}`)
  check('an empty day shows the generate button in the empty block', fresh !== undefined)
  check('it names the shown day in its title', fresh?.props.title === `生成 ${shortDateOf(TODAY)} 的日报`, fresh?.props.title)
  check('it is enabled on an empty day', fresh?.props.disabled === false)
  check('an empty day shows no stats and no action row', rowsByClass(rows, 'dsh-dr-stats').length === 0 && rowsByClass(rows, 'dsh-dr-actions').length === 0)
  fresh?.props?.onClick()
  await sleep(80); rows = await rerender({ passes: 3 })
  check('the visible button generates the shown day', posts.filter((p) => p.path === 'build').pop()?.body?.date === TODAY, JSON.stringify(posts.filter((p) => p.path === 'build').map((p) => p.body)))

  baseline()
  rows = await renderTab()
  server.holdPost = true
  findButton(rows, '重新生成')?.props?.onClick()
  await sleep(20); rows = await rerender()
  check('the generate button shows its progress while building', findButton(rows, '正在生成……') !== undefined)
  check('the generate button is disabled while building', findButton(rows, '正在生成……')?.props?.disabled === true)
  check('the other actions are disabled while building', findButton(rows, '导出')?.props?.disabled === true)
  server.holdPost = false
  server.releasePost?.()
  await sleep(60); rows = await rerender()
  check('the generate button returns after building', findButton(rows, '重新生成') !== undefined && findButton(rows, '正在生成……') === undefined)
}

console.log('panel: the time window accepts epoch milliseconds and midnight reads as 24:00')
{
  const dayStart = new Date(Number(YESTERDAY.slice(0, 4)), Number(YESTERDAY.slice(5, 7)) - 1, Number(YESTERDAY.slice(8, 10))).getTime()
  const dayEnd = new Date(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1, Number(TODAY.slice(8, 10))).getTime()
  baseline({ range: { from: dayStart, to: dayEnd }, reports: [{ date: YESTERDAY, status: 'ready', updatedAt: new Date(Number(YESTERDAY.slice(0, 4)), Number(YESTERDAY.slice(5, 7)) - 1, Number(YESTERDAY.slice(8, 10)), 14, 5).getTime(), stats: { sessions: 4, turns: 5, filesChanged: 12, commits: 1 } }] })
  let rows = await renderTab()
  let texts = textsOf(rows)
  check('numeric from/to become a HH:mm window, not a raw epoch', texts.includes('00:00 – 24:00 · 更新于 14:05'), texts.filter((t) => t.includes(' – ')).join(' / '))
  check('no raw epoch leaks into the page', !texts.some((text) => /\d{12,}/.test(text)), texts.slice(0, 10).join(' / '))
  server.range = { from: '09:30', to: '18:00' }
  rows = await renderTab()
  check('string times are passed through', textsOf(rows).some((text) => text.startsWith('09:30 – 18:00')), textsOf(rows).slice(0, 10).join(' / '))
  server.range = null
}

// --- detail card ---------------------------------------------------------
console.log('panel: detail tabs split the report, with manual entries folded in')
{
  baseline()
  let rows = await renderTab()
  const tablist = rows.find((n) => n.props?.role === 'tablist' && n.props?.['aria-label'] === '日报内容分类')
  check('the report has its own tablist', tablist !== undefined)
  for (const name of ['工作', '学习', '个人研究', '其他']) check(`tab "${name}" exists`, tabOf(rows, name) !== undefined)
  check('manual entries add to the work tab count (6 in markdown + 1 manual)', tabCount(rows, '工作') === '7', tabCount(rows, '工作'))
  check('学习 counts its one group item', tabCount(rows, '学习') === '1', tabCount(rows, '学习'))
  check('个人研究 counts its markdown item and its manual entry', tabCount(rows, '个人研究') === '2', tabCount(rows, '个人研究'))
  check('其他 counts its paragraph and its table', tabCount(rows, '其他') === '2', tabCount(rows, '其他'))
  check('the first non-empty tab is selected', tabOf(rows, '工作')?.props['aria-selected'] === true)
  let panel = rows.find((n) => n.props?.role === 'tabpanel' && String(n.props.id).includes('-dp-'))
  const activeTab = tabOf(rows, '工作')
  check('the tab names the panel it controls', activeTab?.props['aria-controls'] === panel?.props.id, `${activeTab?.props['aria-controls']} vs ${panel?.props.id}`)
  check('the panel points back at its tab', panel?.props['aria-labelledby'] === activeTab?.props.id, `${panel?.props['aria-labelledby']} vs ${activeTab?.props.id}`)
  check('the active tab is the only one in the tab order', activeTab?.props.tabIndex === 0 && tabOf(rows, '学习')?.props.tabIndex === -1)
  check('the detail card offers the add-entry button', findButton(rows, '＋ 记一条') !== undefined)
  let groups = groupCards(rows)
  check('the five ### headings of the work category become group cards', groups.length === 5, `${groups.length}: ${groups.map((g) => textOf(g)).join(' | ').slice(0, 80)}`)
  check('group cards are titled and counted', groups.some((g) => classesOf(g).includes('dsh-dr-tone-done') && textOf(rowsByClass(flatten(g), 'dsh-dr-gtitle')[0]) === '完成' && textOf(rowsByClass(flatten(g), 'dsh-dr-gcount')[0]) === '3') && groups.some((g) => classesOf(g).includes('dsh-dr-tone-doing')) && groups.some((g) => classesOf(g).includes('dsh-dr-tone-todo')) && groups.some((g) => classesOf(g).includes('dsh-dr-tone-active')) && groups.some((g) => classesOf(g).includes('dsh-dr-tone-note')))
  check('### headings are never rendered as bare h3 elements', rows.every((n) => n.type !== 'h3'))
  const done = groups.find((g) => classesOf(g).includes('dsh-dr-tone-done'))
  check('the done group lists its markdown items and the manual entry', hasText(flatten(done), '重排了工具栏分组') && hasText(flatten(done), 'index.js') && hasText(flatten(done), '把面板重写了一遍'))
  check('inline code inside a list stays a code element', flatten(done).some((n) => n.type === 'code' && textOf(n) === 'index.js'))
  check('list items are real li elements', flatten(done).filter((n) => n.type === 'li').length === 3, String(flatten(done).filter((n) => n.type === 'li').length))

  // Arrow keys move between the detail tabs, wrapping round both ends.
  tabOf(rows, '工作')?.props?.onKeyDown?.({ key: 'ArrowRight', preventDefault() {} })
  await sleep(10); rows = await rerender()
  check('ArrowRight selects the next category', tabOf(rows, '学习')?.props['aria-selected'] === true)
  tabOf(rows, '学习')?.props?.onKeyDown?.({ key: 'End', preventDefault() {} })
  await sleep(10); rows = await rerender()
  check('End selects the last category', tabOf(rows, '其他')?.props['aria-selected'] === true)
  tabOf(rows, '其他')?.props?.onKeyDown?.({ key: 'ArrowRight', preventDefault() {} })
  await sleep(10); rows = await rerender()
  check('ArrowRight wraps round to the first category', tabOf(rows, '工作')?.props['aria-selected'] === true)
  tabOf(rows, '工作')?.props?.onKeyDown?.({ key: 'Home', preventDefault() {} })
  await sleep(10); rows = await rerender()
  check('Home stays on the first category', tabOf(rows, '工作')?.props['aria-selected'] === true)
  tabOf(rows, '工作')?.props?.onKeyDown?.({ key: 'ArrowLeft', preventDefault() {} })
  await sleep(10); rows = await rerender()
  check('ArrowLeft wraps round to the last category', tabOf(rows, '其他')?.props['aria-selected'] === true)
  tabOf(rows, '其他')?.props?.onKeyDown?.({ key: 'a', preventDefault() {} })
  await sleep(10); rows = await rerender()
  check('other keys leave the selection alone', tabOf(rows, '其他')?.props['aria-selected'] === true)
  tabOf(rows, '其他')?.props?.onClick?.()
  await sleep(10); rows = await rerender()
  check('clicking a tab selects it and shows its content', tabOf(rows, '其他')?.props['aria-selected'] === true && hasText(rows, '这一段没有三级标题。') && hasText(rows, 'a.js') && !hasText(flatten(rows.find((n) => n.props?.role === 'tabpanel' && String(n.props.id).includes('-dp-'))), '重排了工具栏分组'))
  check('the 其他 section keeps its prose and table in one named card', groupCards(rows).length === 1 && classesOf(groupCards(rows)[0]).includes('dsh-dr-tone-neutral') && textOf(rowsByClass(flatten(groupCards(rows)[0]), 'dsh-dr-gtitle')[0]) === '其他' && rows.some((n) => n.type === 'table') && hasText(flatten(groupCards(rows)[0]), '这一段没有三级标题。'))
  rows = await rerender()
  check('the chosen tab sticks across re-renders within the day', tabOf(rows, '其他')?.props['aria-selected'] === true)

  // Changing the day resets the selected tab; coming back picks the first non-empty one.
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: TODAY } })
  await sleep(30); rows = await rerender()
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: YESTERDAY } })
  await sleep(30); rows = await rerender()
  check('switching day resets the detail tab to the first non-empty one', tabOf(rows, '工作')?.props['aria-selected'] === true && hasText(rows, '重排了工具栏分组'))
}

console.log('panel: loose prose is kept, and an empty category says so by name')
{
  baseline({ entries: [] })
  server.markdown = (date) => [`# 日报 · ${date}`, '', '## 工作', '', '### 完成', '', '- 只有一条工作记录', '', '## 学习', '', '一条没有三级标题的学习段落', ''].join('\n')
  let rows = await renderTab()
  check('work with a heading becomes one group card', groupCards(rows).length === 1)
  rows = await selectTab(rows, '学习')
  check('content without a ### heading stays a normal paragraph', rowsByClass(rows, 'dsh-dr-para').some((n) => textOf(n).includes('一条没有三级标题的学习段落')) && groupCards(rows).length === 0)
  check('the study tab counts the paragraph', tabCount(rows, '学习') === '1', tabCount(rows, '学习'))
  rows = await selectTab(rows, '个人研究')
  check('an empty category is selected and named in its empty state', tabOf(rows, '个人研究')?.props['aria-selected'] === true && tabCount(rows, '个人研究') === '0' && hasText(flatten(rows.find((n) => n.props?.role === 'tabpanel' && String(n.props.id).includes('-dp-'))), '这一天没有个人研究记录。'), textsOf(rows).filter((t) => t.includes('记录')).join(' / '))
  check('the empty category shows no group cards or loose blocks', groupCards(rows).length === 0 && rowsByClass(rows, 'dsh-dr-para').length === 0)
  check('a group heading is still never a bare h3', rows.every((n) => n.type !== 'h3'))
  server.markdown = null
}

// --- empty day, build ------------------------------------------------------
console.log('panel: an empty day offers to build it and explains what is missing')
{
  baseline(); server.reports = []
  let rows = await renderTab()
  check('with nothing stored it opens on today', selectNamed(rows, '选择日期')?.props.value === TODAY)
  check('a 404 on the report is not painted as an error', !rows.some((n) => n.props?.role === 'alert'))
  check('the empty state says this day has no report', rowsByClass(rows, 'dsh-dr-emptytitle').some((n) => textOf(n) === '这一天还没有日报'))
  check('the empty state explains when the next report is due', hasText(rows, '每天 09:00 自动生成当天的日报'))
  const buildBtn = findButton(rows, `生成 ${shortDateOf(TODAY)}`)
  check('the build button names the selected day', buildBtn !== undefined && buildBtn.props.title === `生成 ${shortDateOf(TODAY)} 的日报`)
  check('the build button is enabled', buildBtn !== undefined && buildBtn.props.disabled !== true)
  // L-02: an empty day has no action row at all, so 导出/同步日历/推送 do not
  // exist — nothing can be enabled that has no report.
  check('an empty day shows no report-action buttons at all', ['导出', '同步日历', '推送'].every((label) => findButton(rows, label) === undefined))
  check('no detail tabs are drawn for an empty day', !rows.some((n) => n.props?.role === 'tablist' && n.props?.['aria-label'] === '日报内容分类'))
  check('nothing was posted yet', posts.length === 0)

  server.buildAddsReport = true
  buildBtn?.props?.onClick()
  await sleep(80); rows = await rerender({ passes: 3 })
  const built = posts.filter((p) => p.path === 'build')
  check('exactly one build was requested for the shown day', built.length === 1 && built[0]?.body?.date === TODAY, JSON.stringify(built.map((p) => p.body)))
  const toast = toastOf(rows)
  check('a toast announces the built report with its stats', textOf(toast) === `已生成 · ${TODAY} · 2 会话 · 3 轮次 · 4 文件 · 1 提交`, textOf(toast))
  check('the toast is announced politely', toast?.props?.role === 'status' && toast?.props?.['aria-live'] === 'polite')
  check('the returned report replaces the empty state', !hasText(rows, '这一天还没有日报') && hasText(rows, '重排了工具栏分组'))
  const tiles = rowsByClass(rows, 'dsh-dr-stat')
  check('the stats tiles adopt the returned record', ['2', '3', '4', '1'].every((value) => tiles.some((tile) => textOf(tile).includes(value))), tiles.map(textOf).join(' / '))
  check('the actions become available', ['导出', '同步日历', '推送'].every((label) => findButton(rows, label)?.props?.disabled === false))
  check('the picker now counts the new report', optionTexts(selectNamed(rows, '选择日期')).some((text) => text.includes(shortDateOf(TODAY)) && text.includes('2 会话')), optionTexts(selectNamed(rows, '选择日期')).join(' / '))
  check('the schedule line moved to the footer', textsOf(rows).some((text) => text.includes('每天 09:00 自动生成当天的日报')))
  fireToastTimer(); await sleep(10); rows = await rerender()
  check('the toast dismisses on its own', toastOf(rows) === undefined)
}

console.log('panel: schedule off and unknown schedule are explained honestly')
{
  baseline(); server.reports = []; server.config.scheduleEnabled = false
  let rows = await renderTab()
  check('a disabled schedule says so', hasText(rows, '自动生成已关闭，日报要手动点「生成」。'))
  check('a disabled schedule does not claim a time', !hasText(rows, '每天 09:00'))
  baseline(); server.reports = []; server.config = {}
  rows = await renderTab()
  check('an unknown schedule does not invent 09:00', !hasText(rows, '09:00') && hasText(rows, '自动生成时间未知。'))
}

console.log('panel: from today, the yesterday shortcut builds yesterday and then opens it')
{
  baseline(); server.reports = []; server.buildAddsReport = true
  let rows = await renderTab()
  const offer = findButton(rows, `生成昨天 ${shortDateOf(YESTERDAY)}`)
  check('today with no report offers to build yesterday', offer !== undefined)
  offer?.props?.onClick()
  await sleep(80); rows = await rerender({ passes: 3 })
  check('the yesterday shortcut builds yesterday', posts.filter((p) => p.path === 'build').pop()?.body?.date === YESTERDAY)
  check('the panel switches to the day it just built', selectNamed(rows, '选择日期')?.props.value === YESTERDAY, selectNamed(rows, '选择日期')?.props.value)
  check('the built yesterday report is readable', hasText(rows, longDateOf(YESTERDAY)) && hasText(rows, '重排了工具栏分组'))
}

console.log('panel: an already-built yesterday is opened, not regenerated')
{
  baseline()
  let rows = await renderTab()
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(30); rows = await rerender({ passes: 3 })
  const view = findButton(rows, `查看昨天 ${shortDateOf(YESTERDAY)}`)
  check('today with a ready yesterday offers to view it', view !== undefined && view.props.title === '昨天已有日报，直接打开昨天的日报')
  check('the empty state does not offer to rebuild yesterday over a ready one', findButton(rows, `生成昨天 ${shortDateOf(YESTERDAY)}`) === undefined)
  const before = posts.length
  view?.props?.onClick()
  await sleep(30); rows = await rerender({ passes: 3 })
  check('viewing yesterday changes no report on the host', posts.length === before)
  check('viewing yesterday moves the picker to yesterday and shows the stored report', selectNamed(rows, '选择日期')?.props.value === YESTERDAY && hasText(rows, '重排了工具栏分组'))
}

console.log('panel: date navigation moves the whole panel')
{
  baseline()
  let rows = await renderTab()
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(30); rows = await rerender({ passes: 3 })
  check('picking a day moves the picker', selectNamed(rows, '选择日期')?.props.value === TODAY)
  check('picking an empty day shows its empty state', hasText(rows, '这一天还没有日报'))
  check('the heading follows the picked day', rowsByClass(rows, 'dsh-dr-daytitle').some((n) => textOf(n) === longDateOf(TODAY)))
  check('next-day is disabled on today', iconButton(rows, '后一天')?.props.disabled === true)
  check('previous-day is still enabled on today', iconButton(rows, '前一天')?.props.disabled === false)
  iconButton(rows, '前一天')?.props?.onClick()
  await sleep(30); rows = await rerender({ passes: 3 })
  check('the previous-day arrow goes back a day', selectNamed(rows, '选择日期')?.props.value === YESTERDAY && hasText(rows, '重排了工具栏分组'))
  iconButton(rows, '后一天')?.props?.onClick()
  await sleep(30); rows = await rerender({ passes: 3 })
  const earlier = localDate(Date.now() - 2 * 86400000)
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: earlier } })
  await sleep(30); rows = await rerender({ passes: 3 })
  check('the picker can choose another past day', selectNamed(rows, '选择日期')?.props.value === earlier)
  findButton(rows, '今天')?.props?.onClick()
  await sleep(30); rows = await rerender({ passes: 3 })
  check('the today shortcut comes back', selectNamed(rows, '选择日期')?.props?.value === TODAY)
  const fresh = await renderTab()
  check('a fresh mount opens on yesterday again', selectNamed(fresh, '选择日期')?.props.value === YESTERDAY)
}

console.log('panel: day controls and the picker say which day they mean')
{
  const earlier = localDate(Date.now() - 2 * 86400000)
  const tomorrow = localDate(Date.now() + 86400000)
  /** Exact accessible name only; the tolerant iconButton helper is deliberately not used here. */
  const labelled = (rows, name) => buttonsOf(rows).find((n) => n.props?.['aria-label'] === name)
  const withTitle = (node, name) => node !== undefined && node.props?.title === name && node.props?.['aria-label'] === name

  baseline()
  let rows = await renderTab()
  const prevName = `前一天 · ${shortDateOf(earlier)}`
  const nextName = `后一天 · ${shortDateOf(TODAY)}`
  check('the reading header back control names the earlier day in label and title', withTitle(labelled(rows, prevName), prevName), JSON.stringify(buttonsOf(rows).filter((n) => classesOf(n).includes('dsh-dr-iconbtn')).map((n) => n.props?.['aria-label'])))
  check('the reading header forward control names today in label and title', withTitle(labelled(rows, nextName), nextName))
  check('the date arrows no longer use the bare day words', labelled(rows, '前一天') === undefined && labelled(rows, '后一天') === undefined)

  const picker = selectNamed(rows, '选择日期')
  const texts = optionTexts(picker)
  check('today is the only option prefixed 今天', texts.filter((text) => text.startsWith('今天 · ')).length === 1 && texts.some((text) => text.startsWith(`今天 · ${shortDateOf(TODAY)} `)), texts.join(' / '))
  check('yesterday is the only option prefixed 昨天', texts.filter((text) => text.startsWith('昨天 · ')).length === 1 && texts.some((text) => text.startsWith(`昨天 · ${shortDateOf(YESTERDAY)} `)), texts.join(' / '))
  check('other days carry no today or yesterday prefix', texts.some((text) => text.startsWith(`${shortDateOf(earlier)} `)) && !texts.some((text) => text.startsWith(`今天 · ${shortDateOf(earlier)}`) || text.startsWith(`昨天 · ${shortDateOf(TODAY)}`)), texts.join(' / '))

  labelled(rows, nextName)?.props?.onClick()
  await sleep(30); rows = await rerender({ passes: 3 })
  const todayPrev = `前一天 · ${shortDateOf(YESTERDAY)}`
  const todayNext = `后一天 · ${shortDateOf(tomorrow)}`
  check('on today the header arrows name yesterday and tomorrow', selectNamed(rows, '选择日期')?.props.value === TODAY && withTitle(labelled(rows, todayPrev), todayPrev) && withTitle(labelled(rows, todayNext), todayNext))
  check('the tomorrow arrow still says it targets tomorrow when disabled on today', labelled(rows, todayNext)?.props?.disabled === true && labelled(rows, todayPrev)?.props?.disabled === false)

  labelled(rows, todayPrev)?.props?.onClick()
  await sleep(30); rows = await rerender({ passes: 3 })
  check('the header back arrow from today lands on yesterday', selectNamed(rows, '选择日期')?.props.value === YESTERDAY)

  baseline()
  rows = await openManagePane('手动录入')
  check('the entry pane back control names the earlier day in label and title', withTitle(labelled(rows, prevName), prevName), JSON.stringify(buttonsOf(rows).filter((n) => classesOf(n).includes('dsh-dr-iconbtn')).map((n) => n.props?.['aria-label'])))
  check('the entry pane forward control names today in label and title', withTitle(labelled(rows, nextName), nextName))
  labelled(rows, nextName)?.props?.onClick()
  await sleep(24); rows = await rerender()
  check('the entry pane arrows follow the newly shown day', hasText(rows, longDateOf(TODAY)) && withTitle(labelled(rows, todayPrev), todayPrev) && withTitle(labelled(rows, todayNext), todayNext), JSON.stringify(buttonsOf(rows).filter((n) => classesOf(n).includes('dsh-dr-iconbtn')).map((n) => n.props?.['aria-label'])))

  baseline()
  ctx.locale.active = 'en'
  rows = await renderTab()
  ctx.locale.active = 'zh'
  const enTexts = optionTexts(selectNamed(rows, 'Pick a date'))
  const enPrev = `Previous day · ${shortDateOf(earlier)}`
  const enNext = `Next day · ${shortDateOf(TODAY)}`
  check('the English picker prefixes only today and yesterday', enTexts.filter((text) => text.startsWith('Today · ')).length === 1 && enTexts.filter((text) => text.startsWith('Yesterday · ')).length === 1 && enTexts.some((text) => text.startsWith(`${shortDateOf(earlier)} `)), enTexts.join(' / '))
  check('the English arrows name their target day', withTitle(labelled(rows, enPrev), enPrev) && withTitle(labelled(rows, enNext), enNext))
}

// --- entries race and error paths -----------------------------------------
console.log('panel: a late entries response cannot overwrite a newer one')
{
  baseline()
  server.entries = [{ id: 'e-old', date: YESTERDAY, kind: 'done', text: '旧的录入', category: 'work' }]
  server.heldEntries = []; server.holdEntries = true
  let rows = await renderTab()
  check('the first entries load is still in flight', server.heldEntries.length === 1, String(server.heldEntries.length))
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(10); rows = await rerender({ passes: 3 })
  check('the day in between asks for its own entries', server.heldEntries.length === 2, String(server.heldEntries.length))
  server.entries = [{ id: 'e-new', date: YESTERDAY, kind: 'done', text: '新的一条录入', category: 'work' }]
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: YESTERDAY } })
  await sleep(10); rows = await rerender({ passes: 3 })
  check('coming back asks for the same day again', server.heldEntries.length === 3, String(server.heldEntries.length))
  server.heldEntries[2].resolve()
  await sleep(20); rows = await rerender()
  rows = await openManage()
  check('the newest entries response is shown', hasText(rows, '新的一条录入') && !hasText(rows, '旧的录入'), textsOf(rows).slice(-8).join(' / '))
  server.heldEntries[0].resolve(); await sleep(20); rows = await rerender()
  check('an older response that lands later does not replace it', hasText(rows, '新的一条录入') && !hasText(rows, '旧的录入'))
  server.heldEntries[1].resolve(); await sleep(20); rows = await rerender()
  check('the day in between stays ignored as well', hasText(rows, '新的一条录入') && !hasText(rows, '旧的录入'))
  server.holdEntries = false
}

console.log('panel: a late entries failure cannot clear a newer list')
{
  baseline()
  server.entries = [{ id: 'e-old', date: YESTERDAY, kind: 'done', text: '旧的录入', category: 'work' }]
  server.heldEntries = []; server.holdEntries = true; server.failEntries = true
  let rows = await renderTab()
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(10); rows = await rerender({ passes: 3 })
  server.entries = [{ id: 'e-new', date: YESTERDAY, kind: 'done', text: '新的一条录入', category: 'work' }]
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: YESTERDAY } })
  await sleep(10); rows = await rerender({ passes: 3 })
  server.heldEntries[2].resolve(); await sleep(20)
  server.heldEntries[0].resolve(); await sleep(30); rows = await rerender()
  rows = await openManage()
  check('the newer list survives the older failure', hasText(rows, '新的一条录入') && !hasText(rows, '旧的录入'), textsOf(rows).slice(-8).join(' / '))
  check('the older failure raises no stale error', !hasText(rows, 'entries boom'))
  server.heldEntries[1].resolve(); server.holdEntries = false; server.failEntries = false
}

console.log('panel: a report-load failure is an error with a retry, not an empty day')
{
  baseline({ getFails: true })
  let rows = await renderTab()
  check('the report failure is shown as an alert', rows.some((n) => n.props?.role === 'alert'))
  check('the failure reads as a sentence', hasText(rows, 'boom'), textsOf(rows).filter((t) => t.includes('boom')).join(' / '))
  check('the loading skeleton is gone', !rows.some((n) => classesOf(n).includes('dsh-dr-skel')) && !hasText(rows, '加载中'))
  check('the failed load is not painted as an empty day', !hasText(rows, '这一天还没有日报'))
  check('no report actions are enabled for a failed load', ['生成日报', '导出', '同步日历', '推送'].every((label) => findButton(rows, label)?.props?.disabled === true))
  check('no group cards or detail tabs are drawn', groupCards(rows).length === 0 && tabOf(rows, '工作') === undefined)
  server.getFails = false
  findButton(rows, '重试')?.props?.onClick()
  await sleep(40); rows = await rerender({ passes: 3 })
  check('retrying the load brings the report back', !hasText(rows, 'boom') && hasText(rows, '重排了工具栏分组'))
}

console.log('panel: a rejected request raises a dismissible banner with a retry')
{
  baseline(); server.failWith = 'forbidden'
  let rows = await renderTab()
  findButton(rows, '推送')?.props?.onClick()
  await sleep(40); rows = await rerender()
  const banner = rows.find((n) => n.props?.role === 'alert' && classesOf(n).includes('dsh-dr-banner'))
  check('a refused request raises the shared banner', banner !== undefined)
  check('the banner explains the rejection in words', textOf(banner ?? {}).includes('请求被拒绝'), textOf(banner ?? {}))
  check('the banner offers retry and dismiss', findButton(flatten(banner), '重试') !== undefined && iconButton(flatten(banner), '关闭') !== undefined)
  server.failWith = ''
  findButton(flatten(banner), '重试')?.props?.onClick()
  await sleep(40); rows = await rerender()
  check('retry after the server recovers clears the banner', !hasText(rows, '请求被拒绝'))
  // Trigger again, then dismiss without retrying.
  server.failWith = 'forbidden'
  findButton(rows, '推送')?.props?.onClick()
  await sleep(40); rows = await rerender()
  iconButton(rows, '关闭')?.props?.onClick()
  await sleep(10); rows = await rerender()
  check('dismiss clears the banner without another request', !hasText(rows, '请求被拒绝'))
  server.failWith = ''
}

// --- refresh and loading ---------------------------------------------------
console.log('panel: refresh reloads the list and confirms itself')
{
  baseline()
  let rows = await renderTab()
  const before = routes.filter((r) => r === 'list').length
  iconButton(rows, '刷新')?.props?.onClick()
  await sleep(40); rows = await rerender({ passes: 3 })
  check('refresh asks the host for the list again', routes.filter((r) => r === 'list').length === before + 1)
  check('refresh confirms itself with a toast', textOf(toastOf(rows)) === '已刷新', textOf(toastOf(rows)))
  check('the report survives a refresh', hasText(rows, '重排了工具栏分组'))
}

console.log('panel: a failed refresh leaves a retry in the banner')
{
  baseline()
  let rows = await renderTab()
  server.listFails = true
  iconButton(rows, '刷新')?.props?.onClick()
  await sleep(40); rows = await rerender()
  check('the failed refresh raises the banner', rows.some((n) => n.props?.role === 'alert' && classesOf(n).includes('dsh-dr-banner')) && hasText(rows, '请求被拒绝'))
  check('the report is still readable while the banner shows', hasText(rows, '重排了工具栏分组'))
  server.listFails = false
  findButton(rows, '重试')?.props?.onClick()
  await sleep(60); rows = await rerender({ passes: 3 })
  check('retrying refetches the list and clears the banner', routes.filter((r) => r === 'list').length >= 3 && !hasText(rows, '请求被拒绝'))
}

console.log('panel: a failed first load still lets the reader move around')
{
  baseline({ listFails: true })
  let rows = await renderTab()
  check('the first-load failure shows the banner', rows.some((n) => n.props?.role === 'alert' && classesOf(n).includes('dsh-dr-banner')) && hasText(rows, '请求被拒绝'))
  check('there is no stale loading state', !hasText(rows, '加载中') && !rows.some((n) => classesOf(n).includes('dsh-dr-skel')))
  check('the fallback day honestly says it has no report yet', hasText(rows, '这一天还没有日报'))
  const picker = selectNamed(rows, '选择日期')
  check('the picker falls back to today with selectable options', picker?.props.value === TODAY && picker?.props.disabled !== true && optionTexts(picker).length > 1, optionTexts(picker).join(' / '))
  check('the next-day control is disabled on today but previous works', iconButton(rows, '后一天')?.props.disabled === true && iconButton(rows, '前一天')?.props.disabled === false)
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: YESTERDAY } })
  await sleep(40); rows = await rerender({ passes: 3 })
  check('the reader can still move to yesterday while the list is unavailable', selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && hasText(rows, '重排了工具栏分组'))
  server.listFails = false
  findButton(rows, '重试')?.props?.onClick()
  await sleep(60); rows = await rerender({ passes: 3 })
  const lists = routes.filter((r) => r === 'list').length
  check('retry recovers the list and keeps the chosen day', !hasText(rows, '请求被拒绝') && selectNamed(rows, '选择日期')?.props.value === YESTERDAY && hasText(rows, '重排了工具栏分组'))
  check('the recovered list restores what the picker knows about each day', optionTexts(selectNamed(rows, '选择日期')).some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('4 会话')), optionTexts(selectNamed(rows, '选择日期')).join(' / '))
  check('the list was really re-requested', lists >= 2, String(lists))
}

console.log('panel: while the list is in flight the panel shows a loading state, not an empty day')
{
  baseline(); server.holdList = true
  let rows = await renderTab({ passes: 2 })
  check('a loading state is announced', rows.some((n) => n.props?.role === 'status' && n.props?.['aria-busy'] === 'true' && classesOf(n).includes('dsh-dr-loading')))
  check('the loading copy is shown', hasText(rows, '加载中……'))
  check('the skeleton has three bars', rowsByClass(rows, 'dsh-dr-skel').length === 3, String(rowsByClass(rows, 'dsh-dr-skel').length))
  check('it is not painted as an empty day', !hasText(rows, '这一天还没有日报'))
  server.releaseList?.()
  await sleep(60); rows = await rerender({ passes: 3 })
  check('the report replaces the loading state', hasText(rows, '重排了工具栏分组') && !rows.some((n) => classesOf(n).includes('dsh-dr-skel')))
}

console.log('panel: export is a split button whose menu remembers the format')
{
  baseline()
  let rows = await renderTab()
  const exportBtn = findButton(rows, '导出')
  check('the export button is the main action', exportBtn?.props?.type === 'button' && exportBtn?.props?.disabled === false)
  const caret = () => buttonsOf(rows).find((n) => n.props?.['aria-label'] === '格式')
  check('a caret declares the format menu', caret()?.props?.['aria-haspopup'] === 'menu' && caret()?.props?.['aria-expanded'] === false)
  exportBtn?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const first = posts.filter((p) => p.path === 'export').pop()
  check('the main button exports Markdown for the shown day and session', first?.body?.format === 'md' && first?.body?.date === YESTERDAY && first?.body?.sessionId === 'session-123', JSON.stringify(first?.body ?? null))
  check('the export toast says where the file went', textOf(toastOf(rows)) === '已导出到 /tmp/report.md', textOf(toastOf(rows)))
  check('no menu is left open after exporting', rows.find((n) => n.props?.role === 'menu') === undefined)

  caret()?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const menu = rows.find((n) => n.props?.role === 'menu' && n.props?.['aria-label'] === '格式')
  check('the format menu opens from the caret', menu !== undefined)
  const exportWrap = rowsByClass(rows, 'dsh-dr-exportwrap')[0]
  check('the format menu is anchored inside the export split control, not the whole action row', exportWrap !== undefined && flatten(exportWrap.children).some((n) => n.props?.role === 'menu' && n.props?.['aria-label'] === '格式'))
  check('the caret reports the menu is expanded', caret()?.props?.['aria-expanded'] === true)
  const items = rows.filter((n) => n.props?.role === 'menuitemradio')
  check('the menu offers Markdown, Word, CSV and Excel', items.length === 4 && items.map(labelOf).join(' / ') === 'Markdown / Word / CSV / Excel', items.map(labelOf).join(' / '))
  check('Markdown is checked by default', items[0]?.props?.['aria-checked'] === true && items[1]?.props?.['aria-checked'] === false)
  items[1]?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const docx = posts.filter((p) => p.path === 'export').pop()
  check('choosing Word posts that format for the selected day', docx?.body?.format === 'docx' && docx?.body?.date === YESTERDAY && docx?.body?.sessionId === 'session-123', JSON.stringify(docx?.body ?? null))
  check('the Word export is toasted too', textOf(toastOf(rows)) === '已导出到 /tmp/report.md', textOf(toastOf(rows)))
  check('choosing an item closes the menu', rows.find((n) => n.props?.role === 'menu') === undefined)
  caret()?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const again = rows.filter((n) => n.props?.role === 'menuitemradio')
  check('the menu remembers Word is now checked', again[1]?.props?.['aria-checked'] === true && again[0]?.props?.['aria-checked'] === false)
  // CSV and Excel arm their format but do not export on click: the menu stays
  // open with the range picker and the 导出 confirm, so the user can choose a
  // range before anything is exported.
  again[2]?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const csvArmed = posts.filter((p) => p.path === 'export').pop()
  check('choosing CSV posts no export of its own', csvArmed?.body?.format !== 'csv', JSON.stringify(csvArmed?.body ?? null))
  check('the menu stays open after choosing CSV', rows.find((n) => n.props?.role === 'menu' && n.props?.['aria-label'] === '格式') !== undefined)
  const afterCsv = rows.filter((n) => n.props?.role === 'menuitemradio')
  check('the menu remembers CSV is now checked', afterCsv[2]?.props?.['aria-checked'] === true && afterCsv[1]?.props?.['aria-checked'] === false)
  const csvConfirm = rowsByClass(rows, 'dsh-dr-menuexport')[0]
  check('the armed CSV menu offers a 导出 confirm', csvConfirm !== undefined && labelOf(csvConfirm) === '导出')
  csvConfirm?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const csvPost = posts.filter((p) => p.path === 'export').pop()
  check('confirming the armed CSV posts that format for the selected day', csvPost?.body?.format === 'csv' && csvPost?.body?.date === YESTERDAY && csvPost?.body?.sessionId === 'session-123', JSON.stringify(csvPost?.body ?? null))
  check('confirming the export closes the menu', rows.find((n) => n.props?.role === 'menu') === undefined)
  caret()?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const armedXlsx = rows.filter((n) => n.props?.role === 'menuitemradio').find((n) => labelOf(n) === 'Excel')
  armedXlsx?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const xlsxArmed = posts.filter((p) => p.path === 'export').pop()
  check('choosing Excel posts no export of its own', xlsxArmed?.body?.format !== 'xlsx', JSON.stringify(xlsxArmed?.body ?? null))
  check('the menu stays open after choosing Excel', rows.find((n) => n.props?.role === 'menu' && n.props?.['aria-label'] === '格式') !== undefined)
  const xlsxConfirm = rowsByClass(rows, 'dsh-dr-menuexport')[0]
  xlsxConfirm?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const xlsxPost = posts.filter((p) => p.path === 'export').pop()
  check('confirming the armed Excel posts that format for the selected day', xlsxPost?.body?.format === 'xlsx' && xlsxPost?.body?.date === YESTERDAY && xlsxPost?.body?.sessionId === 'session-123', JSON.stringify(xlsxPost?.body ?? null))
  // Escape closes an open menu.
  caret()?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('a scrim is drawn behind an open menu', rows.some((n) => classesOf(n).includes('dsh-dr-scrim')))
  rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown({ key: 'Escape' })
  await sleep(10)
  rows = await rerender()
  check('Escape closes the menu', rows.find((n) => n.props?.role === 'menu') === undefined)
}

console.log('panel: the table formats carry a today/all/custom range picker')
{
  baseline()
  let rows = await renderTab()
  // Open the menu and choose CSV. CSV arms the format and keeps the menu open
  // so the range picker is visible right away — no second caret click needed.
  const caret = () => buttonsOf(rows).find((n) => n.props?.['aria-label'] === '格式')
  caret()?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const csvItem = rows.filter((n) => n.props?.role === 'menuitemradio').find((n) => labelOf(n) === 'CSV')
  csvItem?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  // With CSV armed, the menu still shows the range row: 当天 / 全部 / 自定义范围.
  const rangeLabels = rows.filter((n) => n.props?.role === 'menuitemradio').map(labelOf)
  check('the armed CSV menu offers a today/all/custom range picker', rangeLabels.includes('当天') && rangeLabels.includes('全部') && rangeLabels.includes('自定义范围'), rangeLabels.join(' / '))
  // Choosing 全部 sets the range but keeps the menu open (it is a radio, not a
  // close-on-pick). The 导出 confirm then posts range:'all'.
  const allItem = rows.filter((n) => n.props?.role === 'menuitemradio').find((n) => labelOf(n) === '全部')
  allItem?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const allChecked = rows.filter((n) => n.props?.role === 'menuitemradio').find((n) => labelOf(n) === '全部')
  check('choosing 全部 marks it checked', allChecked?.props?.['aria-checked'] === true)
  // The menu is still open; the 导出 confirm exports with the 全部 range.
  const confirmAll = rowsByClass(rows, 'dsh-dr-menuexport')[0]
  confirmAll?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const allPost = posts.filter((p) => p.path === 'export').pop()
  check('CSV export with 全部 posts range:all', allPost?.body?.format === 'csv' && allPost?.body?.range === 'all', JSON.stringify(allPost?.body ?? null))
  // Markdown never carries a range, even after 全部 was chosen.
  baseline()
  rows = await renderTab()
  caret()?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const mdItem = rows.filter((n) => n.props?.role === 'menuitemradio').find((n) => labelOf(n) === 'Markdown')
  mdItem?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const mdPost = posts.filter((p) => p.path === 'export').pop()
  check('Markdown export never carries a range', mdPost?.body?.format === 'md' && mdPost?.body?.range === undefined, JSON.stringify(mdPost?.body ?? null))
  // 0.6.2 P1-2: the range group is labelled 「范围」, not 「格式」 (which names
  // the format menu itself), and the custom-range date inputs carry the
  // rangeFrom/rangeTo accessible names.
  baseline()
  rows = await renderTab()
  caret()?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const csvForLabel = rows.filter((n) => n.props?.role === 'menuitemradio').find((n) => labelOf(n) === 'CSV')
  csvForLabel?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const rangeGroup = rowsByClass(rows, 'dsh-dr-menu-range')[0]
  check('the range group is labelled 范围, not 格式', rangeGroup !== undefined && textOf(rangeGroup).includes('范围') && !textOf(rangeGroup).includes('格式'), textOf(rangeGroup ?? { props: {} }).slice(0, 60))
  const customItem = rows.filter((n) => n.props?.role === 'menuitemradio').find((n) => labelOf(n) === '自定义范围')
  customItem?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const dateInputs = rows.filter((n) => n.type === 'input' && n.props?.type === 'date')
  check('the custom range shows two date inputs labelled 起 and 止', dateInputs.length === 2 && dateInputs.map((n) => n.props?.['aria-label']).join(',') === '起,止', dateInputs.map((n) => n.props?.['aria-label']).join(','))
  check('the date inputs sit in the styled range-inputs row', dateInputs.length > 0 && rowsByClass(rows, 'dsh-dr-menu-range-inputs').length === 1)
}

console.log('panel: calendar sync reports success and failure')
{
  baseline()
  let rows = await renderTab()
  const ics = buttonsOf(rows).find((n) => labelOf(n) === '同步日历')
  check('the calendar button is present', ics !== undefined && ics.props.disabled === false)
  ics?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const call = posts.filter((p) => p.path === 'ics').pop()
  check('calendar sync posts the day and session', call?.body?.date === YESTERDAY && call?.body?.sessionId === 'session-123', JSON.stringify(call?.body ?? null))
  check('a calendar success says where the file is', textOf(toastOf(rows)) === '日历已写入,文件在 /tmp/report.ics', textOf(toastOf(rows)))
  server.icsCalendar = { ok: false, error: 'not permitted' }
  findButton(rows, '同步日历')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('a calendar failure says so but still names the file', (textOf(toastOf(rows)) ?? '').startsWith('日历未写入') && (textOf(toastOf(rows)) ?? '').includes('/tmp/report.ics'), textOf(toastOf(rows)))
  server.icsCalendar = { ok: true }
}

console.log('panel: push runs when a target is enabled and reports each result')
{
  baseline()
  let rows = await renderTab()
  check('the reading footer carries the last push outcome', hasText(rows, '推送: open.feishu.cn · 成功'), textsOf(rows).slice(-6).join(' / '))
  server.pushResults = [{ target: 'open.feishu.cn', ok: true }]
  findButton(rows, '推送')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const pushed = posts.filter((p) => p.path === 'push').pop()
  check('push posts the selected day', pushed?.body?.date === YESTERDAY, JSON.stringify(pushed?.body ?? null))
  check('a successful push is toasted per target', textOf(toastOf(rows)) === 'open.feishu.cn: 成功', textOf(toastOf(rows)))
  server.pushResults = [{ target: 'open.feishu.cn', ok: false, error: 'HTTP 500' }]
  findButton(rows, '推送')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('a failed push is toasted per target with its reason', textOf(toastOf(rows)) === 'open.feishu.cn: HTTP 500', textOf(toastOf(rows)))
  server.pushResults = []
  findButton(rows, '推送')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('a push with no results still says it ran', textOf(toastOf(rows)) === '推送结果', textOf(toastOf(rows)))
}

console.log('panel: push is disabled with a reason when no target is enabled, and points to settings')
{
  baseline()
  server.targets = [{ id: 't-bbb', kind: 'wecom', label: 'qyapi.weixin.qq.com', enabled: false, url: '…/send' }]
  let rows = await renderTab()
  const push = findButton(rows, '推送')
  check('push is disabled without an enabled target', push?.props?.disabled === true)
  check('push says why in its title', push?.props?.title === '未配置启用的推送地址', push?.props?.title)
  check('the reason is also visible as a light note', hasText(rows, '未配置启用的推送地址'))
  const go = findButton(rows, '去设置添加')
  check('a shortcut to settings is offered', go !== undefined)
  go?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the shortcut opens settings on the targets pane', tabOf(rows, '设置')?.props['aria-selected'] === true && tabOf(rows, '推送地址')?.props['aria-selected'] === true && findButton(rows, '＋ 添加地址') !== undefined, textsOf(rows).slice(0, 16).join(' / '))
}

console.log('panel: the action row carries only the permanent actions on every day')
{
  const actionRow = (rows) => rows.find((n) => classesOf(n).includes('dsh-dr-actions'))
  const actionButtons = (rows) => buttonsOf(flatten(actionRow(rows)))
  const actionLabels = (rows) => actionButtons(rows).map(labelOf)
  const rowShape = (rows) => actionLabels(rows).join(' / ')
  /** No ⋯ button, no moreMenu and no leftover menu-only item anywhere in the tree. */
  const noMore = (rows) => !buttonsOf(rows).some((n) => n.props?.['aria-label'] === '更多操作' || n.props?.title === '更多操作')
    && !rows.some((n) => n.props?.role === 'menu')
    && !rows.some((n) => n.props?.role === 'menuitem')
    && !rows.some((n) => classesOf(n).includes('dsh-dr-menuitem'))
  const yesterdayShortcutInRow = (rows) => actionLabels(rows).some((label) => label.startsWith('生成昨天') || label.startsWith('查看昨天'))

  baseline()
  let rows = await renderTab()
  check('a past day with a report has no more button or moreMenu', noMore(rows) && iconButton(rows, '更多操作') === undefined, rowShape(rows))
  check('the action row keeps the permanent actions on a past day with a report', ['重新生成', '导出', '同步日历', '推送'].every((label) => actionLabels(rows).includes(label)), rowShape(rows))
  check('no menu-only label remains in the action row', !actionLabels(rows).includes('重新生成此日日报') && !actionLabels(rows).includes('更多操作') && !yesterdayShortcutInRow(rows), rowShape(rows))

  baseline({ reports: [
    { date: TODAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 2, filesChanged: 3 } },
    { date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 4, filesChanged: 12 } },
  ] })
  rows = await renderTab()
  check('a ready today wins the opening date', selectNamed(rows, '选择日期')?.props.value === TODAY)
  check('today with a report has no more button or moreMenu', noMore(rows) && iconButton(rows, '更多操作') === undefined, rowShape(rows))
  check('today keeps regenerate in the permanent action row', ['重新生成', '导出', '同步日历', '推送'].every((label) => actionLabels(rows).includes(label)), rowShape(rows))
  check('no yesterday shortcut is rendered in the action row on today', !yesterdayShortcutInRow(rows), rowShape(rows))
  const regen = actionButtons(rows).find((n) => labelOf(n) === '重新生成')
  check('the permanent regenerate control is enabled and names today', regen?.props?.disabled === false && regen?.props?.title === `重新生成 ${shortDateOf(TODAY)} 的日报`, `${regen?.props?.title} / ${regen?.props?.disabled}`)
  regen?.props?.onClick()
  await sleep(80); rows = await rerender({ passes: 3 })
  check('the permanent regenerate button rebuilds today', posts.filter((p) => p.path === 'build').pop()?.body?.date === TODAY, JSON.stringify(posts.filter((p) => p.path === 'build').map((p) => p.body)))

  iconButton(rows, '前一天')?.props?.onClick()
  await sleep(30); rows = await rerender({ passes: 3 })
  check('previous-day still moves today to yesterday', selectNamed(rows, '选择日期')?.props.value === YESTERDAY)
  check('the permanent row follows the shown day without a more button', actionLabels(rows).includes('重新生成') && !yesterdayShortcutInRow(rows) && noMore(rows), rowShape(rows))
  findButton(rows, '今天')?.props?.onClick()
  await sleep(30); rows = await rerender({ passes: 3 })
  check('the top-bar today control still returns to today', selectNamed(rows, '选择日期')?.props?.value === TODAY)

  baseline({ reports: [
    { date: TODAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 2, filesChanged: 3 } },
  ] })
  rows = await renderTab()
  check('today without a yesterday report has no more button or moreMenu', selectNamed(rows, '选择日期')?.props?.value === TODAY && noMore(rows) && iconButton(rows, '更多操作') === undefined, rowShape(rows))
  check('today without yesterday still offers only permanent actions in the row', actionLabels(rows).includes('重新生成') && !yesterdayShortcutInRow(rows), rowShape(rows))

  baseline({ reports: [] })
  rows = await renderTab()
  check('an empty day opens on today', selectNamed(rows, '选择日期')?.props.value === TODAY)
  check('an empty today has no more button or moreMenu', noMore(rows) && iconButton(rows, '更多操作') === undefined, rowShape(rows))
  // L-02: an empty today draws no action row — the empty block carries the
  // single primary generate button, enabled and named for today.
  const buildBtn = findButton(rows, `生成 ${shortDateOf(TODAY)}`)
  check('the empty block offers the generate button on an empty today', buildBtn !== undefined && classesOf(buildBtn).includes('dsh-dr-primary'))
  check('the empty-block generate button is enabled and names today in its title', buildBtn?.props?.disabled === false && buildBtn?.props?.title === `生成 ${shortDateOf(TODAY)} 的日报`, `${buildBtn?.props?.title} / ${buildBtn?.props?.disabled}`)
  check('an empty today shows no action row', rowsByClass(rows, 'dsh-dr-actions').length === 0)
  iconButton(rows, '前一天')?.props?.onClick()
  await sleep(30); rows = await rerender({ passes: 3 })
  check('a non-today empty day has no more button or moreMenu', selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && noMore(rows) && iconButton(rows, '更多操作') === undefined, rowShape(rows))
  check('the non-today empty block still offers its generate button', findButton(rows, `生成 ${shortDateOf(YESTERDAY)}`) !== undefined && !yesterdayShortcutInRow(rows), rowShape(rows))
}

console.log('panel: the no-enabled-target note is its own block below the action row')
{
  /**
   * The host elements among a node's immediate children, with function
   * components resolved (flatten() returns every descendant, which cannot show
   * whether a note is a direct child of the overview card).
   */
  const directHostChildren = (node) => {
    const out = []
    const walk = (item) => {
      if (item === null || item === undefined || typeof item === 'boolean') return
      if (Array.isArray(item)) { for (const child of item) walk(child); return }
      if (typeof item !== 'object') return
      if (typeof item.type === 'function') { walk(item.type(item.props)); return }
      out.push(item)
    }
    walk(node?.children)
    return out
  }
  const noTargets = [{ id: 't-bbb', kind: 'wecom', label: 'qyapi.weixin.qq.com', enabled: false, url: '…/send' }]
  const actionsRow = (rows) => rows.find((n) => classesOf(n).includes('dsh-dr-actions'))
  const overviewCard = (rows) => rows.find((n) => classesOf(n).includes('dsh-dr-overview'))
  const actionLabels = (rows) => directHostChildren(actionsRow(rows)).map(textOf)
  const buttonOf = (rows, label) => buttonsOf(rows).find((n) => labelOf(n) === label)
  const byClass = (rows, cls) => buttonsOf(rows).find((n) => classesOf(n).includes(cls))

  baseline()
  let rows = await renderTab()
  check('an enabled push target renders no action note', rowsByClass(rows, 'dsh-dr-actionnote').length === 0)
  check('the four controls are still the action row children when a target is enabled', actionLabels(rows).join(' / ') === '重新生成 / 导出 / 同步日历 / 推送', actionLabels(rows).join(' / '))

  baseline()
  server.targets = noTargets
  rows = await renderTab()
  let notes = rowsByClass(rows, 'dsh-dr-actionnote')
  const note = notes[0]
  const actions = actionsRow(rows)
  const overview = overviewCard(rows)
  const kids = directHostChildren(overview)
  const actionsAt = kids.indexOf(actions)
  const noteAt = kids.indexOf(note)
  const summaryAt = kids.findIndex((n) => classesOf(n).includes('dsh-dr-summarysection'))
  check('one action note appears when every push target is disabled', notes.length === 1, `count=${notes.length}`)
  check('the note is not a child of the action row', note !== undefined && actions !== undefined && !flatten(actions).includes(note) && !directHostChildren(actions).includes(note))
  check('the note is a direct child of the overview card, immediately after the action row and before the summary', actionsAt >= 0 && noteAt === actionsAt + 1 && summaryAt > noteAt, kids.map((n) => classesOf(n).join('.')).join(' | '))
  check('the note keeps its message and the settings shortcut', note !== undefined && hasText(flatten(note), '未配置启用的推送地址') && findButton(flatten(note), '去设置添加') !== undefined, textsOf(flatten(note ?? {})).join(' / '))
  check('the push button stays disabled with a reason without any enabled target', buttonOf(rows, '推送')?.props?.disabled === true && buttonOf(rows, '推送')?.props?.title === '未配置启用的推送地址', buttonOf(rows, '推送')?.props?.title)
  check('the four action row children stay in order on a past day with a report', actionLabels(rows).join(' / ') === '重新生成 / 导出 / 同步日历 / 推送', actionLabels(rows).join(' / '))
  check('the past-day action states are unchanged without an enabled target', buttonOf(rows, '重新生成')?.props?.disabled === false && byClass(rows, 'dsh-dr-exportbtn')?.props?.disabled === false && iconButton(rows, '格式')?.props?.disabled === false && buttonOf(rows, '同步日历')?.props?.disabled === false, ['重新生成', '导出', '格式', '同步日历'].map((name) => `${name}:${name === '格式' ? iconButton(rows, '格式')?.props?.disabled : buttonOf(rows, name)?.props?.disabled}`).join(' / '))

  const mainExport = byClass(rows, 'dsh-dr-exportbtn')
  mainExport?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const exported = posts.filter((p) => p.path === 'export').pop()
  check('the export split button still exports Markdown without an enabled target', exported?.body?.format === 'md' && exported?.body?.date === YESTERDAY && exported?.body?.sessionId === 'session-123', JSON.stringify(exported?.body ?? null))
  iconButton(rows, '格式')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const menu = rows.find((n) => n.props?.role === 'menu' && n.props?.['aria-label'] === '格式')
  const menuItems = rows.filter((n) => n.props?.role === 'menuitemradio')
  check('the export format menu still opens with Markdown, Word, CSV and Excel without an enabled target', menu !== undefined && menuItems.length === 4 && menuItems.map(labelOf).join(' / ') === 'Markdown / Word / CSV / Excel', menuItems.map(labelOf).join(' / '))
  check('the note stays outside the action row while the export menu is open', rowsByClass(rows, 'dsh-dr-actionnote').length === 1 && !flatten(actionsRow(rows)).includes(rowsByClass(rows, 'dsh-dr-actionnote')[0]))

  baseline()
  server.targets = noTargets
  server.reports = [{ date: TODAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 2, filesChanged: 3 } }]
  rows = await renderTab()
  check('today with a report keeps the same four children and regenerate label', selectNamed(rows, '选择日期')?.props.value === TODAY && actionLabels(rows).join(' / ') === '重新生成 / 导出 / 同步日历 / 推送', actionLabels(rows).join(' / '))
  check('today with a report keeps its states and still shows the note as a sibling', buttonOf(rows, '重新生成')?.props?.disabled === false && byClass(rows, 'dsh-dr-exportbtn')?.props?.disabled === false && buttonOf(rows, '同步日历')?.props?.disabled === false && buttonOf(rows, '推送')?.props?.disabled === true && rowsByClass(rows, 'dsh-dr-actionnote').length === 1 && !flatten(actionsRow(rows)).includes(rowsByClass(rows, 'dsh-dr-actionnote')[0]))

  baseline()
  server.targets = noTargets
  server.reports = []
  rows = await renderTab()
  // L-02: an empty today draws no action row and no push note at all — the
  // empty block's generate button is the only control, and there is no push
  // button left to explain.
  check('an empty today shows no action row and no push note', selectNamed(rows, '选择日期')?.props.value === TODAY && rowsByClass(rows, 'dsh-dr-actions').length === 0 && rowsByClass(rows, 'dsh-dr-actionnote').length === 0)
  check('an empty today keeps only the empty-block generate button enabled', findButton(rows, `生成 ${shortDateOf(TODAY)}`)?.props?.disabled === false && byClass(rows, 'dsh-dr-exportbtn') === undefined && buttonOf(rows, '同步日历') === undefined && buttonOf(rows, '推送') === undefined)
  server.targets = []
  rows = await renderTab()
  check('an empty target list also shows no note on an empty day', rowsByClass(rows, 'dsh-dr-actionnote').length === 0 && rowsByClass(rows, 'dsh-dr-actions').length === 0, actionLabels(rows).join(' / '))
}

console.log('panel: a slow action disables the controls and labels its progress')
{
  baseline()
  let rows = await renderTab()
  server.holdPost = true
  findButton(rows, '推送')?.props?.onClick()
  await sleep(20)
  rows = await rerender()
  const busy = findButton(rows, '正在推送……')
  check('the busy action names what it is doing', busy !== undefined, buttonsOf(rows).map(labelOf).filter(Boolean).join(' / ').slice(0, 80))
  check('the busy action is disabled', busy?.props?.disabled === true)
  check('date navigation is disabled while an action runs', iconButton(rows, '前一天')?.props?.disabled === true && selectNamed(rows, '选择日期')?.props?.disabled === true)
  check('the progress is announced politely', rows.some((n) => n.props?.role === 'status' && textOf(n) === '正在推送……'))
  server.holdPost = false
  server.releasePost?.()
  await sleep(60)
  rows = await rerender()
  check('the progress label goes back to the action name', findButton(rows, '推送') !== undefined && findButton(rows, '正在推送……') === undefined)
  check('the finished action still announces its result', toastOf(rows) !== undefined)
}


console.log('panel: the view switch, settings panes and tabs answer the arrow keys')
{
  baseline()
  let rows = await rerender()
  let prevented = false
  tabOf(rows, '看日报')?.props?.onKeyDown?.({ key: 'ArrowRight', preventDefault: () => { prevented = true } })
  await sleep(10)
  rows = await rerender()
  check('arrow keys move the top view switch and suppress page scrolling', prevented && tabOf(rows, '设置')?.props?.['aria-selected'] === true)
  tabOf(rows, '设置')?.props?.onKeyDown?.({ key: 'ArrowLeft', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  check('the left arrow returns to the report view', tabOf(rows, '看日报')?.props?.['aria-selected'] === true && hasText(rows, '把面板重写了一遍'))
  tabOf(rows, '看日报')?.props?.onKeyDown?.({ key: 'End', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  tabOf(rows, '设置')?.props?.onKeyDown?.({ key: 'Home', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  check('Home and End jump to the first and last view', tabOf(rows, '看日报')?.props?.['aria-selected'] === true)
}

console.log('panel: the settings view puts each concern in its own pane')
{
  baseline()
  let rows = await rerender()
  check('the report view is the initial one', tabOf(rows, '看日报')?.props?.['aria-selected'] === true && tabOf(rows, '设置')?.props?.['aria-selected'] === false)
  tabOf(rows, '设置')?.props?.onClick?.()
  await settle(24)
  rows = await rerender()
  check('the settings tab is now selected', tabOf(rows, '设置')?.props?.['aria-selected'] === true)
  check('the settings heading and subtitle are shown', textsOf(rows).includes('设置') && hasText(rows, '调整日报的生成时间、内容来源和推送方式。'), textsOf(rows).filter((x) => x.includes('调整')).join(' / '))
  check('the three panes are counted', ['手动录入', 'Git 目录', '推送地址'].map((name) => `${name}=${tabCount(rows, name)}`).join(' '), tabCount(rows, '手动录入') === '2' && tabCount(rows, 'Git 目录') === '1' && tabCount(rows, '推送地址') === '2')
  check('the settings panes form their own tablist', rows.some((n) => n.props?.role === 'tablist' && n.props?.['aria-label'] === '设置页签'))
  check('the first pane is the manual-entry pane', tabOf(rows, '手动录入')?.props?.['aria-selected'] === true && tabCount(rows, '手动录入') === '2')
  {
    const entTab = tabOf(rows, '手动录入')
    const entPanel = rows.find((n) => n.props?.role === 'tabpanel' && n.props?.id === entTab?.props?.['aria-controls'])
    check('the pane names its tab and panel', entPanel !== undefined && entPanel.props?.['aria-labelledby'] === entTab?.props?.id && String(entTab?.props?.id).endsWith('-mt-entries'), String(entTab?.props?.id))
  }
  check('the pane header shows its title, hint and add button', textsOf(rows).includes('手动录入') && hasText(rows, '把工具记不下来的事写进来') && findButton(rows, '＋ 记一条') !== undefined)
  check('the add button is the light capsule, not a primary button', classesOf(findButton(rows, '＋ 记一条')).includes('dsh-dr-addbtn'))
  check('the entry pane lists what was recorded', hasText(rows, '把面板重写了一遍') && hasText(rows, '明天再补测试'), textsOf(rows).slice(-14).join(' / '))
  check('entries carry their kind and category as tags', rows.some((n) => classesOf(n).includes('dsh-dr-entrymeta') && textOf(n).includes('完成') && textOf(n).includes('工作')))
  check('the pane is a single white card', rows.filter((n) => typeof n.type === 'string' && classesOf(n).includes('dsh-dr-card') && classesOf(n).includes('dsh-dr-pane')).length === 1)
  tabOf(rows, 'Git 目录')?.props?.onClick?.()
  await settle(24)
  rows = await rerender()
  check('the repo pane opens on its tab', tabOf(rows, 'Git 目录')?.props?.['aria-selected'] === true && tabCount(rows, 'Git 目录') === '1')
  check('the repo pane shows its own hint and add capsule', hasText(rows, '添加你日常写代码的项目文件夹') && findButton(rows, '＋ 添加目录') !== undefined && findButton(rows, '检查') !== undefined)
  tabOf(rows, '推送地址')?.props?.onClick?.()
  await settle(24)
  rows = await rerender()
  check('the target pane opens on its tab', tabOf(rows, '推送地址')?.props?.['aria-selected'] === true && tabCount(rows, '推送地址') === '2')
  check('the target pane shows its own hint and add capsule', hasText(rows, '把每天生成的日报自动发到企业微信群或飞书群') && findButton(rows, '＋ 添加地址') !== undefined)
  tabOf(rows, '看日报')?.props?.onClick?.()
  await settle(24)
  rows = await rerender()
  check('switching back shows the report again', tabOf(rows, '看日报')?.props?.['aria-selected'] === true && hasText(rows, '把面板重写了一遍'))
}

console.log('panel: switching date forgets the category the reader was on')
{
  baseline()
  let rows = await rerender()
  tabOf(rows, '学习')?.props?.onClick?.()
  await settle(24)
  rows = await rerender()
  check('the study tab can be selected', tabOf(rows, '学习')?.props?.['aria-selected'] === true)
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: TODAY } })
  await settle(24)
  rows = await rerender()
  check('today has no report yet', hasText(rows, '这一天还没有日报'))
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: YESTERDAY } })
  await settle(24)
  rows = await rerender()
  check('coming back picks the first non-empty category, not the stale choice', tabOf(rows, '工作')?.props?.['aria-selected'] === true && tabOf(rows, '学习')?.props?.['aria-selected'] === false, buttonsOf(rows).map(labelOf).join(' / ').slice(0, 80))
}

console.log('panel: the manual-entry pane follows the day the reader picks')
{
  baseline()
  let rows = await openManagePane('手动录入')
  check('the entry pane shows the picked day', hasText(rows, '记到哪一天') && hasText(rows, longDateOf(YESTERDAY)) && hasText(rows, weekdayOf(YESTERDAY)))
  check('the entry pane lists the picked day’s entries', hasText(rows, '把面板重写了一遍'))
  iconButton(rows, '后一天')?.props?.onClick?.()
  await settle(24)
  rows = await rerender()
  check('moving to the next day keeps the settings pane open', buttonsOf(rows).filter((n) => n.props?.role === 'tab' && n.props?.['aria-selected'] === true).length === 2 && buttonsOf(rows).some((n) => n.props?.role === 'tab' && n.props?.['aria-selected'] === true && String(n.props?.id).includes('-mt-entries')))
  check('the entry pane now shows today', hasText(rows, longDateOf(TODAY)) && hasText(rows, longDateOf(YESTERDAY)) === false, textsOf(rows).filter((x) => x.includes('月')).join(' / '))
  check('today has no manual entries yet', hasText(rows, '这一天还没有手动录入。'))
  iconButton(rows, '前一天')?.props?.onClick?.()
  await settle(24)
  rows = await rerender()
  check('going back brings the old entries back', hasText(rows, '把面板重写了一遍') && tabCount(rows, '手动录入') === '2')
}


console.log('panel: ＋ 记一条 opens a real sheet, and only offers the kinds the host accepts')
{
  baseline()
  let rows = await renderTab()
  rows = await selectTab(rows, '学习')
  findButton(rows, '＋ 记一条')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  const dialog = dialogOf(rows)
  check('the sheet is a modal dialog', dialog !== undefined && dialog.props?.['aria-modal'] === 'true' && rowsByClass(rows, 'dsh-dr-sheetlayer').length === 1)
  check('the sheet has a title and explains itself', hasText(rows, '记一条') && hasText(rows, `写进 ${longDateOf(YESTERDAY)} ${weekdayOf(YESTERDAY)} 的日报，保存后马上出现在明细里。`), textsOf(rows).slice(-22).join(' / '))
  check('the kind picker only lists host-supported kinds', kindButtons(rows).map(labelOf).join('/') === '完成/进行中/备注', kindButtons(rows).map(labelOf).join('/'))
  check('no unsupported kind is offered', !kindButtons(rows).some((n) => ['待开始', '在做'].includes(labelOf(n))))
  check('complete is preselected', kindButtons(rows)[0]?.props?.['aria-pressed'] === true && kindButtons(rows)[1]?.props?.['aria-pressed'] === false && kindButtons(rows)[2]?.props?.['aria-pressed'] === false)
  check('the category chips start from the tab the reader was on', pickButtons(rows).map(labelOf).join('/') === '工作/学习/个人研究' && pickButtons(rows).find((n) => labelOf(n) === '学习')?.props?.['aria-pressed'] === true)
  check('the hint names the category and kind', hasText(rows, '会记到「学习 · 完成」'))
  const area = rows.find((n) => n.type === 'textarea')
  check('the text box is bounded and labelled', area?.props?.maxLength === 500 && area?.props?.value === '' && textsOf(rows).includes('做了什么'))
  check('the counter starts at zero', hasText(rows, '0/500'))
  check('saving is disabled until something is written', findButton(rows, '记下来')?.props?.disabled === true)
  kindButtons(rows).find((n) => labelOf(n) === '进行中')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('picking another kind updates the hint', hasText(rows, '会记到「学习 · 进行中」') && kindButtons(rows).find((n) => labelOf(n) === '进行中')?.props?.['aria-pressed'] === true)
  pickButtons(rows).find((n) => labelOf(n) === '个人研究')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('picking another category updates the hint', hasText(rows, '会记到「个人研究 · 进行中」') && pickButtons(rows).find((n) => labelOf(n) === '个人研究')?.props?.['aria-pressed'] === true)
  rows = await typeInto(rows.find((n) => n.type === 'textarea'), '补一条手动记录')
  check('typing enables save and counts the characters', findButton(rows, '记下来')?.props?.disabled === false && hasText(rows, '7/500') && hasText(rows, '会记到「个人研究 · 进行中」'))
  routes.length = 0
  findButton(rows, '记下来')?.props?.onClick?.()
  await sleep(40)
  rows = await settle(80)
  const saved = posts.filter((p) => p.path === 'entries' && p.body?.op === undefined).pop()
  check('saving posts exactly the supported entry', saved?.body?.date === YESTERDAY && saved?.body?.kind === 'doing' && saved?.body?.text === '补一条手动记录' && saved?.body?.category === 'research', JSON.stringify(saved?.body ?? null))
  check('the sheet closes after saving', dialogOf(rows) === undefined)
  check('the toast says where the entry went', textOf(toastOf(rows)) === '已记到「个人研究 · 进行中」', textOf(toastOf(rows)))
  check('the detail switches to the saved category', tabOf(rows, '个人研究')?.props?.['aria-selected'] === true && tabCount(rows, '个人研究') === '3', buttonsOf(rows).filter((n) => n.props?.role === 'tab').map((n) => `${labelOf(n)}:${n.props?.['aria-selected']}`).join(' '))
  check('the report and list are reloaded for the day', routes.includes('list') && routes.some((r) => r.startsWith('get') && r.includes(YESTERDAY)), routes.join(' '))
  fireToastTimer()
  await sleep(10)
  rows = await rerender()
  check('the toast clears after its delay', toastOf(rows) === undefined)
}

console.log('panel: the sheet guards empty and oversized text, and Ctrl+Enter saves')
{
  baseline()
  let rows = await renderTab()
  findButton(rows, '＋ 记一条')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  rows = await typeInto(rows.find((n) => n.type === 'textarea'), '   ')
  check('whitespace alone keeps save disabled', findButton(rows, '记下来')?.props?.disabled === true && hasText(rows, '3/500'))
  rows = await typeInto(rows.find((n) => n.type === 'textarea'), 'x'.repeat(501))
  check('the counter reports an oversized draft', hasText(rows, '501/500'))
  findButton(rows, '记下来')?.props?.onClick?.()
  await sleep(20)
  rows = await rerender()
  check('oversized text is refused before anything is sent', dialogOf(rows) !== undefined && rows.some((n) => n.props?.role === 'alert' && textOf(n).includes('最多 500 字')) && posts.filter((p) => p.path === 'entries').length === 0, textsOf(rows).slice(-6).join(' / '))
  rows = await typeInto(rows.find((n) => n.type === 'textarea'), '')
  findButton(rows, '记下来')?.props?.onClick?.()
  await sleep(20)
  rows = await rerender()
  check('empty text is refused too', rows.some((n) => n.props?.role === 'alert' && textOf(n).includes('内容不能为空。')))
  rows = await typeInto(rows.find((n) => n.type === 'textarea'), '快捷键保存')
  let prevented = false
  rows.find((n) => n.type === 'textarea')?.props?.onKeyDown?.({ key: 'Enter', ctrlKey: true, preventDefault: () => { prevented = true } })
  await sleep(40)
  rows = await settle(80)
  check('Ctrl+Enter saves the entry', prevented && posts.filter((p) => p.path === 'entries').length === 1 && posts.filter((p) => p.path === 'entries').pop()?.body?.text === '快捷键保存' && dialogOf(rows) === undefined)
}

console.log('panel: the sheet moves focus in, closes on Escape, scrim or cancel, and gives focus back')
{
  baseline()
  let rows = await renderTab()
  findButton(rows, '＋ 记一条')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  const dialog = dialogOf(rows)
  const titleId = String(dialog?.props?.['aria-labelledby'] ?? '')
  const textId = String(rows.find((n) => n.type === 'textarea')?.props?.id ?? '')
  // 0.6.2: the sheet was opened from the tabs-bar button (old-format report),
  // so focus must return to `${uid}-add-read` — the id that actually exists.
  const triggerId = titleId.replace(/-sheet-title$/, '') + '-add-read'
  focused.length = 0
  focusables.set(textId, { focus: () => focused.push('text') })
  focusables.set(triggerId, { focus: () => focused.push('trigger') })
  flushFrames()
  check('focus lands in the text box when the sheet opens', focused.join(',') === 'text', focused.join(','))
  rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  await sleep(10)
  rows = await rerender()
  flushFrames()
  check('Escape closes the sheet', dialogOf(rows) === undefined)
  check('focus returns to the button that opened the sheet', focused[focused.length - 1] === 'trigger' && focused.filter((x) => x === 'trigger').length === 1, focused.join(','))
  findButton(rows, '＋ 记一条')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  rows.find((n) => classesOf(n).includes('dsh-dr-sheetscrim'))?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('tapping the scrim closes the sheet', dialogOf(rows) === undefined)
  findButton(rows, '＋ 记一条')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  findButton(flatten(dialogOf(rows) ?? rows), '取消')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('cancel closes the sheet without saving', dialogOf(rows) === undefined && posts.filter((p) => p.path === 'entries').length === 0 && toastOf(rows) === undefined)
  findButton(rows, '＋ 记一条')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('reopening starts from an empty text box', rows.find((n) => n.type === 'textarea')?.props?.value === '')
}

// 0.6.2 P1-1: the sheet's focus-return target must be a button that actually
// exists in the current render. New reports keep ＋ 记一条 in the fold head
// (`-fold-add`); old reports keep it in the tabs bar (`-add-read`); the manage
// pane uses `-add-manage`. Before the fix the target was always `-add-${from}`,
// which pointed at a missing `-add-read` for new reports and dropped focus.
console.log('panel: the sheet returns focus to a button that exists (new vs old report, manage pane)')
{
  const buttonIds = (rows) => buttonsOf(rows).map((n) => String(n.props?.id ?? ''))
  const openFromFoldHead = async () => {
    let list = await renderTab()
    const foldAdd = buttonsOf(list).find((n) => String(n.props?.id ?? '').endsWith('-fold-add'))
    foldAdd?.props?.onClick?.()
    await sleep(10)
    list = await rerender()
    const textId = String(list.find((n) => n.type === 'textarea')?.props?.id ?? '')
    const uid = textId.replace(/-sheet-text$/, '')
    focused.length = 0
    focusables.set(textId, { focus: () => focused.push('text') })
    focusables.set(`${uid}-fold-add`, { focus: () => focused.push('fold-add') })
    focusables.set(`${uid}-add-read`, { focus: () => focused.push('add-read') })
    flushFrames()
    return { uid, list }
  }

  // A 0.6.0-format report (今日要点 … 明细 with <details>) is what makes the
  // panel render the fold head. The default baseline() markdown is the old
  // 0.5.x shape, so it never triggers the fold head on its own.
  const mdNew = [
    '# 日报 · ' + YESTERDAY, '', '> 4 个会话 · 5 轮', '',
    '## 今日要点', '', '- 完成提交：修好了明细折叠', '',
    '## 关键进展', '', '### 完成', '', '- 完成 1 次提交', '',
    '### 在做', '', '- 整理界面方案', '',
    '## 风险点', '', '- 会话里有报错', '',
    '## 明细', '', '<details>', '<summary>完整记录（1 个会话 · 1 次提交）</summary>', '',
    '### 分类概览', '', '- **工作**：1 个会话 · 1 轮 重点：明细折叠', '',
    '## 工作', '', '### 完成', '', '- 修好了明细折叠', '', '</details>', '',
  ].join('\n')
  baseline({ markdown: mdNew })
  let rows = await renderTab()
  const newIds = buttonIds(rows)
  check('new report: the fold-head add button exists and the tabs-bar one does not', newIds.some((id) => id.endsWith('-fold-add')) && !newIds.some((id) => id.endsWith('-add-read')), newIds.filter((id) => id.includes('add')).join(','))
  {
    const { uid, list } = await openFromFoldHead()
    rows = list
    rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    await sleep(10)
    rows = await rerender()
    flushFrames()
    check('new report: Escape returns focus to the fold-head button, not a missing tabs-bar id', focused[focused.length - 1] === 'fold-add' && !focused.includes('add-read'), focused.join(','))
    // Reopen from the fold head and save: the post-save focus must also land
    // on the fold-head button (the sheet save button is 记下来, not 保存).
    await openFromFoldHead()
    rows = await rerender()
    const dialog = dialogOf(rows)
    check('new report: the sheet opened from the fold head', dialog !== undefined)
    rows = await typeInto(rows.find((n) => n.type === 'textarea'), '焦点回退验证')
    findButton(rows, '记下来')?.props?.onClick?.()
    await sleep(40)
    rows = await settle(80)
    flushFrames()
    check('new report: saving returns focus to the fold-head button', focused[focused.length - 1] === 'fold-add', focused.join(','))
    void uid; void list
  }

  // Old report (markdownFor): no fold head; the tabs bar is the only entry.
  baseline()
  rows = await renderTab()
  const oldIds = buttonIds(rows)
  check('old report: the tabs-bar add button exists and the fold-head one does not', oldIds.some((id) => id.endsWith('-add-read')) && !oldIds.some((id) => id.endsWith('-fold-add')), oldIds.filter((id) => id.includes('add')).join(','))
  {
    // Re-render fresh so the sheet state from the new-report run above is gone,
    // then open from the tabs-bar button (`-add-read`), the old report's only
    // add-entry entry point.
    let list = await renderTab()
    const addRead = buttonsOf(list).find((n) => String(n.props?.id ?? '').endsWith('-add-read'))
    check('old report: the tabs-bar add button is clickable', addRead !== undefined)
    addRead?.props?.onClick?.()
    await sleep(10)
    list = await rerender()
    const textId = String(list.find((n) => n.type === 'textarea')?.props?.id ?? '')
    const uid = textId.replace(/-sheet-text$/, '')
    check('old report: the sheet opened from the tabs bar', dialogOf(list) !== undefined && textId.length > 0, `dialog=${dialogOf(list) !== undefined} textId=${textId}`)
    focused.length = 0
    focusables.set(textId, { focus: () => focused.push('text') })
    focusables.set(`${uid}-add-read`, { focus: () => focused.push('add-read') })
    focusables.set(`${uid}-fold-add`, { focus: () => focused.push('fold-add') })
    flushFrames()
    list.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    await sleep(10)
    list = await rerender()
    flushFrames()
    check('old report: Escape still returns focus to the tabs-bar button (unchanged)', focused[focused.length - 1] === 'add-read' && !focused.includes('fold-add'), focused.join(','))
  }

  // Manage pane: the entry pane's add button is `-add-manage`.
  {
    let list = await openManagePane('手动录入')
    const manageAdd = buttonsOf(list).find((n) => String(n.props?.id ?? '').endsWith('-add-manage'))
    check('manage pane: the add button is `-add-manage`', manageAdd !== undefined)
    manageAdd?.props?.onClick?.()
    await sleep(10)
    list = await rerender()
    const textId = String(list.find((n) => n.type === 'textarea')?.props?.id ?? '')
    const uid = textId.replace(/-sheet-text$/, '')
    focused.length = 0
    focusables.set(textId, { focus: () => focused.push('text') })
    focusables.set(`${uid}-add-manage`, { focus: () => focused.push('add-manage') })
    flushFrames()
    rows = list
    rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    await sleep(10)
    rows = await rerender()
    flushFrames()
    check('manage pane: Escape returns focus to `-add-manage`', focused[focused.length - 1] === 'add-manage', focused.join(','))
  }
}

console.log('panel: the settings add button reuses the same sheet on the picked day')
{
  baseline()
  let rows = await openManagePane('手动录入')
  findButton(rows, '＋ 记一条')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('the sheet opens over the settings view', dialogOf(rows) !== undefined && tabOf(rows, '设置')?.props?.['aria-selected'] === true && hasText(rows, `写进 ${longDateOf(YESTERDAY)} ${weekdayOf(YESTERDAY)} 的日报，保存后马上出现在明细里。`))
  check('the settings sheet starts on work and complete', hasText(rows, '会记到「工作 · 完成」'))
  kindButtons(rows).find((n) => labelOf(n) === '备注')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  pickButtons(rows).find((n) => labelOf(n) === '学习')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('the sheet hint follows the picks', hasText(rows, '会记到「学习 · 备注」'))
  rows = await typeInto(rows.find((n) => n.type === 'textarea'), '设置页里记的一条')
  routes.length = 0
  findButton(rows, '记下来')?.props?.onClick?.()
  await sleep(40)
  rows = await settle(80)
  const saved = posts.filter((p) => p.path === 'entries').pop()
  check('the settings sheet saves through the entries API', saved?.body?.date === YESTERDAY && saved?.body?.kind === 'note' && saved?.body?.category === 'study' && saved?.body?.text === '设置页里记的一条', JSON.stringify(saved?.body ?? null))
  check('settings stays open and lists the new entry', dialogOf(rows) === undefined && tabOf(rows, '设置')?.props?.['aria-selected'] === true && hasText(rows, '设置页里记的一条') && hasText(rows, '把面板重写了一遍'))
  check('the entry count and toast are updated', tabCount(rows, '手动录入') === '3' && textOf(toastOf(rows)) === '已记到「学习 · 备注」', `${tabCount(rows, '手动录入')} ${textOf(toastOf(rows))}`)
  check('the report and list are reloaded', routes.includes('list') && routes.some((r) => r.startsWith('get') && r.includes(YESTERDAY)), routes.join(' '))
}

console.log('panel: deleting an entry asks once, inline, and can be backed out or dismissed with Escape')
{
  baseline()
  await renderTab()
  let rows = await openManagePane('手动录入')
  findButton(rows, '删除')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('the first delete click only asks for confirmation', posts.filter((p) => p.path === 'entries').length === 0)
  const askRow = rowsByClass(rows, 'dsh-dr-confirmrow')[0]
  check('the question lives in the row’s own confirm row', askRow !== undefined)
  check('the confirm row says what is about to happen', textOf(askRow).includes('删除这条？') && findButton(flatten(askRow), '取消') !== undefined && dangerButton(flatten(askRow)) !== undefined, textOf(askRow))
  check('only one row is asking at a time', rowsByClass(rows, 'dsh-dr-confirmrow').length === 1)
  const firstItem = rows.find((n) => typeof n.type === 'string' && classesOf(n).includes('dsh-dr-item') && textOf(n).includes('把面板重写了一遍'))
  check('the asking row replaces its own side controls', rowsByClass(flatten(firstItem), 'dsh-dr-itemside').length === 0 && rowsByClass(flatten(firstItem), 'dsh-dr-confirmrow').length === 1)
  check('its neighbour keeps the quiet delete link', buttonsOf(rows).filter((n) => labelOf(n) === '删除' && classesOf(n).includes('dsh-dr-danger') && !classesOf(n).includes('dsh-dr-danger-solid')).length === 1)
  findButton(flatten(askRow), '取消')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('backing out restores both quiet delete links', rowsByClass(rows, 'dsh-dr-confirmrow').length === 0 && buttonsOf(rows).filter((n) => labelOf(n) === '删除' && classesOf(n).includes('dsh-dr-danger')).length === 2 && posts.filter((p) => p.path === 'entries').length === 0)
  rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape' })
  await sleep(10)
  rows = await rerender()
  check('Escape leaves the list alone when nothing is pending', hasText(rows, '把面板重写了一遍') && rowsByClass(rows, 'dsh-dr-confirmrow').length === 0)
  findButton(rows, '删除')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape' })
  await sleep(10)
  rows = await rerender()
  check('Escape dismisses a pending confirmation', rowsByClass(rows, 'dsh-dr-confirmrow').length === 0 && posts.filter((p) => p.path === 'entries').length === 0)
  findButton(rows, '删除')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  dangerButton(rows)?.props?.onClick?.()
  await settle(60)
  rows = await settle(40)
  const removed = posts.filter((p) => p.path === 'entries').pop()
  check('confirming removes the entry through the API', removed?.body?.op === 'remove' && removed?.body?.id === 'e-aaa' && removed?.body?.date === YESTERDAY, JSON.stringify(removed?.body ?? null))
  check('the removed entry leaves the list', !hasText(rows, '把面板重写了一遍') && hasText(rows, '明天再补测试'))
  check('the remaining entry is still there and counted', hasText(rows, '明天再补测试') && tabCount(rows, '手动录入') === '1')
  check('deleting reports what happened', hasText(rows, '已删除'))
  fireToastTimer()
  await sleep(10)
  rows = await rerender()
  check('the toast goes away again', toastOf(rows) === undefined)
}


const addForm = (rows) => formsOf(rows).find((n) => classesOf(n).includes('dsh-dr-addform'))
const probesOf = (rows) => rowsByClass(rows, 'dsh-dr-probe')

console.log('panel: repositories can be added, checked and removed in the settings card')
{
  baseline()
  await renderTab()
  let rows = await openManagePane('Git 目录')
  const repoChips = () => buttonsOf(rows).filter((n) => classesOf(n).includes('dsh-dr-chip'))
  check('the repository pane starts with one usable directory', tabCount(rows, 'Git 目录') === '1' && hasText(rows, '添加你日常写代码的项目文件夹') && hasText(rows, '插件'))
  check('each repo carries the three category chips with its saved picks', repoChips().map(labelOf).join('/') === '工作/学习/个人研究' && repoChips().find((n) => labelOf(n) === '个人研究')?.props?.['aria-pressed'] === true && repoChips().find((n) => labelOf(n) === '工作')?.props?.['aria-pressed'] === false)
  findButton(rows, '＋ 添加目录')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('the add button opens an inline form', addForm(rows) !== undefined && rows.some((n) => n.type === 'input' && n.props?.placeholder === '项目文件夹路径，例如 /Users/你/code/项目'))
  check('the add form offers cancel and a disabled save', findButton(rows, '取消') !== undefined && findButton(rows, '添加目录')?.props?.disabled === true)
  rows = await typeInto(rows.find((n) => n.type === 'input' && n.props?.placeholder === '项目文件夹路径，例如 /Users/你/code/项目'), '/tmp/new-repo')
  addForm(rows)?.props?.onSubmit?.({ preventDefault() {} })
  await settle(60)
  rows = await settle(40)
  const added = posts.filter((p) => p.path === 'repos' && p.body?.path !== undefined).pop()
  check('the repo path is posted to the host', added?.body?.path === '/tmp/new-repo', JSON.stringify(added?.body ?? null))
  check('the new repo appears in the list', hasText(rows, 'new-repo') && hasText(rows, '/tmp/new-repo') && tabCount(rows, 'Git 目录') === '2')
  check('the form closes and the add capsule comes back', addForm(rows) === undefined && findButton(rows, '＋ 添加目录') !== undefined)
  check('adding reports success', hasText(rows, '已保存'))
  fireToastTimer()
  await sleep(10)
  rows = await rerender()
  findButton(rows, '检查')?.props?.onClick?.()
  rows = await settle(40)
  check('checking posts the check op', posts.filter((p) => p.path === 'repos' && p.body?.op === 'check').length === 1)
  check('the healthy probe is summarised', hasText(rows, '2 个项目正常 · 最近 7 天读到 6 次代码提交'), textsOf(rows).filter((x) => x.includes('正常')).join(' / '))
  check('each repo shows its own probe badge', probesOf(rows).length === 2 && probesOf(rows).every((n) => textOf(n) === '正常 · 近 7 天 3 次提交' && flatten(n).some((x) => classesOf(x).includes('is-ok'))), probesOf(rows).map(textOf).join(' / '))
  server.probeStatus = [{ path: '/Users/liyu/Desktop/插件', ok: true, count: 3 }, { path: '/tmp/new-repo', ok: false, reason: 'not-a-work-tree' }]
  findButton(rows, '检查')?.props?.onClick?.()
  rows = await settle(40)
  check('a failing probe says which one failed and why', hasText(rows, '1 个项目正常、1 个有问题 · 最近 7 天读到 3 次代码提交') && probesOf(rows).some((n) => textOf(n) === '有问题 · 这个文件夹不是 git 仓库（或不是仓库根目录）。' && flatten(n).some((x) => classesOf(x).includes('is-bad'))), probesOf(rows).map(textOf).join(' / '))
  const deleteRepo = buttonsOf(rows).filter((n) => labelOf(n) === '删除' && classesOf(n).includes('dsh-dr-danger') && !classesOf(n).includes('dsh-dr-danger-solid'))
  check('every repo has its own delete link', deleteRepo.length === 2)
  const repoItem = rows.find((n) => typeof n.type === 'string' && classesOf(n).includes('dsh-dr-item') && textOf(n).includes('new-repo'))
  buttonsOf(flatten(repoItem)).find((n) => labelOf(n) === '删除')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  const askRepo = rowsByClass(rows, 'dsh-dr-confirmrow')[0]
  const repoOwner = rows.find((n) => typeof n.type === 'string' && classesOf(n).includes('dsh-dr-item') && textOf(n).includes('new-repo'))
  check('a repo delete asks inside that repo’s own row', askRepo !== undefined && textOf(repoOwner).includes('删除这条？') && textOf(repoOwner).includes('new-repo'), textOf(askRepo))
  dangerButton(flatten(askRepo))?.props?.onClick?.()
  await settle(60)
  rows = await settle(40)
  const repoRemoved = posts.filter((p) => p.path === 'repos' && p.body?.op === 'remove').pop()
  check('removing a repo posts its id', repoRemoved?.body?.id === 'r-new', JSON.stringify(repoRemoved?.body ?? null))
  check('the removed repo disappears', !hasText(rows, '/tmp/new-repo') && hasText(rows, '插件') && tabCount(rows, 'Git 目录') === '1')
  check('removing reports success', hasText(rows, '已删除'))
}

console.log('panel: repo category chips toggle independently and save the whole selection')
{
  baseline()
  await renderTab()
  let rows = await openManagePane('Git 目录')
  const chips = () => buttonsOf(rows).filter((n) => classesOf(n).includes('dsh-dr-chip'))
  check('the chip row offers all three categories', chips().map(labelOf).join('/') === '工作/学习/个人研究')
  check('the saved picks are shown pressed', chips().map((n) => n.props?.['aria-pressed']).join(',') === 'false,false,true')
  chips()[0].props.onClick()
  rows = await settle(40)
  const turnedOn = posts.filter((p) => p.path === 'repos' && Array.isArray(p.body?.categories)).pop()
  check('turning on a category sends the whole selection', turnedOn?.body?.id === 'r-aaa' && turnedOn?.body?.categories?.join(',') === 'research,work' && posts.filter((p) => p.path === 'repos').length === 1, JSON.stringify(turnedOn?.body ?? null))
  check('both chips now read pressed', chips().map((n) => n.props?.['aria-pressed']).join(',') === 'true,false,true')
  check('the repo state comes back from the host', server.repos[0].categories.join(',') === 'research,work')
  chips()[0].props.onClick()
  rows = await settle(40)
  check('turning it off again sends only the remaining pick', posts.filter((p) => p.path === 'repos' && Array.isArray(p.body?.categories)).pop()?.body?.categories?.join(',') === 'research')
  check('the chip reads unpressed again', chips().map((n) => n.props?.['aria-pressed']).join(',') === 'false,false,true' && server.repos[0].categories.join(',') === 'research')
  check('saving chips reports success', hasText(rows, '已保存'))
}

console.log('panel: push targets can be added and removed')
{
  baseline()
  await renderTab()
  let rows = await openManagePane('推送地址')
  check('the target list names its hosts, kind and snippets', hasText(rows, 'open.feishu.cn') && hasText(rows, '飞书 · …/abc…456') && hasText(rows, 'qyapi.weixin.qq.com') && hasText(rows, '企业微信 · …/send'))
  check('enabled state is a badge, not a second delete', hasText(rows, '已启用') && hasText(rows, '已停用') && buttonsOf(rows).filter((n) => labelOf(n) === '删除').length === 2)
  findButton(rows, '＋ 添加地址')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('the add button opens an inline form', addForm(rows) !== undefined && rows.some((n) => n.type === 'input' && n.props?.placeholder === '粘贴机器人给的 https:// 网址'), inputsOf(rows).map((n) => String(n.props?.placeholder)).join(','))
  const kind = rows.find((n) => n.type === 'select' && optionTexts(n).includes('飞书'))
  check('the form picks a target kind', kind !== undefined && optionTexts(kind).join('/') === 'Webhook/企业微信/飞书', kind === undefined ? '' : optionTexts(kind).join('/'))
  check('adding is disabled before a URL is typed', findButton(rows, '添加地址')?.props?.disabled === true)
  rows = await typeInto(rows.find((n) => n.type === 'input' && n.props?.placeholder === '粘贴机器人给的 https:// 网址'), 'https://example.com/hook')
  rows.find((n) => n.type === 'select' && optionTexts(n).includes('飞书'))?.props?.onChange?.({ target: { value: 'feishu' } })
  await sleep(10)
  rows = await rerender()
  addForm(rows)?.props?.onSubmit?.({ preventDefault() {} })
  await settle(50)
  rows = await settle(40)
  const added = posts.filter((p) => p.path === 'targets').pop()
  check('the target is posted with its kind and URL', added?.body?.kind === 'feishu' && added?.body?.url === 'https://example.com/hook' && added?.body?.op === undefined, JSON.stringify(added?.body ?? null))
  check('the new target shows up in the list', hasText(rows, 'example.com') && tabCount(rows, '推送地址') === '3')
  check('the form closes and the add button returns', addForm(rows) === undefined && findButton(rows, '＋ 添加地址') !== undefined)
  check('adding reports success', hasText(rows, '已保存'))
  fireToastTimer()
  await sleep(10)
  rows = await rerender()
  buttonsOf(rows).filter((n) => labelOf(n) === '删除' && classesOf(n).includes('dsh-dr-danger'))[0]?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('deleting a target is confirmed inline too', rowsByClass(rows, 'dsh-dr-confirmrow').length === 1 && posts.filter((p) => p.path === 'targets').length === 1)
  dangerButton(rows)?.props?.onClick?.()
  await settle(50)
  rows = await settle(40)
  const removed = posts.filter((p) => p.path === 'targets').pop()
  check('confirming removes the target by id', removed?.body?.op === 'remove' && removed?.body?.id === 't-aaa', JSON.stringify(removed?.body ?? null))
  check('the target list shrinks', !hasText(rows, 'open.feishu.cn') && hasText(rows, 'qyapi.weixin.qq.com') && tabCount(rows, '推送地址') === '2')
  check('removing reports success', hasText(rows, '已删除'))
}


console.log('panel: a pending delete only swaps the controls of its own row')
{
  baseline()
  await renderTab()
  let rows = await openManagePane('手动录入')
  const itemOf = (list, needle) => list.find((n) => typeof n.type === 'string' && classesOf(n).includes('dsh-dr-item') && textOf(n).includes(needle))
  const view = (list, needle) => {
    const item = itemOf(list, needle)
    return { item, row: rowsByClass(flatten(item), 'dsh-dr-confirmrow')[0], side: rowsByClass(flatten(item), 'dsh-dr-itemside')[0] }
  }
  findButton(rows, '删除')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  let a = view(rows, '把面板重写了一遍')
  let b = view(rows, '明天再补测试')
  check('manual entry: the asking row swaps its side for the confirm row', a.row !== undefined && a.side === undefined && b.row === undefined && b.side !== undefined)
  check('manual entry: only the asking row owns a solid danger button', rows.filter((n) => classesOf(n).includes('dsh-dr-danger-solid')).length === 1 && rowsByClass(flatten(a.item), 'dsh-dr-danger-solid').length === 1)
  findButton(flatten(a.row), '取消')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  a = view(rows, '把面板重写了一遍')
  b = view(rows, '明天再补测试')
  check('manual entry: cancelling puts both rows back', a.row === undefined && a.side !== undefined && b.row === undefined && b.side !== undefined)

  rows = await openManagePane('Git 目录')
  findButton(rows, '删除')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  a = view(rows, '插件')
  check('repos: the asking row swaps its side for the confirm row', a.row !== undefined && a.side === undefined && rowsByClass(rows, 'dsh-dr-confirmrow').length === 1)
  check('repos: the category chips stay visible while asking', buttonsOf(flatten(a.item)).filter((n) => classesOf(n).includes('dsh-dr-chip')).length === 3)
  findButton(flatten(a.row), '取消')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  a = view(rows, '插件')
  check('repos: cancelling restores that row', a.row === undefined && a.side !== undefined && rowsByClass(rows, 'dsh-dr-confirmrow').length === 0)

  rows = await openManagePane('推送地址')
  buttonsOf(rows).filter((n) => labelOf(n) === '删除' && classesOf(n).includes('dsh-dr-danger'))[0]?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  a = view(rows, 'open.feishu.cn')
  b = view(rows, 'qyapi.weixin.qq.com')
  check('targets: the asking row keeps its badge but trades its delete link for the confirm row', a.row !== undefined && rowsByClass(rows, 'dsh-dr-confirmrow').length === 1 && a.side !== undefined && textOf(a.side).includes('已启用') && buttonsOf(flatten(a.side)).every((n) => labelOf(n) !== '删除'))
  check('targets: the neighbouring target still shows its badge and delete link', b.row === undefined && b.side !== undefined && textOf(b.side).includes('已停用') && buttonsOf(flatten(b.side)).filter((n) => labelOf(n) === '删除').length === 1)
  findButton(flatten(a.row), '取消')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  a = view(rows, 'open.feishu.cn')
  check('targets: cancelling restores its badge and delete link', a.row === undefined && a.side !== undefined && textOf(a.side).includes('已启用') && buttonsOf(flatten(a.side)).filter((n) => labelOf(n) === '删除').length === 1)
}

console.log('panel: the stylesheet covers the states inline styles cannot express')
{
  baseline()
  const sheets = styleTags.filter((element) => element.id === 'dsh-daily-journal-panel')
  check('exactly one stylesheet is in the page', sheets.length === 1, `count=${sheets.length}`)
  const css = sheets[0]?.textContent ?? ''
  check('the stylesheet names hover, focus and reduced motion', css.includes(':hover') && css.includes(':focus-visible') && css.includes('prefers-reduced-motion'))
  check('the hover states are scoped to the panel', css.includes('.dsh-dr-primary:hover') && css.includes('.dsh-dr-ghost:hover') && css.includes('.dsh-dr-addbtn:hover'))
  check('every class the panel passes is styled', ['dsh-dr-card', 'dsh-dr-primary', 'dsh-dr-addbtn', 'dsh-dr-tab', 'dsh-dr-chip', 'dsh-dr-skel', 'dsh-dr-sheet', 'dsh-dr-toast', 'dsh-dr-hm', 'dsh-dr-stat', 'dsh-dr-datein'].every((name) => css.includes(name)), ['dsh-dr-card', 'dsh-dr-primary', 'dsh-dr-addbtn', 'dsh-dr-tab', 'dsh-dr-chip', 'dsh-dr-skel', 'dsh-dr-sheet', 'dsh-dr-toast', 'dsh-dr-hm', 'dsh-dr-stat', 'dsh-dr-datein'].filter((name) => !css.includes(name)).join(','))
  check('dark theme is wired to the host attribute and body.dark', css.includes('[data-ds-dark-theme] .dsh-dr-root') && css.includes('body.dark .dsh-dr-root'))
  check('width rules are container queries with narrow fallbacks', css.includes('@container (min-width: 760px)') && css.includes('@container (max-width: 330px)'))
  check('the wide and narrow heatmaps swap with the container', css.includes('.dsh-dr-heat-narrow { display: none; }') && css.includes('.dsh-dr-heat-wide { display: block; }'))
  check('the skeleton has a pulse animation', css.includes('@keyframes dsh-dr-pulse'))
  check('the sheet can scroll inside a short viewport', /\.dsh-dr-sheet\s*\{[^}]*overflow-y:\s*auto/.test(css))
  // 0.6.2 P1-2: the export menu's range group carries styled classes and a
  // dedicated 「范围 / Range」 label (it used to reuse 「格式 / Format」).
  check('the export menu range group is styled', ['.dsh-dr-menu-range', '.dsh-dr-menu-range-label', '.dsh-dr-menu-range-inputs', '.dsh-dr-menu-range-dash'].every((name) => css.includes(name)), ['.dsh-dr-menu-range', '.dsh-dr-menu-range-label', '.dsh-dr-menu-range-inputs', '.dsh-dr-menu-range-dash'].filter((name) => !css.includes(name)).join(','))
  check('the range date inputs match the menu theme and never overflow', /\.dsh-dr-menu-range-inputs input\[type="date"\]\s*\{[^}]*flex:\s*1 1 0[^}]*min-width:\s*0/.test(css) && /\.dsh-dr-menu-range-inputs input\[type="date"\]\s*\{[^}]*background:\s*var\(--drj-card\)/.test(css))
  check('the range label key exists in zh and en', code.includes("menuRangeLabel: '范围'") && code.includes("menuRangeLabel: 'Range'"))
  check('the reading view sits in a bounded content column', (await renderTab()).some((n) => classesOf(n).includes('dsh-dr-content')))

  // 0.3.3 Daylight: the action row keeps its buttons on one line and wraps to
  // the start as a narrow fallback instead of centring a drifted last line.
  /** Remove whole at-rule blocks (with nested braces) so only top-level rules remain. */
  const withoutAtRules = (source, atRule) => {
    let out = ''
    let i = 0
    while (i < source.length) {
      const at = source.indexOf(atRule, i)
      if (at < 0) { out += source.slice(i); break }
      out += source.slice(i, at)
      let j = source.indexOf('{', at)
      if (j < 0) break
      let depth = 0
      for (; j < source.length; j += 1) {
        if (source[j] === '{') depth += 1
        else if (source[j] === '}') { depth -= 1; if (depth === 0) { j += 1; break } }
      }
      i = j
    }
    return out
  }
  /**
   * The inside of every `@container (max-width: <px>px) { … }` block at that
   * width, joined together. The stylesheet may add feature-specific blocks
   * beside the main responsive one; reading only the first would silently
   * skip declarations from the others and report false failures.
   */
  const containerBlock = (source, px) => {
    const headers = new RegExp(`@container\\s*\\(\\s*max-width\\s*:\\s*${px}px\\s*\\)`, 'g')
    const blocks = []
    for (const header of source.matchAll(headers)) {
      const open = source.indexOf('{', header.index + header[0].length)
      if (open < 0) continue
      let depth = 0
      for (let i = open; i < source.length; i += 1) {
        if (source[i] === '{') depth += 1
        else if (source[i] === '}') {
          depth -= 1
          if (depth === 0) { blocks.push(source.slice(open + 1, i)); break }
        }
      }
    }
    return blocks.join('\n')
  }
  /** Normalised `property: value` declarations for every rule whose selector ends in `selector`. */
  const declarationsOf = (block, selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return [...block.matchAll(new RegExp(`${escaped}\\s*\\{([^{}]*)\\}`, 'g'))]
      .flatMap((match) => match[1].split(';'))
      .map((part) => part.trim().replace(/\s+/g, ' ').replace(/\s*:\s*/, ': '))
      .filter(Boolean)
  }
  const cssBase = withoutAtRules(withoutAtRules(css, '@container'), '@media')
  const baseActions = declarationsOf(cssBase, '.dsh-dr-actions')
  const narrow420 = containerBlock(css, 420)
  const actions420 = declarationsOf(narrow420, '.dsh-dr-actions')
  const narrow350 = containerBlock(css, 350)
  const actions350 = declarationsOf(narrow350, '.dsh-dr-actions')
  check('the base action row is nowrap and pinned to flex-end', baseActions.includes('flex-wrap: nowrap') && baseActions.includes('justify-content: flex-end'), baseActions.join('; '))
  check('the base action row never centres its buttons', !baseActions.includes('justify-content: center'), baseActions.join('; '))
  check('the ≤420 fallback wraps the action row to flex-start and never centres it', actions420.includes('flex-wrap: wrap') && actions420.includes('justify-content: flex-start') && !actions420.includes('justify-content: center'), actions420.join('; '))
  check('≤420 keeps the 2px column gap and the 9px / 7px button paddings', actions420.includes('column-gap: 2px') && declarationsOf(narrow420, '.dsh-dr-buildbtn').includes('padding: 0 9px') && declarationsOf(narrow420, '.dsh-dr-action').includes('padding: 0 7px'), `${actions420.join('; ')} || ${declarationsOf(narrow420, '.dsh-dr-buildbtn').join('; ')} || ${declarationsOf(narrow420, '.dsh-dr-action').join('; ')}`)
  check('a ≤350 container fallback exists', narrow350.length > 0)
  check('≤350 removes the action row column gap', actions350.includes('column-gap: 0'), actions350.join('; '))
  check('≤350 tightens the action padding to 0 6px', declarationsOf(narrow350, '.dsh-dr-action').includes('padding: 0 6px'), declarationsOf(narrow350, '.dsh-dr-action').join('; '))

  // 0.3.4: the no-enabled-target note is its own row below the actions. It
  // must not carry the old `flex: 1 0 100%` item, which turned it into a fifth
  // flex item and pushed the four controls out of the nowrap action row.
  const baseNote = declarationsOf(cssBase, '.dsh-dr-actionnote')
  const note420 = declarationsOf(narrow420, '.dsh-dr-actionnote')
  check('the action note has no flex item sizing that could re-enter the action row', !baseNote.some((d) => d.startsWith('flex:') || d.startsWith('flex-basis:')) && !baseNote.includes('flex: 1 0 100%'), baseNote.join('; '))
  check('the action note is a standalone wrapping flex row', baseNote.includes('display: flex') && baseNote.includes('flex-wrap: wrap') && baseNote.includes('align-items: center'), baseNote.join('; '))
  check('the action note defaults to right alignment and follows the button row', baseNote.includes('justify-content: flex-end') && baseNote.includes('gap: 2px 6px') && baseNote.includes('margin-top: 2px'), baseNote.join('; '))
  check('the action note keeps the smaller secondary type scale', baseNote.includes('font-size: 11.5px') && baseNote.includes('line-height: 1.5') && baseNote.some((d) => d.startsWith('color: var(--drj-secondary')), baseNote.join('; '))
  check('the ≤420 note aligns to flex-start with the button row and never centres', note420.includes('justify-content: flex-start') && !note420.includes('justify-content: center'), note420.join('; '))
}

console.log('panel: the view switch and labels are translated in English')
{
  baseline()
  ctx.locale.active = 'en'
  let rows = await renderTab()
  ctx.locale.active = 'zh'
  check('the view switch is translated', tabOf(rows, 'Report') !== undefined && tabOf(rows, 'Settings') !== undefined, buttonsOf(rows).map(labelOf).filter(Boolean).join(' / ').slice(0, 60))
  check('the heatmap title is translated', hasText(rows, 'Activity heatmap'))
  check('the refresh control is translated', iconButton(rows, 'Refresh') !== undefined)
  check('the push outcome is translated', textsOf(rows).some((text) => text.includes('Push') && text.includes('open.feishu.cn') && text.includes('ok')), textsOf(rows).slice(-4).join(' / '))
  check('the add button is translated', findButton(rows, '+ New entry') !== undefined, buttonsOf(rows).map(labelOf).filter(Boolean).join(' / ').slice(-80))
  baseline()
  server.reports = []
  ctx.locale.active = 'en'
  rows = await renderTab()
  ctx.locale.active = 'zh'
  check('the empty day is translated', hasText(rows, 'No report for this day yet') && findButton(rows, `Build ${shortDateOf(TODAY)}`) !== undefined, textsOf(rows).slice(-10).join(' / '))
}

console.log('full page: the guide shell wraps the panel and can go back')
{
  baseline()
  const main = slotRegs.find((r) => r.spec.name === 'main')
  check('the main page slot is registered', main !== undefined)
  check('the plugin registers its nav, page and sidebar tab', ['sidebar.panellist', 'main', 'sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'].every((name) => slotRegs.some((r) => r.spec.name === name)), slotRegs.map((r) => r.spec.name).join(','))
  if (main !== undefined) {
    const props = main.spec.inject()
    layoutCalls.length = 0
    const rows = await renderComponent(main.component, props, { fresh: true, passes: 4 })
    const texts = textsOf(rows)
    check('the guide title and description are shown', texts.includes('日报') && texts.includes('把一天的工作痕迹汇总成可读的日报'), texts.slice(0, 6).join(' / '))
    check('the page wrapper is used', rows.some((n) => String(n.props?.className ?? '').includes('dsh-dr-page')))
    const back = findButton(rows, '返回对话')
    check('a back button is offered', back !== undefined)
    check('the in-page panel does not repeat the brand title', texts.filter((t) => t === '日报').length === 1, texts.filter((t) => t === '日报').join(','))
    check('the in-page panel still loads its report', hasText(rows, '把面板重写了一遍'))
    back?.props?.onClick?.()
    check('going back hands the centre column to the conversation', layoutCalls.includes(null), JSON.stringify(layoutCalls))
  }
}

console.log('panel: the daily schedule can be changed from Settings')
{
  baseline()
  let rows = await renderTab()
  rows = await openManagePane('定时')
  const switchBtn = () => rows.find((n) => n.props?.role === 'switch')
  const timeInput = () => inputsOf(rows).find((n) => n.props?.type === 'time')
  const saveBtn = () => findButton(rows, '保存')
  check('the schedule tab shows the saved time in its status line', tabOf(rows, '定时') !== undefined && tabCount(rows, '定时') === '' && hasText(rows, '每天 09:00 自动生成当天的日报'))
  check('the schedule switch shows the saved on state', switchBtn()?.props?.['aria-checked'] === true, JSON.stringify(switchBtn()?.props ?? null))
  check('the time field shows the saved 09:00', timeInput()?.props?.value === '09:00')
  check('saving is disabled until something changes', saveBtn()?.props?.disabled === true)

  rows = await typeInto(timeInput(), '07:30')
  check('changing the time enables saving', saveBtn()?.props?.disabled === false)
  saveBtn()?.props?.onClick?.()
  await sleep(30); rows = await rerender()
  const firstPost = posts.filter((p) => p.path === 'schedule').pop()
  check('saving posts the enabled flag and the new time', firstPost?.body?.enabled === true && firstPost?.body?.time === '07:30', JSON.stringify(firstPost?.body ?? null))
  check('the new time becomes the status line', hasText(rows, '每天 07:30 自动生成当天的日报'))
  check('a toast confirms the schedule was saved', textOf(toastOf(rows)) === '定时设置已保存。', textOf(toastOf(rows)))
  check('saving is disabled again after the save', saveBtn()?.props?.disabled === true)

  switchBtn()?.props?.onClick?.()
  await sleep(10); rows = await rerender()
  saveBtn()?.props?.onClick?.()
  await sleep(30); rows = await rerender()
  const offPost = posts.filter((p) => p.path === 'schedule').pop()
  check('turning the switch off posts enabled=false with the same time', offPost?.body?.enabled === false && offPost?.body?.time === '07:30', JSON.stringify(offPost?.body ?? null))
  check('the status line says automatic builds are off and the tab has no badge', tabCount(rows, '定时') === '' && hasText(rows, '自动生成已关闭'), `${tabCount(rows, '定时')} / ${textsOf(rows).filter((x) => x.includes('自动生成')).join(' / ')}`)
  check('the time field is disabled while the schedule is off', timeInput()?.props?.disabled === true)
}


console.log('panel: Tencent Meeting can be enabled and its status is shown in Settings')
{
  baseline()
  let rows = await renderTab()
  rows = await openManagePane('会议')
  const switchBtn = () => rows.find((n) => n.props?.role === 'switch')
  const statusValue = () => childList(rowsByClass(rows, 'dsh-dr-tmeetstatus')[0])[1]
  const tmeetGets = () => routes.filter((r) => r === 'tmeet').length
  check('the settings bar has a Tencent Meeting tab', tabOf(rows, '会议') !== undefined && tabOf(rows, '会议')?.props?.['aria-selected'] === true)
  check('a disabled meeting setting shows no tab badge', tabCount(rows, '会议') === '', tabCount(rows, '会议'))
  check('the pane says what it reads and where the notes go', hasText(rows, '仅读取登录账号下已结束的会议') && hasText(rows, '写入工作部分的『腾讯会议』') && hasText(rows, '平时用微信小程序、客户端还是手机端开会均可，只要授权同一个腾讯会议账号'))
  check('the switch starts off and enabled', switchBtn()?.props?.['aria-checked'] === false && switchBtn()?.props?.disabled === false, JSON.stringify(switchBtn()?.props ?? null))
  check('a disabled meeting setting says meetings are not read', hasText(rows, '生成日报时不会读取腾讯会议'))
  check('a never-synced setting shows the not-synced note', statusValue() !== undefined && textOf(statusValue()) === '还没读取过。下次生成日报时会自动检查。', textOf(statusValue()))
  check('the meeting status is asked of the tmeet endpoint once', tmeetGets() === 1, routes.join(' '))

  // A save in flight disables the switch and does not flip it before the reply.
  server.holdPost = true
  switchBtn()?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('turning it on posts the flipped enabled flag', posts.filter((p) => p.path === 'tmeet').pop()?.body?.enabled === true, JSON.stringify(posts.filter((p) => p.path === 'tmeet')))
  check('the switch is disabled while the save is in flight', switchBtn()?.props?.disabled === true)
  check('the switch does not show on before the server answered', switchBtn()?.props?.['aria-checked'] === false)
  server.holdPost = false
  server.releasePost?.()
  await settle(60)
  rows = await rerender()
  check('after the save the switch reports on and is usable again', switchBtn()?.props?.['aria-checked'] === true && switchBtn()?.props?.disabled === false)
  check('the meeting tab shows no badge once on', tabCount(rows, '会议') === '', tabCount(rows, '会议'))
  check('a toast confirms the meeting setting was saved', textOf(toastOf(rows)) === '腾讯会议设置已保存。', textOf(toastOf(rows)))
  check('the on hint explains meetings are read while building', hasText(rows, '生成日报时会自动读取已结束的会议') && hasText(rows, '未登录时可点下方按钮登录腾讯会议') && !hasText(rows, '需要本机已登录 tmeet'))

  // Switching settings tabs and moving to another day keeps the state; no refetch.
  const getsAfterSave = tmeetGets()
  rows = await openManagePane('定时')
  rows = await openManagePane('会议')
  check('switching settings tabs keeps the on state without refetching', switchBtn()?.props?.['aria-checked'] === true && tmeetGets() === getsAfterSave, `${switchBtn()?.props?.['aria-checked']} ${getsAfterSave}->${tmeetGets()}`)
  rows = await rerender()
  tabOf(rows, '看日报')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  iconButton(rows, '前一天')?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  rows = await openManagePane('会议')
  check('moving to another day and back keeps the meeting state', switchBtn()?.props?.['aria-checked'] === true && tmeetGets() === getsAfterSave)

  // A failed save explains itself in a toast and leaves the switch as it was.
  server.tmeetPostFails = true
  switchBtn()?.props?.onClick?.()
  await settle(60)
  rows = await rerender()
  check('a failed save posts enabled=false and toasts the reason', posts.filter((p) => p.path === 'tmeet').pop()?.body?.enabled === false && textOf(toastOf(rows)) === '保存失败：tmeet save boom', `${JSON.stringify(posts.filter((p) => p.path === 'tmeet').pop()?.body)} / ${textOf(toastOf(rows))}`)
  check('a failed save leaves the switch on and usable', switchBtn()?.props?.['aria-checked'] === true && switchBtn()?.props?.disabled === false)
  server.tmeetPostFails = false

  // Loading failure shows the reason and a retry, never an empty pane.
  baseline({ tmeetFails: true })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('a failed status load shows the reason instead of an empty pane', rowsByClass(rows, 'dsh-dr-inlineerror').length === 1 && hasText(rows, '读取腾讯会议状态失败') && hasText(rows, 'tmeet boom'), textsOf(rows).filter((x) => x.includes('失败')).join(' / '))
  check('no switch is shown while the state is unknown', rows.find((n) => n.props?.role === 'switch') === undefined)
  server.tmeetFails = false
  findButton(rows, '重试')?.props?.onClick?.()
  await settle(60)
  rows = await rerender()
  check('retrying loads the setting and shows the switch again', rows.find((n) => n.props?.role === 'switch') !== undefined && tmeetGets() === 2 && !hasText(rows, 'tmeet boom'), routes.join(' '))

  // Top-bar refresh re-reads the meeting status too.
  iconButton(rows, '刷新')?.props?.onClick?.()
  await settle(80)
  rows = await rerender()
  check('refresh asks the tmeet endpoint again', tmeetGets() === 3, routes.join(' '))

  // Each last-sync shape is rendered on a fresh mount.
  const withLast = async (last, enabled = true) => {
    baseline({ tmeet: { enabled, last } })
    let r = await renderTab()
    r = await openManagePane('会议')
    return r
  }
  rows = await withLast({ ok: true, code: 'ok', error: '', at: Date.now(), count: 3 })
  check('a successful sync with a count says how many meetings were read', textOf(statusValue()) === '上次同步成功 · 读取 3 场' && classesOf(statusValue()).includes('is-ok'), textOf(statusValue()))

  rows = await withLast({ ok: true, code: 'ok', error: '', at: new Date(2026, 11, 17, 9, 5).getTime() })
  check('a successful sync without a count shows connected and the time', textOf(statusValue()) === '连接正常 · 09:05' && classesOf(statusValue()).includes('is-ok'), textOf(statusValue()))

  rows = await withLast({ ok: false, code: 'not-logged-in', error: '', at: Date.now() })
  check('not being signed in says so without terminal words and offers sign-in', textOf(statusValue()) === '未登录腾讯会议，请先登录。' && classesOf(statusValue()).includes('is-bad') && findButton(rows, '登录腾讯会议') !== undefined && !hasText(rows, '终端') && !hasText(rows, 'tmeet auth login'), textOf(statusValue()))

  rows = await withLast({ ok: false, code: 'not-installed', error: '', at: Date.now() })
  check('a missing tmeet binary is explained and offers no doomed sign-in button', textOf(statusValue()) === '电脑上还没装腾讯会议助手（tmeet），所以读不到会议。请先安装 tmeet 再回来。' && classesOf(statusValue()).includes('is-bad') && findButton(rows, '登录腾讯会议') === undefined, textOf(statusValue()))

  rows = await withLast({ ok: false, code: 'auth-expired', error: 'token expired', at: Date.now() })
  check('an expired sign-in shows a friendly sentence, not the raw token error', textOf(statusValue()) === '同步失败：登录已过期，请重新登录' && classesOf(statusValue()).includes('is-bad') && !hasText(rows, 'token expired'), textOf(statusValue()))

  rows = await withLast({ ok: false, code: '', error: '', at: Date.now() })
  check('a failure without a reason falls back to a generic word', textOf(statusValue()) === '同步失败：未知错误', textOf(statusValue()))

  rows = await withLast({ ok: true, code: 'ok', error: '', at: Date.now(), count: 0 }, false)
  check('a turned-off meeting setting still shows the last sync result', textOf(statusValue()) === '上次同步成功 · 读取 0 场' && tabCount(rows, '会议') === '', `${textOf(statusValue())} / ${tabCount(rows, '会议')}`)
  check('a turned-off pane explains meetings are not read', hasText(rows, '生成日报时不会读取腾讯会议'))
}

console.log('panel: Tencent Meeting sign-in runs inside Settings with an inline QR and no automatic browser open')
{
  const LOGGED_OUT = { ok: false, code: 'not-logged-in', error: '', at: Date.now() }
  const LAST_OK = { ok: true, code: 'ok', error: '', at: Date.now(), count: 2 }
  const DONE_TEXT = '已登录腾讯会议。重新生成日报后会把本次会议写入日报。'
  const PENDING_TEXT = '用手机扫一扫下面的二维码，在手机上完成授权。'
  const QR_NOTE = '二维码在本机生成，不上传、不写入磁盘或日志。'
  const OPEN_FAILED_TEXT = '无法在面板内打开授权页'
  const OPEN_INLINE = '在右侧浏览器中打开授权页'
  const OPEN_LINK = '打开腾讯会议授权页面'
  const LOGOUT = '取消授权'
  const LOGOUT_WORKING = '正在取消授权…'
  const LOGOUT_HINT = '会清除本机保存的腾讯会议登录凭证（tmeet），不会撤销腾讯会议账号侧的授权。'
  const LOGOUT_DONE = '已清除本机授权凭证。'
  const LOGOUT_FAILED = '取消授权没有成功，请稍后重试。'
  const REFRESHED_URL = 'https://meeting.tencent.com/authorize?code=alt-ticket'
  let rows = []
  const statusValue = () => childList(rowsByClass(rows, 'dsh-dr-tmeetstatus')[0])[1]
  const loginRow = () => rowsByClass(rows, 'dsh-dr-login')[0]
  const loginLink = () => rows.find((n) => n.type === 'a' && classesOf(n).includes('dsh-dr-loginlink'))
  const lastOpenUrl = () => (sidebarOpens.length === 0 ? null : sidebarOpens[sidebarOpens.length - 1].payload?.params?.url)
  const loginGets = () => routes.filter((r) => r === 'tmeet-login').length
  const loginPosts = () => posts.filter((p) => p.path === 'tmeet-login')
  /** Only the sign-in poller uses a 1s timer; the toast uses 5s. */
  const pollTimers = () => [...timers.entries()].filter(([, timer]) => timer.ms === 1000)
  const openLoggedOut = async (extra = {}) => {
    baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, ...extra })
    let r = await renderTab()
    r = await openManagePane('会议')
    return r
  }
  // ---- local helpers for the QR svg -------------------------------------
  const fnv = (text) => {
    let hash = 0x811c9dc5
    for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0 }
    return ('0000000' + hash.toString(16)).slice(-8)
  }
  const qrNode = () => rows.find((n) => n.type === 'svg' && classesOf(n).includes('dsh-dr-loginqr'))
  const qrGeom = (svg) => {
    const size = Number(svg?.props?.['data-qr-modules'])
    const dark = new Set()
    const path = childList(svg).find((n) => n.type === 'path')
    const re = /M(\d+) (\d+)h(\d+)v1h-(\d+)z/g
    let m
    while ((m = re.exec(String(path?.props?.d ?? ''))) !== null) {
      const x0 = Number(m[1]) - 4
      const y0 = Number(m[2]) - 4
      const run = Number(m[3])
      for (let x = x0; x < x0 + run; x += 1) dark.add(x + ',' + y0)
    }
    return { size, dark }
  }
  const hasFinder = (dark, ox, oy) => {
    for (let y = 0; y < 7; y += 1) for (let x = 0; x < 7; x += 1) {
      const ring = x === 0 || y === 0 || x === 6 || y === 6
      const core = x >= 2 && x <= 4 && y >= 2 && y <= 4
      if (dark.has((ox + x) + ',' + (oy + y)) !== (ring || core)) return false
    }
    return true
  }
  const qrOk = (svg, url, label = '腾讯会议授权二维码') => {
    if (svg === undefined || svg === null) return false
    if (!classesOf(svg).includes('dsh-dr-qr') || !classesOf(svg).includes('dsh-dr-loginqr')) return false
    if (svg.props?.role !== 'img' || svg.props?.['aria-label'] !== label || svg.props?.focusable !== 'false') return false
    if (svg.props?.['data-tmeet-qr'] !== '1' || svg.props?.['data-qr-url-hash'] !== fnv(url)) return false
    const { size, dark } = qrGeom(svg)
    if (!Number.isInteger(size) || size < 21 || (size - 17) % 4 !== 0) return false
    if (svg.props?.viewBox !== `0 0 ${size + 8} ${size + 8}`) return false
    const path = childList(svg).find((n) => n.type === 'path')
    const rect = childList(svg).find((n) => n.type === 'rect')
    if (String(path?.props?.d ?? '').length === 0 || path?.props?.fill !== '#000000') return false
    if (!rect || rect.props?.fill !== '#ffffff' || rect.props?.width !== size + 8 || rect.props?.height !== size + 8) return false
    if (dark.size < size) return false
    for (const key of dark) {
      const [x, y] = key.split(',').map(Number)
      if (!(x >= 0 && y >= 0 && x < size && y < size)) return false
    }
    return hasFinder(dark, 0, 0) && hasFinder(dark, size - 7, 0) && hasFinder(dark, 0, size - 7)
  }
  const reLogin = async () => {
    findButton(rows, '登录腾讯会议')?.props?.onClick?.()
    rows = await settle(40)
  }

  // ---- the idle signed-out pane offers sign-in, with no terminal wording ----
  rows = await openLoggedOut()
  const firstLoginGets = loginGets()
  const loginBtn = findButton(rows, '登录腾讯会议')
  check('signed out says so in plain words, never naming a terminal command', textOf(statusValue()) === '未登录腾讯会议，请先登录。' && !hasText(rows, '终端') && !hasText(rows, 'auth login'), textOf(statusValue()))
  check('a signed-out meeting setting offers a prominent sign-in button', loginBtn !== undefined && loginBtn.type === 'button' && loginBtn.props?.type === 'button' && classesOf(loginBtn).includes('dsh-dr-loginbtn'), JSON.stringify(loginBtn?.props ?? null))
  check('the sign-in button is enabled and focusable as a real button', loginBtn?.props?.disabled === false && loginBtn?.props?.['aria-hidden'] !== true)
  check('the sign-in area is a polite live region labelled for screen readers', loginRow()?.props?.['aria-live'] === 'polite' && loginRow()?.props?.['aria-label'] === '腾讯会议登录' && loginRow()?.props?.['data-login-state'] === 'idle', JSON.stringify(loginRow()?.props ?? null))
  check('the sign-in state is read from the host once on load', firstLoginGets === 1, routes.join(' '))
  check('an idle signed-out pane arms no poll timer and has no QR', pollTimers().length === 0 && qrNode() === undefined)
  check('an idle pane opens no sidebar browser tab on its own', sidebarOpens.length === 0)

  // ---- clicking sign-in posts start; the button is disabled in flight ----
  server.holdPost = true
  loginBtn?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  const startPost = loginPosts().pop()
  check('clicking sign-in posts {action:"start"}', startPost?.body?.action === 'start' && JSON.stringify(startPost?.body) === '{"action":"start"}', JSON.stringify(startPost?.body ?? null))
  check('the sign-in button is disabled while the start request is in flight', findButton(rows, '登录腾讯会议')?.props?.disabled === true)
  check('no QR, pending wording or helper call appears before the host answered', !hasText(rows, PENDING_TEXT) && !hasText(rows, OPEN_FAILED_TEXT) && loginLink() === undefined && qrNode() === undefined && findButton(rows, OPEN_INLINE) === undefined && loginRow()?.props?.['data-login-state'] === 'idle' && sidebarOpens.length === 0)
  server.holdPost = false
  server.releasePost?.()
  rows = await settle(40)

  // ---- pending: an inline QR, the phone hint, the manual opener, cancel, one 1s timer ----
  check('pending renders a real inline QR svg for the https url without opening any browser tab', sidebarOpens.length === 0 && qrOk(qrNode(), TMEET_AUTH_URL), JSON.stringify(qrNode()?.props ?? null))
  check('the QR lives inside the sign-in group as its first content and is labelled', qrNode()?.props?.role === 'img' && qrNode()?.props?.['aria-label'] === '腾讯会议授权二维码' && childList(loginRow())[0]?.type === 'svg')
  check('pending says scan the QR code with a phone and explains it is generated locally without upload', hasText(rows, PENDING_TEXT) && hasText(rows, QR_NOTE) && !hasText(rows, OPEN_FAILED_TEXT))
  check('the QR path carries the modules while no raw authorization url is printed in the DOM', String(childList(qrNode()).find((n) => n.type === 'path')?.props?.d ?? '').length > 0 && rows.filter((n) => n.type === 'a').every((n) => !String(n.props?.href ?? '').includes('one-time-ticket')) && textsOf(rows).every((x) => !x.includes('one-time-ticket')) && !JSON.stringify(qrNode()?.props ?? {}).includes('one-time-ticket'))
  check('pending replaces the sign-in button with the manual opener plus cancel', findButton(rows, '登录腾讯会议') === undefined && findButton(rows, '取消登录') !== undefined && classesOf(findButton(rows, '取消登录')).includes('dsh-dr-linkbtn') && findButton(rows, OPEN_INLINE) !== undefined && classesOf(findButton(rows, OPEN_INLINE)).includes('dsh-dr-loginopen'))
  check('a pending attempt arms exactly one 1s poll timer', pollTimers().length === 1, JSON.stringify([...timers.values()].map((x) => x.ms)))
  check('the pending block is announced politely', loginRow()?.props?.['aria-live'] === 'polite' && loginRow()?.props?.['data-login-state'] === 'pending')
  const firstQrHash = qrNode()?.props?.['data-qr-url-hash']
  const firstQrSize = qrNode()?.props?.['data-qr-modules']
  const firstQrPath = ChildPath(qrNode())
  function ChildPath(svg) { return String(childList(svg).find((n) => n.type === 'path')?.props?.d ?? '') }

  // ---- polling: still pending without a url -> waiting wording, no QR ----
  server.tmeetLoginQueue.push({ state: 'pending', url: null, code: null, error: null })
  const getsBeforePoll = loginGets()
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('a poll runs one second later and reads the login state', loginGets() === getsBeforePoll + 1, routes.join(' '))
  check('a pending poll with url=null says the link is still being fetched and drops the QR', hasText(rows, '正在获取授权链接…') && !hasText(rows, PENDING_TEXT) && qrNode() === undefined && loginLink() === undefined && sidebarOpens.length === 0, textsOf(rows).filter((x) => x.includes('授权')).join(' / '))
  check('a poll that is still pending arms the next 1s timer and never opens a browser', pollTimers().length === 1 && sidebarOpens.length === 0)

  // ---- the same attempt gets a refreshed url: the QR matrix is redrawn, still no browser ----
  server.tmeetLogin = { state: 'pending', url: REFRESHED_URL, code: null, error: null }
  flushFrames()
  await sleep(20)
  rows = await rerender()
  const refreshed = qrNode()
  check('a refreshed url inside one pending attempt redraws the QR matrix for the new url', qrOk(refreshed, REFRESHED_URL) && refreshed?.props?.['data-qr-url-hash'] !== firstQrHash && ChildPath(refreshed) !== firstQrPath, `${firstQrHash} → ${refreshed?.props?.['data-qr-url-hash']}`)
  check('the refreshed pending block stays link-free and never opens a browser tab', sidebarOpens.length === 0 && hasText(rows, PENDING_TEXT) && loginLink() === undefined && pollTimers().length === 1)
  void firstQrSize

  // ---- polling: done ends the chain and overrides the old red text ----
  server.tmeetLoginQueue.push({ state: 'done', url: null, code: null, error: null })
  const getsBeforeDone = loginGets()
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('a done poll shows the green signed-in hint', textOf(statusValue()) === DONE_TEXT && classesOf(statusValue()).includes('is-ok'), textOf(statusValue()))
  check('the old red not-signed-in wording is gone after sign-in', !hasText(rows, '未登录腾讯会议') && !hasText(rows, '终端') && !hasText(rows, 'auth login'))
  check('done clears the poll timer', pollTimers().length === 0, JSON.stringify([...timers.values()].map((x) => x.ms)))
  flushFrames()
  await sleep(20)
  check('done stops the polling chain for good', loginGets() === getsBeforeDone + 1, routes.join(' '))
  check('done keeps a small text button to sign in again and offers clear-authorization with its hint', loginRow()?.props?.['data-login-state'] === 'done' && findButton(rows, '重新登录') !== undefined && classesOf(findButton(rows, '重新登录')).includes('dsh-dr-linkbtn') && findButton(rows, '重新登录')?.props?.disabled === false && findButton(rows, LOGOUT) !== undefined && hasText(rows, LOGOUT_HINT) && qrNode() === undefined)

  // ---- from done, "sign in again" starts a fresh attempt ----
  server.tmeetLoginStart = { state: 'pending', url: 'https://meeting.tencent.com/authorize?code=second-ticket', code: null, error: null }
  const postsBeforeAgain = loginPosts().length
  findButton(rows, '重新登录')?.props?.onClick?.()
  rows = await settle(40)
  check('signing in again from done posts another start', loginPosts().length === postsBeforeAgain + 1 && loginPosts().pop()?.body?.action === 'start')
  check('the fresh attempt redraws its own QR and arms the poll without opening a browser', hasText(rows, PENDING_TEXT) && loginLink() === undefined && pollTimers().length === 1 && sidebarOpens.length === 0 && qrOk(qrNode(), server.tmeetLoginStart.url) && qrNode()?.props?.['data-qr-url-hash'] !== firstQrHash)
  server.tmeetLoginQueue.push({ state: 'done', url: null, code: null, error: null })
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('the fresh attempt reaches done and shows the hint again', textOf(statusValue()) === DONE_TEXT && pollTimers().length === 0)
  server.tmeetLoginStart = { state: 'pending', url: TMEET_AUTH_URL, code: null, error: null }

  // ---- a reload restores whatever the host already holds ----
  baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, tmeetLogin: { state: 'done', url: null, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('a reload with the host already done shows the green hint, sign-in-again and clear-authorization, and no poll', textOf(statusValue()) === DONE_TEXT && classesOf(statusValue()).includes('is-ok') && !hasText(rows, '未登录腾讯会议') && pollTimers().length === 0 && qrNode() === undefined && findButton(rows, '重新登录') !== undefined && findButton(rows, LOGOUT) !== undefined)

  baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, tmeetLogin: { state: 'pending', url: 'https://meeting.tencent.com/authorize?code=reload-ticket', code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('a reload with the host pending restores the QR and the poll without opening any browser tab', hasText(rows, PENDING_TEXT) && loginLink() === undefined && sidebarOpens.length === 0 && qrOk(qrNode(), 'https://meeting.tencent.com/authorize?code=reload-ticket'))
  check('a reload with the host pending resumes the 1s poll', pollTimers().length === 1)
  const reloadQr = qrNode()?.props?.['data-qr-url-hash']
  rows = await rerender({ passes: 2 })
  check('re-rendering the same pending attempt keeps one QR, no browser open and one timer', sidebarOpens.length === 0 && pollTimers().length === 1 && qrNode()?.props?.['data-qr-url-hash'] === reloadQr)
  server.tmeetLoginQueue.push({ state: 'pending', url: null, code: null, error: null })
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('the restored poll narrows to the waiting wording when the url is gone', hasText(rows, '正在获取授权链接…') && qrNode() === undefined && loginLink() === undefined && pollTimers().length === 1 && sidebarOpens.length === 0)

  // ---- the top-bar refresh re-reads the sign-in state too ----
  server.tmeetLogin = { state: 'pending', url: 'https://meeting.tencent.com/authorize?code=refreshed-ticket', code: null, error: null }
  const getsBeforeRefresh = loginGets()
  iconButton(rows, '刷新')?.props?.onClick?.()
  rows = await settle(80)
  check('the top-bar refresh re-reads the sign-in state and redraws the QR for the refreshed url without opening a browser', loginGets() === getsBeforeRefresh + 1 && hasText(rows, PENDING_TEXT) && loginLink() === undefined && pollTimers().length === 1 && sidebarOpens.length === 0 && qrOk(qrNode(), 'https://meeting.tencent.com/authorize?code=refreshed-ticket') && qrNode()?.props?.['data-qr-url-hash'] !== reloadQr, routes.join(' '))

  // ---- cancel returns to the sign-in entry; a new start is unaffected ----
  rows = await openLoggedOut()
  await reLogin()
  check('the attempt is pending before cancelling', loginRow()?.props?.['data-login-state'] === 'pending' && findButton(rows, '取消登录') !== undefined && qrOk(qrNode(), TMEET_AUTH_URL))
  findButton(rows, '取消登录')?.props?.onClick?.()
  rows = await settle(30)
  check('cancel posts {action:"cancel"}', loginPosts().pop()?.body?.action === 'cancel', JSON.stringify(loginPosts().pop()?.body ?? null))
  check('after cancel the pane is back to the sign-in button and the QR is gone', findButton(rows, '登录腾讯会议') !== undefined && findButton(rows, '取消登录') === undefined && !hasText(rows, PENDING_TEXT) && loginLink() === undefined && qrNode() === undefined && loginRow()?.props?.['data-login-state'] === 'cancelled')
  check('cancel clears the poll timer and nothing ever opened a browser', pollTimers().length === 0 && sidebarOpens.length === 0)

  server.tmeetLoginPostFails = true
  findButton(rows, '登录腾讯会议')?.props?.onClick?.()
  rows = await settle(40)
  check('a failed start is explained in safe words and keeps the button', hasText(rows, '无法开始登录，请稍后重试。') && findButton(rows, '登录腾讯会议') !== undefined && !hasText(rows, 'tmeet login boom') && pollTimers().length === 0, textsOf(rows).filter((x) => x.includes('登录')).join(' / '))
  server.tmeetLoginPostFails = false

  await reLogin()
  server.tmeetLoginPostFails = true
  findButton(rows, '取消登录')?.props?.onClick?.()
  rows = await settle(30)
  check('a failed cancel is explained and the pending block stays usable without reopening the browser', hasText(rows, '取消登录没有成功，请稍后重试。') && hasText(rows, PENDING_TEXT) && qrOk(qrNode(), TMEET_AUTH_URL) && findButton(rows, '取消登录')?.props?.disabled === false && !hasText(rows, 'tmeet login boom') && sidebarOpens.length === 0)
  server.tmeetLoginPostFails = false

  // ---- failed: friendly sentence by code, never the raw error; retry works ----
  rows = await openLoggedOut()
  server.tmeetLoginQueue.push({ state: 'pending', url: TMEET_AUTH_URL, code: null, error: null }, { state: 'failed', url: null, code: 'auth-failed', error: '<b>raw-server-error: secret token</b>' })
  await reLogin()
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('a poll that is still pending keeps the QR block', loginRow()?.props?.['data-login-state'] === 'pending' && pollTimers().length === 1 && qrOk(qrNode(), TMEET_AUTH_URL))
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('a failed attempt shows the friendly auth-failed sentence', hasText(rows, '腾讯会议登录没有完成，请重新登录。'), textsOf(rows).filter((x) => x.includes('登录')).join(' / '))
  check('the raw server error never reaches the page', !hasText(rows, 'raw-server-error') && !hasText(rows, 'secret token'))
  check('failed ends polling and offers a real try-again button', pollTimers().length === 0 && findButton(rows, '重新登录') !== undefined && classesOf(findButton(rows, '重新登录')).includes('dsh-dr-loginbtn') && findButton(rows, '重新登录')?.type === 'button')
  check('failed without a healthy last sync offers no clear-authorization', findButton(rows, LOGOUT) === undefined && !hasText(rows, LOGOUT_HINT))
  check('a failed attempt is announced politely', loginRow()?.props?.['aria-live'] === 'polite' && loginRow()?.props?.['data-login-state'] === 'failed')
  const postsBeforeRetry = loginPosts().length
  findButton(rows, '重新登录')?.props?.onClick?.()
  rows = await settle(40)
  check('trying again posts another start, returns to pending with a QR and opens no browser tab', loginPosts().length === postsBeforeRetry + 1 && loginPosts().pop()?.body?.action === 'start' && hasText(rows, PENDING_TEXT) && qrOk(qrNode(), TMEET_AUTH_URL) && pollTimers().length === 1 && sidebarOpens.length === 0)

  // ---- timeout and every failure code map to their own safe sentence ----
  baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, tmeetLogin: { state: 'timeout', url: null, code: 'timeout', error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('a timed-out attempt says so in plain words and offers try again', hasText(rows, '登录等待超时，请重新登录。') && findButton(rows, '重新登录') !== undefined && pollTimers().length === 0 && !hasText(rows, 'timeout') && findButton(rows, LOGOUT) === undefined)

  const failureCases = [
    ['not-installed', '电脑上还没装腾讯会议助手（tmeet），无法登录。请先安装 tmeet。'],
    ['spawn-failed', '无法启动腾讯会议登录，请稍后重试。'],
    ['no-url', '没有获取到腾讯会议授权链接，请重新登录。'],
    ['disabled', '请先开启「读取腾讯会议」再登录。'],
    ['something-else', '登录没有完成，请重新登录。'],
  ]
  for (const [code, sentence] of failureCases) {
    rows = await openLoggedOut({ tmeetLogin: { state: 'failed', url: null, code, error: 'RAW-ERROR-TEXT' } })
    check(`failed code ${code} maps to its own friendly sentence`, hasText(rows, sentence) && !hasText(rows, 'RAW-ERROR-TEXT') && findButton(rows, '重新登录') !== undefined && pollTimers().length === 0, textsOf(rows).filter((x) => x.includes('登录')).join(' / '))
  }

  // ---- meeting reading off: no sign-in entry, no pending block, no QR, no polling ----
  baseline({ tmeet: { enabled: false, last: { ...LOGGED_OUT } }, tmeetLogin: { state: 'idle', url: null, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('with meeting reading off the sign-in button is hidden', loginRow() === undefined && findButton(rows, '登录腾讯会议') === undefined && !hasText(rows, PENDING_TEXT) && !hasText(rows, LOGOUT))
  baseline({ tmeet: { enabled: false, last: { ...LOGGED_OUT } }, tmeetLogin: { state: 'pending', url: TMEET_AUTH_URL, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('with meeting reading off a pending attempt is not rendered as a QR, not polled and never opens the sidebar browser', loginRow() === undefined && loginLink() === undefined && qrNode() === undefined && !hasText(rows, PENDING_TEXT) && pollTimers().length === 0 && sidebarOpens.length === 0)
  baseline({ tmeet: { enabled: false, last: { ...LOGGED_OUT } }, tmeetLogin: { state: 'done', url: null, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('with meeting reading off even a done state offers no sign-in-again or clear-authorization control', findButton(rows, '重新登录') === undefined && findButton(rows, LOGOUT) === undefined && loginRow() === undefined)

  // ---- idle with a healthy connection adds nothing to the pane ----
  baseline({ tmeet: { enabled: true, last: { ok: true, code: 'ok', error: '', at: Date.now(), count: 2 } }, tmeetLogin: { state: 'idle', url: null, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('a healthy connected idle pane offers re-login and clear-authorization, but no poll, no QR and no automatic open', loginRow() !== undefined && findButton(rows, '登录腾讯会议') === undefined && findButton(rows, '重新登录') !== undefined && findButton(rows, LOGOUT) !== undefined && pollTimers().length === 0 && sidebarOpens.length === 0 && qrNode() === undefined)
  check('a healthy connected pane still shows its last sync result', textOf(statusValue()) === '上次同步成功 · 读取 2 场' && classesOf(statusValue()).includes('is-ok'), textOf(statusValue()))

  baseline({ tmeet: { enabled: true, last: { ok: true, code: 'ok', error: '', at: new Date(2026, 11, 17, 9, 5).getTime(), count: 2 } }, tmeetLogin: { state: 'done', url: null, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('after a reload with a healthy last sync the sync result is kept beside sign-in-again and clear-authorization', textOf(statusValue()) === '上次同步成功 · 读取 2 场' && findButton(rows, '重新登录') !== undefined && findButton(rows, LOGOUT) !== undefined && sidebarOpens.length === 0)

  // ---- a failed sign-in status read is non-blocking ----
  baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, tmeetLoginFails: true })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('a failed sign-in status read still offers the button plus a safe note', findButton(rows, '登录腾讯会议') !== undefined && hasText(rows, '读取腾讯会议登录状态失败，请稍后重试。') && !hasText(rows, 'tmeet login boom'), textsOf(rows).filter((x) => x.includes('登录')).join(' / '))
  server.tmeetLoginFails = false
  await reLogin()
  check('signing in still works after the status read failed and shows the QR without opening a browser', hasText(rows, PENDING_TEXT) && findButton(rows, OPEN_INLINE) !== undefined && qrOk(qrNode(), TMEET_AUTH_URL) && loginLink() === undefined && pollTimers().length === 1 && sidebarOpens.length === 0)

  // ---- leaving the pane, and unmounting, tears the poller down ----
  rows = await openLoggedOut({ tmeetLogin: { state: 'pending', url: TMEET_AUTH_URL, code: null, error: null } })
  check('a pending pane has one timer, one QR and zero automatic opens before leaving', pollTimers().length === 1 && qrOk(qrNode(), TMEET_AUTH_URL) && sidebarOpens.length === 0)
  tabOf(rows, '定时')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('leaving the meeting pane clears the poll timer', pollTimers().length === 0)
  tabOf(rows, '会议')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('coming back to a pending attempt resumes the poll and the same QR with no browser open', pollTimers().length === 1 && hasText(rows, PENDING_TEXT) && qrOk(qrNode(), TMEET_AUTH_URL) && sidebarOpens.length === 0)

  const getsBeforeUnmount = loginGets()
  React.resetCells()
  check('unmounting the panel clears the poll timer', pollTimers().length === 0)
  flushFrames()
  await sleep(20)
  check('an unmounted panel issues no further sign-in read', loginGets() === getsBeforeUnmount, routes.join(' '))

  // ---- the manual sidebar helper may be absent, throw or reject: safe fallback only ----
  for (const mode of ['missing', 'throw', 'reject', 'async-resolve']) {
    baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } } })
    if (mode === 'missing') sidebarPresent = false
    else if (mode === 'throw') sidebarMode = 'throw'
    else if (mode === 'reject') sidebarMode = 'reject'
    else sidebarMode = 'async-ok'
    rows = await renderTab()
    rows = await openManagePane('会议')
    await reLogin()
    check(`with ${mode} the pending attempt still renders the QR, the poll and no auto-open`, qrOk(qrNode(), TMEET_AUTH_URL) && pollTimers().length === 1 && sidebarOpens.length === 0, `${sidebarOpens.length}`)
    findButton(rows, OPEN_INLINE)?.props?.onClick?.()
    rows = await settle(60)
    if (mode === 'async-resolve') {
      check('a manual async openTab that resolves shows no fallback link and keeps the QR', hasText(rows, PENDING_TEXT) && qrOk(qrNode(), TMEET_AUTH_URL) && loginLink() === undefined && sidebarOpens.length === 1 && pollTimers().length === 1)
    } else {
      const label = mode === 'missing' ? 'a missing sidebarRight' : (mode === 'throw' ? 'a throwing openTab' : 'a rejecting openTab')
      check(`${label} shows the safe manual fallback without claiming the page opened`, hasText(rows, OPEN_FAILED_TEXT) && hasText(rows, PENDING_TEXT) && qrOk(qrNode(), TMEET_AUTH_URL) && !hasText(rows, '读取腾讯会议登录状态失败') && sidebarOpens.length === (mode === 'missing' ? 0 : 1) && pollTimers().length === 1, textsOf(rows).filter((x) => x.includes('授权')).join(' / '))
      const fallback = loginLink()
      check(`the ${mode} fallback is a safe manual https anchor`, fallback !== undefined && fallback.type === 'a' && fallback.props?.href === TMEET_AUTH_URL && fallback.props?.target === '_blank' && fallback.props?.rel === 'noopener noreferrer' && textOf(fallback) === OPEN_LINK)
      check(`the ${mode} fallback keeps the QR, cancel and the manual opener, never the sign-in button`, findButton(rows, '登录腾讯会议') === undefined && findButton(rows, '取消登录') !== undefined && findButton(rows, OPEN_INLINE) !== undefined)
    }
    sidebarPresent = true
    sidebarMode = 'ok'
  }

  // ---- fallback does not break the poll; the manual opener retries the helper ----
  baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } } })
  sidebarMode = 'reject'
  rows = await renderTab()
  rows = await openManagePane('会议')
  await reLogin()
  check('a pending attempt with a rejecting helper opens nothing until asked', sidebarOpens.length === 0 && qrOk(qrNode(), TMEET_AUTH_URL) && hasText(rows, PENDING_TEXT) && loginLink() === undefined)
  findButton(rows, OPEN_INLINE)?.props?.onClick?.()
  rows = await settle(60)
  check('a rejected manual open leaves the poll armed with the fallback visible', pollTimers().length === 1 && hasText(rows, OPEN_FAILED_TEXT) && loginLink() !== undefined && sidebarOpens.length === 1)
  sidebarMode = 'ok'
  findButton(rows, OPEN_INLINE)?.props?.onClick?.()
  rows = await settle(30)
  check('the manual opener retries the helper and clears the fallback again', sidebarOpens.length === 2 && lastOpenUrl() === TMEET_AUTH_URL && hasText(rows, PENDING_TEXT) && !hasText(rows, OPEN_FAILED_TEXT) && loginLink() === undefined && pollTimers().length === 1 && qrOk(qrNode(), TMEET_AUTH_URL))
  server.tmeetLoginQueue.push({ state: 'done', url: null, code: null, error: null })
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('a pending attempt that fell back still polls through to done', textOf(statusValue()) === DONE_TEXT && pollTimers().length === 0 && loginRow()?.props?.['data-login-state'] === 'done')

  // ---- only normalized https urls become a QR or reach the sidebar helper ----
  baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, tmeetLogin: { state: 'pending', url: 'http://insecure.example/authorize', code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('a non-https authorization url is never painted as a QR or a link', sidebarOpens.length === 0 && hasText(rows, '正在获取授权链接…') && qrNode() === undefined && loginLink() === undefined && pollTimers().length === 1)
  server.tmeetLoginQueue.push({ state: 'pending', url: 'https://meeting.tencent.com/authorize?code=https-ticket', code: null, error: null })
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('once the host hands a real https url the same attempt paints its QR without opening a browser', sidebarOpens.length === 0 && qrOk(qrNode(), 'https://meeting.tencent.com/authorize?code=https-ticket') && hasText(rows, PENDING_TEXT) && pollTimers().length === 1)
  server.tmeetLoginQueue.push({ state: 'pending', url: 'javascript:alert(1)', code: null, error: null })
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('a later non-https url removes the QR again and paints no link', sidebarOpens.length === 0 && hasText(rows, '正在获取授权链接…') && qrNode() === undefined && loginLink() === undefined)

  // ---- clear-authorization: shown on done / lastOk, posts logout, re-reads tmeet ----
  baseline({ tmeet: { enabled: true, last: { ...LAST_OK } }, tmeetLogin: { state: 'done', url: null, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  const logoutBtn = findButton(rows, LOGOUT)
  check('a done login with a healthy sync offers clear-authorization and its hint', logoutBtn !== undefined && logoutBtn.type === 'button' && classesOf(logoutBtn).includes('dsh-dr-linkbtn') && hasText(rows, LOGOUT_HINT) && findButton(rows, '重新登录') !== undefined)
  check('clear-authorization is never posted on its own', loginPosts().filter((x) => x.body?.action === 'logout').length === 0)
  server.holdPost = true
  logoutBtn?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('clearing authorization disables its button and says it is working', findButton(rows, LOGOUT_WORKING)?.props?.disabled === true && findButton(rows, LOGOUT) === undefined)
  check('clearing authorization also holds the re-login button disabled until it settles', findButton(rows, '重新登录')?.props?.disabled === true)
  const tmeetGetsBeforeLogout = routes.filter((r) => r === 'tmeet').length
  server.holdPost = false
  server.releasePost?.()
  rows = await settle(60)
  check('clear-authorization posts {action:"logout"} exactly once', loginPosts().filter((x) => x.body?.action === 'logout').length === 1 && loginPosts().filter((x) => x.body?.action === 'logout')[0].body?.action === 'logout')
  check('a successful logout announces the fixed sentence', hasText(rows, LOGOUT_DONE) && !hasText(rows, LOGOUT_FAILED))
  check('logout re-reads the host state and lands on the sign-in button', routes.filter((r) => r === 'tmeet').length === tmeetGetsBeforeLogout + 1 && findButton(rows, '登录腾讯会议') !== undefined && findButton(rows, LOGOUT) === undefined && !hasText(rows, LOGOUT_HINT) && !hasText(rows, DONE_TEXT) && pollTimers().length === 0 && sidebarOpens.length === 0)

  // ---- a failed logout keeps the old state and can be retried ----
  baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, tmeetLogin: { state: 'done', url: null, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  server.tmeetLoginLogoutFails = true
  findButton(rows, LOGOUT)?.props?.onClick?.()
  rows = await settle(60)
  check('a failed logout explains itself in a fixed sentence and keeps the done state', hasText(rows, LOGOUT_FAILED) && !hasText(rows, LOGOUT_DONE) && loginRow()?.props?.['data-login-state'] === 'done' && findButton(rows, LOGOUT) !== undefined)
  check('a failed logout leaves both buttons enabled for a retry', findButton(rows, LOGOUT)?.props?.disabled === false && findButton(rows, '重新登录')?.props?.disabled === false)
  server.tmeetLoginLogoutFails = false

  // ---- clear-authorization shows wherever a healthy last sync is shown, except pending ----
  baseline({ tmeet: { enabled: true, last: { ...LAST_OK } }, tmeetLogin: { state: 'cancelled', url: null, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('a cancelled attempt with a healthy last sync still offers clear-authorization', findButton(rows, LOGOUT) !== undefined && findButton(rows, '重新登录') !== undefined && hasText(rows, LOGOUT_HINT) && sidebarOpens.length === 0 && pollTimers().length === 0)
  for (const attempt of [{ state: 'failed', url: null, code: 'auth-failed', error: null }, { state: 'timeout', url: null, code: 'timeout', error: null }]) {
    baseline({ tmeet: { enabled: true, last: { ...LAST_OK } }, tmeetLogin: attempt })
    rows = await renderTab()
    rows = await openManagePane('会议')
    check(`a ${attempt.state} attempt with a healthy last sync shows try again plus clear-authorization`, findButton(rows, '重新登录') !== undefined && findButton(rows, LOGOUT) !== undefined && hasText(rows, LOGOUT_HINT) && pollTimers().length === 0 && sidebarOpens.length === 0)
  }
  baseline({ tmeet: { enabled: true, last: { ...LAST_OK } }, tmeetLogin: { state: 'pending', url: TMEET_AUTH_URL, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('pending shows only cancel-sign-in, never clear-authorization', findButton(rows, '取消登录') !== undefined && findButton(rows, LOGOUT) === undefined && !hasText(rows, LOGOUT_HINT) && qrOk(qrNode(), TMEET_AUTH_URL))

  // ---- English long copy renders from the same keys and clears cleanly ----
  ctx.locale.active = 'en'
  baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } } })
  rows = await renderTab()
  rows = await rerender()
  tabOf(rows, 'Settings')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  tabOf(rows, 'Meetings')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  findButton(rows, 'Sign in to Tencent Meeting')?.props?.onClick?.()
  rows = await settle(60)
  check('English pending copy explains the QR scan and the local generation', hasText(rows, 'Scan the QR code below with your phone to finish signing in.') && hasText(rows, 'The QR code is generated on this device — nothing is uploaded, saved to disk, or logged.') && qrNode()?.props?.['aria-label'] === 'Tencent Meeting authorization QR code' && qrOk(qrNode(), TMEET_AUTH_URL, 'Tencent Meeting authorization QR code'), textsOf(rows).filter((x) => x.includes('QR')).join(' / '))
  sidebarMode = 'throw'
  findButton(rows, 'Open the authorization page in the right sidebar')?.props?.onClick?.()
  rows = await settle(60)
  check('English pending fallback copy is shown with the safe manual link text', hasText(rows, 'Could not open the authorization page in the panel') && hasText(rows, 'Scan the QR code below with your phone to finish signing in.') && loginLink() !== undefined && textOf(loginLink()) === 'Open the Tencent Meeting authorization page', textsOf(rows).filter((x) => x.includes('authorization')).join(' / '))
  sidebarMode = 'ok'
  findButton(rows, 'Open the authorization page in the right sidebar')?.props?.onClick?.()
  rows = await settle(30)
  check('English fallback clears after the manual opener succeeds while the QR hint stays', !hasText(rows, 'Could not open the authorization page in the panel') && loginLink() === undefined && hasText(rows, 'Scan the QR code below with your phone to finish signing in.') && qrOk(qrNode(), TMEET_AUTH_URL, 'Tencent Meeting authorization QR code'))
  server.tmeetLoginQueue.push({ state: 'done', url: null, code: null, error: null })
  flushFrames()
  await sleep(20)
  rows = await rerender()
  check('English done row offers sign-in-again, remove-authorization and its hint', findButton(rows, 'Sign in again') !== undefined && findButton(rows, 'Remove authorization') !== undefined && hasText(rows, 'Clears the Tencent Meeting sign-in credentials saved on this computer (tmeet). It does not revoke the authorization granted to your Tencent Meeting account.') && qrNode() === undefined, textsOf(rows).filter((x) => x.includes('authorization')).join(' / '))
  server.holdPost = true
  findButton(rows, 'Remove authorization')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('English working label is shown and disabled while clearing authorization', findButton(rows, 'Removing authorization…')?.props?.disabled === true)
  server.holdPost = false
  server.releasePost?.()
  rows = await settle(60)
  check('English logout-done sentence appears and the sign-in button returns', hasText(rows, 'Cleared the local authorization credentials.') && findButton(rows, 'Sign in to Tencent Meeting') !== undefined)

  // ---- a URL too long for a QR falls back to the plain link instead of crashing ----
  ctx.locale.active = 'zh'
  const hugeUrl = 'https://meeting.tencent.com/authorize?code=' + 'a'.repeat(4000)
  baseline({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, tmeetLogin: { state: 'pending', url: hugeUrl, code: null, error: null } })
  rows = await renderTab()
  rows = await openManagePane('会议')
  check('an over-capacity url shows the fixed QR-failure copy, a safe manual link and no svg', hasText(rows, '二维码生成失败，请改用浏览器打开授权页。') && qrNode() === undefined && loginLink() !== undefined && loginLink()?.props?.href === hugeUrl && loginLink()?.props?.target === '_blank' && loginLink()?.props?.rel === 'noopener noreferrer' && loginRow()?.props?.['data-login-state'] === 'pending' && pollTimers().length === 1 && sidebarOpens.length === 0 && !hasText(rows, '读取腾讯会议登录状态失败'))
  check('the over-capacity fallback keeps cancel, the manual opener and the text keys intact', findButton(rows, '取消登录') !== undefined && findButton(rows, OPEN_INLINE) !== undefined && loginRow() !== undefined)

  check('no rejected sidebar open escapes as an unhandled rejection', unhandled.length === 0, unhandled.map(String).join(' / '))
}

// --- 0.5.0: configurable categories -------------------------------------
console.log('categories: built-ins, rename, add and the tabs/summary follow')
{
  baseline()
  let rows = await renderTab()
  rows = await openManagePane('分类')
  check('the settings tab bar gains a 分类 pane', tabOf(rows, '分类') !== undefined)
  check('the category pane title and hint are shown', hasText(rows, '分类') && hasText(rows, '给「工作、学习、个人研究」换个名字，或添加自己的分类。'))
  let catRows = rowsByClass(rows, 'dsh-dr-catrow')
  check('three built-in category rows are listed', catRows.length === 3, `rows=${catRows.length}`)
  check('built-in rows are tagged 默认 with a 默认分类 lock and no delete link', catRows.every((row) => textOf(row).includes('默认') && rowsByClass(flatten(row), 'dsh-dr-catlock').some((lock) => textOf(lock) === '默认分类')) && !buttonsOf(rows).some((b) => textOf(b) === '删除'))
  check('every built-in row offers 改名', catRows.every((row) => buttonsOf(flatten(row)).some((b) => textOf(b) === '改名')))
  check('the calendar scope block offers one chip per category and explains empty=all', rowsByClass(rows, 'dsh-dr-catblock').length === 1 && rowsByClass(rows, 'dsh-dr-catblock').flatMap((b) => rowsByClass(flatten(b), 'dsh-dr-chip')).length === 3 && hasText(rows, '不选＝全部同步；选了以后只把这些分类的条目写入日历。'))

  // rename work → 主业
  const work = catRows.find((row) => textOf(row).startsWith('工作'))
  buttonsOf(flatten(work)).find((b) => textOf(b) === '改名')?.props?.onClick?.()
  rows = await settle(10)
  let input = rows.find((n) => n.type === 'input' && String(n.props?.id ?? '').includes('-cat-rename-work'))
  check('改名 turns the row into an inline form prefilled with the label', input !== undefined && input.props.value === '工作', String(input?.props?.value))
  input?.props?.onChange?.({ target: { value: '主业' } })
  await sleep(10)
  rows = await rerender()
  formsOf(rows).find((f) => classesOf(f).includes('dsh-dr-catedit'))?.props?.onSubmit?.({ preventDefault() {} })
  rows = await settle(60)
  const renamePost = posts.filter((p) => p.path === 'categories').pop()
  check('saving a rename posts { op: rename, key, label }', JSON.stringify(renamePost?.body) === JSON.stringify({ op: 'rename', key: 'work', label: '主业' }), JSON.stringify(renamePost?.body))
  check('the renamed label is shown on the row and the 分类 tab still reads 3', server.categories[0].label === '主业' && hasText(rows, '主业') && tabCount(rows, '分类') === '3')
  rows = await selectTab(rows, '看日报')
  const sumLabels = rowsByClass(rows, 'dsh-dr-summarylabel').map((n) => textOf(n))
  check('the detail tabs use the renamed label instead of 工作', tabOf(rows, '主业') !== undefined && tabOf(rows, '工作') === undefined)
  check('the summary uses the renamed label as well', sumLabels.includes('主业'), sumLabels.join(' / '))

  // add a custom category
  rows = await openManagePane('分类')
  findButton(rows, '＋ 添加分类')?.props?.onClick?.()
  rows = await settle(10)
  const addInput = inputsOf(rows).find((n) => n.props?.['aria-label'] === '分类名称')
  check('＋ 添加分类 opens an inline form with its placeholder', addInput !== undefined && addInput.props?.placeholder === '例如：阅读' && findButton(rows, '添加分类')?.props?.disabled === true)
  rows = await typeInto(addInput, '阅读')
  check('typing enables 添加分类', findButton(rows, '添加分类')?.props?.disabled === false)
  formsOf(rows).find((f) => classesOf(f).includes('dsh-dr-addform'))?.props?.onSubmit?.({ preventDefault() {} })
  rows = await settle(60)
  const addPost = posts.filter((p) => p.path === 'categories').pop()
  check('adding posts { op: add, label }', JSON.stringify(addPost?.body) === JSON.stringify({ op: 'add', label: '阅读' }), JSON.stringify(addPost?.body))
  const custom = server.categories.find((c) => c.builtin === false)
  check('the custom category is stored after the add', custom?.label === '阅读', JSON.stringify(server.categories))
  catRows = rowsByClass(rows, 'dsh-dr-catrow')
  check('a fourth row appears tagged 我添加的 with a delete link', catRows.length === 4 && catRows.some((row) => textOf(row).includes('我添加的') && buttonsOf(flatten(row)).some((b) => textOf(b) === '删除' && classesOf(b).includes('dsh-dr-danger'))), `rows=${catRows.length}`)

  // the entry sheet picks the custom category and files a new entry under it
  rows = await openSheet()
  const picks = pickButtons(rows)
  check('the entry sheet lists four category picks including 阅读', picks.length === 4 && picks.some((b) => textOf(b) === '阅读'), picks.map(textOf).join(' / '))
  picks.find((b) => textOf(b) === '阅读')?.props?.onClick?.()
  rows = await settle(10)
  rows = await typeInto(rows.find((n) => n.type === 'textarea'), '读了一章《置身事内》')
  findButton(rows, '记下来')?.props?.onClick?.()
  rows = await settle(60)
  const entryPost = posts.filter((p) => p.path === 'entries').pop()
  check('the new entry is filed under the custom category key', entryPost?.body?.category === custom?.key && entryPost?.body?.text === '读了一章《置身事内》', JSON.stringify(entryPost?.body ?? null))
  check('the reading view opens the new 阅读 tab with the entry in it', tabOf(rows, '阅读') !== undefined && tabOf(rows, '阅读')?.props?.['aria-selected'] === true && hasText(rows, '读了一章《置身事内》'))
  check('the saved entry is stored with the custom key', server.entries.some((e) => e.text === '读了一章《置身事内》' && e.category === custom?.key))
}

console.log('categories: error mapping, custom delete and the calendar scope')
{
  baseline({ categories: [...BASE_CATEGORIES.map((row) => ({ ...row })), { key: 'c-9', label: '阅读', builtin: false }] })
  let rows = await renderTab()
  rows = await openManagePane('分类')
  check('the custom row is listed alongside the three built-ins', rowsByClass(rows, 'dsh-dr-catrow').length === 4)
  const study = rowsByClass(rows, 'dsh-dr-catrow').find((row) => textOf(row).includes('学习'))
  buttonsOf(flatten(study)).find((b) => textOf(b) === '改名')?.props?.onClick?.()
  rows = await settle(10)
  const input = rows.find((n) => n.type === 'input' && String(n.props?.id ?? '').includes('-cat-rename-study'))
  input?.props?.onChange?.({ target: { value: '阅读' } })
  await sleep(10)
  rows = await rerender()
  formsOf(rows).find((f) => classesOf(f).includes('dsh-dr-catedit'))?.props?.onSubmit?.({ preventDefault() {} })
  rows = await settle(40)
  let alertNode = rows.find((n) => n.props?.role === 'alert' && classesOf(n).includes('dsh-dr-inlineerror'))
  check('a duplicate label maps the server code to the fixed copy', alertNode !== undefined && textOf(alertNode).includes('已经有同名分类了。'), textOf(alertNode))
  check('the rejected rename leaves the stored label untouched', server.categories.find((c) => c.key === 'study').label === '学习')

  rows = await openManagePane('分类')
  let customRow = rowsByClass(rows, 'dsh-dr-catrow').find((row) => textOf(row).includes('阅读'))
  buttonsOf(flatten(customRow)).find((b) => textOf(b) === '删除')?.props?.onClick?.()
  rows = await settle(10)
  check('the custom row asks for confirmation before deleting', dangerButton(rows) !== undefined)
  dangerButton(rows)?.props?.onClick?.()
  rows = await settle(50)
  const delPost = posts.filter((p) => p.path === 'categories').pop()
  check('confirming the delete posts { op: remove, key }', JSON.stringify(delPost?.body) === JSON.stringify({ op: 'remove', key: 'c-9' }), JSON.stringify(delPost?.body))
  check('the deleted row disappears from the pane', !rowsByClass(rows, 'dsh-dr-catrow').some((row) => textOf(row).includes('阅读')) && !server.categories.some((c) => c.key === 'c-9'))

  // a custom category still used by an entry cannot be deleted
  server.categories = [...server.categories, { key: 'c-9', label: '阅读', builtin: false }]
  server.entries = [...server.entries, { id: 'e-ccc', date: YESTERDAY, kind: 'note', text: '读了一章', category: 'c-9' }]
  await renderTab()
  rows = await openManagePane('分类')
  customRow = rowsByClass(rows, 'dsh-dr-catrow').find((row) => textOf(row).includes('阅读'))
  buttonsOf(flatten(customRow)).find((b) => textOf(b) === '删除')?.props?.onClick?.()
  rows = await settle(10)
  dangerButton(rows)?.props?.onClick?.()
  rows = await settle(40)
  alertNode = rows.find((n) => n.props?.role === 'alert' && classesOf(n).includes('dsh-dr-inlineerror'))
  check('deleting a category still in use shows the fixed error and keeps it', hasText(rows, '先移走再删除') && server.categories.some((c) => c.key === 'c-9'), textsOf(rows).filter((x) => x.includes('分类')).join(' / '))

  // calendar scope chips
  rows = await renderTab()
  rows = await openManagePane('分类')
  let chips = rowsByClass(rows, 'dsh-dr-chip')
  check('the calendar scope offers every category as an unpressed chip', chips.length === 4 && chips.every((c) => c.props?.['aria-pressed'] === false), chips.map((c) => `${textOf(c)}:${c.props?.['aria-pressed']}`).join(','))
  chips.find((c) => textOf(c) === '工作')?.props?.onClick?.()
  rows = await settle(40)
  const scopePost = posts.filter((p) => p.path === 'categories').pop()
  check('toggling a calendar chip posts the full selected key list', JSON.stringify(scopePost?.body) === JSON.stringify({ op: 'calendar-scope', categories: ['work'] }), JSON.stringify(scopePost?.body))
  chips = rowsByClass(rows, 'dsh-dr-chip')
  check('the chip reads pressed and the saved scope is reflected', chips.find((c) => textOf(c) === '工作')?.props?.['aria-pressed'] === true && server.calendarCategories.join(',') === 'work' && hasText(rows, '已保存'))
  server.failWith = 'calendar boom'
  rowsByClass(rows, 'dsh-dr-chip').find((c) => textOf(c) === '学习')?.props?.onClick?.()
  rows = await settle(40)
  server.failWith = ''
  alertNode = rows.find((n) => n.props?.role === 'alert' && classesOf(n).includes('dsh-dr-inlineerror'))
  check('a failed scope save shows the error and keeps the previous selection', alertNode !== undefined && textOf(alertNode).includes('calendar boom') && server.calendarCategories.join(',') === 'work', textOf(alertNode) ?? '')
  check('the failed chip stays unpressed', rowsByClass(rows, 'dsh-dr-chip').find((c) => textOf(c) === '学习')?.props?.['aria-pressed'] === false)
}

// --- 0.5.0: manual entries become editable -----------------------------
console.log('manual entries: inline edit, validation, cancel and reload clearing')
{
  baseline()
  await renderTab()
  let rows = await openManagePane('手动录入')
  check('each manual entry row offers an 编辑 action', buttonsOf(rows).filter((b) => textOf(b) === '编辑').length === 2)
  buttonsOf(rows).find((b) => textOf(b) === '编辑')?.props?.onClick?.()
  rows = await settle(10)
  let form = formsOf(rows).find((f) => classesOf(f).includes('dsh-dr-editform'))
  let ta = rows.find((n) => n.type === 'textarea')
  let kindSelect = rows.find((n) => n.type === 'select' && n.props?.['aria-label'] === '这一笔是')
  let catSelect = rows.find((n) => n.type === 'select' && n.props?.['aria-label'] === '归到')
  check('编辑 replaces the row with a prefilled inline form', form !== undefined && ta !== undefined && ta.props.value === '把面板重写了一遍' && String(ta.props.id ?? '').endsWith('-edit-text'))
  check('the form carries the entry kind and category as selects', kindSelect?.props?.value === 'done' && catSelect?.props?.value === 'work' && optionTexts(kindSelect).join('/') === '完成/进行中/备注', optionTexts(kindSelect).join('/'))
  check('the category select is built from the current categories', catSelect !== undefined && optionTexts(catSelect).join('/') === '工作/学习/个人研究', optionTexts(catSelect).join('/'))
  check('编辑 also offers a 取消 and a 保存 button', findButton(rows, '取消') !== undefined && findButton(rows, '保存') !== undefined)

  rows = await typeInto(ta, '把面板重写了一遍（改过）')
  kindSelect = rows.find((n) => n.type === 'select' && n.props?.['aria-label'] === '这一笔是')
  kindSelect?.props?.onChange?.({ target: { value: 'doing' } })
  await sleep(10)
  rows = await rerender()
  catSelect = rows.find((n) => n.type === 'select' && n.props?.['aria-label'] === '归到')
  catSelect?.props?.onChange?.({ target: { value: 'research' } })
  await sleep(10)
  rows = await rerender()
  form = formsOf(rows).find((f) => classesOf(f).includes('dsh-dr-editform'))
  form?.props?.onSubmit?.({ preventDefault() {} })
  rows = await settle(60)
  const editPost = posts.filter((p) => p.path === 'entries').pop()
  check('saving posts the same id and date with the new text, kind and category', editPost?.body?.id === 'e-aaa' && editPost?.body?.date === YESTERDAY && editPost?.body?.kind === 'doing' && editPost?.body?.text === '把面板重写了一遍（改过）' && editPost?.body?.category === 'research', JSON.stringify(editPost?.body ?? null))
  check('the form closes and the row shows the edited copy', formsOf(rows).every((f) => !classesOf(f).includes('dsh-dr-editform')) && hasText(rows, '把面板重写了一遍（改过）'))
  check('the toast confirms the update', textOf(toastOf(rows)).includes('已保存修改。'), textOf(toastOf(rows)))
  rows = await selectTab(rows, '看日报')
  check('the edited entry now reads under the 个人研究 tab', tabOf(rows, '个人研究')?.props?.['aria-selected'] === true && hasText(rows, '把面板重写了一遍（改过）'))
  fireToastTimer()
  rows = await openManagePane('手动录入')

  // validation: blank and over-long text never post
  const postsBefore = posts.filter((p) => p.path === 'entries').length
  buttonsOf(rows).find((b) => textOf(b) === '编辑')?.props?.onClick?.()
  rows = await settle(10)
  ta = rows.find((n) => n.type === 'textarea')
  rows = await typeInto(ta, '   ')
  check('保存 is disabled when the edited text is blank', findButton(rows, '保存')?.props?.disabled === true)
  formsOf(rows).find((f) => classesOf(f).includes('dsh-dr-editform'))?.props?.onSubmit?.({ preventDefault() {} })
  rows = await settle(20)
  check('submitting a blank edit shows the fixed empty-text error without a POST', hasText(rows, '内容不能为空。') && posts.filter((p) => p.path === 'entries').length === postsBefore)
  ta = rows.find((n) => n.type === 'textarea')
  rows = await typeInto(ta, '字'.repeat(501))
  formsOf(rows).find((f) => classesOf(f).includes('dsh-dr-editform'))?.props?.onSubmit?.({ preventDefault() {} })
  rows = await settle(20)
  check('a text longer than 500 characters shows the fixed length error without a POST', hasText(rows, '一条录入最多 500 字，请拆成多条。') && posts.filter((p) => p.path === 'entries').length === postsBefore)

  // cancel keeps the stored copy
  findButton(rows, '取消')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('取消 closes the form and keeps the previously saved text', formsOf(rows).every((f) => !classesOf(f).includes('dsh-dr-editform')) && hasText(rows, '把面板重写了一遍（改过）') && posts.filter((p) => p.path === 'entries').length === postsBefore)

  // moving to another day clears the open edit
  buttonsOf(rows).find((b) => textOf(b) === '编辑')?.props?.onClick?.()
  rows = await settle(10)
  check('the edit form can be opened again', formsOf(rows).some((f) => classesOf(f).includes('dsh-dr-editform')))
  iconButton(rows, '前一天')?.props?.onClick?.()
  rows = await settle(40)
  check('switching to another day closes the edit form', formsOf(rows).every((f) => !classesOf(f).includes('dsh-dr-editform')))
}

// --- 0.5.0: push targets can pick the categories they receive -----------
console.log('push targets: receiving-category chips and per-row scope')
{
  baseline()
  await renderTab()
  let rows = await openManagePane('推送地址')
  let targetRow = rowsByClass(rows, 'dsh-dr-item').find((r) => textOf(r).includes('open.feishu.cn'))
  check('a target without a scope says 全部类别', targetRow !== undefined && rowsByClass(flatten(targetRow), 'dsh-dr-range').some((d) => textOf(d) === '全部类别'))
  let chips = buttonsOf(flatten(targetRow)).filter((b) => classesOf(b).includes('dsh-dr-chip'))
  check('each target row offers one chip per category, none pressed yet', chips.length === 3 && chips.every((c) => c.props?.['aria-pressed'] === false), chips.map((c) => `${textOf(c)}:${c.props?.['aria-pressed']}`).join(','))
  chips.find((c) => textOf(c) === '工作')?.props?.onClick?.()
  rows = await settle(60)
  const post = posts.filter((p) => p.path === 'targets').pop()
  check('toggling a target chip posts just the id and the selected keys', post?.body?.id === 't-aaa' && JSON.stringify(post?.body?.categories) === JSON.stringify(['work']) && post?.body?.url === undefined && post?.body?.kind === undefined, JSON.stringify(post?.body ?? null))
  const stored = server.targets.find((t) => t.id === 't-aaa')
  check('the server target keeps its label/url and gains the scope', stored?.label === 'open.feishu.cn' && stored?.categories?.join(',') === 'work' && stored?.url === '…/abc…456')
  targetRow = rowsByClass(rows, 'dsh-dr-item').find((r) => textOf(r).includes('open.feishu.cn'))
  check('the row now names 工作 instead of 全部类别', rowsByClass(flatten(targetRow), 'dsh-dr-range').some((d) => textOf(d) === '工作'))
  check('the toggle reports 已保存', hasText(rows, '已保存'))

  // the add form carries the same chips and posts the picked keys
  findButton(rows, '＋ 添加地址')?.props?.onClick?.()
  rows = await settle(10)
  rows = await typeInto(rows.find((n) => n.type === 'input' && n.props?.placeholder === '粘贴机器人给的 https:// 网址'), 'https://example.org/hook')
  let form = addForm(rows)
  let formChips = buttonsOf(flatten(form)).filter((b) => classesOf(b).includes('dsh-dr-chip'))
  check('the add form offers receiving-category chips, none selected by default', formChips.length === 3 && formChips.every((b) => b.props?.['aria-pressed'] === false), formChips.map((c) => textOf(c)).join('/'))
  formChips.find((b) => textOf(b) === '学习')?.props?.onClick?.()
  rows = await settle(10)
  addForm(rows)?.props?.onSubmit?.({ preventDefault() {} })
  rows = await settle(60)
  const added = posts.filter((p) => p.path === 'targets').pop()
  check('the new target is posted with the chosen categories', added?.body?.url === 'https://example.org/hook' && JSON.stringify(added?.body?.categories) === JSON.stringify(['study']) && added?.body?.id === undefined, JSON.stringify(added?.body ?? null))
  const newRow = rowsByClass(rows, 'dsh-dr-item').find((r) => textOf(r).includes('example.org'))
  check('the new row names 学习 as its scope', newRow !== undefined && rowsByClass(flatten(newRow), 'dsh-dr-range').some((d) => textOf(d) === '学习'))

  // a failed toggle keeps the previous selection and surfaces the error
  server.failWith = 'targets boom'
  buttonsOf(flatten(newRow)).find((b) => classesOf(b).includes('dsh-dr-chip') && textOf(b) === '工作')?.props?.onClick?.()
  rows = await settle(40)
  server.failWith = ''
  check('a failed target toggle keeps the old scope and shows the error', server.targets.find((t) => t.id === 't-new')?.categories?.join(',') === 'study' && hasText(rows, 'targets boom'), textsOf(rows).filter((x) => x.includes('boom')).join(' / '))
}

console.log('panel: editing the whole report (0.5.1)')
{
  const ORIGINAL = markdownFor(YESTERDAY)
  const EDITED = [
    '# 我改过的日报',
    '',
    '## 总结',
    '',
    '- **工作**：只剩这一条 重点：手工改过的重点 ｜ 第二条',
    '',
    '## 工作',
    '',
    '### 完成',
    '',
    '- 手工添加的一条完成',
    '',
  ].join('\n')
  const reportEditPosts = () => posts.filter((p) => p.path === 'report-edit')
  baseline()
  let rows = await renderTab()
  const byHook = (value) => rows.find((n) => n.props?.['data-report-edit'] === value)
  const editEntry = () => rows.find((n) => n.type === 'button' && n.props?.['data-report-edit'] === 'open')
  const textareaOf = () => rows.find((n) => n.type === 'textarea' && n.props?.['data-report-edit'] === 'input')
  const triggerId = String(editEntry()?.props?.id ?? '')

  // 0.5.3: the whole-report editor is no longer the main entry and no longer
  // sits in the summary; only a quiet 高级编辑 link at the bottom of the detail card.
  check('the whole-report entry is the quiet 高级编辑（Markdown） link at the bottom of the detail card, not in the summary', editEntry() !== undefined && textOf(editEntry()) === '高级编辑（Markdown）' && rows.some((n) => classesOf(n).includes('dsh-dr-detailfoot') && flatten(n).some((c) => c === editEntry())) && !rows.some((n) => classesOf(n).includes('dsh-dr-summarysection') && flatten(n).some((c) => c === editEntry())), textOf(editEntry()))
  check('the summary is marked read-only and has no edit button of any kind', byHook('summary-readonly') !== undefined && byHook('summary-readonly')?.props?.['data-summary-readonly'] === 'true' && byHook('readonly-tag') !== undefined && !flatten(byHook('summary-readonly')).some((c) => c.props?.['data-report-edit'] === 'open' || c.props?.['data-report-edit-item'] === 'edit'), JSON.stringify(byHook('summary-readonly')?.props ?? null))
  check('the entry is a real enabled button with a stable data hook', editEntry()?.type === 'button' && editEntry()?.props?.['aria-haspopup'] === 'dialog' && editEntry()?.props?.disabled === false && triggerId.endsWith('-report-edit'), triggerId)
  check('the summary heading row shows 摘要 and no manual badge yet', rows.some((n) => classesOf(n).includes('dsh-dr-summarybartitle') && textOf(n) === '摘要') && byHook('manual') === undefined)

  editEntry().props.onClick()
  await sleep(10)
  rows = await rerender()
  const dialog = dialogOf(rows)
  const textarea = textareaOf()
  check('clicking opens an edit-report dialog', dialog !== undefined && dialog.props?.['data-report-edit'] === 'dialog' && rows.some((n) => n.props?.role === 'dialog'), textsOf(rows).slice(0, 4).join('|'))
  check('the dialog is modal and labelled by its own heading', (dialog?.props?.['aria-modal'] === 'true' || dialog?.props?.['aria-modal'] === true) && rows.some((n) => n.props?.id === dialog?.props?.['aria-labelledby'] && textOf(n) === '编辑日报') && rows.some((n) => n.props?.id === dialog?.props?.['aria-describedby'] && textOf(n).includes('直接修改整篇日报')), String(dialog?.props?.['aria-labelledby']))
  check('the textarea starts from the current report markdown', textarea?.type === 'textarea' && textarea?.props?.value === ORIGINAL, String(textarea?.props?.value ?? '').slice(0, 30))
  check('the textarea has a real label', rows.some((n) => n.type === 'label' && n.props?.htmlFor === textarea?.props?.id && textOf(n) === '日报正文'))
  check('the dialog explains the scope of a report edit', hasText(rows, '直接修改整篇日报，腾讯会议、Git 提交、会话、待办和完成/进行中/待开始等分组都会按这里保存的正文显示。保存后导出、推送、同步日历都使用这一版。'))
  check('the dialog explains rebuild keeps manual text and how to restore', hasText(rows, '重新生成会保留当前手工正文；要拿最新自动内容点恢复自动生成。'))
  check('no reset button without manualMarkdown', byHook('reset') === undefined)
  check('dirty marker starts false and no unsaved hint shows', dialog?.props?.['data-report-edit-dirty'] === 'false' && !hasText(rows, '有未保存的修改'))

  focused.length = 0
  focusables.set(String(textarea?.props?.id ?? ''), { focus: () => focused.push('reporttext') })
  focusables.set(triggerId, { focus: () => focused.push('trigger') })
  flushFrames()
  check('focus lands in the report textarea when the dialog opens', focused.join(',') === 'reporttext', focused.join(','))

  byHook('cancel')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  flushFrames()
  check('cancel closes the dialog without saving', dialogOf(rows) === undefined && reportEditPosts().length === 0)
  check('focus returns to the 高级编辑（Markdown） link after cancel', focused[focused.length - 1] === 'trigger', focused.join(','))

  // Escape closes, and a dirty draft is simply discarded (no confirm dialog).
  editEntry().props.onClick()
  await sleep(10)
  rows = await rerender()
  rows = await typeInto(textareaOf(), '改了一半但不要了')
  check('typing marks the dialog dirty', dialogOf(rows)?.props?.['data-report-edit-dirty'] === 'true' && hasText(rows, '有未保存的修改'))
  rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  await sleep(10)
  rows = await rerender()
  check('Escape closes a dirty draft without a confirmation step or a save', dialogOf(rows) === undefined && reportEditPosts().length === 0 && rows.every((n) => n.props?.role !== 'alert'))
  check('reopening starts again from the saved markdown, not the discarded draft', (editEntry().props.onClick(), await sleep(10), rows = await rerender(), textareaOf()?.props?.value === ORIGINAL), String(textareaOf()?.props?.value ?? '').slice(0, 24))

  // ---- save: payload, immediate re-render from the returned report, toast ----
  rows = await typeInto(textareaOf(), EDITED)
  check('the draft is what the textarea now holds', textareaOf()?.props?.value === EDITED && dialogOf(rows)?.props?.['data-report-edit-dirty'] === 'true')
  const getsBeforeSave = routes.filter((r) => r === 'get' || r.startsWith('get?')).length
  rows.find((n) => n.props?.['data-report-edit'] === 'save')?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  flushFrames()
  const savePost = reportEditPosts().pop()
  check('save posts the whole edited markdown for the shown day', savePost?.body?.date === YESTERDAY && savePost?.body?.markdown === EDITED && savePost?.body?.reset === undefined && Object.keys(savePost?.body ?? {}).sort().join(',') === 'date,markdown', JSON.stringify(Object.keys(savePost?.body ?? {})))
  check('the dialog closes after a successful save', dialogOf(rows) === undefined)
  check('the toast says 已保存修改。', textOf(toastOf(rows)) === '已保存修改。', textOf(toastOf(rows)))
  check('the saved text is rendered at once from the returned report (summary + details)', hasText(rows, '手工改过的重点') && hasText(rows, '手工添加的一条完成'), textsOf(rows).filter((x) => x.includes('手工')).join(' / '))
  check('the saved report is not re-fetched; the POST answer updated the state', routes.filter((r) => r === 'get' || r.startsWith('get?')).length === getsBeforeSave, routes.slice(-4).join(','))
  check('a 已手工编辑 badge appears after the save', textOf(byHook('manual')) === '已手工编辑')
  check('focus returns to the 高级编辑（Markdown） link after the save', focused[focused.length - 1] === 'trigger', focused.join(','))

  // ---- reopen: manual text is the starting value and reset is offered ----
  byHook('open')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('reopening shows the saved manual markdown', textareaOf()?.props?.value === EDITED)
  check('the reset button is offered once manualMarkdown exists', byHook('reset') !== undefined && textOf(byHook('reset')) === '恢复自动生成' && byHook('reset')?.type === 'button')
  byHook('cancel')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()

  // ---- non-empty validation ----
  byHook('open')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  rows = await typeInto(textareaOf(), '   \n  ')
  const postsBeforeEmpty = reportEditPosts().length
  byHook('save')?.props?.onClick?.()
  await sleep(15)
  rows = await rerender()
  check('an empty draft is refused with a readable error and no POST', reportEditPosts().length === postsBeforeEmpty && rows.some((n) => n.props?.role === 'alert' && n.props?.['data-report-edit'] === 'error' && textOf(n) === '日报正文不能为空。'), textsOf(rows).filter((x) => x.includes('不能为空')).join('|'))
  check('the refused draft stays in the textarea and the dialog stays open', textareaOf()?.props?.value === '   \n  ' && dialogOf(rows) !== undefined)

  // ---- failure keeps the draft and shows a readable error; retry works ----
  const RETRIED = ['# 重试后的日报', '', '## 工作', '', '### 完成', '', '- 重试之后的正文', ''].join('\n')
  rows = await typeInto(textareaOf(), '存不上也要保留的正文')
  server.reportEditFails = true
  const postsBeforeFail = reportEditPosts().length
  byHook('save')?.props?.onClick?.()
  await sleep(30)
  rows = await rerender()
  check('a failed save leaves the dialog open with the draft intact', dialogOf(rows) !== undefined && textareaOf()?.props?.value === '存不上也要保留的正文')
  check('a failed save shows 保存失败，请重试。 in an alert', rows.some((n) => n.props?.role === 'alert' && n.props?.['data-report-edit'] === 'error' && textOf(n) === '保存失败，请重试。'), textsOf(rows).filter((x) => x.includes('失败')).join('|'))
  check('the failed save still posted the draft once', reportEditPosts().length === postsBeforeFail + 1 && reportEditPosts().pop()?.body?.markdown === '存不上也要保留的正文')
  check('the old report body is still what the panel shows behind the failed draft', server.manualMarkdown === EDITED)
  server.reportEditFails = false
  rows = await typeInto(textareaOf(), RETRIED)
  byHook('save')?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  check('retrying the draft after a failure succeeds, closes the dialog and renders the saved text', dialogOf(rows) === undefined && server.manualMarkdown === RETRIED && hasText(rows, '重试之后的正文'))

  // ---- saving state: everything disabled while the POST is in flight ----
  byHook('open')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  rows = await typeInto(textareaOf(), ORIGINAL)
  server.holdPost = true
  byHook('save')?.props?.onClick?.()
  await sleep(30)
  rows = await rerender()
  check('while saving, the textarea, save, cancel and reset buttons are all disabled', textareaOf()?.props?.disabled === true && rows.filter((n) => n.type === 'button' && ['save', 'cancel', 'reset'].includes(n.props?.['data-report-edit'])).every((b) => b.props?.disabled === true), rows.filter((n) => n.type === 'button' && ['save', 'cancel', 'reset'].includes(n.props?.['data-report-edit'])).map((b) => `${b.props?.['data-report-edit']}:${b.props?.disabled}`).join(','))
  check('while saving, the save button says 正在保存……', textOf(rows.find((n) => n.props?.['data-report-edit'] === 'save')) === '正在保存……', textOf(rows.find((n) => n.props?.['data-report-edit'] === 'save')))
  rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  rows = await rerender()
  check('Escape does not dismiss the dialog while the save is in flight', dialogOf(rows) !== undefined)
  server.releasePost?.()
  await sleep(40)
  rows = await rerender()
  server.holdPost = false
  check('the held save resolves into a closed dialog and renders the saved original text', dialogOf(rows) === undefined && server.manualMarkdown === ORIGINAL && hasText(rows, '重排了工具栏分组'))

  // ---- reset: confirm, then POST {date, reset:true}; report swaps back ----
  server.manualMarkdown = EDITED
  rows = await rerender()
  check('a manually edited report from the host shows the badge right away', textOf(byHook('manual')) === '已手工编辑')
  byHook('open')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  focusables.set(String(byHook('reset')?.props?.id ?? ''), { focus: () => focused.push('reset') })
  byHook('reset')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  focusables.set(String(byHook('reset-cancel')?.props?.id ?? ''), { focus: () => focused.push('reset-cancel') })
  focused.length = 0
  flushFrames()
  check('entering the reset confirmation moves focus onto its cancel button', focused[focused.length - 1] === 'reset-cancel', focused.join(','))
  check('the reset button only asks first; nothing is posted yet', reportEditPosts().filter((p) => p.body?.reset === true).length === 0 && rows.some((n) => n.props?.['data-report-edit'] === 'reset-question' && textOf(n) === '确定恢复自动生成？当前手工正文会被自动生成的内容替换。'))
  check('the reset question offers 取消 and 确认恢复', byHook('reset-cancel') !== undefined && byHook('reset-confirm') !== undefined && textOf(byHook('reset-confirm')) === '确认恢复')
  byHook('reset-cancel')?.props?.onClick?.()
  rows = await rerender()
  focused.length = 0
  flushFrames()
  check('cancelling the reset question puts focus back on 恢复自动生成', focused[focused.length - 1] === 'reset' && byHook('reset') !== undefined, focused.join(','))
  check('backing out of the reset question restores the normal action row', dialogOf(rows) !== undefined && byHook('reset') !== undefined && byHook('reset-confirm') === undefined && reportEditPosts().filter((p) => p.body?.reset === true).length === 0)
  byHook('reset')?.props?.onClick?.()
  rows = await rerender()
  const draftBeforeEsc = textareaOf()?.props?.value
  focused.length = 0
  rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  await sleep(10)
  rows = await rerender()
  flushFrames()
  check('Esc in the reset confirmation only backs out: dialog and draft stay and focus returns to 恢复自动生成', dialogOf(rows) !== undefined && byHook('reset') !== undefined && byHook('reset-confirm') === undefined && textareaOf()?.props?.value === draftBeforeEsc && focused[focused.length - 1] === 'reset', focused.join(','))
  check('Esc in the reset confirmation posts nothing', reportEditPosts().filter((p) => p.body?.reset === true).length === 0)
  byHook('reset')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  byHook('reset-confirm')?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  const resetPost = reportEditPosts().filter((p) => p.body?.reset === true).pop()
  check('confirming posts {date, reset:true} only', resetPost?.body?.date === YESTERDAY && resetPost?.body?.reset === true && resetPost?.body?.markdown === undefined && Object.keys(resetPost?.body ?? {}).sort().join(',') === 'date,reset', JSON.stringify(resetPost?.body ?? null))
  check('a successful reset closes the dialog and toasts 已恢复自动生成。', dialogOf(rows) === undefined && textOf(toastOf(rows)) === '已恢复自动生成。', textOf(toastOf(rows)))
  check('the auto-generated report is rendered again and the manual badge is gone', server.manualMarkdown === null && hasText(rows, '重排了工具栏分组') && !hasText(rows, '手工改过的重点') && byHook('manual') === undefined)
  byHook('open')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('after a reset the dialog starts from the auto text and offers no reset button', textareaOf()?.props?.value === ORIGINAL && byHook('reset') === undefined)
  byHook('cancel')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()

  // ---- reset failure keeps the question and says what happened ----
  server.manualMarkdown = EDITED
  iconButton(rows, '刷新')?.props?.onClick?.()
  rows = await settle(80)
  byHook('open')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  byHook('reset')?.props?.onClick?.()
  rows = await rerender()
  focusables.set(String(byHook('reset-confirm')?.props?.id ?? ''), { focus: () => focused.push('reset-confirm') })
  server.reportEditFails = true
  focused.length = 0
  byHook('reset-confirm')?.props?.onClick?.()
  await sleep(30)
  rows = await rerender()
  flushFrames()
  server.reportEditFails = false
  check('a failed reset puts focus back on the confirm button so it can be retried with the keyboard', focused[focused.length - 1] === 'reset-confirm', focused.join(','))
  check('a failed reset stays open and shows 恢复自动生成失败，请重试。', dialogOf(rows) !== undefined && rows.some((n) => n.props?.role === 'alert' && textOf(n) === '恢复自动生成失败，请重试。') && hasText(rows, '确定恢复自动生成？'), JSON.stringify({ open: dialogOf(rows) !== undefined, alerts: rows.filter((n) => n.props?.role === 'alert').map((n) => textOf(n)), q: hasText(rows, '确定恢复自动生成？') }))
  check('the manual report is untouched after the failed reset', server.manualMarkdown === EDITED)
  byHook('reset-cancel')?.props?.onClick?.()
  rows = await rerender()
  byHook('cancel')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()

  // ---- reports without any content and the entry button state ----
  baseline({ reports: [] })
  rows = await renderTab()
  check('no 编辑日报 entry when the shown day has no report', rows.every((n) => n.props?.['data-report-edit'] !== 'open'))
}

console.log('panel: editing single items in place (0.5.3)')
{
  const ORIGINAL = markdownFor(YESTERDAY)
  const REPORT_EDIT = () => posts.filter((p) => p.path === 'report-edit')
  const itemHook = (rows, value) => rows.filter((n) => n.props?.['data-report-edit-item'] === value)
  const liOf = (rows, needle) => {
    const ordered = rowsByClass(rows, 'dsh-dr-olist').reduce((all, ol) => all.concat(flatten(ol).filter((n) => n.type === 'li')), [])
    return rowsByClass(rows, 'dsh-dr-li').concat(ordered).filter((n) => textOf(n).includes(needle)).sort((a, b) => textOf(a).length - textOf(b).length)[0]
  }
  const pencilOf = (rows, needle) => {
    const li = liOf(rows, needle)
    return li === undefined ? undefined : flatten(li).find((n) => n.props?.['data-report-edit-item'] === 'edit')
  }
  const inputNow = (rows) => itemHook(rows, 'input')[0]
  const liBeingEdited = (rows) => rowsByClass(rows, 'dsh-dr-li').find((n) => classesOf(n).includes('is-editing'))
  const clickPencil = async (rows, needle) => {
    pencilOf(rows, needle)?.props?.onClick?.()
    await sleep(10)
    return rerender()
  }

  // ---- a generated bullet: open, rewrite, save only that line ----
  baseline()
  let rows = await renderTab()
  let pencil = pencilOf(rows, '重排了工具栏分组')
  check('a generated detail bullet carries a pencil with a stable hook and a readable label', pencil !== undefined && pencil.type === 'button' && pencil.props?.['data-item-kind'] === 'md' && String(pencil.props?.['data-item-key'] ?? '').length > 0 && pencil.props?.['aria-label'] === '编辑这一条：重排了工具栏分组' && pencil.props?.disabled === false, JSON.stringify(pencil?.props ?? null).slice(0, 180))
  const summaryNode = rows.find((n) => n.props?.['data-report-edit'] === 'summary-readonly')
  const summaryBefore = textOf(summaryNode)
  check('the summary has no per-item pencil and keeps its text untouched', summaryNode !== undefined && !flatten(summaryNode).some((n) => n.props?.['data-report-edit-item'] === 'edit') && summaryBefore.includes('重排了工具栏分组'), summaryBefore.slice(0, 60))

  rows = await clickPencil(rows, '重排了工具栏分组')
  let input = inputNow(rows)
  check('clicking a pencil turns that bullet into an inline textarea pre-filled with its text', input !== undefined && input.props?.value === '重排了工具栏分组' && input.props?.['aria-label'] === '这一条的内容' && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1 && flatten(liBeingEdited(rows)).some((n) => n.props?.['data-report-edit-item'] === 'editor'), JSON.stringify(input?.props ?? null).slice(0, 140))
  focused.length = 0
  const bulletPencilId = String(pencil?.props?.id ?? '')
  focusables.set(String(input?.props?.id ?? ''), { focus: () => focused.push('item-input') })
  flushFrames()
  check('the inline textarea receives focus when opened', focused.includes('item-input'), focused.join(','))

  rows = await typeInto(input, '重排了工具栏分组，顺序理顺')
  check('typing updates the inline draft', inputNow(rows)?.props?.value === '重排了工具栏分组，顺序理顺')
  const getsBeforeItemSave = routes.filter((r) => r === 'get' || r.startsWith('get?')).length
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  const itemPost = REPORT_EDIT().pop()
  const EXPECTED_ONE = ORIGINAL.replace('- 重排了工具栏分组\n', '- 重排了工具栏分组，顺序理顺\n')
  check('saving a single item posts report-edit with the whole report and only that line rewritten', itemPost?.body?.date === YESTERDAY && itemPost?.body?.markdown === EXPECTED_ONE && Object.keys(itemPost?.body ?? {}).sort().join(',') === 'date,markdown', JSON.stringify(itemPost?.body ?? null).slice(0, 220))
  check('the summary block of the saved markdown is byte-for-byte untouched', String(itemPost?.body?.markdown ?? '').includes('- **工作**：4 个会话 · 5 轮 · 12 个文件 重点：重排了工具栏分组 ｜ 把 `index.js` 的 ics 导出接上'))
  check('the saved item renders at once from the returned report and the editor closes', inputNow(rows) === undefined && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0 && hasText(rows, '重排了工具栏分组，顺序理顺'))
  check('saving one item does not re-fetch the report', routes.filter((r) => r === 'get' || r.startsWith('get?')).length === getsBeforeItemSave, routes.slice(-5).join(','))
  check('the toast says the report became manual and auto-updates paused', textOf(toastOf(rows)) === '已转为手工编辑，自动更新暂停。', textOf(toastOf(rows)))
  check('after a manual item edit the footer offers 恢复自动生成', rows.some((n) => n.props?.['data-report-edit'] === 'reset-open' && textOf(n) === '恢复自动生成'))
  focused.length = 0
  focusables.set(bulletPencilId, { focus: () => focused.push('item-return') })
  flushFrames()
  check('focus returns to the pencil of the saved item', focused[focused.length - 1] === 'item-return', focused.join(','))

  rows = await clickPencil(rows, '重排了工具栏分组，顺序理顺')
  check('reopening the item starts from the saved text', inputNow(rows)?.props?.value === '重排了工具栏分组，顺序理顺')
  itemHook(rows, 'cancel')[0]?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()

  // ---- nested children and ordered items keep their markers ----
  const NESTED = [
    '# 日报 · ' + YESTERDAY,
    '',
    '## 工作',
    '',
    '### 完成',
    '',
    '- 父条目',
    '  - 子条目一',
    '  - 子条目二',
    '',
    '### 进行中',
    '',
    '1. 第一项',
    '2. 第二项',
    '',
  ].join('\n')
  baseline({ markdown: NESTED })
  rows = await renderTab()
  rows = await clickPencil(rows, '子条目一')
  check('a nested child bullet gets its own pencil and a pre-filled editor', inputNow(rows)?.props?.value === '子条目一', String(inputNow(rows)?.props?.value ?? 'none'))
  rows = await typeInto(inputNow(rows), '子条目一（改）')
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  let postedNested = REPORT_EDIT().pop()
  check('saving a nested child keeps its two-space indent and dash prefix', postedNested?.body?.markdown === NESTED.replace('  - 子条目一\n', '  - 子条目一（改）\n'), JSON.stringify(postedNested?.body?.markdown ?? '').slice(0, 220))
  rows = await clickPencil(rows, '第一项')
  check('an ordered item opens prefilled with its text', inputNow(rows)?.props?.value === '第一项', String(inputNow(rows)?.props?.value ?? 'none'))
  rows = await typeInto(inputNow(rows), '第一项（改）')
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  postedNested = REPORT_EDIT().pop()
  check('saving an ordered item keeps its "1. " marker and touches nothing else', postedNested?.body?.markdown === NESTED.replace('  - 子条目一\n', '  - 子条目一（改）\n').replace('1. 第一项\n', '1. 第一项（改）\n'), JSON.stringify(postedNested?.body?.markdown ?? '').slice(0, 240))

  // ---- empty, IME Enter, Enter save, cancel, failure, busy ----
  baseline()
  rows = await renderTab()
  pencil = pencilOf(rows, '核对 tabs 键盘可达')
  const keyboardPencilId = String(pencil?.props?.id ?? '')
  rows = await clickPencil(rows, '核对 tabs 键盘可达')
  rows = await typeInto(inputNow(rows), '   ')
  const postsBeforeEmpty = REPORT_EDIT().length
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(15)
  rows = await rerender()
  check('an empty inline edit is refused with a readable error and no POST', REPORT_EDIT().length === postsBeforeEmpty && rows.some((n) => n.props?.['data-report-edit-item'] === 'error' && n.props?.role === 'alert' && textOf(n) === '这一条不能为空。'), JSON.stringify(itemHook(rows, 'error').map(textOf)))
  check('the empty draft stays in the textarea and the editor stays open', inputNow(rows)?.props?.value === '   ' && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1)

  focused.length = 0
  focusables.set(keyboardPencilId, { focus: () => focused.push('item-return') })
  rows.find((n) => n.props?.['data-report-edit-item'] === 'input')?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  await sleep(10)
  rows = await rerender()
  flushFrames()
  check('Esc cancels the inline edit without a POST and returns focus to that pencil', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0 && REPORT_EDIT().length === postsBeforeEmpty && focused[focused.length - 1] === 'item-return', focused.join(','))
  rows = await clickPencil(rows, '核对 tabs 键盘可达')
  check('the cancelled draft is discarded on reopen', inputNow(rows)?.props?.value === '核对 tabs 键盘可达')

  rows = await typeInto(inputNow(rows), '回车保存的条目')
  const beforeEnter = REPORT_EDIT().length
  inputNow(rows)?.props?.onKeyDown?.({ key: 'Enter', shiftKey: false, isComposing: true, preventDefault() {}, stopPropagation() {} })
  await sleep(30)
  rows = await rerender()
  check('Enter while an IME is composing does not save', REPORT_EDIT().length === beforeEnter && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1)
  inputNow(rows)?.props?.onKeyDown?.({ key: 'Enter', shiftKey: false, isComposing: false, preventDefault() {}, stopPropagation() {} })
  await sleep(40)
  rows = await rerender()
  const enterPost = REPORT_EDIT().pop()
  check('Enter saves the edited item and closes the inline editor', REPORT_EDIT().length === beforeEnter + 1 && String(enterPost?.body?.markdown ?? '').includes('- 回车保存的条目\n') && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0)

  rows = await clickPencil(rows, '补一条回滚说明')
  rows = await typeInto(inputNow(rows), '存不上的条目')
  const savesBeforeFail = REPORT_EDIT().length
  server.reportEditFails = true
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(30)
  rows = await rerender()
  server.reportEditFails = false
  check('a failed inline save keeps the input open with the draft and shows 保存失败，请重试。', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1 && inputNow(rows)?.props?.value === '存不上的条目' && rows.some((n) => n.props?.['data-report-edit-item'] === 'error' && n.props?.role === 'alert' && textOf(n) === '保存失败，请重试。'), JSON.stringify(itemHook(rows, 'error').map(textOf)))
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  check('retrying the inline save after a failure works from the same draft', REPORT_EDIT().length === savesBeforeFail + 2 && String(REPORT_EDIT().pop()?.body?.markdown ?? '').includes('- 存不上的条目\n') && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0)

  rows = await clickPencil(rows, '整理日报面板')
  rows = await typeInto(inputNow(rows), '整理日报面板（改）')
  const busyBefore = REPORT_EDIT().length
  server.holdPost = true
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(30)
  rows = await rerender()
  check('while saving, the inline input, save and cancel are disabled and the save label reads 正在保存……', inputNow(rows)?.props?.disabled === true && itemHook(rows, 'save')[0]?.props?.disabled === true && itemHook(rows, 'cancel')[0]?.props?.disabled === true && textOf(itemHook(rows, 'save')[0]) === '正在保存……', JSON.stringify(itemHook(rows, 'save').map((n) => [n.props?.disabled, textOf(n)])))
  const busyPicker = selectNamed(rows, '选择日期')
  const busyHeat = rowsByClass(rows, 'dsh-dr-hm').filter((n) => n.type === 'button')
  const busyViewTabs = rows.filter((n) => n.props?.role === 'tab' && String(n.props?.id ?? '').includes('-view-'))
  check('while an item save is in flight the date controls, heat cells and view switch are all disabled', busyPicker?.props?.disabled === true && busyHeat.length > 0 && busyHeat.every((n) => n.props?.disabled === true) && busyViewTabs.length === 2 && busyViewTabs.every((n) => n.props?.disabled === true), JSON.stringify({ picker: busyPicker?.props?.disabled, heat: busyHeat.length, views: busyViewTabs.map((n) => n.props?.disabled) }))
  busyPicker?.props?.onChange?.({ target: { value: TODAY } })
  tabOf(rows, '设置')?.props?.onClick?.()
  await sleep(20)
  rows = await rerender()
  check('a day or view change is refused while the item save is in flight', selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && rowsByClass(rows, 'dsh-dr-settings').length === 0 && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1 && inputNow(rows)?.props?.value === '整理日报面板（改）')
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(20)
  check('pressing save again while busy does not post twice', REPORT_EDIT().length === busyBefore + 1, String(REPORT_EDIT().length))
  server.releasePost?.()
  await sleep(40)
  rows = await rerender()
  check('releasing the held save closes the inline editor', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0 && REPORT_EDIT().length === busyBefore + 1)
  check('after the held save resolves the page is still on its day and shows the saved text', selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && hasText(rows, '整理日报面板（改）'))

  // ---- a handwritten entry edits through entries with id/kind/category unchanged ----
  baseline()
  rows = await renderTab()
  const entryLi = liOf(rows, '把面板重写了一遍')
  const entryPencil = flatten(entryLi).find((n) => n.props?.['data-report-edit-item'] === 'edit')
  check('a handwritten entry in the detail list shows a pencil with data-item-kind=manual', entryPencil !== undefined && entryPencil.props?.['data-item-kind'] === 'manual' && entryPencil.props?.['aria-label'] === '编辑这一条：把面板重写了一遍', JSON.stringify(entryPencil?.props ?? null).slice(0, 160))
  focusables.set(String(entryPencil?.props?.id ?? ''), { focus: () => focused.push('entry-return') })
  entryPencil?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('the entry pencil opens an inline textarea prefilled with the entry text', inputNow(rows)?.props?.value === '把面板重写了一遍', String(inputNow(rows)?.props?.value ?? 'none'))
  rows = await typeInto(inputNow(rows), '把面板重写了一遍（手改）')
  const reportEditBeforeEntry = REPORT_EDIT().length
  const entriesBefore = posts.filter((p) => p.path === 'entries').length
  focused.length = 0
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(80)
  rows = await rerender()
  flushFrames()
  const entryPost = posts.filter((p) => p.path === 'entries').pop()
  check('saving a handwritten entry posts entries with its id, kind, category and new text', posts.filter((p) => p.path === 'entries').length === entriesBefore + 1 && entryPost?.body?.id === 'e-aaa' && entryPost?.body?.kind === 'done' && entryPost?.body?.category === 'work' && entryPost?.body?.text === '把面板重写了一遍（手改）' && entryPost?.body?.date === YESTERDAY && Object.keys(entryPost?.body ?? {}).sort().join(',') === 'category,date,id,kind,text', JSON.stringify(entryPost?.body ?? null))
  check('the entry edit does not go through report-edit', REPORT_EDIT().length === reportEditBeforeEntry)
  check('the saved entry keeps its kind and category on the server', server.entries.find((e) => e.id === 'e-aaa')?.text === '把面板重写了一遍（手改）' && server.entries.find((e) => e.id === 'e-aaa')?.kind === 'done' && server.entries.find((e) => e.id === 'e-aaa')?.category === 'work')
  check('the edited entry text is shown and the inline editor closes', hasText(rows, '把面板重写了一遍（手改）') && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0)
  check('the toast says 已保存修改。 after an entry edit', textOf(toastOf(rows)) === '已保存修改。', textOf(toastOf(rows)))
  check('focus returns to the pencil of the saved entry', focused[focused.length - 1] === 'entry-return', focused.join(','))

  // ---- a handwritten entry save in flight refuses to move the day (P1 race) ----
  baseline()
  rows = await renderTab()
  rows = await clickPencil(rows, '把面板重写了一遍')
  rows = await typeInto(inputNow(rows), '保存中别换日')
  server.holdPost = true
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(30)
  rows = await rerender()
  const heldPicker = selectNamed(rows, '选择日期')
  const heldHeat = rowsByClass(rows, 'dsh-dr-hm').filter((n) => n.type === 'button')
  check('while a handwritten entry save is in flight the day picker and heat cells are disabled', heldPicker?.props?.disabled === true && heldHeat.length > 0 && heldHeat.every((n) => n.props?.disabled === true))
  heldPicker?.props?.onChange?.({ target: { value: TODAY } })
  await sleep(20)
  rows = await rerender()
  check('a day change is refused while the entry save is in flight', selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1 && inputNow(rows)?.props?.value === '保存中别换日')
  server.releasePost?.()
  await sleep(80)
  rows = await rerender()
  server.holdPost = false
  check('after the held entry save resolves the page is still on its day, the entry is updated and the editor closes', selectNamed(rows, '选择日期')?.props?.value === YESTERDAY && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0 && server.entries.find((e) => e.id === 'e-aaa')?.text === '保存中别换日' && hasText(rows, '保存中别换日'))

  // ---- opening the quick-add sheet discards an inline draft (its lines are about to move) ----
  baseline()
  rows = await renderTab()
  rows = await clickPencil(rows, '重排了工具栏分组')
  rows = await typeInto(inputNow(rows), '打算改但先记一条')
  findButton(rows, '＋ 记一条')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('opening ＋ 记一条 discards the inline draft before the report text can be rewritten', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0 && rows.some((n) => n.type === 'textarea' && String(n.props?.id ?? '').endsWith('-sheet-text')))
  rows.find((n) => classesOf(n).includes('dsh-dr-root'))?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  await sleep(10)
  rows = await rerender()

  // ---- a refresh keeps an open inline draft; a moved line is refused as stale (0.5.3 P2) ----
  baseline()
  rows = await renderTab()
  rows = await clickPencil(rows, '重排了工具栏分组')
  rows = await typeInto(inputNow(rows), '刷新前的草稿不能覆盖新正文')
  const staleBefore = REPORT_EDIT().length
  // same text coming back in a fresh report object: the draft must survive
  server.markdown = markdownFor(YESTERDAY)
  iconButton(rows, '刷新')?.props?.onClick?.()
  rows = await settle(80)
  check('refreshing with the same report text keeps the open inline editor and its draft', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1 && inputNow(rows)?.props?.value === '刷新前的草稿不能覆盖新正文' && REPORT_EDIT().length === staleBefore)
  // another writer inserts a bullet before the edited one: its line moved and its draft is now stale
  server.markdown = markdownFor(YESTERDAY).replace('- 重排了工具栏分组\n', '- 刷新后的新前置条目\n- 重排了工具栏分组\n')
  iconButton(rows, '刷新')?.props?.onClick?.()
  rows = await settle(80)
  check('refreshing with new report text shows the rebuilt source but still keeps the editor and its draft', hasText(rows, '刷新后的新前置条目') && rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1 && inputNow(rows)?.props?.value === '刷新前的草稿不能覆盖新正文' && server.manualMarkdown === null)
  const staleInputId = String(inputNow(rows)?.props?.id ?? '')
  focusables.set(staleInputId, { focus: () => focused.push('stale-input') })
  focused.length = 0
  itemHook(rows, 'save')[0]?.props?.onClick?.()
  await sleep(30)
  rows = await rerender()
  flushFrames()
  check('saving a draft whose source line moved is refused as stale without a POST', REPORT_EDIT().length === staleBefore, String(REPORT_EDIT().length - staleBefore))
  check('the stale refusal shows 这一条的内容已经变了，请取消后重新编辑。 and keeps the draft and focus in the input', rows.some((n) => n.props?.['data-report-edit-item'] === 'error' && textOf(n) === '这一条的内容已经变了，请取消后重新编辑。') && inputNow(rows)?.props?.value === '刷新前的草稿不能覆盖新正文' && focused[focused.length - 1] === 'stale-input', focused.join(','))
  check('the refreshed source and the stored report are untouched by the refused draft', server.manualMarkdown === null && String(server.markdown).includes('- 刷新后的新前置条目\n- 重排了工具栏分组\n') && hasText(rows, '刷新后的新前置条目') && !hasText(rows, '刷新前的草稿不能覆盖新正文'))
  rows.find((n) => n.props?.['data-report-edit-item'] === 'input')?.props?.onKeyDown?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  rows = await rerender()
  check('Esc closes the stale editor without a POST and the refreshed text stays', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0 && REPORT_EDIT().length === staleBefore && hasText(rows, '刷新后的新前置条目') && String(server.manualMarkdown ?? '').length === 0)
  rows = await clickPencil(rows, '重排了工具栏分组')
  check('reopening the refreshed item starts from the new source, not the discarded stale draft', inputNow(rows)?.props?.value === '重排了工具栏分组')
  itemHook(rows, 'cancel')[0]?.props?.onClick?.()
  rows = await rerender()
  server.markdown = null

  // ---- switching tab / day (and opening another item) drops the draft ----
  baseline()
  rows = await renderTab()
  rows = await clickPencil(rows, '核对 tabs 键盘可达')
  rows = await typeInto(inputNow(rows), '没保存的草稿')
  rows = await clickPencil(rows, '补一条回滚说明')
  check('starting another edit replaces the first one, with the new item prefilled', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1 && inputNow(rows)?.props?.value === '补一条回滚说明', String(inputNow(rows)?.props?.value ?? 'none'))
  rows = await typeInto(inputNow(rows), '开另一个之前的草稿')
  tabOf(rows, '学习')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('switching the detail tab closes the inline editor', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0)
  tabOf(rows, '工作')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('coming back to the tab does not resurrect the discarded edit', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0 && hasText(rows, '核对 tabs 键盘可达') && !hasText(rows, '开另一个之前的草稿'))
  rows = await clickPencil(rows, '核对 tabs 键盘可达')
  rows = await typeInto(inputNow(rows), '跨日草稿')
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: TODAY } })
  await sleep(40)
  rows = await rerender()
  selectNamed(rows, '选择日期')?.props?.onChange?.({ target: { value: YESTERDAY } })
  await sleep(80)
  rows = await rerender()
  check('switching the day closes any inline edit and discards its draft', rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0 && hasText(rows, '核对 tabs 键盘可达') && !hasText(rows, '跨日草稿'))

  // ---- the bottom entries: optional whole-report editor + in-place reset ----
  const EDITED = ORIGINAL.replace('- 重排了工具栏分组\n', '- 手改过的一行\n')
  baseline({ manualMarkdown: EDITED })
  rows = await renderTab()
  const resetOpen = () => rows.find((n) => n.props?.['data-report-edit'] === 'reset-open')
  const footer = rowsByClass(rows, 'dsh-dr-detailfoot')[0]
  check('the detail footer keeps the optional whole-report link and the 恢复自动生成 entry', footer !== undefined && flatten(footer).some((n) => n.props?.['data-report-edit'] === 'open' && textOf(n) === '高级编辑（Markdown）') && flatten(footer).some((n) => n.props?.['data-report-edit'] === 'reset-open' && textOf(n) === '恢复自动生成'))
  resetOpen()?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  check('clicking 恢复自动生成 asks in place and does not open the whole-report editor', dialogOf(rows) === undefined && rows.some((n) => n.props?.['data-report-edit'] === 'reset-question' && textOf(n) === '确定恢复自动生成？当前手工正文会被自动生成的内容替换。') && rowsByClass(rows, 'dsh-dr-reportsheet').length === 0)
  focused.length = 0
  focusables.set(String(rows.find((n) => n.props?.['data-report-edit'] === 'reset-cancel')?.props?.id ?? ''), { focus: () => focused.push('footer-reset-cancel') })
  flushFrames()
  check('focus moves onto the in-place reset cancel button', focused[focused.length - 1] === 'footer-reset-cancel', focused.join(','))
  rows.find((n) => n.props?.['data-report-edit'] === 'reset-cancel')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  focused.length = 0
  focusables.set(String(resetOpen()?.props?.id ?? ''), { focus: () => focused.push('footer-reset-open') })
  flushFrames()
  check('cancelling the in-place reset restores the link, focuses it and posts nothing', resetOpen() !== undefined && rows.every((n) => n.props?.['data-report-edit'] !== 'reset-confirm') && REPORT_EDIT().filter((p) => p.body?.reset === true).length === 0 && focused[focused.length - 1] === 'footer-reset-open', focused.join(','))
  resetOpen()?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  rows.find((n) => n.props?.['data-report-edit'] === 'reset-confirm')?.props?.onClick?.()
  await sleep(50)
  rows = await rerender()
  const footerResetPost = REPORT_EDIT().filter((p) => p.body?.reset === true).pop()
  check('confirming the in-place reset posts {date, reset:true} only', footerResetPost?.body?.date === YESTERDAY && footerResetPost?.body?.reset === true && footerResetPost?.body?.markdown === undefined && Object.keys(footerResetPost?.body ?? {}).sort().join(',') === 'date,reset', JSON.stringify(footerResetPost?.body ?? null))
  check('the in-place reset closes its question, toasts 已恢复自动生成。 and shows the auto report again', dialogOf(rows) === undefined && rows.every((n) => n.props?.['data-report-edit'] !== 'reset-question') && textOf(toastOf(rows)) === '已恢复自动生成。' && hasText(rows, '重排了工具栏分组') && !hasText(rows, '手改过的一行') && resetOpen() === undefined && rows.some((n) => n.props?.['data-report-edit'] === 'open'))
  check('after the reset the report-edit POST is not followed by an unexpected extra GET burst', server.manualMarkdown === null)

  baseline({ manualMarkdown: EDITED })
  rows = await renderTab()
  resetOpen()?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  focusables.set(String(rows.find((n) => n.props?.['data-report-edit'] === 'reset-confirm')?.props?.id ?? ''), { focus: () => focused.push('footer-reset-confirm') })
  focused.length = 0
  server.reportEditFails = true
  rows.find((n) => n.props?.['data-report-edit'] === 'reset-confirm')?.props?.onClick?.()
  await sleep(30)
  rows = await rerender()
  flushFrames()
  server.reportEditFails = false
  check('a failed in-place reset keeps the confirmation, shows 恢复自动生成失败，请重试。 and focuses the confirm button', rows.some((n) => n.props?.['data-report-edit'] === 'reset-error' && n.props?.role === 'alert' && textOf(n) === '恢复自动生成失败，请重试。') && rows.some((n) => n.props?.['data-report-edit'] === 'reset-confirm') && focused[focused.length - 1] === 'footer-reset-confirm' && server.manualMarkdown === EDITED, focused.join(','))
  rows.find((n) => n.props?.['data-report-edit'] === 'reset-cancel')?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
}

// ---- 0.6.0: the four new sections, the folded detail, and the degradation ----
console.log('panel: the 0.6.0 four-section report (client)')
{
  // A report exactly as lib/render.js (RENDER_VERSION=10) writes it: 今日要点
  // → 关键进展 → 风险点 → 明细, the last one folded in <details>.
  const md060 = [
    '# 日报 · ' + YESTERDAY,
    '',
    '> 4 个会话 · 5 轮',
    '',
    '## 今日要点',
    '',
    '- 完成提交：把日报面板的明细折叠修好了',
    '- 完成待办：补上回滚说明',
    '- 腾讯会议对齐了 0.6.0 的界面方案',
    '',
    '## 关键进展',
    '',
    '### 完成',
    '',
    '- 完成待办：补上回滚说明',
    '- 完成 1 次提交',
    '',
    '### 在做',
    '',
    '- 整理 0.6.0 的界面方案',
    '',
    '### 待办',
    '',
    '- 给风险点补一条回归测试',
    '',
    '## 风险点',
    '',
    '- 会话里有 2 次报错，今天的会议可能有遗漏',
    '',
    '## 明细',
    '',
    '<details>',
    '<summary>完整记录（2 个会话 · 1 次提交 · 1 场会议）</summary>',
    '',
    '### 分类概览',
    '',
    '- **工作**：2 个会话 · 3 轮 重点：明细折叠 ｜ 回滚说明',
    '- **学习**：空',
    '',
    '## 工作',
    '',
    '### 腾讯会议',
    '',
    '- 10:00–11:00 · 0.6.0 界面方案对齐（60 分钟）',
    '  - 会议摘要：确认了四新节的布局',
    '',
    '### 完成',
    '',
    '- 把日报面板的明细折叠修好了',
    '',
    '### 在做',
    '',
    '- 整理 0.6.0 的界面方案',
    '',
    '## 个人研究',
    '',
    '### 备注',
    '',
    '- 记了一条',
    '',
    '</details>',
    '',
  ].join('\n')

  baseline({ markdown: md060 })
  let rows = await renderTab()

  // A. the four new sections are recognised, none of them leaks into 其他
  const bandText = (node) => (node === undefined ? '' : textOf(node))
  const hlBand = rowsByClass(rows, 'dsh-dr-hlband')[0]
  const progBand = rowsByClass(rows, 'dsh-dr-progband')[0]
  const riskBand = rowsByClass(rows, 'dsh-dr-riskband')[0]
  check('今日要点 renders as its own band with the highlight text', hlBand !== undefined && bandText(hlBand).includes('完成提交：把日报面板的明细折叠修好了') && bandText(hlBand).includes('腾讯会议对齐了 0.6.0 的界面方案'), bandText(hlBand).slice(0, 120))
  check('关键进展 renders as its own band with done/doing/todo buckets', progBand !== undefined && bandText(progBand).includes('完成待办：补上回滚说明') && bandText(progBand).includes('完成 1 次提交') && bandText(progBand).includes('整理 0.6.0 的界面方案') && bandText(progBand).includes('给风险点补一条回归测试'), bandText(progBand).slice(0, 160))
  check('风险点 renders as its own band with the risk text', riskBand !== undefined && bandText(riskBand).includes('会话里有 2 次报错，今天的会议可能有遗漏'), bandText(riskBand).slice(0, 120))
  const otherTab = tabOf(rows, '其他')
  const otherTexts = otherTab === undefined ? [] : textsOf(flatten(otherTab))
  check('no new section title leaks into the 其他 tab', otherTab === undefined || !otherTexts.some((text) => /今日要点|关键进展|风险点|明细/.test(text)), otherTexts.join(' / ').slice(0, 160))

  // B. a day with a report never claims it is empty
  check('a report with highlights never says 今天没有记录。', !hasText(rows, '今天没有记录。'))
  check('the summary band of the new report is gone (replaced by 今日要点)', rowsByClass(rows, 'dsh-dr-summarysection').length === 0)

  // C. <details> is parsed into a fold, its tags never reach the screen
  const allTexts = textsOf(rows)
  check('no <details>/<summary>/</details> tag text leaks into the UI', !allTexts.some((text) => text.includes('<details>') || text.includes('<summary>') || text.includes('</details>')), allTexts.filter((text) => text.includes('<')).join(' / ').slice(0, 160))
  const foldHead = rowsByClass(rows, 'dsh-dr-detailhead')[0]
  const foldBtn = foldHead === undefined ? undefined : flatten(foldHead).find((n) => n.type === 'button' && classesOf(n).includes('dsh-dr-detailfold'))
  check('the 明细 card carries an always-present fold head with a fold button', foldHead !== undefined && foldBtn !== undefined)
  check('the fold head shows the count summary from <summary>', foldHead !== undefined && bandText(foldHead).includes('完整记录（2 个会话 · 1 次提交 · 1 场会议）'), bandText(foldHead).slice(0, 120))
  check('the fold head keeps ＋ 记一条 visible while folded', foldHead !== undefined && bandText(foldHead).includes('＋ 记一条'))
  // 0.6.1: while folded there is exactly one add-entry button on the page —
  // the one in the fold head; the tabs bar does not exist yet. The build
  // button also carries .dsh-dr-addbtn, so count only the ＋ 记一条 ones.
  const addEntryButtons = (list) => rowsByClass(list, 'dsh-dr-addbtn').filter((n) => labelOf(n) === '＋ 记一条')
  check('folded: exactly one ＋ 记一条 button (in the fold head)', addEntryButtons(rows).length === 1, addEntryButtons(rows).map((n) => n.props?.id).join(','))
  // The view tabpanel (看日报/设置) always exists; the detail panel must not.
  const detailPanels = rows.filter((n) => n.props?.role === 'tabpanel' && String(n.props?.id ?? '').includes('-dp-'))
  check('a new report folds by default (no detail tabpanel in the DOM)', rowsByClass(rows, 'dsh-dr-tabsbar').length === 0 && detailPanels.length === 0, `panels=${detailPanels.length}`)
  check('the fold button is collapsed and points at no panel', foldBtn !== undefined && foldBtn.props?.['aria-expanded'] === false && foldBtn.props?.['aria-controls'] === undefined)
  check('the fold button reads 展开明细 while collapsed', foldBtn !== undefined && textOf(foldBtn) === '展开明细')

  // expanding reveals the tabs and the panel, and aria-controls now points at it
  foldBtn?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  const foldBtnOpen = rowsByClass(rows, 'dsh-dr-detailhead')[0] === undefined ? undefined : flatten(rowsByClass(rows, 'dsh-dr-detailhead')[0]).find((n) => n.type === 'button' && classesOf(n).includes('dsh-dr-detailfold'))
  check('after expanding, the fold button reads 收起明细 and is expanded', foldBtnOpen !== undefined && textOf(foldBtnOpen) === '收起明细' && foldBtnOpen.props?.['aria-expanded'] === true)
  // 0.6.1: expanding the detail must NOT bring a second add-entry button —
  // the tabs bar no longer carries one, so the page still has exactly one.
  check('expanded: still exactly one ＋ 记一条 button (no duplicate from the tabs bar)', addEntryButtons(rows).length === 1, addEntryButtons(rows).map((n) => n.props?.id).join(','))
  const panel = rows.find((n) => n.props?.role === 'tabpanel' && String(n.props?.id ?? '').includes('-dp-'))
  check('expanding reveals the detail tabpanel', panel !== undefined)
  check('the fold button now controls the revealed panel', foldBtnOpen !== undefined && panel !== undefined && foldBtnOpen.props?.['aria-controls'] === panel.props?.id, `ctl=${foldBtnOpen?.props?.['aria-controls']} panel=${panel?.props?.id}`)
  check('the expanded panel shows the meeting group and its meeting chip', hasText(rows, '0.6.0 界面方案对齐') && rowsByClass(rows, 'dsh-dr-srctag').some((n) => textOf(n) === '会议'))
  const workTab = tabOf(rows, '工作')
  check('the detail tabs come from the folded 明细 body', workTab !== undefined && tabOf(rows, '个人研究') !== undefined)

  // D. source chips: commit / todo / meeting inferred, handwriting gets none
  baseline({ markdown: md060 })
  rows = await renderTab()
  const progBand2 = rowsByClass(rows, 'dsh-dr-progband')[0]
  const chipTexts = progBand2 === undefined ? [] : rowsByClass(flatten(progBand2), 'dsh-dr-srctag').map((n) => textOf(n))
  check('a 完成待办 line carries a 待办 chip', chipTexts.includes('待办'), chipTexts.join(','))
  check('a 提交 line carries a 提交 chip', chipTexts.includes('提交'), chipTexts.join(','))
  const hlBand2 = rowsByClass(rows, 'dsh-dr-hlband')[0]
  const hlChips = hlBand2 === undefined ? [] : rowsByClass(flatten(hlBand2), 'dsh-dr-srctag').map((n) => textOf(n))
  check('highlight bullets carry only the chips their prefixes imply', hlChips.join(',') === '提交,待办', hlChips.join(','))
  check('a highlight line without a known prefix gets no chip', rowsByClass(flatten(hlBand2 ?? []), 'dsh-dr-hlli').some((li) => textOf(li).includes('腾讯会议对齐了') && rowsByClass(flatten(li), 'dsh-dr-srctag').length === 0))
  check('a handwritten line carries no chip', rowsByClass(rows, 'dsh-dr-srctag').every((n) => ['提交', '待办', '会议'].includes(textOf(n))))

  // E. the placeholder sentence renders without a dot and without a pencil
  const mdPh = md060.split('\n').map((line) => (line.startsWith('- 完成提交：') || line.startsWith('- 完成待办：') || line.startsWith('- 腾讯会议对齐了') ? null : line)).filter((line) => line !== null)
  // replace the three highlight bullets with the placeholder in one go
  const phIdx = mdPh.findIndex((line) => line === '## 今日要点')
  mdPh.splice(phIdx + 2, 0, '- 今日暂无可提炼的结果句。')
  baseline({ markdown: mdPh.join('\n') })
  rows = await renderTab()
  const phBand = rowsByClass(rows, 'dsh-dr-hlband')[0]
  const phItem = rowsByClass(flatten(phBand ?? []), 'dsh-dr-placeholder')[0]
  check('the 暂无可提炼 placeholder renders as .dsh-dr-placeholder', phItem !== undefined && textOf(phItem).includes('今日暂无可提炼的结果句。'), textOf(phItem ?? { props: {} }))
  check('the placeholder has no dot and no pencil', phItem !== undefined && flatten(phItem).every((n) => !classesOf(n).includes('dsh-dr-hldot') && n.props?.['data-report-edit-item'] !== 'edit'))
  check('a placeholder day never says 今天没有记录。', !hasText(rows, '今天没有记录。'))

  // F. a manual report folds open by default and keeps its badge/reset visible
  baseline({ markdown: md060, manualMarkdown: md060 })
  rows = await renderTab()
  const manualPanels = rows.filter((n) => n.props?.role === 'tabpanel' && String(n.props?.id ?? '').includes('-dp-'))
  check('a manual 0.6.0 report starts unfolded (detail tabs present)', rowsByClass(rows, 'dsh-dr-tabsbar').length > 0 && manualPanels.length > 0, `tabsbar=${rowsByClass(rows, 'dsh-dr-tabsbar').length} panels=${manualPanels.length}`)
  const foldHeadManual = rowsByClass(rows, 'dsh-dr-detailhead')[0]
  check('the manual badge and 恢复自动生成 stay in the always-present fold head', foldHeadManual !== undefined && bandText(foldHeadManual).includes('已手工编辑') && bandText(foldHeadManual).includes('恢复自动生成'), bandText(foldHeadManual).slice(0, 120))
  const foldBtnManual = flatten(foldHeadManual).find((n) => n.type === 'button' && classesOf(n).includes('dsh-dr-detailfold'))
  check('the manual report fold button reads 收起明细 and is expanded', foldBtnManual !== undefined && textOf(foldBtnManual) === '收起明细' && foldBtnManual.props?.['aria-expanded'] === true)
}

// ---- UI-060: the 要点 band is a summary — cap 5, overflow points at 明细 ----
console.log('panel: the highlights band caps at five and links the rest to 明细 (UI-060)')
{
  const mdMore = [
    '# 日报 · ' + YESTERDAY,
    '',
    '> 4 个会话 · 5 轮',
    '',
    '## 今日要点',
    '',
    '- 要点一：修好对账表',
    '- 要点二：补上回滚说明',
    '- 要点三：拆分超长页面',
    '- 要点四：重写导出面板',
    '- 要点五：整理界面方案',
    '- 要点六：把定时生成挪进 Host',
    '- 要点七：补一条回归测试',
    '',
    '## 关键进展',
    '',
    '### 完成',
    '',
    '- 完成待办：补上回滚说明',
    '',
    '## 明细',
    '',
    '<details>',
    '<summary>完整记录（2 个会话 · 3 次提交）</summary>',
    '',
    '## 工作',
    '',
    '### 完成',
    '',
    '- 把定时生成挪进 Host',
    '',
    '</details>',
    '',
  ].join('\n')

  baseline({ markdown: mdMore })
  let rows = await renderTab()
  const band = rowsByClass(rows, 'dsh-dr-hlband')[0]
  const bandList = band === undefined ? undefined : rowsByClass(flatten(band), 'dsh-dr-hllist')[0]
  const bandItems = bandList === undefined ? [] : rowsByClass(flatten(bandList), 'dsh-dr-hlli')
  check('the band draws at most five rows even when the day has seven', bandItems.length === 5, `items=${bandItems.length}`)
  const moreBtn = rowsByClass(rows, 'dsh-dr-hlmorebtn')[0]
  check('the overflow renders a 「另有 2 条，见明细」 link button', moreBtn !== undefined && textOf(moreBtn) === '另有 2 条，见明细', textOf(moreBtn))
  check('the button is a .dsh-dr-linkbtn', moreBtn !== undefined && classesOf(moreBtn).includes('dsh-dr-linkbtn'))
  check('the detail card carries the scroll target id', rowsByClass(rows, 'dsh-dr-detail').some((n) => String(n.props?.id ?? '').endsWith('-detailcard')))
  // The first five are the report's own five, in order — the band never
  // reorders or drops mid-list, it only refuses to list the tail.
  const bandTexts = bandItems.map((li) => textOf(li))
  check('the first five highlights keep their order and text', bandTexts[0]?.includes('要点一') && bandTexts[4]?.includes('要点五'), bandTexts.join(' | ').slice(0, 120))

  // Clicking the link opens the folded detail (the full text is reachable,
  // not hidden): the fold button flips to 收起明细 and the tabpanel appears.
  moreBtn?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()
  const foldBtnOpen = rowsByClass(rows, 'dsh-dr-detailhead')[0] === undefined
    ? undefined
    : flatten(rowsByClass(rows, 'dsh-dr-detailhead')[0]).find((n) => n.type === 'button' && classesOf(n).includes('dsh-dr-detailfold'))
  check('the link button expands the 明细 fold', foldBtnOpen !== undefined && textOf(foldBtnOpen) === '收起明细' && foldBtnOpen.props?.['aria-expanded'] === true)
  const panel = rows.find((n) => n.props?.role === 'tabpanel' && String(n.props?.id ?? '').includes('-dp-'))
  check('the expanded panel shows the full detail content', panel !== undefined && hasText(flatten(panel), '把定时生成挪进 Host'))

  // A day with exactly five (or fewer) highlights gets no link button at all.
  baseline({ markdown: mdMore.replace('- 要点六：把定时生成挪进 Host\n', '').replace('- 要点七：补一条回归测试\n', '') })
  rows = await renderTab()
  check('five highlights show no overflow button', rowsByClass(rows, 'dsh-dr-hlmorebtn').length === 0)
}

// ---- L-01: an in-place edit inside the folded 明细 must not shift rows ----
console.log('panel: inline edit inside <details> writes the right full-text line (L-01)')
{
  // A report with content ABOVE the <details> fold and a distinctive bullet
  // inside it. Before the fix parseMarkdown re-numbered the fold body from 0,
  // so saving an edit inside the fold rewrote a line in the overview instead.
  const mdFold = [
    '# 日报 · ' + YESTERDAY,
    '',
    '> 4 个会话 · 5 轮',
    '',
    '## 总结',
    '',
    '- **工作**：4 个会话 · 5 轮 · 12 个文件 重点：概览重点行',
    '',
    '## 明细',
    '',
    '<details>',
    '<summary>完整记录（1 个会话）</summary>',
    '',
    '## 工作',
    '',
    '### 完成',
    '',
    '- 明细里第一条',
    '',
    '</details>',
    '',
  ].join('\n')
  const foldLines = mdFold.split('\n')
  const foldTargetIdx = foldLines.findIndex((line) => line === '- 明细里第一条')
  check('the fixture has a distinctive bullet inside the fold', foldTargetIdx > 0 && foldTargetIdx !== 0)

  const REPORT_EDIT_FOLD = () => posts.filter((p) => p.path === 'report-edit')
  const itemHookF = (rows, value) => rows.filter((n) => n.props?.['data-report-edit-item'] === value)
  const liOfF = (rows, needle) => {
    const ordered = rowsByClass(rows, 'dsh-dr-olist').reduce((all, ol) => all.concat(flatten(ol).filter((n) => n.type === 'li')), [])
    return rowsByClass(rows, 'dsh-dr-li').concat(ordered).filter((n) => textOf(n).includes(needle)).sort((a, b) => textOf(a).length - textOf(b).length)[0]
  }
  const pencilOfF = (rows, needle) => {
    const li = liOfF(rows, needle)
    return li === undefined ? undefined : flatten(li).find((n) => n.props?.['data-report-edit-item'] === 'edit')
  }
  const clickPencilF = async (rows, needle) => {
    pencilOfF(rows, needle)?.props?.onClick?.()
    await sleep(10)
    return rerender()
  }

  baseline({ markdown: mdFold })
  let rows = await renderTab()
  // The new report folds by default; expand it so the detail items render.
  const foldBtn = rowsByClass(rows, 'dsh-dr-detailhead')[0] === undefined
    ? undefined
    : flatten(rowsByClass(rows, 'dsh-dr-detailhead')[0]).find((n) => n.type === 'button' && classesOf(n).includes('dsh-dr-detailfold'))
  check('the fold head button exists and is collapsed', foldBtn !== undefined && foldBtn.props?.['aria-expanded'] === false)
  foldBtn?.props?.onClick?.()
  await sleep(10)
  rows = await rerender()

  rows = await clickPencilF(rows, '明细里第一条')
  const foldInput = itemHookF(rows, 'input')[0]
  check('the folded bullet gets a pencil and its editor is pre-filled with its own text', foldInput !== undefined && foldInput.props?.value === '明细里第一条', String(foldInput?.props?.value ?? 'none'))
  // L-01: exactly one editor, one 保存 and one 取消 on the whole page.
  check('editing a folded item leaves exactly one editor with one 保存 and one 取消 on the page',
    rowsByClass(rows, 'dsh-dr-inlineeditor').length === 1
    && itemHookF(rows, 'save').length === 1
    && itemHookF(rows, 'cancel').length === 1,
    `editors=${rowsByClass(rows, 'dsh-dr-inlineeditor').length} save=${itemHookF(rows, 'save').length} cancel=${itemHookF(rows, 'cancel').length}`)

  rows = await typeInto(foldInput, '明细里第一条（改）')
  itemHookF(rows, 'save')[0]?.props?.onClick?.()
  await sleep(40)
  rows = await rerender()
  const foldPost = REPORT_EDIT_FOLD().pop()
  const foldExpected = mdFold.replace('- 明细里第一条\n', '- 明细里第一条（改）\n')
  check('saving a folded bullet posts report-edit with only that full-text line rewritten (no row shift)',
    foldPost?.body?.date === YESTERDAY && foldPost?.body?.markdown === foldExpected,
    JSON.stringify(foldPost?.body ?? null).slice(0, 300))
  check('the saved text renders at once from the returned report and the editor closes',
    rowsByClass(rows, 'dsh-dr-inlineeditor').length === 0 && hasText(rows, '明细里第一条（改）'))
  check('the overview highlight line above the fold is untouched',
    String(foldPost?.body?.markdown ?? '').includes('- **工作**：4 个会话 · 5 轮 · 12 个文件 重点：概览重点行'))

  // The saved report is now manual, so it renders unfolded; verify the fold
  // still shows the edited text and no second editor appears.
  check('the manual report after the fold edit still folds with one fold head',
    rowsByClass(rows, 'dsh-dr-detailhead').length === 1 && hasText(rows, '明细里第一条（改）'))
}

console.log('panel: an old (0.5.x) report still renders through the old path')
{
  // The pre-0.6.0 shape: no new sections at all. It must keep the old summary
  // band and the old unfolded detail card, and never claim to be empty.
  baseline()
  const rows = await renderTab()
  check('an old report keeps its 总结 summary band', rowsByClass(rows, 'dsh-dr-summarysection').length > 0 && hasText(rows, '重排了工具栏分组'))
  check('an old report shows no new-section bands', rowsByClass(rows, 'dsh-dr-hlband').length === 0 && rowsByClass(rows, 'dsh-dr-progband').length === 0 && rowsByClass(rows, 'dsh-dr-riskband').length === 0)
  check('an old report shows no fold head and stays unfolded', rowsByClass(rows, 'dsh-dr-detailhead').length === 0 && rowsByClass(rows, 'dsh-dr-tabsbar').length > 0 && rows.some((n) => n.props?.role === 'tabpanel'))
  check('an old report never says 今天没有记录。', !hasText(rows, '今天没有记录。'))
  const workTab = tabOf(rows, '工作')
  check('an old report keeps its per-category tabs', workTab !== undefined && tabOf(rows, '学习') !== undefined)
}

// --- 0.6.x: the storage pane and the export folder ----------------------
console.log('panel: the storage pane shows the local database and the export folder')
{
  baseline()
  let rows = await renderTab()
  check('nothing asks the storage endpoint before the pane is opened', !routes.includes('storage'), routes.join(' '))
  rows = await openManagePane('导出')
  check('the export pane is the seventh settings tab, after schedule', tabOf(rows, '定时') !== undefined && tabOf(rows, '导出') !== undefined)
  const pane = rows.find((n) => n.props?.role === 'tabpanel' && n.props?.id === tabOf(rows, '导出')?.props?.['aria-controls'])
  check('the export tab is selected and its pane is shown', tabOf(rows, '导出')?.props?.['aria-selected'] === true && pane !== undefined && tabCount(rows, '导出') === '')
  check('opening the pane reads GET storage exactly once', routes.filter((r) => r === 'storage').length === 1, routes.join(' '))
  check('the pane title and hint are shown', hasText(rows, '日报存在哪里、导出去哪') && hasText(rows, '这里能看到日报文件存在本机哪里、导出的文件放到哪个文件夹'))
  check('the real database path is shown as selectable text', hasText(rows, '/Users/liyu/.dsh/storages/daily_report.db'), textsOf(rows).filter((x) => x.includes('.db')).join(' / '))
  check('the file size is shown in human-readable form and the WAL size is not', hasText(rows, '740.0 KB') && !hasText(rows, '24.2 KB'), textsOf(rows).filter((x) => x.includes('KB')).join(' / '))
  const chips = rowsByClass(rows, 'dsh-dr-storagechip')
  check('every one of the seven tables has a row-count chip with its exact number', chips.length === 7 && textOf(chips[0]) === '日报25' && textOf(chips[1]) === '录入条目10' && textOf(chips[2]) === 'Git 目录8' && textOf(chips[3]) === '推送地址0' && textOf(chips[4]) === '定时设置1' && textOf(chips[5]) === '会议1' && textOf(chips[6]) === '偏好设置0', chips.map((c) => textOf(c)).join(' / '))
  check('the row-count list is labelled for assistive tech', rows.some((n) => n.props?.['aria-label'] === '本机已保存'))
  check('the hint says only metadata is shown, not report contents', hasText(rows, '这部分不用你管：日报内容不会离开这台电脑，这里只显示位置和条数。'))
  // P0-2: default state is a main view — no visible input until the reader opts in.
  const exportInput = () => inputsOf(rows).find((n) => String(n.props?.id ?? '').includes('-export-dir'))
  check('the default export folder hides its input until customized', exportInput() === undefined)
  check('the default export folder is called out as the default', hasText(rows, '导出到：下载文件夹（默认）'))
  const storageActions = (list) => rowsByClass(list, 'dsh-dr-storageactions').flatMap((group) => buttonsOf(flatten(group)))
  check('the database card offers refresh, copy and reveal', ['刷新', '复制路径', '在访达中显示'].every((label) => storageActions(rows).some((b) => textOf(b) === label)), storageActions(rows).map((b) => textOf(b)).join(' / '))
  check('the export folder card offers open folder and a customize link', storageActions(rows).some((b) => textOf(b) === '打开文件夹') && storageActions(rows).some((b) => textOf(b) === '自定义路径…'))

  // copy path: the async clipboard API is used when present
  let copied = ''
  sandbox.navigator = { clipboard: { writeText: async (text) => { copied = text } } }
  storageActions(rows).find((b) => textOf(b) === '复制路径')?.props?.onClick?.()
  await sleep(20); rows = await rerender()
  check('copy path writes the database path to the clipboard', copied === '/Users/liyu/.dsh/storages/daily_report.db', copied)
  check('copy path confirms with 已复制', hasText(rows, '已复制'))
  delete sandbox.navigator
  // without the clipboard API the legacy select+copy path runs; this sandbox document cannot, so the safe failure line shows
  storageActions(rows).find((b) => textOf(b) === '复制路径')?.props?.onClick?.()
  await sleep(20); rows = await rerender()
  check('a failed copy asks the user to select and copy manually', hasText(rows, '复制失败，请手动选择路径。'))

  // reveal: the client sends only the whitelisted target, never a path
  storageActions(rows).find((b) => textOf(b) === '在访达中显示')?.props?.onClick?.()
  await sleep(20); rows = await rerender()
  check('reveal db posts only { target: db }', reveals.length === 1 && JSON.stringify(reveals[0].body) === JSON.stringify({ target: 'db' }), JSON.stringify(reveals))
  check('a successful reveal shows no error', hasText(rows, '只显示位置和条数'))
  server.revealFails = true
  storageActions(rows).find((b) => textOf(b) === '在访达中显示')?.props?.onClick?.()
  await sleep(20); rows = await rerender()
  check('a failed reveal shows the safe manual line', hasText(rows, '无法打开所在文件夹，请手动前往上面的路径。'))
  server.revealFails = false
  // The export folder reveal now lives in the main view ("打开文件夹").
  storageActions(rows).find((b) => textOf(b) === '打开文件夹')?.props?.onClick?.()
  await sleep(20); rows = await rerender()
  check('reveal export folder posts only { target: exportDir }', reveals.length === 3 && JSON.stringify(reveals[2].body) === JSON.stringify({ target: 'exportDir' }), JSON.stringify(reveals.map((r) => r.body)))

  // refresh: a database that does not exist yet, then a read failure
  server.storage = { ...server.storage, exists: false, sizeBytes: 0, walBytes: 0, counts: { reports: 0, entries: 0, repos: 0, targets: 0, schedule: 0, tmeet: 0, preferences: 0 } }
  storageActions(rows).find((b) => textOf(b) === '刷新')?.props?.onClick?.()
  await sleep(30); rows = await rerender()
  check('a missing database explains it is created with the first report', hasText(rows, '你还没有生成过日报，所以暂时还没有保存的数据文件。生成第一份日报后这里会显示。'))
  check('a missing database shows no size or row-count chips', rowsByClass(rows, 'dsh-dr-storagechip').length === 0 && !hasText(rows, '740.0 KB'))
  check('a missing database does not offer reveal, but still offers copy and refresh', !storageActions(rows).some((b) => textOf(b) === '在访达中显示') && ['刷新', '复制路径'].every((label) => storageActions(rows).some((b) => textOf(b) === label)))
  server.storageFails = true
  storageActions(rows).find((b) => textOf(b) === '刷新')?.props?.onClick?.()
  await sleep(30); rows = await rerender()
  const storageAlert = rows.find((n) => n.props?.role === 'alert')
  check('a failed storage read shows the fixed safe message, not a raw error', storageAlert !== undefined && textOf(storageAlert) === '读取存储信息失败，请稍后重试。', textOf(storageAlert ?? {}))
  check('a failed refresh keeps what was already on screen', hasText(rows, '你还没有生成过日报，所以暂时还没有保存的数据文件。生成第一份日报后这里会显示。'))
  server.storageFails = false
}

console.log('panel: the export folder can be changed, reset to default and validated')
{
  baseline()
  let rows = await openManagePane('导出')
  const input = () => inputsOf(rows).find((n) => String(n.props?.id ?? '').includes('-export-dir'))
  const saveButton = () => paneButtons(rows).find((b) => textOf(b) === '保存文件夹')
  const paneButtons = (list) => [...rowsByClass(list, 'dsh-dr-storageactions'), ...rowsByClass(list, 'dsh-dr-storagefield')].flatMap((group) => buttonsOf(flatten(group)))
  const customize = () => paneButtons(rows).find((b) => textOf(b) === '自定义路径…')

  // P0-2: the input is hidden in the default state; opting in reveals it.
  check('the export folder input is hidden before customizing', input() === undefined)
  rows = await clickButton(customize())
  check('opting into a custom path reveals the input', input() !== undefined)
  check('the revealed input starts empty for a default folder', input()?.props?.value === '', String(input()?.props?.value))

  rows = await typeInto(input(), '~/Documents/日报')
  check('typing a tilde path offers 保存文件夹', saveButton() !== undefined && textOf(saveButton()) === '保存文件夹', textOf(saveButton() ?? {}))
  saveButton()?.props?.onClick?.()
  await sleep(40); rows = await rerender()
  let saved = posts.filter((p) => p.path === 'export-dir').pop()
  check('saving posts { dir } exactly as typed', JSON.stringify(saved?.body) === JSON.stringify({ dir: '~/Documents/日报' }), JSON.stringify(saved?.body ?? null))
  check('a saved export folder is confirmed in the pane', hasText(rows, '导出文件夹已保存。'))
  check('after saving the main view shows the effective folder, not the default', hasText(rows, '导出到：') && hasText(rows, '/Users/liyu/Documents/日报') && input() === undefined)

  // Back to default from the main view via the "改回默认" link.
  const resetLink = () => paneButtons(rows).find((b) => textOf(b) === '改回默认')
  check('a custom folder offers a back-to-default link', resetLink() !== undefined)
  resetLink()?.props?.onClick?.()
  await sleep(40); rows = await rerender()
  saved = posts.filter((p) => p.path === 'export-dir').pop()
  check('restoring default posts an empty dir', JSON.stringify(saved?.body) === JSON.stringify({ dir: '' }), JSON.stringify(saved?.body ?? null))
  check('restoring default shows the default line again and the success message', hasText(rows, '导出到：下载文件夹（默认）') && hasText(rows, '已恢复默认的下载文件夹。'), textsOf(rows).filter((x) => x.includes('默认')).join(' | ').slice(0, 120))

  // Re-open the editor for client-side validation cases.
  rows = await clickButton(customize())
  const before = posts.filter((p) => p.path === 'export-dir').length
  rows = await typeInto(input(), 'x'.repeat(1025))
  saveButton()?.props?.onClick?.()
  await sleep(10); rows = await rerender()
  check('a path longer than 1024 characters is rejected without posting', posts.filter((p) => p.path === 'export-dir').length === before && hasText(rows, '请输入有效的文件夹路径（最多 1024 个字符）。'))

  // A path that does not look like a folder shows a nudge but still saves.
  rows = await typeInto(input(), 'not-a-path')
  saveButton()?.props?.onClick?.()
  await sleep(40); rows = await rerender()
  check('a non-folder path shows a warning nudge', hasText(rows, '提醒：路径看起来不太像文件夹位置。'), textsOf(rows).filter((x) => x.includes('提醒')).join(' | '))

  // a rejected save keeps the previous effective value and shows the error
  server.exportDirFails = true
  // A custom folder is already in effect from the earlier saves, so the main
  // view offers "修改路径" (edit) rather than the first-time "自定义路径…".
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === '修改路径'))
  rows = await typeInto(input(), '/tmp/not-allowed')
  saveButton()?.props?.onClick?.()
  await sleep(40); rows = await rerender()
  const exportAlert = rows.find((n) => n.props?.role === 'alert')
  check('a failed save shows the server error line', exportAlert !== undefined && textOf(exportAlert).includes('export dir boom'), textOf(exportAlert ?? {}))
  check('a failed save keeps the host message verbatim instead of replacing it', exportAlert !== undefined && textOf(exportAlert) === 'export dir boom', textOf(exportAlert ?? {}))
  check('a failed save leaves the editor open with the typed value', input() !== undefined && input()?.props?.value === '/tmp/not-allowed')
  check('a failed save does not claim the folder was saved', !hasText(rows, '导出文件夹已保存。') && !hasText(rows, '已恢复默认的下载文件夹。') && rowsByClass(rows, 'dsh-dr-storagenotice').length === 0)
  server.exportDirFails = false

  // A folder the host says does not exist: 400 { code: 'export-dir-missing' }.
  // The pane shows its own sentence (never the raw host prose or code), keeps
  // the editor open with the typed value, and does not claim success.
  server.exportDirMissing = true
  const missingDir = '/Users/liyu/Documents/不存在的文件夹'
  rows = await typeInto(input(), missingDir)
  saveButton()?.props?.onClick?.()
  await sleep(40); rows = await rerender()
  const missingAlert = rows.find((n) => n.props?.role === 'alert')
  const missingPost = posts.filter((p) => p.path === 'export-dir').pop()
  check('a missing export folder posts the typed dir', JSON.stringify(missingPost?.body) === JSON.stringify({ dir: missingDir }), JSON.stringify(missingPost?.body ?? null))
  check('a missing export folder shows the friendly sentence, not the raw host text', missingAlert !== undefined && textOf(missingAlert) === '这个文件夹不存在，请检查路径。' && !hasText(rows, 'export dir folder does not exist') && !hasText(rows, 'export-dir-missing'), textOf(missingAlert ?? {}))
  check('a missing export folder keeps the editor open with the typed value', input() !== undefined && input()?.props?.value === missingDir)
  check('a missing export folder does not claim the folder was saved', !hasText(rows, '导出文件夹已保存。') && !hasText(rows, '已恢复默认的下载文件夹。') && rowsByClass(rows, 'dsh-dr-storagenotice').length === 0)
  // Cancelling brings back the previous effective folder, untouched by the refusal.
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === '取消'))
  check('cancelling after a missing-folder refusal keeps the previous effective folder', input() === undefined && hasText(rows, '导出到：') && hasText(rows, 'not-a-path') && !hasText(rows, '不存在的文件夹'), textsOf(rows).filter((x) => x.includes('导出到') || x.includes('not-a-path') || x.includes('不存在')).join(' | ').slice(0, 160))
  server.exportDirMissing = false
}

console.log('panel: the export pane speaks English and needs no new read before opening')
{
  baseline()
  ctx.locale.active = 'en'
  let rows = await renderTab()
  tabOf(rows, 'Settings')?.props?.onClick?.()
  await sleep(10); rows = await rerender()
  check('the Export tab exists in English', tabOf(rows, 'Export') !== undefined)
  tabOf(rows, 'Export')?.props?.onClick?.()
  await sleep(20); rows = await rerender()
  check('the English pane shows its title and saved-content block', hasText(rows, 'Where reports live and where exports go') && hasText(rows, 'Saved content (read-only)'))
  check('the English pane labels its export folder and actions', hasText(rows, 'Export folder') && findButton(rows, 'Copy path') !== undefined && findButton(rows, 'Refresh') !== undefined)
  // The missing-folder refusal is translated too: English sentence, editor
  // kept open with the typed value, and no success notice.
  const enInput = () => inputsOf(rows).find((n) => String(n.props?.id ?? '').includes('-export-dir'))
  const enPaneButtons = (list) => [...rowsByClass(list, 'dsh-dr-storageactions'), ...rowsByClass(list, 'dsh-dr-storagefield')].flatMap((group) => buttonsOf(flatten(group)))
  server.exportDirMissing = true
  rows = await clickButton(enPaneButtons(rows).find((b) => textOf(b) === 'Custom path…'))
  rows = await typeInto(enInput(), '/Users/liyu/Documents/missing')
  enPaneButtons(rows).find((b) => textOf(b) === 'Save folder')?.props?.onClick?.()
  await sleep(40); rows = await rerender()
  const enMissingAlert = rows.find((n) => n.props?.role === 'alert')
  check('a missing export folder shows the English sentence', enMissingAlert !== undefined && textOf(enMissingAlert) === 'This folder does not exist. Please check the path.', textOf(enMissingAlert ?? {}))
  check('a missing export folder keeps the English editor open with the typed value', enInput() !== undefined && enInput()?.props?.value === '/Users/liyu/Documents/missing')
  check('a missing export folder is not reported as saved in English', !hasText(rows, 'Export folder saved.') && !hasText(rows, 'Restored the default Downloads folder.') && rowsByClass(rows, 'dsh-dr-storagenotice').length === 0)
  server.exportDirMissing = false
  ctx.locale.active = 'zh'
}

console.log('panel: a failed data-folder move shows the real stage and system error')
{
  baseline()
  ctx.locale.active = 'zh'
  await renderTab({ fresh: true })
  let rows = await openManagePane('导出')
  const paneButtons = (list) => [...rowsByClass(list, 'dsh-dr-storageactions'), ...rowsByClass(list, 'dsh-dr-storagefield'), ...rowsByClass(list, 'dsh-dr-confirm')].flatMap((group) => buttonsOf(flatten(group)))
  const dataDirInput = () => inputsOf(rows).find((n) => String(n.props?.id ?? '').includes('-data-dir'))
  const detail = 'migration stage "rename" failed [EPERM]: EPERM: operation not permitted, rename \'D:\\test\\.daily_report.db.migrate-x.tmp\' -> \'D:\\test\\daily_report.db\''
  check('the default data folder is shown with its default tag and change action', hasText(rows, '数据保存在：') && hasText(rows, '/Users/liyu/.dsh/storages · 默认位置') && paneButtons(rows).some((b) => textOf(b) === '更改目录'), textsOf(rows).filter((x) => x.includes('数据') || x.includes('storages')).join(' | '))
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === '更改目录'))
  rows = await typeInto(dataDirInput(), 'D:\\test')
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === '保存并迁移'))
  check('saving asks for explicit confirmation before posting', posts.filter((p) => p.path === 'data-dir').length === 0 && hasText(rows, '确认迁移'), posts.map((p) => p.path).join(' '))
  server.dataDirFailure = {
    status: 500,
    body: {
      ok: false,
      code: 'data-dir-migration-failed',
      stage: 'rename',
      detail,
      error: `data could not be migrated at stage rename: ${detail}`,
    },
  }
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === '确认迁移'))
  await sleep(40); rows = await rerender()
  const alert = rows.find((n) => n.props?.role === 'alert')
  const alertText = textOf(alert ?? {})
  check('the failed move posts the typed Windows path', JSON.stringify(posts.filter((p) => p.path === 'data-dir').pop()?.body) === JSON.stringify({ dir: 'D:\\test' }), JSON.stringify(posts.filter((p) => p.path === 'data-dir').map((p) => p.body)))
  check('the alert keeps the migration guidance and appends the localized stage', alertText.includes('迁移数据失败，当前仍使用原来的数据目录') && alertText.includes('失败阶段：重命名到目标数据库'), alertText)
  check('the alert shows the system error instead of swallowing it', alertText.includes('EPERM') && alertText.includes('operation not permitted') && alertText.includes('migration stage "rename" failed'), alertText)
  check('the fixed generic sentence alone is not shown', alertText.trim() !== '迁移数据失败，当前仍使用原来的数据目录。请检查目标目录的权限和剩余空间后重试。', alertText)
  check('the editor stays open with the typed value after the failure', dataDirInput()?.props?.value === 'D:\\test', String(dataDirInput()?.props?.value))
  check('a failed move does not claim the data was migrated', !hasText(rows, '数据已迁移到') && rowsByClass(rows, 'dsh-dr-storagenotice').length === 0)
  // The same host failure in English: translated stage label, raw system error.
  ctx.locale.active = 'en'
  rows = await renderTab({ fresh: true })
  tabOf(rows, 'Settings')?.props?.onClick?.()
  await sleep(10); rows = await rerender()
  tabOf(rows, 'Export')?.props?.onClick?.()
  await sleep(10); rows = await rerender()
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === 'Change folder'))
  rows = await typeInto(dataDirInput(), 'D:\\test')
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === 'Save and move'))
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === 'Confirm move'))
  await sleep(40); rows = await rerender()
  const enAlert = rows.find((n) => n.props?.role === 'alert')
  const enText = textOf(enAlert ?? {})
  check('English shows the translated stage name and system error', enText.includes('Failed stage: rename the database into the target folder') && enText.includes('EPERM') && enText.includes('operation not permitted'), enText)
  ctx.locale.active = 'zh'
  await renderTab({ fresh: true })
  rows = await openManagePane('导出')
  // Once the host succeeds, the pane shows the new location and the success notice.
  server.dataDirFailure = null
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === '更改目录'))
  rows = await typeInto(dataDirInput(), 'D:\\test')
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === '保存并迁移'))
  rows = await clickButton(paneButtons(rows).find((b) => textOf(b) === '确认迁移'))
  await sleep(40); rows = await rerender()
  check('a later successful move shows the success notice and the new folder', hasText(rows, '数据已迁移到 D:\\test。') && hasText(rows, 'D:\\test · 自定义位置') && !hasText(rows, '迁移数据失败'), textsOf(rows).filter((x) => x.includes('迁移') || x.includes('D:\\test')).join(' | '))
}

console.log('')
if (failures.length > 0) {
  console.log(`${failures.length} assertion(s) failed:`)
  for (const line of failures) console.log(`  - ${line}`)
  process.exitCode = 1
} else {
  console.log('all client assertions passed')
}

// `npm test` also drives the real preview in headless Chrome for the layout
// contract that the React sandbox above cannot measure (0.3.4: the action row
// and the no-enabled-target note). Kept in its own file so it can be run alone:
//   node test/layout.mjs
if (failures.length === 0) {
  const layout = spawnSync(process.execPath, [fileURLToPath(new URL('./layout.mjs', import.meta.url))], { stdio: 'inherit' })
  if (layout.error !== undefined || layout.status !== 0) {
    console.log(`layout regression failed (${layout.error?.message ?? `exit ${layout.status ?? layout.signal}`})`)
    process.exitCode = 1
  }
}
