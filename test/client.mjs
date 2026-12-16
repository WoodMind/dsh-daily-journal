/**
 * The panel, rendered outside a browser.
 *
 * The client file is plain React with no build step, so it can be run in a
 * `vm` against a tiny hook implementation and a fake `fetch`. That makes the
 * panel testable at all — and it is the only place where the wiring between
 * the toolbar, the date picker and the report body can be checked as a whole.
 *
 * The assertions here are about what a reader sees: which buttons exist, which
 * of them are disabled, what the date picker says about each day, and what the
 * error banner reads when the server refuses.
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let loaded = null

/**
 * A React stand-in with real enough semantics for one component.
 *
 * `cells` holds the hook state between renders, so a rerender keeps the state
 * the panel set — that is what makes the "the picker opens on ..." assertions
 * meaningful. `resetCells()` throws that state away, which is how a fresh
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
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    effects: [],
  }
  React.useEffect = (fn) => { React.effects.push(fn) }
  return React
}
const React = makeReact()

const TODAY = (() => {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
})()
const YESTERDAY = (() => {
  const now = new Date(Date.now() - 86400000)
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
})()
/** The short form the build button uses. */
const shortDateOf = (date) => date.slice(5)

const routes = []
/** Every POST the panel makes, so a test can say what was sent. */
const posts = []
/** What the fake server answers with; the tests change it per case. */
const server = {
  reports: [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 4, filesChanged: 12 } }],
  repos: [
    { id: 'r-aaa', path: '/Users/liyu/Desktop/插件', label: '插件', display: '~/Desktop/插件', enabled: true, categories: ['research'] },
  ],
  /** Set to an error message to make the next mutating call fail. */
  failWith: '',
  /** Set to make the day report missing. */
  reportMissing: false,
  /** Set to make the first load (the date list) fail. */
  listFails: false,
  /** The host-side settings the panel asks for. */
  config: { scheduleEnabled: true, scheduleTime: '09:00', calendarEnabled: true, calendarName: 'DSH 日报' },
}

/**
 * The `<style>` elements the panel injects.
 *
 * Enough of a document for `installPanelCss` to work, and no more: the panel
 * must survive a document that cannot take a stylesheet at all (a Host that
 * renders to a string), so both shapes are exercised.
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
  fetch: async (url, init) => {
    const u = String(url)
    routes.push(u.slice(u.indexOf('daily-report/api/')))
    if (init?.method === 'POST') {
      const payload = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
      const path = u.slice(u.indexOf('daily-report/api/'))
      posts.push({ path, body: payload })
      if (server.failWith.length > 0) {
        return { ok: false, status: 500, text: async () => JSON.stringify({ ok: false, error: server.failWith }) }
      }
      // Saving a directory keeps its new life areas, the way the real host
      // would, so the reload the panel does afterwards sees them.
      if (path.endsWith('/repos') && payload?.categories !== undefined) {
        const target = server.repos.find((row) => row.id === payload.id || row.path === payload.path)
        if (target !== undefined) {
          target.categories = Array.isArray(payload.categories) ? payload.categories.slice() : []
        }
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, file: '/tmp/report.md', calendar: { ok: true }, results: [] }) }
    }
    let body
    if (u.includes('/targets')) {
      body = { ok: true, targets: [
        { id: 't-aaa', kind: 'feishu', label: 'open.feishu.cn', enabled: true, url: '…/abc…456' },
        { id: 't-bbb', kind: 'wecom', label: 'qyapi.weixin.qq.com', enabled: false, url: '…/send' },
      ] }
    } else if (u.includes('/repos')) {
      body = { ok: true, repos: server.repos }
    } else if (u.includes('/entries')) {
      body = { ok: true, entries: [
        { id: 'e-aaa', date: '2026-11-30', kind: 'done', text: '把面板重写了一遍' },
        { id: 'e-bbb', date: '2026-11-30', kind: 'note', text: '明天再补测试' },
      ] }
    } else if (u.includes('/list')) {
      if (server.listFails) {
        return { ok: false, status: 403, text: async () => JSON.stringify({ ok: false, error: 'forbidden' }) }
      }
      body = { ok: true, reports: server.reports }
    } else if (u.includes('/config')) {
      body = { ok: true, config: server.config }
    } else if (u.includes('/get?date=')) {
      const wanted = decodeURIComponent(u.slice(u.indexOf('/get?date=') + '/get?date='.length))
      const row = server.reports.find((r) => r.date === wanted)
      if (row === undefined || server.reportMissing) {
        return { ok: false, status: 404, text: async () => JSON.stringify({ ok: false, error: 'not found' }) }
      }
      body = { ok: true, report: {
        date: row.date,
        updatedAt: row.updatedAt ?? Date.now(),
        stats: { sessions: 4, turns: 5, filesChanged: 12, commits: 1 },
        pushes: [{ target: 'open.feishu.cn', ok: true, at: Date.now() }],
        markdown: `# 日报 · ${row.date}\n\n> 4 个会话 · 5 轮\n\n## 今日完成\n\n- 把面板重写了一遍\n- \`index.js\` 加了 ics 导出\n\n## 改动文件\n\n| 文件 | 次数 |\n| --- | --- |\n| a.js | 3 |\n| b.js | 1 |\n`,
      } }
    } else {
      body = { ok: true, report: { date: '2026-11-30', stats: {}, markdown: '' } }
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(body) }
  },
  console, URL, JSON, Date, String, Number, Array, Object, Set, Promise, Math,
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(code, sandbox)
const exports = loaded.factory((n) => { if (n === 'react') return React; throw new Error(n) })

const slotRegs = []
const ctx = {
  effect(fn) { fn() },
  locale: { active: 'zh', register: () => () => {} },
  slots: { inject: (_n, cb) => cb(), register: (spec, component) => { slotRegs.push({ spec, component }); return () => {} } },
  inject: (_deps, cb) => cb({ get: () => ({ register: () => () => {} }) }),
  get: (name) => (name === 'layout' ? { selectPanel: () => {} } : undefined),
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
 * Render the panel and let its effects settle.
 * @param {object} options - `fresh` starts from an empty panel (a new mount),
 *   `passes` is how many render/effect rounds to run.
 * @returns {Promise<Array<object>>} the flattened tree of the last round.
 */
async function renderTab({ fresh = true, passes = 4 } = {}) {
  const tab = slotRegs.find((r) => r.spec.name === 'sidebar.right.pane.tab')
  const tabProps = tab.spec.inject('session-123')
  if (fresh) React.resetCells()
  React.reset()
  React.effects.length = 0
  let rows = []
  for (let pass = 0; pass < passes; pass += 1) {
    for (const fn of React.effects) fn()
    await new Promise((r) => setTimeout(r, 30))
    React.reset()
    React.effects.length = 0
    rows = flatten(tab.component(tabProps))
  }
  return rows
}

/** Re-render without discarding the state the panel already holds. */
async function rerender() {
  return renderTab({ fresh: false })
}

const buttonsOf = (rows) => rows.filter((n) => n.type === 'button')
/**
 * Everything a node renders, however deeply it nests.
 *
 * A button is not always one string child: the pane toggles are a label, a
 * count badge and a caret, and matching on `children[0]` alone would have said
 * their text was "[object Object]".
 */
const textOf = (node) => {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}
const labelOf = (node) => textOf(node)
const findButton = (rows, label) => buttonsOf(rows).find((n) => labelOf(n) === label)
/** The build button names the day it builds, so it matches on its prefix. */
const findBuild = (rows) => buttonsOf(rows).find((n) => labelOf(n).startsWith('生成'))
/** The pane toggles carry a count, so they match on their name alone. */
const findToggle = (rows, name) => buttonsOf(rows).find((n) => labelOf(n).startsWith(name))
const selectsOf = (rows) => rows.filter((n) => n.type === 'select')
/** The text of every option of a select, however the children are nested. */
const optionTexts = (select) =>
  (select.children ?? []).flat(Infinity).map((option) => String(option.children?.[0] ?? ''))

// --- the panel as it opens ---------------------------------------------
console.log('panel: opens on the day worth reading')
{
  server.reports = [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 4, filesChanged: 12 } }]
  const rows = await renderTab()
  const picker = selectsOf(rows)[0]
  check('opens on yesterday when today has no report', picker?.props.value === YESTERDAY, `value=${picker?.props.value}`)
  const texts = optionTexts(picker ?? { children: [] })
  check('the picker says what each day holds', texts.some((text) => text.includes('4') && text.includes('12')), texts.join(' / '))
  check('a day without a report says so', texts.some((text) => text.includes('未生成')), texts.join(' / '))
}

console.log('panel: opens on today when today has a report')
{
  server.reports = [
    { date: TODAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 2, filesChanged: 3 } },
    { date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 4, filesChanged: 12 } },
  ]
  const rows = await renderTab()
  const picker = selectsOf(rows)[0]
  check('opens on today', picker?.props.value === TODAY, `value=${picker?.props.value}`)
}

console.log('panel: actions that need a report are disabled without one')
{
  server.reports = [{ date: YESTERDAY, status: 'ready', updatedAt: Date.now(), stats: { sessions: 4, filesChanged: 12 } }]
  server.reportMissing = true
  const rows = await renderTab()
  for (const label of ['导出', '同步日历', '推送']) {
    const button = findButton(rows, label)
    check(`"${label}" is disabled without a report`, button?.props.disabled === true, `disabled=${button?.props.disabled}`)
    check(`"${label}" says why`, String(button?.props.title ?? '').includes('没有日报'), `title=${button?.props.title}`)
  }
  check('"生成" stays available', findBuild(rows)?.props.disabled !== true)
  check('the build button names its day', labelOf(findBuild(rows) ?? {}).includes(shortDateOf(YESTERDAY)), labelOf(findBuild(rows) ?? {}))
  server.reportMissing = false
}

console.log('panel: the report body carries the day, the update time and the push outcome')
{
  const rows = await renderTab()
  const texts = rows.filter((n) => n.text).map((n) => n.text)
  check('the day is stated', texts.includes(YESTERDAY), texts.slice(0, 8).join(' / '))
  check('the update time is stated', texts.some((text) => text.startsWith('更新于')), texts.slice(0, 8).join(' / '))
  check('the push outcome is stated', texts.some((text) => text.includes('open.feishu.cn') && text.includes('成功')), texts.slice(0, 8).join(' / '))
}

console.log('panel: the panel says when the next report is due')
{
  const rows = await renderTab()
  const texts = rows.filter((n) => n.text).map((n) => n.text)
  check('the schedule is stated', texts.some((text) => text.includes('09:00')), texts.slice(0, 8).join(' / '))
  server.config = { scheduleEnabled: false, scheduleTime: '09:00' }
  const off = await renderTab({ fresh: true })
  const offTexts = off.filter((n) => n.text).map((n) => n.text)
  check('a switched-off schedule says so', offTexts.some((text) => text.includes('自动生成已关闭')), offTexts.slice(0, 8).join(' / '))
  server.config = { scheduleEnabled: true, scheduleTime: '09:00' }
}

console.log('panel: the error banner reads like a sentence and can be dismissed')
{
  server.failWith = 'forbidden'
  let rows = await renderTab()
  // The failure only happens on a mutating call, so the button has to be used.
  findBuild(rows)?.props.onClick()
  await new Promise((r) => setTimeout(r, 60))
  rows = await rerender()
  const texts = rows.filter((n) => n.text).map((n) => n.text)
  check('a server key becomes a readable sentence', texts.some((text) => text.includes('请求被拒绝')), texts.slice(0, 6).join(' / '))
  const dismiss = buttonsOf(rows).find((n) => String(n.props?.title ?? '') === '关闭')
  check('the error can be dismissed', dismiss !== undefined)
  if (dismiss !== undefined) {
    dismiss.props.onClick()
    await new Promise((r) => setTimeout(r, 10))
    const after = await rerender()
    check('dismissing clears the banner', after.filter((n) => n.text).every((n) => !n.text.includes('请求被拒绝')))
  }
  server.failWith = ''
}

console.log('panel: the refresh button exists')
{
  const rows = await renderTab()
  check('"刷新" is there', findButton(rows, '刷新') !== undefined)
}

console.log('panel: a first load that fails does not sit on 「加载中」 forever')
{
  server.listFails = true
  let rows = await renderTab()
  const texts = rows.filter((n) => n.text).map((n) => n.text)
  check('the failure is reported as a sentence', texts.some((text) => text.includes('请求被拒绝')), texts.slice(0, 6).join(' / '))
  check('the loading line is gone', !texts.some((text) => text.includes('加载中')), texts.slice(0, 6).join(' / '))
  check(
    'no blank day chip is drawn',
    rows.every((n) => !(n.style?.width === '58px' && String(n.text ?? '').trim() === '')),
  )
  server.listFails = false
  rows = await renderTab()
  check('the next load recovers', rows.filter((n) => n.text).some((n) => n.text.includes('今日完成')))
}

console.log('panel: a directory can belong to several life areas at once')
{
  const rows = await renderTab()
  findToggle(rows, 'Git 目录')?.props.onClick()
  await new Promise((r) => setTimeout(r, 10))
  let paneRows = await rerender()
  const chips = buttonsOf(paneRows).filter((n) => ['工作', '学习', '个人研究'].includes(labelOf(n)))
  check('one directory shows three life-area chips', chips.length === 3, `count=${chips.length}`)
  const workChip = chips.find((n) => labelOf(n) === '工作')
  const researchChip = chips.find((n) => labelOf(n) === '个人研究')
  check('a chip that is off says so', workChip?.props?.['aria-pressed'] === false, `pressed=${workChip?.props?.['aria-pressed']}`)
  check('a chip that is on says so', researchChip?.props?.['aria-pressed'] === true, `pressed=${researchChip?.props?.['aria-pressed']}`)
  posts.length = 0
  workChip?.props?.onClick()
  await new Promise((r) => setTimeout(r, 80))
  const saved = posts.filter((entry) => entry.path.endsWith('/repos')).pop()
  check(
    'clicking a chip saves the whole list, keeping the other area',
    JSON.stringify(saved?.body?.categories) === JSON.stringify(['research', 'work']),
    JSON.stringify(saved?.body ?? null),
  )
  paneRows = await rerender()
  const pressed = buttonsOf(paneRows).filter((n) => n.props?.['aria-pressed'] === true).map((n) => labelOf(n))
  check('both chips are on after the save', pressed.includes('工作') && pressed.includes('个人研究'), pressed.join(' / '))
  // Clicking an area again takes it out; the other stays on.
  posts.length = 0
  buttonsOf(paneRows).filter((n) => labelOf(n) === '工作' && n.props?.['aria-pressed'] === true)[0]?.props?.onClick()
  await new Promise((r) => setTimeout(r, 80))
  const removed = posts.filter((entry) => entry.path.endsWith('/repos')).pop()
  check(
    'clicking an on chip removes only that area',
    JSON.stringify(removed?.body?.categories) === JSON.stringify(['research']),
    JSON.stringify(removed?.body ?? null),
  )
  server.repos[0].categories = ['research']
}

console.log('panel: the management panes give the input its own row')
{
  for (const paneName of ['手动录入', 'Git 目录', '推送地址']) {
    const rows = await renderTab()
    const button = findToggle(rows, paneName)
    if (button === undefined) { check(`pane "${paneName}" opens`, false); continue }
    button.props.onClick()
    await new Promise((r) => setTimeout(r, 10))
    const paneRows = await rerender()
    const inputs = paneRows.filter((n) => n.type === 'input')
    const form = inputs[0]?.props?.style
    check(`"${paneName}" input is full width`, form?.width === '100%', JSON.stringify(form?.width))
    check(`"${paneName}" has an input`, inputs.length === 1, `count=${inputs.length}`)
  }
}

console.log('panel: the states inline styles cannot express are injected')
{
  const sheets = styleTags.filter((element) => element.id === 'dsh-daily-journal-panel')
  check('exactly one stylesheet is in the page', sheets.length === 1, `count=${sheets.length}`)
  const css = sheets[0]?.textContent ?? ''
  check('the hover state is styled', css.includes('.dsh-dr-root button:hover'))
  check('the focus ring is styled', css.includes(':focus-visible'))
  check(
    'every class the panel passes is styled',
    ['dsh-dr-primary', 'dsh-dr-item', 'dsh-dr-table', 'dsh-dr-body'].every((name) => css.includes(name)),
    ['dsh-dr-primary', 'dsh-dr-item', 'dsh-dr-table', 'dsh-dr-body'].filter((name) => !css.includes(name)).join(','),
  )
  check('a reduced-motion block is present', css.includes('prefers-reduced-motion'))
}

console.log('')
if (failures.length > 0) {
  console.log(`${failures.length} assertion(s) failed:`)
  for (const line of failures) console.log(`  - ${line}`)
  process.exitCode = 1
} else {
  console.log('all client assertions passed')
}
