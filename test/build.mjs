/**
 * Building a day from the empty state — outside a browser.
 *
 * The panel opens on today when today has no report, says so, and offers one
 * primary action: 「生成 MM-DD」. The fake host below keeps a single stored
 * record; the report is only readable (GET 200) after the build wrote it.
 * What this checks: the 404 before the build reads as an empty day rather than
 * an error, the build posts the selected day, and the returned record replaces
 * the empty state with the new content plus a toast that names the day.
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let loaded = null
const cells = []
let cursor = 0
const React = {
  createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children }, children }),
  useState(initial) {
    const i = cursor++
    if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial
    return [cells[i], (next) => { cells[i] = typeof next === 'function' ? next(cells[i]) : next }]
  },
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  effects: [],
  useEffect: (fn) => { React.effects.push(fn) },
}

const today = (() => {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
})()
const short = today.slice(5)

/** The single record the fake host stores. Null until the build writes it. */
let stored = null
const requests = []
const sandbox = {
  window: { __ModuleLoader__: { load: (spec) => { loaded = spec } } },
  document: { baseURI: 'dsh-app://app/' },
  setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); if (timer && typeof timer.unref === 'function') timer.unref(); return timer },
  clearTimeout: (timer) => clearTimeout(timer),
  fetch: async (url, init) => {
    const u = String(url)
    const method = u.slice(u.indexOf('daily-report/api/') + 'daily-report/api/'.length).split('?')[0]
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    requests.push({ method, body })
    const reply = (status, payload) => ({ ok: status < 400, status, text: async () => JSON.stringify(payload) })
    if (method === 'list') {
      return reply(200, { ok: true, reports: stored === null ? [] : [{ date: stored.date, status: 'ready', updatedAt: stored.updatedAt, stats: stored.stats }] })
    }
    if (method === 'build') {
      // Server state: the build persists a record, and a later GET returns it.
      stored = {
        date: body.date,
        updatedAt: Date.now(),
        from: 1,
        to: 2,
        markdown: '## 今日完成\n\n- 新生成\n\n### 腾讯会议\n\n- 09:30–10:15 · 周例会（45 分钟）',
        snapshot: {
          meetings: [{ id: 'build-meeting-1', code: '555666', subject: '周例会', start: new Date(2026, 11, 29, 9, 30).getTime(), end: new Date(2026, 11, 29, 10, 15).getTime(), durationMinutes: 45 }],
          meetingStatus: { ok: true, code: 'ok', error: '', at: Date.now(), count: 1 },
        },
        stats: { sessions: 5, turns: 9, filesChanged: 20, commits: 0 },
        pushes: [],
      }
      return reply(200, { ok: true, report: stored })
    }
    if (method === 'get') {
      const wanted = decodeURIComponent(u.slice(u.indexOf('date=') + 5))
      if (stored === null || stored.date !== wanted) return reply(404, { ok: false, error: 'not found' })
      return reply(200, { ok: true, report: stored })
    }
    const replies = {
      targets: { ok: true, targets: [] },
      repos: { ok: true, repos: [] },
      entries: { ok: true, entries: [] },
      config: { ok: true, config: { scheduleEnabled: true, scheduleTime: '09:00' } },
    }
    return reply(200, replies[method] ?? { ok: true })
  },
  console, URL, JSON, Date, String, Number, Array, Object, Set, Promise, Math,
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(code, sandbox)
const exported = loaded.factory((n) => { if (n === 'react') return React; throw new Error(n) })
const regs = []
exported.apply({
  effect(fn) { fn() },
  locale: { active: 'zh', register: () => () => {} },
  slots: { inject: (_n, cb) => cb(), register: (spec, component) => { regs.push({ spec, component }); return () => {} } },
  inject: (_d, cb) => cb({ get: () => ({ register: () => () => {} }) }),
  get: () => undefined,
})
const tab = regs.find((r) => r.spec.name === 'sidebar.right.pane.tab')
const props = tab.spec.inject('s')

function flatten(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const n of node) flatten(n, out); return out }
  if (typeof node === 'string' || typeof node === 'number') { out.push({ text: String(node) }); return out }
  if (typeof node === 'object') {
    if (typeof node.type === 'function') return flatten(node.type(node.props), out)
    out.push(node)
    for (const child of node.children ?? []) flatten(child, out)
  }
  return out
}
async function render(passes = 4) {
  let rows = []
  for (let pass = 0; pass < passes; pass += 1) {
    for (const fn of React.effects.splice(0)) fn()
    await new Promise((resolve) => setTimeout(resolve, 30))
    cursor = 0
    rows = flatten(tab.component(props))
  }
  return rows
}
const textsOf = (rows) => rows.filter((n) => n.text !== undefined).map((n) => n.text)
const hasText = (rows, needle) => textsOf(rows).some((text) => text.includes(needle))
const textOf = (node) => {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}
const buttons = (rows) => rows.filter((n) => n.type === 'button')
const button = (rows, predicate) => buttons(rows).find(predicate)

const failures = []
function check(name, condition, detail = '') {
  if (condition) { console.log(`  ok   ${name}`); return }
  failures.push(`${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
  console.log(`  FAIL ${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
}

console.log('build: an empty today is a state, not an error')
let rows = await render(4)
let texts = textsOf(rows)
check('the panel opens on today', rows.some((n) => n.type === 'select' && n.props.value === today))
check('a 404 on the report is not painted as an error', !rows.some((n) => n.props?.role === 'alert') && !texts.some((t) => t.includes('not found')), texts.slice(0, 8).join(' / '))
check('the empty state says this day has no report', texts.includes('这一天还没有日报'), texts.slice(0, 10).join(' / '))
const buildBtn = button(rows, (n) => textOf(n) === `生成 ${short}`)
check('the build button names the day it builds', textOf(buildBtn ?? {}) === `生成 ${short}`, textOf(buildBtn ?? {}))
check('the build button is enabled', buildBtn !== undefined && buildBtn.props.disabled !== true)
check('nothing was posted yet', requests.every((r) => r.body === undefined), JSON.stringify(requests))

console.log('build: clicking it asks the host and adopts the returned record')
buildBtn?.props?.onClick()
await new Promise((resolve) => setTimeout(resolve, 80))
rows = await render(5)
texts = textsOf(rows)
const built = requests.filter((r) => r.method === 'build')
check('exactly one build was requested', built.length === 1, JSON.stringify(built))
check('the build asked for the selected day', built[0]?.body?.date === today, JSON.stringify(built[0]?.body ?? null))
check('a toast announces the build with its stats', texts.some((t) => t === `已生成 · ${today} · 5 会话 · 9 轮次 · 20 文件 · 0 提交`), texts.slice(-4).join(' / '))
check('the returned report is shown', hasText(rows, '新生成'), texts.slice(0, 20).join(' / '))
check('a built report carrying a tmeet meeting renders its 腾讯会议 subsection', hasText(rows, '腾讯会议') && hasText(rows, '周例会'), texts.slice(0, 24).join(' / '))
check('the meeting line keeps its time range and duration', hasText(rows, '09:30–10:15 · 周例会（45 分钟）'), texts.slice(0, 24).join(' / '))
check('the old report is not shown', !hasText(rows, '旧'))
check('the date heading now names the built day', rows.some((n) => n.type === 'h1') && !hasText(rows, '这一天还没有日报'))
check('the stats in the masthead come from the returned record', ['5', '9', '20', '0'].every((value) => texts.includes(value)), texts.slice(0, 20).join(' / '))
check('a numeric from/to is rendered as a HH:mm window', texts.some((t) => /^\d{2}:\d{2} – \d{2}:\d{2}( · 更新于 \d{2}:\d{2})?$/.test(t)), texts.slice(0, 12).join(' / '))
check('the empty state is gone and the report actions are present', !texts.includes('这一天还没有日报') && button(rows, (n) => textOf(n) === '导出') !== undefined, texts.slice(0, 20).join(' / '))

console.log('')
if (failures.length > 0) {
  console.log(`${failures.length} assertion(s) failed:`)
  for (const line of failures) console.log(`  - ${line}`)
  process.exitCode = 1
} else {
  console.log('all build assertions passed')
}
