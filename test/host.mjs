/**
 * Apply the real plugin against a fake host context and record everything it
 * registers. This exercises the actual apply() path, not a reimplementation.
 *
 * The test owns its own scratch directory: it copies the plugin, stubs the two
 * bare imports the host normally resolves, and deletes the whole thing on exit.
 * A test that depends on a directory someone left behind is a test that fails
 * the first time the machine is cleaned.
 */
import { mkdtempSync, cpSync, mkdirSync, symlinkSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { simulatePlatform } from './support/platform.mjs'

const PLUGIN_SRC = fileURLToPath(new URL('..', import.meta.url))
const PROFILE = join(homedir(), '.dsh/profiles/desktop/node_modules')
const SCRATCH = mkdtempSync(join(tmpdir(), 'dailytest-'))
const PLUGIN_DIR = join(SCRATCH, 'plugin')
const OUT = join(SCRATCH, 'out')

cpSync(PLUGIN_SRC, PLUGIN_DIR, {
  recursive: true,
  filter: (src) => !src.includes('/node_modules/') && !src.includes('/.git/'),
})
mkdirSync(OUT, { recursive: true })

// The host resolves these through its own loader; under plain node they need to
// exist next to the plugin.
const scope = join(PLUGIN_DIR, 'node_modules', '@deepseek-ai')
mkdirSync(scope, { recursive: true })
symlinkSync(join(PROFILE, '@deepseek-ai/schemastery'), join(scope, 'schemastery'))
const stub = join(scope, 'dsh-tools')
mkdirSync(stub, { recursive: true })
writeFileSync(join(stub, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', exports: { '.': './index.js' } }))
writeFileSync(
  join(stub, 'index.js'),
  'export function defineTool(options) {\n' +
    '  return { name: options.name, description: options.description, parameters: options.parameters, output: options.output, execute: options.execute }\n' +
    '}\n',
)

// One teardown for every exit path, including a thrown assertion.
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))

// 0.6.0 storage isolation: the plugin's `openStore` auto backend reads
// `DSH_DAILY_REPORT_DB` (defaultSqlitePath in lib/domain.js) and, since the
// json→sqlite migration, would otherwise open the real
// `~/.dsh/storages/daily_report.db` and read/write real user data. Point both
// storage env vars at this test's own scratch directory BEFORE importing the
// plugin, and restore them on exit. The plugin then only ever sees a private
// sqlite database inside SCRATCH.
const STORE_DIR = join(SCRATCH, 'store')
const STORE_DB = join(STORE_DIR, 'daily_report.db')
const STORE_JSON = join(STORE_DIR, 'daily_report.json')
const savedDbEnv = process.env.DSH_DAILY_REPORT_DB
const savedJsonEnv = process.env.DSH_DAILY_REPORT_JSON
process.env.DSH_DAILY_REPORT_DB = STORE_DB
process.env.DSH_DAILY_REPORT_JSON = STORE_JSON
process.on('exit', () => {
  if (savedDbEnv === undefined) delete process.env.DSH_DAILY_REPORT_DB
  else process.env.DSH_DAILY_REPORT_DB = savedDbEnv
  if (savedJsonEnv === undefined) delete process.env.DSH_DAILY_REPORT_JSON
  else process.env.DSH_DAILY_REPORT_JSON = savedJsonEnv
})

/** Walk a value against the output schema the tool declares. */
function checkValue(schema, value, path = 'value') {
  const errors = []
  if (schema === undefined) return errors
  if (schema.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return [`${path} is not an object`]
    for (const key of Object.keys(value)) {
      const child = schema.properties?.[key]
      if (child === undefined) {
        if (schema.additionalProperties === false) errors.push(`${path}.${key} is not a declared property`)
        continue
      }
      errors.push(...checkValue(child, value[key], `${path}.${key}`))
    }
    return errors
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return [`${path} is not an array`]
    value.forEach((item, index) => errors.push(...checkValue(schema.items, item, `${path}[${index}]`)))
    return errors
  }
  if (value === undefined) return errors
  const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
  if (schema.type === 'integer' ? !Number.isInteger(value) : actual !== schema.type) {
    errors.push(`${path} should be ${schema.type} but is ${actual}`)
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errors.push(`${path} is not one of ${schema.enum.join(', ')}`)
  return errors
}

const { default: z } = await import(join(PROFILE, '@deepseek-ai/schemastery/lib/index.mjs'))
const plugin = await import(join(PLUGIN_DIR, 'index.js'))

// A second handle onto the SAME scratch database the plugin opened. `openStore`
// auto now picks this private sqlite file (the fake in-memory storageDomain is
// never consulted), so the persistence assertions below must read the real
// store the plugin writes. WAL keeps this connection in sync with the plugin's.
const { openSqliteStore: openInspectStore } = await import(join(PLUGIN_DIR, 'lib/sqlite-store.js'))
const { dailyReportDomain: inspectDomain } = await import(join(PLUGIN_DIR, 'lib/domain.js'))
const inspectStore = openInspectStore({ path: STORE_DB, specs: inspectDomain.tables })
process.on('exit', () => { try { inspectStore.close() } catch { /* already closed */ } })

console.log('name:', plugin.name)
console.log('inject:', JSON.stringify(plugin.inject))

const recorded = { tools: [], commands: [], schedules: [], routes: [], provides: [], effects: [] }
let subprocessCapability

// A tiny in-memory stand-in for storage-domain.
const tables = new Map()
const makeTable = () => {
  const map = new Map()
  tables.set(map, true)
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
const domain = { table: (name) => { const t = makeTable(); if (typeof name === 'string') namedTables.set(name, t); return t }, close: async () => {} }

const sessionQuery = {
  async listSessions() { return [] },
  async readTitleSnapshots(ids) { return ids.map(() => ({ status: 'rejected' })) },
  async readSession() { return { events: [] } },
}

const child = (extra) => ({
  effect(fn, label) { recorded.effects.push(label); const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
  provide(name, value) { recorded.provides.push(name) },
  get(name) { return name === 'subprocess' ? subprocessCapability : extra[name] },
  logger: console,
  ...extra,
})

const tools = { register(def) { recorded.tools.push(def); return () => {} } }
const commands = { register(def) { recorded.commands.push(def); return () => {} } }
const schedule = {
  async list() { return { items: [], shown: 0, total: 0, limit: 200, offset: 0 } },
  async create(request) { recorded.schedules.push(request); return { record: request } },
}
const webServer = { register(route) { recorded.routes.push(route); return () => {} } }

const ctx = {
  logger: console,
  storageDomain: { async open() { return domain } },
  sessionQuery,
  effect(fn, label) { recorded.effects.push(label); const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
  provide(name) { recorded.provides.push(name) },
  get(name) { return name === 'subprocess' ? subprocessCapability : undefined },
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

const config = plugin.Config({})
await plugin.apply(ctx, config)
await new Promise((r) => setTimeout(r, 50))

console.log('provides:', JSON.stringify(recorded.provides))
console.log('effects:', JSON.stringify(recorded.effects))
console.log('tool:', recorded.tools.map((t) => `${t.name} (params=${Object.keys(t.parameters).join(',')})`).join('; '))
console.log('tool required:', JSON.stringify(Object.entries(recorded.tools[0].parameters).filter(([,v])=>v.required).map(([k])=>k)))
console.log('command:', recorded.commands.map((c) => `${c.name} hint=${c.input?.hint}`).join('; '))
console.log('schedule:', JSON.stringify(recorded.schedules.map((s) => ({ title: s.title, timing: s.timing, target: s.target }))))
console.log('route:', recorded.routes.map((r) => `${r.kind} ${r.path}`).join('; '))

// Exercise the tool through its own execute().
const tool = recorded.tools[0]
const runTool = async (args) => {
  const value = await tool.execute(args)
  const errors = checkValue(tool.output.schema, value)
  if (errors.length > 0) {
    console.log(`  !! OUTPUT SCHEMA VIOLATION for ${JSON.stringify(args)}:`, errors.join('; '))
    process.exitCode = 1
  }
  return value
}
const buildOut = await runTool({ action: 'build', date: '2026-11-30' })
console.log('tool build ->', buildOut.ok, buildOut.message)
const listOut = await runTool({ action: 'list' })
console.log('tool list ->', listOut.message)
const readOut = await runTool({ action: 'read', date: '2026-11-30' })
console.log('tool read ok=', readOut.ok, 'markdown head:', String(readOut.markdown).split('\n')[0])

// And through the command handler.
const commandOut = await recorded.commands[0].handler({ rawInput: ' 2026-11-30' })
console.log('command ->', commandOut.kind, String(commandOut.text).slice(0, 40).replace(/\n/g, ' '))

// And through the web route with a fake request/response pair.
const route = recorded.routes[0]
const respond = () => {
  const out = { status: 0, headers: {}, body: '' }
  return { out, res: { writeHead(s, h) { out.status = s; out.headers = h }, end(b) { out.body = b } } }
}
let r = respond()
await route.handler({ method: 'GET', url: '/daily-report/api/list' }, r.res)
console.log('GET list ->', r.out.status, r.out.body.slice(0, 90))
r = respond()
await route.handler({ method: 'GET', url: '/daily-report/api/get?date=2026-11-30' }, r.res)
console.log('GET get ->', r.out.status, r.out.body.slice(0, 60))
r = respond()
await route.handler({ method: 'POST', url: '/daily-report/api/push', [Symbol.asyncIterator]: async function* () { yield Buffer.from(JSON.stringify({ date: '2026-11-30' })) } }, r.res)
console.log('POST push ->', r.out.status, r.out.body)

// Error paths must answer, not throw.
r = respond()
await route.handler({ method: 'GET', url: '/daily-report/api/get' }, r.res)
console.log('GET get (no date) ->', r.out.status, r.out.body.slice(0, 70))
r = respond()
await route.handler({ method: 'DELETE', url: '/daily-report/api/build' }, r.res)
console.log('DELETE ->', r.out.status, r.out.body.slice(0, 60))
r = respond()
await route.handler({ method: 'GET', url: '/daily-report/api/get?date=1999-01-01' }, r.res)
console.log('GET missing date ->', r.out.status, r.out.body.slice(0, 70))

// docx export through the tool
const docxOut = await runTool({ action: 'export', date: '2026-11-30', dir: OUT, format: 'docx' })
console.log('export docx ->', docxOut.ok, docxOut.file)
const mdOut = await runTool({ action: 'export', date: '2026-11-30', dir: OUT, format: 'md' })
console.log('export md ->', mdOut.ok, mdOut.file)
const csvOut = await runTool({ action: 'export', date: '2026-11-30', dir: OUT, format: 'csv' })
console.log('export csv ->', csvOut.ok, csvOut.file)
const xlsxOut = await runTool({ action: 'export', date: '2026-11-30', dir: OUT, format: 'xlsx' })
console.log('export xlsx ->', xlsxOut.ok, xlsxOut.file)

// ---------------------------------------------------------- push targets ---
console.log('--- targets ---')
const emptyTargets = await runTool({ action: 'targets' })
console.log('targets (empty) ->', emptyTargets.ok, JSON.stringify(emptyTargets.targets), emptyTargets.message)
const added = await runTool({ action: 'add-target', url: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc123def456', kind: 'feishu' })
console.log('add-target ->', added.ok, added.message, JSON.stringify(added.targets))
const rejected = await runTool({ action: 'add-target', url: 'not-a-url' }).catch((e) => ({ ok: false, message: String(e?.message ?? e) }))
console.log('add-target (bad url) ->', rejected.ok, rejected.message)
const listed = await runTool({ action: 'targets' })
console.log('targets (one) ->', listed.ok, JSON.stringify(listed.targets))
const firstId = listed.targets?.[0]?.id
const removedOut = await runTool({ action: 'remove-target', target: firstId })
console.log('remove-target ->', removedOut.ok, removedOut.message, JSON.stringify(removedOut.targets))
const removedAgain = await runTool({ action: 'remove-target', target: firstId })
console.log('remove-target (again) ->', removedAgain.ok, removedAgain.message)

// And over HTTP.
r = respond()
await route.handler({ method: 'GET', url: '/daily-report/api/targets' }, r.res)
console.log('GET targets ->', r.out.status, r.out.body)
r = respond()
await route.handler({ method: 'POST', url: '/daily-report/api/targets', [Symbol.asyncIterator]: async function* () { yield Buffer.from(JSON.stringify({ kind: 'wecom', url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxx' })) } }, r.res)
console.log('POST targets ->', r.out.status, r.out.body)
r = respond()
await route.handler({ method: 'POST', url: '/daily-report/api/targets', [Symbol.asyncIterator]: async function* () { yield Buffer.from(JSON.stringify({ op: 'remove', id: 'nope' })) } }, r.res)
console.log('POST targets remove (missing) ->', r.out.status, r.out.body)

// ------------------------------------------------------------- repositories ---
console.log('--- repos ---')
const post = async (method, body) => {
  const r = respond()
  await route.handler(
    {
      method: 'POST',
      url: `/daily-report/api/${method}`,
      [Symbol.asyncIterator]: async function* () {
        yield Buffer.from(JSON.stringify(body))
      },
    },
    r.res,
  )
  return r.out
}
const get = async (method) => {
  const r = respond()
  await route.handler({ method: 'GET', url: `/daily-report/api/${method}` }, r.res)
  return r.out
}

console.log('repos (empty) ->', (await runTool({ action: 'repos' })).message)
console.log('add-repo ->', (await runTool({ action: 'add-repo', path: PLUGIN_DIR })).message)
console.log('add-repo (~) ->', (await runTool({ action: 'add-repo', path: '~' })).message)
const emptyPath = await runTool({ action: 'add-repo', path: '   ' })
console.log('add-repo (empty) ->', emptyPath.ok, emptyPath.message)
const repoRows = (await runTool({ action: 'repos' })).repos
console.log('repos ->', repoRows.map((row) => `${row.display}=${row.path}`).join(' | '))
console.log('remove-repo ->', (await runTool({ action: 'remove-repo', target: repoRows[1].id })).message)
console.log('GET repos ->', (await get('repos')).status)

// A directory carries its life areas as a list: a directory can be in several
// at once (a side project is study AND personal research), and an empty list
// means "guess from the path".
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const repoSaved = (await runTool({ action: 'add-repo', path: PLUGIN_DIR, categories: ['study'] })).repos?.find((row) => row.path === PLUGIN_DIR)
console.log('add-repo categories ->', JSON.stringify(repoSaved?.categories))
if (!sameList(repoSaved?.categories, ['study'])) {
  console.log('FAIL: add-repo should store the categories it was given')
  process.exitCode = 1
}
const categoryReply = await post('repos', { id: repoSaved.id, path: repoSaved.path, categories: ['study', 'work'] })
console.log('POST repos categories ->', categoryReply.status, JSON.stringify(JSON.parse(categoryReply.body)?.repo?.categories))
if (!sameList(JSON.parse(categoryReply.body)?.repo?.categories, ['work', 'study'])) {
  console.log('FAIL: POST repos should keep both categories, in report order')
  process.exitCode = 1
}
const overlapRows = JSON.parse((await get('repos')).body)?.repos?.find((row) => row.id === repoSaved.id)
console.log('GET repos categories ->', JSON.stringify(overlapRows?.categories))
if (!sameList(overlapRows?.categories, ['work', 'study'])) {
  console.log('FAIL: both life areas should still be on the stored directory')
  process.exitCode = 1
}
const badCategoryReply = await post('repos', { id: repoSaved.id, path: repoSaved.path, categories: ['life'] })
console.log('POST repos bad category ->', badCategoryReply.status, badCategoryReply.body.slice(0, 120))
if (badCategoryReply.status !== 500) {
  console.log('FAIL: an unknown category should be refused')
  process.exitCode = 1
}
await post('repos', { id: repoSaved.id, path: repoSaved.path, categories: [] })
console.log('repos categories back to auto ->', sameList((await runTool({ action: 'repos' })).repos?.find((row) => row.id === repoSaved.id)?.categories, []))

// ------------------------------------------------------------------ config ---
console.log('--- config ---')
const configReply = await get('config')
console.log('GET config ->', configReply.status, configReply.body)
if (configReply.status !== 200) {
  console.log('FAIL: GET config should answer 200')
  process.exitCode = 1
} else if (typeof JSON.parse(configReply.body)?.config?.scheduleTime !== 'string') {
  console.log('FAIL: GET config should carry the schedule time')
  process.exitCode = 1
}

// --------------------------------------------------------------- schedule ---
console.log('--- schedule ---')
const scheduleOffReply = await post('schedule', { enabled: false, time: '07:30' })
const scheduleOff = JSON.parse(scheduleOffReply.body)
console.log('POST schedule ->', scheduleOffReply.status, scheduleOffReply.body)
if (scheduleOffReply.status !== 200 || scheduleOff?.config?.scheduleEnabled !== false || scheduleOff?.config?.scheduleTime !== '07:30') {
  console.log('FAIL: POST schedule should answer with the stored schedule')
  process.exitCode = 1
}
const scheduleGet = JSON.parse((await get('config')).body)
if (scheduleGet?.config?.scheduleEnabled !== false || scheduleGet?.config?.scheduleTime !== '07:30') {
  console.log('FAIL: GET config should reflect the saved schedule')
  process.exitCode = 1
}
const storedSchedule = inspectStore.schedule.get('schedule')
if (storedSchedule?.enabled !== false || storedSchedule?.time !== '07:30' || typeof storedSchedule?.updatedAt !== 'number') {
  console.log('FAIL: the schedule should be persisted in the schedule table')
  process.exitCode = 1
}
const badScheduleTime = await post('schedule', { enabled: true, time: '25:00' })
console.log('POST schedule (bad time) ->', badScheduleTime.status, badScheduleTime.body)
if (badScheduleTime.status !== 400) {
  console.log('FAIL: an invalid schedule time should be refused')
  process.exitCode = 1
}
const badScheduleFlag = await post('schedule', { enabled: 'yes', time: '07:30' })
console.log('POST schedule (bad flag) ->', badScheduleFlag.status, badScheduleFlag.body)
if (badScheduleFlag.status !== 400) {
  console.log('FAIL: a non-boolean schedule flag should be refused')
  process.exitCode = 1
}
const unchangedSchedule = JSON.parse((await get('config')).body)
if (unchangedSchedule?.config?.scheduleEnabled !== false || unchangedSchedule?.config?.scheduleTime !== '07:30') {
  console.log('FAIL: a refused schedule change must not alter the stored schedule')
  process.exitCode = 1
}
const scheduleOnReply = await post('schedule', { enabled: true, time: '06:45' })
console.log('POST schedule (again) ->', scheduleOnReply.status, scheduleOnReply.body)
if (JSON.parse(scheduleOnReply.body)?.config?.scheduleEnabled !== true || JSON.parse(scheduleOnReply.body)?.config?.scheduleTime !== '06:45') {
  console.log('FAIL: the schedule should be changeable again')
  process.exitCode = 1
}

// ---------------------------------------------------------------- entries ---
console.log('--- entries ---')
const day = '2026-11-30'
console.log('entries (empty) ->', (await runTool({ action: 'entries', date: day })).message)
console.log('add-entry done ->', (await runTool({ action: 'add-entry', date: day, text: '手写一条完成' })).message)
console.log('add-entry doing ->', (await runTool({ action: 'add-entry', date: day, text: '还在做的', entryKind: 'doing' })).message)
console.log('add-entry note ->', (await runTool({ action: 'add-entry', date: day, text: '备注一句', entryKind: 'note' })).message)
console.log('add-entry study ->', (await runTool({ action: 'add-entry', date: day, text: '读了一章书', entryKind: 'done', category: 'study' })).message)
const blankEntry = await runTool({ action: 'add-entry', date: day, text: '  ' })
console.log('add-entry (empty) ->', blankEntry.ok, blankEntry.message)
const entryRows = (await runTool({ action: 'entries', date: day })).entries
console.log('entries ->', entryRows.map((row) => `${row.kind}:${row.text}`).join(' | '))
const rebuilt = await runTool({ action: 'build', date: day })
console.log('markdown 手写 ->', rebuilt.markdown.includes('手写一条完成'))
console.log('markdown 进行中 ->', rebuilt.markdown.includes('还在做的'))
console.log('markdown 学习 ->', rebuilt.markdown.includes('## 学习') && rebuilt.markdown.includes('读了一章书'))
console.log('markdown 总结 ->', rebuilt.markdown.includes('## 总结') && rebuilt.markdown.includes('**学习**'))
console.log('markdown 备注 ->', rebuilt.markdown.includes('备注一句') && rebuilt.markdown.includes('## 备注'))
console.log('remove-entry ->', (await runTool({ action: 'remove-entry', date: day, entry: entryRows[2].id })).message)
console.log('after remove, 备注一句 gone ->', !(await runTool({ action: 'read', date: day })).markdown.includes('备注一句'))
console.log('GET entries ->', (await get(`entries?date=${day}`)).status)

// --------------------------------------------------------------- calendar ---
console.log('--- calendar ---')
const icsOut = await runTool({ action: 'export-ics', date: day, dir: OUT })
console.log('export-ics ->', icsOut.ok, icsOut.file)
const icsText = (await import('node:fs')).readFileSync(icsOut.file, 'utf8')
const icsLines = icsText.split('\r\n')
console.log('ics lines ->', icsLines.length, 'max octets ->', Math.max(...icsLines.map((l) => Buffer.byteLength(l, 'utf8'))))
console.log('ics DTSTART/DTEND ->', /DTSTART;VALUE=DATE:20261130/.test(icsText), /DTEND;VALUE=DATE:20261201/.test(icsText))
console.log('POST ics ->', (await post('ics', { date: day, dir: OUT })).status)

// ------------------------------------------------------------------ tmeet ---
// The settings endpoint and the meeting slice of a real build. Detailed
// success/auth/disabled/restart cases live in test/tmeet.mjs; this is the
// host-level smoke that keeps the API and build route covered here too.
console.log('--- tmeet ---')
const meetingDay = '2026-12-29'
const meetingStart = new Date(2026, 11, 29, 9, 30, 0, 0).getTime()
const meetingEnd = new Date(2026, 11, 29, 10, 15, 0, 0).getTime()
const tmeetCapability = {
  resolveCalls: [],
  calls: [],
  async resolveExecutable(name) {
    this.resolveCalls.push(name)
    return name === 'tmeet' ? '/stub/tmeet' : '/stub/git'
  },
  spawn({ argv }) {
    this.calls.push(argv)
    const isTmeet = argv[0] === '/stub/tmeet'
    const isMinutes = isTmeet && argv[1] === 'minutes' && argv[2] === 'get'
    const stdout = isMinutes
      ? JSON.stringify({ message: 'success', data: { minutes: [] } })
      : isTmeet
        ? JSON.stringify({ meeting_info_list: [{ meeting_id: 'host-smoke-1', meeting_code: '555666', subject: '周例会', start_time: meetingStart, end_time: meetingEnd }] })
        : ''
    const stream = (text) => ({ readFrom: (offset) => ({ text: text.slice(offset), nextOffset: text.length, lossy: false }) })
    return {
      done: Promise.resolve({ exitCode: isTmeet ? 0 : 1, signal: null }),
      collected: { stdout: stream(stdout), stderr: stream('') },
    }
  },
}
subprocessCapability = tmeetCapability
const tmeetCalls = () => tmeetCapability.calls.filter((argv) => argv[0] === '/stub/tmeet' && argv[1] === 'meeting')
const tmeetMinuteCalls = () => tmeetCapability.calls.filter((argv) => argv[0] === '/stub/tmeet' && argv[1] === 'minutes')
const tmeetDefault = await get('tmeet')
const tmeetDefaultJson = JSON.parse(tmeetDefault.body)
console.log('GET tmeet (default) ->', tmeetDefault.status, tmeetDefault.body)
if (tmeetDefault.status !== 200 || tmeetDefaultJson?.tmeet?.enabled !== true) {
  console.log('FAIL: GET tmeet should default to enabled')
  process.exitCode = 1
}
const tmeetDisabledReply = await post('tmeet', { enabled: false })
const tmeetDisabledJson = JSON.parse(tmeetDisabledReply.body)
console.log('POST tmeet false ->', tmeetDisabledReply.status, tmeetDisabledReply.body)
if (tmeetDisabledReply.status !== 200 || tmeetDisabledJson?.tmeet?.enabled !== false || inspectStore.tmeet.get('tmeet')?.enabled !== false) {
  console.log('FAIL: POST tmeet false should persist disabled in the tmeet table')
  process.exitCode = 1
}
const tmeetOffBuild = await runTool({ action: 'build', date: meetingDay })
console.log('build while tmeet off ->', tmeetOffBuild.ok, 'tmeet calls:', tmeetCalls().length)
if (tmeetOffBuild.ok !== true || tmeetCalls().length !== 0) {
  console.log('FAIL: disabled tmeet must still build and must not spawn the CLI')
  process.exitCode = 1
}
const tmeetBadReply = await post('tmeet', { enabled: 'yes' })
console.log('POST tmeet bad enabled ->', tmeetBadReply.status)
if (tmeetBadReply.status !== 400 || inspectStore.tmeet.get('tmeet')?.enabled !== false) {
  console.log('FAIL: invalid enabled must be 400 and leave the stored setting off')
  process.exitCode = 1
}
const tmeetOnReply = await post('tmeet', { enabled: true })
console.log('POST tmeet true ->', tmeetOnReply.status, tmeetOnReply.body)
const tmeetOnBuild = await runTool({ action: 'build', date: meetingDay })
const tmeetOnReport = JSON.parse((await get(`get?date=${meetingDay}`)).body)?.report
const tmeetOnMeetings = tmeetOnReport?.snapshot?.meetings ?? []
console.log('build with tmeet on ->', tmeetOnBuild.ok, JSON.stringify(tmeetOnReport?.snapshot?.meetingStatus))
if (tmeetOnBuild.ok !== true || tmeetCalls().length !== 1 || tmeetMinuteCalls().length !== 1 || tmeetOnMeetings.length !== 1 || tmeetOnMeetings[0]?.summary !== '' || tmeetOnMeetings[0]?.summaryStatus !== 'empty' || tmeetOnBuild.markdown?.includes('### 腾讯会议') !== true || tmeetOnReport?.snapshot?.meetingStatus?.count !== 1) {
  console.log('FAIL: enabled tmeet should spawn one list and one empty-minutes call and render one meeting with count=1')
  process.exitCode = 1
}
const tmeetLastJson = JSON.parse((await get('tmeet')).body)
console.log('GET tmeet last count ->', tmeetLastJson?.tmeet?.last?.ok, tmeetLastJson?.tmeet?.last?.count)
if (tmeetLastJson?.tmeet?.last?.ok !== true || tmeetLastJson?.tmeet?.last?.count !== 1) {
  console.log('FAIL: GET tmeet should publish the successful count')
  process.exitCode = 1
}
const tmeetOffAgain = await post('tmeet', { enabled: false })
console.log('POST tmeet false (restore) ->', tmeetOffAgain.status, JSON.stringify(tmeetCapability.resolveCalls))

// --------------------------------------------- 0.5.0 categories (HTTP + build) ---
console.log('--- 0.5.0 categories ---')
const hostCheck = (name, ok, detail) => {
  if (!ok) {
    console.log(`FAIL: ${name}${detail === undefined ? '' : ` — ${detail}`}`)
    process.exitCode = 1
  }
}
const postRaw = async (method, raw, headers = {}) => {
  const r = respond()
  await route.handler(
    {
      method: 'POST',
      url: `/daily-report/api/${method}`,
      headers,
      [Symbol.asyncIterator]: async function* () {
        yield Buffer.from(raw)
      },
    },
    r.res,
  )
  return r.out
}
const categoriesGet = async () => JSON.parse((await get('categories')).body)

const catDefault = await categoriesGet()
hostCheck(
  'GET categories defaults',
  catDefault.ok === true &&
    sameList(catDefault.categories.map((c) => c.key), ['work', 'study', 'research']) &&
    sameList(catDefault.categories.map((c) => c.label), ['工作', '学习', '个人研究']) &&
    catDefault.categories.every((c) => c.builtin === true) &&
    sameList(catDefault.calendarCategories, []),
  JSON.stringify(catDefault),
)

const catAdded = await post('categories', { op: 'add', label: ' 生活 ' })
const catAddedJson = JSON.parse(catAdded.body)
const life = catAddedJson.categories?.find((c) => c.builtin === false)
hostCheck(
  'POST categories add',
  catAdded.status === 200 &&
    catAddedJson.ok === true &&
    catAddedJson.categories.length === 4 &&
    life !== undefined &&
    life.label === '生活' &&
    /^c-[0-9a-z]{8}$/.test(life.key ?? '') &&
    life.builtin === false &&
    sameList(catAddedJson.calendarCategories, []),
  catAdded.body,
)
const storedCategories = inspectStore.preferences.get('categories')?.value
hostCheck('category definitions persist in preferences', Array.isArray(storedCategories) && storedCategories.length === 4 && storedCategories[3].key === life.key, JSON.stringify(storedCategories))
const dupAdd = await post('categories', { op: 'add', label: '学习' })
hostCheck('duplicate label is refused', dupAdd.status === 400 && JSON.parse(dupAdd.body).code === 'duplicate-label', dupAdd.body)
const badLabel = await post('categories', { op: 'add', label: '   ' })
hostCheck('blank label is refused', badLabel.status === 400 && JSON.parse(badLabel.body).code === 'invalid-label', badLabel.body)
hostCheck('refused adds do not change the list', (await categoriesGet()).categories.length === 4)

const catRenamed = await post('categories', { op: 'rename', key: 'work', label: '主业' })
const catRenamedJson = JSON.parse(catRenamed.body)
hostCheck(
  'POST categories rename keeps the key',
  catRenamed.status === 200 &&
    catRenamedJson.categories[0].key === 'work' &&
    catRenamedJson.categories[0].label === '主业' &&
    catRenamedJson.categories[0].builtin === true,
  catRenamed.body,
)
const reportAfterRename = JSON.parse((await get(`get?date=${day}`)).body)?.report
hostCheck(
  'rename reweaves the stored report',
  reportAfterRename?.renderVersion >= 10 &&
    reportAfterRename?.markdown?.includes('## 主业') &&
    reportAfterRename?.markdown?.includes('**主业**') === true &&
    reportAfterRename?.markdown?.includes('## 工作') === false,
  reportAfterRename?.markdown?.slice(0, 300),
)
const dupRename = await post('categories', { op: 'rename', key: 'work', label: '学习' })
hostCheck('rename onto an existing label is refused', dupRename.status === 400 && JSON.parse(dupRename.body).code === 'duplicate-label', dupRename.body)
const unknownRename = await post('categories', { op: 'rename', key: 'nope', label: 'X' })
hostCheck('rename of an unknown key is refused', unknownRename.status === 400 && JSON.parse(unknownRename.body).code === 'unknown-category', unknownRename.body)
hostCheck('refused renames do not change the list', (await categoriesGet()).categories[0].label === '主业')

// Entries can now be edited in place, and a category can be changed.
const entryRowsNow = JSON.parse((await get(`entries?date=${day}`)).body).entries
const eWork = entryRowsNow.find((e) => e.text === '手写一条完成')
const eStudy = entryRowsNow.find((e) => e.text === '读了一章书')
const eNote = entryRowsNow.find((e) => e.text === '备注一句')
hostCheck('the three existing entries are present', entryRowsNow.length === 3 && eWork !== undefined && eStudy !== undefined && eNote !== undefined, JSON.stringify(entryRowsNow))
const moved = await post('entries', { id: eWork.id, date: day, text: '改过的完成', category: 'study' })
const movedEntry = JSON.parse(moved.body).entry
hostCheck(
  'POST entries edits text and category in place',
  moved.status === 200 &&
    movedEntry?.id === eWork.id &&
    movedEntry?.createdAt === eWork.createdAt &&
    movedEntry?.kind === 'done' &&
    movedEntry?.category === 'study' &&
    movedEntry?.text === '改过的完成' &&
    typeof movedEntry?.updatedAt === 'number' &&
    movedEntry?.updatedAt >= eWork.updatedAt,
  moved.body,
)
const studyToWork = await post('entries', { id: eStudy.id, date: day, text: '读书笔记', category: 'work' })
hostCheck('entry moves from study to work', studyToWork.status === 200 && JSON.parse(studyToWork.body).entry?.category === 'work' && JSON.parse(studyToWork.body).entry?.text === '读书笔记' && JSON.parse(studyToWork.body).entry?.kind === 'done', studyToWork.body)
const noteToLife = await post('entries', { id: eNote.id, date: day, text: '生活备注', category: life.key })
hostCheck('a note entry moves to the custom category and keeps its kind', noteToLife.status === 200 && JSON.parse(noteToLife.body).entry?.category === life.key && JSON.parse(noteToLife.body).entry?.kind === 'note' && JSON.parse(noteToLife.body).entry?.text === '生活备注', noteToLife.body)
const rowsAfterEdit = JSON.parse((await get(`entries?date=${day}`)).body).entries
hostCheck('edits do not create extra entries', rowsAfterEdit.length === 3 && rowsAfterEdit.find((e) => e.text === '手写一条完成') === undefined, JSON.stringify(rowsAfterEdit))
const unknownEntry = await post('entries', { id: 'e-does-not-exist', date: day, text: '不应写入' })
hostCheck('editing an unknown entry id is 404', unknownEntry.status === 404 && (await get(`entries?date=${day}`)).body.includes('不应写入') === false, unknownEntry.body)
const crossDate = await post('entries', { id: eWork.id, date: '2026-12-02', text: '跨日修改' })
hostCheck('an id cannot edit another day', crossDate.status === 404 && JSON.parse((await get(`entries?date=${day}`)).body).entries.find((e) => e.id === eWork.id)?.text === '改过的完成' && JSON.parse((await get('entries?date=2026-12-02')).body).entries.length === 0, crossDate.body)
const reportAfterEdits = JSON.parse((await get(`get?date=${day}`)).body)?.report?.markdown ?? ''
hostCheck(
  'entry edits reweave into the right category sections',
  reportAfterEdits.includes('## 学习') &&
    reportAfterEdits.includes('## 主业') &&
    reportAfterEdits.includes('## 生活') &&
    reportAfterEdits.includes('改过的完成') &&
    reportAfterEdits.includes('读书笔记') &&
    reportAfterEdits.includes('生活备注'),
)

// Targets and repos accept the same category key list.
const lifeTargetReply = await post('targets', { kind: 'webhook', url: 'https://example.invalid/life-hook', label: '生活钩子', categories: [life.key] })
const lifeTarget = JSON.parse(lifeTargetReply.body).target
hostCheck('a target can be limited to a custom category', lifeTargetReply.status === 200 && sameList(lifeTarget?.categories, [life.key]), lifeTargetReply.body)
const repoToLife = await post('repos', { id: repoSaved.id, path: repoSaved.path, categories: [life.key, 'work'] })
const repoToLifeJson = JSON.parse(repoToLife.body)
hostCheck('a repo keeps several categories in report order', repoToLife.status === 200 && sameList(repoToLifeJson.repo?.categories, ['work', life.key]), repoToLife.body)
const inUseReply = await post('categories', { op: 'remove', key: life.key })
hostCheck('removing an in-use category is 409 category-in-use', inUseReply.status === 409 && JSON.parse(inUseReply.body).code === 'category-in-use', inUseReply.body)
hostCheck('the refused removal leaves the category in place', (await categoriesGet()).categories.length === 4)
await post('repos', { id: repoSaved.id, path: repoSaved.path, categories: [] })
const stillInUse = await post('categories', { op: 'remove', key: life.key })
hostCheck('a target still in use blocks removal', stillInUse.status === 409, stillInUse.body)
const removedLifeTarget = await post('targets', { op: 'remove', id: lifeTarget.id })
hostCheck('the temporary target can be removed', removedLifeTarget.status === 200, removedLifeTarget.body)
const stillInUseByEntry = await post('categories', { op: 'remove', key: life.key })
hostCheck('an entry still in use blocks removal', stillInUseByEntry.status === 409, stillInUseByEntry.body)
const entryBackToWork = await post('entries', { id: eNote.id, date: day, text: '生活备注', category: 'work' })
hostCheck('the note can move back to work', entryBackToWork.status === 200 && JSON.parse(entryBackToWork.body).entry?.category === 'work', entryBackToWork.body)

// Calendar scope: empty means everything, a list limits the .ics and the event.
const scopeSet = await post('categories', { op: 'calendar-scope', categories: ['study'] })
hostCheck('calendar-scope persists the chosen keys', scopeSet.status === 200 && sameList(JSON.parse(scopeSet.body).calendarCategories, ['study']), scopeSet.body)
const badScopeKey = await post('categories', { op: 'calendar-scope', categories: ['nope'] })
hostCheck('calendar-scope refuses unknown keys', badScopeKey.status === 400 && JSON.parse(badScopeKey.body).code === 'unknown-category', badScopeKey.body)
const badScopeShape = await post('categories', { op: 'calendar-scope', categories: 'work' })
hostCheck('calendar-scope requires an array', badScopeShape.status === 400 && JSON.parse(badScopeShape.body).code === 'invalid-categories', badScopeShape.body)
const calendarSubprocess = {
  calls: [],
  async resolveExecutable(name) {
    return name === 'osascript' ? '/stub/osascript' : `/stub/${name}`
  },
  spawn({ argv }) {
    this.calls.push(argv)
    const stream = (text) => ({ readFrom: (offset) => ({ text: text.slice(offset), nextOffset: text.length, lossy: false }) })
    return {
      done: Promise.resolve({ exitCode: 0, signal: null }),
      collected: { stdout: stream('created'), stderr: stream('') },
    }
  },
}
subprocessCapability = calendarSubprocess
// From here until the reset below the script drives the Apple Calendar
// adapter through its osascript stub. That adapter is macOS-only on a real
// host (lib/calendar.js refuses elsewhere), so the scenario declares the host
// it stands in for; the reveal checks further down run under the real
// platform again and expect xdg-open / open accordingly.
const restoreCalendarHost = simulatePlatform('darwin')
// The original calendar assertions above ran before this fake was installed;
// with no subprocess the event write failed but the route still returned 200.
const { readFileSync: readIcsFile } = await import('node:fs')
const unfold = (text) => text.replace(/\r\n[ \t]+/g, '')
const icsStudy = await post('ics', { date: day, dir: OUT })
const icsStudyText = unfold(readIcsFile(JSON.parse(icsStudy.body).file, 'utf8'))
hostCheck(
  'calendar scoped to study carries only study work',
  icsStudy.status === 200 &&
    JSON.parse(icsStudy.body).calendar?.ok === true &&
    icsStudyText.includes('改过的完成') &&
    !icsStudyText.includes('读书笔记') &&
    !icsStudyText.includes('生活备注'),
  icsStudyText.slice(icsStudyText.indexOf('DESCRIPTION'), 400),
)
await post('categories', { op: 'calendar-scope', categories: ['work'] })
const icsWork = await post('ics', { date: day, dir: OUT })
const icsWorkText = unfold(readIcsFile(JSON.parse(icsWork.body).file, 'utf8'))
hostCheck(
  'calendar scoped to work excludes other categories',
  icsWork.status === 200 &&
    icsWorkText.includes('读书笔记') &&
    !icsWorkText.includes('改过的完成') &&
    !icsWorkText.includes('生活备注'),
)
const scopeCleared = await post('categories', { op: 'calendar-scope', categories: [] })
hostCheck('empty calendar scope stores an empty list (everything)', scopeCleared.status === 200 && sameList(JSON.parse(scopeCleared.body).calendarCategories, []), scopeCleared.body)
const icsAll = await post('ics', { date: day, dir: OUT })
const icsAllText = unfold(readIcsFile(JSON.parse(icsAll.body).file, 'utf8'))
hostCheck('empty calendar scope includes every category', icsAll.status === 200 && icsAllText.includes('改过的完成') && icsAllText.includes('读书笔记'), icsAllText.slice(icsAllText.indexOf('DESCRIPTION'), 300))

// Push: a scoped target sends only its categories and no day-wide totals.
const fullHookReply = await post('targets', { kind: 'webhook', url: 'https://example.invalid/full-hook', label: '全量钩子' })
const fullHook = JSON.parse(fullHookReply.body).target
hostCheck('a full target stores an empty category list', fullHookReply.status === 200 && sameList(fullHook?.categories, []), fullHookReply.body)
const workHookReply = await post('targets', { kind: 'webhook', url: 'https://example.invalid/work-hook', label: '工作钩子', categories: ['work'] })
const workHook = JSON.parse(workHookReply.body).target
hostCheck('a scoped target stores its category', workHookReply.status === 200 && sameList(workHook?.categories, ['work']), workHookReply.body)
const pushed = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  pushed.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) })
  return new Response('{"errcode":0}', { status: 200, headers: { 'content-type': 'application/json' } })
}
let pushReply
try {
  pushReply = await post('push', { date: day })
} finally {
  globalThis.fetch = realFetch
}
const pushJson = JSON.parse(pushReply.body)
hostCheck('push reaches the wecom target and both webhooks', pushReply.status === 200 && pushJson.ok === true && pushJson.results?.length === 3 && pushJson.results.every((r) => r.ok === true) && pushed.length === 3, pushReply.body)
const fullCall = pushed.find((call) => call.url === 'https://example.invalid/full-hook')
const workCall = pushed.find((call) => call.url === 'https://example.invalid/work-hook')
const wecomCall = pushed.find((call) => call.url.includes('qyapi.weixin.qq.com'))
hostCheck(
  'full webhook carries the whole day and stats',
  fullCall !== undefined &&
    typeof fullCall.body.stats?.sessions === 'number' &&
    fullCall.body.markdown.includes('改过的完成') &&
    fullCall.body.markdown.includes('读书笔记') &&
    fullCall.body.markdown.includes('生活备注'),
  JSON.stringify(fullCall).slice(0, 300),
)
hostCheck(
  'scoped webhook carries only the work category and no totals',
  workCall !== undefined &&
    !('stats' in workCall.body) &&
    workCall.body.markdown.includes('读书笔记') &&
    workCall.body.markdown.includes('生活备注') &&
    !workCall.body.markdown.includes('改过的完成'),
  JSON.stringify(workCall).slice(0, 300),
)
hostCheck('wecom full target still receives all categories', wecomCall?.body?.msgtype === 'markdown' && wecomCall.body.markdown.content.includes('改过的完成') && wecomCall.body.markdown.content.includes('读书笔记'), JSON.stringify(wecomCall).slice(0, 200))
await post('targets', { op: 'remove', id: fullHook.id })
await post('targets', { op: 'remove', id: workHook.id })

// Removed category: no target/repo/entry uses it any more.
const catRemoved = await post('categories', { op: 'remove', key: life.key })
const catRemovedJson = JSON.parse(catRemoved.body)
hostCheck('an unused custom category can be removed', catRemoved.status === 200 && catRemovedJson.categories?.length === 3 && catRemovedJson.categories.every((c) => c.key !== life.key), catRemoved.body)
const reportAfterRemove = JSON.parse((await get(`get?date=${day}`)).body)?.report
hostCheck('removal reweaves the stored report without the old section', reportAfterRemove?.markdown?.includes('## 生活') === false && reportAfterRemove?.markdown?.includes('## 主业') === true, reportAfterRemove?.markdown?.slice(0, 250))
const builtinRemove = await post('categories', { op: 'remove', key: 'work' })
hostCheck('built-in categories cannot be removed', builtinRemove.status === 400 && JSON.parse(builtinRemove.body).code === 'builtin-category', builtinRemove.body)
const badOp = await post('categories', { op: 'explode' })
hostCheck('unknown category ops are 400 bad-request', badOp.status === 400 && JSON.parse(badOp.body).code === 'bad-request', badOp.body)
const notJson = await postRaw('categories', '{not json')
hostCheck('malformed JSON is 400 bad-request', notJson.status === 400 && JSON.parse(notJson.body).code === 'bad-request', notJson.body)
const arrayBody = await postRaw('categories', '[1,2]')
hostCheck('a non-object body is 400 bad-request', arrayBody.status === 400 && JSON.parse(arrayBody.body).code === 'bad-request', arrayBody.body)
const crossOrigin = await postRaw('categories', JSON.stringify({ op: 'add', label: '越权' }), { origin: 'https://evil.example' })
hostCheck('a cross-origin category write is 403 forbidden', crossOrigin.status === 403 && JSON.parse(crossOrigin.body).error === 'forbidden', crossOrigin.body)
const finalCat = await categoriesGet()
hostCheck('final category list is the default three, renamed work, empty calendar scope', sameList(finalCat.categories.map((c) => c.key), ['work', 'study', 'research']) && finalCat.categories[0].label === '主业' && sameList(finalCat.calendarCategories, []), JSON.stringify(finalCat))
hostCheck('the earlier wecom target is still the only target left', JSON.parse((await get('targets')).body).targets?.length === 1)
console.log('0.5.0 category integration finished')

// --------------------------------------------- 0.5.1 manual report body ---
console.log('--- 0.5.1 report-edit (manual body) ---')
const reportNow = async () => JSON.parse((await get(`get?date=${day}`)).body).report
const codeOf = (out) => {
  try {
    return JSON.parse(out.body).code
  } catch {
    return undefined
  }
}
const { manualSections, scopedManualMarkdown } = await import(join(PLUGIN_DIR, 'lib/manual.js'))
const { reportRecord } = await import(join(PLUGIN_DIR, 'lib/domain.js'))
const baseReport = await reportNow()

// API validation: refused writes must leave the stored report untouched.
const editNoReport = await post('report-edit', { date: '1999-01-01', markdown: 'x' })
hostCheck('report-edit is 404 report-not-found for a date with no stored report', editNoReport.status === 404 && codeOf(editNoReport) === 'report-not-found', editNoReport.body)
const editNoDate = await post('report-edit', { markdown: 'x' })
hostCheck('report-edit is 404 report-not-found when date is missing', editNoDate.status === 404 && codeOf(editNoDate) === 'report-not-found', editNoDate.body)
const resetNoReport = await post('report-edit', { date: '1999-01-01', reset: true })
hostCheck('report-edit reset is 404 report-not-found for a date with no stored report', resetNoReport.status === 404 && codeOf(resetNoReport) === 'report-not-found', resetNoReport.body)
const editNotString = await post('report-edit', { date: day, markdown: 42 })
hostCheck('report-edit refuses a non-string markdown (400 invalid-markdown)', editNotString.status === 400 && codeOf(editNotString) === 'invalid-markdown', editNotString.body)
const editMissing = await post('report-edit', { date: day })
hostCheck('report-edit refuses a missing markdown (400 invalid-markdown)', editMissing.status === 400 && codeOf(editMissing) === 'invalid-markdown', editMissing.body)
const editBlank = await post('report-edit', { date: day, markdown: ' \n\t ' })
hostCheck('report-edit refuses whitespace-only markdown (400 invalid-markdown)', editBlank.status === 400 && codeOf(editBlank) === 'invalid-markdown', editBlank.body)
const editLong = await post('report-edit', { date: day, markdown: 'a'.repeat(200001) })
hostCheck('report-edit refuses 200001 characters (400 invalid-markdown)', editLong.status === 400 && codeOf(editLong) === 'invalid-markdown', editLong.body)
const editBroken = await postRaw('report-edit', '{not json')
hostCheck('report-edit malformed JSON is 400 bad-request', editBroken.status === 400 && codeOf(editBroken) === 'bad-request', editBroken.body)
const editArray = await postRaw('report-edit', '[1,2]')
hostCheck('report-edit non-object body is 400 bad-request', editArray.status === 400 && codeOf(editArray) === 'bad-request', editArray.body)
const editCrossOrigin = await postRaw('report-edit', JSON.stringify({ date: day, markdown: '越权文本' }), { origin: 'https://evil.example' })
hostCheck('report-edit cross-origin write is 403 forbidden', editCrossOrigin.status === 403 && JSON.parse(editCrossOrigin.body).error === 'forbidden', editCrossOrigin.body)
const editRead = await get('report-edit')
hostCheck('report-edit GET is 405 method not allowed', editRead.status === 405 && JSON.parse(editRead.body).error === 'method not allowed', editRead.body)
hostCheck('refused report-edit calls leave the stored report unchanged', JSON.stringify(await reportNow()) === JSON.stringify(baseReport))

// The 200000 character boundary is accepted and can be reset again.
const huge = 'a'.repeat(200000)
const hugeSave = await post('report-edit', { date: day, markdown: huge })
const hugeJson = JSON.parse(hugeSave.body)
hostCheck('report-edit accepts exactly 200000 characters', hugeSave.status === 200 && hugeJson.ok === true && hugeJson.report?.markdown === huge && hugeJson.report?.manualMarkdown === huge, hugeSave.status)
const hugeResetReply = await post('report-edit', { date: day, reset: true })
const hugeReset = JSON.parse(hugeResetReply.body).report
hostCheck('reset drops the huge manual body', hugeResetReply.status === 200 && hugeReset?.manualMarkdown === undefined && hugeReset?.markdown !== huge)

const manualText = [
  'PRIVATE-PREAMBLE-不应出现在分类范围输出里',
  '',
  '# 我手写的标题',
  '',
  '## 总结',
  '',
  '手工-总结句子-丁，没有统计。',
  '',
  '## 主业',
  '',
  '- 手工-主业句子-甲',
  '',
  '## 学习',
  '',
  '- 手工-学习句子-乙',
  '',
  '## 个人研究',
  '',
  '- 手工-研究句子-丙',
  '',
  '## 其他',
  '',
  '- 手工-未分类句子-戊',
  '',
].join('\n')
const beforeSave = await reportNow()
const saveReply = await post('report-edit', { date: day, markdown: manualText.replace(/\n/g, '\r\n') })
const saveJson = JSON.parse(saveReply.body)
const saved = saveJson.report
hostCheck(
  'report-edit saves the manual text and normalizes CRLF to LF',
  saveReply.status === 200 &&
    saveJson.ok === true &&
    saved?.markdown === manualText &&
    saved?.manualMarkdown === manualText &&
    !saved.markdown.includes('\r'),
  saveReply.status,
)
hostCheck(
  'manual save leaves snapshot, stats, sources, entries, repos and renderVersion untouched',
  JSON.stringify(saved.snapshot) === JSON.stringify(beforeSave.snapshot) &&
    JSON.stringify(saved.stats) === JSON.stringify(beforeSave.stats) &&
    JSON.stringify(saved.sources) === JSON.stringify(beforeSave.sources) &&
    JSON.stringify(saved.entries) === JSON.stringify(beforeSave.entries) &&
    JSON.stringify(saved.repos) === JSON.stringify(beforeSave.repos) &&
    saved.renderVersion === beforeSave.renderVersion &&
    saved.createdAt === beforeSave.createdAt &&
    saved.status === beforeSave.status,
)
hostCheck('manual save advances updatedAt', typeof saved.updatedAt === 'number' && saved.updatedAt > beforeSave.updatedAt, `${beforeSave.updatedAt} -> ${saved.updatedAt}`)
// The store round-trips a report through its schema, which rebuilds the object
// in schema field order; compare field-by-field so key order cannot matter.
const sameRecord = (a, b) => {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameRecord(a[k], b[k]))
}
hostCheck('GET get returns the manual body', sameRecord(await reportNow(), saved))
const parsedManual = reportRecord.parse(saved)
hostCheck('the domain schema preserves manualMarkdown through parse', parsedManual.markdown === manualText && parsedManual.manualMarkdown === manualText)
const parsedLegacy = reportRecord.parse(beforeSave)
hostCheck('the domain schema accepts a report without manualMarkdown', parsedLegacy.markdown === beforeSave.markdown && parsedLegacy.manualMarkdown === undefined)
let manualTypeRejected = false
try {
  reportRecord.parse({ ...saved, manualMarkdown: 12 })
} catch {
  manualTypeRejected = true
}
hostCheck('the domain schema rejects a non-string manualMarkdown', manualTypeRejected)
const expectedWork = `# 日报 · ${day}\n\n## 主业\n\n- 手工-主业句子-甲\n`
hostCheck('scopedManualMarkdown keeps only the chosen heading section', scopedManualMarkdown(manualText, [{ label: '主业' }], day) === expectedWork, JSON.stringify(scopedManualMarkdown(manualText, [{ label: '主业' }], day)))
hostCheck(
  'scopedManualMarkdown fails closed for text without headings',
  scopedManualMarkdown('读一段没有标题的私密内容', [{ label: '主业' }], day) === `# 日报 · ${day}\n`,
)
const fencedInWork = '## 工作\n\n```bash\n## 学习\n秘密-学习内容\n```\n'
hostCheck(
  'a fenced code block heading is not a section boundary',
  scopedManualMarkdown(fencedInWork, [{ label: '学习' }], day) === `# 日报 · ${day}\n` &&
    scopedManualMarkdown(fencedInWork, [{ label: '工作' }], day).includes('秘密-学习内容') &&
    scopedManualMarkdown(fencedInWork, [{ label: '工作' }], day).includes('```bash'),
  JSON.stringify(scopedManualMarkdown(fencedInWork, [{ label: '学习' }], day)),
)
const longerFence = '## 工作\n\n````md\n```\n## 学习\n秘密-学习内容\n```\n````\n'
hostCheck(
  'a shorter fence inside a longer fence does not close it',
  scopedManualMarkdown(longerFence, [{ label: '学习' }], day) === `# 日报 · ${day}\n` &&
    scopedManualMarkdown(longerFence, [{ label: '工作' }], day).includes('秘密-学习内容'),
)
const commentedInWork = '## 工作\n\n<!--\n## 学习\n秘密-学习内容\n-->\n'
hostCheck(
  'a heading inside a multi-line HTML comment is not a section boundary',
  scopedManualMarkdown(commentedInWork, [{ label: '学习' }], day) === `# 日报 · ${day}\n` &&
    scopedManualMarkdown(commentedInWork, [{ label: '工作' }], day).includes('秘密-学习内容'),
  JSON.stringify(scopedManualMarkdown(commentedInWork, [{ label: '学习' }], day)),
)
const fenceThenRealHeading = '## 工作\n\n```bash\n## 学习\n秘密-代码\n```\n\n## 学习\n- 真正学习\n'
hostCheck(
  'a real heading after a closed fence is still a section boundary',
  scopedManualMarkdown(fenceThenRealHeading, [{ label: '学习' }], day) === `# 日报 · ${day}\n\n## 学习\n- 真正学习\n` &&
    !scopedManualMarkdown(fenceThenRealHeading, [{ label: '学习' }], day).includes('秘密-代码') &&
    scopedManualMarkdown(fenceThenRealHeading, [{ label: '工作' }], day).includes('秘密-代码'),
  JSON.stringify(scopedManualMarkdown(fenceThenRealHeading, [{ label: '学习' }], day)),
)
const unclosedFence = '## 工作\n\n~~~\n## 学习\n秘密-未闭\n'
hostCheck(
  'an unclosed fence keeps every later heading inside the current section',
  scopedManualMarkdown(unclosedFence, [{ label: '学习' }], day) === `# 日报 · ${day}\n` &&
    scopedManualMarkdown(unclosedFence, [{ label: '工作' }], day).includes('秘密-未闭'),
  JSON.stringify(scopedManualMarkdown(unclosedFence, [{ label: '学习' }], day)),
)
const commentThenRealHeading = '## 工作\n\n<!--\n## 学习\n秘密-注释\n-->\n\n## 学习\n- 真正学习\n'
hostCheck(
  'a real heading after a closed HTML comment is still a section boundary',
  scopedManualMarkdown(commentThenRealHeading, [{ label: '学习' }], day) === `# 日报 · ${day}\n\n## 学习\n- 真正学习\n` &&
    !scopedManualMarkdown(commentThenRealHeading, [{ label: '学习' }], day).includes('秘密-注释'),
  JSON.stringify(scopedManualMarkdown(commentThenRealHeading, [{ label: '学习' }], day)),
)
const inlineTicksInInfo = '## 工作\n```js``` 表示行内代码\n## 学习\n学习私密内容\n## 研究\n研究内容\n'
hostCheck(
  'a backtick line whose info string contains backticks is not a fence opener',
  manualSections(inlineTicksInInfo).map((section) => section.label).join('|') === '工作|学习|研究' &&
    scopedManualMarkdown(inlineTicksInInfo, [{ label: '学习' }], day).includes('学习私密内容'),
  JSON.stringify(manualSections(inlineTicksInInfo).map((section) => section.label)),
)
hostCheck(
  'a real heading after inline backticks is still a section boundary and stays out of work scope',
  !scopedManualMarkdown(inlineTicksInInfo, [{ label: '工作' }], day).includes('学习私密内容') &&
    !scopedManualMarkdown(inlineTicksInInfo, [{ label: '工作' }], day).includes('研究内容'),
)

// A manual body survives entry edits, category renames and rebuilds.
const addAfterManual = await runTool({ action: 'add-entry', date: day, text: '新增条目-丙', entryKind: 'done', category: 'work' })
hostCheck('a live entry can be added while the report is manual', addAfterManual.ok === true, addAfterManual.message)
const afterAdd = await reportNow()
hostCheck('entry reweave skips the manual body', afterAdd.markdown === manualText && afterAdd.manualMarkdown === manualText && afterAdd.updatedAt === saved.updatedAt)
const renameWhileManual = await post('categories', { op: 'rename', key: 'research', label: '研究二' })
const afterRenameWhileManual = await reportNow()
hostCheck(
  'category rename reweave skips the manual body',
  renameWhileManual.status === 200 &&
    afterRenameWhileManual.markdown === manualText &&
    afterRenameWhileManual.manualMarkdown === manualText &&
    afterRenameWhileManual.updatedAt === saved.updatedAt,
  `rename status ${renameWhileManual.status}`,
)
const renameBackWhileManual = await post('categories', { op: 'rename', key: 'research', label: '个人研究' })
hostCheck('renaming the category back also leaves the manual body alone', renameBackWhileManual.status === 200 && sameRecord(await reportNow(), saved))

const { dayWindow } = await import(join(PLUGIN_DIR, 'lib/dates.js'))
const win = dayWindow(day)
const originalListSessions = sessionQuery.listSessions
const originalTitles = sessionQuery.readTitleSnapshots
const originalReadSession = sessionQuery.readSession
sessionQuery.listSessions = async () => [{ header: { id: 'manual-build-session', createdAt: win.from + 3600000, cwd: PLUGIN_DIR } }]
sessionQuery.readTitleSnapshots = async (ids) => ids.map(() => ({ status: 'fulfilled', value: { title: '手工期间的新会话' } }))
sessionQuery.readSession = async () => ({ events: [{ time: win.from + 3660000, type: 'user/message', data: { content: [{ type: 'text', text: '帮我看一下这个报错' }] } }] })
try {
  await runTool({ action: 'build', date: day })
} finally {
  sessionQuery.listSessions = originalListSessions
  sessionQuery.readTitleSnapshots = originalTitles
  sessionQuery.readSession = originalReadSession
}
const built = await reportNow()
hostCheck(
  'build keeps the manual body while refreshing snapshot and stats',
  built.markdown === manualText &&
    built.manualMarkdown === manualText &&
    built.snapshot?.sessions?.length === 1 &&
    built.snapshot.sessions[0].id === 'manual-build-session' &&
    built.stats?.sessions === 1 &&
    built.snapshot?.stats?.sessions === 1 &&
    built.updatedAt > saved.updatedAt,
  JSON.stringify({ sessions: built.snapshot?.sessions?.length, stats: built.stats }),
)

// Exports use the edited body.
const mdFileReply = await post('export', { date: day, dir: OUT, format: 'md' })
const mdFile = JSON.parse(mdFileReply.body).file
const mdWritten = readIcsFile(mdFile, 'utf8')
hostCheck(
  'markdown export writes the manual body',
  mdFileReply.status === 200 && mdWritten.includes('手工-总结句子-丁') && mdWritten.includes('手工-主业句子-甲') && mdWritten.includes('手工-未分类句子-戊') && !mdWritten.includes('改过的完成'),
  String(mdWritten).slice(0, 80),
)

// CSV and Excel exports are one structured five-column table built from the
// stored snapshot + live entries + current categories: 分类/类型/时间/来源/内容.
// Neither parses frozen Markdown, so cells never keep `**`/backticks and the
// counts are real rows. CSV is a single table (BOM+CRLF); xlsx is a zip with
// the same table in the 日报 sheet and an optional 历史日报 sheet.
const tableDay = '2026-11-28'
const tableText = [
  '# 日报 · 2026-11-28',
  '',
  '## 今日要点',
  '',
  '- 要点一，含逗号',
  '- 要点二"含引号"',
  '',
  '## 关键进展',
  '',
  '### 完成',
  '',
  '- 完成事项甲',
  '- 完成事项乙',
  '',
  '### 在做',
  '',
  '- 在做事项丙',
  '',
  '### 待办',
  '',
  '- 待办事项丁',
  '',
  '## 风险点',
  '',
  '- 阻塞：等待接口',
  '',
].join('\n')
await runTool({ action: 'build', date: tableDay })
await post('report-edit', { date: tableDay, markdown: tableText })
await runTool({ action: 'add-entry', date: tableDay, text: '完成 **加粗** 与 `代码`, 带逗号', entryKind: 'done', category: 'work' })
await runTool({ action: 'add-entry', date: tableDay, text: '在做 `调研` 事项', entryKind: 'doing', category: 'study' })
await runTool({ action: 'add-entry', date: tableDay, text: '备注 **一句**', entryKind: 'note' })

/** Minimal RFC-4180 reader for the CRLF CSV the plugin writes. */
function parseCsvRows(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      i += 1
    } else field += ch
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** Read the text parts of a zip written by the docx or xlsx renderer. */
function zipTextParts(buffer) {
  let eocd = -1
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return new Map()
  const count = buffer.readUInt16LE(eocd + 10)
  let pointer = buffer.readUInt32LE(eocd + 16)
  const parts = new Map()
  for (let n = 0; n < count; n += 1) {
    const method = buffer.readUInt16LE(pointer + 10)
    const compressedSize = buffer.readUInt32LE(pointer + 20)
    const nameLength = buffer.readUInt16LE(pointer + 28)
    const extraLength = buffer.readUInt16LE(pointer + 30)
    const commentLength = buffer.readUInt16LE(pointer + 32)
    const localOffset = buffer.readUInt32LE(pointer + 42)
    const name = buffer.subarray(pointer + 46, pointer + 46 + nameLength).toString('utf8')
    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28)
    const body = buffer.subarray(dataStart, dataStart + compressedSize)
    parts.set(name, method === 8 ? inflateRawSync(body).toString('utf8') : body.toString('utf8'))
    pointer += 46 + nameLength + extraLength + commentLength
  }
  return parts
}

const csvExport = await runTool({ action: 'export', date: tableDay, dir: OUT, format: 'csv' })
const csvText = readIcsFile(csvExport.file, 'utf8')
const csvRows = parseCsvRows(csvText.replace(/^\ufeff/, ''))
hostCheck(
  'CSV export starts with a BOM and the five-column header',
  csvExport.ok === true && csvText.startsWith('\ufeff') && csvRows[0]?.join(',') === '分类,类型,时间,来源,内容',
  csvText.slice(0, 60),
)
hostCheck(
  'CSV export names the file 日报-<date>',
  csvExport.file.endsWith(`日报-${tableDay}.csv`),
  csvExport.file,
)
hostCheck(
  'CSV export is one five-column table with a single header and no blank rows',
  csvRows.length > 4 &&
    csvRows.every((row) => row.length === 5) &&
    csvRows.filter((row) => row[0] === '分类' && row[1] === '类型').length === 1 &&
    !csvRows.some((row) => row.some((cell) => cell === '分段' || cell === '内容' ) && row.length === 2) &&
    !csvRows.some((row) => row[0] === '日期' || row.every((cell) => cell === '')),
  JSON.stringify(csvRows.slice(0, 5)),
)
hostCheck(
  'CSV export carries typed rows from live entries and quotes a cell with a comma',
  csvRows.some((row) => row[0] === '主业' && row[1] === '完成' && row[3] === '手写' && row[4] === '完成 加粗 与 代码, 带逗号') &&
    csvRows.some((row) => row[0] === '学习' && row[1] === '在做' && row[3] === '手写' && row[4] === '在做 调研 事项') &&
    csvRows.some((row) => row[1] === '备注' && row[3] === '手写' && row[4] === '备注 一句') &&
    csvText.includes('"完成 加粗 与 代码, 带逗号"'),
  csvRows.filter((row) => row[3] === '手写').map((row) => row.join('|')).join(' / '),
)
hostCheck(
  'CSV export has no ** or backtick markdown left in any cell',
  !csvRows.some((row) => row.some((cell) => cell.includes('**') || cell.includes('`'))),
  csvRows.filter((row) => row.some((cell) => cell.includes('**') || cell.includes('`'))).map((row) => row.join('|')).join(' / '),
)
const xlsxExport = await runTool({ action: 'export', date: tableDay, dir: OUT, format: 'xlsx' })
const xlsxBytes = readIcsFile(xlsxExport.file)
hostCheck(
  'xlsx export writes a zip archive named 日报-<date>',
  xlsxExport.ok === true && xlsxBytes.length > 4 && xlsxBytes[0] === 0x50 && xlsxBytes[1] === 0x4b && xlsxExport.file.endsWith(`日报-${tableDay}.xlsx`),
  `${xlsxBytes.length} bytes ${xlsxExport.file}`,
)
hostCheck('csv and xlsx exports land beside each other', csvExport.file.endsWith('.csv') && xlsxExport.file.endsWith('.xlsx'), `${csvExport.file} / ${xlsxExport.file}`)
const xlsxParts = zipTextParts(xlsxBytes)
const xlsxBook = xlsxParts.get('xl/workbook.xml') ?? ''
const xlsxSheetNames = [...xlsxBook.matchAll(/<sheet[^>]*name="([^"]+)"/g)].map((match) => match[1])
const xlsxDaySheet = xlsxParts.get('xl/worksheets/sheet1.xml') ?? ''
hostCheck(
  'single-day xlsx has one 日报 sheet with the five-column structured table',
  xlsxSheetNames.length === 1 &&
    xlsxSheetNames[0] === '日报' &&
    ['分类', '类型', '时间', '来源', '内容'].every((label) => xlsxDaySheet.includes(label)) &&
    xlsxDaySheet.includes('完成 加粗 与 代码, 带逗号') &&
    !xlsxDaySheet.includes('**'),
  `${xlsxSheetNames.join(',')} / ${xlsxDaySheet.slice(0, 200)}`,
)

// Range and all-history exports: a second day makes the 历史日报 sheet appear.
const rangeDay = '2026-11-29'
await runTool({ action: 'add-entry', date: rangeDay, text: '范围第二天句子', entryKind: 'done', category: 'study' })
await runTool({ action: 'build', date: rangeDay })
const allExport = await runTool({ action: 'export', date: tableDay, dir: OUT, format: 'xlsx', range: 'all' })
const allBytes = readIcsFile(allExport.file)
hostCheck(
  'all-history xlsx export names the file 日报-全部 and is a zip',
  allExport.ok === true && allExport.file.endsWith('日报-全部.xlsx') && allBytes[0] === 0x50 && allBytes[1] === 0x4b,
  allExport.file,
)
const allParts = zipTextParts(allBytes)
const allBook = allParts.get('xl/workbook.xml') ?? ''
const allSheetNames = [...allBook.matchAll(/<sheet[^>]*name="([^"]+)"/g)].map((match) => match[1])
hostCheck(
  'all-history xlsx keeps both sheets: 日报 and 历史日报',
  allSheetNames.includes('日报') && allSheetNames.includes('历史日报'),
  allSheetNames.join(','),
)
const rangeCsv = await runTool({ action: 'export', date: tableDay, dir: OUT, format: 'csv', from: '2026-11-28', to: '2026-11-29' })
const rangeCsvText = readIcsFile(rangeCsv.file, 'utf8')
hostCheck(
  'custom-range CSV export names the file 日报-<from>至<to> and carries both days',
  rangeCsv.ok === true &&
    rangeCsv.file.endsWith('日报-2026-11-28至2026-11-29.csv') &&
    rangeCsvText.includes('2026-11-29') &&
    rangeCsvText.includes('范围第二天句子'),
  rangeCsv.file,
)
hostCheck(
  'range CSV export is still a single five-column table with one header',
  rangeCsvText.replace(/^\ufeff/, '').split('\r\n').filter((line) => line.startsWith('分类,类型,时间,来源,内容')).length === 1 &&
    !rangeCsvText.includes('历史日报') &&
    parseCsvRows(rangeCsvText.replace(/^\ufeff/, '')).every((row) => row.length === 5),
  rangeCsvText.slice(0, 160),
)

// md/docx re-render from the stored snapshot with live entries on export; the
// docx render drops HTML containers entirely and every format shares the
// 日报-<date>.<ext> filename.
const autoDay = '2026-12-18'
await runTool({ action: 'add-entry', date: autoDay, text: '自动重渲句子-甲', entryKind: 'done', category: 'work' })
await runTool({ action: 'build', date: autoDay })
await runTool({ action: 'add-entry', date: autoDay, text: '导出时新加句子-乙', entryKind: 'done', category: 'study' })
const autoMdReply = await post('export', { date: autoDay, dir: OUT, format: 'md' })
const autoMdFile = JSON.parse(autoMdReply.body).file
const autoMdText = readIcsFile(autoMdFile, 'utf8')
hostCheck(
  'markdown export re-renders the stored snapshot with live entries',
  autoMdReply.status === 200 &&
    autoMdFile.endsWith(`日报-${autoDay}.md`) &&
    autoMdText.includes('自动重渲句子-甲') &&
    autoMdText.includes('导出时新加句子-乙'),
  `${autoMdFile} / ${autoMdText.slice(0, 120)}`,
)
const autoDocxReply = await post('export', { date: autoDay, dir: OUT, format: 'docx' })
const autoDocxFile = JSON.parse(autoDocxReply.body).file
const autoDocxParts = zipTextParts(readIcsFile(autoDocxFile))
const autoDocXml = autoDocxParts.get('word/document.xml') ?? ''
hostCheck(
  'docx export re-renders with format docx and contains no details/summary or HTML tags',
  autoDocxReply.status === 200 &&
    autoDocxFile.endsWith(`日报-${autoDay}.docx`) &&
    autoDocXml.includes('自动重渲句子-甲') &&
    autoDocXml.includes('导出时新加句子-乙') &&
    !autoDocXml.includes('<details') &&
    !autoDocXml.includes('</details') &&
    !autoDocXml.includes('<summary') &&
    !autoDocXml.includes('</summary'),
  `${autoDocxFile} / ${autoDocXml.slice(0, 160)}`,
)
const autoCsvReply = await post('export', { date: autoDay, dir: OUT, format: 'csv' })
const autoXlsxReply = await post('export', { date: autoDay, dir: OUT, format: 'xlsx' })
const autoIcsReply = await runTool({ action: 'export-ics', date: autoDay, dir: OUT })
const autoCsvFile = JSON.parse(autoCsvReply.body).file
const autoXlsxFile = JSON.parse(autoXlsxReply.body).file
const autoIcsFile = autoIcsReply.file
hostCheck(
  'md/docx/csv/xlsx/ics exports all share the 日报-<date>.<ext> filename',
  [autoCsvFile, autoXlsxFile, autoIcsFile].every((file) => file.startsWith(join(OUT, `日报-${autoDay}.`))),
  `${autoMdFile} / ${autoDocxFile} / ${autoCsvFile} / ${autoXlsxFile} / ${autoIcsFile}`,
)

// Push: full targets get the manual body verbatim with stats; a scoped target
// gets only its own manual section and no day-wide totals.
const manualFullHook = JSON.parse((await post('targets', { kind: 'webhook', url: 'https://example.invalid/manual-full-hook', label: '手工全量钩子' })).body).target
const manualWorkHook = JSON.parse((await post('targets', { kind: 'webhook', url: 'https://example.invalid/manual-work-hook', label: '手工工作钩子', categories: ['work'] })).body).target
const manualPushed = []
const realFetchAgain = globalThis.fetch
globalThis.fetch = async (url, init) => {
  manualPushed.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) })
  return new Response('{"errcode":0}', { status: 200, headers: { 'content-type': 'application/json' } })
}
let manualPushReply
try {
  manualPushReply = await post('push', { date: day })
} finally {
  globalThis.fetch = realFetchAgain
}
const manualPushJson = JSON.parse(manualPushReply.body)
const manualFullCall = manualPushed.find((call) => call.url === 'https://example.invalid/manual-full-hook')
const manualWorkCall = manualPushed.find((call) => call.url === 'https://example.invalid/manual-work-hook')
const manualWecomCall = manualPushed.find((call) => call.url.includes('qyapi.weixin.qq.com'))
hostCheck('manual push reaches all three targets', manualPushReply.status === 200 && manualPushJson.ok === true && manualPushJson.results?.length === 3 && manualPushed.length === 3, manualPushReply.body)
hostCheck(
  'full webhook push carries the manual body verbatim with stats',
  manualFullCall !== undefined &&
    manualFullCall.body.markdown === manualText &&
    typeof manualFullCall.body.stats?.sessions === 'number' &&
    manualFullCall.body.stats.sessions === built.stats.sessions &&
    manualFullCall.body.markdown.includes('手工-未分类句子-戊') &&
    !manualFullCall.body.markdown.includes('改过的完成'),
  JSON.stringify(manualFullCall?.body?.markdown?.slice(0, 60)),
)
hostCheck(
  'scoped webhook push keeps only its manual section and no totals or summary',
  manualWorkCall !== undefined &&
    manualWorkCall.body.markdown === expectedWork &&
    !('stats' in manualWorkCall.body) &&
    !manualWorkCall.body.markdown.includes('总结') &&
    !manualWorkCall.body.markdown.includes('手工-学习句子-乙') &&
    !manualWorkCall.body.markdown.includes('手工-研究句子-丙') &&
    !manualWorkCall.body.markdown.includes('PRIVATE-PREAMBLE') &&
    !manualWorkCall.body.markdown.includes('我手写的标题') &&
    !manualWorkCall.body.markdown.includes('手工-未分类句子-戊'),
  manualWorkCall?.body?.markdown,
)
hostCheck(
  'wecom push uses the manual body',
  manualWecomCall?.body?.msgtype === 'markdown' &&
    manualWecomCall.body.markdown?.content?.includes('手工-总结句子-丁') &&
    manualWecomCall.body.markdown.content.includes('手工-主业句子-甲') &&
    !manualWecomCall.body.markdown.content.includes('改过的完成'),
)
await post('targets', { op: 'remove', id: manualFullHook.id })
await post('targets', { op: 'remove', id: manualWorkHook.id })

// Calendar/ics: the whole scope carries the manual body; a category scope only
// its own section, with no summary block from the rest of the report.
const icsManualFullReply = await post('ics', { date: day, dir: OUT })
const icsManualFullJson = JSON.parse(icsManualFullReply.body)
const icsManualFullText = unfold(readIcsFile(icsManualFullJson.file, 'utf8'))
hostCheck(
  'full calendar event description carries the manual body',
  icsManualFullReply.status === 200 &&
    icsManualFullJson.calendar?.ok === true &&
    icsManualFullText.includes('手工-总结句子-丁') &&
    icsManualFullText.includes('手工-主业句子-甲') &&
    icsManualFullText.includes('手工-学习句子-乙') &&
    icsManualFullText.includes('手工-研究句子-丙') &&
    !icsManualFullText.includes('改过的完成'),
  icsManualFullText.slice(icsManualFullText.indexOf('DESCRIPTION'), 240),
)
const calendarDescFull = calendarSubprocess.calls.at(-1)?.[5] ?? ''
hostCheck(
  'the manual body does not leak untouched auto text',
  !calendarDescFull.includes('改过的完成') && calendarDescFull.includes('手工-主业句子-甲'),
  String(calendarDescFull).slice(0, 80),
)
const scopeWorkAgain = await post('categories', { op: 'calendar-scope', categories: ['work'] })
hostCheck('calendar scope can be limited to work for manual-body checks', scopeWorkAgain.status === 200)
const icsManualWorkReply = await post('ics', { date: day, dir: OUT })
const icsManualWorkJson = JSON.parse(icsManualWorkReply.body)
const icsManualWorkText = unfold(readIcsFile(icsManualWorkJson.file, 'utf8'))
hostCheck(
  'scoped calendar/ics carries only the chosen manual section and no totals or other categories',
  icsManualWorkReply.status === 200 &&
    icsManualWorkJson.calendar?.ok === true &&
    icsManualWorkText.includes('手工-主业句子-甲') &&
    !icsManualWorkText.includes('手工-总结句子-丁') &&
    !icsManualWorkText.includes('手工-学习句子-乙') &&
    !icsManualWorkText.includes('手工-研究句子-丙') &&
    !icsManualWorkText.includes('PRIVATE-PREAMBLE') &&
    !icsManualWorkText.includes('我手写的标题') &&
    !icsManualWorkText.includes('手工-未分类句子-戊') &&
    !icsManualWorkText.includes('改过的完成'),
  icsManualWorkText.slice(icsManualWorkText.indexOf('DESCRIPTION'), 240),
)
await post('categories', { op: 'calendar-scope', categories: [] })
restoreCalendarHost()

// Reset: render again from the current snapshot, live entries and categories.
const resetReply = await post('report-edit', { date: day, reset: true })
const resetJson = JSON.parse(resetReply.body)
const resetReport = resetJson.report
hostCheck(
  'reset renders again from the current snapshot and live entries and drops manualMarkdown',
  resetReply.status === 200 &&
    resetJson.ok === true &&
    resetReport?.manualMarkdown === undefined &&
    typeof resetReport?.markdown === 'string' &&
    resetReport.markdown.includes('改过的完成') &&
    resetReport.markdown.includes('读书笔记') &&
    resetReport.markdown.includes('新增条目-丙') &&
    !resetReport.markdown.includes('手工-主业句子-甲') &&
    resetReport.updatedAt > built.updatedAt &&
    JSON.stringify(resetReport.snapshot) === JSON.stringify(built.snapshot) &&
    JSON.stringify(resetReport.stats) === JSON.stringify(built.stats),
  resetReport?.markdown?.slice(0, 120),
)
const renameAfterReset = await post('categories', { op: 'rename', key: 'study', label: '学习二' })
const afterResetRename = await reportNow()
hostCheck('after reset a category rename renders the report again', renameAfterReset.status === 200 && afterResetRename.markdown.includes('## 学习二') && afterResetRename.markdown.includes('读书笔记'))
const renameBackAfterReset = await post('categories', { op: 'rename', key: 'study', label: '学习' })
const afterResetRenameBack = await reportNow()
hostCheck(
  'renaming back restores the automatic section',
  renameBackAfterReset.status === 200 && afterResetRenameBack.markdown.includes('## 学习\n') && !afterResetRenameBack.markdown.includes('## 学习二'),
)
const finalTargets = JSON.parse((await get('targets')).body).targets
hostCheck('only the original wecom target remains after the manual push checks', finalTargets?.length === 1, JSON.stringify(finalTargets?.map((t) => t.label)))
console.log('0.5.1 report-edit integration finished')

// --------------------------------------- 0.6.x storage / export-dir / reveal ---
console.log('--- 0.6.x storage pane backend ---')
const postJson = async (method, body, headers = {}) =>
  postRaw(method, JSON.stringify(body), { 'content-type': 'application/json', ...headers })
const storageNow = async () => JSON.parse((await get('storage')).body)
const configNow = async () => JSON.parse((await get('config')).body).config

const storageFirst = await storageNow()
const storageBlock = storageFirst.storage
hostCheck(
  'GET storage answers 200 with the real sqlite path, existence, sizes and counts',
  storageFirst.ok === true &&
    storageFirst.storage.dbPath === STORE_DB &&
    storageFirst.storage.exists === true &&
    storageFirst.storage.exportDirIsDefault === true &&
    Number.isFinite(storageFirst.storage.sizeBytes) && storageFirst.storage.sizeBytes >= 0 &&
    Number.isFinite(storageFirst.storage.walBytes) && storageFirst.storage.walBytes >= 0 &&
    Object.keys(storageFirst.storage.counts).join(',') === 'reports,entries,repos,targets,schedule,tmeet,preferences' &&
    Object.values(storageFirst.storage.counts).every((n) => Number.isInteger(n) && n >= 0),
  JSON.stringify(storageFirst.storage),
)
const reportListNow = JSON.parse((await get('list')).body).reports
const targetListNow = JSON.parse((await get('targets')).body).targets
hostCheck(
  'storage counts agree with the real tables',
  storageBlock.counts.reports === reportListNow.length && storageBlock.counts.targets === targetListNow.length,
  `${storageBlock.counts.reports}/${reportListNow.length} reports, ${storageBlock.counts.targets}/${targetListNow.length} targets`,
)
hostCheck(
  'GET storage does not leak record bodies or push secrets',
  !JSON.stringify(storageFirst).includes('qyapi.weixin.qq.com') && !JSON.stringify(storageFirst).includes('manualMarkdown'),
)
const configFirst = await configNow()
hostCheck(
  'config exposes an absolute exportDir and whether it is the default',
  configFirst.exportDir === join(homedir(), 'Downloads') && configFirst.exportDirIsDefault === true,
  `${configFirst.exportDir} / ${configFirst.exportDirIsDefault}`,
)

// export-dir validation and same-origin / JSON content-type checks
const prefsBeforeDir = storageBlock.counts.preferences
const EXISTING_DIR = join(OUT, 'existing-063')
mkdirSync(EXISTING_DIR, { recursive: true })
const badExportType = await postJson('export-dir', { dir: 42 })
hostCheck('export-dir requires dir to be a string', badExportType.status === 400 && JSON.parse(badExportType.body).code === 'invalid-export-dir', badExportType.body)
const badExportLong = await postJson('export-dir', { dir: 'x'.repeat(1025) })
hostCheck('export-dir refuses more than 1024 characters', badExportLong.status === 400 && JSON.parse(badExportLong.body).code === 'invalid-export-dir', badExportLong.body)
const badExportNul = await postJson('export-dir', { dir: 'bad\0path' })
hostCheck('export-dir refuses a NUL byte', badExportNul.status === 400 && JSON.parse(badExportNul.body).code === 'invalid-export-dir', badExportNul.body)
const exportNoJson = await postRaw('export-dir', JSON.stringify({ dir: EXISTING_DIR }), {})
hostCheck('export-dir without application/json is 415', exportNoJson.status === 415, `${exportNoJson.status} ${exportNoJson.body}`)
const exportCross = await postJson('export-dir', { dir: EXISTING_DIR }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })
hostCheck('export-dir cross-site is 403', exportCross.status === 403 && JSON.parse(exportCross.body).error === 'forbidden', `${exportCross.status} ${exportCross.body}`)
const exportNoOrigin = await postJson('export-dir', { dir: EXISTING_DIR }, { 'sec-fetch-site': 'same-origin' })
hostCheck('export-dir same-origin without Origin is accepted', exportNoOrigin.status === 200, exportNoOrigin.body)
hostCheck('nothing was written by refused export-dir requests', (await storageNow()).storage.counts.preferences === prefsBeforeDir + 1)
// The accepted same-origin save leaves the row behind; restore the default so
// the following checks start from the documented baseline.
await postJson('export-dir', { dir: '' })
hostCheck('the same-origin save is restored to the default before the next checks', (await storageNow()).storage.counts.preferences === prefsBeforeDir)
const prefsAfterSameOrigin = (await storageNow()).storage.counts.preferences

// B2: a saved folder must already exist — the endpoint refuses a missing path
// with export-dir-missing and never writes the preference row.
const MISSING_EXPORT_DIR = join(SCRATCH, 'does-not-exist-063-xyz')
const exportMissing = await postJson('export-dir', { dir: MISSING_EXPORT_DIR })
const exportMissingJson = JSON.parse(exportMissing.body)
hostCheck(
  'export-dir refuses a path whose folder does not exist',
  exportMissing.status === 400 && exportMissingJson.ok === false &&
    exportMissingJson.code === 'export-dir-missing' &&
    exportMissingJson.error === 'export dir folder does not exist',
  exportMissing.body,
)
hostCheck('a refused missing export folder writes no preference row', (await storageNow()).storage.counts.preferences === prefsAfterSameOrigin)
// A path that exists but is not a directory is refused the same way.
const NOT_A_DIR = join(OUT, 'not-a-dir-063.txt')
writeFileSync(NOT_A_DIR, 'x')
const exportNotDir = await postJson('export-dir', { dir: NOT_A_DIR })
hostCheck(
  'export-dir refuses a path that is a file, not a folder',
  exportNotDir.status === 400 && JSON.parse(exportNotDir.body).code === 'export-dir-missing',
  exportNotDir.body,
)
hostCheck('a refused file path writes no preference row', (await storageNow()).storage.counts.preferences === prefsAfterSameOrigin)
rmSync(NOT_A_DIR, { force: true })
// An existing folder (mkdtemp under the scratch dir) is accepted and restored
// to the default again right after.
const REAL_EXPORT_DIR = mkdtempSync(join(SCRATCH, 'realdir-063-'))
const exportReal = await postJson('export-dir', { dir: REAL_EXPORT_DIR })
const exportRealJson = JSON.parse(exportReal.body)
hostCheck(
  'export-dir accepts an existing folder',
  exportReal.status === 200 && exportRealJson.ok === true && exportRealJson.config.exportDir === REAL_EXPORT_DIR,
  exportReal.body,
)
hostCheck('saving an existing folder writes exactly one preference row', (await storageNow()).storage.counts.preferences === prefsAfterSameOrigin + 1)
const exportRealClear = await postJson('export-dir', { dir: '' })
hostCheck(
  'an empty dir still restores the default after a real folder was saved',
  exportRealClear.status === 200 && JSON.parse(exportRealClear.body).config.exportDirIsDefault === true,
  exportRealClear.body,
)
hostCheck('restoring the default removes the preference row again', (await storageNow()).storage.counts.preferences === prefsAfterSameOrigin)

// save a ~ path: stored trimmed, resolved absolute in the returned config.
// The folder must exist first (B2: the endpoint refuses a missing folder), so
// create it under the real HOME and remove it again at the end of the block.
const DOCS061 = join(homedir(), 'Docs061')
mkdirSync(DOCS061, { recursive: true })
const exportSaved = await postJson('export-dir', { dir: '  ~/Docs061  ' })
const exportSavedJson = JSON.parse(exportSaved.body)
hostCheck(
  'saving a tilde path returns the resolved absolute folder',
  exportSaved.status === 200 && exportSavedJson.ok === true &&
    exportSavedJson.config.exportDir === join(homedir(), 'Docs061') &&
    exportSavedJson.config.exportDirIsDefault === false,
  exportSaved.body,
)
hostCheck(
  'GET storage follows the saved export folder and reports it is no longer the default',
  (await storageNow()).storage.exportDir === join(homedir(), 'Docs061') &&
    (await storageNow()).storage.exportDirIsDefault === false,
)
hostCheck('GET config reads the saved preference back', (await configNow()).exportDir === join(homedir(), 'Docs061'))

// an empty string restores the default and removes the stored row
const exportCleared = await postJson('export-dir', { dir: '' })
const exportClearedJson = JSON.parse(exportCleared.body)
hostCheck(
  'an empty dir restores the default Downloads folder',
  exportCleared.status === 200 &&
    exportClearedJson.config.exportDir === join(homedir(), 'Downloads') &&
    exportClearedJson.config.exportDirIsDefault === true,
  exportCleared.body,
)
hostCheck('restoring default removes the preference row', (await storageNow()).storage.counts.preferences === prefsBeforeDir)
rmSync(DOCS061, { recursive: true, force: true })

// default export goes to <home>/Downloads; fake HOME keeps the real Downloads untouched
const FAKE_HOME = join(SCRATCH, 'home-061')
mkdirSync(join(FAKE_HOME, 'Downloads'), { recursive: true })
const realHome = process.env.HOME
let homeConfig
let homeExport
try {
  process.env.HOME = FAKE_HOME
  homeConfig = await configNow()
  const homeReply = await postJson('export', { date: day, format: 'md' })
  homeExport = JSON.parse(homeReply.body)
  const firstLine = readFileSync(homeExport.file, 'utf8').split('\n', 1)[0]
  hostCheck('the default export lands in <home>/Downloads and the file really exists', homeExport.ok === true && homeExport.file.startsWith(join(FAKE_HOME, 'Downloads')) && firstLine.length > 0, `${homeExport.file} / ${firstLine}`)
} catch (error) {
  hostCheck('the default export call did not throw', false, String(error?.message ?? error))
} finally {
  process.env.HOME = realHome
}
hostCheck('the config reports <home>/Downloads as a default when only the config is read', homeConfig.exportDir === join(FAKE_HOME, 'Downloads') && homeConfig.exportDirIsDefault === true, JSON.stringify(homeConfig))

// saved folder drives exports; a stale sessionId must not redirect the file.
// The folder must exist before it can be saved (B2), so create it first.
const EXPORTS_DIR = join(OUT, 'exports-061')
mkdirSync(EXPORTS_DIR, { recursive: true })
await postJson('export-dir', { dir: EXPORTS_DIR })
const exportWithSession = JSON.parse((await postJson('export', { date: day, format: 'md', sessionId: '/tmp/should-be-ignored-061' })).body)
hostCheck('export ignores sessionId and writes into the saved export folder', exportWithSession.ok === true && exportWithSession.file.startsWith(EXPORTS_DIR) && exportWithSession.file.endsWith('.md'), String(exportWithSession.file))
const EXPLICIT_DIR = join(OUT, 'explicit-061')
const exportExplicit = JSON.parse((await postJson('export', { date: day, format: 'md', dir: EXPLICIT_DIR })).body)
hostCheck('an explicit dir still overrides the saved export folder', exportExplicit.ok === true && exportExplicit.file.startsWith(EXPLICIT_DIR) && exportExplicit.file.endsWith('.md'), String(exportExplicit.file))

// reveal: only two server-computed targets, argv arrays, no arbitrary path
const savedSpawn = calendarSubprocess.spawn
let spawnRequests
calendarSubprocess.spawn = function (request) {
  spawnRequests = request
  return savedSpawn.call(calendarSubprocess, request)
}
const dbArgv = process.platform === 'darwin'
  ? ['/usr/bin/open', '-R', STORE_DB]
  : process.platform === 'win32'
    ? ['explorer.exe', `/select,${STORE_DB}`]
    : ['xdg-open', STORE_DB.slice(0, STORE_DB.lastIndexOf('/'))]
const revealDb = await postJson('reveal', { target: 'db' })
hostCheck('reveal db answers 200 and spawns open with only the database path', revealDb.status === 200 && JSON.parse(revealDb.body).ok === true && JSON.stringify(spawnRequests?.argv) === JSON.stringify(dbArgv), JSON.stringify(spawnRequests?.argv))
hostCheck('reveal spawn is argv-only, quiet stdio, bounded and cancellable', spawnRequests?.cwd === homedir() && spawnRequests?.stdio?.stdin === 'ignore' && spawnRequests?.graceMs === 5000 && spawnRequests?.signal !== undefined, JSON.stringify({ cwd: spawnRequests?.cwd, stdio: spawnRequests?.stdio, graceMs: spawnRequests?.graceMs }))
const revealDir = await postJson('reveal', { target: 'exportDir' })
const dirArgv = process.platform === 'darwin'
  ? ['/usr/bin/open', EXPORTS_DIR]
  : process.platform === 'win32'
    ? ['explorer.exe', EXPORTS_DIR]
    : ['xdg-open', EXPORTS_DIR]
hostCheck('reveal exportDir opens the saved folder itself', revealDir.status === 200 && JSON.stringify(spawnRequests?.argv) === JSON.stringify(dirArgv), JSON.stringify(spawnRequests?.argv))
const spawnsBeforeBadTarget = spawnRequests
const badTarget = await postJson('reveal', { target: '/etc/passwd' })
hostCheck('reveal refuses any target other than db/exportDir', badTarget.status === 400 && JSON.parse(badTarget.body).code === 'invalid-reveal-target' && spawnRequests === spawnsBeforeBadTarget, badTarget.body)
const revealNoJson = await postRaw('reveal', JSON.stringify({ target: 'db' }), {})
hostCheck('reveal without application/json is 415', revealNoJson.status === 415, `${revealNoJson.status} ${revealNoJson.body}`)
const revealCross = await postJson('reveal', { target: 'db' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })
hostCheck('reveal cross-site is 403', revealCross.status === 403, `${revealCross.status} ${revealCross.body}`)
const revealBadJson = await postRaw('reveal', 'not-json', { 'content-type': 'application/json' })
hostCheck('reveal with a non-JSON body is 400 bad-request', revealBadJson.status === 400 && JSON.parse(revealBadJson.body).code === 'bad-request', revealBadJson.body)

// a failing or missing opener is a safe 503
calendarSubprocess.spawn = () => ({ done: Promise.resolve({ exitCode: 3, signal: null }) })
const revealExit = await postJson('reveal', { target: 'db' })
hostCheck('a non-zero opener exit is 503 reveal-unavailable', revealExit.status === 503 && JSON.parse(revealExit.body).code === 'reveal-unavailable', revealExit.body)
calendarSubprocess.spawn = () => { throw new Error('spawn exploded') }
const revealThrow = await postJson('reveal', { target: 'db' })
hostCheck('a throwing spawn is 503 reveal-unavailable with no raw error', revealThrow.status === 503 && JSON.parse(revealThrow.body).code === 'reveal-unavailable', revealThrow.body)
calendarSubprocess.spawn = savedSpawn
subprocessCapability = undefined
const revealNoCapability = await postJson('reveal', { target: 'db' })
hostCheck('reveal without the subprocess capability is 503', revealNoCapability.status === 503 && JSON.parse(revealNoCapability.body).code === 'reveal-unavailable', revealNoCapability.body)
subprocessCapability = calendarSubprocess

// a missing database: storage says so and reveal db refuses
const savedDbNow = process.env.DSH_DAILY_REPORT_DB
process.env.DSH_DAILY_REPORT_DB = join(SCRATCH, 'never-created-061.db')
const storageMissing = await storageNow()
const revealMissing = await postJson('reveal', { target: 'db' })
process.env.DSH_DAILY_REPORT_DB = savedDbNow
hostCheck('a store that does not exist yet reports exists=false and zero sizes', storageMissing.storage.exists === false && storageMissing.storage.sizeBytes === 0 && storageMissing.storage.walBytes === 0, JSON.stringify(storageMissing.storage))
hostCheck('reveal db on a missing database is 404 db-not-created', revealMissing.status === 404 && JSON.parse(revealMissing.body).code === 'db-not-created', revealMissing.body)

// clean up the saved folder so later scripts start from the default
await postJson('export-dir', { dir: '' })
hostCheck('the export preference is back to the default at the end', (await configNow()).exportDirIsDefault === true)
console.log('0.6.x storage integration finished')

// export-ics on non-macOS: there is no Apple Calendar write, the `.ics` file
// is the result and the default opener is only asked to open it. The tool
// therefore returns `{ ok: true, mode: 'ics', opened }` inside `calendar`.
// macOS never enters that branch, so declare the host to stand in for Linux
// and run the tool through the same output-schema check as every other call.
// A schema that forgets `mode`/`opened` must fail here on every host, not only
// on the Linux CI runners.
const restoreLinuxHost = simulatePlatform('linux')
let icsLinuxOut
try {
  icsLinuxOut = await runTool({ action: 'export-ics', date: day, dir: OUT })
} finally {
  restoreLinuxHost()
}
hostCheck(
  'export-ics on a non-darwin host returns the declared ics handoff fields',
  icsLinuxOut?.ok === true &&
    icsLinuxOut?.file === join(OUT, `日报-${day}.ics`) &&
    icsLinuxOut?.calendar?.ok === true &&
    icsLinuxOut?.calendar?.mode === 'ics' &&
    typeof icsLinuxOut?.calendar?.opened === 'boolean',
  JSON.stringify(icsLinuxOut?.calendar),
)
const icsLinuxSchemaErrors = checkValue(tool.output.schema, icsLinuxOut)
hostCheck(
  'export-ics on a non-darwin host satisfies the tool output schema',
  icsLinuxSchemaErrors.length === 0,
  icsLinuxSchemaErrors.join('; '),
)
