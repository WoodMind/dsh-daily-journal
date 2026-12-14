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
const requests = []
const stored = { date: '2026-11-30', from: 1, to: 2, markdown: '## 今日完成\n\n- 旧', stats: { sessions: 1, turns: 1, filesChanged: 0, commits: 0 } }
const sandbox = {
  window: { __ModuleLoader__: { load: (spec) => { loaded = spec } } },
  document: { baseURI: 'dsh-app://app/' },
  fetch: async (url, init) => {
    const method = String(url).split('/').pop().split('?')[0]
    requests.push({ method, body: init?.body ? JSON.parse(init.body) : undefined })
    // Server state: the build persists a record, and a later GET returns it.
    if (method === 'build') {
      const day = JSON.parse(init.body).date
      Object.assign(stored, { date: day, markdown: '## 今日完成\n\n- 新生成', stats: { sessions: 5, turns: 9, filesChanged: 20, commits: 0 } })
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, report: { ...stored } }) }
    }
    const replies = {
      list: { ok: true, reports: [{ date: stored.date }] },
      targets: { ok: true, targets: [] },
      repos: { ok: true, repos: [] },
      entries: { ok: true, entries: [] },
      config: { ok: true, config: { scheduleEnabled: true, scheduleTime: '09:00' } },
    }
    const body = replies[method] ?? { ok: true, report: { ...stored } }
    return { ok: true, status: 200, text: async () => JSON.stringify(body) }
  },
  console, URL, JSON, Date, String, Number, Array, Object, Set, Promise, Math,
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(code, sandbox)
const exported = loaded.factory((n) => { if (n === 'react') return React; throw new Error(n) })
const regs = []
const ctx = {
  effect(fn) { fn() },
  locale: { active: 'zh', register: () => () => {} },
  slots: { inject: (_n, cb) => cb(), register: (spec, component) => { regs.push({ spec, component }); return () => {} } },
  inject: (_d, cb) => cb({ get: () => ({ register: () => () => {} }) }),
  get: () => undefined,
}
exported.apply(ctx)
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

let rows = []
for (let pass = 0; pass < 4; pass += 1) {
  for (const fn of React.effects) fn()
  await new Promise((r) => setTimeout(r, 30))
  cursor = 0; React.effects.length = 0
  rows = flatten(tab.component(props))
}
const pick = (list) => list.filter((n) => n.text).map((n) => n.text)
console.log('before build, date banner:', pick(rows).find((t) => /^\d{4}-\d{2}-\d{2}$/.test(t)))

// The build button names the day it builds, so it matches on its prefix.
const buildBtn = rows.find((n) => n.type === 'button' && String(n.children?.[0] ?? '').startsWith('生成'))
console.log('build button present:', buildBtn !== undefined, '| disabled:', buildBtn?.props.disabled)
buildBtn.props.onClick()
for (let pass = 0; pass < 5; pass += 1) {
  for (const fn of React.effects) fn()
  await new Promise((r) => setTimeout(r, 30))
  cursor = 0; React.effects.length = 0
  rows = flatten(tab.component(props))
}
console.log('build request:', JSON.stringify(requests.filter((r) => r.method === 'build')))
console.log('stored after build:', JSON.stringify(stored))
console.log('get requests:', JSON.stringify(requests.filter((r) => r.method.startsWith('get')).map((r) => r.method)))
const after = pick(rows)
console.log('status line:', after.find((t) => t.startsWith('已生成')))
console.log('banner dates:', after.filter((t) => /^\d{4}-\d{2}-\d{2}$/.test(t)).join(', '))
console.log('body tail:', after.slice(-14).join(' | '))
console.log('shows new content:', after.some((t) => t.includes('新生成')))
console.log('shows old content:', after.some((t) => t.includes('旧')))
