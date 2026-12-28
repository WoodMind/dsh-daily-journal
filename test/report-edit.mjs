/**
 * 0.5.1 independent acceptance for whole-report manual edits.
 *
 * Drives the real plugin through its routes against an in-memory storage
 * domain. Outbound webhooks and Calendar AppleScript are fake; this file never
 * starts tmeet, never reaches the network, and never touches the real profile.
 */
import { mkdtempSync, cpSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { simulatePlatform } from './support/platform.mjs'

const PLUGIN_SRC = fileURLToPath(new URL('..', import.meta.url))
const PROFILE = join(homedir(), '.dsh/profiles/desktop/node_modules')
const SCRATCH = mkdtempSync(join(tmpdir(), 'dailytest-051-'))
const PLUGIN_DIR = join(SCRATCH, 'plugin')

cpSync(PLUGIN_SRC, PLUGIN_DIR, {
  recursive: true,
  filter: (src) => !src.includes('/node_modules/') && !src.includes('/.git/'),
})
const scope = join(PLUGIN_DIR, 'node_modules', '@deepseek-ai')
mkdirSync(scope, { recursive: true })
symlinkSync(join(PROFILE, '@deepseek-ai/schemastery'), join(scope, 'schemastery'))
const stub = join(scope, 'dsh-tools')
mkdirSync(stub, { recursive: true })
writeFileSync(join(stub, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', exports: { '.': './index.js' } }))
writeFileSync(join(stub, 'index.js'), 'export function defineTool(options) { return options }\n')
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))

// 0.6.0 storage isolation: point the plugin's `openStore` auto backend at a
// private sqlite database inside this test's scratch dir (never the real
// ~/.dsh/storages/daily_report.db) and restore the env on exit.
const STORE_DIR = join(SCRATCH, 'store')
const savedDbEnv = process.env.DSH_DAILY_REPORT_DB
const savedJsonEnv = process.env.DSH_DAILY_REPORT_JSON
process.env.DSH_DAILY_REPORT_DB = join(STORE_DIR, 'daily_report.db')
process.env.DSH_DAILY_REPORT_JSON = join(STORE_DIR, 'daily_report.json')
process.on('exit', () => {
  if (savedDbEnv === undefined) delete process.env.DSH_DAILY_REPORT_DB
  else process.env.DSH_DAILY_REPORT_DB = savedDbEnv
  if (savedJsonEnv === undefined) delete process.env.DSH_DAILY_REPORT_JSON
  else process.env.DSH_DAILY_REPORT_JSON = savedJsonEnv
})

let failures = 0
let checks = 0
function check(name, condition, detail = '') {
  checks += 1
  if (condition) {
    console.log(`  ok   ${name}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
}
function same(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  check(name, a === e, `got ${a}, expected ${e}`)
}
function includesText(name, haystack, needle) {
  check(name, String(haystack).includes(needle), `missing ${JSON.stringify(needle)}`)
}
function excludesText(name, haystack, needle) {
  check(name, !String(haystack).includes(needle), `unexpected ${JSON.stringify(needle)}`)
}

const plugin = await import(pathToFileURL(join(PLUGIN_DIR, 'index.js')).href)
const { dayWindow } = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/dates.js')).href)
const { manualSections, scopedManualMarkdown } = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/manual.js')).href)

const recorded = { tools: [], routes: [], commands: [], schedules: [], effects: [] }
const makeTable = () => {
  const map = new Map()
  return {
    get: (k) => map.get(k),
    put: async (k, v) => { map.set(k, v) },
    entries: () => map.entries(),
    keys: () => [...map.keys()],
    get size() { return map.size },
    delete: async (k) => { map.delete(k) },
    deleteMany: async (ks) => { for (const k of ks) map.delete(k) },
    update: async (k, fn) => { map.set(k, fn(map.get(k))) },
  }
}
const namedTables = new Map()
const domain = {
  table: (name) => {
    if (!namedTables.has(name)) namedTables.set(name, makeTable())
    return namedTables.get(name)
  },
  close: async () => {},
}

// Fake subprocess: osascript succeeds and is captured; tmeet throws.
const subprocessCalls = []
const subprocess = {
  async resolveExecutable(name) {
    if (name === 'osascript') return '/usr/bin/osascript'
    return null
  },
  spawn(request) {
    subprocessCalls.push(request.argv)
    const exe = String(request.argv?.[0] ?? '')
    if (/osascript$/.test(exe)) {
      const stream = (text) => ({ readFrom: () => ({ text, nextOffset: text.length, lossy: false }) })
      return {
        done: Promise.resolve({ exitCode: 0, signal: null }),
        collected: { stdout: stream('created\n'), stderr: stream('') },
      }
    }
    throw new Error(`unexpected real subprocess: ${request.argv?.join(' ')}`)
  },
}
const tools = { register(def) { recorded.tools.push(def); return () => {} } }
const commands = { register(def) { recorded.commands.push(def); return () => {} } }
const schedule = {
  async list() { return { items: [], shown: 0, total: 0, limit: 200, offset: 0 } },
  async create(request) { recorded.schedules.push(request); return { record: request } },
}
const webServer = { register(route) { recorded.routes.push(route); return () => {} } }
const child = (extra) => ({
  effect(fn, label) { recorded.effects.push(label); const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
  provide() {},
  get(name) { return name === 'subprocess' ? subprocess : extra[name] },
  logger: console,
  ...extra,
})

// Mutable session fixtures let one build see a fresh day's snapshot.
let sessions = []
const sessionById = () => new Map(sessions.map((s) => [s.id, s]))
const sessionQuery = {
  async listSessions() {
    return sessions.map((s) => ({ header: { id: s.id, createdAt: s.createdAt, cwd: s.cwd } }))
  },
  async readTitleSnapshots(ids) {
    const byId = sessionById()
    return ids.map((id) => ({ status: 'fulfilled', value: { title: byId.get(id)?.title ?? '' } }))
  },
  async readSession(id) { return { events: sessionById().get(id)?.events ?? [] } },
}
const ctx = {
  logger: console,
  storageDomain: { async open() { return domain } },
  sessionQuery,
  effect(fn, label) { recorded.effects.push(label); const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
  provide() {},
  get(name) { return name === 'subprocess' ? subprocess : undefined },
  inject(deps, cb) {
    const extra = {}
    if (deps.includes('tools')) extra.tools = tools
    if (deps.includes('commands')) extra.commands = commands
    if (deps.includes('schedule')) extra.schedule = schedule
    if (deps.includes('webServer')) extra.webServer = webServer
    if (deps.includes('connection')) extra.connection = { requestRejection: () => undefined }
    return cb(child(extra))
  },
}
await plugin.apply(ctx, plugin.Config({}))
await new Promise((resolve) => setTimeout(resolve, 50))
const route = recorded.routes.find((r) => r.path === '/daily-report/api' || String(r.path).includes('daily-report'))
if (route === undefined) {
  console.error('route not registered:', recorded.routes.map((r) => r.path))
  process.exit(1)
}

async function api(method, path, body, extraHeaders = {}) {
  const out = { status: 0, headers: {}, text: '' }
  const init = { method, url: `/daily-report/api/${path}`, headers: { 'content-type': 'application/json', ...extraHeaders } }
  if (body !== undefined) {
    init[Symbol.asyncIterator] = async function* () {
      yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    }
  }
  await route.handler(init, {
    writeHead(status, headers) { out.status = status; out.headers = headers ?? {} },
    end(chunk) { out.text += chunk === undefined ? '' : String(chunk) },
  })
  let json
  try { json = JSON.parse(out.text) } catch { json = undefined }
  return { ...out, json }
}

// Fake webhooks. Push has already been exercised in routing-050; here every
// enabled target's exact outbound payload is checked against the manual text.
const pushes = []
globalThis.fetch = async (url, init) => {
  pushes.push({ url: String(url), init, body: JSON.parse(String(init?.body ?? 'null')) })
  return { ok: true, status: 200, statusText: '', text: async () => '{"ok":true}' }
}

const off = await api('POST', 'tmeet', { enabled: false })
check('setup: tmeet disabled through the API', off.status === 200 && off.json?.tmeet?.enabled === false, off.text)

const DAY = '2026-12-17'
const DAY2 = '2026-12-16'
const readOk = (r) => r.status === 200 && r.json?.ok === true
async function getReport(date) {
  const result = await api('GET', `get?date=${date}`)
  return result.json?.report
}

// -------------------------------------------------------- automatic baseline ---
const seedWork = await api('POST', 'entries', { date: DAY, kind: 'done', category: 'work', text: '自动-工作-旧文' })
const seedResearch = await api('POST', 'entries', { date: DAY, kind: 'done', category: 'research', text: '自动-研究-旧文' })
const seedDay2 = await api('POST', 'entries', { date: DAY2, kind: 'done', category: 'work', text: '第二天-自动文本' })
check('baseline: entries created', [seedWork, seedResearch, seedDay2].every(readOk), [seedWork, seedResearch, seedDay2].map((x) => x.text).join(' | '))
const baselineBuild = await api('POST', 'build', { date: DAY })
const day2Build = await api('POST', 'build', { date: DAY2 })
check('baseline: both days built', readOk(baselineBuild) && readOk(day2Build), `${baselineBuild.status}/${day2Build.status} ${baselineBuild.text.slice(0, 200)}`)
const baselineDay = await getReport(DAY)
const baselineDay2 = await getReport(DAY2)
includesText('baseline: automatic report has work text', baselineDay?.markdown ?? '', '自动-工作-旧文')
includesText('baseline: automatic report has research text', baselineDay?.markdown ?? '', '自动-研究-旧文')
check('baseline: no manual override yet', baselineDay !== undefined && !Object.hasOwn(baselineDay, 'manualMarkdown'))

// ---------------------------------------------------- validation + refusals ---
const beforeInvalid = JSON.stringify(baselineDay)
let r = await api('GET', 'report-edit')
check('route: GET report-edit is 405', r.status === 405 && r.json?.ok === false, `${r.status} ${r.text.slice(0, 160)}`)
r = await api('PUT', 'report-edit', { date: DAY, markdown: 'x' })
check('route: PUT report-edit is 405', r.status === 405 && r.json?.ok === false, `${r.status} ${r.text.slice(0, 160)}`)
r = await api('POST', 'report-edit', { date: DAY, markdown: '跨源写入' }, { origin: 'https://evil.example', host: '127.0.0.1:5600' })
check('route: cross-origin write is 403', r.status === 403 && r.json?.ok === false, `${r.status} ${r.text.slice(0, 160)}`)
r = await api('POST', 'report-edit', { date: DAY, markdown: '跨站写入' }, { 'sec-fetch-site': 'cross-site' })
check('route: cross-site fetch metadata is 403', r.status === 403 && r.json?.ok === false, `${r.status} ${r.text.slice(0, 160)}`)
r = await api('POST', 'report-edit', '{"date":')
check('route: malformed JSON is 400 bad-request', r.status === 400 && r.json?.ok === false && r.json?.code === 'bad-request', `${r.status} ${r.text}`)
for (const [label, raw] of [['array', '[]'], ['null', 'null'], ['number', '42'], ['string', '"x"']]) {
  r = await api('POST', 'report-edit', raw)
  check(`route: non-object JSON (${label}) is 400 bad-request`, r.status === 400 && r.json?.ok === false && r.json?.code === 'bad-request', `${r.status} ${r.text}`)
}
for (const [label, body] of [
  ['missing date', { markdown: 'x' }],
  ['unknown date', { date: '1999-01-01', markdown: 'x' }],
  ['unknown date reset', { date: '1999-01-01', reset: true }],
  ['unbuilt but valid date', { date: '2026-12-18', markdown: 'x' }],
]) {
  r = await api('POST', 'report-edit', body)
  check(`route: ${label} is 404 report-not-found`, r.status === 404 && r.json?.ok === false && r.json?.code === 'report-not-found', `${r.status} ${r.text}`)
}
for (const [label, markdown] of [
  ['missing markdown', undefined],
  ['number markdown', 42],
  ['null markdown', null],
  ['array markdown', ['x']],
  ['object markdown', { x: 1 }],
  ['empty markdown', ''],
  ['spaces-only markdown', ' \t\n '],
  ['CRLF-whitespace markdown', ' \r\n\t\r\n '],
  ['200001-char markdown', 'x'.repeat(200001)],
]) {
  const body = label === 'missing markdown' ? { date: DAY } : { date: DAY, markdown }
  r = await api('POST', 'report-edit', body)
  check(`validation: ${label} is 400 invalid-markdown`, r.status === 400 && r.json?.ok === false && r.json?.code === 'invalid-markdown', `${r.status} ${r.text?.slice(0, 160)}`)
}
same('refusals: every rejected call left the stored report byte-identical', JSON.stringify(await getReport(DAY)), beforeInvalid)
same('refusals: rejected calls also left the second day untouched', (await getReport(DAY2))?.markdown, baselineDay2?.markdown)

// ----------------------------------------------------- save + CRLF roundtrip ---
const PRE = '前导密文-PRE-051'
const TITLE = '自写标题-TITLE-051'
const SUMMARY = '手工总结-999-不可分发'
const WORK = '手工-工作-可发-051'
const WORK_SUB = '手工-工作子节-可发-051'
const STUDY = '手工-学习-不可发-051'
const RESEARCH = '手工-研究-不可发-051'
const OTHER = '手工-杂项-不可发-051'
const manual = [
  PRE, '',
  `# ${TITLE}`, '',
  '## 总结', '', `- ${SUMMARY}`, '',
  '## 工作', '', `- ${WORK}`, '', '### 子节', '', `- ${WORK_SUB}`, '',
  '## 学习', '', `- ${STUDY}`, '',
  '## 个人研究', '', `- ${RESEARCH}`, '',
  '## 杂项', '', `- ${OTHER}`, '',
].join('\n')
const manualCRLF = manual.replace(/\n/g, '\r\n')
const sameOrigin = { origin: 'http://127.0.0.1:5600', host: '127.0.0.1:5600' }
const save = await api('POST', 'report-edit', { date: DAY, markdown: manualCRLF }, sameOrigin)
check('save: same-origin CRLF manual is accepted', readOk(save) && save.status === 200, `${save.status} ${save.text.slice(0, 200)}`)
const saved = save.json?.report
check('save: CRLF normalized to LF and stored as manualMarkdown', saved?.markdown === manual && saved?.manualMarkdown === manual, `markdown=${saved?.markdown?.length} manual=${saved?.manualMarkdown?.length} expected=${manual.length}`)
check('save: updatedAt strictly increases', typeof saved?.updatedAt === 'number' && saved.updatedAt > baselineDay.updatedAt, `${saved?.updatedAt} vs ${baselineDay.updatedAt}`)
for (const key of ['snapshot', 'stats', 'sources', 'entries', 'repos', 'renderVersion']) {
  same(`save: ${key} is untouched`, saved?.[key], baselineDay?.[key])
}
// The store round-trips a report through its schema, which rebuilds the object
// in schema field order; compare field-by-field so key order cannot matter.
const sameRecord = (a, b) => {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameRecord(a[k], b[k]))
}
check('save: GET returns the exact manual override', sameRecord(await getReport(DAY), saved))
same('save: the other day is untouched', JSON.stringify(await getReport(DAY2)), JSON.stringify(baselineDay2))
// A second, narrower check names the field that matters most to the reader.
check('save: second day keeps its own automatic report', (await getReport(DAY2))?.markdown === baselineDay2?.markdown)
const afterSave = await getReport(DAY)

// Save must not write to disk outside its domain: report-edit has no files.
// (The real profile is never addressed because the plugin is launched from SCRATCH.)

// ------------------------------------------ reweave while manual is preserved ---
const newWork = await api('POST', 'entries', { date: DAY, kind: 'done', category: 'work', text: 'NEW-WORK-AFTER-MANUAL' })
check('reweave fixture: adding an entry succeeds', readOk(newWork), `${newWork.status} ${newWork.text.slice(0, 200)}`)
let afterMutation = await getReport(DAY)
same('reweave(entry): markdown stays the manual text', afterMutation?.markdown, manual)
same('reweave(entry): manualMarkdown stays', afterMutation?.manualMarkdown, manual)
same('reweave(entry): updatedAt stays', afterMutation?.updatedAt, afterSave.updatedAt)
const rename = await api('POST', 'categories', { op: 'rename', key: 'research', label: '私研改名-051' })
check('reweave fixture: rename category succeeds', readOk(rename), `${rename.status} ${rename.text.slice(0, 200)}`)
afterMutation = await getReport(DAY)
same('reweave(category): markdown stays the manual text', afterMutation?.markdown, manual)
same('reweave(category): manualMarkdown stays', afterMutation?.manualMarkdown, manual)
const renameBack = await api('POST', 'categories', { op: 'rename', key: 'research', label: '个人研究' })
check('reweave fixture: rename category back succeeds', readOk(renameBack), renameBack.text.slice(0, 200))

// Known P2 fail-closed boundary: a manual body keeps the headings the user
// typed. After a category rename (or for a newly added category) its old/new
// label no longer exists in that body, so its scoped export must contain only
// the date header — never another category's text and never an automatic
// regeneration of the manual body.
const renamedScope = scopedManualMarkdown(manual, [{ label: '私研改名-051' }], DAY)
same('P2 fail-closed: renamed category against old manual heading is header only',
  renamedScope, `# 日报 · ${DAY}\n`)
excludesText('P2 fail-closed: renamed scope never falls back to the old manual category text', renamedScope, RESEARCH)
const addedScope = scopedManualMarkdown(manual, [{ label: '新增分类-051' }], DAY)
same('P2 fail-closed: a newly added category absent from manual body is header only',
  addedScope, `# 日报 · ${DAY}\n`)

// ---------------------------------------------- build while manual is kept ---
const win = dayWindow(DAY)
const mkSession = (id, cwd, title, text) => ({
  id, cwd, title, createdAt: win.from + 1000,
  events: [
    { time: win.from + 61000, type: 'user/message', data: { content: [{ type: 'text', text }] } },
    { time: win.from + 62000, type: 'turn/end', data: { reason: 'end_turn' } },
  ],
})
sessions = [
  mkSession('sess-051-work', '/tmp/051/work/app', '会话工作标题-051', '工作自动用户消息-051'),
  mkSession('sess-051-research', '/tmp/051/research/secret', '会话研究标题-051', '研究自动用户消息-051'),
]
const rebuild = await api('POST', 'build', { date: DAY })
check('build: rebuild with new sessions succeeds', readOk(rebuild) && rebuild.status === 200, `${rebuild.status} ${rebuild.text.slice(0, 300)}`)
const afterBuild = await getReport(DAY)
same('build: manual markdown survives', afterBuild?.markdown, manual)
same('build: manualMarkdown survives', afterBuild?.manualMarkdown, manual)
check('build: snapshot and stats refreshed from the new sessions',
  afterBuild?.stats?.sessions === 2 && afterBuild?.snapshot?.stats?.sessions === 2 &&
  afterBuild?.snapshot?.sessions?.some((s) => s.id === 'sess-051-work') &&
  afterBuild?.snapshot?.sessions?.some((s) => s.id === 'sess-051-research'),
  `stats=${JSON.stringify(afterBuild?.stats)} snapshotIds=${JSON.stringify(afterBuild?.snapshot?.sessions?.map((s) => s.id))}`)
check('build: updatedAt advances', typeof afterBuild?.updatedAt === 'number' && afterBuild.updatedAt > saved.updatedAt, `${afterBuild?.updatedAt} vs ${saved.updatedAt}`)
check('build: second day is still untouched', (await getReport(DAY2))?.markdown === baselineDay2?.markdown)

// ------------------------------------------------------ reset to automatic ---
const reset = await api('POST', 'report-edit', { date: DAY, reset: true })
check('reset: request succeeds', readOk(reset) && reset.status === 200, `${reset.status} ${reset.text.slice(0, 300)}`)
const afterReset = reset.json?.report
check('reset: manualMarkdown key is removed', afterReset !== undefined && !Object.hasOwn(afterReset, 'manualMarkdown'), `keys=${Object.keys(afterReset ?? {}).join(',')}`)
for (const needle of ['自动-工作-旧文', '自动-研究-旧文', 'NEW-WORK-AFTER-MANUAL', '会话工作标题-051', '会话研究标题-051']) {
  includesText(`reset: automatic report includes ${needle}`, afterReset?.markdown ?? '', needle)
}
for (const needle of [PRE, TITLE, SUMMARY, WORK, STUDY, RESEARCH, OTHER]) {
  excludesText(`reset: automatic report has dropped manual-only ${needle}`, afterReset?.markdown ?? '', needle)
}
same('reset: snapshot equals the last build snapshot', afterReset?.snapshot, afterBuild?.snapshot)
same('reset: stats equal the last build stats', afterReset?.stats, afterBuild?.stats)
check('reset: updatedAt advances again', typeof afterReset?.updatedAt === 'number' && afterReset.updatedAt > afterBuild.updatedAt, `${afterReset?.updatedAt} vs ${afterBuild?.updatedAt}`)
const resetAgain = await api('POST', 'report-edit', { date: DAY, reset: true, markdown: 42 })
check('reset: idempotent and reset branch ignores markdown', readOk(resetAgain) && resetAgain.json?.report?.markdown === afterReset?.markdown, `${resetAgain.status} ${resetAgain.text.slice(0, 200)}`)
check('reset: second reset has no manualMarkdown key', resetAgain.json?.report !== undefined && !Object.hasOwn(resetAgain.json.report, 'manualMarkdown'))

const renameWork = await api('POST', 'categories', { op: 'rename', key: 'work', label: '工作改名后-051' })
check('post-reset reweave fixture: rename work succeeds', readOk(renameWork), renameWork.text.slice(0, 200))
let afterAutoRewrite = await getReport(DAY)
includesText('post-reset reweave: renamed work heading is rendered', afterAutoRewrite?.markdown ?? '', '## 工作改名后-051')
includesText('post-reset reweave: new work entry is retained', afterAutoRewrite?.markdown ?? '', 'NEW-WORK-AFTER-MANUAL')
const renameWorkBack = await api('POST', 'categories', { op: 'rename', key: 'work', label: '工作' })
check('post-reset reweave fixture: rename work back succeeds', readOk(renameWorkBack), renameWorkBack.text.slice(0, 200))
afterAutoRewrite = await getReport(DAY)
includesText('post-reset reweave: original work heading is back', afterAutoRewrite?.markdown ?? '', '## 工作\n')
check('post-reset reweave: manual fallback is not reattached', afterAutoRewrite !== undefined && !Object.hasOwn(afterAutoRewrite, 'manualMarkdown'))

// The exactly-maximum payload is valid. Use DAY2 so the main fixture is not
// burdened with a 200 KB markdown body.
const huge = await api('POST', 'report-edit', { date: DAY2, markdown: 'x'.repeat(200000) })
check('boundary: exactly 200000 characters is accepted', readOk(huge) && huge.json?.report?.markdown?.length === 200000, `${huge.status} ${huge.text.slice(0, 160)}`)
const hugeReset = await api('POST', 'report-edit', { date: DAY2, reset: true, markdown: '' })
check('boundary: reset restores the automatic second-day report', readOk(hugeReset) && hugeReset.json?.report?.markdown === baselineDay2?.markdown && !Object.hasOwn(hugeReset.json.report, 'manualMarkdown'), `${hugeReset.status} ${hugeReset.text.slice(0, 200)}`)

// --------------------------------------------------- delivery of manual text ---
const save2 = await api('POST', 'report-edit', { date: DAY, markdown: manual })
check('delivery fixture: manual saved again', readOk(save2) && save2.json?.report?.markdown === manual, `${save2.status} ${save2.text.slice(0, 200)}`)
const manualStats = save2.json.report.stats
check('delivery fixture: manual save kept built stats', manualStats?.sessions === 2, JSON.stringify(manualStats))

const targetSpecs = [
  { kind: 'webhook', url: 'https://example.invalid/051/work-webhook', label: '051 work webhook', categories: ['work'] },
  { kind: 'wecom', url: 'https://example.invalid/051/work-wecom', label: '051 work wecom', categories: ['work'] },
  { kind: 'feishu', url: 'https://example.invalid/051/work-feishu', label: '051 work feishu', categories: ['work'] },
  { kind: 'webhook', url: 'https://example.invalid/051/work-study-webhook', label: '051 work+study webhook', categories: ['work', 'study'] },
  { kind: 'webhook', url: 'https://example.invalid/051/all-webhook', label: '051 all webhook' },
]
const targetResponses = []
for (const spec of targetSpecs) targetResponses.push(await api('POST', 'targets', spec))
check('targets: five capture targets created', targetResponses.every((t) => readOk(t) && typeof t.json?.target?.id === 'string'), targetResponses.map((t) => `${t.status}:${t.text.slice(0, 80)}`).join(' | '))

const expectedWork = `# 日报 · ${DAY}\n\n## 工作\n\n- ${WORK}\n\n### 子节\n\n- ${WORK_SUB}\n`
const expectedWorkStudy = `# 日报 · ${DAY}\n\n## 工作\n\n- ${WORK}\n\n### 子节\n\n- ${WORK_SUB}\n\n## 学习\n\n- ${STUDY}\n`
pushes.length = 0
const pushRes = await api('POST', 'push', { date: DAY })
check('push: all five targets succeeded', readOk(pushRes) && pushRes.json?.results?.length === 5 && pushRes.json.results.every((x) => x.ok === true), `${pushRes.status} ${pushRes.text.slice(0, 500)}`)
same('push: exactly one outbound request per target', pushes.length, 5)
const payloadText = (kind, body) => kind === 'wecom' ? body?.markdown?.content ?? '' : kind === 'feishu' ? body?.content?.text ?? '' : body?.markdown ?? ''
const sentTo = (fragment) => pushes.find((p) => p.url.includes(fragment))
const sentWorkHook = sentTo('051/work-webhook')
const sentWorkWecom = sentTo('051/work-wecom')
const sentWorkFeishu = sentTo('051/work-feishu')
const sentMixedHook = sentTo('051/work-study-webhook')
const sentAllHook = sentTo('051/all-webhook')
const forbiddenInWork = [PRE, TITLE, SUMMARY, STUDY, RESEARCH, OTHER, '自动-工作-旧文', '自动-研究-旧文', 'NEW-WORK-AFTER-MANUAL', '工作自动用户消息-051', '研究自动用户消息-051', '999', '## 总结', '## 学习', '## 个人研究', '## 杂项']
for (const [label, sent, kind] of [['webhook', sentWorkHook, 'webhook'], ['wecom', sentWorkWecom, 'wecom'], ['feishu', sentWorkFeishu, 'feishu']]) {
  check(`push: work-only ${label} received`, sent !== undefined, `urls=${pushes.map((p) => p.url).join(', ')}`)
  const body = sent?.body ?? {}
  const text = payloadText(kind, body)
  check(`push: work-only ${label} is exactly header plus work section`, text === expectedWork, `got ${JSON.stringify(text)}`)
  for (const needle of forbiddenInWork) excludesText(`push: work-only ${label} excludes ${needle}`, text, needle)
  if (kind === 'wecom') check('push: scoped wecom body has expected shape', body.msgtype === 'markdown' && typeof body.markdown?.content === 'string' && !Object.hasOwn(body, 'stats'), JSON.stringify(Object.keys(body)))
  if (kind === 'feishu') check('push: scoped feishu body has expected shape', body.msg_type === 'text' && typeof body.content?.text === 'string' && !Object.hasOwn(body, 'stats'), JSON.stringify(Object.keys(body)))
  if (kind === 'webhook') check('push: scoped webhook omits stats', !Object.hasOwn(body, 'stats') && body.date === DAY, JSON.stringify(body))
}
const mixedText = payloadText('webhook', sentMixedHook?.body ?? {})
check('push: work+study is exactly both selected sections in order', mixedText === expectedWorkStudy, `got ${JSON.stringify(mixedText)}`)
for (const needle of [PRE, TITLE, SUMMARY, RESEARCH, OTHER, '自动-工作-旧文', '自动-研究-旧文', 'NEW-WORK-AFTER-MANUAL', '工作自动用户消息-051', '研究自动用户消息-051', '## 总结', '## 个人研究', '## 杂项']) {
  excludesText(`push: work+study excludes ${needle}`, mixedText, needle)
}
check('push: scoped webhook omits stats (work+study)', !Object.hasOwn(sentMixedHook?.body ?? {}, 'stats'), JSON.stringify(sentMixedHook?.body))
check('push: whole report sends the manual markdown unchanged', sentAllHook?.body?.markdown === manual, `got ${JSON.stringify(sentAllHook?.body?.markdown?.slice(0, 120))}`)
same('push: whole report keeps full day stats', sentAllHook?.body?.stats, manualStats)
for (const needle of [PRE, TITLE, SUMMARY, WORK, STUDY, RESEARCH, OTHER]) includesText(`push: whole manual payload includes ${needle}`, sentAllHook?.body?.markdown ?? '', needle)
for (const needle of ['自动-工作-旧文', '自动-研究-旧文', 'NEW-WORK-AFTER-MANUAL', '工作自动用户消息-051']) excludesText(`push: whole manual payload excludes automatic ${needle}`, sentAllHook?.body?.markdown ?? '', needle)
for (const response of targetResponses) {
  if (response.json?.target?.id) await api('POST', 'targets', { op: 'remove', id: response.json.target.id })
}

// ------------------------------------------------------------- ICS + Calendar ---
const icsDir = join(SCRATCH, '051-ics')
mkdirSync(icsDir, { recursive: true })
const unfoldIcs = (text) => text.replace(/\r\n[ \t]+/g, '')
const calendarCalls = () => subprocessCalls.filter((argv) => Array.isArray(argv) && /osascript$/.test(String(argv[0])) && argv[1] === '-e')
async function exportIcs() {
  subprocessCalls.length = 0
  const result = await api('POST', 'ics', { date: DAY, dir: icsDir })
  let icsText = ''
  try { icsText = unfoldIcs(readFileSync(result.json.file, 'utf8')) } catch (error) { check('calendar: ICS file is readable', false, String(error)) }
  const calls = calendarCalls()
  return { result, icsText, calls, description: String(calls.at(-1)?.[5] ?? '') }
}
// The ICS + Calendar section drives the macOS adapter through its osascript
// stub; the gate in lib/calendar.js must let that scenario through on CI.
const restoreCalendarHost = simulatePlatform('darwin')
const full = await exportIcs()
check('calendar(all): sync returns an ICS file and successful Calendar write', full.result.status === 200 && full.result.json?.calendar?.ok === true && typeof full.result.json?.file === 'string', `${full.result.status} ${full.result.text.slice(0, 300)}`)
check('calendar(all): exactly one Calendar write was attempted', full.calls.length === 1, `attempts=${full.calls.length}`)
for (const needle of [PRE, TITLE, SUMMARY, WORK, WORK_SUB, STUDY, RESEARCH, OTHER]) {
  includesText(`calendar(all): ICS uses manual text (${needle})`, full.icsText, needle)
  includesText(`calendar(all): Calendar description uses manual text (${needle})`, full.description, needle)
}
for (const needle of ['自动-工作-旧文', '自动-研究-旧文', 'NEW-WORK-AFTER-MANUAL', '工作自动用户消息-051', '研究自动用户消息-051']) {
  excludesText(`calendar(all): ICS does not fall back to automatic ${needle}`, full.icsText, needle)
  excludesText(`calendar(all): description does not fall back to automatic ${needle}`, full.description, needle)
}
includesText('calendar(all): whole-report title carries whole-day session count', full.icsText, '2 个会话')

const scopeWork = await api('POST', 'categories', { op: 'calendar-scope', categories: ['work'] })
check('calendar: work-only scope is accepted', readOk(scopeWork) && JSON.stringify(scopeWork.json?.calendarCategories) === JSON.stringify(['work']), `${scopeWork.status} ${scopeWork.text.slice(0, 200)}`)
const scoped = await exportIcs()
check('calendar(work): sync returns an ICS file and successful Calendar write', scoped.result.status === 200 && scoped.result.json?.calendar?.ok === true, `${scoped.result.status} ${scoped.result.text.slice(0, 300)}`)
check('calendar(work): exactly one Calendar write was attempted', scoped.calls.length === 1, `attempts=${scoped.calls.length}`)
for (const needle of [WORK, WORK_SUB]) {
  includesText(`calendar(work): ICS includes manual work text (${needle})`, scoped.icsText, needle)
  includesText(`calendar(work): description includes manual work text (${needle})`, scoped.description, needle)
}
for (const needle of [PRE, TITLE, SUMMARY, STUDY, RESEARCH, OTHER, '999', '自动-工作-旧文', '自动-研究-旧文', 'NEW-WORK-AFTER-MANUAL', '工作自动用户消息-051', '研究自动用户消息-051', '2 个会话', '## 个人研究']) {
  excludesText(`calendar(work): ICS excludes leaked content ${needle}`, scoped.icsText, needle)
  excludesText(`calendar(work): description excludes leaked content ${needle}`, scoped.description, needle)
}
includesText('calendar(work): scoped title uses the work-only session count', scoped.icsText, '1 个会话')
restoreCalendarHost()

const clearScope = await api('POST', 'categories', { op: 'calendar-scope', categories: [] })
check('calendar: empty scope restores all categories', readOk(clearScope) && (clearScope.json?.calendarCategories ?? ['bad']).length === 0, clearScope.text.slice(0, 200))

// --------------------------- fenced code / HTML comments in scoped manual text ---
// A level-two-looking line inside a code fence or comment is content, not a
// category boundary. Misreading it can send a work code block to a study target.
const scopedManual = (markdown, label) => scopedManualMarkdown(markdown, [{ label }], DAY)
const header = `# 日报 · ${DAY}`

const fenceBacktick = [
  '## 工作', '', '- WORK_PUBLIC', '',
  '```ts', '## 学习', '- FENCE_SECRET', '```', '',
  '## 学习', '', '- STUDY_PUBLIC',
].join('\n')
same('fence ```: study scope only receives the real study section',
  scopedManual(fenceBacktick, '学习'), `${header}\n\n## 学习\n\n- STUDY_PUBLIC\n`)
same('fence ```: work scope keeps the whole code fence as work content',
  scopedManual(fenceBacktick, '工作'), `${header}\n\n## 工作\n\n- WORK_PUBLIC\n\n\`\`\`ts\n## 学习\n- FENCE_SECRET\n\`\`\`\n`)
excludesText('fence ```: work code secret does not reach study scope', scopedManual(fenceBacktick, '学习'), 'FENCE_SECRET')

const fenceTilde = [
  '## 工作', '', '- WORK_TILDE', '',
  '~~~md', '## 个人研究', '- TILDE_SECRET', '~~~', '',
  '## 个人研究', '', '- RESEARCH_PUBLIC',
].join('\n')
same('fence ~~~: research scope only receives the real research section',
  scopedManual(fenceTilde, '个人研究'), `${header}\n\n## 个人研究\n\n- RESEARCH_PUBLIC\n`)
excludesText('fence ~~~: work code secret does not reach research scope', scopedManual(fenceTilde, '个人研究'), 'TILDE_SECRET')
check('fence ~~~: work scope keeps its tilde fence block',
  scopedManual(fenceTilde, '工作').includes('~~~md\n## 个人研究\n- TILDE_SECRET\n~~~') && scopedManual(fenceTilde, '工作').includes('WORK_TILDE'),
  JSON.stringify(scopedManual(fenceTilde, '工作')))

const fenceLength = [
  '## 工作', '', '- WORK_LENGTH', '',
  '````text', '## 学习', '- SECRET_UNTIL_LONG_CLOSE', '```', '~~~', '````', '',
  '## 学习', '', '- STUDY_AFTER_LONG_CLOSE',
].join('\n')
same('fence length: shorter/different closers do not end a 4-backtick fence; the one after them starts the real study section',
  scopedManual(fenceLength, '学习'), `${header}\n\n## 学习\n\n- STUDY_AFTER_LONG_CLOSE\n`)
excludesText('fence length: content before the long closer stays out of study scope', scopedManual(fenceLength, '学习'), 'SECRET_UNTIL_LONG_CLOSE')

const commentBlock = [
  '## 工作', '', '- WORK_COMMENT', '',
  '<!--', '## 学习', '- COMMENT_SECRET', '-->', '',
  '## 学习', '', '- STUDY_AFTER_COMMENT',
].join('\n')
same('HTML comment: a commented `## 学习` line is not a section boundary',
  scopedManual(commentBlock, '学习'), `${header}\n\n## 学习\n\n- STUDY_AFTER_COMMENT\n`)
check('HTML comment: work scope keeps the whole comment block',
  scopedManual(commentBlock, '工作').includes('<!--\n## 学习\n- COMMENT_SECRET\n-->'), JSON.stringify(scopedManual(commentBlock, '工作')))
excludesText('HTML comment: commented secret stays out of study scope', scopedManual(commentBlock, '学习'), 'COMMENT_SECRET')

const unclosedFence = [
  '## 工作', '', '```text', '- OPEN_WORK', '## 学习', '- UNCLOSED_SECRET',
].join('\n')
same('unclosed fence: fail closed — study scope is header only', scopedManual(unclosedFence, '学习'), `${header}\n`)
same('unclosed fence: every line after the opener stays in the work section', manualSections(unclosedFence).map((s) => s.label), ['工作'])
excludesText('unclosed fence: trailing content does not reach the next category', scopedManual(unclosedFence, '学习'), 'UNCLOSED_SECRET')

const preambleFence = [
  '```', '## 学习', '- PREAMBLE_FENCE_SECRET', '```', '',
  '## 学习', '', '- STUDY_AFTER_PREAMBLE_FENCE',
].join('\n')
same('preamble fence: a fenced heading before the first section is still preamble',
  scopedManual(preambleFence, '学习'), `${header}\n\n## 学习\n\n- STUDY_AFTER_PREAMBLE_FENCE\n`)
excludesText('preamble fence: its secret is not emitted', scopedManual(preambleFence, '学习'), 'PREAMBLE_FENCE_SECRET')

// A CommonMark backtick fence's info string may not contain a backtick. A
// line like ```js``` at the left margin is inline code, not an (unclosed)
// fence; misreading it would swallow every later category into the first one.
const inlineCodeLookingFence = [
  '## 工作', '', '```js```', '- WORK_INLINE_OK', '',
  '## 学习', '', '- STUDY_PRIVATE_AFTER_INLINE', '',
  '## 个人研究', '', '- RESEARCH_PRIVATE_AFTER_INLINE',
].join('\n')
same('inline-code ```js```: it does not start a fence; real sections still split',
  manualSections(inlineCodeLookingFence).map((s) => s.label), ['工作', '学习', '个人研究'])
check('inline-code ```js```: work scope keeps the inline code line but not later categories',
  scopedManual(inlineCodeLookingFence, '工作') === `${header}\n\n## 工作\n\n\`\`\`js\`\`\`\n- WORK_INLINE_OK\n` &&
  !scopedManual(inlineCodeLookingFence, '工作').includes('STUDY_PRIVATE_AFTER_INLINE') &&
  !scopedManual(inlineCodeLookingFence, '工作').includes('RESEARCH_PRIVATE_AFTER_INLINE'),
  JSON.stringify(scopedManual(inlineCodeLookingFence, '工作')))
same('inline-code ```js```: study scope receives only the real study section',
  scopedManual(inlineCodeLookingFence, '学习'), `${header}\n\n## 学习\n\n- STUDY_PRIVATE_AFTER_INLINE\n`)
same('inline-code ```js```: research scope receives only the real research section',
  scopedManual(inlineCodeLookingFence, '个人研究'), `${header}\n\n## 个人研究\n\n- RESEARCH_PRIVATE_AFTER_INLINE\n`)

// Final read-only sanity: delivery did not mutate the stored manual report.
const finalDay = await getReport(DAY)
same('final: stored report still holds the manual markdown', finalDay?.markdown, manual)
same('final: final report stats are still the built day stats', finalDay?.stats, manualStats)
check('final: no manualMarkdown leaked into second day', !Object.hasOwn(await getReport(DAY2), 'manualMarkdown'))

console.log(`report-edit: ${checks - failures}/${checks} ok, ${failures} FAIL`)
process.exitCode = failures === 0 ? 0 : 1
