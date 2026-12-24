/**
 * A day without a report — outside a browser.
 *
 * The host answers `list` with no reports and `get` with 404. That 404 is the
 * normal morning state, so the panel must paint its empty state — not an
 * error banner, not a skeleton stuck on 「加载中」. The primary action is the
 * build button for the selected day; everything that needs a report stays
 * hidden until one exists.
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let loaded = null
const cells = []
let cursor = 0
const React = {
  createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children }, children }),
  useState(initial) { const i = cursor++; if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial; return [cells[i], (next) => { cells[i] = typeof next === 'function' ? next(cells[i]) : next }] },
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
const requests = []
const sandbox = {
  window: { __ModuleLoader__: { load: (spec) => { loaded = spec } } },
  document: { baseURI: 'dsh-app://app/' },
  setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); if (timer && typeof timer.unref === 'function') timer.unref(); return timer },
  clearTimeout: (timer) => clearTimeout(timer),
  fetch: async (url) => {
    const u = String(url)
    const method = u.slice(u.indexOf('daily-report/api/') + 'daily-report/api/'.length).split('?')[0]
    requests.push(method)
    const reply = (status, payload) => ({ ok: status < 400, status, text: async () => JSON.stringify(payload) })
    if (method === 'get') return reply(404, { ok: false, error: 'not found' })
    if (method === 'list') return reply(200, { ok: true, reports: [] })
    if (method === 'config') return reply(200, { ok: true, config: { scheduleEnabled: true, scheduleTime: '09:00' } })
    if (method === 'entries') return reply(200, { ok: true, entries: [] })
    if (method === 'targets') return reply(200, { ok: true, targets: [] })
    if (method === 'repos') return reply(200, { ok: true, repos: [] })
    return reply(200, { ok: true })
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
  if (typeof node === 'object') { if (typeof node.type === 'function') return flatten(node.type(node.props), out); out.push(node); for (const child of node.children ?? []) flatten(child, out) }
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
const textOf = (node) => {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}
const buttons = (rows) => rows.filter((n) => n.type === 'button')

const failures = []
function check(name, condition, detail = '') {
  if (condition) { console.log(`  ok   ${name}`); return }
  failures.push(`${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
  console.log(`  FAIL ${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
}

console.log('empty: a day without a report is a calm empty state')
const rows = await render(4)
const texts = textsOf(rows)
check('the report was asked for and answered 404', requests.some((r) => r === 'get'), requests.join(','))
check('no error banner is raised by the 404', !rows.some((n) => n.props?.role === 'alert') && !texts.some((t) => t.includes('not found') || t.includes('操作失败')), texts.slice(0, 12).join(' / '))
check('the empty hint names the state', texts.includes('这一天还没有日报'), texts.slice(0, 12).join(' / '))
check('the loading skeleton is gone', !texts.some((t) => t.includes('加载中')) && !rows.some((n) => String(n.props?.className ?? '').includes('dsh-dr-skel')), texts.slice(0, 12).join(' / '))
const picker = rows.find((n) => n.type === 'select' && n.props?.['aria-label'] === '选择日期')
check('the picker opens on today and marks it not built', picker?.props.value === today && (picker.children ?? []).flat(Infinity).some((option) => String(option.children?.[0] ?? '').includes(today.slice(5)) && String(option.children?.[0] ?? '').includes('未生成')), picker?.props.value)
const buildCard = buttons(rows).find((n) => textOf(n) === `生成 ${today.slice(5)}`)
check('the empty block keeps its primary action naming the selected day', buildCard !== undefined && String(buildCard.props?.className ?? '').includes('dsh-dr-primary') && buildCard.props.disabled !== true, textOf(buildCard ?? {}))
check('the empty block action names the selected day in its tooltip', buildCard?.props.title === `生成 ${today.slice(5)} 的日报` && buildCard?.props['aria-label'] === undefined, `${buildCard?.props.title} / ${buildCard?.props['aria-label']}`)
// L-02: an empty day has no permanent action row at all — the empty block's
// primary button is the single generate affordance (no stats, no 导出/同步日历/推送).
check('an empty day shows no permanent action row', !rows.some((n) => String(n.props?.className ?? '').includes('dsh-dr-actions')))
check('an empty day shows no stat tiles', !rows.some((n) => String(n.props?.className ?? '').includes('dsh-dr-stat')))
check('the empty state says when the next report is due (today, not yesterday)', texts.some((t) => t.includes('每天 09:00 自动生成当天的日报')), texts.slice(0, 16).join(' / '))
check('actions that need a report are absent on an empty day', ['导出', '同步日历', '推送'].every((label) => buttons(rows).find((n) => textOf(n) === label) === undefined), texts.slice(0, 16).join(' / '))
check('no detail tabs are drawn for an empty day', !rows.some((n) => n.props?.role === 'tablist' && n.props?.['aria-label'] === '日报内容分类'))

console.log('')
if (failures.length > 0) {
  console.log(`${failures.length} assertion(s) failed:`)
  for (const line of failures) console.log(`  - ${line}`)
  process.exitCode = 1
} else {
  console.log('all empty assertions passed')
}
