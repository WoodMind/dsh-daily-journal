/**
 * Independent QA contract tests for 0.4.1 (in-panel tmeet login).
 *
 * Host/API side: copies the plugin to a scratch directory, applies it against
 * a fake Host, captures the prefix route and drives the real handler with an
 * injected fake subprocess. No real `tmeet`, browser, network or user storage
 * is touched; every login/probe/logout/opener request is recorded verbatim.
 *
 * Client side lives at the bottom of this file: client.js is evaluated in a vm
 * against a tiny hooks implementation and a scripted fetch so the login block
 * can be driven through pending/done/failed/timeout/cancelled/disabled, both
 * locales, remount or refresh, timer disposal and retry.
 */
import { EventEmitter } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { spawnSync } from 'node:child_process'
import vm from 'node:vm'

import {
  DEFAULT_LOGOUT_TIMEOUT_MS,
  DEFAULT_LOGIN_TIMEOUT_MS,
  DEFAULT_POLL_DELAY_MS,
  DEFAULT_POLL_MS,
  DEFAULT_STATUS_INTERVAL_MS,
  DEFAULT_STATUS_TIMEOUT_MS,
  DEFAULT_URL_TIMEOUT_MS,
  findAuthorizeUrl,
  stripAnsi,
  LOGIN_TIMEOUT_ENV,
  URL_TIMEOUT_ENV,
  STATUS_INTERVAL_ENV,
  STATUS_TIMEOUT_ENV,
  POLL_ENV,
  POLL_DELAY_ENV,
  LOGOUT_TIMEOUT_ENV,
} from '../lib/tmeet-login.js'
import * as loginModule from '../lib/tmeet-login.js'

delete process.env.TMEET_BIN

const PLUGIN_SRC = fileURLToPath(new URL('..', import.meta.url))
const PROFILE = join(homedir(), '.dsh/profiles/desktop/node_modules')
const SCRATCH = mkdtempSync(join(tmpdir(), 'tmeet-login-'))
const PLUGIN_DIR = join(SCRATCH, 'plugin')
const STUB_EXE = '/stub/bin/tmeet'
const HOST = '127.0.0.1:5600'
const ORIGIN = `http://${HOST}`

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
let hostSeq = 0

let checks = 0
let failures = 0
let scenarioErrors = 0

function show(value) {
  let text
  try { text = JSON.stringify(value) } catch { text = String(value) }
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(predicate, label, timeout = 1500) {
  const until = Date.now() + timeout
  let last
  while (Date.now() < until) {
    last = await predicate()
    if (last) return last
    await sleep(5)
  }
  throw new Error(`timed out waiting for ${label} (last=${show(last)})`)
}

async function group(name, fn) {
  try {
    await fn()
  } catch (error) {
    scenarioErrors += 1
    failures += 1
    console.log(`FAIL [${name}] threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
}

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

function storageDump(backing) {
  return JSON.stringify([...backing.entries()].map(([name, map]) => [name, [...map.entries()]]))
}

// Serialize every persisted row of a host's private sqlite store. Since 0.6.0
// the plugin persists through `openStore` (sqlite), not the fake in-memory
// storageDomain, so the "secret never reaches storage" assertions must inspect
// the real store the plugin writes.
function hostStoreDump(host) {
  const store = host.store
  // A disposed host closes its store handle; the login-state privacy check then
  // degrades to logs-only (the store never persisted anything by design).
  if (store === undefined || host.storeClosed) return ''
  const out = {}
  for (const name of Object.keys(inspectDomain.tables)) {
    const handle = name === 'reports' ? store.table : store[name]
    out[name] = Object.fromEntries(handle.entries())
  }
  return JSON.stringify(out)
}

/**
 * Fake subprocess capability: opener lookalikes, `auth status` probes,
 * `auth logout` and the long-lived login process are routed by argv. Login
 * stdout/stderr are live byte buffers that `readFrom(offset)` reads
 * incrementally, mirroring the real provider.
 */
function makeSub() {
  const calls = { all: [], logins: [], logouts: [], probes: [], openers: [], resolve: [] }
  const loginHandles = []
  const logoutHandles = []
  const probeHandles = []
  const options = {
    executable: STUB_EXE,
    loginSpawnError: null,
    logoutSpawnError: null,
    statusReply: () => ({ exitCode: 1, stdout: 'Not logged in\n', stderr: '' }),
    terminateSettles: true,
  }
  const sub = {
    calls,
    loginHandles,
    logoutHandles,
    probeHandles,
    options,
    async resolveExecutable(name) {
      calls.resolve.push(name)
      return options.executable
    },
  }

  function makeLiveHandle(request) {
    let settled = false
    let resolveDone
    const done = new Promise((resolve) => { resolveDone = resolve })
    const buffers = { stdout: [], stderr: [] }
    const handle = new EventEmitter()
    const stream = (name) => ({
      readFrom(offset = 0) {
        const bytes = Buffer.concat(buffers[name])
        const start = Number.isFinite(offset) && offset > 0 ? Math.min(offset, bytes.length) : 0
        return { text: bytes.subarray(start).toString('utf8'), nextOffset: bytes.length, lossy: false }
      },
    })
    Object.assign(handle, {
      request,
      done,
      collected: { stdout: stream('stdout'), stderr: stream('stderr') },
      terminateCalls: 0,
      exited: false,
      exitCode: undefined,
      signal: undefined,
      terminate() {
        handle.terminateCalls += 1
        if (options.terminateSettles) handle.exit(null, 'SIGTERM')
      },
      async waitForExit() { await done; return true },
      writeStdout(text) { buffers.stdout.push(Buffer.from(String(text))) },
      writeStderr(text) { buffers.stderr.push(Buffer.from(String(text))) },
      exit(exitCode = 0, signal = null) {
        if (settled) return
        settled = true
        handle.exited = true
        handle.exitCode = exitCode
        handle.signal = signal
        resolveDone({ exitCode, signal })
      },
      stdoutText() { return Buffer.concat(buffers.stdout).toString('utf8') },
      stderrText() { return Buffer.concat(buffers.stderr).toString('utf8') },
    })
    return handle
  }

  sub.spawn = (request) => {
    calls.all.push(request)
    const argv = Array.isArray(request?.argv) ? request.argv : []
    if (argv[0] === 'open' || argv[0] === 'xdg-open' || argv[0] === 'cmd') {
      calls.openers.push(request)
      const handle = makeLiveHandle(request)
      handle.exit(0)
      return handle
    }
    if (argv[1] === 'auth' && argv[2] === 'status') {
      calls.probes.push(request)
      const reply = options.statusReply(request, calls.probes.length) ?? {}
      const handle = makeLiveHandle(request)
      if (reply.stdout) handle.writeStdout(reply.stdout)
      if (reply.stderr) handle.writeStderr(reply.stderr)
      probeHandles.push(handle)
      if (reply.hold !== true) handle.exit(typeof reply.exitCode === 'number' ? reply.exitCode : 0, reply.signal ?? null)
      return handle
    }
    if (argv[1] === 'auth' && argv[2] === 'login') {
      if (options.loginSpawnError) throw options.loginSpawnError
      const handle = makeLiveHandle(request)
      calls.logins.push(request)
      loginHandles.push(handle)
      return handle
    }
    if (argv[1] === 'auth' && argv[2] === 'logout') {
      if (options.logoutSpawnError) throw options.logoutSpawnError
      const handle = makeLiveHandle(request)
      calls.logouts.push(request)
      logoutHandles.push(handle)
      return handle
    }
    throw new Error(`unexpected subprocess argv: ${show(argv)}`)
  }
  return sub
}

const ENV_KEYS = [
  LOGIN_TIMEOUT_ENV, URL_TIMEOUT_ENV, STATUS_INTERVAL_ENV, STATUS_TIMEOUT_ENV, POLL_ENV, POLL_DELAY_ENV, LOGOUT_TIMEOUT_ENV,
]

function fastEnv(overrides = {}) {
  return {
    [LOGIN_TIMEOUT_ENV]: '5000',
    [URL_TIMEOUT_ENV]: '3000',
    [STATUS_INTERVAL_ENV]: '60000',
    [STATUS_TIMEOUT_ENV]: '300',
    [POLL_ENV]: '10',
    [POLL_DELAY_ENV]: '60',
    [LOGOUT_TIMEOUT_ENV]: '3000',
    ...overrides,
  }
}

/** Apply the plugin against a fake Host; optional env is visible during apply only. */
async function openHost(backing, sub, { env = {}, connection } = {}) {
  const saved = new Map()
  for (const key of ENV_KEYS) saved.set(key, process.env[key])
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = String(value)
  }
  const state = {
    routes: [], tools: [], effects: [], disposers: [], logs: [], domain: null,
  }
  const logger = {
    info(...args) { state.logs.push(['info', ...args].map(String).join(' ')) },
    warn(...args) { state.logs.push(['warn', ...args].map(String).join(' ')) },
    error(...args) { state.logs.push(['error', ...args].map(String).join(' ')) },
    debug(...args) { state.logs.push(['debug', ...args].map(String).join(' ')) },
  }
  const tools = { register(def) { state.tools.push(def); return () => {} } }
  const commands = { register() { return () => {} } }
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
    provide() {},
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
  const baseConnection = connection ?? { requestRejection() { return undefined } }
  const ctx = makeContext({
    subprocess: sub,
    sessionQuery,
    connection: baseConnection,
    storageDomain: {
      async open(spec) { state.domain = spec; return domain },
    },
  })
  // Point the plugin's openStore at a private sqlite database for this host
  // (the fake storageDomain above is never consulted since 0.6.0), then open
  // a second handle so scanSecrets can read the real persisted rows.
  const hostDb = join(STORE_DIR, `host-${hostSeq++}.db`)
  try {
    const prevDb = process.env.DSH_DAILY_REPORT_DB
    const prevJson = process.env.DSH_DAILY_REPORT_JSON
    process.env.DSH_DAILY_REPORT_DB = hostDb
    process.env.DSH_DAILY_REPORT_JSON = join(STORE_DIR, `host-${hostSeq}.json`)
    try {
      await plugin.apply(ctx, plugin.Config({ scheduleEnabled: false, pushEnabled: false, calendarEnabled: false }))
    } finally {
      if (prevDb === undefined) delete process.env.DSH_DAILY_REPORT_DB
      else process.env.DSH_DAILY_REPORT_DB = prevDb
      if (prevJson === undefined) delete process.env.DSH_DAILY_REPORT_JSON
      else process.env.DSH_DAILY_REPORT_JSON = prevJson
    }
  } finally {
    for (const key of ENV_KEYS) {
      if (saved.get(key) === undefined) delete process.env[key]
      else process.env[key] = saved.get(key)
    }
  }
  const store = openInspectStore({ path: hostDb, specs: inspectDomain.tables })
  const host = {
    state,
    store,
    storeClosed: false,
    disposed: false,
    async dispose() {
      if (host.disposed) return
      host.disposed = true
      for (const cleanup of state.disposers.splice(0).reverse()) {
        try { await cleanup() } catch { /* already torn down */ }
      }
      try { store.close() } catch { /* already closed */ }
      host.storeClosed = true
    },
  }
  return host
}

function apiRoute(host) {
  return host.state.routes.find((route) => route.path === '/daily-report/api')
}

/** Call the captured prefix route; returns status/headers/json/bodyConsumed. */
async function api(host, method, path, { body, headers = {}, raw = false } = {}) {
  const route = apiRoute(host)
  if (route === undefined) throw new Error('the daily-report api route was not registered')
  const merged = { host: HOST }
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) delete merged[key]
    else merged[key] = value
  }
  const req = { method, url: `/daily-report/api/${path}`, headers: merged }
  let bodyConsumed = false
  if (body !== undefined) {
    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(raw ? String(body) : JSON.stringify(body))
    req[Symbol.asyncIterator] = async function* () { bodyConsumed = true; yield bytes }
  }
  const response = { status: null, headers: null, body: '' }
  await route.handler(req, {
    writeHead(status, responseHeaders) { response.status = status; response.headers = responseHeaders },
    end(chunk) { response.body = String(chunk ?? '') },
  })
  try { response.json = JSON.parse(response.body) } catch { response.json = undefined }
  response.bodyConsumed = bodyConsumed
  return response
}

const JSON_HEADERS = { 'content-type': 'application/json', origin: ORIGIN }

async function loginGet(host) {
  return api(host, 'GET', 'tmeet-login')
}

async function loginPost(host, payload, headers = JSON_HEADERS) {
  return api(host, 'POST', 'tmeet-login', { body: payload, headers })
}

function cacheControl(res) {
  return res.headers?.['cache-control'] ?? res.headers?.['Cache-Control']
}

function checkNoStore(label, res) {
  check(`${label}: Cache-Control no-store`, cacheControl(res), 'no-store')
}

async function getLogin(host) {
  const res = await loginGet(host)
  return res.json?.login
}

function scanSecrets(host, secrets) {
  const logs = host.state.logs.join('\n')
  const stored = hostStoreDump(host)
  for (const [name, secret] of Object.entries(secrets)) {
    check(`no ${name} in logs`, !logs.includes(secret), true)
    check(`no ${name} in storage`, !stored.includes(secret), true)
  }
}

async function main() {
  // ------------------------------------------------------------- bootstrap ---
  console.log('tmeet-login: exported defaults and URL parser')
  check('default login timeout is 5 minutes', DEFAULT_LOGIN_TIMEOUT_MS, 300000)
  check('default URL timeout is 15s', DEFAULT_URL_TIMEOUT_MS, 15000)
  check('default status poll interval is 2s', DEFAULT_STATUS_INTERVAL_MS, 2000)
  check('default status probe timeout is 1.5s', DEFAULT_STATUS_TIMEOUT_MS, 1500)
  check('default stream poll is 40ms', DEFAULT_POLL_MS, 40)
  check('default unterminated-url quiet beat is 150ms', DEFAULT_POLL_DELAY_MS, 150)
  check('default logout timeout is 15s', DEFAULT_LOGOUT_TIMEOUT_MS, 15000)
  check('no browser-opener argv helper is exported any more', 'browserOpenerArgv' in loginModule, false)
  check('findAuthorizeUrl tolerates ANSI and extra spacing', findAuthorizeUrl('\u001b[36mAuthorize  URL : https://meeting.tencent.com/dm/pure?x=1\u001b[0m\n'), { url: 'https://meeting.tencent.com/dm/pure?x=1', terminated: true })
  check('findAuthorizeUrl joins a wrapped continuation', findAuthorizeUrl('authorize url: https://meeting.tencent.com/dm/pure-\n  rest?x=1\n'), { url: 'https://meeting.tencent.com/dm/pure-rest?x=1', terminated: true })

  // ----------------------------------------------------- idle, start, done ----
  await group('idle/start/done', async () => {
    console.log('tmeet-login: GET idle, start pending, URL, idempotent start, exit 0, done→start')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv() })
    try {
      let res = await loginGet(host)
      check('GET tmeet-login is 200', res.status, 200)
      check('GET tmeet-login idle shape', res.json, { ok: true, login: { state: 'idle', url: null, code: null, error: null } })
      checkNoStore('GET idle', res)
      check('GET does not spawn anything', sub.calls.all.length, 0)

      res = await loginPost(host, { action: 'cancel' })
      check('cancel while idle is 200 idempotent', [res.status, res.json], [200, { ok: true, login: { state: 'idle', url: null, code: null, error: null } }])
      check('cancel while idle spawns nothing', sub.calls.all.length, 0)

      res = await loginPost(host, { action: 'start' })
      check('POST start is 200 immediately pending', [res.status, res.json], [200, { ok: true, login: { state: 'pending', url: null, code: null, error: null } }])
      checkNoStore('POST start', res)
      check('start spawns the login CLI once', sub.calls.logins.length, 1)
      const spawn = sub.calls.logins[0]
      check('login argv is auth login --no-browser', spawn.argv, [STUB_EXE, 'auth', 'login', '--no-browser'])
      check('login stdin is ignored and streams are collected', { stdin: spawn.stdio?.stdin, out: typeof spawn.stdio?.stdout, err: typeof spawn.stdio?.stderr }, { stdin: 'ignore', out: 'object', err: 'object' })
      check('login cwd is home', spawn.cwd, homedir())
      check('login has a live abort signal', spawn.signal instanceof AbortSignal && spawn.signal.aborted === false, true)
      check('no opener or probe before a URL/interval', [sub.calls.openers.length, sub.calls.probes.length], [0, 0])
      check('GET while pending mirrors pending', await getLogin(host), { state: 'pending', url: null, code: null, error: null })

      const handle = sub.loginHandles[0]
      const authUrl = 'https://meeting.tencent.com/dm/AbC-123?x=1&y=2'
      handle.writeStdout('\u001b[36mnotice: hello\u001b[0m\nauthorize url: ' + authUrl + '\u001b[0m\n')
      await waitFor(async () => (await getLogin(host))?.url === authUrl, 'authorize URL in the pending snapshot')
      res = await loginGet(host)
      check('pending GET exposes the exact authorize URL', res.json, { ok: true, login: { state: 'pending', url: authUrl, code: null, error: null } })
      check('URL arrival never spawns a system browser opener', sub.calls.openers.length, 0)
      check('the only subprocess is the auth login CLI', [sub.calls.all.length, sub.calls.logins.length, sub.calls.openers.length, sub.calls.logouts.length], [1, 1, 0, 0])

      res = await loginPost(host, { action: 'start' })
      check('double start while pending is 200 with identical pending snapshot', [res.status, res.json], [200, { ok: true, login: { state: 'pending', url: authUrl, code: null, error: null } }])
      check('double start neither respawns nor opens a browser', [sub.calls.logins.length, sub.calls.openers.length, sub.calls.all.length], [1, 0, 1])
      scanSecrets(host, { 'authorize URL': authUrl })

      handle.exit(0)
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'done after exit 0')
      res = await loginGet(host)
      check('exit 0 becomes done, URL cleared immediately', res.json, { ok: true, login: { state: 'done', url: null, code: null, error: null } })
      check('natural exit is not treated as a cancel (no terminate)', handle.terminateCalls, 0)
      check('GET after done does not spawn', [sub.calls.logins.length, sub.calls.openers.length], [1, 0])
      scanSecrets(host, { 'authorize URL': authUrl })
      check('done state does not echo the URL', res.body.includes(authUrl), false)

      res = await loginPost(host, { action: 'cancel' })
      check('cancel while done is idempotent 200', [res.status, res.json], [200, { ok: true, login: { state: 'done', url: null, code: null, error: null } }])
      check('cancel while done does not spawn or terminate anything', [sub.calls.logins.length, handle.terminateCalls], [1, 0])

      res = await loginPost(host, { action: 'start' })
      check('done→start starts a fresh attempt', [res.status, res.json], [200, { ok: true, login: { state: 'pending', url: null, code: null, error: null } }])
      check('done→start spawns a second login process', [sub.calls.logins.length, sub.calls.openers.length], [2, 0])
      const secondUrl = 'https://meeting.tencent.com/dm/second-round?round=2'
      sub.loginHandles[1].writeStdout('authorize url: ' + secondUrl + '\n')
      await waitFor(async () => (await getLogin(host))?.url === secondUrl, 'second URL')
      check('the new round exposes its own URL and spawns no opener', [(await getLogin(host))?.url, sub.calls.openers.length], [secondUrl, 0])
      sub.loginHandles[1].exit(0)
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'second done')
      check('second round also clears its URL', await getLogin(host), { state: 'done', url: null, code: null, error: null })
    } finally {
      await host.dispose()
    }
  })

  // ------------------------------------- stderr / ANSI / wrapped URL forms ----
  await group('URL variants', async () => {
    console.log('tmeet-login: URL from stderr, ANSI, wrapped lines and split chunks')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv({ [POLL_DELAY_ENV]: '200' }) })
    try {
      let res = await loginPost(host, { action: 'start' })
      check('variant attempt 1 starts pending', res.json?.login?.state, 'pending')
      sub.loginHandles[0].writeStderr('warming up\n\u001b[33mauthorize url: https://meeting.tencent.com/dm/from-stderr?z=1\u001b[0m\n')
      await waitFor(async () => (await getLogin(host))?.url !== null, 'stderr URL')
      check('a URL printed only on stderr is captured', await getLogin(host), { state: 'pending', url: 'https://meeting.tencent.com/dm/from-stderr?z=1', code: null, error: null })
      res = await loginPost(host, { action: 'cancel' })
      check('cancel after stderr URL clears it', res.json, { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } })

      res = await loginPost(host, { action: 'start' })
      check('variant attempt 2 starts pending', res.json?.login?.state, 'pending')
      sub.loginHandles[1].writeStdout('authorize url:\n  https://meeting.tencent.com/dm/after-label\n')
      await waitFor(async () => (await getLogin(host))?.url !== null, 'label-wrapped URL')
      check('a URL wrapped onto the line after the label is captured', await getLogin(host), { state: 'pending', url: 'https://meeting.tencent.com/dm/after-label', code: null, error: null })
      await loginPost(host, { action: 'cancel' })

      res = await loginPost(host, { action: 'start' })
      check('variant attempt 3 starts pending', res.json?.login?.state, 'pending')
      sub.loginHandles[2].writeStdout('\u001b[32mauthorize url: https://meeting.tencent.com/dm/wrap-\u001b[0m\n  tail?x=1\n')
      await waitFor(async () => (await getLogin(host))?.url !== null, 'continuation URL')
      check('a URL split with ANSI + newline + indented fragment is joined', await getLogin(host), { state: 'pending', url: 'https://meeting.tencent.com/dm/wrap-tail?x=1', code: null, error: null })
      await loginPost(host, { action: 'cancel' })

      res = await loginPost(host, { action: 'start' })
      check('variant attempt 4 starts pending', res.json?.login?.state, 'pending')
      sub.loginHandles[3].writeStdout('authorize url: https://meeting.tencent.com/dm/chunk-')
      await sleep(40)
      sub.loginHandles[3].writeStdout('tail?x=1\n')
      await waitFor(async () => (await getLogin(host))?.url !== null, 'chunked URL')
      check('a URL arriving across chunks is not truncated', await getLogin(host), { state: 'pending', url: 'https://meeting.tencent.com/dm/chunk-tail?x=1', code: null, error: null })
      await loginPost(host, { action: 'cancel' })

      // No newline while the vendor CLI waits for the user: accept once quiet.
      res = await loginPost(host, { action: 'start' })
      check('variant attempt 5 starts pending', res.json?.login?.state, 'pending')
      sub.loginHandles[4].writeStdout('authorize url: https://meeting.tencent.com/dm/no-newline')
      let settledUrl = null
      try {
        await waitFor(async () => ((await getLogin(host))?.url ?? null), 'unterminated URL after quiet beat', 1200)
        settledUrl = (await getLogin(host)).url
      } catch { /* reported below */ }
      check('an unterminated URL on a still-running CLI is accepted after the quiet beat', settledUrl, 'https://meeting.tencent.com/dm/no-newline')
    } finally {
      await host.dispose()
    }
  })

  // --------------------------------------- no URL / invalid URL + retry --------
  await group('no-url and retry', async () => {
    console.log('tmeet-login: invalid scheme is ignored, no URL fails with no-url, retry starts new attempt')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv({ [URL_TIMEOUT_ENV]: '140' }) })
    try {
      let res = await loginPost(host, { action: 'start' })
      check('no-url attempt starts pending', res.json?.login?.state, 'pending')
      const h = sub.loginHandles[0]
      h.writeStdout('authorize url: http://insecure.example/not-https?token=BADTOKEN\n')
      h.writeStderr('authorize url: javascript:alert(1)\n')
      await sleep(40)
      res = await loginGet(host)
      check('non-https / javascript hints do not become a URL', res.json?.login, { state: 'pending', url: null, code: null, error: null })
      check('non-https / javascript hints never spawn an opener', sub.calls.openers.length, 0)
      await waitFor(async () => (await getLogin(host))?.state !== 'pending', 'no-url failure')
      res = await loginGet(host)
      check('missing valid URL times out as failed/no-url (not timeout)', res.json, { ok: true, login: { state: 'failed', url: null, code: 'no-url', error: null } })
      check('no-url terminates and aborts the login CLI', [h.terminateCalls >= 1, h.request.signal.aborted], [true, true])
      scanSecrets(host, { 'invalid URL token': 'BADTOKEN', 'insecure URL': 'http://insecure.example' })

      res = await loginPost(host, { action: 'start' })
      check('failed/no-url → start opens a new attempt', [res.status, res.json], [200, { ok: true, login: { state: 'pending', url: null, code: null, error: null } }])
      check('retry spawns a fresh login CLI', sub.calls.logins.length, 2)
      const h2 = sub.loginHandles[1]
      const secretStderr = 'DETAIL secret=/private/alice/token.json code=SECRET_STDERR_XYZ'
      const secretUrl = 'https://meeting.tencent.com/dm/failing?token=SECRET_TOKEN_XYZ'
      h2.writeStderr(secretStderr + '\n')
      h2.writeStdout('authorize url: ' + secretUrl + '\n')
      await waitFor(async () => (await getLogin(host))?.url === secretUrl, 'failing URL')
      h2.exit(1)
      await waitFor(async () => (await getLogin(host))?.state !== 'pending', 'auth-failed')
      res = await loginGet(host)
      check('non-zero exit is failed/auth-failed, URL cleared, error null', res.json, { ok: true, login: { state: 'failed', url: null, code: 'auth-failed', error: null } })
      check('non-zero exit does not terminate an already exited CLI', h2.terminateCalls, 0)
      scanSecrets(host, { 'failing authorize URL': secretUrl, 'raw stderr': 'SECRET_STDERR_XYZ', 'raw stderr path': '/private/alice/token.json' })
      check('failure response never leaks the stderr or URL', [res.body.includes('SECRET'), res.body.includes('alice'), res.body.includes(secretUrl)], [false, false, false])
      const pub = await api(host, 'GET', 'tmeet')
      check('tmeet settings payload carries no URL/stderr', [pub.body.includes('SECRET'), pub.body.includes(secretUrl)], [false, false])

      res = await loginPost(host, { action: 'start' })
      check('failed/auth-failed → start opens another attempt', [res.status, res.json?.login?.state], [200, 'pending'])
      check('retry after failed spawns login #3', sub.calls.logins.length, 3)
      sub.loginHandles[2].writeStdout('authorize url: https://meeting.tencent.com/dm/recovered\n')
      await waitFor(async () => (await getLogin(host))?.url === 'https://meeting.tencent.com/dm/recovered', 'recovered URL')
      check('the recovered URL never spawns an opener', sub.calls.openers.length, 0)
      sub.loginHandles[2].exit(0)
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'recovered done')
      check('retry can succeed after a failure', await getLogin(host), { state: 'done', url: null, code: null, error: null })
    } finally {
      await host.dispose()
    }
  })

  // ------------------------------------ auth status settles a hung CLI ---------
  await group('auth status', async () => {
    console.log('tmeet-login: hung login + auth status success -> done; done→start round does not probe')
    const backing = new Map()
    const sub = makeSub()
    sub.options.statusReply = () => ({ exitCode: 0, stdout: '\u001b[32mLogin successful.\u001b[0m\n', stderr: '' })
    const interval = 70
    const host = await openHost(backing, sub, { env: fastEnv({ [STATUS_INTERVAL_ENV]: String(interval), [STATUS_TIMEOUT_ENV]: '300' }) })
    try {
      let res = await loginPost(host, { action: 'start' })
      check('hung CLI attempt starts pending', res.json?.login?.state, 'pending')
      const authUrl = 'https://meeting.tencent.com/dm/status-probe?token=PROBE_URL_SECRET'
      const h = sub.loginHandles[0]
      h.writeStdout('authorize url: ' + authUrl + '\n')
      await waitFor(async () => (await getLogin(host))?.url === authUrl, 'probe attempt URL')
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'status-probe done')
      res = await loginGet(host)
      check('auth status "Login successful." ends as done with URL cleared', res.json, { ok: true, login: { state: 'done', url: null, code: null, error: null } })
      check('the login CLI was still hung and was terminated', [h.exited, h.signal, h.terminateCalls >= 1, h.request.signal.aborted], [true, 'SIGTERM', true, true])
      check('auth status probe used auth status, not login', sub.calls.probes.length >= 1 && sub.calls.probes[0].argv, [STUB_EXE, 'auth', 'status'])
      check('auth status probe carries its own abort signal', sub.calls.probes[0].signal instanceof AbortSignal && sub.calls.probes[0].signal.aborted === true, true)
      scanSecrets(host, { 'authorize URL': authUrl, 'URL token': 'PROBE_URL_SECRET' })

      const probesBefore = sub.calls.probes.length
      res = await loginPost(host, { action: 'start' })
      check('done→start is a new pending attempt', [res.status, res.json?.login], [200, { state: 'pending', url: null, code: null, error: null }])
      check('new attempt spawns login #2', sub.calls.logins.length, 2)
      await sleep(interval * 3 + 80)
      res = await loginGet(host)
      check('done→start round is not settled by auth status polling', res.json?.login?.state, 'pending')
      check('done→start round never spawned an auth status probe', sub.calls.probes.length, probesBefore)
      const h2 = sub.loginHandles[1]
      const authUrl2 = 'https://meeting.tencent.com/dm/second-status-round'
      h2.writeStdout('authorize url: ' + authUrl2 + '\n')
      await waitFor(async () => (await getLogin(host))?.url === authUrl2, 'second round URL')
      h2.exit(0)
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'second round done')
      check('second round only settles on exit 0', await getLogin(host), { state: 'done', url: null, code: null, error: null })
    } finally {
      await host.dispose()
    }
  })

  // ----------------------------------------- double start, cancel, late exit ---
  // ------------------------- auth status evidence and probe serialisation ----
  await group('auth status evidence', async () => {
    console.log('tmeet-login: auth status needs stdout success; negative/error output is ignored; probes never overlap')
    const backing = new Map()
    const sub = makeSub()
    const replies = [
      { hold: true, exitCode: 1, stdout: '', stderr: '' },
      { hold: true, exitCode: 0, stdout: 'Not logged in.\n', stderr: 'Login successful.\n' },
      { hold: true, exitCode: 1, stdout: 'Login successful.\n', stderr: '' },
      { hold: true, exitCode: 0, stdout: 'Login failed.\n', stderr: '' },
      { hold: true, exitCode: 0, stdout: '\u001b[32mLogin successful.\u001b[0m\n', stderr: '' },
    ]
    sub.options.statusReply = (request, index) => replies[index - 1]
    const interval = 60
    const host = await openHost(backing, sub, { env: fastEnv({ [STATUS_INTERVAL_ENV]: String(interval), [STATUS_TIMEOUT_ENV]: '260' }) })
    try {
      let res = await loginPost(host, { action: 'start' })
      check('evidence attempt starts pending', res.json?.login?.state, 'pending')
      const h = sub.loginHandles[0]
      const authUrl = 'https://meeting.tencent.com/dm/status-evidence?token=STATUS_EVIDENCE_SECRET'
      h.writeStdout('authorize url: ' + authUrl + '\n')
      await waitFor(() => sub.calls.probes.length >= 1, 'first held status probe')
      const first = sub.probeHandles[0]
      check('first probe is a collected auth status child with its own live signal', [first.request.argv, first.request.signal instanceof AbortSignal && first.request.signal.aborted === false, typeof first.collected?.stdout?.readFrom], [[STUB_EXE, 'auth', 'status'], true, 'function'])
      await sleep(interval * 2 + 20)
      check('a held status probe blocks re-entry across later intervals', sub.calls.probes.length, 1)
      check('the login stays pending while its first probe is still running', (await getLogin(host)).state, 'pending')
      await waitFor(() => first.exited === true, 'first probe status timeout')
      check('a timed-out probe is aborted and terminated by its own controller', [first.request.signal.aborted, first.terminateCalls >= 1, first.signal], [true, true, 'SIGTERM'])
      await waitFor(() => sub.calls.probes.length >= 2, 'second status probe')
      const second = sub.probeHandles[1]
      check('second probe output carries stderr success text but no stdout success', [second.stdoutText().trim(), second.stderrText().trim()], ['Not logged in.', 'Login successful.'])
      second.exit(0)
      await waitFor(() => sub.calls.probes.length >= 3, 'third status probe')
      check('exit 0 with stderr success text only is not enough', [second.exitCode, (await getLogin(host)).state], [0, 'pending'])
      const third = sub.probeHandles[2]
      check('third probe carries stdout success text', third.stdoutText().trim(), 'Login successful.')
      third.exit(1)
      await waitFor(() => sub.calls.probes.length >= 4, 'fourth status probe')
      check('a non-zero exit with stdout success text is not enough', [third.exitCode, (await getLogin(host)).state], [1, 'pending'])
      const fourth = sub.probeHandles[3]
      check('fourth probe carries a negative status line', fourth.stdoutText().trim(), 'Login failed.')
      fourth.exit(0)
      await waitFor(() => sub.calls.probes.length >= 5, 'fifth status probe')
      check('clean exit with a negative status line is not enough', [fourth.exitCode, (await getLogin(host)).state], [0, 'pending'])
      const fifth = sub.probeHandles[4]
      fifth.exit(0)
      res = await waitFor(async () => { const r = await loginGet(host); return r.json?.login?.state === 'done' ? r : null }, 'positive status probe')
      check('only exit 0 + stdout /login successful./ ends the attempt', res.json, { ok: true, login: { state: 'done', url: null, code: null, error: null } })
      check('no extra probe was spawned after the positive answer', sub.calls.probes.length, 5)
      check('the hung CLI is terminated when the positive probe wins', [h.exited, h.terminateCalls >= 1, h.signal], [true, true, 'SIGTERM'])
      scanSecrets(host, { 'evidence URL': authUrl, 'evidence URL token': 'STATUS_EVIDENCE_SECRET' })
    } finally {
      await host.dispose()
    }
  })

  await group('in-flight probe cleanup', async () => {
    console.log('tmeet-login: cancel and dispose abort/terminate an in-flight probe and stop the probe chain')
    for (const action of ['cancel', 'dispose']) {
      const backing = new Map()
      const sub = makeSub()
      sub.options.statusReply = () => ({ hold: true, exitCode: 1, stdout: '', stderr: '' })
      const interval = 40
      const host = await openHost(backing, sub, { env: fastEnv({ [STATUS_INTERVAL_ENV]: String(interval), [STATUS_TIMEOUT_ENV]: '5000' }) })
      try {
        let res = await loginPost(host, { action: 'start' })
        check(`${action}: attempt starts pending`, res.json?.login?.state, 'pending')
        sub.loginHandles[0].writeStdout('authorize url: https://meeting.tencent.com/dm/probe-' + action + '\n')
        await waitFor(() => sub.calls.probes.length >= 1, `${action} probe start`)
        const probe = sub.probeHandles[0]
        if (action === 'cancel') {
          res = await loginPost(host, { action: 'cancel' })
          check('cancel during a probe returns cancelled and clears the URL', res.json, { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } })
        } else {
          await host.dispose()
        }
        check(`${action}: the in-flight probe is aborted, terminated and settled`, [probe.request.signal.aborted, probe.terminateCalls >= 1, probe.exited, probe.signal], [true, true, true, 'SIGTERM'])
        await sleep(interval * 3 + 30)
        check(`${action}: no replacement probe is spawned afterwards`, sub.calls.probes.length, 1)
      } finally {
        await host.dispose()
      }
    }
  })

  await group('cancel and stale attempts', async () => {
    console.log('tmeet-login: double start/cancel idempotence, cancel→relogin, stale old exit ignored')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv() })
    try {
      let res = await loginPost(host, { action: 'start' })
      check('cancel scenario starts pending', res.json?.login?.state, 'pending')
      let h = sub.loginHandles[0]
      const u1 = 'https://meeting.tencent.com/dm/cancel-me?token=CANCEL_SECRET'
      h.writeStdout('authorize url: ' + u1 + '\n')
      await waitFor(async () => (await getLogin(host))?.url === u1, 'cancel URL')

      res = await loginPost(host, { action: 'cancel' })
      check('cancel pending → 200 cancelled with URL cleared', [res.status, res.json], [200, { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } }])
      checkNoStore('POST cancel', res)
      check('cancel aborts and terminates the CLI once', [h.request.signal.aborted, h.terminateCalls, h.signal], [true, 1, 'SIGTERM'])
      scanSecrets(host, { 'cancelled URL': u1, 'cancelled token': 'CANCEL_SECRET' })
      res = await loginPost(host, { action: 'cancel' })
      check('cancel again is idempotent and does not terminate twice', [res.status, res.json?.login?.state, h.terminateCalls], [200, 'cancelled', 1])
      await sleep(25)
      check('late provider exit does not overwrite cancelled', await getLogin(host), { state: 'cancelled', url: null, code: null, error: null })

      res = await loginPost(host, { action: 'start' })
      check('cancel → start opens a fresh attempt', [res.status, res.json?.login], [200, { state: 'pending', url: null, code: null, error: null }])
      check('relogin spawns login #2', sub.calls.logins.length, 2)
      h = sub.loginHandles[1]
      const u2 = 'https://meeting.tencent.com/dm/relogin'
      h.writeStdout('authorize url: ' + u2 + '\n')
      await waitFor(async () => (await getLogin(host))?.url === u2, 'relogin URL')
      check('relogin captures the URL without spawning an opener', [(await getLogin(host)).url, sub.calls.openers.length], [u2, 0])
      res = await loginPost(host, { action: 'start' })
      check('double start after relogin is idempotent', [res.json?.login?.url, sub.calls.logins.length], [u2, 2])
      h.exit(0)
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'relogin done')
      check('relogin finishes done', await getLogin(host), { state: 'done', url: null, code: null, error: null })
    } finally {
      await host.dispose()
    }
  })

  await group('stale exit from old attempt', async () => {
    console.log('tmeet-login: a late exit from an old attempt is ignored after a new start')
    const backing = new Map()
    const sub = makeSub()
    sub.options.terminateSettles = false
    const host = await openHost(backing, sub, { env: fastEnv() })
    try {
      let res = await loginPost(host, { action: 'start' })
      check('stale scenario starts attempt A', res.json?.login?.state, 'pending')
      const a = sub.loginHandles[0]
      a.writeStdout('authorize url: https://meeting.tencent.com/dm/stale-a\n')
      await waitFor(async () => (await getLogin(host))?.url === 'https://meeting.tencent.com/dm/stale-a', 'A URL')
      res = await loginPost(host, { action: 'cancel' })
      check('A cancels even though its done is still pending', res.json?.login?.state, 'cancelled')
      check('A terminate requested without settling', [a.terminateCalls >= 1, a.request.signal.aborted, a.exited], [true, true, false])

      res = await loginPost(host, { action: 'start' })
      check('B starts while A has not exited', [res.status, res.json?.login], [200, { state: 'pending', url: null, code: null, error: null }])
      check('B spawned as login #2', sub.calls.logins.length, 2)
      a.exit(0)
      await sleep(40)
      check('A late exit 0 neither marks done nor kills B', await getLogin(host), { state: 'pending', url: null, code: null, error: null })
      check('A late exit did not respawn anything', sub.calls.logins.length, 2)
      const b = sub.loginHandles[1]
      const ub = 'https://meeting.tencent.com/dm/stale-b'
      b.writeStdout('authorize url: ' + ub + '\n')
      await waitFor(async () => (await getLogin(host))?.url === ub, 'B URL')
      b.exit(0)
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'B done')
      check('B own exit 0 still settles done', await getLogin(host), { state: 'done', url: null, code: null, error: null })
      check('B was not terminated on natural exit', b.terminateCalls, 0)
    } finally {
      await host.dispose()
    }
  })

  // ----------------------------------------- disabled switch + switch off ------
  await group('disabled', async () => {
    console.log('tmeet-login: switch off refuses start with 400 disabled and cancels a pending attempt')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv() })
    try {
      let res = await api(host, 'POST', 'tmeet', { body: { enabled: false } })
      check('tmeet can be switched off', [res.status, res.json?.tmeet?.enabled], [200, false])
      res = await loginPost(host, { action: 'start' })
      check('start while tmeet is off is 400 {ok:false,code:"disabled"}', [res.status, res.json], [400, { ok: false, code: 'disabled' }])
      checkNoStore('POST start disabled', res)
      check('disabled start spawns nothing and leaves login idle', [sub.calls.all.length, await getLogin(host)], [0, { state: 'idle', url: null, code: null, error: null }])

      await api(host, 'POST', 'tmeet', { body: { enabled: true } })
      res = await loginPost(host, { action: 'start' })
      check('after re-enabling, start is allowed', [res.status, res.json?.login?.state], [200, 'pending'])
      const h = sub.loginHandles[0]
      const u = 'https://meeting.tencent.com/dm/switch-off?token=SWITCH_SECRET'
      h.writeStdout('authorize url: ' + u + '\n')
      await waitFor(async () => (await getLogin(host))?.url === u, 'switch-off URL')
      res = await api(host, 'POST', 'tmeet', { body: { enabled: false } })
      check('switching tmeet off while pending succeeds', [res.status, res.json?.tmeet?.enabled], [200, false])
      check('switching tmeet off cancels and clears the pending login', await getLogin(host), { state: 'cancelled', url: null, code: null, error: null })
      check('switch-off cancel aborts/terminates the CLI', [h.request.signal.aborted, h.terminateCalls >= 1], [true, true])
      res = await loginPost(host, { action: 'start' })
      check('disabled start keeps cancelled state and spawns nothing', [res.status, res.json, sub.calls.logins.length], [400, { ok: false, code: 'disabled' }, 1])
      res = await loginPost(host, { action: 'cancel' })
      check('cancel is still 200 idempotent while tmeet is off', [res.status, res.json?.login?.state], [200, 'cancelled'])
      scanSecrets(host, { 'switch-off URL': u, 'switch-off token': 'SWITCH_SECRET' })

      await api(host, 'POST', 'tmeet', { body: { enabled: true } })
      res = await loginPost(host, { action: 'start' })
      check('re-enabling allows a new attempt after cancellation', [res.status, res.json?.login?.state, sub.calls.logins.length], [200, 'pending', 2])
      sub.loginHandles[1].exit(0)
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'post-reenable done')
    } finally {
      await host.dispose()
    }
  })

  // ---------------------------------------------- timeout (total 5min) --------
  await group('total timeout', async () => {
    console.log('tmeet-login: injected total timeout kills the CLI, clears the URL, allows retry')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv({ [LOGIN_TIMEOUT_ENV]: '160', [URL_TIMEOUT_ENV]: '3000' }) })
    try {
      let res = await loginPost(host, { action: 'start' })
      const h = sub.loginHandles[0]
      const u = 'https://meeting.tencent.com/dm/total-timeout?token=TIMEOUT_SECRET'
      h.writeStdout('authorize url: ' + u + '\n')
      await waitFor(async () => (await getLogin(host))?.url === u, 'timeout URL')
      await waitFor(async () => (await getLogin(host))?.state !== 'pending', 'total timeout')
      res = await loginGet(host)
      check('total timeout is state timeout, code timeout, url null, error null', res.json, { ok: true, login: { state: 'timeout', url: null, code: 'timeout', error: null } })
      check('timeout aborts and terminates the login CLI', [h.request.signal.aborted, h.terminateCalls >= 1, h.signal], [true, true, 'SIGTERM'])
      scanSecrets(host, { 'timed-out URL': u, 'timed-out token': 'TIMEOUT_SECRET' })

      res = await loginPost(host, { action: 'start' })
      check('timeout → start opens a new attempt', [res.status, res.json?.login], [200, { state: 'pending', url: null, code: null, error: null }])
      check('retry after timeout spawns login #2', sub.calls.logins.length, 2)
      sub.loginHandles[1].exit(0)
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'timeout retry done')
      check('retry after timeout can succeed', await getLogin(host), { state: 'done', url: null, code: null, error: null })
    } finally {
      await host.dispose()
    }
  })

  // ------------------------------------------------ spawn error mapping -------
  await group('spawn errors', async () => {
    console.log('tmeet-login: spawn ENOENT → not-installed, generic spawn error → spawn-failed')
    {
      const backing = new Map()
      const sub = makeSub()
      const enoent = Object.assign(new Error('spawn tmeet ENOENT'), { code: 'ENOENT' })
      sub.options.loginSpawnError = enoent
      const host = await openHost(backing, sub, { env: fastEnv() })
      try {
        const res = await loginPost(host, { action: 'start' })
        check('spawn ENOENT → failed/not-installed in its response', [res.status, res.json], [200, { ok: true, login: { state: 'failed', url: null, code: 'not-installed', error: null } }])
        check('spawn ENOENT keeps the localized path safe (no path in error)', res.body.includes(STUB_EXE), false)
        check('spawn ENOENT never opens a browser', sub.calls.openers.length, 0)
        check('spawn ENOENT snapshot is stable', await getLogin(host), { state: 'failed', url: null, code: 'not-installed', error: null })
      } finally {
        await host.dispose()
      }
    }
    {
      const backing = new Map()
      const sub = makeSub()
      sub.options.loginSpawnError = new Error('spawn exploded: secret boot detail')
      const host = await openHost(backing, sub, { env: fastEnv() })
      try {
        const res = await loginPost(host, { action: 'start' })
        check('generic spawn error → failed/spawn-failed', [res.status, res.json], [200, { ok: true, login: { state: 'failed', url: null, code: 'spawn-failed', error: null } }])
        check('generic spawn error text never leaks', res.body.includes('secret boot detail') || res.body.includes('spawn exploded'), false)
      } finally {
        await host.dispose()
      }
    }
  })

  // ------------------------------------------- dispose / abort cleanup --------
  await group('dispose', async () => {
    console.log('tmeet-login: plugin dispose aborts and terminates a pending login, clears URL, leaves no timers')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv({ [STATUS_INTERVAL_ENV]: '40' }) })
    let h
    try {
      let res = await loginPost(host, { action: 'start' })
      h = sub.loginHandles[0]
      const u = 'https://meeting.tencent.com/dm/dispose-me?token=DISPOSE_SECRET'
      h.writeStdout('authorize url: ' + u + '\n')
      await waitFor(async () => (await getLogin(host))?.url === u, 'dispose URL')
      check('the pending URL spawned no opener before dispose', sub.calls.openers.length, 0)
      await host.dispose()
      check('dispose aborts and terminates the login CLI', [h.request.signal.aborted, h.terminateCalls >= 1, h.signal], [true, true, 'SIGTERM'])
      res = await loginGet(host)
      check('disposed manager snapshot is cancelled with URL cleared', res.json, { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } })
      res = await loginPost(host, { action: 'start' })
      check('start after dispose stays cancelled and spawns nothing', [res.json?.login, sub.calls.logins.length], [{ state: 'cancelled', url: null, code: null, error: null }, 1])
      const probesAtDispose = sub.calls.probes.length
      await sleep(180)
      check('no probes/opener/login occur after dispose', [sub.calls.probes.length, sub.calls.logins.length, sub.calls.openers.length], [probesAtDispose, 1, 0])
      scanSecrets(host, { 'dispose URL': u, 'dispose token': 'DISPOSE_SECRET' })
    } finally {
      await host.dispose()
    }
  })

  // ------------------------------------- request rejection before body --------
  await group('connection rejection', async () => {
    console.log('tmeet-login: requestRejection runs before body parsing and returns 403')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv(), connection: { requestRejection: () => ({ status: 403, reason: 'test rejection' }) } })
    try {
      let res = await api(host, 'POST', 'tmeet-login', { body: '{not json', raw: true, headers: JSON_HEADERS })
      check('rejected malformed POST is 403', res.status, 403)
      check('rejected POST never reads the request body', res.bodyConsumed, false)
      checkNoStore('rejected POST', res)
      res = await loginGet(host)
      check('rejected GET is also 403', res.status, 403)
      checkNoStore('rejected GET', res)
      check('rejection spawns nothing', sub.calls.all.length, 0)
    } finally {
      await host.dispose()
    }
  })

  // -------------------------------- content-type / origin / body validation ---
  await group('validation and origin', async () => {
    console.log('tmeet-login: content-type, same-origin, body validation and state preservation')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv() })
    try {
      let res = await loginPost(host, { action: 'start' }, { 'content-type': 'application/json; charset=utf-8', origin: ORIGIN })
      check('application/json; charset=utf-8 with same-host Origin is accepted', [res.status, res.json?.login?.state], [200, 'pending'])
      check('accepted start spawns exactly one login CLI', sub.calls.logins.length, 1)
      const h = sub.loginHandles[0]
      const u = 'https://meeting.tencent.com/dm/validation-pending?token=VALIDATION_SECRET'
      h.writeStdout('authorize url: ' + u + '\n')
      await waitFor(async () => (await getLogin(host))?.url === u, 'validation URL')
      const pending = { state: 'pending', url: u, code: null, error: null }
      const assertUnchanged = async (label) => {
        check(`${label}: pending snapshot and spawn count unchanged`, [await getLogin(host), sub.calls.logins.length, h.terminateCalls], [pending, 1, 0])
      }

      res = await api(host, 'POST', 'tmeet-login', { body: { action: 'start' }, headers: { origin: ORIGIN } })
      check('missing Content-Type is rejected 415', res.status, 415)
      checkNoStore('415 missing content-type', res)
      check('missing Content-Type is rejected before reading the body', res.bodyConsumed, false)
      await assertUnchanged('missing Content-Type')

      res = await api(host, 'POST', 'tmeet-login', { body: { action: 'start' }, headers: { 'content-type': 'text/plain', origin: ORIGIN } })
      check('text/plain is rejected 415', [res.status, res.bodyConsumed], [415, false])
      await assertUnchanged('text/plain start')

      res = await api(host, 'POST', 'tmeet-login', { body: { action: 'cancel' }, headers: { 'content-type': 'text/plain', origin: ORIGIN } })
      check('text/plain cancel is rejected 415 without cancelling', [res.status, res.bodyConsumed], [415, false])
      await assertUnchanged('text/plain cancel')

      const rejected = [
        ['cross-origin Origin http://evil.example', { 'content-type': 'application/json', origin: 'http://evil.example' }],
        ['different-port Origin', { 'content-type': 'application/json', origin: 'http://127.0.0.1:5601' }],
        ['scheme mismatch https for an http host', { 'content-type': 'application/json', origin: 'https://127.0.0.1:5600' }],
        ['suffix-domain Origin http://127.0.0.1.evil.example:5600', { 'content-type': 'application/json', origin: 'http://127.0.0.1.evil.example:5600' }],
        ['Origin carrying userinfo', { 'content-type': 'application/json', origin: 'http://user:pass@127.0.0.1:5600' }],
        ['multi-value Origin header', { 'content-type': 'application/json', origin: 'http://127.0.0.1:5600, http://evil.example' }],
        ['space-separated multi-value Origin header', { 'content-type': 'application/json', origin: 'http://127.0.0.1:5600 http://evil.example' }],
        ['same host with an Origin path', { 'content-type': 'application/json', origin: 'http://127.0.0.1:5600/evil' }],
        ['explicit Sec-Fetch-Site cross-site with matching Origin', { 'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'cross-site' }],
        ['missing Origin with explicit Sec-Fetch-Site cross-site', { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }],
        ['prefixed Origin trick', { 'content-type': 'application/json', origin: 'http://127.0.0.1:5600.evil.example' }],
        ['malformed non-URL Origin', { 'content-type': 'application/json', origin: 'not a url' }],
      ]
      for (const [label, headers] of rejected) {
        res = await loginPost(host, { action: 'cancel' }, headers)
        check(`${label} is rejected 403 without reading body`, [res.status, res.bodyConsumed], [403, false])
        checkNoStore(label, res)
        await assertUnchanged(label)
      }

      const accepted = [
        ['matching Origin only', { 'content-type': 'application/json', origin: ORIGIN }],
        ['Origin null + Sec-Fetch-Site same-origin', { 'content-type': 'application/json', origin: 'null', 'sec-fetch-site': 'same-origin' }],
        ['missing Origin + Sec-Fetch-Site same-origin', { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }],
      ]
      for (const [label, headers] of accepted) {
        res = await loginPost(host, { action: 'start' }, headers)
        check(`${label} is accepted and idempotent while pending`, [res.status, res.json?.login], [200, pending])
        await assertUnchanged(label)
      }

      const malformed = [
        ['malformed JSON', '{', true],
        ['empty body', '', true],
        ['array body', '["start"]', false],
        ['null body', 'null', false],
        ['string body', '"start"', false],
        ['number body', '42', false],
        ['missing action', '{}', false],
        ['unknown action', '{"action":"stop"}', false],
        ['boolean action', '{"action":true}', false],
        ['numeric action', '{"action":1}', false],
      ]
      for (const [label, rawBody, raw] of malformed) {
        res = await api(host, 'POST', 'tmeet-login', { body: rawBody, raw, headers: JSON_HEADERS })
        check(`${label} is rejected 400 and reads the body`, [res.status, res.bodyConsumed], [400, true])
        checkNoStore(`400 ${label}`, res)
        await assertUnchanged(label)
      }

      res = await loginPost(host, { action: 'cancel' })
      check('valid cancel ends the pending attempt', [res.status, res.json], [200, { ok: true, login: { state: 'cancelled', url: null, code: null, error: null } }])
      check('valid cancel terminates once', h.terminateCalls >= 1, true)
      scanSecrets(host, { 'validation URL': u, 'validation token': 'VALIDATION_SECRET' })
    } finally {
      await host.dispose()
    }
  })

  // -------------------------------------------------------------- logout ------
  await group('logout', async () => {
    console.log('tmeet-login: auth logout, pending cancel, single-flight, in-flight guard, failure mapping')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv() })
    try {
      const idle = { state: 'idle', url: null, code: null, error: null }
      const publicTmeet = async () => (await api(host, 'GET', 'tmeet')).json?.tmeet
      let res = await loginGet(host)
      check('logout: idle before any logout', res.json, { ok: true, login: idle })

      const idleLogout = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 1, 'idle logout CLI')
      const lh1 = sub.logoutHandles[0]
      check('logout: CLI argv is auth logout with collected streams, home cwd and a live signal', {
        argv: lh1.request.argv, cwd: lh1.request.cwd, stdin: lh1.request.stdio?.stdin,
        out: lh1.request.stdio?.stdout?.maxBytes, err: lh1.request.stdio?.stderr?.maxBytes,
        graceMs: lh1.request.graceMs, live: lh1.request.signal instanceof AbortSignal && !lh1.request.signal.aborted,
      }, { argv: [STUB_EXE, 'auth', 'logout'], cwd: homedir(), stdin: 'ignore', out: 8192, err: 8192, graceMs: 2000, live: true })
      check('logout: in-flight snapshot keeps the state at entry (idle) and spawns nothing else', [await getLogin(host), sub.calls.logins.length, sub.calls.openers.length], [idle, 0, 0])

      res = await loginPost(host, { action: 'start' })
      check('logout: start during an in-flight logout is 409 logout-in-progress', [res.status, res.json], [409, { ok: false, code: 'logout-in-progress' }])
      checkNoStore('409 logout-in-progress', res)
      check('logout: the rejected start changed nothing', [await getLogin(host), sub.calls.logins.length, sub.calls.logouts.length], [idle, 0, 1])

      res = await loginPost(host, { action: 'cancel' })
      check('logout: cancel during logout is a no-op 200 returning the unchanged snapshot', [res.status, res.json, lh1.terminateCalls], [200, { ok: true, login: idle }, 0])

      lh1.writeStdout('logout output SECRET_LOGOUT_OUT\n')
      lh1.writeStderr('raw path /private/alice/token SECRET_LOGOUT_ERR\n')
      lh1.exit(0)
      res = await idleLogout
      check('logout: exit 0 from idle is 200 with the idle snapshot', [res.status, res.json], [200, { ok: true, login: idle }])
      checkNoStore('POST logout success', res)
      check('logout: success body never echoes CLI output or paths', [res.body.includes('SECRET_LOGOUT'), res.body.includes('/private/alice')], [false, false])
      let tmeet = await publicTmeet()
      check('logout: success writes in-memory last=not-logged-in', {
        enabled: tmeet?.enabled, ok: tmeet?.last?.ok, code: tmeet?.last?.code, error: tmeet?.last?.error, at: Number.isFinite(tmeet?.last?.at),
      }, { enabled: true, ok: false, code: 'not-logged-in', error: 'tmeet 未登录，请在「设置 → 会议」登录', at: true })
      check('logout: success never persists the state', JSON.stringify([...backing.entries()].map(([name, table]) => [name, [...table.entries()]])).includes('not-logged-in'), false)
      check('logout: a natural exit is not terminated', lh1.terminateCalls, 0)

      res = await loginPost(host, { action: 'start' })
      check('logout: start after success opens a fresh pending attempt', [res.status, res.json], [200, { ok: true, login: { state: 'pending', url: null, code: null, error: null } }])
      check('logout: that start spawned only a login CLI', [sub.calls.logins.length, sub.calls.logouts.length, sub.calls.openers.length], [1, 1, 0])
      const h1 = sub.loginHandles[0]
      const u1 = 'https://meeting.tencent.com/dm/logout-pending?token=LOGOUT_PENDING_SECRET'
      h1.writeStdout('authorize url: ' + u1 + '\n')
      await waitFor(async () => (await getLogin(host))?.url === u1, 'pending URL before logout')
      const pendingLogout = loginPost(host, { action: 'logout' })
      await waitFor(async () => (await getLogin(host))?.state === 'cancelled', 'pending cancelled by logout')
      await waitFor(() => sub.calls.logouts.length === 2, 'logout CLI after cancelling pending')
      const lh2 = sub.logoutHandles[1]
      check('logout: entering from pending first cancels it (kill, abort, URL cleared)', [h1.terminateCalls >= 1, h1.request.signal.aborted, await getLogin(host)], [true, true, { state: 'cancelled', url: null, code: null, error: null }])
      check('logout: the cancelling logout runs one auth logout CLI and spawned no opener', [lh2.request.argv, sub.calls.logouts.length, sub.calls.openers.length], [[STUB_EXE, 'auth', 'logout'], 2, 0])
      check('logout: in-flight snapshot while cancelling login is cancelled (no new state value)', await getLogin(host), { state: 'cancelled', url: null, code: null, error: null })

      res = await loginPost(host, { action: 'start' })
      check('logout: start during the pending→logout is 409', [res.status, res.json], [409, { ok: false, code: 'logout-in-progress' }])
      lh2.writeStderr('fatal: token=SECRET_PENDING_LOGOUT\n')
      lh2.exit(0)
      res = await pendingLogout
      check('logout: pending→logout success returns 200 idle', [res.status, res.json], [200, { ok: true, login: idle }])
      check('logout: pending→logout body never leaks raw stderr', res.body.includes('SECRET_PENDING_LOGOUT'), false)
      check('logout: the cancelled login attempt is idle once logout succeeds', await getLogin(host), idle)
      check('logout: login #1 was terminated exactly once by the cancel path', [h1.terminateCalls, sub.calls.logins.length], [1, 1])

      const lastBeforeFail = await publicTmeet()
      const failFromIdle = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 3, 'failing logout CLI')
      const lh3 = sub.logoutHandles[2]
      lh3.writeStderr('FATAL stderr secret=FAIL_LOGOUT_SECRET path=/private/alice\n')
      lh3.exit(1)
      res = await failFromIdle
      check('logout: non-zero exit is 502 with only the fixed safe code', [res.status, res.json, res.body.includes('FAIL_LOGOUT_SECRET'), res.body.includes('/private/alice')], [502, { ok: false, code: 'logout-failed' }, false, false])
      checkNoStore('502 logout-failed', res)
      check('logout: failure keeps the in-memory last untouched', await publicTmeet(), lastBeforeFail)
      check('logout: failure from idle leaves the login snapshot idle', await getLogin(host), idle)

      res = await loginPost(host, { action: 'start' })
      check('logout: start after a failed logout works', [res.status, res.json?.login?.state], [200, 'pending'])
      const h2 = sub.loginHandles[1]
      h2.exit(0)
      await waitFor(async () => (await getLogin(host))?.state === 'done', 'done before failing logout')
      check('logout: start after failure was login #2 and no opener ran', [sub.calls.logins.length, sub.calls.openers.length], [2, 0])
      const doneState = { state: 'done', url: null, code: null, error: null }
      const failFromDone = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 4, 'logout CLI from done')
      sub.logoutHandles[3].exit(1)
      res = await failFromDone
      check('logout: failure from done keeps the done snapshot and returns 502', [res.status, res.json, await getLogin(host)], [502, { ok: false, code: 'logout-failed' }, doneState])
      check('logout: failed logout did not rewrite the not-logged-in timestamp', (await publicTmeet())?.last?.at, lastBeforeFail?.last?.at)

      const first = loginPost(host, { action: 'logout' })
      const second = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 5, 'single-flight logout CLI')
      const lh4 = sub.logoutHandles[4]
      await sleep(50)
      check('logout: two concurrent logout requests share one CLI run', [sub.calls.logouts.length, sub.calls.openers.length], [5, 0])
      check('logout: in-flight snapshot keeps done while the shared logout runs', await getLogin(host), doneState)
      lh4.exit(0)
      const [r1, r2] = await Promise.all([first, second])
      check('logout: both concurrent requests get the same 200 idle result', [r1.status, r1.json, r2.status, r2.json], [200, { ok: true, login: idle }, 200, { ok: true, login: idle }])
      const afterShared = await publicTmeet()
      check('logout: shared success writes not-logged-in', [afterShared?.last?.code, typeof afterShared?.last?.at], ['not-logged-in', 'number'])

      sub.options.logoutSpawnError = Object.assign(new Error('spawn tmeet ENOENT'), { code: 'ENOENT' })
      res = await loginPost(host, { action: 'logout' })
      check('logout: spawn ENOENT is 502 not-installed and leaks no path', [res.status, res.json, res.body.includes(STUB_EXE)], [502, { ok: false, code: 'not-installed' }, false])
      checkNoStore('502 logout not-installed', res)
      sub.options.logoutSpawnError = new Error('spawn exploded: secret boot detail')
      res = await loginPost(host, { action: 'logout' })
      check('logout: generic spawn error is 502 logout-failed and leaks no text', [res.status, res.json, res.body.includes('secret boot detail')], [502, { ok: false, code: 'logout-failed' }, false])
      sub.options.logoutSpawnError = null
      check('logout: spawn failures preserve last and idle snapshot', [(await publicTmeet())?.last?.code, await getLogin(host)], ['not-logged-in', idle])

      await api(host, 'POST', 'tmeet', { body: { enabled: false } })
      const disabledLogout = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 6, 'logout CLI while switch disabled')
      sub.logoutHandles[5].exit(0)
      res = await disabledLogout
      check('logout: logout still works while the meeting switch is off', [res.status, res.json], [200, { ok: true, login: idle }])
      check('logout: no system opener was ever spawned by the backend', sub.calls.openers.length, 0)
      scanSecrets(host, { 'pending logout token': 'SECRET_PENDING_LOGOUT', 'fail logout secret': 'FAIL_LOGOUT_SECRET', 'logout out': 'SECRET_LOGOUT_OUT' })
    } finally {
      await host.dispose()
    }
  })

  // ------------------------------------------------------- logout timeout -----
  await group('logout timeout', async () => {
    console.log('tmeet-login: a hung auth logout is terminated at the configured deadline')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv({ [LOGOUT_TIMEOUT_ENV]: '140' }) })
    try {
      const started = Date.now()
      const pending = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 1, 'hung logout CLI')
      const lh = sub.logoutHandles[0]
      let settled = null
      pending.then((value) => { settled = value })
      await waitFor(() => settled !== null, 'logout timeout response', 3000)
      let res = settled
      const elapsed = Date.now() - started
      check('logout: a hung CLI resolves as 502 timeout', [res.status, res.json], [502, { ok: false, code: 'timeout' }])
      check('logout: timeout is bounded by the configured deadline', elapsed >= 100 && elapsed < 1500, true)
      checkNoStore('502 logout timeout', res)
      check('logout: timeout aborts the signal and terminates the CLI', [lh.request.signal.aborted, lh.terminateCalls >= 1], [true, true])
      check('logout: timeout leaves the snapshot idle and preserves last', [await getLogin(host), (await api(host, 'GET', 'tmeet')).json?.tmeet?.last, sub.calls.logins.length], [{ state: 'idle', url: null, code: null, error: null }, null, 0])
      res = await loginPost(host, { action: 'start' })
      check('logout: a new login can start after a logout timeout', [res.status, res.json?.login?.state], [200, 'pending'])
      check('logout: logout timeout never spawns an opener', sub.calls.openers.length, 0)
    } finally {
      await host.dispose()
    }
  })

  // ---------------------------------------- logout when already empty ------
  await group('logout already empty', async () => {
    console.log('tmeet-login: exit 1 "nothing to clear" is an idempotent success; other failures stay 502')
    const backing = new Map()
    const sub = makeSub()
    const host = await openHost(backing, sub, { env: fastEnv() })
    try {
      const idle = { state: 'idle', url: null, code: null, error: null }
      const publicTmeet = async () => (await api(host, 'GET', 'tmeet')).json?.tmeet
      const persisted = () => JSON.stringify([...backing.entries()].map(([name, table]) => [name, [...table.entries()]]))
      check('empty-logout: idle before anything ran', await getLogin(host), idle)

      // 0.4.4 real-world regression: no stored credential, CLI exits 1 with this stderr.
      let res = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 1, 'logout CLI (real empty-config stderr)')
      let lh = sub.logoutHandles[0]
      lh.writeStderr("Error: user config is empty, please use 'tmeet auth login'\n")
      lh.exit(1)
      res = await res
      check('empty-logout: exit 1 + real "user config is empty" stderr is 200 with idle snapshot', [res.status, res.json], [200, { ok: true, login: idle }])
      checkNoStore('200 idempotent logout', res)
      check('empty-logout: body never echoes the CLI message and a natural exit is not terminated', [res.body.includes('user config'), res.body.includes('tmeet auth login'), lh.terminateCalls], [false, false, 0])
      check('empty-logout: snapshot is idle and in-memory last becomes not-logged-in', [await getLogin(host), (await publicTmeet())?.last?.code], [idle, 'not-logged-in'])
      check('empty-logout: success never persists last', persisted().includes('not-logged-in'), false)

      // stdout variant, wrapped in ANSI color and mixed case.
      res = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 2, 'logout CLI (ANSI stdout)')
      lh = sub.logoutHandles[1]
      lh.writeStdout('\u001b[36mNot logged in. Please use \'tmeet auth login\' to authenticate.\u001b[0m\r\n')
      lh.exit(1)
      res = await res
      check('empty-logout: ANSI stdout "Not logged in" on exit 1 is also 200 idle', [res.status, res.json, res.body.includes('Not logged in'), res.body.includes('\u001b')], [200, { ok: true, login: idle }, false, false])

      // Pending login is still cancelled first; the idempotent exit then settles it idle.
      res = await loginPost(host, { action: 'start' })
      check('empty-logout: start after idempotent successes opens one pending attempt', [res.status, res.json?.login?.state, sub.calls.logins.length], [200, 'pending', 1])
      const ph = sub.loginHandles[0]
      const authUrl = 'https://meeting.tencent.com/dm/already-empty-pending?token=EMPTY_PENDING_SECRET'
      ph.writeStdout('authorize url: ' + authUrl + '\n')
      await waitFor(async () => (await getLogin(host))?.url === authUrl, 'pending URL before empty logout')
      const pendingLogout = loginPost(host, { action: 'logout' })
      await waitFor(async () => (await getLogin(host))?.state === 'cancelled', 'pending cancelled before empty logout')
      await waitFor(() => sub.calls.logouts.length === 3, 'logout CLI from pending')
      lh = sub.logoutHandles[2]
      lh.writeStderr("\u001b[33mError: user config is empty, please use 'tmeet auth login'\u001b[0m\n")
      lh.exit(1)
      res = await pendingLogout
      check('empty-logout: pending→logout with ANSI stderr exit 1 cancels login and returns 200 idle', [res.status, res.json, ph.terminateCalls >= 1, ph.request.signal.aborted], [200, { ok: true, login: idle }, true, true])
      check('empty-logout: idempotent response never leaks the pending URL or raw message', [res.body.includes('EMPTY_PENDING_SECRET'), res.body.includes('user config')], [false, false])

      // Unrelated non-zero exits must stay failures.
      const failStderr = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 4, 'logout CLI (unrelated stderr)')
      lh = sub.logoutHandles[3]
      const lastBeforeFail = await publicTmeet()
      lh.writeStderr('Error: request failed with status 500 token=LOGOUT_EMPTY_SECRET path=/private/qa\n')
      lh.exit(1)
      res = await failStderr
      check('empty-logout: unrelated exit 1 stderr stays 502 logout-failed', [res.status, res.json, res.body.includes('LOGOUT_EMPTY_SECRET'), res.body.includes('/private/qa')], [502, { ok: false, code: 'logout-failed' }, false, false])
      checkNoStore('502 logout-failed (unrelated)', res)
      check('empty-logout: unrelated failure preserves last and leaves snapshot idle', [await publicTmeet(), await getLogin(host)], [lastBeforeFail, idle])
      check('empty-logout: raw failure output is never persisted', persisted().includes('LOGOUT_EMPTY_SECRET'), false)

      // Same friendly message, but exit code 2 is not the observed "no credentials" outcome.
      const failExit2 = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 5, 'logout CLI (exit 2 with empty-config stderr)')
      lh = sub.logoutHandles[4]
      lh.writeStderr("\u001b[31mError: user config is empty, please use 'tmeet auth login'\u001b[0m\n")
      lh.exit(2)
      res = await failExit2
      check('empty-logout: exit 2 with the same empty-config stderr stays 502 logout-failed', [res.status, res.json, res.body.includes('user config'), res.body.includes('\u001b')], [502, { ok: false, code: 'logout-failed' }, false, false])
      checkNoStore('502 logout-failed (exit 2)', res)
      check('empty-logout: exit 2 failure preserves last and leaves snapshot idle', [await publicTmeet(), await getLogin(host)], [lastBeforeFail, idle])

      const failEmpty = loginPost(host, { action: 'logout' })
      await waitFor(() => sub.calls.logouts.length === 6, 'logout CLI (bare exit 1)')
      lh = sub.logoutHandles[5]
      lh.exit(1)
      res = await failEmpty
      check('empty-logout: exit 1 with no output is not treated as success', [res.status, res.json], [502, { ok: false, code: 'logout-failed' }])
      check('empty-logout: bare exit 1 also preserves last', await publicTmeet(), lastBeforeFail)
    } finally {
      await host.dispose()
    }
  })

  // --------------------------------------------------------- client side ------
  await clientTests()

  console.log('')
  check('no uncaught scenario errors', scenarioErrors, 0)
  console.log(`${checks - failures}/${checks} checks passed`)
  if (failures > 0) {
    console.log(`${failures} assertion(s) failed / ${checks} checks`)
    process.exitCode = 1
  } else {
    console.log(`tmeet-login: ${checks}/${checks} checks passed`)
  }
}

/**
 * Independent client-side sign-in matrix. This harness deliberately does not
 * share helpers with test/client.mjs: it evaluates the shipped client in a
 * private vm, drives real DOM props/click handlers, and manually fires only
 * the 1s sign-in poll timer. It focuses on state transitions the host tests
 * cannot see: stale poll answers, error recovery, pane switches and unmount.
 */
async function clientTests() {
  console.log('client: independent sign-in DOM / poll / cleanup matrix')
  const clientSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const AUTH = 'https://meeting.tencent.com/authorize?code=QA_ONLY_ONE_TIME_TICKET'
  const LOGGED_OUT = { ok: false, code: 'not-logged-in', error: 'RAW-LAST-ERROR-NOT-FOR-UI', at: 1700000000000 }
  const pad2 = (n) => String(n).padStart(2, '0')
  const yesterday = (() => { const d = new Date(Date.now() - 86400000); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` })()

  const cls = (node) => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
  const buttonList = (rows) => rows.filter((n) => n.type === 'button')
  const button = (rows, label) => buttonList(rows).find((n) => textOf(n).trim() === label)
  const rowByClass = (rows, name) => rows.find((n) => cls(n).includes(name))
  const textOf = (node) => {
    if (node === null || node === undefined) return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    return (node.text ?? '') + (node.children ?? []).map(textOf).join('')
  }
  const hasText = (rows, needle) => rows.some((n) => typeof n.text === 'string' && n.text.includes(needle))

  /** Mount one fresh panel against a scripted fetch and a manual timer queue. */
  async function boot({ lang = 'zh', tmeet = { enabled: true, last: { ...LOGGED_OUT } }, login = { state: 'idle', url: null, code: null, error: null }, startLogin = { state: 'pending', url: AUTH, code: null, error: null } } = {}) {
    const server = { lang, tmeet, login, startLogin, queue: [], failGet: false, failPost: false }
    const calls = { gets: [], posts: [] }
    const timers = new Map()
    let seq = 0
    let loaded = null
    const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) })
    const sandbox = {
      window: { __ModuleLoader__: { load(spec) { loaded = spec } } },
      document: {
        baseURI: 'dsh-app://app/',
        createElement: (tag) => ({ tagName: tag, id: '', textContent: '' }),
        getElementById: () => null,
        head: { appendChild: () => {} },
      },
      setTimeout: (fn, ms, ...args) => { seq += 1; timers.set(seq, { fn, ms, args }); return seq },
      clearTimeout: (id) => { timers.delete(id) },
      fetch: async (url, init = {}) => {
        const full = String(url)
        const rest = full.slice(full.indexOf('daily-report/api/') + 'daily-report/api/'.length)
        const path = rest.split('?')[0]
        const method = init.method ?? 'GET'
        if (method === 'POST') {
          let body
          try { body = JSON.parse(init.body) } catch { body = null }
          calls.posts.push({ path, body, headers: init.headers })
          if (path === 'tmeet-login') {
            if (server.failPost) return reply(500, { ok: false, error: 'RAW POST SECRET' })
            if (body?.action === 'start') {
              if (server.tmeet?.enabled !== true) return reply(400, { ok: false, code: 'disabled' })
              server.login = { ...server.startLogin }
              return reply(200, { ok: true, login: server.login })
            }
            if (body?.action === 'cancel') {
              server.login = { state: 'cancelled', url: null, code: null, error: null }
              return reply(200, { ok: true, login: server.login })
            }
            return reply(400, { ok: false, error: 'bad action' })
          }
          if (path === 'tmeet') {
            server.tmeet = { ...(server.tmeet ?? { last: null }), enabled: body?.enabled === true }
            return reply(200, { ok: true, tmeet: server.tmeet })
          }
          return reply(200, { ok: true })
        }
        calls.gets.push(path)
        if (path === 'tmeet') return reply(200, { ok: true, tmeet: server.tmeet })
        if (path === 'tmeet-login') {
          if (server.failGet) return reply(500, { ok: false, error: 'RAW GET SECRET TOKEN' })
          if (server.queue.length > 0) server.login = { ...server.queue.shift() }
          return reply(200, { ok: true, login: server.login })
        }
        if (path === 'list') return reply(200, { ok: true, reports: [{ date: yesterday, status: 'ready', updatedAt: Date.now(), stats: { sessions: 1, turns: 2, filesChanged: 0, commits: 0 } }] })
        if (path === 'get') return reply(200, { ok: true, report: { date: yesterday, updatedAt: Date.now(), stats: { sessions: 1, turns: 2, filesChanged: 0, commits: 0 }, pushes: [], markdown: '## QA' } })
        if (path === 'entries') return reply(200, { ok: true, entries: [] })
        if (path === 'targets') return reply(200, { ok: true, targets: [] })
        if (path === 'repos') return reply(200, { ok: true, repos: [] })
        if (path === 'config') return reply(200, { ok: true, config: { scheduleEnabled: false, scheduleTime: '09:00' } })
        return reply(200, { ok: true })
      },
      console, URL, JSON, Date, String, Number, Array, Object, Set, Promise, Math, AbortController,
    }
    sandbox.globalThis = sandbox
    vm.createContext(sandbox)
    vm.runInContext(clientSource, sandbox)

    // Hooks are keyed by call order. Effects run after the render that queued
    // them; a changed dependency runs the old cleanup before the new effect.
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
      effect(fn) { fn() },
      locale: { active: lang, register: () => () => {} },
      slots: { inject: (_name, cb) => cb(), register: (spec, component) => { registered.push({ spec, component }); return () => {} } },
      inject: (_deps, cb) => cb({ get: (name) => (name === 'sidebarRightTabs' ? { register: () => () => {} } : undefined) }),
      get: () => undefined,
    }
    loaded.factory((name) => { if (name === 'react') return React; throw new Error(`unexpected module: ${name}`) }).apply(ctx)
    const tab = registered.find((r) => r.spec.name === 'sidebar.right.pane.tab')
    if (!tab) throw new Error('sign-in QA: sidebar pane slot was not registered')
    const props = tab.spec.inject('qa-session')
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
      rows = flatten(tab.component(props))
      const queued = pendingEffects
      pendingEffects = []
      for (const run of queued) run()
    }
    const settle = async (rounds = 5) => {
      for (let i = 0; i < rounds; i += 1) {
        commit()
        await sleep(4)
      }
      commit()
      return rows
    }
    const openMeetingPane = async () => {
      rows = await settle()
      buttonList(rows).find((n) => n.props?.role === 'tab' && textOf(n).trim() === (lang === 'en' ? 'Settings' : '设置'))?.props?.onClick?.()
      rows = await settle()
      buttonList(rows).find((n) => n.props?.role === 'tab' && textOf(n).startsWith(lang === 'en' ? 'Meetings' : '会议'))?.props?.onClick?.()
      rows = await settle()
      return rows
    }
    const pollTimers = () => [...timers.entries()].filter(([, timer]) => timer.ms === 1000)
    const firePoll = async () => {
      const poll = pollTimers()
      if (poll.length !== 1) throw new Error(`sign-in QA: expected exactly one poll timer, got ${poll.length}`)
      const [id, timer] = poll[0]
      timers.delete(id)
      timer.fn(...(timer.args ?? []))
      return settle()
    }
    const unmount = () => {
      for (const entry of [...timers.entries()]) timers.delete(entry[0])
      // Cleanups live in hook cells; finding them through a render would be a
      // new mount. The client's effect cleanup contract is covered by removing
      // the timer via the pane switch, and by the real AbortController below.
    }
    return {
      server, calls, timers, openMeetingPane, settle, firePoll, pollTimers, unmount,
      get rows() { return rows },
    }
  }

  // ---- idle signed-out state, start POST and pending link ----
  {
    const app = await boot()
    await app.openMeetingPane()
    const block = rowByClass(app.rows, 'dsh-dr-login')
    check('QA UI: signed-out idle block is a polite labelled group', [block?.props?.role, block?.props?.['aria-live'], block?.props?.['aria-label'], block?.props?.['data-login-state']], ['group', 'polite', '腾讯会议登录', 'idle'])
    const signIn = button(app.rows, '登录腾讯会议')
    check('QA UI: signed-out idle offers the primary sign-in button and no poll', [cls(signIn).includes('dsh-dr-loginbtn'), signIn?.props?.disabled, app.pollTimers().length], [true, false, 0])
    check('QA UI: signed-out block does not expose terminal jargon', [hasText(app.rows, 'tmeet auth login'), hasText(app.rows, '终端')], [false, false])
    check('QA UI: mount reads sign-in state exactly once', app.calls.gets.filter((p) => p === 'tmeet-login').length, 1)

    signIn?.props?.onClick?.()
    await app.settle()
    const start = app.calls.posts.filter((p) => p.path === 'tmeet-login').at(-1)
    check('QA UI: sign-in click sends only {"action":"start"} as JSON', [start?.body, start?.headers?.['content-type']], [{ action: 'start' }, 'application/json'])
    const qr = app.rows.find((n) => n.type === 'svg' && n.props?.['data-tmeet-qr'] === '1')
    check('QA UI: pending is QR-first with no automatic authorization anchor', [qr !== undefined, app.rows.some((n) => n.type === 'a' && cls(n).includes('dsh-dr-loginlink')), Number(qr?.props?.['data-qr-modules']) > 0, /^[0-9a-f]{8}$/.test(String(qr?.props?.['data-qr-url-hash'] ?? ''))], [true, false, true, true])
    check('QA UI: the one-time ticket is not embedded in the pending QR markup or visible text', [String(qr?.props?.['data-qr-url-hash'] ?? '').includes('QA_ONLY_ONE_TIME_TICKET'), hasText(app.rows, 'QA_ONLY_ONE_TIME_TICKET'), app.rows.some((n) => String(n.props?.href ?? '').includes('QA_ONLY_ONE_TIME_TICKET'))], [false, false, false])
    check('QA UI: pending state swaps sign-in for one cancel control and one poll', [rowByClass(app.rows, 'dsh-dr-login')?.props?.['data-login-state'], button(app.rows, '登录腾讯会议'), button(app.rows, '取消登录') !== undefined, app.pollTimers().length], ['pending', undefined, true, 1])

    // ---- chained polls: no-url waiting -> done, then the chain stops ----
    app.server.queue.push({ state: 'pending', url: null, code: null, error: null }, { state: 'done', url: null, code: null, error: null })
    await app.firePoll()
    check('QA UI: a pending answer without a URL shows waiting text and no anchor', [rowByClass(app.rows, 'dsh-dr-login')?.props?.['data-login-state'], hasText(app.rows, '正在获取授权链接…'), app.rows.some((n) => n.type === 'a' && cls(n).includes('dsh-dr-loginlink')), app.pollTimers().length], ['pending', true, false, 1])
    await app.firePoll()
    const done = rowByClass(app.rows, 'dsh-dr-login')
    check('QA UI: a done poll ends the chain and shows the fresh-login green status', [done?.props?.['data-login-state'], hasText(app.rows, '已登录腾讯会议。重新生成日报后会把本次会议写入日报。'), button(app.rows, '重新登录') !== undefined, app.pollTimers().length], ['done', true, true, 0])
    check('QA UI: done uses the quiet footer action, not the primary sign-in button', [cls(button(app.rows, '重新登录')).includes('dsh-dr-loginagain'), cls(button(app.rows, '重新登录')).includes('dsh-dr-loginbtn')], [true, false])
  }

  // ---- poll failure keeps pending, shows only safe fixed copy, then recovers ----
  {
    const app = await boot({ login: { state: 'pending', url: AUTH, code: null, error: null } })
    await app.openMeetingPane()
    app.server.failGet = true
    await app.firePoll()
    const block = rowByClass(app.rows, 'dsh-dr-login')
    check('QA UI: a failed poll stays pending, shows fixed safe copy, and re-arms exactly one timer', [block?.props?.['data-login-state'], hasText(app.rows, '暂时无法确认登录状态，正在重试…'), hasText(app.rows, 'RAW GET SECRET TOKEN'), app.pollTimers().length], ['pending', true, false, 1])
    app.server.failGet = false
    app.server.queue.push({ state: 'done', url: null, code: null, error: null })
    await app.firePoll()
    check('QA UI: the next good poll clears the poll error and completes sign-in', [rowByClass(app.rows, 'dsh-dr-login')?.props?.['data-login-state'], hasText(app.rows, '暂时无法确认登录状态，正在重试…'), hasText(app.rows, '已登录腾讯会议。重新生成日报后会把本次会议写入日报。'), app.pollTimers().length], ['done', false, true, 0])
  }

  // ---- a failed POST shows local copy and returns to a usable idle button ----
  {
    const app = await boot()
    await app.openMeetingPane()
    app.server.failPost = true
    button(app.rows, '登录腾讯会议')?.props?.onClick?.()
    await app.settle()
    const block = rowByClass(app.rows, 'dsh-dr-login')
    check('QA UI: a failed start shows only the safe retry sentence and never server prose', [block?.props?.['data-login-state'], hasText(app.rows, '无法开始登录，请稍后重试。'), hasText(app.rows, 'RAW POST SECRET'), app.pollTimers().length], ['idle', true, false, 0])
    check('QA UI: a failed start leaves the sign-in button enabled', [button(app.rows, '登录腾讯会议')?.props?.disabled, cls(button(app.rows, '登录腾讯会议')).includes('dsh-dr-loginbtn')], [false, true])
  }

  // ---- cancel while pending: POST cancel, no timer, signed-out button returns ----
  {
    const app = await boot({ login: { state: 'pending', url: AUTH, code: null, error: null } })
    await app.openMeetingPane()
    button(app.rows, '取消登录')?.props?.onClick?.()
    await app.settle()
    const cancel = app.calls.posts.filter((p) => p.path === 'tmeet-login').at(-1)
    check('QA UI: cancel sends only {"action":"cancel"}', cancel?.body, { action: 'cancel' })
    check('QA UI: cancelled + not-logged-in returns to idle sign-in with no timer or link', [rowByClass(app.rows, 'dsh-dr-login')?.props?.['data-login-state'], button(app.rows, '登录腾讯会议') !== undefined, app.rows.some((n) => n.type === 'a' && cls(n).includes('dsh-dr-loginlink')), app.pollTimers().length], ['cancelled', true, false, 0])
  }

  // ---- timeout/failed copy map and raw error stripping ----
  {
    const cases = [
      ['auth-failed', '腾讯会议登录没有完成，请重新登录。'],
      ['no-url', '没有获取到腾讯会议授权链接，请重新登录。'],
      ['not-installed', '电脑上还没装腾讯会议助手（tmeet），无法登录。请先安装 tmeet。'],
      ['spawn-failed', '无法启动腾讯会议登录，请稍后重试。'],
      ['disabled', '请先开启「读取腾讯会议」再登录。'],
      ['some-future-code', '登录没有完成，请重新登录。'],
    ]
    for (const [code, sentence] of cases) {
      const app = await boot({ login: { state: 'failed', url: null, code, error: 'RAW-ERROR-TOKEN' } })
      await app.openMeetingPane()
      const block = rowByClass(app.rows, 'dsh-dr-login')
      check(`QA UI: failed/${code} maps to local copy, hides raw error, offers retry`, [block?.props?.['data-login-state'], hasText(app.rows, sentence), hasText(app.rows, 'RAW-ERROR-TOKEN'), cls(button(app.rows, '重新登录')).includes('dsh-dr-loginretry'), app.pollTimers().length], ['failed', true, false, true, 0])
    }
    const timedOut = await boot({ login: { state: 'timeout', url: null, code: 'timeout', error: 'RAW-ERROR-TOKEN' } })
    await timedOut.openMeetingPane()
    check('QA UI: timeout state uses its own local sentence and retry button', [rowByClass(timedOut.rows, 'dsh-dr-login')?.props?.['data-login-state'], hasText(timedOut.rows, '登录等待超时，请重新登录。'), hasText(timedOut.rows, 'RAW-ERROR-TOKEN'), cls(button(timedOut.rows, '重新登录')).includes('dsh-dr-loginretry')], ['timeout', true, false, true])
  }

  // ---- done wins over the old host not-logged-in summary ----
  {
    const app = await boot({ login: { state: 'done', url: null, code: null, error: null } })
    await app.openMeetingPane()
    const block = rowByClass(app.rows, 'dsh-dr-login')
    const bad = app.rows.find((n) => cls(n).includes('dsh-dr-loginstatus') && cls(n).includes('is-bad'))
    check('QA UI: logged-in truth overrides an old not-logged-in last build with green copy', [block?.props?.['data-login-state'], hasText(app.rows, '已登录腾讯会议。重新生成日报后会把本次会议写入日报。'), bad, button(app.rows, '登录腾讯会议'), button(app.rows, '重新登录') !== undefined], ['done', true, undefined, undefined, true])
  }

  // ---- disabled switch hides the area and arms no poll ----
  {
    const app = await boot({ tmeet: { enabled: false, last: { ...LOGGED_OUT } }, login: { state: 'pending', url: AUTH, code: null, error: null } })
    await app.openMeetingPane()
    check('QA UI: meeting switch off hides the whole sign-in region even for pending/not-logged-in', [rowByClass(app.rows, 'dsh-dr-login'), button(app.rows, '登录腾讯会议'), button(app.rows, '取消登录'), app.pollTimers().length], [undefined, undefined, undefined, 0])
  }

  // ---- leaving the pane tears down the 1s timer; coming back restarts polling ----
  {
    const app = await boot({ login: { state: 'pending', url: AUTH, code: null, error: null } })
    await app.openMeetingPane()
    check('QA UI: opening the meetings pane on a pending attempt arms one poll', app.pollTimers().length, 1)
    const paneTabs = () => buttonList(app.rows).filter((n) => n.props?.role === 'tab')
    const schedule = paneTabs().find((n) => textOf(n).startsWith('定时'))
    schedule?.props?.onClick?.()
    await app.settle()
    check('QA UI: switching to another settings pane clears the poll timer', [rowByClass(app.rows, 'dsh-dr-login'), app.pollTimers().length], [undefined, 0])
    const getsBefore = app.calls.gets.filter((p) => p === 'tmeet-login').length
    paneTabs().find((n) => textOf(n).startsWith('会议'))?.props?.onClick?.()
    await app.settle()
    check('QA UI: returning to the meetings pane re-reads and re-arms polling', [app.pollTimers().length, app.calls.gets.filter((p) => p === 'tmeet-login').length, rowByClass(app.rows, 'dsh-dr-login')?.props?.['data-login-state']], [1, getsBefore, 'pending'])
    await app.firePoll()
    check('QA UI: the re-armed poll still runs exactly one new timer at a time', app.pollTimers().length, 1)
  }

  // ---- English labels and an invalid-url filter on the same real component ----
  {
    const app = await boot({ lang: 'en', login: { state: 'pending', url: 'javascript:alert(1)', code: null, error: null } })
    await app.openMeetingPane()
    const block = rowByClass(app.rows, 'dsh-dr-login')
    check('QA UI: English region label, pending waiting copy, and unsafe non-https URL not linkified', [block?.props?.['aria-label'], hasText(app.rows, 'Fetching the authorization link…'), hasText(app.rows, 'javascript:alert(1)'), app.rows.some((n) => n.type === 'a' && cls(n).includes('dsh-dr-loginlink'))], ['Tencent Meeting sign-in', true, false, false])
    const idle = await boot({ lang: 'en' })
    await idle.openMeetingPane()
    check('QA UI: English idle offers Sign in to Tencent Meeting in the labelled group', [rowByClass(idle.rows, 'dsh-dr-login')?.props?.['aria-label'], button(idle.rows, 'Sign in to Tencent Meeting') !== undefined], ['Tencent Meeting sign-in', true])
  }
}

await main()
