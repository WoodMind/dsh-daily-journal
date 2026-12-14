import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let loaded = null
const cells = []
let cursor = 0
const React = {
  createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children }, children }),
  useState(initial) { const i = cursor++; if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial; return [cells[i], (n) => { cells[i] = typeof n === 'function' ? n(cells[i]) : n }] },
  useCallback: (fn) => fn, useMemo: (fn) => fn(), effects: [], useEffect: (fn) => { React.effects.push(fn) },
}
const sandbox = {
  window: { __ModuleLoader__: { load: (spec) => { loaded = spec } } },
  document: { baseURI: 'dsh-app://app/' },
  fetch: async (url) => {
    const method = String(url).split('/').pop().split('?')[0]
    if (method === 'get') return { ok: false, status: 404, text: async () => JSON.stringify({ ok: false, error: 'not found' }) }
    if (method === 'list') return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, reports: [] }) }
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, targets: [], repos: [], entries: [] }) }
  },
  console, URL, JSON, Date, String, Number, Array, Object, Set, Promise, Math,
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(code, sandbox)
const exported = loaded.factory((n) => { if (n === 'react') return React; throw new Error(n) })
const regs = []
exported.apply({
  effect(fn) { fn() }, locale: { active: 'zh', register: () => () => {} },
  slots: { inject: (_n, cb) => cb(), register: (spec, component) => { regs.push({ spec, component }); return () => {} } },
  inject: (_d, cb) => cb({ get: () => ({ register: () => () => {} }) }), get: () => undefined,
})
const tab = regs.find((r) => r.spec.name === 'sidebar.right.pane.tab')
const props = tab.spec.inject('s')
function flatten(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const n of node) flatten(n, out); return out }
  if (typeof node === 'string' || typeof node === 'number') { out.push({ text: String(node) }); return out }
  if (typeof node === 'object') { if (typeof node.type === 'function') return flatten(node.type(node.props), out); out.push(node); for (const c of node.children ?? []) flatten(c, out) }
  return out
}
let rows = []
for (let pass = 0; pass < 4; pass += 1) {
  for (const fn of React.effects) fn()
  await new Promise((r) => setTimeout(r, 30))
  cursor = 0; React.effects.length = 0
  rows = flatten(tab.component(props))
}
const texts = rows.filter((n) => n.text).map((n) => n.text)
console.log('error banner:', texts.find((t) => t.includes('not found') || t.includes('操作失败')) ?? '(none)')
console.log('empty hint:', texts.find((t) => t.includes('还没有日报')) ?? '(none)')
console.log('build disabled:', rows.find((n) => n.type === 'button' && n.children?.[0] === '生成')?.props.disabled)
