/**
 * Tencent Meeting (tmeet) integration through the real plugin entry point.
 *
 * The adapter has its own unit tests in test/meetings.mjs. This file takes the
 * other path: it copies the plugin to a scratch directory, applies it against a
 * fake Host context, captures the registered web route and tool, and drives
 * real builds through both the HTTP API and the tool. The fake subprocess is
 * the only stand-in for an external program — no tmeet binary, session log or
 * real storage domain is touched.
 *
 * Covered here:
 *   - a successful meeting list lands in the stored snapshot and Markdown;
 *   - a not-logged-in CLI degrades to a failed status without failing the build;
 *   - CLI identities are dropped and stored error text is a fixed Chinese summary;
 *   - a failed rebuild keeps the meetings saved by an earlier successful build;
 *   - turning the switch off skips tmeet entirely and survives a fresh apply();
 *   - malformed enabled flags are rejected without changing the saved state;
 *   - re-rendering a report keeps the snapshot's meetings without calling CLI.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { dayWindow } from '../lib/dates.js'
import { buildBackup } from '../tools/export-report-data.mjs'

// Keep resolution on the fake capability: a developer machine may have TMEET_BIN.
delete process.env.TMEET_BIN

const PLUGIN_SRC = fileURLToPath(new URL('..', import.meta.url))
const PROFILE = join(homedir(), '.dsh/profiles/desktop/node_modules')
const SCRATCH = mkdtempSync(join(tmpdir(), 'tmeet-it-'))
const PLUGIN_DIR = join(SCRATCH, 'plugin')
const STUB_EXE = '/stub/bin/tmeet'

cpSync(PLUGIN_SRC, PLUGIN_DIR, {
  recursive: true,
  filter: (src) => !src.includes('/node_modules/') && !src.includes('/.git/'),
})
mkdirSync(join(PLUGIN_DIR, 'node_modules', '@deepseek-ai'), { recursive: true })
symlinkSync(join(PROFILE, '@deepseek-ai/schemastery'), join(PLUGIN_DIR, 'node_modules', '@deepseek-ai/schemastery'))
const toolsStub = join(PLUGIN_DIR, 'node_modules', '@deepseek-ai/dsh-tools')
mkdirSync(toolsStub, { recursive: true })
writeFileSync(join(toolsStub, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', exports: { '.': './index.js' } }))
writeFileSync(
  join(toolsStub, 'index.js'),
  'export function defineTool(options) {\n' +
    '  return { name: options.name, description: options.description, parameters: options.parameters, output: options.output, execute: options.execute }\n' +
    '}\n',
)

process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))

const plugin = await import(pathToFileURL(join(PLUGIN_DIR, 'index.js')).href)

let checks = 0
let failures = 0

function show(value) {
  let text
  try {
    text = JSON.stringify(value)
  } catch {
    text = String(value)
  }
  return text === undefined ? 'undefined' : text.length > 900 ? `${text.slice(0, 900)}…` : text
}

function check(label, actual, expected) {
  checks += 1
  if (isDeepStrictEqual(actual, expected)) {
    console.log(`ok   ${label}`)
  } else {
    failures += 1
    console.log(`FAIL ${label}`)
    console.log(`     actual:   ${show(actual)}`)
    console.log(`     expected: ${show(expected)}`)
  }
}

/** A Map-backed stand-in for one storage-domain table. */
function makeTable(map) {
  return {
    get: (key) => map.get(key),
    put: async (key, value) => { map.set(key, value) },
    delete: async (key) => { map.delete(key) },
    deleteMany: async (keys) => { for (const key of keys) map.delete(key) },
    update: async (key, fn) => { map.set(key, fn(map.get(key))) },
    keys: () => [...map.keys()],
    entries: () => map.entries(),
    values: () => map.values(),
    get size() { return map.size },
  }
}

/**
 * One fake subprocess for both collector and tmeet. `reply` can be swapped per
 * scenario; every spawn request is retained verbatim so the test can prove
 * what was invoked (and that nothing was invoked while the switch is off).
 */
function makeSubprocess() {
  const calls = []
  const resolveCalls = []
  let reply = () => ({ stdout: '{"meeting_info_list":[]}' })
  const stream = (text) => ({
    readFrom: (offset = 0) => ({ text: String(text ?? '').slice(offset), nextOffset: String(text ?? '').length, lossy: false }),
  })
  return {
    calls,
    resolveCalls,
    answer(fn) { reply = fn },
    async resolveExecutable(name) {
      resolveCalls.push(name)
      return STUB_EXE
    },
    spawn(request) {
      calls.push(request)
      const result = reply(request, calls.length) ?? {}
      return {
        done: Promise.resolve({ exitCode: typeof result.exitCode === 'number' ? result.exitCode : 0, signal: result.signal ?? null }),
        collected: { stdout: stream(result.stdout ?? ''), stderr: stream(result.stderr ?? '') },
      }
    },
  }
}

const effects = new Set()

/** Apply the plugin against a minimal fake Host and return its captured API. */
async function openHost(backing, subprocess) {
  const state = {
    tools: [],
    commands: [],
    routes: [],
    effects: [],
    disposers: [],
    provides: [],
    domain: null,
  }
  const logger = { info() {}, warn() {}, error() {}, debug() {} }
  const tools = { register(def) { state.tools.push(def); return () => {} } }
  const commands = { register(def) { state.commands.push(def); return () => {} } }
  const webServer = { register(route) { state.routes.push(route); return () => {} } }
  const schedule = {
    async list() { return { items: [], shown: 0, total: 0, limit: 200, offset: 0 } },
    async create(request) { return { record: request } },
    async edit() { return {} },
  }
  const effect = (fn, label) => {
    state.effects.push(label)
    const cleanup = fn()
    if (typeof cleanup === 'function') state.disposers.push(cleanup)
    return () => {}
  }
  const makeContext = (extra) => ({
    ...extra,
    logger,
    effect,
    provide(name) { state.provides.push(name) },
    get(name) { return extra[name] },
    inject(deps, callback) {
      const enriched = { ...extra }
      if (deps.includes('tools')) enriched.tools = tools
      if (deps.includes('commands')) enriched.commands = commands
      if (deps.includes('schedule')) enriched.schedule = schedule
      if (deps.includes('webServer')) enriched.webServer = webServer
      if (deps.includes('connection')) enriched.connection = { requestRejection() { return undefined } }
      return callback(makeContext(enriched))
    },
  })
  const domain = {
    table(name) {
      if (!backing.has(name)) backing.set(name, new Map())
      return makeTable(backing.get(name))
    },
    async close() {},
  }
  const sessionQuery = {
    async listSessions() { return [] },
    async readTitleSnapshots(ids) { return ids.map(() => ({ status: 'fulfilled', value: { title: '' } })) },
    async readSession() { return { events: [] } },
  }
  const ctx = makeContext({
    subprocess,
    sessionQuery,
    storageDomain: {
      async open(spec) {
        state.domain = spec
        return domain
      },
    },
  })
  await plugin.apply(ctx, plugin.Config({ scheduleEnabled: false, pushEnabled: false, calendarEnabled: false }))
  const host = {
    state,
    disposed: false,
    async dispose() {
      if (host.disposed) return
      host.disposed = true
      for (const cleanup of state.disposers.splice(0).reverse()) {
        try { await cleanup() } catch { /* already torn down */ }
      }
      effects.delete(host)
    },
  }
  effects.add(host)
  return host
}

async function disposeAll() {
  for (const host of [...effects]) await host.dispose()
}

function apiRoute(host) {
  return host.state.routes.find((route) => route.path === '/daily-report/api')
}

function dailyTool(host) {
  return host.state.tools.find((tool) => tool.name === 'daily_report')
}

/** Call the captured prefix route with a real-ish minimal request/response pair. */
async function api(host, method, path, body, raw = false) {
  const route = apiRoute(host)
  if (route === undefined) throw new Error('the daily-report api route was not registered')
  const req = { method, url: `/daily-report/api/${path}` }
  if (body !== undefined) {
    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(raw ? String(body) : JSON.stringify(body))
    req[Symbol.asyncIterator] = async function* () { yield bytes }
  }
  const response = { status: null, headers: null, body: '' }
  await route.handler(req, {
    writeHead(status, headers) { response.status = status; response.headers = headers },
    end(chunk) { response.body = String(chunk ?? '') },
  })
  try { response.json = JSON.parse(response.body) } catch { response.json = undefined }
  return response
}

const at = (day, hour, minute) => new Date(2026, 11, day, hour, minute, 0, 0).getTime()
// The collector resolves git for its own capability on every build; only the
// tmeet resolutions belong to the switch under test.
const tmeetResolves = (subprocess) => subprocess.resolveCalls.filter((name) => name === 'tmeet')
const DAY_OK = '2026-12-16'
const DAY_AUTH = '2026-12-15'
const DAY_OFF = '2026-12-14'
const DAY_AFTER_RESTART = '2026-12-13'
const DAY_NO_CAPABILITY = '2026-12-11'
const meetingWindow = dayWindow(DAY_OK)

async function main() {
  const backing = new Map()
  const sub = makeSubprocess()
  const host = await openHost(backing, sub)

  // ------------------------------------------------------------- bootstrap ---
  check('the plugin opens the daily_report v5 domain and asks for its tmeet table', {
    name: host.state.domain?.name,
    version: host.state.domain?.version,
    hasTmeet: typeof host.state.domain?.tables?.tmeet === 'object',
  }, { name: 'daily_report', version: 5, hasTmeet: true })
  check('apply registers the daily_report tool and the api prefix route', {
    tool: dailyTool(host)?.name,
    route: apiRoute(host)?.path,
    kind: apiRoute(host)?.kind,
  }, { tool: 'daily_report', route: '/daily-report/api', kind: 'prefix' })

  const initial = await api(host, 'GET', 'tmeet')
  check('GET tmeet starts enabled with no previous status', { status: initial.status, body: initial.json }, {
    status: 200,
    body: { ok: true, tmeet: { enabled: true, last: null } },
  })

  // ------------------------------------------------ 1. successful injection ---
  const early = {
    meeting_id: 'm-early',
    meeting_code: 987654321,
    subject: '周例会',
    start_time: at(16, 9, 30),
    end_time: at(16, 10, 15),
  }
  const late = {
    meeting_id: 'm-late',
    meeting_code: '123 456 789',
    subject: '设计评审',
    start_time: at(16, 14, 0),
    end_time: at(16, 15, 0),
    creator: [{ user_name: '王五' }],
  }
  const expectedMeetings = [
    // The CLI returns meeting_code/creator, but normaliseMeeting keeps only
    // the minimal renderer shape (privacy minimisation).
    { id: 'm-early', subject: '周例会', start: early.start_time, end: early.end_time, durationMinutes: 45 },
    { id: 'm-late', subject: '设计评审', start: late.start_time, end: late.end_time, durationMinutes: 60 },
  ]
  sub.answer(() => ({ stdout: JSON.stringify({ meeting_info_list: [late, early] }) }))
  const okStart = Date.now()
  const built = await api(host, 'POST', 'build', { date: DAY_OK })
  const okEnd = Date.now()

  check('POST build succeeds with a meeting response and stores a v7 report', {
    status: built.status, ok: built.json?.ok, date: built.json?.report?.date,
    reportStatus: built.json?.report?.status, renderVersion: built.json?.report?.renderVersion,
  }, { status: 200, ok: true, date: DAY_OK, reportStatus: 'ready', renderVersion: 7 })
  check('snapshot.meetings holds the normalized, start-sorted meeting list', built.json?.report?.snapshot?.meetings, expectedMeetings)

  const okStatus = built.json?.report?.snapshot?.meetingStatus
  check('a successful collection records meetingStatus ok=true/code=ok/error empty/count=meetings.length', {
    ok: okStatus?.ok, code: okStatus?.code, error: okStatus?.error, count: okStatus?.count,
  }, { ok: true, code: 'ok', error: '', count: 2 })
  check('meetingStatus.at is a finite timestamp inside the build window',
    typeof okStatus?.at === 'number' && Number.isFinite(okStatus.at) && okStatus.at >= okStart && okStatus.at <= okEnd, true)

  const okMarkdown = built.json?.report?.markdown ?? ''
  check('the work summary counts both meetings', okMarkdown.match(/^- \*\*工作\*\*：.*$/m)?.[0] ?? null,
    '- **工作**：2 场会议。重点：周例会 ｜ 设计评审')
  check('the 腾讯会议 subsection sits inside 工作 and renders local times and durations', {
    inWork: okMarkdown.includes('## 工作') && okMarkdown.indexOf('### 腾讯会议') > okMarkdown.indexOf('## 工作'),
    early: okMarkdown.includes('- 09:30–10:15 · 周例会（45 分钟）'),
    late: okMarkdown.includes('- 14:00–15:00 · 设计评审（1 小时）'),
  }, { inWork: true, early: true, late: true })

  check('one tmeet list-ended call is made with the local day as an ISO window', sub.calls.length, 1)
  check('the tmeet call is read-only and uses the resolved executable', sub.calls[0]?.argv, [
    STUB_EXE, 'meeting', 'list-ended',
    '--start', new Date(meetingWindow.from).toISOString(),
    '--end', new Date(meetingWindow.to).toISOString(),
    '--page-size', '30', '--format', 'json',
  ])
  check('the tmeet call never asks for stdin', sub.calls[0]?.stdio?.stdin, 'ignore')
  check('executable resolution asked the host for tmeet exactly once', tmeetResolves(sub), ['tmeet'])

  const fetchedOk = await api(host, 'GET', `get?date=${DAY_OK}`)
  check('GET get returns the same stored meetings snapshot', {
    status: fetchedOk.status, ok: fetchedOk.json?.ok, meetings: fetchedOk.json?.report?.snapshot?.meetings,
  }, { status: 200, ok: true, meetings: expectedMeetings })
  const tmeetAfterOk = await api(host, 'GET', 'tmeet')
  check('GET tmeet publishes the last successful status', tmeetAfterOk.json, {
    ok: true, tmeet: { enabled: true, last: okStatus },
  })

  // Re-rendering an unrelated edit must keep meetings from the snapshot.
  const entryResult = await dailyTool(host).execute({ action: 'add-entry', date: DAY_OK, text: '整理会议纪要', entryKind: 'done' })
  const afterEntry = await api(host, 'GET', `get?date=${DAY_OK}`)
  const entryMarkdown = afterEntry.json?.report?.markdown ?? ''
  check('adding a hand-written entry re-renders meetings from the snapshot without calling tmeet again', {
    added: entryResult?.ok,
    entry: entryMarkdown.includes('- 整理会议纪要'),
    meeting: entryMarkdown.includes('- 09:30–10:15 · 周例会（45 分钟）'),
    summary: entryMarkdown.match(/^- \*\*工作\*\*：.*$/m)?.[0] ?? null,
    calls: sub.calls.length,
  }, {
    added: true,
    entry: true,
    meeting: true,
    summary: '- **工作**：2 场会议 · 完成 1 项。重点：整理会议纪要 ｜ 周例会 ｜ 设计评审',
    calls: 1,
  })

  // ------------------------------------- 4a. illegal enabled while enabled ---
  const badBodies = [
    ['the string "false"', { enabled: 'false' }],
    ['the string "true"', { enabled: 'true' }],
    ['the number 0', { enabled: 0 }],
    ['the number 1', { enabled: 1 }],
    ['null', { enabled: null }],
    ['an object', { enabled: {} }],
    ['an array', { enabled: [] }],
    ['a missing field', {}],
  ]
  for (const [kind, body] of badBodies) {
    const rejected = await api(host, 'POST', 'tmeet', body)
    check(`POST tmeet rejects ${kind} with 400`, { status: rejected.status, body: rejected.json }, {
      status: 400, body: { ok: false, error: 'enabled must be a boolean' },
    })
  }
  // The whole request can also be something other than an object, or not
  // JSON at all. None of those is a 500 and none may touch the stored row.
  const malformedBodies = [
    ['top-level null', 'null'],
    ['top-level false', 'false'],
    ['top-level number', '0'],
    ['top-level string', '"false"'],
    ['top-level array', '[{"enabled":false}]'],
    ['truncated JSON', '{"enabled":'],
  ]
  for (const [kind, text] of malformedBodies) {
    const rejected = await api(host, 'POST', 'tmeet', text, true)
    check(`POST tmeet rejects ${kind} with 400, never 500`, { status: rejected.status, body: rejected.json }, {
      status: 400, body: { ok: false, error: 'enabled must be a boolean' },
    })
  }
  // The same parser guard now covers schedule writes.
  const scheduleBefore = (await api(host, 'GET', 'config')).json
  for (const [kind, text] of [['null', 'null'], ['truncated JSON', '{"enabled":']]) {
    const rejected = await api(host, 'POST', 'schedule', text, true)
    check(`POST schedule rejects top-level ${kind} with 400, never 500`, rejected.status, 400)
  }
  check('malformed schedule writes leave the stored schedule untouched', (await api(host, 'GET', 'config')).json, scheduleBefore)
  const afterBadEnabled = await api(host, 'GET', 'tmeet')
  check('rejected writes leave enabled=true and the last status untouched', afterBadEnabled.json, {
    ok: true, tmeet: { enabled: true, last: okStatus },
  })
  check('rejected writes create no tmeet row', backing.get('tmeet')?.get('tmeet'), undefined)

  // ------------------------------------------- 2. not logged in degrades -----
  sub.answer(() => ({ exitCode: 1, stdout: '', stderr: "Error: user config is empty, please use 'tmeet auth login'\n" }))
  const authEntry = await dailyTool(host).execute({ action: 'add-entry', date: DAY_AUTH, text: '手写工作项', entryKind: 'done' })
  check('the fixture entry is accepted before the failing build', authEntry?.ok, true)
  const callsBeforeAuth = sub.calls.length
  const authStart = Date.now()
  let authBuild
  let authThrew = null
  try {
    authBuild = await dailyTool(host).execute({ action: 'build', date: DAY_AUTH })
  } catch (error) {
    authThrew = String(error?.message ?? error)
  }
  const authEnd = Date.now()
  check('build still resolves through the tool when tmeet exits 1 as not logged in', {
    threw: authThrew, ok: authBuild?.ok, date: authBuild?.date,
    normalReport: typeof authBuild?.markdown === 'string' && authBuild.markdown.includes('- 手写工作项'),
  }, { threw: null, ok: true, date: DAY_AUTH, normalReport: true })
  check('the failing build attempted tmeet exactly once', sub.calls.length - callsBeforeAuth, 1)

  const authFetched = await api(host, 'GET', `get?date=${DAY_AUTH}`)
  const authReport = authFetched.json?.report
  const authStatus = authReport?.snapshot?.meetingStatus
  check('the not-logged-in report is still stored as ready', {
    status: authFetched.status, ok: authFetched.json?.ok,
    reportStatus: authReport?.status, date: authReport?.date,
  }, { status: 200, ok: true, reportStatus: 'ready', date: DAY_AUTH })
  check('the failed collection leaves snapshot.meetings empty', authReport?.snapshot?.meetings, [])
  check('the failure is recorded as not-logged-in with the fixed Chinese login hint', {
    ok: authStatus?.ok, code: authStatus?.code,
    error: authStatus?.error,
    rawLeaked: typeof authStatus?.error === 'string' && authStatus.error.includes('user config is empty'),
    atInRange: typeof authStatus?.at === 'number' && authStatus.at >= authStart && authStatus.at <= authEnd,
  }, { ok: false, code: 'not-logged-in', error: 'tmeet 未登录，请在终端运行 tmeet auth login', rawLeaked: false, atInRange: true })
  const authMarkdown = authReport?.markdown ?? ''
  check('the report still contains its hand-written work and no empty meeting block', {
    work: authMarkdown.includes('## 工作'),
    entry: authMarkdown.includes('- 手写工作项'),
    noMeetingHeading: !authMarkdown.includes('### 腾讯会议'),
    noMeetingCount: !authMarkdown.includes('场会议'),
  }, { work: true, entry: true, noMeetingHeading: true, noMeetingCount: true })
  const tmeetAfterAuth = await api(host, 'GET', 'tmeet')
  check('GET tmeet now reports the failed collection as last', { enabled: tmeetAfterAuth.json?.tmeet?.enabled, last: tmeetAfterAuth.json?.tmeet?.last }, {
    enabled: true, last: authStatus,
  })
  const rawStderrMarkers = ['user config is empty', "please use 'tmeet auth login'"]
  check('not-logged-in GET get and GET tmeet never echo raw CLI stderr', {
    getRaw: rawStderrMarkers.some((marker) => authFetched.body.includes(marker)),
    tmeetRaw: rawStderrMarkers.some((marker) => tmeetAfterAuth.body.includes(marker)),
  }, { getRaw: false, tmeetRaw: false })

  // -------------------------------------- 3a. turn the switch off and skip ---
  const disabled = await api(host, 'POST', 'tmeet', { enabled: false })
  check('POST tmeet enabled=false returns the same envelope', { status: disabled.status, enabled: disabled.json?.tmeet?.enabled, ok: disabled.json?.ok }, { status: 200, enabled: false, ok: true })
  const savedOff = backing.get('tmeet')?.get('tmeet')
  check('the off switch is persisted in the tmeet table with one row', {
    enabled: savedOff?.enabled, updatedAt: Number.isFinite(savedOff?.updatedAt) && savedOff.updatedAt > 0,
    keys: [...(backing.get('tmeet')?.keys() ?? [])],
  }, { enabled: false, updatedAt: true, keys: ['tmeet'] })

  const getOff = await api(host, 'GET', 'tmeet')
  check('GET tmeet reflects enabled=false immediately', getOff.json?.tmeet?.enabled, false)

  sub.calls.length = 0
  sub.resolveCalls.length = 0
  const builtOff = await api(host, 'POST', 'build', { date: DAY_OFF })
  check('build succeeds while tmeet is off', { status: builtOff.status, ok: builtOff.json?.ok, date: builtOff.json?.report?.date }, { status: 200, ok: true, date: DAY_OFF })
  check('a disabled build neither spawns nor resolves tmeet', { calls: sub.calls.length, resolves: tmeetResolves(sub).length }, { calls: 0, resolves: 0 })
  check('a disabled build records no meetings and a null status', {
    meetings: builtOff.json?.report?.snapshot?.meetings, status: builtOff.json?.report?.snapshot?.meetingStatus,
  }, { meetings: [], status: null })
  check('a disabled report has no meeting section or count', {
    heading: (builtOff.json?.report?.markdown ?? '').includes('### 腾讯会议'),
    count: (builtOff.json?.report?.markdown ?? '').includes('场会议'),
    title: (builtOff.json?.report?.markdown ?? '').includes('# 日报 · 2026-12-14'),
  }, { heading: false, count: false, title: true })
  check('the disabled build did not touch the saved tmeet row', backing.get('tmeet')?.get('tmeet'), savedOff)

  const badWhileOff = await api(host, 'POST', 'tmeet', { enabled: 'true' })
  check('a string true is rejected while the switch is off too', badWhileOff.status, 400)
  check('state stays off and the row is unchanged after the rejected write', {
    enabled: (await api(host, 'GET', 'tmeet')).json?.tmeet?.enabled, row: backing.get('tmeet')?.get('tmeet'),
  }, { enabled: false, row: savedOff })

  // ----------------------------- fresh apply(): off must survive a restart ---
  await host.dispose()
  const sub2 = makeSubprocess()
  const host2 = await openHost(backing, sub2)
  const restarted = await api(host2, 'GET', 'tmeet')
  check('a fresh apply loads the persisted off switch and still finds the last known status', restarted.json, {
    ok: true, tmeet: { enabled: false, last: authStatus },
  })
  const tool2 = dailyTool(host2)
  const restartBuilt = await tool2.execute({ action: 'build', date: DAY_AFTER_RESTART })
  check('a build after restart still succeeds with the switch persisted off', { ok: restartBuilt?.ok, date: restartBuilt?.date }, { ok: true, date: DAY_AFTER_RESTART })
  check('the persisted off switch prevents even resolving tmeet after restart', { calls: sub2.calls.length, resolves: tmeetResolves(sub2).length }, { calls: 0, resolves: 0 })
  const restartFetched = await api(host2, 'GET', `get?date=${DAY_AFTER_RESTART}`)
  check('the report after restart records the disabled snapshot', {
    meetings: restartFetched.json?.report?.snapshot?.meetings,
    status: restartFetched.json?.report?.snapshot?.meetingStatus,
  }, { meetings: [], status: null })

  // ------------------------------------------------ 3b. turn it back on -----
  const reenabled = await api(host2, 'POST', 'tmeet', { enabled: true })
  check('POST tmeet enabled=true turns the switch back on', {
    status: reenabled.status, ok: reenabled.json?.ok, enabled: reenabled.json?.tmeet?.enabled,
  }, { status: 200, ok: true, enabled: true })
  const savedOn = backing.get('tmeet')?.get('tmeet')
  check('the on switch replaces the row and bumps updatedAt', {
    enabled: savedOn?.enabled,
    bumped: Number.isFinite(savedOn?.updatedAt) && savedOn.updatedAt >= savedOff.updatedAt,
    keys: [...(backing.get('tmeet')?.keys() ?? [])],
  }, { enabled: true, bumped: true, keys: ['tmeet'] })

  sub2.answer(() => ({ stdout: '{"meeting_info_list":[]}' }))
  const onStart = Date.now()
  const builtOn = await api(host2, 'POST', 'build', { date: DAY_AFTER_RESTART })
  const onEnd = Date.now()
  const onStatus = builtOn.json?.report?.snapshot?.meetingStatus
  check('after re-enabling, build calls tmeet once and records a successful empty list', {
    calls: sub2.calls.length, resolves: tmeetResolves(sub2).length,
    meetings: builtOn.json?.report?.snapshot?.meetings,
    ok: onStatus?.ok, code: onStatus?.code, count: onStatus?.count,
  }, { calls: 1, resolves: 1, meetings: [], ok: true, code: 'ok', count: 0 })
  check('an empty successful list neither adds a meeting section nor a count', {
    heading: (builtOn.json?.report?.markdown ?? '').includes('### 腾讯会议'),
    count: (builtOn.json?.report?.markdown ?? '').includes('场会议'),
    atWorks: typeof onStatus?.at === 'number' && onStatus.at >= onStart && onStatus.at <= onEnd,
  }, { heading: false, count: false, atWorks: true })

  // A string again, now in the true -> "false" direction.
  const beforeBadOn = backing.get('tmeet')?.get('tmeet')
  const badWhileOn = await api(host2, 'POST', 'tmeet', { enabled: 'false' })
  check('a string false is rejected while the switch is on', badWhileOn.status, 400)
  check('enabled stays true and the saved row is byte-for-byte unchanged', {
    enabled: (await api(host2, 'GET', 'tmeet')).json?.tmeet?.enabled,
    row: backing.get('tmeet')?.get('tmeet'),
  }, { enabled: true, row: beforeBadOn })

  // ------------------------------- missing subprocess capability degrades -----
  await host2.dispose()
  const host3 = await openHost(backing, undefined)
  const noCap = await dailyTool(host3).execute({ action: 'build', date: DAY_NO_CAPABILITY })
  const noCapFetched = await api(host3, 'GET', `get?date=${DAY_NO_CAPABILITY}`)
  const noCapStatus = noCapFetched.json?.report?.snapshot?.meetingStatus
  check('build still succeeds when the Host exposes no subprocess capability at all', {
    ok: noCap?.ok, date: noCap?.date, report: noCapFetched.json?.report?.status,
    meetings: noCapFetched.json?.report?.snapshot?.meetings,
    statusOk: noCapStatus?.ok, code: noCapStatus?.code,
    hasReason: typeof noCapStatus?.error === 'string' && noCapStatus.error.length > 0,
  }, { ok: true, date: DAY_NO_CAPABILITY, report: 'ready', meetings: [], statusOk: false, code: 'failed', hasReason: true })
  await host3.dispose()

  // ------------- P1-1. success -> failure keeps old meetings + safe text ---
  const staleBacking = new Map()
  const staleSub = makeSubprocess()
  const staleHost = await openHost(staleBacking, staleSub)
  const DAY_STALE = '2026-12-10'
  const staleRaw = {
    meeting_id: 'm-keep',
    meeting_code: '900 000 111',
    subject: '保留的会议',
    start_time: at(10, 9, 0),
    end_time: at(10, 10, 0),
    creator: [{ user_name: '甲方联系人' }],
  }
  staleSub.answer(() => ({ stdout: JSON.stringify({ meeting_info_list: [staleRaw] }) }))
  const firstStale = await api(staleHost, 'POST', 'build', { date: DAY_STALE })
  const previousMeetings = [
    { id: 'm-keep', subject: '保留的会议', start: staleRaw.start_time, end: staleRaw.end_time, durationMinutes: 60 },
  ]
  check('P1-1 setup: the first build stores a normalized meeting', {
    status: firstStale.status, ok: firstStale.json?.ok, date: firstStale.json?.report?.date,
    meetings: firstStale.json?.report?.snapshot?.meetings,
    meetingsOk: firstStale.json?.report?.snapshot?.meetingStatus?.ok,
    calls: staleSub.calls.length,
  }, { status: 200, ok: true, date: DAY_STALE, meetings: previousMeetings, meetingsOk: true, calls: 1 })

  // The failed CLI prints sensitive-looking material on stderr; none of it may
  // reach the snapshot, GET responses or the renderer.
  staleSub.answer(() => ({
    exitCode: 1,
    stdout: '',
    stderr: 'Error: connect ECONNREFUSED; credential /private/alice/.config/tmeet/token.json 机密客户董事会\n',
  }))
  const callsBeforeStaleFailure = staleSub.calls.length
  const staleFailStart = Date.now()
  const failedStale = await api(staleHost, 'POST', 'build', { date: DAY_STALE })
  const staleFailEnd = Date.now()
  check('P1-1: a failed rebuild still succeeds and calls tmeet exactly once', {
    status: failedStale.status, ok: failedStale.json?.ok, reportStatus: failedStale.json?.report?.status,
    calls: staleSub.calls.length - callsBeforeStaleFailure,
  }, { status: 200, ok: true, reportStatus: 'ready', calls: 1 })

  const staleReport = failedStale.json?.report
  const staleStatus = staleReport?.snapshot?.meetingStatus
  const staleFetched = await api(staleHost, 'GET', `get?date=${DAY_STALE}`)
  check('P1-1: the failed rebuild keeps the previously successful meetings in the snapshot', {
    build: staleReport?.snapshot?.meetings,
    fetched: staleFetched.json?.report?.snapshot?.meetings,
  }, { build: previousMeetings, fetched: previousMeetings })

  check('P1-1: the status is failed with a fixed Chinese summary and no raw CLI leak', {
    ok: staleStatus?.ok, code: staleStatus?.code, error: staleStatus?.error,
    atInRange: typeof staleStatus?.at === 'number' && staleStatus.at >= staleFailStart && staleStatus.at <= staleFailEnd,
    leaksRaw: typeof staleStatus?.error === 'string' && (
      staleStatus.error.includes('ECONNREFUSED')
      || staleStatus.error.includes('/private/alice')
      || staleStatus.error.includes('机密客户')
    ),
  }, { ok: false, code: 'failed', error: '读取腾讯会议失败', atInRange: true, leaksRaw: false })

  const staleMarkdown = staleReport?.markdown ?? ''
  check('P1-1: the retained meetings are still rendered in Markdown after the failure', {
    heading: staleMarkdown.includes('### 腾讯会议'),
    line: staleMarkdown.includes('- 09:00–10:00 · 保留的会议（1 小时）'),
    afterWork: staleMarkdown.indexOf('### 腾讯会议') > staleMarkdown.indexOf('## 工作'),
  }, { heading: true, line: true, afterWork: true })

  const stalePublic = await api(staleHost, 'GET', 'tmeet')
  check('P1-1: GET tmeet publishes the failed safe status', stalePublic.json, {
    ok: true, tmeet: { enabled: true, last: staleStatus },
  })

  const staleRawMarkers = ['ECONNREFUSED', '/private/alice', '机密客户']
  const staleBackup = buildBackup({
    unit: { name: 'daily_report', version: 5 },
    tables: Object.fromEntries(
      [...staleBacking.entries()].map(([name, rows]) => [name, Object.fromEntries(rows)]),
    ),
  })
  const staleBackupText = JSON.stringify(staleBackup)
  check('P1-1: GET get, GET tmeet and backup.json never echo raw stderr', {
    getRaw: staleRawMarkers.some((marker) => staleFetched.body.includes(marker)),
    tmeetRaw: staleRawMarkers.some((marker) => stalePublic.body.includes(marker)),
    backupRaw: staleRawMarkers.some((marker) => staleBackupText.includes(marker)),
  }, { getRaw: false, tmeetRaw: false, backupRaw: false })
  check('P1-1: backup.json carries the retained normalized meetings and safe status', {
    meetings: staleBackup.data.reports[DAY_STALE]?.snapshot?.meetings,
    error: staleBackup.data.reports[DAY_STALE]?.snapshot?.meetingStatus?.error,
  }, { meetings: previousMeetings, error: '读取腾讯会议失败' })

  // Recovery: a later successful empty list is fresh truth and must replace
  // the old meetings rather than keeping them forever.
  staleSub.answer(() => ({ stdout: '{"meeting_info_list":[]}' }))
  const callsBeforeFresh = staleSub.calls.length
  const freshStart = Date.now()
  const freshStale = await api(staleHost, 'POST', 'build', { date: DAY_STALE })
  const freshEnd = Date.now()
  const freshReport = freshStale.json?.report
  const freshStatus = freshReport?.snapshot?.meetingStatus
  const freshFetched = await api(staleHost, 'GET', `get?date=${DAY_STALE}`)
  const freshMarkdown = freshReport?.markdown ?? ''
  check('P1-1: a later successful empty list replaces the retained meetings with fresh ones', {
    build: freshReport?.snapshot?.meetings,
    fetched: freshFetched.json?.report?.snapshot?.meetings,
    ok: freshStatus?.ok, code: freshStatus?.code, count: freshStatus?.count,
    atInRange: typeof freshStatus?.at === 'number' && freshStatus.at >= freshStart && freshStatus.at <= freshEnd,
    calls: staleSub.calls.length - callsBeforeFresh,
    heading: freshMarkdown.includes('### 腾讯会议'),
    countText: freshMarkdown.includes('场会议'),
    oldTitle: freshMarkdown.includes('保留的会议'),
  }, {
    build: [], fetched: [], ok: true, code: 'ok', count: 0,
    atInRange: true, calls: 1, heading: false, countText: false, oldTitle: false,
  })
  const freshPublic = await api(staleHost, 'GET', 'tmeet')
  check('P1-1: GET tmeet publishes the fresh successful status after recovery', {
    enabled: freshPublic.json?.tmeet?.enabled, last: freshPublic.json?.tmeet?.last,
  }, { enabled: true, last: freshStatus })
  await staleHost.dispose()

  console.log('')
  console.log(`tmeet: ${checks - failures}/${checks} checks passed`)
  if (failures > 0) process.exitCode = 1
}

try {
  await main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await disposeAll()
  rmSync(SCRATCH, { recursive: true, force: true })
}
