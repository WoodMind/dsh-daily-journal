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

const plugin = await import(pathToFileURL(join(PLUGIN_DIR, 'index.js')).href)
const { openSqliteStore: openInspectStore } = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/sqlite-store.js')).href)
const { dailyReportDomain: inspectDomain } = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/domain.js')).href)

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
  let minuteReply = () => ({ stdout: '{"message":"success","data":{"minutes":[]}}' })
  const stream = (text) => ({
    readFrom: (offset = 0) => ({ text: String(text ?? '').slice(offset), nextOffset: String(text ?? '').length, lossy: false }),
  })
  return {
    calls,
    resolveCalls,
    answer(fn) { reply = fn },
    answerMinutes(fn) { minuteReply = fn },
    async resolveExecutable(name) {
      resolveCalls.push(name)
      return STUB_EXE
    },
    spawn(request) {
      calls.push(request)
      const isMinutes = request?.argv?.[1] === 'minutes'
      const result = (isMinutes ? minuteReply : reply)(request, calls.length) ?? {}
      return {
        done: Promise.resolve({ exitCode: typeof result.exitCode === 'number' ? result.exitCode : 0, signal: result.signal ?? null }),
        collected: { stdout: stream(result.stdout ?? ''), stderr: stream(result.stderr ?? '') },
      }
    },
  }
}

/**
 * Streaming fake subprocess for the in-panel tmeet login backend. Login
 * processes stay pending until the test exits or terminates them; `auth
 * status` probes answer with `statusReply`; the browser opener resolves at
 * once. Nothing here executes a real program.
 */
function makeLoginSubprocess() {
  const calls = []
  const logins = []
  let statusReply = () => ({ exitCode: 1, stdout: 'Not logged in' })
  let failNextSpawn = null
  const batch = (text) => ({
    readFrom(offset = 0) {
      const value = String(text ?? '')
      return { text: value.slice(offset), nextOffset: value.length, lossy: false }
    },
  })
  function spawn(request) {
    calls.push(request)
    if (failNextSpawn) {
      const error = failNextSpawn
      failNextSpawn = null
      throw error
    }
    const args = request.argv.slice(1)
    if (args[0] === 'auth' && args[1] === 'login') {
      let text = ''
      let errText = ''
      let settle
      const done = new Promise((resolve) => { settle = resolve })
      const proc = {
        request,
        exit(code) {
          if (proc.exited) return
          proc.exited = true
          settle({ exitCode: code, signal: null })
        },
        push(chunk) { text += chunk },
        pushErr(chunk) { errText += chunk },
        exited: false,
        terminateCalls: 0,
        aborted: false,
      }
      proc.terminate = () => {
        proc.terminateCalls += 1
        if (proc.exited) return
        proc.exited = true
        settle({ exitCode: null, signal: 'SIGTERM' })
      }
      request.signal?.addEventListener('abort', () => { proc.aborted = true })
      logins.push(proc)
      return {
        done,
        collected: {
          stdout: { readFrom: (offset = 0) => ({ text: text.slice(offset), nextOffset: text.length, lossy: false }) },
          stderr: { readFrom: (offset = 0) => ({ text: errText.slice(offset), nextOffset: errText.length, lossy: false }) },
        },
        terminate: () => proc.terminate(),
        waitForExit: () => Promise.resolve(true),
      }
    }
    if (args[0] === 'auth' && args[1] === 'status') {
      const reply = statusReply()
      return {
        done: Promise.resolve({ exitCode: reply.exitCode ?? 0, signal: null }),
        collected: { stdout: batch(reply.stdout ?? ''), stderr: batch(reply.stderr ?? '') },
        terminate() {},
        waitForExit: () => Promise.resolve(true),
      }
    }
    return {
      done: Promise.resolve({ exitCode: 0, signal: null }),
      collected: { stdout: batch(''), stderr: batch('') },
      terminate() {},
      waitForExit: () => Promise.resolve(true),
    }
  }
  return {
    calls,
    logins,
    spawn,
    async resolveExecutable() { return STUB_EXE },
    setStatusReply(fn) { statusReply = fn },
    failNextSpawn(error) { failNextSpawn = error },
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForLogin(host, predicate, timeoutMs = 1500) {
  const started = Date.now()
  let response
  while (Date.now() - started < timeoutMs) {
    response = await api(host, 'GET', 'tmeet-login')
    if (predicate(response.json?.login)) return response
    await sleep(15)
  }
  return response
}

const effects = new Set()

/**
 * Apply the plugin against a minimal fake Host and return its captured API.
 *
 * `backing` is a Map of table name → Map, kept ONLY so the bootstrap check can
 * still see the domain spec the plugin opened (state.domain). Since 0.6.0 the
 * plugin's `openStore` auto backend reads DSH_DAILY_REPORT_DB and ignores the
 * fake storageDomain, so persistence lives in a private sqlite database; this
 * function opens a second handle on that database (`store`) and returns it so
 * callers can read the real rows. Each `backing` instance maps to its own db
 * file, which preserves the restart-persistence semantics the tests rely on
 * (the same backing passed to a fresh openHost reopens the same file).
 */
const backingDbs = new Map()
function dbForBacking(backing) {
  let path = backingDbs.get(backing)
  if (path === undefined) {
    const seq = backingDbs.size
    path = join(STORE_DIR, `host-${seq}.db`)
    backingDbs.set(backing, path)
  }
  return path
}
async function openHost(backing, subprocess, connection) {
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
      if (deps.includes('connection')) enriched.connection = connection ?? { requestRejection() { return undefined } }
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
    connection: connection ?? { requestRejection() { return undefined } },
    sessionQuery,
    storageDomain: {
      async open(spec) {
        state.domain = spec
        return domain
      },
    },
  })
  // Point the plugin's openStore at this host's private sqlite database for the
  // duration of apply(), then restore the previous value. The fake storageDomain
  // above is never consulted; persistence lives in the sqlite file.
  const hostDb = dbForBacking(backing)
  const prevDb = process.env.DSH_DAILY_REPORT_DB
  const prevJson = process.env.DSH_DAILY_REPORT_JSON
  process.env.DSH_DAILY_REPORT_DB = hostDb
  process.env.DSH_DAILY_REPORT_JSON = join(STORE_DIR, `host-${backingDbs.size}.json`)
  await plugin.apply(ctx, plugin.Config({ scheduleEnabled: false, pushEnabled: false, calendarEnabled: false }))
  if (prevDb === undefined) delete process.env.DSH_DAILY_REPORT_DB
  else process.env.DSH_DAILY_REPORT_DB = prevDb
  if (prevJson === undefined) delete process.env.DSH_DAILY_REPORT_JSON
  else process.env.DSH_DAILY_REPORT_JSON = prevJson
  // A second handle on the same database so callers can read the real rows.
  const store = openInspectStore({ path: hostDb, specs: inspectDomain.tables })
  const host = {
    state,
    store,
    disposed: false,
    async dispose() {
      if (host.disposed) return
      host.disposed = true
      for (const cleanup of state.disposers.splice(0).reverse()) {
        try { await cleanup() } catch { /* already torn down */ }
      }
      try { store.close() } catch { /* already closed */ }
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
async function api(host, method, path, body, raw = false, headers) {
  const route = apiRoute(host)
  if (route === undefined) throw new Error('the daily-report api route was not registered')
  const req = { method, url: `/daily-report/api/${path}`, headers: headers ?? {} }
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
// Serialize every persisted row of a host's private sqlite store. Used by the
// "credential is never persisted" privacy assertions, which used to inspect the
// in-memory backing and now must inspect the real store the plugin writes.
function storeDump(host) {
  const store = host.store
  if (store === undefined) return ''
  const out = {}
  for (const name of Object.keys(inspectDomain.tables)) {
    const handle = name === 'reports' ? store.table : store[name]
    out[name] = Object.fromEntries(handle.entries())
  }
  return JSON.stringify(out)
}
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
  // Since 0.6.0 the plugin persists through `openStore` (sqlite), not through
  // the fake storageDomain, so `state.domain` stays null; assert against the
  // domain spec the store opened instead.
  check('the plugin opens the daily_report v6 domain and asks for its tmeet table', {
    name: inspectDomain.name,
    version: inspectDomain.version,
    hasTmeet: typeof inspectDomain.tables?.tmeet === 'object',
    storeHasTmeet: typeof host.store?.tmeet?.get === 'function',
  }, { name: 'daily_report', version: 6, hasTmeet: true, storeHasTmeet: true })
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
    // the minimal renderer shape (privacy minimisation). Since 0.4.5 the
    // renderer shape also carries the bounded summary state.
    { id: 'm-early', subject: '周例会', start: early.start_time, end: early.end_time, durationMinutes: 45, summary: '', summaryStatus: 'empty' },
    { id: 'm-late', subject: '设计评审', start: late.start_time, end: late.end_time, durationMinutes: 60, summary: '', summaryStatus: 'empty' },
  ]
  sub.answer(() => ({ stdout: JSON.stringify({ meeting_info_list: [late, early] }) }))
  const okStart = Date.now()
  const built = await api(host, 'POST', 'build', { date: DAY_OK })
  const okEnd = Date.now()

  check('POST build succeeds with a meeting response and stores a v12 report', {
    status: built.status, ok: built.json?.ok, date: built.json?.report?.date,
    reportStatus: built.json?.report?.status, renderVersion: built.json?.report?.renderVersion,
  }, { status: 200, ok: true, date: DAY_OK, reportStatus: 'ready', renderVersion: 12 })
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

  const listCalls = (requestOwner) => requestOwner.calls.filter((request) => request?.argv?.[1] === 'meeting')
  const minuteCalls = (requestOwner) => requestOwner.calls.filter((request) => request?.argv?.[1] === 'minutes')
  check('one tmeet list-ended call is made with the local day as an ISO window', listCalls(sub).length, 1)
  check('the tmeet call is read-only and uses the resolved executable', listCalls(sub)[0]?.argv, [
    STUB_EXE, 'meeting', 'list-ended',
    '--start', new Date(meetingWindow.from).toISOString(),
    '--end', new Date(meetingWindow.to).toISOString(),
    '--page-size', '30', '--format', 'json',
  ])
  check('the tmeet call never asks for stdin', listCalls(sub)[0]?.stdio?.stdin, 'ignore')
  check('successful meetings get one read-only minutes call each in start order', minuteCalls(sub).map((request) => request.argv), [
    [STUB_EXE, 'minutes', 'get', '--meeting-id', 'm-early', '--format', 'json'],
    [STUB_EXE, 'minutes', 'get', '--meeting-id', 'm-late', '--format', 'json'],
  ])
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
  const callsBeforeEntry = sub.calls.length
  const entryResult = await dailyTool(host).execute({ action: 'add-entry', date: DAY_OK, text: '整理会议纪要', entryKind: 'done' })
  const afterEntry = await api(host, 'GET', `get?date=${DAY_OK}`)
  const entryMarkdown = afterEntry.json?.report?.markdown ?? ''
  check('adding a hand-written entry re-renders meetings from the snapshot without calling tmeet again', {
    added: entryResult?.ok,
    entry: entryMarkdown.includes('- 整理会议纪要'),
    meeting: entryMarkdown.includes('- 09:30–10:15 · 周例会（45 分钟）'),
    summary: entryMarkdown.match(/^- \*\*工作\*\*：.*$/m)?.[0] ?? null,
    newCalls: sub.calls.length - callsBeforeEntry,
  }, {
    added: true,
    entry: true,
    meeting: true,
    summary: '- **工作**：2 场会议 · 完成 1 项。重点：整理会议纪要 ｜ 周例会 ｜ 设计评审',
    newCalls: 0,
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
  check('rejected writes create no tmeet row', host.store.tmeet.get('tmeet'), undefined)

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
  }, { ok: false, code: 'not-logged-in', error: 'tmeet 未登录，请在「设置 → 会议」登录', rawLeaked: false, atInRange: true })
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
  const savedOff = host.store.tmeet.get('tmeet')
  check('the off switch is persisted in the tmeet table with one row', {
    enabled: savedOff?.enabled, updatedAt: Number.isFinite(savedOff?.updatedAt) && savedOff.updatedAt > 0,
    keys: [...host.store.tmeet.keys()],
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
  check('the disabled build did not touch the saved tmeet row', host.store.tmeet.get('tmeet'), savedOff)

  const badWhileOff = await api(host, 'POST', 'tmeet', { enabled: 'true' })
  check('a string true is rejected while the switch is off too', badWhileOff.status, 400)
  check('state stays off and the row is unchanged after the rejected write', {
    enabled: (await api(host, 'GET', 'tmeet')).json?.tmeet?.enabled, row: host.store.tmeet.get('tmeet'),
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
  const savedOn = host2.store.tmeet.get('tmeet')
  check('the on switch replaces the row and bumps updatedAt', {
    enabled: savedOn?.enabled,
    bumped: Number.isFinite(savedOn?.updatedAt) && savedOn.updatedAt >= savedOff.updatedAt,
    keys: [...host2.store.tmeet.keys()],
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
  const beforeBadOn = host2.store.tmeet.get('tmeet')
  const badWhileOn = await api(host2, 'POST', 'tmeet', { enabled: 'false' })
  check('a string false is rejected while the switch is on', badWhileOn.status, 400)
  check('enabled stays true and the saved row is byte-for-byte unchanged', {
    enabled: (await api(host2, 'GET', 'tmeet')).json?.tmeet?.enabled,
    row: host2.store.tmeet.get('tmeet'),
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
    { id: 'm-keep', subject: '保留的会议', start: staleRaw.start_time, end: staleRaw.end_time, durationMinutes: 60, summary: '', summaryStatus: 'empty' },
  ]
  check('P1-1 setup: the first build stores a normalized meeting', {
    status: firstStale.status, ok: firstStale.json?.ok, date: firstStale.json?.report?.date,
    meetings: firstStale.json?.report?.snapshot?.meetings,
    meetingsOk: firstStale.json?.report?.snapshot?.meetingStatus?.ok,
    listCalls: listCalls(staleSub).length,
    minuteCalls: minuteCalls(staleSub).length,
  }, { status: 200, ok: true, date: DAY_STALE, meetings: previousMeetings, meetingsOk: true, listCalls: 1, minuteCalls: 1 })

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
  // Read the persisted rows back out of the private sqlite store (the fake
  // in-memory backing is never consulted since 0.6.0) and feed them to the
  // backup exporter exactly as the old in-memory tables were. The store exposes
  // the reports table under `table` and the six settings tables by name.
  const storeHandle = (name) => (name === 'reports' ? staleHost.store.table : staleHost.store[name])
  const staleTables = Object.fromEntries(
    Object.keys(inspectDomain.tables).map((name) => [name, Object.fromEntries(storeHandle(name).entries())]),
  )
  const staleBackup = buildBackup({
    unit: { name: 'daily_report', version: 5 },
    tables: staleTables,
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

  // ---------------------------------------------------------- tmeet login ---
  {
    const saved = {}
    for (const key of [
      'DSH_DAILY_REPORT_TMEET_LOGIN_TIMEOUT_MS', 'DSH_DAILY_REPORT_TMEET_LOGIN_URL_TIMEOUT_MS',
      'DSH_DAILY_REPORT_TMEET_LOGIN_STATUS_INTERVAL_MS', 'DSH_DAILY_REPORT_TMEET_LOGIN_STATUS_TIMEOUT_MS',
    ]) saved[key] = process.env[key]
    const setTimings = (timeout, urlTimeout, interval, statusTimeout) => {
      process.env.DSH_DAILY_REPORT_TMEET_LOGIN_TIMEOUT_MS = String(timeout)
      process.env.DSH_DAILY_REPORT_TMEET_LOGIN_URL_TIMEOUT_MS = String(urlTimeout)
      process.env.DSH_DAILY_REPORT_TMEET_LOGIN_STATUS_INTERVAL_MS = String(interval)
      process.env.DSH_DAILY_REPORT_TMEET_LOGIN_STATUS_TIMEOUT_MS = String(statusTimeout)
    }
    const headers = { host: '127.0.0.1:5600', 'content-type': 'application/json; charset=utf-8', origin: 'http://127.0.0.1:5600' }
    const emptyLogin = { state: 'idle', url: null, code: null, error: null }
    try {
      setTimings(3000, 2000, 3000, 200)
      const loginBacking = new Map()
      const loginSub = makeLoginSubprocess()
      let rejection
      const loginHost = await openHost(loginBacking, loginSub, { requestRejection() { return rejection } })
      const first = await api(loginHost, 'GET', 'tmeet-login')
      check('login: initial GET is idle with all four fields', first.json, { ok: true, login: emptyLogin })
      check('login: GET is no-store JSON', {
        cache: first.headers?.['cache-control'], type: first.headers?.['content-type'],
      }, { cache: 'no-store', type: 'application/json; charset=utf-8' })
      check('login: there is no login route before start', await api(loginHost, 'GET', 'tmeet').then((r) => r.json?.ok), true)
      check('login: POST without headers is 4xx and does not start', {
        status: (await api(loginHost, 'POST', 'tmeet-login', { action: 'start' })).status, spawns: loginSub.logins.length,
      }, { status: 415, spawns: 0 })
      check('login: cross-site POST is rejected', (await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, {
        host: '127.0.0.1:5600', 'content-type': 'application/json', 'sec-fetch-site': 'cross-site',
      })).status, 403)
      check('login: a foreign Origin is rejected', (await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, {
        host: '127.0.0.1:5600', 'content-type': 'application/json', origin: 'http://evil.example',
      })).status, 403)
      rejection = 'blocked'
      check('login: requestRejection wins before body parsing', {
        status: (await api(loginHost, 'POST', 'tmeet-login', '{not json', true, headers)).status,
        json: (await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)).json,
      }, { status: 403, json: { ok: false, error: 'forbidden' } })
      rejection = undefined
      check('login: malformed JSON is 400', (await api(loginHost, 'POST', 'tmeet-login', '{not json', true, headers)).status, 400)
      check('login: non-object and unknown action are 400', [
        (await api(loginHost, 'POST', 'tmeet-login', [], false, headers)).status,
        (await api(loginHost, 'POST', 'tmeet-login', { action: 'logout-all' }, false, headers)).status,
      ], [400, 400])
      check('login: invalid bodies leave the state idle', (await api(loginHost, 'GET', 'tmeet-login')).json?.login, emptyLogin)

      const started = await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      check('login: start returns pending at once', started.json, { ok: true, login: { state: 'pending', url: null, code: null, error: null } })
      const startedAgain = await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      check('login: a second start while pending is idempotent', {
        state: startedAgain.json?.login?.state, attempts: loginSub.logins.length,
        argv: loginSub.logins[0]?.request?.argv,
      }, { state: 'pending', attempts: 1, argv: [STUB_EXE, 'auth', 'login', '--no-browser'] })
      const proc = loginSub.logins[0]
      proc.push('Opening browser\r\n')
      await sleep(60)
      check('login: pending without a URL yet exposes a null url', (await api(loginHost, 'GET', 'tmeet-login')).json?.login, {
        state: 'pending', url: null, code: null, error: null,
      })
      const url = 'https://meeting.tencent.com/authorize?code=SECRET-ABC123'
      proc.push(`authorize url: ${url}\n`)
      const captured = await waitForLogin(loginHost, (login) => login?.url === url)
      check('login: stdout authorize url is captured while pending', captured.json?.login, { state: 'pending', url, code: null, error: null })
      const openerCalls = () => loginSub.calls.filter((call) => call.argv?.[0] !== STUB_EXE)
      check('login: the URL never spawns a system browser opener', openerCalls().length, 0)
      check('login: the only subprocess is the auth login CLI', loginSub.calls.every((call) => call.argv?.[1] === 'auth'), true)
      proc.push(`authorize url: ${url}\n`)
      await sleep(80)
      check('login: a repeated URL line leaves state and spawn count unchanged', {
        state: (await api(loginHost, 'GET', 'tmeet-login')).json?.login?.state, logins: loginSub.logins.length, openers: openerCalls().length,
      }, { state: 'pending', logins: 1, openers: 0 })
      proc.pushErr('\u001b[31mwarning\u001b[0m')
      proc.exit(0)
      const done = await waitForLogin(loginHost, (login) => login?.state === 'done')
      check('login: exit 0 becomes done and clears the URL', done.json?.login, { state: 'done', url: null, code: null, error: null })
      check('login: terminal GET never echoes the URL', JSON.stringify(done.json).includes('SECRET-ABC123'), false)
      check('login: the authorize credential is never persisted', storeDump(loginHost).includes('SECRET-ABC123'), false)
      check('login: exit 0 does not terminate the finished process', proc.terminateCalls, 0)

      const restarted = await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      check('login: done -> start opens a fresh attempt', { state: restarted.json?.login?.state, attempts: loginSub.logins.length }, { state: 'pending', attempts: 2 })
      const second = loginSub.logins[1]
      const url2 = 'https://meeting.tencent.com/authorize?code=SECRET-STDERR'
      second.pushErr(`\u001b[32mauthorize url: ${url2}\u001b[0m`)
      const captured2 = await waitForLogin(loginHost, (login) => login?.url === url2)
      check('login: ANSI-colored stderr URL without a newline is captured', captured2.json?.login?.url, url2)
      check('login: the second attempt gets its URL without spawning an opener', [loginSub.logins.length, openerCalls().length], [2, 0])
      const cancelled = await api(loginHost, 'POST', 'tmeet-login', { action: 'cancel' }, false, headers)
      check('login: cancel becomes cancelled with a null URL', cancelled.json, { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } })
      check('login: cancel terminates the login process and aborts its signal', { terminated: second.terminateCalls >= 1, aborted: second.aborted }, { terminated: true, aborted: true })
      second.exit(0)
      await sleep(30)
      check('login: a late exit after cancel is ignored', (await api(loginHost, 'GET', 'tmeet-login')).json?.login?.state, 'cancelled')
      check('login: cancel is idempotent outside pending', (await api(loginHost, 'POST', 'tmeet-login', { action: 'cancel' }, false, headers)).json?.login?.state, 'cancelled')

      await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      const third = loginSub.logins[2]
      const disabled = await api(loginHost, 'POST', 'tmeet', { enabled: false })
      check('login: turning the tmeet switch off auto-cancels a pending login', {
        tmeet: disabled.json?.tmeet?.enabled, state: (await api(loginHost, 'GET', 'tmeet-login')).json?.login?.state, killed: third.terminateCalls >= 1,
      }, { tmeet: false, state: 'cancelled', killed: true })
      check('login: POST start is refused while disabled', (await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)).json, { ok: false, code: 'disabled' })
      check('login: POST start disabled returns 400, cancel still accepted', {
        start: (await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)).status,
        cancel: (await api(loginHost, 'POST', 'tmeet-login', { action: 'cancel' }, false, headers)).json,
      }, { start: 400, cancel: { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } } })
      check('login: GET still answers while disabled', (await api(loginHost, 'GET', 'tmeet-login')).json?.ok, true)
      await api(loginHost, 'POST', 'tmeet', { enabled: true })
      check('login: re-enabling the switch keeps GET healthy', (await api(loginHost, 'GET', 'tmeet')).json?.tmeet?.enabled, true)

      const spawnsBeforeLogout = loginSub.calls.length
      const logoutRes = await api(loginHost, 'POST', 'tmeet-login', { action: 'logout' }, false, headers)
      check('login: POST logout returns 200 with the idle snapshot after the CLI exits 0', [logoutRes.status, logoutRes.json], [200, { ok: true, login: emptyLogin }])
      check('login: POST logout runs the CLI auth logout without an opener', [loginSub.calls.length - spawnsBeforeLogout, loginSub.calls.at(-1)?.argv], [1, [STUB_EXE, 'auth', 'logout']])
      const afterLogout = await api(loginHost, 'GET', 'tmeet')
      check('login: logout marks the in-memory last state as not-logged-in', {
        enabled: afterLogout.json?.tmeet?.enabled,
        last: afterLogout.json?.tmeet?.last && { ...afterLogout.json.tmeet.last, at: typeof afterLogout.json.tmeet.last.at },
      }, { enabled: true, last: { ok: false, code: 'not-logged-in', error: 'tmeet 未登录，请在「设置 → 会议」登录', at: 'number' } })
      check('login: login state is idle after logout', (await api(loginHost, 'GET', 'tmeet-login')).json?.login, emptyLogin)
      check('login: logout never persists to the store', storeDump(loginHost).includes('not-logged-in'), false)

      loginSub.failNextSpawn(Object.assign(new Error('spawn tmeet ENOENT'), { code: 'ENOENT' }))
      const enoent = await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      check('login: a sync ENOENT becomes failed/not-installed', enoent.json, { ok: true, login: { state: 'failed', url: null, code: 'not-installed', error: null } })

      const beforeNonZero = loginSub.logins.length
      await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      const bad = loginSub.logins[beforeNonZero]
      bad.pushErr('\u001b[31merror: token=SECRET-STDERR-RAW\u001b[0m\n')
      await sleep(60)
      bad.exit(2)
      const failed = await waitForLogin(loginHost, (login) => login?.state === 'failed')
      check('login: a non-zero exit becomes failed/auth-failed', failed.json?.login, { state: 'failed', url: null, code: 'auth-failed', error: null })
      check('login: raw stderr never reaches the response body', JSON.stringify(failed.json).includes('SECRET-STDERR-RAW'), false)
      const statusBeforeStrict = (await api(loginHost, 'GET', 'tmeet-login')).json?.login
      const strictHeaders = (extra) => ({ ...headers, ...extra })
      const rejectedStrict = await Promise.all([
        ['suffix-domain Origin', { origin: 'http://127.0.0.1:5600.evil.example' }],
        ['malformed Origin', { origin: 'not a url' }],
        ['https vs http request scheme', { origin: 'https://127.0.0.1:5600' }],
        ['different port', { origin: 'http://127.0.0.1:5601' }],
        ['userinfo in Origin', { origin: 'http://user@127.0.0.1:5600' }],
        ['Origin with a path', { origin: 'http://127.0.0.1:5600/login' }],
        ['multiple Origin values', { origin: ['http://127.0.0.1:5600', 'http://127.0.0.1:5600'] }],
        ['cross-site fetch with matching Origin', { 'sec-fetch-site': 'cross-site' }],
        ['same-site fetch with matching Origin', { 'sec-fetch-site': 'same-site' }],
      ].map(async ([label, extra]) => {
        const response = await api(loginHost, 'POST', 'tmeet-login', { action: 'cancel' }, false, strictHeaders(extra))
        return [label, response.status]
      }))
      check('login: malformed or mismatched Origins are rejected 403', rejectedStrict, [
        ['suffix-domain Origin', 403], ['malformed Origin', 403], ['https vs http request scheme', 403],
        ['different port', 403], ['userinfo in Origin', 403], ['Origin with a path', 403],
        ['multiple Origin values', 403], ['cross-site fetch with matching Origin', 403], ['same-site fetch with matching Origin', 403],
      ])
      check('login: rejected Origins leave the login state untouched', (await api(loginHost, 'GET', 'tmeet-login')).json?.login, statusBeforeStrict)
      check('login: request without Origin and Sec-Fetch-Site still works for WebViews', (await api(loginHost, 'POST', 'tmeet-login', { action: 'cancel' }, false, {
        host: '127.0.0.1:5600', 'content-type': 'application/json; charset=utf-8',
      })).status, 200)
      check('login: IPv6/localhost Host spellings are accepted for same-origin POST', [
        (await api(loginHost, 'POST', 'tmeet-login', { action: 'cancel' }, false, { host: '[::1]:5600', 'content-type': 'application/json', origin: 'http://[::1]:5600' })).status,
        (await api(loginHost, 'POST', 'tmeet-login', { action: 'cancel' }, false, { host: 'localhost:5600', 'content-type': 'application/json', origin: 'http://localhost:5600' })).status,
        (await api(loginHost, 'POST', 'tmeet-login', { action: 'cancel' }, false, { host: '127.0.0.1:5600', 'content-type': 'application/json', origin: 'null', 'sec-fetch-site': 'same-origin' })).status,
      ], [200, 200, 200])

      // A hung login whose auth status reports a recognized success.
      setTimings(2000, 2000, 60, 100)
      const statusSub = makeLoginSubprocess()
      statusSub.setStatusReply(() => ({ exitCode: 0, stdout: '\u001b[32mLogin successful.\u001b[0m\n' }))
      const statusHost = await openHost(new Map(), statusSub)
      await api(statusHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      const byStatus = await waitForLogin(statusHost, (login) => login?.state === 'done')
      check('login: auth status success marks a hung login done', byStatus.json?.login, { state: 'done', url: null, code: null, error: null })
      check('login: status-done terminates the login CLI and probes use auth status', {
        killed: statusSub.logins[0]?.terminateCalls >= 1,
        probes: statusSub.calls.some((call) => call.argv?.[1] === 'auth' && call.argv?.[2] === 'status'),
      }, { killed: true, probes: true })
      await statusHost.dispose()

      // A done -> start relogin must only trust the CLI exit, never the probe.
      setTimings(2000, 2000, 40, 60)
      const relogSub = makeLoginSubprocess()
      const relogHost = await openHost(new Map(), relogSub)
      await api(relogHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      relogSub.logins[0].exit(0)
      await waitForLogin(relogHost, (login) => login?.state === 'done')
      relogSub.setStatusReply(() => ({ exitCode: 0, stdout: 'Login successful.\n' }))
      await api(relogHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      await sleep(140)
      check('login: a relogin attempt ignores auth status success and keeps pending', {
        state: (await api(relogHost, 'GET', 'tmeet-login')).json?.login?.state, attempts: relogSub.logins.length,
      }, { state: 'pending', attempts: 2 })
      relogSub.logins[1].exit(0)
      check('login: the relogin still finishes via exit 0', (await waitForLogin(relogHost, (login) => login?.state === 'done')).json?.login?.state, 'done')
      await relogHost.dispose()

      // No URL within the short budget.
      setTimings(3000, 80, 3000, 200)
      const noUrlSub = makeLoginSubprocess()
      const noUrlHost = await openHost(new Map(), noUrlSub)
      await api(noUrlHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      const noUrl = await waitForLogin(noUrlHost, (login) => login?.state === 'failed')
      check('login: no https URL in time becomes failed/no-url', { login: noUrl.json?.login, killed: noUrlSub.logins[0]?.terminateCalls >= 1 }, {
        login: { state: 'failed', url: null, code: 'no-url', error: null }, killed: true,
      })
      await noUrlHost.dispose()

      // The whole-login timeout.
      setTimings(80, 3000, 3000, 100)
      const timeoutSub = makeLoginSubprocess()
      const timeoutHost = await openHost(new Map(), timeoutSub)
      await api(timeoutHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      const timedOut = await waitForLogin(timeoutHost, (login) => login?.state === 'timeout')
      check('login: the login budget ends in timeout', { login: timedOut.json?.login, killed: timeoutSub.logins[0]?.terminateCalls >= 1 }, {
        login: { state: 'timeout', url: null, code: 'timeout', error: null }, killed: true,
      })
      await timeoutHost.dispose()

      // Plugin dispose mid-attempt kills the CLI and clears the URL.
      setTimings(3000, 2000, 3000, 200)
      await api(loginHost, 'POST', 'tmeet-login', { action: 'start' }, false, headers)
      const last = loginSub.logins.at(-1)
      last.push(`authorize url: ${url}\n`)
      await waitForLogin(loginHost, (login) => login?.url === url)
      await loginHost.dispose()
      check('login: dispose cancels and clears the URL, and kills the CLI', {
        state: (await api(loginHost, 'GET', 'tmeet-login')).json?.login?.state,
        url: (await api(loginHost, 'GET', 'tmeet-login')).json?.login?.url,
        killed: last.terminateCalls >= 1,
      }, { state: 'cancelled', url: null, killed: true })
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  }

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
