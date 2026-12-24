/**
 * Independent QA acceptance for 0.4.2 (embedded tmeet authorization + logout).
 *
 * This file deliberately avoids the backend/e-ui suites' fixtures: it applies
 * the shipped plugin to an in-memory store and a scripted subprocess, drives
 * the real HTTP route, and separately mounts the shipped client in a tiny vm.
 * No real tmeet process, browser tab, network, user storage or report is
 * touched. Run with: node test/tmeet-logout.mjs
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { EventEmitter } from 'node:events'
import vm from 'node:vm'

import * as loginModule from '../lib/tmeet-login.js'
import {
  DEFAULT_LOGOUT_TIMEOUT_MS,
  LOGOUT_TIMEOUT_ENV,
  LOGIN_TIMEOUT_ENV,
  URL_TIMEOUT_ENV,
  STATUS_INTERVAL_ENV,
  STATUS_TIMEOUT_ENV,
  POLL_ENV,
  POLL_DELAY_ENV,
} from '../lib/tmeet-login.js'

delete process.env.TMEET_BIN

const HERE = fileURLToPath(new URL('..', import.meta.url))
const SCRATCH = mkdtempSync(join(tmpdir(), 'tmeet-logout-qa-'))
const PLUGIN_DIR = join(SCRATCH, 'plugin')
mkdirSync(PLUGIN_DIR, { recursive: true })
for (const name of ['index.js', 'package.json', 'lib', 'locale']) {
  cpSync(join(HERE, name), join(PLUGIN_DIR, name), { recursive: true })
}
const PROFILE = join(homedir(), '.dsh/profiles/desktop/node_modules')
mkdirSync(join(PLUGIN_DIR, 'node_modules', '@deepseek-ai'), { recursive: true })
symlinkSync(join(PROFILE, '@deepseek-ai/schemastery'), join(PLUGIN_DIR, 'node_modules', '@deepseek-ai/schemastery'))
const toolsStub = join(PLUGIN_DIR, 'node_modules', '@deepseek-ai/dsh-tools')
mkdirSync(toolsStub, { recursive: true })
writeFileSync(join(toolsStub, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', exports: { '.': './index.js' } }))
writeFileSync(join(toolsStub, 'index.js'), 'export function defineTool(o) { return o }\n')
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
let scenarioErrors = 0
const show = (v) => { let s; try { s = JSON.stringify(v) } catch { s = String(v) } return s === undefined ? 'undefined' : s.length > 700 ? `${s.slice(0, 700)}…` : s }
function check(label, actual, expected) {
  checks += 1
  if (isDeepStrictEqual(actual, expected)) { console.log(`ok   ${label}`); return }
  failures += 1
  console.log(`FAIL ${label}\n     actual:   ${show(actual)}\n     expected: ${show(expected)}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(predicate, label, timeout = 2000) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    try { last = await predicate(); if (last) return last } catch { /* keep waiting */ }
    await sleep(6)
  }
  throw new Error(`timed out waiting for ${label}`)
}
async function scenario(name, fn) {
  try { await fn() } catch (error) {
    scenarioErrors += 1; failures += 1
    console.log(`FAIL [${name}] threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
}

function makeTable(map) {
  return {
    get: (key) => map.get(key), put: async (key, value) => { map.set(key, value) }, delete: async (key) => { map.delete(key) },
    deleteMany: async (keys) => { for (const key of keys) map.delete(key) }, update: async (key, fn) => { map.set(key, fn(map.get(key))) },
    keys: () => [...map.keys()], entries: () => map.entries(), values: () => map.values(), get size() { return map.size },
  }
}
function dump(backing) { return JSON.stringify([...backing.entries()].map(([name, map]) => [name, [...map.entries()]])) }

// Serialize every persisted row of a host's private sqlite store. Since 0.6.0
// the plugin persists through `openStore` (sqlite), not the fake in-memory
// storageDomain, so the "logout writes nothing to the store" assertions must
// inspect the real store the plugin writes.
function hostDump(host) {
  const store = host.store
  if (store === undefined || host.storeClosed) return ''
  const out = {}
  for (const name of Object.keys(inspectDomain.tables)) {
    const handle = name === 'reports' ? store.table : store[name]
    out[name] = Object.fromEntries(handle.entries())
  }
  return JSON.stringify(out)
}

/**
 * Scripted subprocess. Non-auth requests (meeting collection) answer from
 * `meetingReply`; auth login/logout/probe handles are driven by the test.
 * Unexpected system-open argv is recorded as an `opener` and still resolved
 * so no unhandled rejection hides the regression.
 */
function makeSub() {
  const calls = { all: [], logins: [], logouts: [], probes: [], openers: [], resolved: [] }
  const logins = [], logouts = [], probes = []
  let meetingReply = () => ({ exitCode: 0, stdout: '{"meeting_info_list":[]}', stderr: '' })
  let probeReply = () => ({ exitCode: 1, stdout: 'Not logged in\n', stderr: '' })
  let logoutError = null
  const bytes = (obj) => ({ readFrom(offset = 0) { const b = Buffer.from(String(obj ?? '')).subarray(Math.max(0, offset)); return { text: b.toString('utf8'), nextOffset: offset + b.length, lossy: false } } })
  function live(request) {
    let settled = false, resolveDone
    const done = new Promise((resolve) => { resolveDone = resolve })
    const out = [], err = []
    const handle = new EventEmitter()
    Object.assign(handle, {
      request, done, exitCode: undefined, signal: undefined, exited: false, terminateCalls: 0,
      collected: {
        stdout: { readFrom(offset = 0) { const b = Buffer.concat(out).subarray(Math.max(0, offset)); return { text: b.toString('utf8'), nextOffset: offset + b.length, lossy: false } } },
        stderr: { readFrom(offset = 0) { const b = Buffer.concat(err).subarray(Math.max(0, offset)); return { text: b.toString('utf8'), nextOffset: offset + b.length, lossy: false } } },
      },
      stdout(text) { out.push(Buffer.from(String(text))) }, stderr(text) { err.push(Buffer.from(String(text))) },
      terminate() { handle.terminateCalls += 1; handle.exit(null, 'SIGTERM') },
      async waitForExit() { await done; return true },
      exit(exitCode = 0, signal = null) { if (settled) return; settled = true; handle.exited = true; handle.exitCode = exitCode; handle.signal = signal; resolveDone({ exitCode, signal }) },
    })
    return handle
  }
  const sub = {
    calls, logins, logouts, probes,
    setMeetingReply(fn) { meetingReply = fn }, setProbeReply(fn) { probeReply = fn }, setLogoutError(error) { logoutError = error },
    async resolveExecutable(name) { calls.resolved.push(name); return '/stub/bin/tmeet' },
    spawn(request) {
      calls.all.push(request)
      const argv = Array.isArray(request?.argv) ? request.argv : []
      if (argv[0] === 'open' || argv[0] === 'xdg-open' || argv[0] === 'cmd' || argv[0] === 'powershell') {
        calls.openers.push(request)
        const h = live(request); h.exit(0); return h
      }
      if (argv[1] === 'auth' && argv[2] === 'login') {
        calls.logins.push(request); const h = live(request); logins.push(h); return h
      }
      if (argv[1] === 'auth' && argv[2] === 'logout') {
        calls.logouts.push(request); if (logoutError) { const e = logoutError; logoutError = null; throw e }
        const h = live(request); logouts.push(h); return h
      }
      if (argv[1] === 'auth' && argv[2] === 'status') {
        calls.probes.push(request); const h = live(request); probes.push(h)
        const reply = probeReply(request, calls.probes.length) ?? {}
        if (reply.hold !== true) { if (reply.stdout) h.stdout(reply.stdout); if (reply.stderr) h.stderr(reply.stderr); h.exit(reply.exitCode ?? 1, reply.signal ?? null) }
        return h
      }
      if (argv[1] === 'minutes' && argv[2] === 'get') {
        const stdout = '{"message":"success","data":{"minutes":[]}}'
        return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: bytes(stdout), stderr: bytes('') }, terminate() {}, async waitForExit() { return true } }
      }
      const reply = meetingReply(request) ?? {}
      return { done: Promise.resolve({ exitCode: reply.exitCode ?? 0, signal: reply.signal ?? null }), collected: { stdout: bytes(reply.stdout ?? ''), stderr: bytes(reply.stderr ?? '') }, terminate() {}, async waitForExit() { return true } }
    },
  }
  return sub
}
const ENV_KEYS = [LOGIN_TIMEOUT_ENV, URL_TIMEOUT_ENV, STATUS_INTERVAL_ENV, STATUS_TIMEOUT_ENV, POLL_ENV, POLL_DELAY_ENV, LOGOUT_TIMEOUT_ENV]
let hostSeq = 0
function fastEnv(overrides = {}) {
  return { [LOGIN_TIMEOUT_ENV]: '8000', [URL_TIMEOUT_ENV]: '4000', [STATUS_INTERVAL_ENV]: '60000', [STATUS_TIMEOUT_ENV]: '500', [POLL_ENV]: '10', [POLL_DELAY_ENV]: '30', [LOGOUT_TIMEOUT_ENV]: '3000', ...overrides }
}

async function openHost(backing, sub, envOverrides = {}) {
  const saved = new Map(ENV_KEYS.map((k) => [k, process.env[k]]))
  for (const [k, v] of Object.entries(fastEnv(envOverrides))) process.env[k] = String(v)
  const state = { routes: [], tools: [], disposers: [] }
  const logger = { info() {}, warn() {}, error() {}, debug() {} }
  const tools = { register(def) { state.tools.push(def); return () => {} } }
  const commands = { register() { return () => {} } }
  const webServer = { register(route) { state.routes.push(route); return () => {} } }
  const schedule = { async list() { return { items: [], shown: 0, total: 0, limit: 200, offset: 0 } }, async create(x) { return { record: x } }, async edit() { return {} } }
  const effect = (fn) => { const cleanup = fn(); if (typeof cleanup === 'function') state.disposers.push(cleanup); return () => {} }
  const makeContext = (extra) => ({
    ...extra, logger, effect, provide() {}, get(name) { return extra[name] },
    inject(deps, cb) {
      const e = { ...extra }
      if (deps.includes('tools')) e.tools = tools
      if (deps.includes('commands')) e.commands = commands
      if (deps.includes('schedule')) e.schedule = schedule
      if (deps.includes('webServer')) e.webServer = webServer
      if (deps.includes('connection')) e.connection = { requestRejection() { return undefined } }
      return cb(makeContext(e))
    },
  })
  const domain = {
    table(name) { if (!backing.has(name)) backing.set(name, new Map()); return makeTable(backing.get(name)) }, async close() {},
  }
  const ctx = makeContext({
    subprocess: sub,
    sessionQuery: { async listSessions() { return [] }, async readTitleSnapshots(ids) { return ids.map(() => ({ status: 'fulfilled', value: { title: '' } })) }, async readSession() { return { events: [] } } },
    storageDomain: { async open() { return domain } },
  })
  // Point the plugin's openStore at a private sqlite database for this host
  // (the fake storageDomain above is never consulted since 0.6.0), then open a
  // second handle so the assertions can read the real persisted rows.
  const hostDb = join(STORE_DIR, `host-${hostSeq++}.db`)
  const prevDb = process.env.DSH_DAILY_REPORT_DB
  const prevJson = process.env.DSH_DAILY_REPORT_JSON
  process.env.DSH_DAILY_REPORT_DB = hostDb
  process.env.DSH_DAILY_REPORT_JSON = join(STORE_DIR, `host-${hostSeq}.json`)
  try { await plugin.apply(ctx, plugin.Config({ scheduleEnabled: false, pushEnabled: false, calendarEnabled: false })) }
  finally {
    if (prevDb === undefined) delete process.env.DSH_DAILY_REPORT_DB
    else process.env.DSH_DAILY_REPORT_DB = prevDb
    if (prevJson === undefined) delete process.env.DSH_DAILY_REPORT_JSON
    else process.env.DSH_DAILY_REPORT_JSON = prevJson
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
  const store = openInspectStore({ path: hostDb, specs: inspectDomain.tables })
  const host = { state, store, storeClosed: false, disposed: false, async dispose() { if (host.disposed) return; host.disposed = true; for (const fn of state.disposers.splice(0).reverse()) { try { await fn() } catch { /* already down */ } } try { store.close() } catch { /* already closed */ } host.storeClosed = true } }
  return host
}

const HOST = '127.0.0.1:5600'
const ORIGIN = `http://${HOST}`
async function api(host, method, route, { body, headers = {}, raw = false } = {}) {
  const handler = host.state.routes.find((r) => r.path === '/daily-report/api')
  const req = { method, url: `/daily-report/api/${route}`, headers: { host: HOST, ...headers } }
  if (body !== undefined) {
    const buf = Buffer.from(raw ? String(body) : JSON.stringify(body))
    req[Symbol.asyncIterator] = async function* () { yield buf }
  }
  const res = { status: null, headers: null, body: '' }
  await handler.handler(req, { writeHead(s, h) { res.status = s; res.headers = h }, end(c) { res.body = String(c ?? '') } })
  try { res.json = JSON.parse(res.body) } catch { res.json = undefined }
  return res
}
const jsonHeaders = { 'content-type': 'application/json; charset=utf-8', origin: ORIGIN }
const loginPost = (host, body, headers = jsonHeaders) => api(host, 'POST', 'tmeet-login', { body, headers })
const loginGet = (host) => api(host, 'GET', 'tmeet-login')
const tmeetGet = (host) => api(host, 'GET', 'tmeet')
const world = (host, day) => api(host, 'GET', `get?date=${day}`)

const DAY = '2026-12-17'
const MEETING = { meeting_id: 'qa-042', subject: 'QA 授权回归会议', start_time: new Date(2026, 11, 17, 9, 30, 0, 0).getTime(), end_time: new Date(2026, 11, 17, 10, 0, 0, 0).getTime() }
const LOGOUT_ERROR = 'tmeet 未登录，请在「设置 → 会议」登录'

async function hostScenarios() {
  await scenario('module exports', async () => {
    check('logout default deadline is 15s', [DEFAULT_LOGOUT_TIMEOUT_MS, LOGOUT_TIMEOUT_ENV], [15000, 'DSH_DAILY_REPORT_TMEET_LOGOUT_TIMEOUT_MS'])
    check('system opener helper is gone', 'browserOpenerArgv' in loginModule, false)
  })

  await scenario('failure keeps a healthy last sync + pending→logout cleanup', async () => {
    const backing = new Map(); const sub = makeSub(); const host = await openHost(backing, sub, { [STATUS_INTERVAL_ENV]: '25', [STATUS_TIMEOUT_ENV]: '800' })
    sub.setProbeReply(() => ({ hold: true, exitCode: 0, stdout: 'Not logged in yet\n' }))
    try {
      sub.setMeetingReply(() => ({ stdout: JSON.stringify({ meeting_info_list: [MEETING] }) }))
      const built = await api(host, 'POST', 'build', { body: { date: DAY } })
      check('setup: build stores one meeting', [built.status, built.json?.report?.snapshot?.meetings?.length], [200, 1])
      const before = await tmeetGet(host)
      check('setup: last sync is healthy', [before.json?.tmeet?.last?.ok, before.json?.tmeet?.last?.code, before.json?.tmeet?.last?.at > 0], [true, 'ok', true])
      const lastOk = before.json.tmeet.last
      const beforeDump = hostDump(host)
      const reportBefore = (await world(host, DAY)).json?.report?.snapshot?.meetings
      check('setup: report snapshot has the normalized meeting', reportBefore, [{ id: 'qa-042', subject: 'QA 授权回归会议', start: MEETING.start_time, end: MEETING.end_time, durationMinutes: 30, summary: '', summaryStatus: 'empty' }])

      // Probe is in flight when logout cancels the pending login attempt.
      let pending = await loginPost(host, { action: 'start' })
      check('start returns pending', [pending.status, pending.json?.login?.state], [200, 'pending'])
      await waitFor(() => sub.logins.length === 1, 'login spawn')
      const login = sub.logins[0]
      login.stdout('authorize url: https://meeting.tencent.com/authorize?ticket=LOGOUT_QA_SECRET\n')
      await waitFor(async () => (await loginGet(host)).json?.login?.url?.includes('LOGOUT_QA_SECRET'), 'pending URL')
      check('pending login URL is in the panel snapshot', (await loginGet(host)).json.login.state, 'pending')
      await waitFor(() => sub.probes.length === 1, 'auth status probe in flight')

      // The logout failure path: spawn CLI, no response until exit(1).
      const failing = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.logouts.length === 1, 'logout spawn')
      const lh = sub.logouts[0]
      check('pending logout cancels login and removes its URL first', (await loginGet(host)).json, { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } })
      check('pending logout terminates/aborts the login process', [login.terminateCalls >= 1, login.request.signal.aborted], [true, true])
      const probe = sub.probes[0]
      check('pending logout also aborts/terminates the in-flight auth status probe', [probe.request.signal.aborted, probe.terminateCalls >= 1], [true, true])
      check('logout CLI argv is auth logout with a live signal', [lh.request.argv, lh.request.graceMs, lh.request.signal?.aborted], [['/stub/bin/tmeet', 'auth', 'logout'], 2000, false])

      const cancelledDuring = await loginPost(host, { action: 'cancel' })
      check('cancel during logout is a no-op returning the cancelled snapshot', [cancelledDuring.status, cancelledDuring.json], [200, { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } }])
      check('cancel during logout did not terminate the logout process', lh.terminateCalls, 0)

      // Wait a couple of login poll cycles: the cancelled login's stale stdout
      // and timers must not resurrect the URL or spawn a status probe.
      login.stdout('authorize url: https://meeting.tencent.com/authorize?ticket=STALE_AFTER_LOGOUT\n')
      await sleep(90)
      check('cancelled login never resurrects a URL or a new probe', [(await loginGet(host)).json.login.url, sub.probes.length], [null, 1])

      lh.stdout('SECRET_LOGOUT_STDOUT /private/qa/secret\n'); lh.stderr('SECRET_LOGOUT_STDERR\n'); lh.exit(1)
      const fail = await failing
      check('non-zero logout is 502 with only the safe fixed code', [fail.status, fail.json], [502, { ok: false, code: 'logout-failed' }])
      check('failure response leaks neither CLI output nor executable path', [fail.body.includes('SECRET_LOGOUT'), fail.body.includes('/stub/bin/tmeet')], [false, false])
      check('failure keeps the healthy last sync byte-for-byte', (await tmeetGet(host)).json, before.json)
      check('failure leaves the cancelled login snapshot in place', (await loginGet(host)).json, { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } })
      check('failed logout does not rewrite the report or the store', [(await world(host, DAY)).json?.report?.snapshot?.meetings, hostDump(host)], [reportBefore, beforeDump])
      check('no system opener was spawned anywhere', sub.calls.openers.length, 0)
      check('the cancelled attempt used only login, its status probe and logout', sub.calls.all.filter((r) => r.argv?.[1] === 'auth').map((r) => r.argv.slice(1).join(' ')).sort(), ['auth login --no-browser', 'auth logout', 'auth status'])

      // A retry after failure is possible; while it runs start/cancel respect the guard.
      const retry = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.logouts.length === 2, 'retry logout spawn')
      const lh2 = sub.logouts[1]
      const busyStart = await loginPost(host, { action: 'start' })
      check('start while logout is running returns 409 logout-in-progress', [busyStart.status, busyStart.json], [409, { ok: false, code: 'logout-in-progress' }])
      const off = await api(host, 'POST', 'tmeet', { body: { enabled: false } })
      check('the switch can still be turned off during logout', [off.status, off.json?.tmeet?.enabled], [200, false])
      const afterOffDump = hostDump(host)
      const disabledStart = await loginPost(host, { action: 'start' })
      check('disabled wins over logout-in-progress for start', [disabledStart.status, disabledStart.json], [400, { ok: false, code: 'disabled' }])
      const busyCancel = await loginPost(host, { action: 'cancel' })
      check('cancel during logout is still a 200 no-op while disabled', [busyCancel.status, busyCancel.json?.login?.state], [200, 'cancelled'])
      check('the in-flight logout kept running through start/cancel/off', [lh2.terminateCalls, sub.logouts.length, sub.logins.length], [0, 2, 1])
      lh2.stdout('SECRET_LOGOUT_SUCCESS_OUT\n'); lh2.exit(0)
      const ok = await retry
      check('successful logout while the switch is off returns idle HTTP 200', [ok.status, ok.json], [200, { ok: true, login: { state: 'idle', url: null, code: null, error: null } }])
      const after = await tmeetGet(host)
      const afterLast = after.json?.tmeet?.last
      check('successful logout sets only the memory last to a fixed safe not-logged-in', {
        enabled: after.json?.tmeet?.enabled, ok: afterLast?.ok, code: afterLast?.code, error: afterLast?.error, at: typeof afterLast?.at === 'number' && afterLast.at >= lastOk.at,
      }, { enabled: false, ok: false, code: 'not-logged-in', error: LOGOUT_ERROR, at: true })
      check('successful logout stores no new status and leaves the report untouched', [(await world(host, DAY)).json?.report?.snapshot?.meetings, hostDump(host).includes('not-logged-in')], [reportBefore, false])
      check('logout success itself writes nothing to the store', hostDump(host), afterOffDump)
      check('success response never echoes CLI output', [ok.body.includes('SECRET_LOGOUT_SUCCESS_OUT'), ok.headers?.['cache-control']], [false, 'no-store'])
      const backOn = await api(host, 'POST', 'tmeet', { body: { enabled: true } })
      check('the switch can be turned back on after the successful logout', [backOn.status, backOn.json?.tmeet?.enabled], [200, true])
      check('new login is allowed after a successful logout', (await loginPost(host, { action: 'start' })).json?.login?.state, 'pending')
    } finally { await host.dispose() }
  })

  await scenario('request gates on logout never spawn a process', async () => {
    const backing = new Map(); const sub = makeSub(); const host = await openHost(backing, sub)
    try {
      const m = 'request gate'
      const initialStoreSize = hostDump(host)
      const cases = [
        ['text/plain body', { 'content-type': 'text/plain' }, { action: 'logout' }, 415],
        ['cross-site origin', { ...jsonHeaders, origin: 'https://evil.example' }, { action: 'logout' }, 403],
        ['wrong port origin', { ...jsonHeaders, origin: 'http://127.0.0.1:5601' }, { action: 'logout' }, 403],
        ['Origin: null without Sec-Fetch-Site', { ...jsonHeaders, origin: 'null' }, { action: 'logout' }, 403],
        ['comma-separated origin', { ...jsonHeaders, origin: `${ORIGIN}, https://evil.example` }, { action: 'logout' }, 403],
        ['userinfo in origin', { ...jsonHeaders, origin: 'http://user@127.0.0.1:5600' }, { action: 'logout' }, 403],
        ['path in origin', { ...jsonHeaders, origin: `${ORIGIN}/path` }, { action: 'logout' }, 403],
        ['malformed origin', { ...jsonHeaders, origin: 'not-a-url' }, { action: 'logout' }, 403],
        ['cross-site Sec-Fetch-Site with no Origin', { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, { action: 'logout' }, 403],
        ['malformed JSON', jsonHeaders, '{"action":"logout"', 400],
        ['JSON array', jsonHeaders, [], 400],
        ['unknown action with trailing space', jsonHeaders, { action: 'logout ' }, 400],
        ['uppercase action', jsonHeaders, { action: 'LOGOUT' }, 400],
      ]
      for (const [label, headers, body, status] of cases) {
        const res = await loginPost(host, body, headers)
        check(`${m}: ${label} → ${status} without side effects`, [res.status, res.headers?.['cache-control'], sub.calls.logouts.length, sub.calls.logins.length, hostDump(host)], [status, 'no-store', 0, 0, initialStoreSize])
      }
      // Older WebViews omit both Origin and Sec-Fetch-Site: logout still works.
      const legacy = loginPost(host, { action: 'logout' }, { 'content-type': 'application/json' })
      await waitFor(() => sub.logouts.length === 1, 'legacy logout spawn')
      sub.logouts[0].exit(0)
      const accepted = await legacy
      check('legacy WebView headers (no Origin / Sec-Fetch-Site) can logout', [accepted.status, accepted.json], [200, { ok: true, login: { state: 'idle', url: null, code: null, error: null } }])
      check('only the accepted logout spawned, and no opener exists', [sub.calls.logouts.length, sub.calls.openers.length], [1, 0])
      const getBy = await api(host, 'GET', 'tmeet-login', { headers: { origin: 'https://evil.example' } })
      check('GET login state stays a read-only 200 even with a foreign Origin', [getBy.status, getBy.json?.login?.state], [200, 'idle'])
    } finally { await host.dispose() }
  })

  await scenario('logout timeout is bounded and preserves a healthy last sync', async () => {
    const backing = new Map(); const sub = makeSub(); const host = await openHost(backing, sub, { [LOGOUT_TIMEOUT_ENV]: '130' })
    try {
      sub.setMeetingReply(() => ({ stdout: JSON.stringify({ meeting_info_list: [MEETING] }) }))
      const built = await api(host, 'POST', 'build', { body: { date: DAY } })
      const before = (await tmeetGet(host)).json
      check('setup: last sync is ok before timeout', [built.status, before?.tmeet?.last?.ok], [200, true])
      const beforeDump = hostDump(host)
      const startedAt = Date.now()
      const pending = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.logouts.length === 1, 'hung logout spawn')
      const lh = sub.logouts[0]
      let settled = null
      void pending.then((value) => { settled = value })
      await waitFor(() => settled !== null, 'logout timeout response', 2500)
      const elapsed = Date.now() - startedAt
      check('hung logout returns 502 timeout', [settled.status, settled.json], [502, { ok: false, code: 'timeout' }])
      check('the timeout is bounded by the configured 130ms', elapsed >= 90 && elapsed < 1500, true)
      check('timeout aborts the signal and terminates the CLI', [lh.request.signal.aborted, lh.terminateCalls >= 1], [true, true])
      check('timeout preserves the healthy last sync and writes nothing', [(await tmeetGet(host)).json, hostDump(host)], [before, beforeDump])
      check('timeout leaves the login snapshot idle with no leaked URL', (await loginGet(host)).json, { ok: true, login: { state: 'idle', url: null, code: null, error: null } })
      check('timeout response has no-store and no CLI text', [settled.headers?.['cache-control'], settled.body.includes('/stub/bin/tmeet')], ['no-store', false])
      // Missing binary is reported separately, without touching the healthy last sync.
      sub.setLogoutError(Object.assign(new Error('spawn tmeet ENOENT'), { code: 'ENOENT' }))
      const missing = await loginPost(host, { action: 'logout' })
      check('spawn ENOENT maps to 502 not-installed and preserves last', [missing.status, missing.json, (await tmeetGet(host)).json], [502, { ok: false, code: 'not-installed' }, before])
      check('a new login can start after a logout timeout', (await loginPost(host, { action: 'start' })).json?.login?.state, 'pending')
      check('no opener was ever spawned', sub.calls.openers.length, 0)
    } finally { await host.dispose() }
  })

  // 0.4.4: `tmeet auth logout` exits 1 with this exact stderr when the local
  // credential file is already gone. That condition is success (idempotent),
  // not a logout failure: the snapshot must become idle and the stale "last
  // success" marker must be replaced by the safe signed-out value.
  await scenario('already logged out CLI: logout over HTTP is idempotent', async () => {
    const backing = new Map(); const sub = makeSub(); const host = await openHost(backing, sub)
    try {
      sub.setMeetingReply(() => ({ stdout: JSON.stringify({ meeting_info_list: [MEETING] }) }))
      const built = await api(host, 'POST', 'build', { body: { date: DAY } })
      const before = (await tmeetGet(host)).json
      const beforeMeetings = (await world(host, DAY)).json?.report?.snapshot?.meetings
      const beforeDump = hostDump(host)
      check('setup: a healthy successful sync is stored before already-clear logout', [built.status, before?.tmeet?.last?.ok], [200, true])
      const pending = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.logouts.length === 1, 'already-clear logout spawn')
      const lh = sub.logouts[0]
      lh.stderr("Error: user config is empty, please use 'tmeet auth login'\n")
      lh.exit(1)
      const result = await pending
      check('already-clear CLI exit 1 is idempotent success: HTTP 200 idle', [result.status, result.json], [200, { ok: true, login: { state: 'idle', url: null, code: null, error: null } }])
      check('already-clear response leaks no CLI path/stderr and is no-store', [result.headers?.['cache-control'], result.body.includes('user config is empty'), result.body.includes('/stub/bin/tmeet')], ['no-store', false, false])
      check('already-clear logout really ran the auth logout argv', lh.request?.argv, ['/stub/bin/tmeet', 'auth', 'logout'])
      const after = (await tmeetGet(host)).json
      check('already-clear success rewrites only memory last to the safe signed-out value', [after?.tmeet?.last?.ok, after?.tmeet?.last?.code, after?.tmeet?.last?.error, typeof after?.tmeet?.last?.at], [false, 'not-logged-in', LOGOUT_ERROR, 'number'])
      check('already-clear logout leaves the store and report snapshot untouched', [hostDump(host), (await world(host, DAY)).json?.report?.snapshot?.meetings, beforeMeetings, hostDump(host).length > 0], [beforeDump, beforeMeetings, beforeMeetings, true])
      check('already-clear logout never spawns an opener', sub.calls.openers.length, 0)
    } finally { await host.dispose() }
  })

  // The already-clear carve-out must be narrow: any other CLI failure still
  // maps to the fixed 502 logout-failed response and preserves the healthy
  // last sync and report/store byte-for-byte.
  await scenario('logout still fails closed for unrelated CLI errors', async () => {
    const backing = new Map(); const sub = makeSub(); const host = await openHost(backing, sub)
    try {
      sub.setMeetingReply(() => ({ stdout: JSON.stringify({ meeting_info_list: [MEETING] }) }))
      const built = await api(host, 'POST', 'build', { body: { date: DAY } })
      const before = (await tmeetGet(host)).json
      const beforeDump = hostDump(host)
      check('setup: healthy last sync exists before the unrelated logout failure', [built.status, before?.tmeet?.last?.ok], [200, true])
      const pending = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.logouts.length === 1, 'unrelated logout failure spawn')
      const lh = sub.logouts[0]
      lh.stderr('Error: keychain is locked and the credential file cannot be removed\n')
      lh.exit(1)
      const result = await pending
      check('unrelated CLI error remains 502 logout-failed with a fixed safe body', [result.status, result.json, result.body.includes('keychain'), result.body.includes('/stub/bin/tmeet')], [502, { ok: false, code: 'logout-failed' }, false, false])
      check('unrelated failure preserves the healthy last sync and writes nothing', [(await tmeetGet(host)).json, hostDump(host)], [before, beforeDump])
      check('unrelated failure leaves the login snapshot idle and never opens anything', [(await loginGet(host)).json, sub.calls.openers.length], [{ ok: true, login: { state: 'idle', url: null, code: null, error: null } }, 0])
    } finally { await host.dispose() }
  })
}

async function clientTests() {
  console.log('client: independent embedded-auth + clear-authorization DOM matrix')
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const clone = (value) => JSON.parse(JSON.stringify(value))
  const AUTH = 'https://meeting.tencent.com/authorize?code=QA_LOGOUT_UI_ONCE'
  const AUTH2 = 'https://meeting.tencent.com/authorize?code=QA_LOGOUT_UI_REFRESH'
  const IDLE = { state: 'idle', url: null, code: null, error: null }
  const DONE = { state: 'done', url: null, code: null, error: null }
  const PENDING = (url = AUTH) => ({ state: 'pending', url, code: null, error: null })
  const FAILED = { state: 'failed', url: null, code: 'auth-failed', error: null }
  const CANCELLED = { state: 'cancelled', url: null, code: null, error: null }
  const LOGGED_OUT = { ok: false, code: 'not-logged-in', error: '', at: Date.now() }
  const LAST_OK = { ok: true, code: 'ok', error: '', at: Date.now(), count: 2 }
  const TXT = {
    pending: '用手机扫一扫下面的二维码，在手机上完成授权。',
    openFailed: '无法在面板内打开授权页',
    manual: '在右侧浏览器中打开授权页',
    cancelLogin: '取消登录',
    signIn: '登录腾讯会议',
    again: '重新登录',
    logout: '取消授权',
    working: '正在取消授权…',
    hint: '会清除本机保存的腾讯会议登录凭证（tmeet），不会撤销腾讯会议账号侧的授权。',
    logoutFailed: '取消授权没有成功，请稍后重试。',
    logoutDone: '已清除本机授权凭证。',
    signedOut: '未登录腾讯会议，请先登录。',
    lastOk: '上次同步成功 · 读取 2 场',
    pollFailed: '读取腾讯会议登录状态失败，请稍后重试。',
  }

  const cls = (node) => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
  const buttonList = (rows) => rows.filter((n) => n.type === 'button')
  const button = (rows, label) => buttonList(rows).find((n) => textOf(n).trim() === label)
  const byClass = (rows, name) => rows.find((n) => cls(n).includes(name))
  const textOf = (node) => {
    if (node === null || node === undefined) return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    return (node.text ?? '') + (node.children ?? []).map(textOf).join('')
  }
  const allText = (rows) => rows.map(textOf).join('')
  const hasText = (rows, needle) => allText(rows).includes(needle)
  const sleep4 = () => sleep(4)

  async function boot({
    tmeet = { enabled: true, last: { ...LAST_OK } },
    login = { ...DONE },
    startLogin = PENDING(),
    sidebarMode = 'async-ok',
  } = {}) {
    const server = {
      tmeet: clone(tmeet), login: clone(login), startLogin: clone(startLogin), queue: [],
      failLoginGet: false, failTmeet: false, logoutGate: null,
    }
    const calls = { gets: [], posts: [] }
    const open = { mode: sidebarMode, calls: [], deferred: [] }
    const timers = new Map()
    let timerSeq = 0
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })
    const sidebarRight = {
      openTab(kind, payload) {
        open.calls.push({ kind, payload })
        if (open.mode === 'throw') throw new Error('RAW_OPEN_THROW_SECRET')
        if (open.mode === 'reject') return Promise.reject(new Error('RAW_OPEN_REJECT_SECRET'))
        if (open.mode === 'async-defer') return new Promise((resolve, reject) => { open.deferred.push({ resolve, reject }) })
        if (open.mode === 'sync-ok') return undefined
        if (open.mode === 'sync-false') return false
        return Promise.resolve(undefined)
      },
    }
    const finishLogout = (kind) => {
      const gate = server.logoutGate
      if (!gate) throw new Error('logout QA: no logout request is in flight')
      server.logoutGate = null
      if (kind === 'ok') {
        server.login = clone(IDLE)
        server.tmeet = { ...server.tmeet, last: { ...LOGGED_OUT } }
        gate.resolve(reply(200, { ok: true, login: server.login }))
      } else if (kind === 'timeout') {
        gate.resolve(reply(502, { ok: false, code: 'timeout' }))
      } else {
        gate.resolve(reply(502, { ok: false, code: 'logout-failed' }))
      }
    }
    let loaded = null
    const sandbox = {
      window: { __ModuleLoader__: { load(spec) { loaded = spec } } },
      document: {
        baseURI: 'dsh-app://app/',
        createElement: (tag) => ({ tagName: tag, id: '', textContent: '' }),
        getElementById: () => null,
        head: { appendChild: () => {} },
      },
      setTimeout: (fn, ms, ...args) => { timerSeq += 1; timers.set(timerSeq, { fn, ms, args }); return timerSeq },
      clearTimeout: (id) => { timers.delete(id) },
      fetch: async (url, init = {}) => {
        const full = String(url)
        const rest = full.slice(full.indexOf('daily-report/api/') + 'daily-report/api/'.length)
        const path = rest.split('?')[0]
        const method = String(init.method ?? 'GET').toUpperCase()
        if (method === 'POST') {
          let body = null
          try { body = JSON.parse(init.body) } catch { /* keep null */ }
          calls.posts.push({ path, body, headers: init.headers })
          if (path === 'tmeet-login') {
            if (body?.action === 'start') {
              if (server.tmeet.enabled !== true) return reply(400, { ok: false, code: 'disabled' })
              server.login = clone(server.startLogin)
              return reply(200, { ok: true, login: server.login })
            }
            if (body?.action === 'cancel') {
              server.login = clone(CANCELLED)
              return reply(200, { ok: true, login: server.login })
            }
            if (body?.action === 'logout') {
              if (server.logoutGate !== null) return reply(409, { ok: false, code: 'logout-in-progress' })
              return new Promise((resolve) => { server.logoutGate = { resolve } })
            }
            return reply(400, { ok: false, code: 'bad-action' })
          }
          if (path === 'tmeet') {
            server.tmeet = { ...server.tmeet, enabled: body?.enabled === true }
            return reply(200, { ok: true, tmeet: server.tmeet })
          }
          if (path === 'build') return reply(200, { ok: true, report: { date: yesterdayKey(), markdown: '## QA unchanged' } })
          return reply(200, { ok: true })
        }
        calls.gets.push(path)
        if (path === 'tmeet-login') {
          if (server.failLoginGet) return reply(500, { ok: false, error: 'RAW LOGIN GET SECRET' })
          if (server.queue.length > 0) server.login = clone(server.queue.shift())
          return reply(200, { ok: true, login: server.login })
        }
        if (path === 'tmeet') {
          if (server.failTmeet) return reply(500, { ok: false, error: 'RAW TMEET GET SECRET' })
          return reply(200, { ok: true, tmeet: server.tmeet })
        }
        if (path === 'list') return reply(200, { ok: true, reports: [{ date: yesterdayKey(), status: 'ready', updatedAt: Date.now(), stats: { sessions: 1, turns: 2, filesChanged: 0, commits: 0 } }] })
        if (path === 'get') return reply(200, { ok: true, report: { date: yesterdayKey(), updatedAt: Date.now(), stats: { sessions: 1, turns: 2, filesChanged: 0, commits: 0 }, pushes: [], markdown: '## QA report unchanged' } })
        if (path === 'entries') return reply(200, { ok: true, entries: [] })
        if (path === 'targets') return reply(200, { ok: true, targets: [] })
        if (path === 'repos') return reply(200, { ok: true, repos: [] })
        if (path === 'config') return reply(200, { ok: true, config: { scheduleEnabled: false, scheduleTime: '09:00' } })
        return reply(200, { ok: true })
      },
      console, URL, JSON, Date, String, Number, Array, Object, Set, Promise, Math, AbortController,
    }
    const tab = (() => {
      sandbox.globalThis = sandbox
      vm.createContext(sandbox)
      vm.runInContext(source, sandbox)
      return loaded
    })()
    // The panel reads the locale active flag directly and resolves `t` itself.
    sandbox.__qa = { loaded }
    const cells = []
    let cursor = 0
    let pendingEffects = []
    const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
    const React = {
      createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children }, children }),
      useState(initial) {
        const i = cursor++
        if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial
        return [cells[i], (next) => { cells[i] = typeof next === 'function' ? next(cells[i]) : next }]
      },
      useRef(initial) {
        const i = cursor++
        if (!(i in cells)) cells[i] = { current: typeof initial === 'function' ? initial() : initial }
        return cells[i]
      },
      useMemo(fn, deps) {
        const i = cursor++
        const previous = cells[i]
        if (previous && same(previous.deps, deps)) return previous.value
        const value = fn()
        cells[i] = { deps: Array.isArray(deps) ? deps.slice() : undefined, value }
        return value
      },
      useCallback(fn, deps) {
        const i = cursor++
        const previous = cells[i]
        if (previous && same(previous.deps, deps)) return previous.fn
        cells[i] = { deps: Array.isArray(deps) ? deps.slice() : undefined, fn }
        return fn
      },
      useEffect(fn, deps) {
        const i = cursor++
        const previous = cells[i]
        if (previous && same(previous.deps, deps)) return
        const cell = { deps: Array.isArray(deps) ? deps.slice() : undefined, cleanup: undefined }
        cells[i] = cell
        pendingEffects.push(() => {
          if (previous && typeof previous.cleanup === 'function') previous.cleanup()
          const result = fn()
          if (typeof result === 'function') cell.cleanup = result
        })
      },
    }
    const registered = []
    const ctx = {
      effect(fn) { return fn() },
      locale: { active: 'zh', register: () => () => {} },
      slots: {
        inject: (_name, cb) => cb(),
        register: (spec, component) => { registered.push({ spec, component }); return () => {} },
      },
      get: (name) => (name === 'sidebarRight' && open.mode !== 'missing' ? sidebarRight : undefined),
      inject: (_deps, cb) => cb({ get: (name) => (name === 'sidebarRightTabs' ? { register: () => () => {} } : undefined) }),
    }
    sandbox.__qa.loaded.factory((name) => {
      if (name === 'react') return React
      throw new Error(`unexpected module: ${name}`)
    }).apply(ctx)
    const pane = registered.find((r) => r.spec.name === 'sidebar.right.pane.tab')
    if (!pane) throw new Error('logout QA: sidebar.right.pane.tab was not registered')
    const props = pane.spec.inject('qa-session')
    let rows = []
    const flatten = (node, out = []) => {
      if (node === null || node === undefined || typeof node === 'boolean') return out
      if (Array.isArray(node)) { for (const item of node) flatten(item, out); return out }
      if (typeof node === 'string' || typeof node === 'number') { out.push({ text: String(node) }); return out }
      if (typeof node.type === 'function') { flatten(node.type(node.props), out); return out }
      if (typeof node === 'object') {
        out.push(node)
        for (const child of node.children ?? []) flatten(child, out)
      }
      return out
    }
    const commit = () => {
      cursor = 0
      pendingEffects = []
      rows = flatten(pane.component(props))
      const queued = pendingEffects
      pendingEffects = []
      for (const run of queued) run()
    }
    const settle = async (rounds = 10) => {
      for (let i = 0; i < rounds; i += 1) { commit(); await sleep4() }
      commit()
      return rows
    }
    const clickTab = async (label) => {
      const node = buttonList(rows).find((n) => n.props?.role === 'tab' && textOf(n).trim().startsWith(label))
      if (!node) throw new Error(`logout QA: no tab ${label}`)
      node.props.onClick?.()
      rows = await settle(8)
      return rows
    }
    const openMeeting = async () => {
      rows = await settle(10)
      const settings = buttonList(rows).find((n) => n.props?.role === 'tab' && textOf(n).trim() === '设置')
      if (!settings) throw new Error('logout QA: settings tab missing')
      settings.props.onClick?.()
      rows = await settle(10)
      const meeting = buttonList(rows).find((n) => n.props?.role === 'tab' && textOf(n).trim().startsWith('会议'))
      if (!meeting) throw new Error('logout QA: meeting subtab missing')
      meeting.props.onClick?.()
      rows = await settle(12)
      return rows
    }
    const pollTimers = () => [...timers.entries()].filter(([, timer]) => timer.ms === 1000)
    const firePoll = async () => {
      const poll = pollTimers()
      if (poll.length !== 1) throw new Error(`logout QA: expected one 1s poll timer, got ${poll.length}`)
      const [id, timer] = poll[0]
      timers.delete(id)
      await timer.fn(...(timer.args ?? []))
      rows = await settle(10)
      return rows
    }
    const unmount = () => {
      for (const cell of cells) {
        if (cell && typeof cell.cleanup === 'function') { try { cell.cleanup() } catch { /* recorded by caller assertions elsewhere */ } }
      }
      timers.clear()
    }
    const loginPosts = () => calls.posts.filter((p) => p.path === 'tmeet-login')
    const logoutPosts = () => loginPosts().filter((p) => p.body?.action === 'logout')
    const getsOf = (name) => calls.gets.filter((p) => p === name).length
    const meetingView = async (options) => { rows = await openMeeting(); return rows }
    return {
      server, calls, open, timers, finishLogout, loginPosts, logoutPosts, getsOf,
      button: (label) => button(rows, label), allButtons: () => buttonList(rows),
      row: (name) => byClass(rows, name), link: () => rows.find((n) => n.type === 'a' && cls(n).includes('dsh-dr-loginlink')),
      qr: () => rows.find((n) => n.type === 'svg' && n.props?.['data-tmeet-qr'] === '1'),
      hasText: (needle) => hasText(rows, needle), text: () => allText(rows),
      settle, openMeeting, meetingView, firePoll, pollTimers, unmount, clickTab,
      get rows() { return rows },
    }
  }

  const yesterdayKey = () => {
    const d = new Date(Date.now() - 86400000)
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }

  // A. Pending is QR-first: nothing opens until the explicit manual button.
  //    The manual tab opens once, URL refresh only redraws the QR, pausing
  //    while away tears down the poll, and done stops everything.
  await scenario('UI: QR-first pending, manual browser open, refresh, pause and done', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE } })
    await app.openMeeting()
    check('UI idle signed-out: no auto tab, no clear-auth, sign-in offered', [app.open.calls.length, app.button(TXT.logout), app.button(TXT.signIn)?.props?.disabled, app.pollTimers().length], [0, undefined, false, 0])
    check('UI idle signed-out: no logout POST is ever sent on its own', app.logoutPosts().length, 0)
    app.button(TXT.signIn)?.props?.onClick?.()
    await app.settle(14)
    check('UI pending: QR-first with zero automatic browser open, state pending, one poll', [app.open.calls.length, app.qr() !== undefined, app.row('dsh-dr-login')?.props?.['data-login-state'], app.pollTimers().length], [0, true, 'pending', 1])
    check('UI pending: scan hint is shown, raw anchor is not, cancel is offered, clear-auth is hidden', [app.hasText(TXT.pending), app.link(), app.button(TXT.logout), app.button(TXT.cancelLogin) !== undefined, app.button(TXT.manual) !== undefined], [true, undefined, undefined, true, true])
    check('UI pending: clicks only post start once and never logout', [app.loginPosts().map((p) => p.body), app.calls.posts.length], [[{ action: 'start' }], 1])
    const hashBefore = app.qr()?.props?.['data-qr-url-hash']
    app.button(TXT.manual)?.props?.onClick?.()
    await app.settle(16)
    check('UI pending manual open: one browser call with the normalized https URL and the QR remains', [app.open.calls.length, app.open.calls[0]?.kind, app.open.calls[0]?.payload?.params?.url, app.qr() !== undefined, app.qr()?.props?.['data-qr-url-hash'], app.row('dsh-dr-login')?.props?.['data-login-state']], [1, 'browser', AUTH, true, hashBefore, 'pending'])

    app.server.login = PENDING(AUTH2)
    await app.firePoll()
    check('UI poll URL refresh: no second tab, QR hash redraws, original URL stays the only manual open, still pending', [app.open.calls.length, app.open.calls[0].payload.params.url, app.qr()?.props?.['data-qr-url-hash'] !== hashBefore, app.row('dsh-dr-login')?.props?.['data-login-state'], app.hasText(TXT.pending), app.pollTimers().length], [1, AUTH, true, 'pending', true, 1])
    await app.clickTab('定时')
    check('UI away from meeting pane: polling is torn down, no extra tab', [app.pollTimers().length, app.open.calls.length], [0, 1])
    await app.clickTab('会议')
    check('UI back on the same pending attempt: poll resumes, tab is not reopened', [app.pollTimers().length, app.open.calls.length, app.hasText(TXT.pending)], [1, 1, true])
    app.server.login = { ...DONE }
    await app.firePoll()
    check('UI done: chain stops, same single open, signed-in controls with clear-auth', [app.pollTimers().length, app.open.calls.length, app.row('dsh-dr-login')?.props?.['data-login-state'], app.button(TXT.again) !== undefined, app.button(TXT.logout) !== undefined, app.hasText(TXT.hint)], [0, 1, 'done', true, true, true])
    check('UI done: no automatic logout', app.logoutPosts().length, 0)
    app.unmount()
  })

  // B. The switch being off suppresses every sign-in/logout affordance and
  //    every automatic sidebar open, even if the host reports a pending URL.
  await scenario('UI: disabled tmeet hides and never opens', async () => {
    const app = await boot({ tmeet: { enabled: false, last: { ...LAST_OK } }, login: PENDING() })
    await app.openMeeting()
    check('UI disabled: no login region, no sign-in/cancel/clear-auth controls, no poll, no tab', [app.row('dsh-dr-login'), app.button(TXT.signIn), app.button(TXT.logout), app.button(TXT.cancelLogin), app.pollTimers().length, app.open.calls.length], [undefined, undefined, undefined, undefined, 0, 0])
    check('UI disabled: even before any render no logout POST exists', app.logoutPosts().length, 0)
    app.unmount()
  })

  // C. No sidebarRight API: QR-first stays pending; only the explicit manual
  //    button produces the safe https fallback. A refreshed URL redraws the QR,
  //    clears the stale fallback, never auto-retries, and the next manual click
  //    hands the new URL to the helper.
  await scenario('UI: missing sidebar gives safe manual fallback only on demand', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE }, sidebarMode: 'missing' })
    await app.openMeeting()
    app.button(TXT.signIn)?.props?.onClick?.()
    await app.settle(16)
    check('UI missing sidebar: QR pending, no auto open and no fallback before manual action', [app.hasText(TXT.pending), app.hasText(TXT.openFailed), app.link(), app.qr() !== undefined, app.button(TXT.manual) !== undefined, app.button(TXT.cancelLogin) !== undefined, app.open.calls.length, app.pollTimers().length], [true, false, undefined, true, true, true, 0, 1])
    const hashBefore = app.qr()?.props?.['data-qr-url-hash']
    app.button(TXT.manual)?.props?.onClick?.()
    await app.settle(16)
    const fallback = app.link()
    check('UI missing sidebar manual action: fallback sentence, safe anchor, QR + cancel + manual opener, no tab', [app.hasText(TXT.openFailed), app.hasText(TXT.pending), fallback?.props?.href, fallback?.props?.target, fallback?.props?.rel, app.qr() !== undefined, app.button(TXT.cancelLogin) !== undefined, app.button(TXT.manual) !== undefined, app.open.calls.length, app.pollTimers().length], [true, true, AUTH, '_blank', 'noopener noreferrer', true, true, true, 0, 1])
    app.server.login = PENDING(AUTH2)
    await app.firePoll()
    check('UI missing sidebar: URL refresh redraws QR, clears stale fallback, still no automatic open', [app.link(), app.open.calls.length, app.hasText(TXT.openFailed), app.hasText(TXT.pending), app.qr()?.props?.['data-qr-url-hash'] !== hashBefore, app.pollTimers().length], [undefined, 0, false, true, true, 1])
    app.open.mode = 'async-ok'
    app.button(TXT.manual)?.props?.onClick?.()
    await app.settle(16)
    check('UI manual opener retries with the refreshed URL and clears the fallback', [app.open.calls.length, app.open.calls[0]?.payload?.params?.url, app.hasText(TXT.pending), app.hasText(TXT.openFailed), app.link()], [1, AUTH2, true, false, undefined])
    app.server.login = { ...DONE }
    await app.firePoll()
    check('UI fallback path still polls through to done', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.pollTimers().length, app.open.calls.length], ['done', 0, 1])
    app.unmount()
  })

  // D. QR-first and explicit manual open: a late rejection from the deferred
  //    manual open of attempt #1 must not poison attempt #2, whose own manual
  //    open is still unresolved.
  await scenario('UI: late opener rejection cannot corrupt a newer attempt', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE }, sidebarMode: 'async-defer' })
    await app.openMeeting()
    app.button(TXT.signIn)?.props?.onClick?.()
    await app.settle(14)
    check('UI deferred opener #1: pending QR, nothing opens before the manual click', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.qr() !== undefined, app.open.calls.length, app.open.deferred.length], ['pending', true, 0, 0])
    app.button(TXT.manual)?.props?.onClick?.()
    await app.settle(12)
    check('UI deferred opener #1 after manual click: pending and parked', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.qr() !== undefined, app.open.calls.length, app.open.deferred.length], ['pending', true, 1, 1])
    app.server.login = { ...CANCELLED }
    await app.firePoll()
    check('UI cancelled after attempt #1: idle signed-out sign-in is back, no poll', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.button(TXT.signIn) !== undefined, app.pollTimers().length], ['cancelled', true, 0])
    app.server.startLogin = PENDING(AUTH2)
    app.button(TXT.signIn)?.props?.onClick?.()
    await app.settle(14)
    check('UI attempt #2 pending: new QR, still no automatic open', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.qr() !== undefined, app.open.calls.length, app.open.deferred.length], ['pending', true, 1, 1])
    app.button(TXT.manual)?.props?.onClick?.()
    await app.settle(12)
    check('UI attempt #2 after manual click: opens its own refreshed URL', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.open.calls.length, app.open.calls[1]?.payload?.params?.url, app.open.deferred.length], ['pending', 2, AUTH2, 2])
    app.open.deferred[0].reject(new Error('RAW_STALE_OPEN_REJECTION'))
    await app.settle(12)
    check('UI attempt #2: stale rejection from #1 is ignored (no fallback, still pending success)', [app.hasText(TXT.openFailed), app.link(), app.hasText(TXT.pending), app.row('dsh-dr-login')?.props?.['data-login-state']], [false, undefined, true, 'pending'])
    check('UI attempt #2: stale rejection text never reaches the DOM', allText(app.rows).includes('RAW_STALE_OPEN_REJECTION'), false)
    app.open.deferred[1].resolve(undefined)
    await app.settle(10)
    check('UI attempt #2 resolves its opener: remains pending without fallback', [app.hasText(TXT.pending), app.hasText(TXT.openFailed), app.link(), app.pollTimers().length], [true, false, undefined, 1])
    app.server.login = { ...DONE }
    await app.firePoll()
    check('UI attempt #2 still reaches done after the deferred resolves', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.pollTimers().length], ['done', 0])
    app.unmount()
  })

  // E. Visibility matrix of the destructive "clear authorization" action.
  await scenario('UI: clear-auth visibility matrix', async () => {
    const cases = [
      ['done', { ...DONE }, { ...LAST_OK }, true],
      ['healthy last with idle login', { ...IDLE }, { ...LAST_OK }, true],
      ['failed attempt with healthy last', { ...FAILED }, { ...LAST_OK }, true],
      ['cancelled attempt with healthy last', { ...CANCELLED }, { ...LAST_OK }, true],
      ['done even when last sync is signed-out', { ...DONE }, { ...LOGGED_OUT }, true],
      ['pending with healthy last', PENDING(), { ...LAST_OK }, false],
    ]
    for (const [label, login, last, expected] of cases) {
      const app = await boot({ tmeet: { enabled: true, last }, login })
      await app.openMeeting()
      check(`UI visibility: ${label} → clear-auth ${expected ? 'shown' : 'hidden'}`, [app.button(TXT.logout) !== undefined, app.hasText(TXT.hint), app.logoutPosts().length], [expected, expected, 0])
      app.unmount()
    }
  })

  // F. Successful logout: one click → one POST (no confirmation), busy state,
  //    one tmeet re-read, fixed success sentence, sign-in returns, no report write.
  await scenario('UI: logout success + in-flight guard', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LAST_OK } }, login: { ...DONE } })
    await app.openMeeting()
    check('UI done + healthy last: status, clear-auth and hint are all present', [app.hasText(TXT.lastOk), app.button(TXT.logout)?.props?.disabled, app.hasText(TXT.hint), app.logoutPosts().length], [true, false, true, 0])
    const tmeetGets = app.getsOf('tmeet')
    const reportGets = app.getsOf('get')
    app.button(TXT.logout)?.props?.onClick?.()
    await app.settle(5)
    check('UI logout click: exactly one POST {action:"logout"}, no confirm dialog', [app.logoutPosts().length, app.logoutPosts()[0]?.body, app.calls.posts.filter((p) => p.path === 'tmeet-login').length], [1, { action: 'logout' }, 1])
    check('UI logout in flight: busy label, disabled clear-auth, old label gone', [app.button(TXT.working)?.props?.disabled, app.button(TXT.logout), app.row('dsh-dr-login')?.props?.['data-login-state']], [true, undefined, 'done'])
    // The re-login control may not be disabled by the UI while logout runs; its
    // handler must still refuse a second sign-in. Click it exactly as rendered.
    const again = app.button(TXT.again)
    if (again && again.props?.disabled !== true) again.props?.onClick?.()
    const working = app.button(TXT.working)
    if (working && working.props?.disabled !== true) working.props?.onClick?.()
    await app.settle(5)
    check('UI logout in flight: extra clicks never duplicate logout or start a login', [app.logoutPosts().length, app.loginPosts().length, app.loginPosts().map((p) => p.body)], [1, 1, [{ action: 'logout' }]])
    app.finishLogout('ok')
    await app.settle(20)
    check('UI logout success: fixed toast only, no failure/secret text', [app.hasText(TXT.logoutDone), app.hasText(TXT.logoutFailed), app.hasText('RAW')], [true, false, false])
    check('UI logout success: re-reads tmeet exactly once and returns to sign-in', [app.getsOf('tmeet') - tmeetGets, app.row('dsh-dr-login')?.props?.['data-login-state'], app.button(TXT.signIn) !== undefined, app.button(TXT.logout), app.hasText(TXT.hint), app.hasText(TXT.signedOut)], [1, 'idle', true, undefined, false, true])
    check('UI logout success: earlier signed-in status is gone and no report/rebuild endpoint was touched', [app.hasText(TXT.lastOk), app.calls.posts.filter((p) => p.path === 'build').length, app.getsOf('get'), app.getsOf('tmeet-login')], [false, 0, reportGets, 1])
    app.unmount()
  })

  // G. Failed logout keeps the prior signed-in state and last sync, announces
  //    the failure, re-enables both controls and supports a clean retry.
  await scenario('UI: logout failure keeps state and retry succeeds', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LAST_OK } }, login: { ...DONE } })
    await app.openMeeting()
    const tmeetGets = app.getsOf('tmeet')
    app.button(TXT.logout)?.props?.onClick?.()
    await app.settle(5)
    app.finishLogout('fail')
    await app.settle(20)
    check('UI logout 502: fixed failure sentence, no success, no raw server text', [app.hasText(TXT.logoutFailed), app.hasText(TXT.logoutDone), app.hasText('RAW'), app.hasText('logout boom')], [true, false, false, false])
    check('UI logout 502: done state and healthy last sync remain, clear-auth + retry re-enabled', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.hasText(TXT.lastOk), app.button(TXT.logout)?.props?.disabled, app.button(TXT.again)?.props?.disabled, app.hasText(TXT.hint)], ['done', true, false, false, true])
    check('UI logout 502: failed logout does not reload or rewrite tmeet/report', [app.getsOf('tmeet') - tmeetGets, app.calls.posts.filter((p) => p.path === 'build').length, app.logoutPosts().length], [0, 0, 1])
    app.button(TXT.logout)?.props?.onClick?.()
    await app.settle(5)
    check('UI retry: a fresh click sends exactly one second logout POST', [app.logoutPosts().length, app.button(TXT.working)?.props?.disabled, app.button(TXT.logout)], [2, true, undefined])
    app.finishLogout('ok')
    await app.settle(20)
    check('UI retry success: done toast replaces failure toast, idle sign-in and one extra tmeet read', [app.hasText(TXT.logoutDone), app.hasText(TXT.logoutFailed), app.row('dsh-dr-login')?.props?.['data-login-state'], app.button(TXT.signIn) !== undefined, app.button(TXT.logout), app.getsOf('tmeet') - tmeetGets], [true, false, 'idle', true, undefined, 1])
    check('UI retry success: both logout bodies are identical action-only JSON', app.logoutPosts().map((p) => p.body), [{ action: 'logout' }, { action: 'logout' }])
    app.unmount()
  })

  // H. A successful host logout followed by a failed tmeet re-read must still
  //    announce the safe fixed result; it must not crash, retry the POST, or
  //    leak the raw reload error.
  await scenario('UI: logout success with tmeet re-read failure', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LAST_OK } }, login: { ...DONE } })
    await app.openMeeting()
    const tmeetGets = app.getsOf('tmeet')
    app.button(TXT.logout)?.props?.onClick?.()
    await app.settle(5)
    app.server.failTmeet = true
    app.finishLogout('ok')
    await app.settle(20)
    check('UI logout success + reload 500: still shows done toast, surfaces the existing load-error line, no extra POST', [app.hasText(TXT.logoutDone), app.hasText('RAW TMEET GET SECRET'), app.logoutPosts().length, app.getsOf('tmeet') - tmeetGets], [true, true, 1, 1])
    check('UI logout success + reload 500: login snapshot is idle and control did not stay disabled', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.button(TXT.working) === undefined], ['idle', true])
    app.unmount()
  })

  // I. English copy for the new destructive control and success sentence.
  await scenario('UI: English clear-authorization copy', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LAST_OK } }, login: { ...DONE } })
    await app.openMeeting()
    // Flip the dictionary via the ctx-owned flag on the same instance would
    // require remount; instead assert the bundled English keys directly.
    check('English copy: bundled client has logout button/hint/done and standard Remove authorization label', ['Remove authorization', 'Clears the Tencent Meeting sign-in credentials saved on this computer (tmeet)', 'Cleared the local authorization credentials.'].every((needle) => source.includes(needle)), true)
    app.unmount()
  })

  // J. 0.4.4: on startup the CLI can already be locally logged out while the
  //    last stored sync is still healthy, so the UI offers clear-auth from
  //    lastOk even though the login snapshot is idle. Clicking it must still
  //    succeed via the host's idempotent logout, announce the fixed success
  //    sentence, re-read tmeet once, and return to the signed-out login view.
  await scenario('UI: stale locally-cleared CLI on idle snapshot clears authorization cleanly', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LAST_OK } }, login: { ...IDLE } })
    await app.openMeeting()
    const tmeetGets = app.getsOf('tmeet')
    const reportGets = app.getsOf('get')
    check('UI already-cleared CLI: idle login + healthy last shows clear-auth (no sign-in yet), no auto POST', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.hasText(TXT.lastOk), app.button(TXT.logout) !== undefined, app.button(TXT.signIn), app.logoutPosts().length], ['idle', true, true, undefined, 0])
    app.button(TXT.logout)?.props?.onClick?.()
    await app.settle(5)
    check('UI already-cleared CLI: click sends exactly one action-only logout POST', [app.logoutPosts().length, app.logoutPosts()[0]?.body, app.calls.posts.filter((p) => p.path === 'tmeet-login').length, app.button(TXT.working)?.props?.disabled], [1, { action: 'logout' }, 1, true])
    app.finishLogout('ok')
    await app.settle(20)
    check('UI already-cleared CLI: fixed success toast only, never a failure/raw toast', [app.hasText(TXT.logoutDone), app.hasText(TXT.logoutFailed), app.hasText('RAW')], [true, false, false])
    check('UI already-cleared CLI: returns to signed-out login with no clear-auth button', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.button(TXT.signIn) !== undefined, app.button(TXT.logout), app.hasText(TXT.hint), app.hasText(TXT.signedOut), app.hasText(TXT.lastOk)], ['idle', true, undefined, false, true, false])
    check('UI already-cleared CLI: exactly one tmeet re-read and no report/rebuild write', [app.getsOf('tmeet') - tmeetGets, app.calls.posts.filter((p) => p.path === 'build').length, app.getsOf('get') - reportGets], [1, 0, 0])
    app.unmount()
  })

  // K. Same stale snapshot, but the host reports a real logout failure: fixed
  //    failure toast only, healthy last sync and the re-enabled clear-auth
  //    button remain, and a clean retry can still succeed.
  await scenario('UI: unrelated logout error on idle snapshot keeps the button and retry succeeds', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LAST_OK } }, login: { ...IDLE } })
    await app.openMeeting()
    const tmeetGets = app.getsOf('tmeet')
    app.button(TXT.logout)?.props?.onClick?.()
    await app.settle(5)
    app.finishLogout('fail')
    await app.settle(20)
    check('UI unrelated logout error: fixed failure toast only, no success or raw server text', [app.hasText(TXT.logoutFailed), app.hasText(TXT.logoutDone), app.hasText('RAW'), app.hasText('logout boom')], [true, false, false, false])
    check('UI unrelated logout error: idle state + healthy last stay, clear-auth re-enabled and visible', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.hasText(TXT.lastOk), app.button(TXT.logout)?.props?.disabled, app.button(TXT.logout) !== undefined, app.hasText(TXT.hint), app.button(TXT.signIn)], ['idle', true, false, true, true, undefined])
    check('UI unrelated logout error: no tmeet re-read, no report write, one POST only', [app.getsOf('tmeet') - tmeetGets, app.calls.posts.filter((p) => p.path === 'build').length, app.logoutPosts().length], [0, 0, 1])
    app.button(TXT.logout)?.props?.onClick?.()
    await app.settle(5)
    check('UI unrelated logout error: retry click sends one fresh logout POST and disables the button', [app.logoutPosts().length, app.button(TXT.working)?.props?.disabled, app.button(TXT.logout)], [2, true, undefined])
    app.finishLogout('ok')
    await app.settle(20)
    check('UI unrelated logout error: retry succeeds with done toast and idle sign-in', [app.hasText(TXT.logoutDone), app.hasText(TXT.logoutFailed), app.button(TXT.signIn) !== undefined, app.button(TXT.logout), app.row('dsh-dr-login')?.props?.['data-login-state']], [true, false, true, undefined, 'idle'])
    app.unmount()
  })
}

await hostScenarios()
if (!process.argv.includes('--host-only')) await clientTests()

console.log('')
check('no uncaught scenario errors', scenarioErrors, 0)
console.log(`${checks - failures}/${checks} checks passed`)
if (failures > 0) {
  console.log(`${failures} assertion(s) failed / ${checks} checks`)
  process.exitCode = 1
} else {
  console.log(`tmeet-logout: ${checks}/${checks} checks passed`)
}
