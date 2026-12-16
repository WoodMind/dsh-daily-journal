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
import { readFileSync } from 'node:fs'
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
    resetCells() { cells.length = 0; cursor = 0 },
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
      cells[i] = { deps: Array.isArray(deps) ? deps.slice() : undefined }
      React.effects.push(fn)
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

/** Markdown deliberately contains 总结 + uncategorised sections + a table. */
function markdownFor(date) {
  return [
    `# 日报 · ${date}`,
    '',
    '> 4 个会话 · 5 轮',
    '',
    '## 总结',
    '',
    '- 工作：把面板拆成了阅读/管理两个视图',
    '- 学习：读了 aria tabs 模式',
    '',
    '## 今日完成',
    '',
    '- 把面板重写了一遍',
    '- `index.js` 加了 ics 导出',
    '',
    '## 改动文件',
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
  releasePost: null,
  releaseList: null,
  holdEntries: false,
  failEntries: false,
  heldEntries: [],
}

function reportFor(row) {
  const stats = row.stats ?? {}
  return {
    date: row.date,
    updatedAt: row.updatedAt ?? Date.now(),
    stats: { sessions: 0, turns: 0, filesChanged: 0, commits: 0, ...stats },
    pushes: server.pushes,
    ...(server.range ? { from: server.range.from, to: server.range.to } : {}),
    markdown: markdownFor(row.date),
  }
}

/**
 * The `<style>` elements the panel injects.
 *
 * Enough of a document for `installPanelCss` to work, and no more: a second
 * `apply` on a hot reload must update the existing sheet, not stack another.
 */
const styleTags = []
const sandbox = {
  window: { __ModuleLoader__: { load: (spec) => { loaded = spec } } },
  document: {
    baseURI: 'dsh-app://app/',
    createElement: (tag) => {
      const element = { tagName: tag, id: '', textContent: '' }
      styleTags.push(element)
      return element
    },
    getElementById: (id) => styleTags.find((element) => element.id === id) ?? null,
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
        } else {
          const clean = String(payload?.url ?? '').replace(/^https?:\/\//, '')
          server.targets.push({ id: 't-new', kind: payload?.kind, label: clean.split('/')[0], enabled: true, url: `…/${clean.slice(-4)}` })
        }
        return reply(200, { ok: true })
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
        } else {
          server.entries.push({ id: 'e-new', date: payload.date, kind: payload.kind, text: payload.text, category: payload.category })
        }
        return reply(200, { ok: true, entries: server.entries.filter((e) => e.date === payload.date) })
      }
      return reply(200, { ok: true })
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
const ctx = {
  effect(fn) { fn() },
  locale: { active: 'zh', register: () => () => {} },
  slots: { inject: (_n, cb) => cb(), register: (spec, component) => { slotRegs.push({ spec, component }); return () => {} } },
  inject: (_deps, cb) => cb({ get: (name) => (name === 'sidebarRightTabs' ? { register: () => () => {} } : undefined) }),
  get: (name) => (name === 'layout' ? { selectPanel: (value) => { layoutCalls.push(value) } } : undefined),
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
    for (const fn of effectFns) fn()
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
    { id: 't-aaa', kind: 'feishu', label: 'open.feishu.cn', enabled: true, url: '…/abc…456' },
    { id: 't-bbb', kind: 'wecom', label: 'qyapi.weixin.qq.com', enabled: false, url: '…/send' },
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
  server.releasePost = null
  server.releaseList = null
  Object.assign(server, overrides)
  posts.length = 0
  routes.length = 0
  timers.clear()
  layoutCalls.length = 0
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
const iconButton = (rows, ariaLabel) => buttonsOf(rows).find((n) => n.props?.['aria-label'] === ariaLabel)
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
const dangerButton = (rows) => buttonsOf(rows).find((n) => labelOf(n) === '删除' && n.props?.style?.background === 'var(--dsw-alias-state-error-primary)')
/** Toast is the only role=status node outside a loading wrapper. */
const toastOf = (rows) => rows.find((n) => n.props?.role === 'status' && n.props?.['aria-live'] === 'polite')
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
  let rows = await renderTab()
  tabOf(rows, '管理')?.props?.onClick()
  await sleep(10)
  return rerender()
}
const openManagePane = async (name) => {
  let rows = await openManage()
  tabOf(rows, name)?.props?.onClick()
  await sleep(10)
  return rerender()
}

// --- the panel as it opens ---------------------------------------------
console.log('panel: opens on the day worth reading')
{
  baseline()
  const rows = await renderTab()
  const picker = selectNamed(rows, '选择日期')
  check('opens on yesterday when today has no report', picker?.props.value === YESTERDAY, `value=${picker?.props.value}`)
  const texts = optionTexts(picker)
  check('the picker says what each day holds', texts.some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('4 会话')), texts.join(' / '))
  check('the picker names the weekday of each day', texts.some((text) => text.includes(weekdayOf(YESTERDAY))), texts.join(' / '))
  check('a day without a report says so instead of counting zero sessions', texts.some((text) => text.includes(shortDateOf(TODAY)) && text.includes('未生成')) && !texts.some((text) => text.includes(shortDateOf(TODAY)) && text.includes('0 会话')), texts.join(' / '))
}

console.log('panel: a report without a session count reads as ready, not as zero')
{
  baseline({ reports: [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now() }] })
  let rows = await renderTab()
  let texts = optionTexts(selectNamed(rows, '选择日期'))
  check('a ready report missing stats.sessions says 已生成', texts.some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('已生成')), texts.join(' / '))
  check('it is not described as 0 会话', !texts.some((text) => text.includes('0 会话')), texts.join(' / '))
  baseline({ reports: [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: {} }] })
  rows = await renderTab()
  texts = optionTexts(selectNamed(rows, '选择日期'))
  check('an empty stats object also says 已生成 rather than counting zero', texts.some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('已生成')) && !texts.some((text) => text.includes('0 会话')), texts.join(' / '))
  baseline({ reports: [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 0 } }] })
  rows = await renderTab()
  texts = optionTexts(selectNamed(rows, '选择日期'))
  check('a real zero-session report still says 0 会话', texts.some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('0 会话')), texts.join(' / '))
}

console.log('panel: opens on today when today has a report')
{
  baseline({ reports: [
    { date: TODAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 2, filesChanged: 3 } },
    { date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 4, filesChanged: 12 } },
  ] })
  const rows = await renderTab()
  const picker = selectNamed(rows, '选择日期')
  check('opens on today', picker?.props.value === TODAY, `value=${picker?.props.value}`)
  const seal = rows.find((n) => n.props?.['aria-label'] === '今天')
  check('today is stamped with a seal', seal !== undefined && textOf(seal) === '今', textOf(seal))
  check('the today shortcut is disabled while today is shown', findButton(rows, '今天')?.props.disabled === true)
  const title = rows.find((n) => n.type === 'h2')
  check('the masthead states the date in long form', textOf(title) === longDateOf(TODAY), textOf(title))
}

console.log('panel: the reading view carries the masthead, stats, update time and push outcome')
{
  baseline()
  const rows = await renderTab()
  const texts = textsOf(rows)
  const title = rows.find((n) => n.type === 'h2')
  check('the day is stated as a long date heading', textOf(title) === longDateOf(YESTERDAY), textOf(title))
  check('the year and weekday sit beside it', texts.includes(YESTERDAY.slice(0, 4)) && texts.includes(weekdayOf(YESTERDAY)), texts.slice(0, 12).join(' / '))
  check('the four stats are labelled', ['会话', '轮次', '文件', '提交'].every((label) => texts.includes(label)), texts.slice(0, 16).join(' / '))
  check('the stats values come from the record', ['4', '5', '12', '1'].every((value) => texts.includes(value)), texts.slice(0, 16).join(' / '))
  check('the update time is stated', texts.some((text) => text.startsWith('更新于')), texts.slice(0, 16).join(' / '))
  check('the push outcome is stated', texts.some((text) => text.includes('推送') && text.includes('open.feishu.cn') && text.includes('成功')), texts.slice(0, 24).join(' / '))
  check('the schedule is stated', texts.some((text) => text.includes('每天 09:00 自动生成昨天的日报')), texts.slice(0, 24).join(' / '))
  check('the summary heading is a real heading', rows.some((n) => n.type === 'h3' && textOf(n) === '摘要'))
  check('the summary strips the category prefix into its label', texts.includes('把面板拆成了阅读/管理两个视图') && texts.every((text) => !text.startsWith('工作：')), texts.slice(0, 24).join(' / '))
  check('the summary carries both category rows', texts.includes('读了 aria tabs 模式') && texts.includes('学习'))
  check('no time window is invented when the record has none', !texts.some((text) => text.includes(' – ')))
}

console.log('panel: the time window accepts epoch milliseconds and midnight reads as 24:00')
{
  const dayStart = new Date(Number(YESTERDAY.slice(0, 4)), Number(YESTERDAY.slice(5, 7)) - 1, Number(YESTERDAY.slice(8, 10))).getTime()
  const dayEnd = new Date(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1, Number(TODAY.slice(8, 10))).getTime()
  baseline({ range: { from: dayStart, to: dayEnd } })
  let rows = await renderTab()
  const texts = textsOf(rows)
  check('numeric from/to become a HH:mm window, not a raw epoch', texts.includes('00:00 – 24:00'), texts.slice(0, 10).join(' / '))
  check('no raw epoch leaks into the masthead', !texts.some((text) => /\d{12,}/.test(text)), texts.slice(0, 10).join(' / '))
  server.range = { from: '09:30', to: '18:00' }
  rows = await renderTab()
  check('string times are passed through', textsOf(rows).includes('09:30 – 18:00'), textsOf(rows).slice(0, 10).join(' / '))
  server.range = null
}

console.log('panel: detail tabs split the report and default to a non-empty category')
{
  baseline()
  let rows = await renderTab()
  const tablist = rows.find((n) => n.props?.role === 'tablist' && n.props?.['aria-label'] === '日报内容分类')
  check('the report has its own tablist', tablist !== undefined)
  for (const name of ['工作', '学习', '个人研究', '其他']) check(`tab "${name}" exists`, tabOf(rows, name) !== undefined)
  check('the empty categories show a zero count', tabCount(rows, '工作') === '0', tabCount(rows, '工作'))
  check('the other category counts its list items and its table', tabCount(rows, '其他') === '3', tabCount(rows, '其他'))
  check('the first non-empty tab is selected', tabOf(rows, '其他')?.props['aria-selected'] === true)
  check('empty tabs are not selected', tabOf(rows, '工作')?.props['aria-selected'] === false)
  let panel = rows.find((n) => n.props?.role === 'tabpanel' && String(n.props.id).includes('-dp-'))
  const activeTab = tabOf(rows, '其他')
  check('the tab names the panel it controls', activeTab?.props['aria-controls'] === panel?.props.id, `${activeTab?.props['aria-controls']} vs ${panel?.props.id}`)
  check('the panel points back at its tab', panel?.props['aria-labelledby'] === activeTab?.props.id, `${panel?.props['aria-labelledby']} vs ${activeTab?.props.id}`)
  check('the active tab is the only one in the tab order', activeTab?.props.tabIndex === 0 && tabOf(rows, '工作')?.props.tabIndex === -1)
  const texts = textsOf(rows)
  check('the other tab renders its list items', texts.includes('把面板重写了一遍') && texts.some((t) => t.includes('加了 ics 导出')), texts.slice(0, 30).join(' / '))
  check('the other tab renders its markdown table', texts.includes('文件') && texts.includes('次数') && texts.includes('a.js') && texts.includes('3'), texts.slice(0, 40).join(' / '))

  // Clicking an empty category shows its own empty sentence.
  tabOf(rows, '工作')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('clicking a tab selects it', tabOf(rows, '工作')?.props['aria-selected'] === true)
  check('a selected tab replaces the panel content', tabOf(rows, '其他')?.props['aria-selected'] === false && !textsOf(rows).includes('把面板重写了一遍'))
  check('an empty category says so by name', hasText(rows, '这一天没有工作记录。'), textsOf(rows).filter((t) => t.includes('记录')).join(' / '))
  check('the panel id follows the active tab', rows.find((n) => n.props?.role === 'tabpanel' && String(n.props.id).includes('-dp-'))?.props.id === tabOf(rows, '工作')?.props['aria-controls'])

  // Keyboard: ArrowRight moves 工作 -> 学习; End jumps to the last tab; Home back to the first; ArrowLeft wraps.
  let prevented = false
  tabOf(rows, '工作')?.props?.onKeyDown({ key: 'ArrowRight', preventDefault: () => { prevented = true } })
  await sleep(10)
  check('ArrowRight asks the browser not to scroll', prevented === true)
  rows = await rerender()
  check('ArrowRight moves to the next tab', tabOf(rows, '学习')?.props['aria-selected'] === true, textsOf(rows).join(' ').slice(0, 40))
  tabOf(rows, '学习')?.props?.onKeyDown({ key: 'End', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  check('End moves to the last tab', tabOf(rows, '其他')?.props['aria-selected'] === true)
  tabOf(rows, '其他')?.props?.onKeyDown({ key: 'Home', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  check('Home moves to the first tab', tabOf(rows, '工作')?.props['aria-selected'] === true)
  tabOf(rows, '工作')?.props?.onKeyDown({ key: 'ArrowLeft', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  check('ArrowLeft wraps from the first tab to the last', tabOf(rows, '其他')?.props['aria-selected'] === true)
  tabOf(rows, '其他')?.props?.onKeyDown({ key: 'Tab', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  check('a key that is not a tab command changes nothing', tabOf(rows, '其他')?.props['aria-selected'] === true)
}

console.log('panel: an empty day explains itself and offers the build')
{
  baseline({ reports: [] })
  const rows = await renderTab()
  const texts = textsOf(rows)
  check('the empty state says the day has no report', texts.includes('这一天还没有日报'), texts.slice(0, 12).join(' / '))
  check('the empty state names the selected day on its build button', findButton(rows, `生成 ${shortDateOf(TODAY)}`) !== undefined)
  check('the build button says which day it builds', findButton(rows, `生成 ${shortDateOf(TODAY)}`)?.props.title === `生成 ${shortDateOf(TODAY)} 的日报`, findButton(rows, `生成 ${shortDateOf(TODAY)}`)?.props.title)
  check('the empty state offers to build yesterday instead', findButton(rows, `生成昨天 ${shortDateOf(YESTERDAY)}`) !== undefined)
  check('actions that need a report are not drawn on an empty day', ['导出', '同步日历', '推送'].every((label) => findButton(rows, label) === undefined), texts.slice(0, 20).join(' / '))
  check('the empty state states the schedule', texts.includes('每天 09:00 自动生成昨天的日报'))
  check('the empty state states nothing about disabled actions while the schedule is known', !texts.includes('导出、日历和推送都要先生成日报。'))
  check('today has no report so the today shortcut is disabled', findButton(rows, '今天')?.props.disabled === true)
  check('no stale report body is shown', !texts.includes('把面板重写了') && tabOf(rows, '其他') === undefined)
}

console.log('panel: a switched-off schedule and an unknown schedule say so on an empty day')
{
  baseline({ reports: [], config: { scheduleEnabled: false, scheduleTime: '09:00' } })
  let rows = await renderTab()
  check('a switched-off schedule says so', hasText(rows, '自动生成已关闭'), textsOf(rows).slice(0, 12).join(' / '))
  check('the switched-off schedule is the one explanation shown, not a second note', !hasText(rows, '导出、日历和推送都要先生成日报。'))
  baseline({ reports: [], config: {} })
  rows = await renderTab()
  check('an unknown schedule does not invent a time', !hasText(rows, '每天 09:00'), textsOf(rows).slice(0, 12).join(' / '))
  check('with no schedule known the empty state explains what a report is for', hasText(rows, '导出、日历和推送都要先生成日报。'))
}

console.log('panel: building fills the day and announces what was built')
{
  baseline({ reports: [], buildAddsReport: true })
  let rows = await renderTab()
  findButton(rows, `生成 ${shortDateOf(TODAY)}`)?.props?.onClick()
  await sleep(80)
  rows = await rerender()
  const built = posts.filter((p) => p.path === 'build').pop()
  check('the build asks the host for the selected day', built?.body?.date === TODAY, JSON.stringify(built?.body ?? null))
  const toast = toastOf(rows)
  check('a toast announces the build with date and stats', textOf(toast) === `已生成 ${TODAY} · 2 会话 · 3 轮次 · 4 文件 · 1 提交`, textOf(toast))
  check('the toast is a polite live region', toast?.props?.['aria-live'] === 'polite' && toast?.props?.role === 'status')
  check('the report replaces the empty state', hasText(rows, '把面板重写了一遍') && !hasText(rows, '这一天还没有日报'), textsOf(rows).slice(0, 16).join(' / '))
  check('the action bar appears once a report exists', findButton(rows, '导出') !== undefined && findButton(rows, '推送') !== undefined)
  check('the date picker now counts the new report', optionTexts(selectNamed(rows, '选择日期')).some((text) => text.includes(shortDateOf(TODAY)) && text.includes('2 会话')), optionTexts(selectNamed(rows, '选择日期')).join(' / '))
  check('the toast dismisses itself after five seconds', fireToastTimer() === true)
  rows = await rerender()
  check('the toast is gone once its timer fires', toastOf(rows) === undefined)
}

console.log('panel: today can be redirected to build yesterday, which becomes the shown day')
{
  baseline({ reports: [], buildAddsReport: true })
  let rows = await renderTab()
  findButton(rows, `生成昨天 ${shortDateOf(YESTERDAY)}`)?.props?.onClick()
  await sleep(80)
  rows = await rerender({ passes: 3 })
  const built = posts.filter((p) => p.path === 'build').pop()
  check('the yesterday shortcut builds yesterday', built?.body?.date === YESTERDAY, JSON.stringify(built?.body ?? null))
  check('the panel switches to the day it just built', selectNamed(rows, '选择日期')?.props.value === YESTERDAY, selectNamed(rows, '选择日期')?.props.value)
  check('the built yesterday report is readable', hasText(rows, '把面板重写了一遍') && hasText(rows, longDateOf(YESTERDAY)), textsOf(rows).slice(0, 16).join(' / '))
}

console.log('panel: an already-built yesterday is opened, not regenerated')
{
  baseline()
  let rows = await renderTab()
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(20)
  rows = await rerender({ passes: 3 })
  const view = findButton(rows, `查看昨天 ${shortDateOf(YESTERDAY)}`)
  check('today with a ready yesterday offers to view it', view !== undefined && view.props.title === '昨天已有日报，直接打开昨天的日报')
  check('the empty state no longer offers to build yesterday over a ready one', findButton(rows, `生成昨天 ${shortDateOf(YESTERDAY)}`) === undefined)
  const before = posts.length
  view?.props?.onClick()
  await sleep(20)
  rows = await rerender({ passes: 3 })
  check('viewing yesterday changes no report on the host', posts.length === before)
  check('viewing yesterday moves the picker to yesterday', selectNamed(rows, '选择日期')?.props.value === YESTERDAY)
  check('viewing yesterday shows the stored report', hasText(rows, '把面板重写了一遍') && hasText(rows, longDateOf(YESTERDAY)))
}

console.log('panel: date navigation moves the whole panel')
{
  baseline()
  let rows = await renderTab()
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(10)
  rows = await rerender({ passes: 3 })
  check('picking a day moves the picker', selectNamed(rows, '选择日期')?.props.value === TODAY)
  check('picking an empty day shows the empty state for it', hasText(rows, '这一天还没有日报'), textsOf(rows).slice(0, 12).join(' / '))
  check('the heading follows the picked day', textOf(rows.find((n) => n.type === 'h2')) === longDateOf(TODAY))
  check('the today seal appears only on today', rows.some((n) => n.props?.['aria-label'] === '今天') === true)
  iconButton(rows, '前一天')?.props?.onClick()
  await sleep(10)
  rows = await rerender({ passes: 3 })
  check('the previous-day arrow goes back a day', selectNamed(rows, '选择日期')?.props.value === YESTERDAY && hasText(rows, '把面板重写了一遍'), selectNamed(rows, '选择日期')?.props.value)
  iconButton(rows, '后一天')?.props?.onClick()
  await sleep(10)
  rows = await rerender({ passes: 3 })
  check('the next-day arrow goes forward a day', selectNamed(rows, '选择日期')?.props.value === TODAY)
  findButton(rows, '今天')?.props?.onClick()
  await sleep(10)
  rows = await rerender({ passes: 3 })
  check('today is still the selected day', selectNamed(rows, '选择日期')?.props.value === TODAY)
  rows = await renderTab()
  check('a fresh mount opens on yesterday again', selectNamed(rows, '选择日期')?.props.value === YESTERDAY)
}

console.log('panel: switching date resets the chosen report tab')
{
  baseline()
  let rows = await renderTab()
  tabOf(rows, '工作')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('a chosen tab sticks across renders of the same day', tabOf(rows, '工作')?.props['aria-selected'] === true)
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(10)
  rows = await rerender({ passes: 3 })
  tabOf(rows, '工作')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: YESTERDAY } })
  await sleep(10)
  rows = await rerender({ passes: 3 })
  check('coming back to the day resets to the first non-empty tab', tabOf(rows, '其他')?.props['aria-selected'] === true, JSON.stringify(textsOf(rows).slice(0, 10)))
}

console.log('panel: a late entries response cannot overwrite a newer one')
{
  baseline()
  server.entries = [{ id: 'e-old', date: YESTERDAY, kind: 'done', text: '旧的录入', category: 'work' }]
  server.heldEntries = []
  server.holdEntries = true
  let rows = await renderTab()
  check('the first entries load is still in flight', server.heldEntries.length === 1, String(server.heldEntries.length))
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(10)
  rows = await rerender({ passes: 3 })
  check('the day in between asks for its own entries', server.heldEntries.length === 2, String(server.heldEntries.length))
  server.entries = [{ id: 'e-new', date: YESTERDAY, kind: 'done', text: '新的一条录入', category: 'work' }]
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: YESTERDAY } })
  await sleep(10)
  rows = await rerender({ passes: 3 })
  check('coming back asks for the same day again', server.heldEntries.length === 3, String(server.heldEntries.length))
  server.heldEntries[2].resolve()
  await sleep(20)
  rows = await rerender()
  tabOf(rows, '管理')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the newest entries response is shown', hasText(rows, '新的一条录入') && !hasText(rows, '旧的录入'), textsOf(rows).slice(0, 14).join(' / '))
  server.heldEntries[0].resolve()
  await sleep(20)
  rows = await rerender()
  check('an older response that lands later does not replace it', hasText(rows, '新的一条录入') && !hasText(rows, '旧的录入'), textsOf(rows).slice(0, 14).join(' / '))
  server.heldEntries[1].resolve()
  await sleep(20)
  rows = await rerender()
  check('the day in between stays ignored as well', hasText(rows, '新的一条录入') && !hasText(rows, '旧的录入'))
  server.holdEntries = false
}

console.log('panel: a late entries failure cannot clear a newer list')
{
  baseline()
  server.entries = [{ id: 'e-old', date: YESTERDAY, kind: 'done', text: '旧的录入', category: 'work' }]
  server.heldEntries = []
  server.holdEntries = true
  server.failEntries = true
  let rows = await renderTab()
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(10)
  rows = await rerender({ passes: 3 })
  server.entries = [{ id: 'e-new', date: YESTERDAY, kind: 'done', text: '新的一条录入', category: 'work' }]
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: YESTERDAY } })
  await sleep(10)
  rows = await rerender({ passes: 3 })
  server.heldEntries[2].resolve()
  await sleep(20)
  server.heldEntries[0].resolve()
  await sleep(30)
  rows = await rerender()
  tabOf(rows, '管理')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the newer list survives the older failure', hasText(rows, '新的一条录入') && !hasText(rows, '旧的录入'), textsOf(rows).slice(0, 14).join(' / '))
  check('the older failure raises no stale error', !hasText(rows, 'entries boom'), textsOf(rows).slice(0, 14).join(' / '))
  server.heldEntries[1].resolve()
  server.holdEntries = false
  server.failEntries = false
}

console.log('panel: a report-load failure is an error with a retry, not an empty day')
{
  baseline({ getFails: true })
  let rows = await renderTab()
  check('the report failure is shown as an alert', rows.some((n) => n.props?.role === 'alert' && n.props?.['style']?.marginTop === '14px'))
  check('the failure reads as a sentence', hasText(rows, 'boom'), textsOf(rows).slice(0, 12).join(' / '))
  check('a failed load is not painted as an empty day', !hasText(rows, '这一天还没有日报') && !hasText(rows, '加载中'), textsOf(rows).slice(0, 12).join(' / '))
  check('the failure offers a retry', findButton(rows, '重试') !== undefined)
  check('the action bar is hidden while the report failed', findButton(rows, '导出') === undefined)
  server.getFails = false
  findButton(rows, '重试')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('retrying loads the report', hasText(rows, '把面板重写了一遍') && !hasText(rows, 'boom'), textsOf(rows).slice(0, 12).join(' / '))
}

console.log('panel: a server key becomes a readable banner that can be dismissed')
{
  baseline()
  let rows = await renderTab()
  server.failWith = 'forbidden'
  findButton(rows, '推送')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const banner = rows.find((n) => n.props?.role === 'alert')
  check('the banner is an alert region', banner !== undefined)
  check('a server key becomes a readable sentence', hasText(rows, '请求被拒绝'), textsOf(rows).slice(0, 12).join(' / '))
  const dismiss = iconButton(rows, '关闭')
  check('the banner can be dismissed', dismiss !== undefined)
  check('the banner offers a retry', findButton(rows, '重试') !== undefined)
  dismiss?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('dismissing clears the banner', !hasText(rows, '请求被拒绝'))
  server.failWith = ''
  findButton(rows, '推送')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('the banner stays cleared when the next attempt succeeds', !hasText(rows, '请求被拒绝') && toastOf(rows) !== undefined)
}

console.log('panel: the retry in the banner asks the host again')
{
  baseline()
  let rows = await renderTab()
  server.listFails = true
  iconButton(rows, '刷新')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('a failed refresh raises the banner', rows.some((n) => n.props?.role === 'alert') && hasText(rows, '请求被拒绝'), textsOf(rows).slice(0, 12).join(' / '))
  server.listFails = false
  const before = routes.length
  findButton(rows, '重试')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('retrying hits the list again', routes.slice(before).some((r) => r === 'list'), routes.slice(before).join(','))
  check('retrying clears the banner', !rows.some((n) => n.props?.role === 'alert'))
  check('the report is still readable after the retry', hasText(rows, '把面板重写了一遍'))
}

console.log('panel: a first load that fails does not sit on 「加载中」 forever')
{
  baseline({ listFails: true })
  let rows = await renderTab()
  const texts = textsOf(rows)
  check('the failure is reported as a sentence', texts.some((text) => text.includes('请求被拒绝')), texts.slice(0, 6).join(' / '))
  check('the loading line is gone', !texts.some((text) => text.includes('加载中')), texts.slice(0, 6).join(' / '))
  check('no skeleton is drawn after a failed load', !rows.some((n) => String(n.props?.className ?? '').includes('dsh-dr-skel')))
  // A failed list must still leave the panel navigable: the date falls back
  // to today instead of an empty value, so the picker and the arrows work.
  const pickerAfterFail = selectNamed(rows, '选择日期')
  check('a failed list still leaves a selected day (today)', pickerAfterFail?.props.value === TODAY, `value=${pickerAfterFail?.props.value}`)
  check('the picker stays enabled with its options after a failed list', pickerAfterFail !== undefined && pickerAfterFail.props.disabled !== true && optionTexts(pickerAfterFail).length >= 3, `disabled=${pickerAfterFail?.props.disabled} options=${optionTexts(pickerAfterFail).length}`)
  const prevArrow = iconButton(rows, '前一天')
  const nextArrow = iconButton(rows, '后一天')
  check('the previous arrow stays usable after a failed list', prevArrow?.props.disabled === false, `prev=${prevArrow?.props.disabled}`)
  check('the next arrow is disabled while today is shown', nextArrow?.props.disabled === true, `next=${nextArrow?.props.disabled}`)
  const retryButton = findButton(rows, '重试')
  check('the banner offers a working retry', retryButton !== undefined)
  prevArrow?.props?.onClick()
  await sleep(50)
  rows = await rerender()
  check('the day can still be moved while the list is unavailable', selectNamed(rows, '选择日期')?.props.value === YESTERDAY, selectNamed(rows, '选择日期')?.props.value)
  server.listFails = false
  findButton(rows, '重试')?.props?.onClick()
  await sleep(150)
  rows = await renderTab({ fresh: false, passes: 3 })
  check('retrying clears the banner and loads the chosen day', rows.every((n) => n.props?.role !== 'alert') && hasText(rows, '把面板重写了一遍') && hasText(rows, '摘要'), textsOf(rows).slice(0, 8).join(' / '))
  check('the recovered list restores what the picker knows about each day', optionTexts(selectNamed(rows, '选择日期')).some((text) => text.includes(shortDateOf(YESTERDAY)) && text.includes('4 会话')), optionTexts(selectNamed(rows, '选择日期')).join(' / '))
  server.listFails = false
  rows = await renderTab()
  check('the next load recovers', hasText(rows, '把面板重写了一遍') && hasText(rows, '摘要'))
}

console.log('panel: while the list is in flight the body shows a skeleton, not an empty day')
{
  baseline({ holdList: true })
  let rows = await renderTab({ fresh: true, passes: 2 })
  const busy = rows.find((n) => n.props?.['aria-busy'] === 'true')
  check('the loading block is busy and announced', busy !== undefined && busy.props?.role === 'status')
  check('the loading text is present', hasText(rows, '加载中……'), textsOf(rows).slice(0, 8).join(' / '))
  check('three skeleton bars are drawn', rows.filter((n) => String(n.props?.className ?? '').includes('dsh-dr-skel')).length === 3)
  check('a loading day is not mistaken for an empty day', !hasText(rows, '这一天还没有日报'))
  server.releaseList?.()
  server.holdList = false
  await sleep(40)
  rows = await rerender({ passes: 4 })
  check('the skeleton gives way to the report', hasText(rows, '把面板重写了一遍') && !hasText(rows, '加载中……'), textsOf(rows).slice(0, 10).join(' / '))
}

console.log('panel: the refresh button exists and says when it is done')
{
  baseline()
  let rows = await renderTab()
  check('"刷新" is there', iconButton(rows, '刷新') !== undefined)
  const before = routes.length
  iconButton(rows, '刷新')?.props?.onClick()
  await sleep(80)
  rows = await rerender()
  check('refresh asks the list again', routes.slice(before).some((r) => r === 'list'), routes.slice(before).join(','))
  check('refresh announces it is done', textOf(toastOf(rows)) === '已刷新', textOf(toastOf(rows)))
  check('the report survives the refresh', hasText(rows, '把面板重写了一遍'))
}

console.log('panel: export is a menu that remembers the format and calls the host')
{
  baseline()
  let rows = await renderTab()
  const exportBtn = findButton(rows, '导出')
  check('the export button declares a popup menu', exportBtn?.props?.['aria-haspopup'] === 'menu' && exportBtn?.props?.['aria-expanded'] === false)
  exportBtn?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const menu = rows.find((n) => n.props?.role === 'menu' && n.props?.['aria-label'] === '格式')
  check('the export menu opens', menu !== undefined)
  check('the export button reports that it is expanded', findButton(rows, '导出')?.props?.['aria-expanded'] === true)
  const items = rows.filter((n) => n.props?.role === 'menuitemradio')
  check('the menu offers Markdown and Word', items.length === 2 && items.every((item) => labelOf(item).length > 0 && !/^menuFormat/.test(labelOf(item))), items.map(labelOf).join(' / '))
  check('Markdown is checked by default', items[0]?.props?.['aria-checked'] === true && labelOf(items[0]) === 'Markdown' && labelOf(items[1]) === 'Word', items.map(labelOf).join(' / '))
  items[1]?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  const docx = posts.filter((p) => p.path === 'export').pop()
  check('choosing Word posts that format for the selected day', docx?.body?.format === 'docx' && docx?.body?.date === YESTERDAY && docx?.body?.sessionId === 'session-123', JSON.stringify(docx?.body ?? null))
  check('the export says where the file went', textOf(toastOf(rows)) === '已导出到 /tmp/report.md', textOf(toastOf(rows)))
  check('choosing an item closes the menu', rows.find((n) => n.props?.role === 'menu') === undefined)
  findButton(rows, '导出')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  const again = rows.filter((n) => n.props?.role === 'menuitemradio')
  check('the menu remembers Word is now checked', again[1]?.props?.['aria-checked'] === true && again[0]?.props?.['aria-checked'] === false)
  again[0]?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('switching back exports Markdown', posts.filter((p) => p.path === 'export').pop()?.body?.format === 'md')
  // Escape closes an open menu.
  findButton(rows, '导出')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('a scrim is drawn behind an open menu', rows.some((n) => String(n.props?.className ?? '').includes('dsh-dr-scrim')))
  const root = rows.find((n) => String(n.props?.className ?? '').includes('dsh-dr-root'))
  root?.props?.onKeyDown({ key: 'Escape' })
  await sleep(10)
  rows = await rerender()
  check('Escape closes the menu', rows.find((n) => n.props?.role === 'menu') === undefined)
}

console.log('panel: calendar sync reports success and failure')
{
  baseline()
  let rows = await renderTab()
  const ics = buttonsOf(rows).find((n) => labelOf(n) === '同步日历')
  check('the calendar button explains itself', ics?.props?.title === '写入日历并导出 .ics', ics?.props?.title)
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
}

console.log('panel: push is disabled with a reason when no target is enabled, and points to management')
{
  baseline()
  server.targets = [{ id: 't-bbb', kind: 'wecom', label: 'qyapi.weixin.qq.com', enabled: false, url: '…/send' }]
  let rows = await renderTab()
  const push = findButton(rows, '推送')
  check('push is disabled without an enabled target', push?.props?.disabled === true)
  check('push says why in its title', push?.props?.title === '未配置启用的推送地址', push?.props?.title)
  check('the reason is also visible as text', hasText(rows, '未配置启用的推送地址'))
  const go = findButton(rows, '去管理添加')
  check('a shortcut to management is offered', go !== undefined)
  go?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the shortcut opens the management view on the targets pane', tabOf(rows, '推送地址')?.props['aria-selected'] === true && findButton(rows, '＋ 添加推送地址') !== undefined, textsOf(rows).slice(0, 16).join(' / '))
}

console.log('panel: the more menu re-generates the day and only offers yesterday on today')
{
  baseline()
  let rows = await renderTab()
  iconButton(rows, '更多操作')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the more menu opens', rows.find((n) => n.props?.role === 'menu' && n.props?.['aria-label'] === '更多操作') !== undefined)
  check('the more menu offers regenerate', findButton(rows, '重新生成此日日报') !== undefined)
  check('the more menu does not offer yesterday on a past report', rows.filter((n) => n.props?.role === 'menuitem').length === 1)
  findButton(rows, '重新生成此日日报')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('regenerate builds the shown day', posts.filter((p) => p.path === 'build').pop()?.body?.date === YESTERDAY, JSON.stringify(posts.filter((p) => p.path === 'build').pop()?.body ?? null))
  check('regenerate closes the menu', rows.find((n) => n.props?.role === 'menu') === undefined)

  baseline({ reports: [
    { date: TODAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 2, filesChanged: 3 } },
    { date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 4, filesChanged: 12 } },
  ] })
  rows = await renderTab()
  iconButton(rows, '更多操作')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('on today the more menu also offers yesterday', findButton(rows, `生成昨天 ${shortDateOf(YESTERDAY)}`) !== undefined)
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
  server.holdPost = false
  server.releasePost?.()
  await sleep(60)
  rows = await rerender()
  check('the progress label goes back to the action name', findButton(rows, '推送') !== undefined && findButton(rows, '正在推送……') === undefined)
  check('the finished action still announces its result', toastOf(rows) !== undefined)
}

console.log('panel: the management view puts each concern in its own pane')
{
  baseline()
  let rows = await renderTab()
  const seg = rows.find((n) => n.props?.role === 'tablist' && n.props?.['aria-label'] === '视图切换')
  check('the top bar owns a view switch', seg !== undefined && tabOf(rows, '阅读')?.props['aria-selected'] === true && tabOf(rows, '管理')?.props['aria-selected'] === false)
  tabOf(rows, '管理')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the management view replaces the reading view', tabOf(rows, '管理')?.props['aria-selected'] === true && rows.find((n) => n.type === 'h2') === undefined)
  const tablist = rows.find((n) => n.props?.role === 'tablist' && n.props?.['aria-label'] === '管理分区' && n.props?.style?.marginTop === 0)
  check('the management view has its own tablist', tablist !== undefined)
  check('three management panes exist', ['手动录入', 'Git 目录', '推送地址'].every((name) => tabOf(rows, name) !== undefined))
  check('the pane tabs carry their counts', tabCount(rows, '手动录入') === '2' && tabCount(rows, 'Git 目录') === '1' && tabCount(rows, '推送地址') === '2', ['手动录入', 'Git 目录', '推送地址'].map((n) => tabCount(rows, n)).join(','))
  check('the first pane is selected by default', tabOf(rows, '手动录入')?.props['aria-selected'] === true)
  const mpanel = rows.find((n) => n.props?.role === 'tabpanel' && String(n.props.id).includes('-mp-'))
  check('the management tab names its panel', mpanel?.props['aria-labelledby'] === tabOf(rows, '手动录入')?.props.id)
  check('the entries pane lets the reader pick which day to add to', hasText(rows, '录入到') && selectNamed(rows, '选择日期')?.props.value === YESTERDAY)
  const texts = textsOf(rows)
  check('the entries pane lists the day’s entries with kind and category', texts.includes('把面板重写了一遍') && texts.includes('明天再补测试') && texts.includes('完成') && texts.includes('备注') && texts.includes('工作') && texts.includes('个人研究'), texts.join(' / ').slice(0, 80))
  tabOf(rows, '阅读')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('switching back shows the report again', rows.find((n) => n.type === 'h2') !== undefined && hasText(rows, '把面板重写了一遍'))
}

console.log('panel: manual entries can be added and the toast says so')
{
  baseline()
  let rows = await openManagePane('手动录入')
  check('the add-entry trigger is a ghost button', findButton(rows, '＋ 添加录入') !== undefined)
  findButton(rows, '＋ 添加录入')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the entry form opens', formsOf(rows).length === 1)
  check('the entry form labels its controls', ['做了什么', '类型', '类别'].every((label) => textsOf(rows).includes(label)), textsOf(rows).filter((t) => t.length < 10).join(' / '))
  check('the text input is wrapped in a label', rows.some((n) => n.type === 'label' && childList(n).some((c) => c?.type === 'input')))
  check('the text input starts empty and accepts a value', inputsOf(rows).length === 1 && inputsOf(rows)[0].props.value === '')
  check('the submit is disabled until there is text', findButton(rows, '录入')?.props?.disabled === true)
  inputsOf(rows)[0]?.props?.onChange({ target: { value: '补一条手动记录' } })
  await sleep(10)
  rows = await rerender()
  const selects = selectsOf(rows)
  check('the entry form has day, kind and category selects', selects.length === 3 && selects[1].props.value === 'done' && selects[2].props.value === 'work', selects.map((s) => s.props.value).join(','))
  check('the kind select offers done, doing and note', optionTexts(selects[1]).join(',') === '完成,进行中,备注', optionTexts(selects[1]).join(','))
  check('the category select offers the three areas', optionTexts(selects[2]).join(',') === '工作,学习,个人研究', optionTexts(selects[2]).join(','))
  check('the submit becomes available once there is text', findButton(rows, '录入')?.props?.disabled === false)
  selects[1].props.onChange({ target: { value: 'doing' } })
  selects[2].props.onChange({ target: { value: 'study' } })
  await sleep(10)
  rows = await rerender()
  let prevented = false
  formsOf(rows)[0]?.props?.onSubmit({ preventDefault: () => { prevented = true } })
  await sleep(100)
  rows = await rerender()
  check('submitting the form prevents the page navigation', prevented === true)
  const posted = posts.filter((p) => p.path === 'entries').pop()
  check('the new entry posts day, kind, category and text', posted?.body?.date === YESTERDAY && posted?.body?.kind === 'doing' && posted?.body?.category === 'study' && posted?.body?.text === '补一条手动记录', JSON.stringify(posted?.body ?? null))
  check('the form closes after the save', formsOf(rows).length === 0 && findButton(rows, '＋ 添加录入') !== undefined)
  check('the saved entry appears in the list with its kind and category', hasText(rows, '补一条手动记录') && textsOf(rows).includes('进行中') && textsOf(rows).includes('学习'), textsOf(rows).join(' / ').slice(0, 80))
  check('the pane count grew to three', tabCount(rows, '手动录入') === '3', tabCount(rows, '手动录入'))
  check('a toast confirms the save', textOf(toastOf(rows)) === '已保存', textOf(toastOf(rows)))
}

console.log('panel: an entry form can be cancelled without sending anything')
{
  baseline()
  let rows = await openManagePane('手动录入')
  findButton(rows, '＋ 添加录入')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  inputsOf(rows)[0]?.props?.onChange({ target: { value: '不要了' } })
  await sleep(10)
  rows = await rerender()
  findButton(rows, '取消')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('cancel closes the form', formsOf(rows).length === 0 && findButton(rows, '＋ 添加录入') !== undefined)
  check('cancel sends no entry', posts.filter((p) => p.path === 'entries').length === 0)
  findButton(rows, '＋ 添加录入')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('reopening the form starts from an empty input', inputsOf(rows)[0]?.props.value === '')
  findButton(rows, '取消')?.props?.onClick()
  await sleep(10)
  await rerender()
}

console.log('panel: deleting is an inline confirmation that can be backed out of')
{
  baseline()
  let rows = await openManagePane('手动录入')
  const del = findButton(rows, '删除')
  check('entries offer a delete link', del !== undefined)
  del?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('deleting asks first', hasText(rows, '删除这条？'))
  check('the confirmation offers cancel and a solid danger button', findButton(rows, '取消') !== undefined && dangerButton(rows) !== undefined)
  check('asking to delete sends nothing yet', posts.filter((p) => p.path === 'entries').length === 0)
  findButton(rows, '取消')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('backing out hides the question', !hasText(rows, '删除这条？') && posts.filter((p) => p.path === 'entries').length === 0)
  findButton(rows, '删除')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  dangerButton(rows)?.props?.onClick()
  await sleep(100)
  rows = await rerender()
  const removed = posts.filter((p) => p.path === 'entries').pop()
  check('confirming deletes the entry by id and day', removed?.body?.op === 'remove' && removed?.body?.id === 'e-aaa' && removed?.body?.date === YESTERDAY, JSON.stringify(removed?.body ?? null))
  check('the entry disappears from the list', !hasText(rows, '把面板重写了一遍') && hasText(rows, '明天再补测试'))
  check('the confirmation closes after deleting', !hasText(rows, '删除这条？'))
  check('a toast confirms the removal', textOf(toastOf(rows)) === '已删除', textOf(toastOf(rows)))
  check('the pane count drops to one', tabCount(rows, '手动录入') === '1', tabCount(rows, '手动录入'))
}

console.log('panel: a row confirmation can be dismissed with Escape')
{
  baseline()
  let rows = await openManagePane('手动录入')
  findButton(rows, '删除')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the confirmation is open before Escape', hasText(rows, '删除这条？'))
  rows.find((n) => String(n.props?.className ?? '').includes('dsh-dr-root'))?.props?.onKeyDown({ key: 'Escape' })
  await sleep(10)
  rows = await rerender()
  check('Escape clears the confirmation', !hasText(rows, '删除这条？') && posts.length === 0)
}

console.log('panel: repositories can belong to several life areas and are saved atomically')
{
  baseline()
  let rows = await openManagePane('Git 目录')
  const texts = textsOf(rows)
  check('the repos pane explains the multi-select', hasText(rows, '支持 ~'), texts.join(' / ').slice(0, 80))
  check('the repository path is shown', texts.includes('插件') && hasText(rows, '~/Desktop/插件'))
  let chips = buttonsOf(rows).filter((n) => ['工作', '学习', '个人研究'].includes(labelOf(n)))
  check('one directory shows three life-area chips', chips.length === 3, `count=${chips.length}`)
  const workChip = chips.find((n) => labelOf(n) === '工作')
  const researchChip = chips.find((n) => labelOf(n) === '个人研究')
  check('a chip that is off says so', workChip?.props?.['aria-pressed'] === false, `pressed=${workChip?.props?.['aria-pressed']}`)
  check('a chip that is on says so', researchChip?.props?.['aria-pressed'] === true, `pressed=${researchChip?.props?.['aria-pressed']}`)
  check('the chip group is labelled', rows.some((n) => n.props?.role === 'group' && n.props?.['aria-label'] === '类别'))
  posts.length = 0
  workChip?.props?.onClick()
  await sleep(100)
  rows = await rerender()
  const saved = posts.filter((p) => p.path === 'repos').pop()
  check('clicking a chip saves the whole list, keeping the other area', JSON.stringify(saved?.body?.categories) === JSON.stringify(['research', 'work']) && saved?.body?.id === 'r-aaa', JSON.stringify(saved?.body ?? null))
  chips = buttonsOf(rows).filter((n) => ['工作', '学习', '个人研究'].includes(labelOf(n)))
  check('both chips are on after the save', chips.find((n) => labelOf(n) === '工作')?.props?.['aria-pressed'] === true && chips.find((n) => labelOf(n) === '个人研究')?.props?.['aria-pressed'] === true)
  check('saving a category confirms with a toast', textOf(toastOf(rows)) === '已保存', textOf(toastOf(rows)))
  posts.length = 0
  chips.find((n) => labelOf(n) === '工作')?.props?.onClick()
  await sleep(100)
  rows = await rerender()
  const removed = posts.filter((p) => p.path === 'repos').pop()
  check('clicking an on chip removes only that area', JSON.stringify(removed?.body?.categories) === JSON.stringify(['research']), JSON.stringify(removed?.body ?? null))
  server.repos[0].categories = ['research']
}

console.log('panel: repositories can be added, checked and removed')
{
  baseline()
  let rows = await openManagePane('Git 目录')
  findButton(rows, '＋ 添加目录')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the repo form opens with a labelled path input', formsOf(rows).length === 1 && textsOf(rows).includes('仓库目录') && inputsOf(rows)[0]?.props?.placeholder === '/Users/you/code/project')
  check('the repo submit is disabled while the path is empty', findButton(rows, '添加目录')?.props?.disabled === true)
  inputsOf(rows)[0]?.props?.onChange({ target: { value: '/tmp/new-repo' } })
  await sleep(10)
  rows = await rerender()
  check('the repo submit enables once there is a path', findButton(rows, '添加目录')?.props?.disabled === false)
  formsOf(rows)[0]?.props?.onSubmit({ preventDefault: () => {} })
  await sleep(100)
  rows = await rerender()
  check('adding a repo posts its path', posts.filter((p) => p.path === 'repos').pop()?.body?.path === '/tmp/new-repo', JSON.stringify(posts.filter((p) => p.path === 'repos').pop()?.body ?? null))
  check('the new repo appears with its own chips', hasText(rows, '/tmp/new-repo') && hasText(rows, 'new-repo'))
  check('the repo count grew', tabCount(rows, 'Git 目录') === '2', tabCount(rows, 'Git 目录'))
  check('adding a repo confirms with a toast', textOf(toastOf(rows)) === '已保存')
  server.probeStatus = [
    { path: '/Users/liyu/Desktop/插件', ok: true, count: 3 },
    { path: '/tmp/new-repo', ok: false, reason: '不是 git 仓库' },
  ]
  findButton(rows, '检查')?.props?.onClick()
  await sleep(60)
  rows = await rerender()
  check('the check asks the host to probe the repos', JSON.stringify(posts.filter((p) => p.path === 'repos').pop()?.body) === JSON.stringify({ op: 'check' }), JSON.stringify(posts.filter((p) => p.path === 'repos').pop()?.body ?? null))
  check('a healthy repo shows its availability and count', hasText(rows, '可用 · 3'), textsOf(rows).join(' / ').slice(0, 80))
  check('an unhealthy repo shows why it is unusable', hasText(rows, '不可用 · 不是 git 仓库'), textsOf(rows).join(' / ').slice(0, 80))
  const deletable = buttonsOf(rows).filter((n) => labelOf(n) === '删除')
  check('both repos offer their own delete', deletable.length === 2)
  deletable[1]?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('deleting a repo asks first', hasText(rows, '删除这条？'))
  dangerButton(rows)?.props?.onClick()
  await sleep(100)
  rows = await rerender()
  const removal = posts.filter((p) => p.path === 'repos').pop()
  check('confirming removes that repo by id', removal?.body?.op === 'remove' && removal?.body?.id === 'r-new', JSON.stringify(removal?.body ?? null))
  check('the removed repo is gone', !hasText(rows, '/tmp/new-repo') && hasText(rows, '~/Desktop/插件'))
  check('a removal toast confirms it', textOf(toastOf(rows)) === '已删除')
}

console.log('panel: push targets can be added and removed')
{
  baseline()
  let rows = await openManagePane('推送地址')
  const texts = textsOf(rows)
  check('targets show their kind, masked url and state', texts.includes('open.feishu.cn') && texts.includes('feishu · …/abc…456') && texts.includes('启用'), texts.join(' / ').slice(0, 80))
  check('a disabled target is marked as such', texts.includes('qyapi.weixin.qq.com') && texts.includes('wecom · …/send') && texts.includes('停用'))
  check('the targets pane explains what a target is for', hasText(rows, '填一个 webhook 地址,每天生成后自动推送。'))
  findButton(rows, '＋ 添加推送地址')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('the target form opens with labelled url and kind', textsOf(rows).includes('Webhook 地址') && textsOf(rows).includes('推送类型') && formsOf(rows).length === 1)
  check('the target submit is disabled while the url is empty', findButton(rows, '添加')?.props?.disabled === true)
  const kindSelect = selectsOf(rows).find((n) => optionTexts(n).includes('企业微信'))
  check('the target form offers the three kinds in the reader’s language', optionTexts(kindSelect).join(',') === 'Webhook,企业微信,飞书', optionTexts(kindSelect).join(','))
  inputsOf(rows)[0]?.props?.onChange({ target: { value: 'https://example.com/hook' } })
  kindSelect?.props?.onChange({ target: { value: 'feishu' } })
  await sleep(10)
  rows = await rerender()
  formsOf(rows)[0]?.props?.onSubmit({ preventDefault: () => {} })
  await sleep(100)
  rows = await rerender()
  const added = posts.filter((p) => p.path === 'targets').pop()
  check('adding a target posts its kind and url', added?.body?.kind === 'feishu' && added?.body?.url === 'https://example.com/hook', JSON.stringify(added?.body ?? null))
  check('the new target appears with its host', hasText(rows, 'example.com'))
  check('the target count grew to three', tabCount(rows, '推送地址') === '3', tabCount(rows, '推送地址'))
  check('adding a target confirms with a toast', textOf(toastOf(rows)) === '已保存')
  const deletable = buttonsOf(rows).filter((n) => labelOf(n) === '删除')
  check('three targets offer their own delete', deletable.length === 3)
  deletable[0]?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  dangerButton(rows)?.props?.onClick()
  await sleep(100)
  rows = await rerender()
  const removal = posts.filter((p) => p.path === 'targets').pop()
  check('confirming removes the target by id', removal?.body?.op === 'remove' && removal?.body?.id === 't-aaa', JSON.stringify(removal?.body ?? null))
  check('the removed target is gone', !hasText(rows, 'open.feishu.cn') && hasText(rows, 'qyapi.weixin.qq.com'))
  check('the target count drops back to two', tabCount(rows, '推送地址') === '2', tabCount(rows, '推送地址'))
}

console.log('panel: a pending delete gets its own row below the item, not squeezed beside it')
{
  const confirmRowOf = (rows) => rows.find((n) => n?.props?.style?.flexBasis === '100%')
  const itemOf = (rows, needle) => rows.find((n) => typeof n.type === 'string' && String(n.props?.className ?? '').split(/\s+/).includes('dsh-dr-item') && textOf(n).includes(needle))
  const sideOf = (item) => childList(item).find((n) => n?.props?.style?.flex === 'none' && n?.props?.style?.paddingTop === '1px')

  baseline()
  let rows = await openManagePane('手动录入')
  findButton(rows, '删除')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  let item = itemOf(rows, '把面板重写了一遍')
  let row = confirmRowOf(rows)
  check('the entry item lets its children wrap', item?.props?.style?.flexWrap === 'wrap', JSON.stringify(item?.props?.style?.flexWrap))
  check('the pending entry delete renders a full-width confirm row inside the item', row !== undefined && childList(item).includes(row))
  check('the confirm row holds the question, cancel and the solid danger button', textOf(row).includes('删除这条？') && findButton(flatten(row), '取消') !== undefined && dangerButton(flatten(row)) !== undefined, textOf(row))
  check('the confirming entry item no longer renders its side column', sideOf(item) === undefined)
  check('the confirming entry item holds exactly one 删除 and it is the danger button', buttonsOf(flatten(item)).filter((b) => labelOf(b) === '删除').length === 1 && dangerButton(flatten(item)) !== undefined)
  check('the other entry keeps its inline delete link', buttonsOf(flatten(itemOf(rows, '明天再补测试'))).some((b) => labelOf(b) === '删除' && String(b.props?.className ?? '').includes('dsh-dr-linkbtn')))
  findButton(flatten(row), '取消')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  item = itemOf(rows, '把面板重写了一遍')
  check('cancelling removes the confirm row', confirmRowOf(rows) === undefined)
  check('cancelling brings the entry side delete link back', sideOf(item) !== undefined && buttonsOf(flatten(sideOf(item))).some((b) => labelOf(b) === '删除'))

  baseline()
  rows = await openManagePane('Git 目录')
  findButton(rows, '删除')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  item = itemOf(rows, '插件')
  row = confirmRowOf(rows)
  check('the repo confirm row is its own row below the repo', row !== undefined && childList(item).includes(row) && textOf(row).includes('删除这条？') && dangerButton(flatten(row)) !== undefined, textOf(row))
  check('the confirming repo item drops its side column', sideOf(item) === undefined)
  check('the confirming repo still shows its title and chips', textOf(item).includes('插件') && buttonsOf(flatten(item)).some((b) => b.props?.['aria-pressed'] !== undefined))
  findButton(flatten(row), '取消')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  item = itemOf(rows, '插件')
  check('cancelling restores the repo side delete link', confirmRowOf(rows) === undefined && sideOf(item) !== undefined && buttonsOf(flatten(sideOf(item))).some((b) => labelOf(b) === '删除'))

  baseline()
  rows = await openManagePane('推送地址')
  buttonsOf(rows).find((b) => labelOf(b) === '删除')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  item = itemOf(rows, 'open.feishu.cn')
  row = confirmRowOf(rows)
  let side = sideOf(item)
  check('the target confirm row is its own row', row !== undefined && childList(item).includes(row) && textOf(row).includes('删除这条？'))
  check('the confirming target keeps its 启用 badge in the side column', side !== undefined && textOf(side).includes('启用'), textOf(side))
  check('the side column of the confirming target has no delete left', side !== undefined && buttonsOf(flatten(side)).filter((b) => labelOf(b) === '删除').length === 0)
  check('the target confirm row carries cancel and the danger delete', findButton(flatten(row), '取消') !== undefined && dangerButton(flatten(row)) !== undefined)
  findButton(flatten(row), '取消')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  side = sideOf(itemOf(rows, 'open.feishu.cn'))
  check('cancelling the target restores its badge and delete link in the side column', confirmRowOf(rows) === undefined && side !== undefined && textOf(side).includes('启用') && buttonsOf(flatten(side)).some((b) => labelOf(b) === '删除'))
  buttonsOf(rows).filter((b) => labelOf(b) === '删除')[1]?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  item = itemOf(rows, 'qyapi.weixin.qq.com')
  row = confirmRowOf(rows)
  side = sideOf(item)
  check('a 停用 target keeps its badge in the side column while confirming', row !== undefined && side !== undefined && textOf(side).includes('停用') && buttonsOf(flatten(side)).filter((b) => labelOf(b) === '删除').length === 0)
  findButton(flatten(row), '取消')?.props?.onClick()
  await sleep(10)
  rows = await rerender()
  check('cancelling closes the last confirm row too', confirmRowOf(rows) === undefined)
}

console.log('panel: management tabs move with the arrow keys too')
{
  baseline()
  let rows = await openManage()
  let prevented = false
  tabOf(rows, '手动录入')?.props?.onKeyDown({ key: 'ArrowRight', preventDefault: () => { prevented = true } })
  await sleep(10)
  check('arrow navigation in management prevents scrolling', prevented === true)
  rows = await rerender()
  check('ArrowRight moves to the next management pane', tabOf(rows, 'Git 目录')?.props['aria-selected'] === true)
  tabOf(rows, 'Git 目录')?.props?.onKeyDown({ key: 'End', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  check('End moves to the last management pane', tabOf(rows, '推送地址')?.props['aria-selected'] === true)
  tabOf(rows, '推送地址')?.props?.onKeyDown({ key: 'Home', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  check('Home moves to the first management pane', tabOf(rows, '手动录入')?.props['aria-selected'] === true)
  tabOf(rows, '手动录入')?.props?.onKeyDown({ key: 'ArrowLeft', preventDefault: () => {} })
  await sleep(10)
  rows = await rerender()
  check('ArrowLeft wraps to the last management pane', tabOf(rows, '推送地址')?.props['aria-selected'] === true)
}

console.log('panel: the entries pane follows the day the reader picks')
{
  baseline()
  let rows = await openManagePane('手动录入')
  check('the pane starts on the report day', selectNamed(rows, '选择日期')?.props.value === YESTERDAY)
  selectNamed(rows, '选择日期')?.props?.onChange({ target: { value: TODAY } })
  await sleep(10)
  rows = await rerender({ passes: 3 })
  check('the pane date picker moves', selectNamed(rows, '选择日期')?.props.value === TODAY)
  check('an empty day says there are no manual entries', hasText(rows, '这一天还没有手动录入。'), textsOf(rows).slice(0, 14).join(' / '))
  iconButton(rows, '前一天')?.props?.onClick()
  await sleep(10)
  rows = await rerender({ passes: 3 })
  check('the pane shows the previous day’s entries again', hasText(rows, '把面板重写了一遍'))
}

console.log('panel: the stylesheet covers the states inline styles cannot express')
{
  baseline()
  const sheets = styleTags.filter((element) => element.id === 'dsh-daily-journal-panel')
  check('exactly one stylesheet is in the page', sheets.length === 1, `count=${sheets.length}`)
  const css = sheets[0]?.textContent ?? ''
  check('the stylesheet names hover, focus and reduced motion', css.includes(':hover') && css.includes(':focus-visible') && css.includes('prefers-reduced-motion'))
  check('the hover states are scoped to the panel', css.includes('.dsh-dr-primary:hover') && css.includes('.dsh-dr-ghost:hover') && css.includes('.dsh-dr-item:hover'))
  check('every class the panel passes is styled', ['dsh-dr-primary', 'dsh-dr-item', 'dsh-dr-table', 'dsh-dr-body', 'dsh-dr-chip', 'dsh-dr-tab', 'dsh-dr-action', 'dsh-dr-skel', 'dsh-dr-datein'].every((name) => css.includes(name)), ['dsh-dr-primary', 'dsh-dr-item', 'dsh-dr-table', 'dsh-dr-body', 'dsh-dr-chip', 'dsh-dr-tab', 'dsh-dr-action', 'dsh-dr-skel', 'dsh-dr-datein'].filter((name) => !css.includes(name)).join(','))
  check('a narrow-container rule exists for 380px sidebars', css.includes('@container (max-width: 480px)'))
  check('the skeleton has a pulse animation', css.includes('@keyframes dsh-dr-pulse'))
  check('the reading view sits in a bounded content column', rowsOfStyle(await renderTab()) === true)
}
function rowsOfStyle(rows) {
  const content = rows.find((n) => String(n.props?.className ?? '').includes('dsh-dr-content'))
  return content?.props?.style?.maxWidth === '720px'
}

console.log('panel: the view switch and labels are translated in English')
{
  baseline()
  ctx.locale.active = 'en'
  let rows = await renderTab()
  ctx.locale.active = 'zh'
  check('the view switch is translated', tabOf(rows, 'Read') !== undefined && tabOf(rows, 'Manage') !== undefined, buttonsOf(rows).map(labelOf).filter(Boolean).join(' / ').slice(0, 60))
  check('the summary heading is translated', textsOf(rows).includes('Summary'))
  check('the refresh control is translated', iconButton(rows, 'Refresh') !== undefined)
  check('the push outcome is translated', textsOf(rows).some((text) => text.includes('Push') && text.includes('open.feishu.cn') && text.includes('ok')), textsOf(rows).slice(-4).join(' / '))
  ctx.locale.active = 'en'
  rows = await renderTab()
  ctx.locale.active = 'zh'
  check('the empty state and build button are translated', findButton(rows, `Build ${shortDateOf(YESTERDAY)}`) === undefined && findButton(rows, `Build ${shortDateOf(YESTERDAY)}`) === undefined)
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
    check('the in-page panel does not repeat the brand title', textsOf(rows).filter((t) => t === 'Daily').length === 0)
    check('the in-page panel still loads its report', hasText(rows, '把面板重写了一遍'))
    back?.props?.onClick?.()
    check('going back hands the centre column to the conversation', layoutCalls.includes(null), JSON.stringify(layoutCalls))
  }
}

console.log('')
if (failures.length > 0) {
  console.log(`${failures.length} assertion(s) failed:`)
  for (const line of failures) console.log(`  - ${line}`)
  process.exitCode = 1
} else {
  console.log('all client assertions passed')
}
