/**
 * In-panel Tencent Meeting login: drive `tmeet auth login --no-browser` through
 * the injected DSH subprocess capability so the panel can show the vendor's
 * authorize URL as a clickable link. The panel never opens a system browser
 * itself; `logout` clears the CLI's authorization with `tmeet auth logout`.
 *
 * The login state lives in memory only and is served through the same-origin
 * `/daily-report/api/tmeet-login` route. The authorize URL carries a temporary
 * credential: it is returned only while the attempt is pending, is cleared on
 * every terminal state and on dispose, and is never written to logs, storage,
 * error strings or snapshots. `error` is always null; clients localize `code`.
 *
 * State machine: idle|pending|done|failed|timeout|cancelled. `start` is
 * idempotent while pending, opens a fresh attempt from any other state, and
 * stale events from an older attempt are ignored by attempt identity. `cancel`
 * only changes pending; every other state is returned unchanged.
 *
 * `logout` cancels a pending attempt first and then runs the CLI with a
 * bounded timeout. Its result is `{ ok: true }` or
 * `{ ok: false, code: 'not-installed'|'logout-failed'|'timeout' }`; raw CLI
 * output is never placed in the result or the login snapshot. Concurrent
 * logout calls share one CLI run. While a logout is in flight the login
 * snapshot keeps its current state (a pending attempt becomes cancelled when
 * it is stopped); only a successful logout leaves it at idle, and a following
 * `start` opens a new attempt normally.
 *
 * Executable resolution is shared with the meeting collector
 * (`resolveTmeetExecutable`): explicit `executable`, TMEET_BIN, Host
 * `resolveExecutable('tmeet')`, then known DSH desktop install locations.
 *
 * Timings are injectable for tests: options `timeoutMs`, `urlTimeoutMs`,
 * `statusIntervalMs`, `statusTimeoutMs`, `pollIntervalMs`, `pollDelayMs`,
 * `logoutTimeoutMs`, or the environment variables named below. Production
 * defaults: 5 minute login budget, 15s to obtain a valid https authorize URL,
 * a 2s status probe, 15s for logout.
 */
import { homedir } from 'node:os'
import { resolveTmeetExecutable } from './meetings.js'

export const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000
export const DEFAULT_URL_TIMEOUT_MS = 15000
export const DEFAULT_STATUS_INTERVAL_MS = 2000
export const DEFAULT_STATUS_TIMEOUT_MS = 1500
export const DEFAULT_POLL_MS = 40
export const DEFAULT_POLL_DELAY_MS = 150
export const DEFAULT_LOGOUT_TIMEOUT_MS = 15000

export const LOGIN_TIMEOUT_ENV = 'DSH_DAILY_REPORT_TMEET_LOGIN_TIMEOUT_MS'
export const URL_TIMEOUT_ENV = 'DSH_DAILY_REPORT_TMEET_LOGIN_URL_TIMEOUT_MS'
export const STATUS_INTERVAL_ENV = 'DSH_DAILY_REPORT_TMEET_LOGIN_STATUS_INTERVAL_MS'
export const STATUS_TIMEOUT_ENV = 'DSH_DAILY_REPORT_TMEET_LOGIN_STATUS_TIMEOUT_MS'
export const POLL_ENV = 'DSH_DAILY_REPORT_TMEET_LOGIN_POLL_MS'
export const POLL_DELAY_ENV = 'DSH_DAILY_REPORT_TMEET_LOGIN_POLL_DELAY_MS'
export const LOGOUT_TIMEOUT_ENV = 'DSH_DAILY_REPORT_TMEET_LOGOUT_TIMEOUT_MS'

/** Host provider grace before SIGKILL (the provider stages SIGTERM -> SIGKILL). */
const STOP_GRACE_MS = 2000
/** Buffer cap per stream; the authorize URL is expected near the start. */
const BUFFER_LIMIT = 64 * 1024
/** Output cap per stream for logout; exit 0, or exit 1 with an explicit "nothing to clear" message, succeeds. */
const LOGOUT_BUFFER_LIMIT = 8 * 1024
/** Recognized positive `tmeet auth status` success output (case-insensitive). */
const LOGIN_SUCCESS = /login successful\./i
/**
 * `tmeet auth logout` exits 1 when there are no stored credentials. Only exit
 * code 1 together with these explicit messages turns into a successful
 * (idempotent) logout; every other exit stays a failure (case-insensitive).
 */
const LOGOUT_ALREADY_EMPTY = /\buser config is empty\b|\bnot logged in\b/i

const URL_CHAR = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]$/
const STOP_TOKENS = new Set([
  'done', 'ok', 'success', 'successful', 'successfully', 'login', 'logged', 'in', 'authorize', 'url', 'https', 'http',
])

function positive(value, fallback) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return Number.isFinite(number) && number > 0 ? number : fallback
}

/** Strip CSI/OSC color sequences from CLI output. */
export function stripAnsi(text) {
  return String(text ?? '')
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b[@-_]/g, '')
}

function validHttpsUrl(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || value.length > 8192) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && parsed.hostname.length > 0
  } catch {
    return false
  }
}

/**
 * Follow a wrapped authorize URL across a newline when the next token is a URL
 * fragment. Lines with whitespace or known words end the URL instead.
 */
function continuationToken(text, start, ws) {
  const newline = ws.lastIndexOf('\n')
  if (newline < 0) return null
  let end = text.indexOf('\n', start)
  if (end < 0) end = text.length
  const rawLine = text.slice(start, end).replace(/\r$/, '')
  const token = rawLine.trim()
  if (token.length === 0 || /\s/.test(token)) return null
  if (!/^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/.test(token)) return null
  if (STOP_TOKENS.has(token.toLowerCase())) return null
  return { token, end }
}

/**
 * Find `authorize url: https://...` in a chunk of (possibly colored) output.
 * Returns `{ url, terminated }` or null. `terminated` is false when the URL
 * reaches the end of the buffer without a delimiter (the caller may wait a
 * beat before accepting it, or pass `final: true` when the stream ended).
 */
export function findAuthorizeUrl(raw, options = {}) {
  const final = options.final === true
  const text = stripAnsi(raw)
  const marker = /authorize\s+url\s*[:：]\s*/i.exec(text)
  if (!marker) return null
  let i = marker.index + marker[0].length
  while (i < text.length && /\s/.test(text[i])) i += 1
  if (i >= text.length) return null
  if (!/^https:\/\//i.test(text.slice(i))) return null
  let out = ''
  let terminated = false
  while (i < text.length) {
    const ch = text[i]
    if (URL_CHAR.test(ch)) { out += ch; i += 1; continue }
    if (/\s/.test(ch)) {
      let j = i
      while (j < text.length && /\s/.test(text[j])) j += 1
      if (j >= text.length) {
        if (text.slice(i, j).includes('\n')) terminated = true
        break
      }
      const continuation = continuationToken(text, j, text.slice(i, j))
      if (continuation) { out += continuation.token; i = continuation.end; continue }
      terminated = true
      break
    }
    terminated = true
    break
  }
  const candidate = out.replace(/[.,;:'"\]}>]+$/u, '')
  if (!validHttpsUrl(candidate)) return null
  return { url: candidate, terminated: terminated || final }
}

/** Map a spawn / done rejection to the public failure code. */
function spawnFailureCode(error) {
  const code = error?.code
  const name = error?.name
  if (code === 'ENOENT' || code === 'SUBPROCESS_SPAWN_NOT_FOUND' || code === 'SUBPROCESS_EXECUTABLE_NOT_FOUND' || name === 'SubprocessExecutableNotFoundError') {
    return 'not-installed'
  }
  return 'spawn-failed'
}

/**
 * Create the in-memory login session manager.
 * @param {object} [options]
 * @param {object | (() => object | undefined)} [options.subprocess] Host subprocess capability (or getter).
 * @param {AbortSignal} [options.signal] Plugin lifetime signal.
 * @param {string} [options.executable] Explicit tmeet path (test injection).
 * @param {object} [options.env] Environment snapshot for timing overrides.
 */
export function createTmeetLogin(options = {}) {
  const env = options.env ?? process.env
  const getSubprocess = typeof options.subprocess === 'function' ? options.subprocess : () => options.subprocess
  const timeoutMs = positive(options.timeoutMs, positive(env[LOGIN_TIMEOUT_ENV], DEFAULT_LOGIN_TIMEOUT_MS))
  const urlTimeoutMs = positive(options.urlTimeoutMs, positive(env[URL_TIMEOUT_ENV], DEFAULT_URL_TIMEOUT_MS))
  const statusIntervalMs = positive(options.statusIntervalMs, positive(env[STATUS_INTERVAL_ENV], DEFAULT_STATUS_INTERVAL_MS))
  const statusTimeoutMs = positive(options.statusTimeoutMs, positive(env[STATUS_TIMEOUT_ENV], DEFAULT_STATUS_TIMEOUT_MS))
  const pollMs = positive(options.pollIntervalMs, positive(env[POLL_ENV], DEFAULT_POLL_MS))
  const pollDelayMs = positive(options.pollDelayMs, positive(env[POLL_DELAY_ENV], DEFAULT_POLL_DELAY_MS))
  const logoutTimeoutMs = positive(options.logoutTimeoutMs, positive(env[LOGOUT_TIMEOUT_ENV], DEFAULT_LOGOUT_TIMEOUT_MS))

  let status = { state: 'idle', url: null, code: null, error: null }
  /** @type {null | object} */
  let round = null
  /** @type {null | object} In-flight `tmeet auth logout` run. */
  let logoutRun = null
  let sequence = 0
  let disposed = options.signal?.aborted === true

  const snapshot = () => ({ ...status })

  function unref(timer) { try { timer?.unref?.() } catch { /* not a Node timer */ } return timer }

  function stopLoginProcess(attempt) {
    const handle = attempt.handle
    try { attempt.controller?.abort() } catch { /* already aborted */ }
    if (!handle) return
    try { handle.terminate?.() } catch { /* provider already ended */ }
    try { const waiting = handle.waitForExit?.(); if (waiting && typeof waiting.catch === 'function') waiting.catch(() => {}) } catch { /* best effort */ }
    for (const stream of [handle.stdout, handle.stderr]) {
      try { stream?.destroy?.() } catch { /* ignore */ }
    }
    const force = unref(setTimeout(() => {
      // The provider already escalates SIGTERM -> SIGKILL over graceMs; this is
      // a last resort for a provider/fake that ignores its own terminate().
      try { handle.terminate?.() } catch { /* ignore */ }
      try { attempt.controller?.abort() } catch { /* ignore */ }
    }, STOP_GRACE_MS))
    attempt.forceTimer = force
    Promise.resolve(handle.done).then(() => clearTimeout(force), () => clearTimeout(force))
  }

  function stopProbe(attempt) {
    if (!attempt.probeHandle && !attempt.probeTimer) return
    if (attempt.probeTimer) { clearTimeout(attempt.probeTimer); attempt.probeTimer = null }
    try { attempt.probeController?.abort() } catch { /* ignore */ }
    const probe = attempt.probeHandle
    attempt.probeHandle = null
    if (probe) {
      try { probe.terminate?.() } catch { /* ignore */ }
      try { const waiting = probe.waitForExit?.(); if (waiting && typeof waiting.catch === 'function') waiting.catch(() => {}) } catch { /* ignore */ }
    }
  }

  function clearTimers(attempt) {
    for (const key of ['timeoutTimer', 'urlTimer', 'settleTimer', 'pollTimer', 'statusTimer', 'probeTimer']) {
      if (!attempt[key]) continue
      clearTimeout(attempt[key])
      clearInterval(attempt[key])
      attempt[key] = null
    }
  }

  /**
   * Leave pending for a terminal state. `stop` kills the login CLI (and any
   * probe); natural CLI exits pass stop=false.
   */
  function finish(attempt, state, code = null, stop = false) {
    if (round !== attempt) return
    round = null
    clearTimers(attempt)
    if (attempt.onError && typeof attempt.handle?.off === 'function') {
      try { attempt.handle.off('error', attempt.onError) } catch { /* ignore */ }
    }
    status = { state, url: null, code: code ?? null, error: null }
    attempt.url = null
    attempt.pendingUrl = null
    attempt.buffers.stdout = ''
    attempt.buffers.stderr = ''
    if (stop) stopLoginProcess(attempt)
    stopProbe(attempt)
    attempt.handle = null
    attempt.probeHandle = null
  }

  function spawnFailed(attempt, error) {
    finish(attempt, 'failed', spawnFailureCode(error), false)
  }

  function acceptUrl(attempt, url) {
    if (round !== attempt || attempt.url || !validHttpsUrl(url)) return
    attempt.url = url
    attempt.pendingUrl = null
    if (attempt.settleTimer) { clearTimeout(attempt.settleTimer); attempt.settleTimer = null }
    if (attempt.urlTimer) { clearTimeout(attempt.urlTimer); attempt.urlTimer = null }
    if (attempt.pollTimer) { clearInterval(attempt.pollTimer); attempt.pollTimer = null }
    status = { ...status, url }
    attempt.buffers.stdout = ''
    attempt.buffers.stderr = ''
  }

  function scanBuffer(attempt, name) {
    const buffer = attempt.buffers[name]
    if (!buffer || attempt.url) return
    const found = findAuthorizeUrl(buffer, { final: false })
    if (!found) return
    if (found.terminated) {
      acceptUrl(attempt, found.url)
      return
    }
    // A URL that touches the end of the currently received bytes may still be
    // growing; wait for a quiet beat before accepting an unterminated one.
    attempt.pendingUrl = found.url
    if (attempt.settleTimer) clearTimeout(attempt.settleTimer)
    attempt.settleTimer = unref(setTimeout(() => {
      attempt.settleTimer = null
      if (round !== attempt || attempt.url) return
      if (attempt.pendingUrl) acceptUrl(attempt, attempt.pendingUrl)
    }, pollDelayMs))
  }

  function readDelta(attempt, name) {
    const reader = attempt.handle?.collected?.[name]
    if (!reader || typeof reader.readFrom !== 'function') return ''
    const offset = attempt.offsets[name]
    let read
    try { read = reader.readFrom(offset) } catch { return '' }
    if (!read || typeof read.text !== 'string') return ''
    if (Number.isFinite(read.nextOffset)) attempt.offsets[name] = read.nextOffset
    else if (read.text.length > 0) attempt.offsets[name] = offset + Buffer.byteLength(read.text, 'utf8')
    return read.text
  }

  function sampleOutput(attempt, final = false) {
    if (round !== attempt || attempt.url) return
    for (const name of ['stdout', 'stderr']) {
      const delta = readDelta(attempt, name)
      if (delta) {
        const next = `${attempt.buffers[name]}${delta}`
        attempt.buffers[name] = next.length > BUFFER_LIMIT ? next.slice(-BUFFER_LIMIT) : next
        // Scan only when new bytes arrived: rescanning an unterminated URL on
        // every poll would keep pushing the quiet-timer back forever.
        scanBuffer(attempt, name)
      }
      if (attempt.url) return
      if (final) {
        const found = findAuthorizeUrl(attempt.buffers[name], { final: true })
        if (found) { acceptUrl(attempt, found.url); return }
      }
    }
  }

  async function probeStatus(attempt) {
    if (round !== attempt || attempt.probe || !attempt.executable || !attempt.allowStatusDone) return
    const subprocess = getSubprocess()
    if (!subprocess || typeof subprocess.spawn !== 'function') return
    const controller = new AbortController()
    attempt.probe = true
    attempt.probeController = controller
    let handle = null
    let timer = null
    try {
      handle = subprocess.spawn({
        argv: [attempt.executable, 'auth', 'status'],
        cwd: homedir(),
        stdio: { stdin: 'ignore', stdout: { maxBytes: BUFFER_LIMIT }, stderr: { maxBytes: 8 * 1024 } },
        graceMs: 500,
        signal: controller.signal,
      })
      attempt.probeHandle = handle
      if (round !== attempt) return
      Promise.resolve(handle.done).catch(() => {})
      handle.on?.('error', () => {})
      timer = unref(setTimeout(() => {
        try { controller.abort() } catch { /* ignore */ }
        try { handle.terminate?.() } catch { /* ignore */ }
      }, statusTimeoutMs))
      attempt.probeTimer = timer
      let outcome
      try { outcome = await handle.done } catch { return }
      if (round !== attempt) return
      if (outcome?.exitCode !== 0) return
      let text = ''
      try {
        const read = handle.collected?.stdout?.readFrom?.(0)
        if (typeof read?.text === 'string') text = read.text
      } catch { return }
      if (LOGIN_SUCCESS.test(stripAnsi(text))) finish(attempt, 'done', null, true)
    } catch {
      /* an unavailable probe degrades to the CLI exit path */
    } finally {
      if (timer) clearTimeout(timer)
      if (attempt.probeTimer === timer) attempt.probeTimer = null
      try { controller.abort() } catch { /* ignore */ }
      if (handle) {
        try { handle.terminate?.() } catch { /* ignore */ }
        try { const waiting = handle.waitForExit?.(); if (waiting && typeof waiting.catch === 'function') waiting.catch(() => {}) } catch { /* ignore */ }
      }
      if (attempt.probeHandle === handle) attempt.probeHandle = null
      attempt.probe = false
    }
  }

  function stopLogoutProcess(run) {
    const handle = run.handle
    try { run.controller?.abort() } catch { /* already aborted */ }
    if (!handle) return
    try { handle.terminate?.() } catch { /* provider already ended */ }
    try { const waiting = handle.waitForExit?.(); if (waiting && typeof waiting.catch === 'function') waiting.catch(() => {}) } catch { /* best effort */ }
  }

  /** Settle one logout run exactly once and release the single-flight slot. */
  function settleLogout(run, result) {
    if (run.settled) return
    run.settled = true
    if (run.timer) { clearTimeout(run.timer); run.timer = null }
    if (logoutRun === run) logoutRun = null
    run.resolve(result)
  }

  function logoutFailureCode(error) {
    return spawnFailureCode(error) === 'not-installed' ? 'not-installed' : 'logout-failed'
  }

  /** Read this logout run's collected output and detect an explicit "nothing to clear" message. */
  function logoutAlreadyEmpty(handle) {
    const text = (name) => {
      try {
        const read = handle?.collected?.[name]?.readFrom?.(0)
        if (typeof read === 'string') return read
        return typeof read?.text === 'string' ? read.text : ''
      } catch {
        return ''
      }
    }
    const output = `${text('stdout')}\n${text('stderr')}`.slice(0, LOGOUT_BUFFER_LIMIT * 2)
    return LOGOUT_ALREADY_EMPTY.test(stripAnsi(output))
  }

  /** Run `tmeet auth logout` and classify its exit without exposing its output. */
  async function executeLogout(run) {
    const failed = (error) => ({ ok: false, code: logoutFailureCode(error) })
    let executable = null
    try {
      executable = await resolveTmeetExecutable({ subprocess: getSubprocess(), signal: run.controller.signal, executable: options.executable })
    } catch (error) {
      if (run.timedOut) return { ok: false, code: 'timeout' }
      if (disposed) return { ok: false, code: 'logout-failed' }
      return failed(error)
    }
    if (run.timedOut) return { ok: false, code: 'timeout' }
    if (disposed) return { ok: false, code: 'logout-failed' }
    if (typeof executable !== 'string' || executable.trim().length === 0) return { ok: false, code: 'not-installed' }
    const subprocess = getSubprocess()
    if (!subprocess || typeof subprocess.spawn !== 'function') return { ok: false, code: 'logout-failed' }
    let handle
    try {
      handle = subprocess.spawn({
        argv: [executable.trim(), 'auth', 'logout'],
        cwd: homedir(),
        stdio: { stdin: 'ignore', stdout: { maxBytes: LOGOUT_BUFFER_LIMIT }, stderr: { maxBytes: LOGOUT_BUFFER_LIMIT } },
        graceMs: STOP_GRACE_MS,
        signal: run.controller.signal,
      })
    } catch (error) {
      return failed(error)
    }
    if (run.timedOut) {
      try { handle?.terminate?.() } catch { /* ignore */ }
      return { ok: false, code: 'timeout' }
    }
    if (!handle || typeof handle.done?.then !== 'function') {
      try { handle?.terminate?.() } catch { /* ignore */ }
      return { ok: false, code: 'logout-failed' }
    }
    run.handle = handle
    run.onError = () => {}
    try { handle.on?.('error', run.onError) } catch { /* optional */ }
    handle.done.catch(() => {})
    let outcome
    try { outcome = await handle.done } catch (error) {
      if (run.timedOut) return { ok: false, code: 'timeout' }
      if (disposed) return { ok: false, code: 'logout-failed' }
      return failed(error)
    }
    if (run.timedOut) return { ok: false, code: 'timeout' }
    if (outcome?.exitCode === 0) return { ok: true }
    // No credentials stored: the CLI reports this with exit 1, but the wanted end
    // state (logged out) already holds, so logout is idempotent. Only the observed
    // exit code 1 plus the explicit "nothing to clear" messages qualify; exit 2,
    // signals and every other non-zero outcome stay failed.
    if (outcome?.exitCode === 1 && logoutAlreadyEmpty(handle)) return { ok: true }
    return { ok: false, code: 'logout-failed' }
  }

  /**
   * Cancel a pending sign-in, run `tmeet auth logout`, and on exit 0 (or an
   * explicit "nothing to clear" message on exit code 1) leave the login snapshot idle.
   * Concurrent calls share one CLI run. Raw CLI output is never surfaced.
   * Resolves `{ ok: true }` or
   * `{ ok: false, code: 'not-installed'|'logout-failed'|'timeout' }`.
   */
  async function logout() {
    if (disposed) return { ok: false, code: 'logout-failed' }
    if (logoutRun !== null) return logoutRun.promise
    if (status.state === 'pending' && round !== null) finish(round, 'cancelled', null, true)

    const run = { controller: new AbortController(), handle: null, timedOut: false, settled: false, timer: null, promise: null, resolve: null, onError: null }
    logoutRun = run
    run.promise = new Promise((resolve) => { run.resolve = resolve })
    run.timer = unref(setTimeout(() => {
      if (run.settled) return
      run.timedOut = true
      stopLogoutProcess(run)
      settleLogout(run, { ok: false, code: 'timeout' })
    }, logoutTimeoutMs))
    executeLogout(run).then(
      (result) => {
        if (run.settled) return
        if (result.ok) {
          if (round === null && !disposed) status = { state: 'idle', url: null, code: null, error: null }
          settleLogout(run, { ok: true })
        } else {
          settleLogout(run, result)
        }
      },
      () => settleLogout(run, { ok: false, code: 'logout-failed' }),
    )
    return run.promise
  }

  /** True between the start of a logout call and its settlement. */
  function isLoggingOut() { return logoutRun !== null }

  async function start() {
    if (disposed) return snapshot()
    if (status.state === 'pending') return snapshot()
    // A new sign-in must not race an in-flight `tmeet auth logout`.
    if (logoutRun !== null) return snapshot()
    const attempt = {
      id: ++sequence,
      // Re-login (done -> start) trusts only the CLI's exit 0; the status
      // probe is a safety net for a first login from logged-out only.
      allowStatusDone: status.state !== 'done',
      controller: new AbortController(),
      handle: null,
      probeHandle: null,
      probe: false,
      probeController: null,
      probeTimer: null,
      offsets: { stdout: 0, stderr: 0 },
      buffers: { stdout: '', stderr: '' },
      url: null,
      pendingUrl: null,
      executable: null,
      timeoutTimer: null,
      urlTimer: null,
      settleTimer: null,
      pollTimer: null,
      statusTimer: null,
      forceTimer: null,
      onError: null,
    }
    round = attempt
    status = { state: 'pending', url: null, code: null, error: null }
    attempt.timeoutTimer = unref(setTimeout(() => {
      if (round === attempt) finish(attempt, 'timeout', 'timeout', true)
    }, timeoutMs))
    attempt.urlTimer = unref(setTimeout(() => {
      if (round === attempt && !attempt.url) finish(attempt, 'failed', 'no-url', true)
    }, urlTimeoutMs))

    let executable = null
    try {
      executable = await resolveTmeetExecutable({ subprocess: getSubprocess(), signal: attempt.controller.signal, executable: options.executable })
    } catch {
      if (round !== attempt) return snapshot()
      finish(attempt, 'failed', 'spawn-failed', false)
      return snapshot()
    }
    if (round !== attempt) return snapshot()
    if (typeof executable !== 'string' || executable.trim().length === 0) {
      finish(attempt, 'failed', 'not-installed', false)
      return snapshot()
    }
    attempt.executable = executable.trim()
    const subprocess = getSubprocess()
    if (!subprocess || typeof subprocess.spawn !== 'function') {
      finish(attempt, 'failed', 'spawn-failed', false)
      return snapshot()
    }
    let handle
    try {
      handle = subprocess.spawn({
        argv: [attempt.executable, 'auth', 'login', '--no-browser'],
        cwd: homedir(),
        stdio: { stdin: 'ignore', stdout: { maxBytes: BUFFER_LIMIT }, stderr: { maxBytes: BUFFER_LIMIT } },
        graceMs: STOP_GRACE_MS,
        signal: attempt.controller.signal,
      })
    } catch (error) {
      if (round !== attempt) return snapshot()
      spawnFailed(attempt, error)
      return snapshot()
    }
    if (round !== attempt) {
      // The attempt was cancelled/timed out while spawn was in flight.
      try { handle?.terminate?.() } catch { /* ignore */ }
      Promise.resolve(handle?.done).catch(() => {})
      return snapshot()
    }
    if (!handle || typeof handle.done?.then !== 'function') {
      finish(attempt, 'failed', 'spawn-failed', false)
      return snapshot()
    }
    attempt.handle = handle
    attempt.onError = (error) => { if (round === attempt) spawnFailed(attempt, error) }
    try { handle.on?.('error', attempt.onError) } catch { /* optional */ }
    Promise.resolve(handle.done).then(
      (outcome) => {
        if (round !== attempt) return
        sampleOutput(attempt, true)
        if (round !== attempt) return
        if (outcome?.exitCode === 0) finish(attempt, 'done', null, false)
        else finish(attempt, 'failed', 'auth-failed', false)
      },
      (error) => {
        if (round !== attempt) return
        spawnFailed(attempt, error)
      },
    )
    handle.done.catch(() => {})
    sampleOutput(attempt)
    if (round === attempt) {
      attempt.pollTimer = unref(setInterval(() => sampleOutput(attempt), pollMs))
      if (attempt.allowStatusDone) {
        attempt.statusTimer = unref(setInterval(() => { void probeStatus(attempt) }, statusIntervalMs))
      }
    }
    return snapshot()
  }

  function cancel() {
    if (disposed) return snapshot()
    if (status.state !== 'pending' || round === null) return snapshot()
    finish(round, 'cancelled', null, true)
    return snapshot()
  }

  function dispose() {
    if (disposed) return
    disposed = true
    try { options.signal?.removeEventListener('abort', onLifetime) } catch { /* ignore */ }
    if (round !== null) finish(round, 'cancelled', null, true)
    if (logoutRun !== null) {
      const run = logoutRun
      stopLogoutProcess(run)
      settleLogout(run, { ok: false, code: 'logout-failed' })
    }
  }

  const onLifetime = () => dispose()
  if (!disposed && options.signal) {
    try { options.signal.addEventListener('abort', onLifetime, { once: true }) } catch { /* ignore */ }
  }

  return { start, cancel, logout, isLoggingOut, dispose, snapshot }
}
