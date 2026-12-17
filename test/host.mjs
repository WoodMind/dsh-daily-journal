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
const storedSchedule = namedTables.get('schedule')?.get('schedule')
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
if (tmeetDisabledReply.status !== 200 || tmeetDisabledJson?.tmeet?.enabled !== false || namedTables.get('tmeet')?.get('tmeet')?.enabled !== false) {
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
if (tmeetBadReply.status !== 400 || namedTables.get('tmeet')?.get('tmeet')?.enabled !== false) {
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
