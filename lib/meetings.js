/**
 * Read-only Tencent Meeting (tmeet CLI) adapter for the daily report.
 *
 * The host has no first-party meeting service, so the collector shells out to
 * the locally installed `tmeet` CLI:
 *
 *   tmeet meeting list-ended --start <ISO> --end <ISO> --page-size 30 --format json
 *
 * Only `meeting list-ended` is ever called — the adapter never creates, edits
 * or joins a meeting, and it never touches tmeet's stored login state. The
 * CLI is reached through the injected `subprocess` capability so the whole
 * module stays testable with a fake and an absent CLI can never throw into
 * the report build.
 *
 * The CLI's time range is not trusted as the only boundary: results from all
 * pages are merged and then reduced locally to meetings whose start falls in
 * the half-open local-day window `[window.from, window.to)`. Returned
 * meetings are privacy-minimal — `{ id, subject, start, end,
 * durationMinutes }` only; the vendor's meeting code and organizer names are
 * never kept.
 *
 * Failure contract: `collectMeetings` resolves (never rejects except for a
 * caller abort) to
 *   { ok: false, meetings: [], code, error }
 * where `code` is one of `not-installed`, `not-logged-in`, `timeout`,
 * `bad-json` or `failed`. Success is `{ ok: true, meetings: [...] }`.
 *
 * Executable resolution order: the `executable` option, then
 * `process.env.TMEET_BIN`, then `subprocess.resolveExecutable('tmeet')` (which
 * can return null or throw when the CLI is absent), then the known DSH desktop
 * profile install locations (existing + executable). The last step exists
 * because the profile's `node_modules/.bin` is not always on the Host PATH.
 *
 * The CLI's JSON envelope is not documented field-by-field, so the parser is
 * deliberately tolerant: it accepts `{ meeting_info_list: [...] }`, a bare
 * array, the same list nested under `data`/`result`/`response`, and
 * `start_time`/`end_time` in seconds, milliseconds, microseconds or ISO text.
 */
import { accessSync, constants as fsConstants } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { dayWindow } from './dates.js'

/** Cap on the bytes one tmeet invocation may return (a page is at most 30 meetings). */
const MAX_BYTES = 4 << 20

/** tmeet documents 30 as the maximum page size for `meeting list-ended`. */
const PAGE_SIZE = 30

/** Never follow more than this many pages in one collection. */
const MAX_PAGES = 5

/** Whole-collection budget, including executable resolution and all pages. */
const DEFAULT_TIMEOUT_MS = 15000

/** Title used when the meeting has no subject. */
const DEFAULT_SUBJECT = '线上会议'

/** stderr wording tmeet uses for a missing/expired login (e.g. "please use 'tmeet auth login'"). */
const LOGIN_PATTERN = /not logged in|\blogin\b|未登录|请.{0,6}登录/i

/** Some CLI/network errors report a timeout in their message. */
const TIMEOUT_PATTERN = /timed? ?out|timeout|deadline exceeded/i

/** Response keys that directly hold the meeting array. */
const LIST_KEYS = [
  'meeting_info_list',
  'meeting_infos',
  'meeting_list',
  'meetingInfoList',
  'meetings',
  'items',
  'list',
  'records',
]

/** Envelope keys that may wrap the list (Tencent API sometimes adds one). */
const CONTAINER_KEYS = ['data', 'result', 'response', 'payload', 'body']

/** Response keys that carry the cursor for the next page. */
const TOKEN_KEYS = ['next_page_token', 'nextPageToken', 'next_page', 'page_token', 'pageToken', 'next_token', 'nextToken']

/** Build a fresh AbortError (used when the caller's signal aborts). */
function abortError() {
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}

/** Stable failure result. */
function failure(code, error) {
  return { ok: false, meetings: [], code, error }
}

/** Narrow an unknown thrown value to a message. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Cap a CLI message so a wall of stderr cannot flood the report. */
function clip(text, max = 400) {
  const flat = String(text).trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

/**
 * Await a promise but reject as soon as `signal` aborts, even if the
 * underlying promise ignores the signal (e.g. a hung `resolveExecutable`).
 * The underlying promise is always given a rejection handler, so an abort
 * that wins the race cannot leave an unhandled rejection behind.
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal} signal
 * @returns {Promise<T>}
 */
function guard(promise, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      Promise.resolve(promise).catch(() => {})
      reject(abortError())
      return
    }
    let settled = false
    const onAbort = () => {
      if (settled) return
      settled = true
      reject(abortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(promise).then(
      (value) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

/**
 * Read the text out of a `subprocess` collected stream. The real host returns
 * a read record whose `text` is already decoded; accepting a plain string too
 * keeps the fake in tests simple.
 * @param {unknown} stream
 * @returns {string}
 */
function streamText(stream) {
  if (typeof stream === 'string') return stream
  if (stream === null || stream === undefined) return ''
  try {
    const read = typeof stream.readFrom === 'function' ? stream.readFrom(0) : stream
    if (typeof read === 'string') return read
    if (read && typeof read.text === 'string') return read.text
  } catch {
    // A truncated or unreadable stream is treated as no output.
  }
  return ''
}

/** Whether `path` exists and can be executed by the current user. */
export function isExecutableFile(path) {
  if (typeof path !== 'string' || path.length === 0) return false
  try {
    accessSync(path, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Known install locations tried when neither `executable`, `TMEET_BIN` nor
 * `resolveExecutable('tmeet')` produced a path. The DSH desktop profile
 * installs tmeet under its own `node_modules`, which is not necessarily on
 * the Host process PATH; the npm shim comes first, then the platform binary.
 * @param {string} [home] - home directory to resolve `~` against.
 * @param {string} [platform] - `process.platform` override, for tests.
 * @returns {string[]} candidate paths in preference order (existence not checked).
 */
export function candidateExecutables(home = homedir(), platform = process.platform) {
  const profile = join(home, '.dsh', 'profiles', 'desktop', 'node_modules')
  const dist = join(profile, '@tencentcloud', 'tmeet', 'dist')
  const candidates = [join(profile, '.bin', 'tmeet'), join(dist, 'tmeet-macOS-AppleSilicon')]
  if (platform === 'darwin') candidates.push(join(dist, 'tmeet-macOS-Intel'))
  if (platform === 'linux') {
    candidates.push(join(dist, 'tmeet-Linux-x86_64'), join(dist, 'tmeet-Linux-ARM64'), join(dist, 'tmeet-linux-x64'))
  }
  if (platform === 'win32') candidates.push(join(profile, '.bin', 'tmeet.cmd'))
  return candidates
}

/**
 * Resolve the tmeet executable. Order: caller-supplied `executable`, then
 * `process.env.TMEET_BIN`, then `resolveExecutable('tmeet')`, then the known
 * DSH profile install locations (existing + executable).
 * @param {{ resolveExecutable: Function }} subprocess
 * @param {AbortSignal} signal
 * @param {string | undefined} preferred - caller-supplied absolute path.
 * @returns {Promise<string | null>}
 */
async function resolveTmeet(subprocess, signal, preferred) {
  if (typeof preferred === 'string' && preferred.trim().length > 0) return preferred.trim()
  const envBin = typeof process.env.TMEET_BIN === 'string' ? process.env.TMEET_BIN.trim() : ''
  if (envBin.length > 0) return envBin
  let executable = null
  try {
    executable = await guard(
      Promise.resolve().then(() => subprocess.resolveExecutable('tmeet', undefined, signal)),
      signal,
    )
  } catch (error) {
    if (signal.aborted || error?.name === 'AbortError') throw error
    executable = null
  }
  if (typeof executable === 'string' && executable.trim().length > 0) return executable.trim()
  for (const candidate of candidateExecutables()) {
    if (isExecutableFile(candidate)) return candidate
  }
  return null
}

/**
 * Resolve the tmeet executable with the same precedence as collectMeetings
 * (explicit path, TMEET_BIN, Host resolveExecutable, known desktop profiles).
 * Resolves to null when nothing is available; a caller abort rejects with
 * AbortError. Never throws for a missing capability or CLI.
 * @param {{ subprocess?: object, signal?: AbortSignal, executable?: string }} [options]
 * @returns {Promise<string | null>}
 */
export async function resolveTmeetExecutable(options = {}) {
  const { subprocess, signal, executable } = options ?? {}
  if (signal?.aborted) throw abortError()
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await resolveTmeet(subprocess, controller.signal, executable)
  } catch (error) {
    if (signal?.aborted && error?.name !== 'AbortError') throw abortError()
    throw error
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Spawn one tmeet invocation and collect its exit code and decoded streams.
 * @param {{ spawn: Function }} subprocess
 * @param {string} executable
 * @param {string[]} args
 * @param {AbortSignal} signal
 * @returns {Promise<{ exitCode: number | null, signal: string | null, stdout: string, stderr: string }>}
 */
async function runTmeet(subprocess, executable, args, signal) {
  const handle = await guard(
    Promise.resolve().then(() =>
      subprocess.spawn({
        argv: [executable, ...args],
        cwd: homedir(),
        stdio: { stdin: 'ignore', stdout: { maxBytes: MAX_BYTES }, stderr: { maxBytes: 65536 } },
        graceMs: 5000,
        signal,
      }),
    ),
    signal,
  )
  const done = await guard(Promise.resolve(handle?.done), signal)
  const stdout = streamText(handle?.collected?.stdout)
  const stderr = streamText(handle?.collected?.stderr)
  return {
    exitCode: typeof done?.exitCode === 'number' ? done.exitCode : null,
    signal: typeof done?.signal === 'string' ? done.signal : null,
    stdout,
    stderr,
  }
}

/**
 * Find the end of the bracket group that opens at `start`, ignoring brackets
 * inside JSON strings. Returns -1 when the group is never closed.
 * @param {string} text
 * @param {number} start
 * @returns {number}
 */
function matchingBracket(text, start) {
  const open = text[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === open) depth += 1
    else if (ch === close) {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/**
 * Extract every JSON value embedded in CLI output. tmeet occasionally prints
 * notices or update hints around the response, so a whole-output
 * `JSON.parse` is tried first and balanced `{...}`/`[...]` groups are then
 * scanned in order. Groups that do not parse are skipped.
 * @param {string} text
 * @returns {unknown[]}
 */
export function extractJsonValues(text) {
  const values = []
  if (typeof text !== 'string') return values
  const trimmed = text.trim()
  if (trimmed.length === 0) return values
  try {
    values.push(JSON.parse(trimmed))
    return values
  } catch {
    // Fall through to the scan.
  }
  for (let start = 0; start < text.length; start += 1) {
    const ch = text[start]
    if (ch !== '{' && ch !== '[') continue
    const end = matchingBracket(text, start)
    if (end === -1) continue
    try {
      values.push(JSON.parse(text.slice(start, end + 1)))
      start = end
    } catch {
      // Not JSON after all (a log line with braces); keep scanning.
    }
  }
  return values
}

/** Read the next-page cursor from one response object. */
function tokenOf(source) {
  if (!source || typeof source !== 'object') return ''
  for (const key of TOKEN_KEYS) {
    const value = source[key]
    if (typeof value === 'string' && value.trim().length > 0) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

/**
 * Whether an unlabelled array could be a meeting list. An empty array is
 * always acceptable (a day without meetings); a non-empty array of unrelated
 * JSON objects is not a meeting response and must not silently become one.
 * @param {unknown[]} items
 * @returns {boolean}
 */
function looksLikeMeetingList(items) {
  if (items.length === 0) return true
  return items.some((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false
    const source = item.meeting_info && typeof item.meeting_info === 'object' ? item.meeting_info : item
    return (
      'meeting_id' in source ||
      'meetingId' in source ||
      'id' in source ||
      'start_time' in source ||
      'startTime' in source
    )
  })
}

/**
 * Locate the meeting array and cursor in one parsed JSON value.
 * @param {unknown} value
 * @param {number} depth
 * @returns {{ items: unknown[], nextPageToken: string } | null}
 */
function readPage(value, depth) {
  if (depth > 6 || value === null || value === undefined) return null
  if (Array.isArray(value)) return looksLikeMeetingList(value) ? { items: value, nextPageToken: '' } : null
  if (typeof value !== 'object') return null
  for (const key of LIST_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue
    const list = value[key]
    if (Array.isArray(list)) return { items: list, nextPageToken: tokenOf(value) }
    // Some responses spell an empty list as null instead of [].
    if (list === null && key === 'meeting_info_list') return { items: [], nextPageToken: tokenOf(value) }
    if (list && typeof list === 'object') {
      const inner = readPage(list, depth + 1)
      if (inner !== null) return { items: inner.items, nextPageToken: inner.nextPageToken || tokenOf(value) }
    }
  }
  for (const key of CONTAINER_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue
    const inner = readPage(value[key], depth + 1)
    if (inner !== null) return { items: inner.items, nextPageToken: inner.nextPageToken || tokenOf(value) }
  }
  return null
}

/**
 * Parse one page of tmeet stdout.
 * @param {string} text - raw stdout, possibly with non-JSON lines around the payload.
 * @returns {{ items: unknown[], nextPageToken: string } | null} null when no meeting list can be found.
 */
export function parseMeetingOutput(text) {
  for (const value of extractJsonValues(text)) {
    const page = readPage(value, 0)
    if (page !== null) return page
  }
  return null
}

/**
 * Convert a time value to epoch milliseconds.
 * Seconds (around 1.7e9), milliseconds (around 1.7e12), microseconds
 * (around 1.7e15) and ISO strings are accepted; anything unusable is null.
 * @param {unknown} value
 * @returns {number | null}
 */
export function toEpochMs(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null
  let numeric = null
  if (typeof value === 'number') numeric = value
  else if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.length === 0) return null
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) numeric = Number(trimmed)
    else {
      const parsed = Date.parse(trimmed)
      return Number.isFinite(parsed) ? parsed : null
    }
  }
  if (numeric === null || !Number.isFinite(numeric) || numeric <= 0) return null
  let ms = numeric
  if (numeric >= 1e17) ms = numeric / 1e6 // nanoseconds
  else if (numeric >= 1e14) ms = numeric / 1e3 // microseconds
  else if (numeric < 1e11) ms = numeric * 1000 // seconds
  return Number.isFinite(ms) ? ms : null
}

/** Coerce an id/subject-ish scalar to trimmed text. */
function textOf(value) {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

/** First finite number among `keys`, accepting numeric strings. */
function numberOf(source, keys) {
  for (const key of keys) {
    const value = source[key]
    if (value === null || value === undefined || value === '') continue
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value.trim())
  }
  return null
}

/**
 * Normalise one raw meeting record to the minimal shape the report UI uses.
 *
 * Privacy minimisation: the vendor's meeting code and organizer/creator
 * identities are deliberately dropped here even though the CLI returns them.
 * Only `{ id, subject, start, end, durationMinutes }` is retained (`id` is
 * the opaque meeting_id used for deduplication and as the renderer's key).
 * @param {unknown} raw - a `meeting_info_list` entry (optionally wrapped in `meeting_info`).
 * @returns {{ id: string, subject: string, start: number, end: number, durationMinutes: number } | null}
 *          null when the record has no usable id or start time.
 */
export function normaliseMeeting(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw.meeting_info && typeof raw.meeting_info === 'object' && !Array.isArray(raw.meeting_info) ? raw.meeting_info : raw
  const id = textOf(source.meeting_id ?? source.meetingId ?? source.id)
  if (!id) return null
  const start = toEpochMs(source.start_time ?? source.startTime ?? source.start)
  if (start === null) return null
  const subject = textOf(source.subject ?? source.meeting_subject ?? source.title) || DEFAULT_SUBJECT
  const endRaw = toEpochMs(source.end_time ?? source.endTime ?? source.end)

  let end
  let durationMinutes
  if (endRaw !== null && endRaw >= start) {
    end = endRaw
    durationMinutes = Math.round((end - start) / 60000)
  } else {
    // No usable end time: fall back to an explicit minute count when present,
    // otherwise the meeting is a zero-length marker at its start.
    const explicit = numberOf(source, ['durationMinutes', 'duration_minutes', 'duration_min', 'duration'])
    durationMinutes = explicit !== null && explicit >= 0 ? Math.round(explicit) : 0
    end = start + durationMinutes * 60000
  }
  return { id, subject, start, end, durationMinutes }
}

/**
 * Normalise, dedupe by id (first occurrence wins), optionally keep only
 * meetings whose start falls in `window`, and sort by start ascending.
 *
 * The window, when given, is half-open `[from, to)`: a meeting that starts at
 * local midnight belongs to the day, one that starts exactly at the next
 * local midnight belongs to the following day. Only the start is tested — a
 * meeting that begins late in the day and runs past midnight is still the
 * day's meeting, while one that began before midnight is not.
 * @param {unknown[]} items
 * @param {{ from: number, to: number }} [window]
 * @returns {Array<object>}
 */
export function normaliseMeetings(items, window) {
  const byId = new Map()
  for (const raw of Array.isArray(items) ? items : []) {
    const meeting = normaliseMeeting(raw)
    if (meeting === null) continue
    if (!byId.has(meeting.id)) byId.set(meeting.id, meeting)
  }
  let meetings = [...byId.values()]
  if (window && Number.isFinite(window.from) && Number.isFinite(window.to)) {
    meetings = meetings.filter((meeting) => meeting.start >= window.from && meeting.start < window.to)
  }
  return meetings.sort((a, b) => a.start - b.start)
}

/**
 * Collect the already-ended meetings of one local calendar day through the
 * injected `tmeet` CLI. Never throws for CLI failures; only a caller abort is
 * rethrown as an AbortError. After pagination, merging, dedupe and
 * normalisation only meetings with `start >= window.from && start < window.to`
 * are returned, sorted by start; each object is `{ id, subject, start, end,
 * durationMinutes }` (no code, no organizer).
 *
 * @param {object} options
 * @param {{ resolveExecutable: Function, spawn: Function }} options.subprocess - host subprocess capability.
 * @param {AbortSignal} [options.signal] - plugin/session lifetime; aborting rejects with AbortError.
 * @param {string} options.date - local calendar day, `YYYY-MM-DD`.
 * @param {string} [options.executable] - optional absolute tmeet path, used instead of `resolveExecutable('tmeet')`.
 * @param {number} [options.timeoutMs] - whole-collection budget; defaults to 15000 ms.
 * @returns {Promise<{ ok: true, meetings: Array<object> } | { ok: false, meetings: [], code: 'not-installed'|'not-logged-in'|'timeout'|'bad-json'|'failed', error: string }>}
 */
export async function collectMeetings(options = {}) {
  const { subprocess, signal, date, executable: preferred, timeoutMs } = options ?? {}
  if (signal?.aborted) throw abortError()

  let window
  try {
    window = dayWindow(date)
  } catch (error) {
    return failure('failed', `invalid date: ${messageOf(error)}`)
  }
  if (
    !subprocess ||
    typeof subprocess.resolveExecutable !== 'function' ||
    typeof subprocess.spawn !== 'function'
  ) {
    return failure('failed', 'subprocess capability is not available')
  }

  const controller = new AbortController()
  let timedOut = false
  const budget = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS
  const timer = setTimeout(() => {
    if (controller.signal.aborted) return
    timedOut = true
    controller.abort()
  }, budget)
  const onCallerAbort = () => {
    if (!controller.signal.aborted) controller.abort()
  }
  if (signal) signal.addEventListener('abort', onCallerAbort, { once: true })

  try {
    const executable = await resolveTmeet(subprocess, controller.signal, preferred)
    if (executable === null) return failure('not-installed', 'tmeet CLI is not installed or not on PATH')

    const baseArgs = [
      'meeting',
      'list-ended',
      '--start',
      new Date(window.from).toISOString(),
      '--end',
      new Date(window.to).toISOString(),
      '--page-size',
      String(PAGE_SIZE),
      '--format',
      'json',
    ]

    const collected = []
    const seenTokens = new Set()
    let token = ''
    let pages = 0
    while (pages < MAX_PAGES) {
      const args = token ? [...baseArgs, '--page-token', token] : baseArgs
      pages += 1
      const run = await runTmeet(subprocess, executable, args, controller.signal)
      const detail = [run.stderr, run.stdout].map((part) => part.trim()).filter(Boolean).join('\n')
      if (run.exitCode !== 0) {
        if (LOGIN_PATTERN.test(detail)) {
          return failure('not-logged-in', clip(detail) || 'tmeet is not logged in')
        }
        if (TIMEOUT_PATTERN.test(detail)) {
          return failure('timeout', clip(detail) || `tmeet timed out after ${budget} ms`)
        }
        return failure(
          'failed',
          clip(detail) || `tmeet exited with code ${run.exitCode ?? 'none'}${run.signal ? ` (${run.signal})` : ''}`,
        )
      }

      const page = parseMeetingOutput(run.stdout)
      if (page === null) {
        if (LOGIN_PATTERN.test(detail)) {
          return failure('not-logged-in', clip(detail) || 'tmeet is not logged in')
        }
        return failure('bad-json', 'tmeet returned output that is not a meeting list')
      }
      collected.push(...page.items)

      const next = page.nextPageToken
      // An empty or repeated cursor ends the walk; a token equal to the one
      // just used is the same guard in case the CLI echoes it back.
      if (!next || next === token || seenTokens.has(next)) break
      seenTokens.add(next)
      token = next
    }

    return { ok: true, meetings: normaliseMeetings(collected, window) }
  } catch (error) {
    if (signal?.aborted) throw abortError()
    if (timedOut || error?.name === 'AbortError') {
      return failure('timeout', `tmeet did not finish within ${budget} ms`)
    }
    return failure('failed', clip(messageOf(error)))
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onCallerAbort)
  }
}
