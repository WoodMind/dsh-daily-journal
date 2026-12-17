/**
 * Read-only tmeet adapter against a fake subprocess.
 *
 * The CLI is never executed for real here: every answer (success, login
 * failure, broken JSON, hung process) comes from the stub below, shaped like
 * the Host `subprocess` capability (`resolveExecutable` + `spawn` returning
 * `done` and `collected.stdout.readFrom(0).text`).
 */
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MAX_SUMMARY_MEETINGS,
  SUMMARY_MAX_CHARS,
  SUMMARY_MEETING_TIMEOUT_MS,
  SUMMARY_POINTS_MAX_CHARS,
  SUMMARY_TIMEOUT_MS,
  candidateExecutables,
  collectMeetings,
  extractJsonValues,
  isExecutableFile,
  normaliseMeeting,
  normaliseMeetings,
  parseMinuteOutput,
  parseMeetingOutput,
  pickMinuteSummary,
  toEpochMs,
} from '../lib/meetings.js'
import { dayWindow } from '../lib/dates.js'

let failures = 0
function check(label, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) {
    console.log(`ok   ${label}`)
  } else {
    failures += 1
    console.log(`FAIL ${label}\n     got:      ${a}\n     expected: ${e}`)
  }
}

const DATE = '2026-12-16'
const DAY = dayWindow(DATE)
/** Epoch milliseconds for a local clock time on the day under test. */
const localMs = (hour, minute = 0) => DAY.from + (hour * 60 + minute) * 60 * 1000
/** Epoch seconds for the same instant, as tmeet's raw JSON reports it. */
const localSec = (hour, minute = 0) => localMs(hour, minute) / 1000
const savedBin = process.env.TMEET_BIN
delete process.env.TMEET_BIN

/**
 * A fake Host subprocess. `respond(request, index)` may return
 * `{ stdout, stderr, exitCode, signal }` per list-ended call; without it every
 * list call gets the fixed `stdout`/`stderr`/`exitCode`. `hang` keeps `done`
 * pending until the request signal aborts (`hangMode: 'ignore'` ignores the
 * signal entirely). `minutes(request, index)` answers `minutes get` calls
 * (default: a success envelope with an empty minutes array); it may also
 * return `{ hang: true, hangMode }` / `{ spawnError }` / `{ doneError }`.
 * List calls are recorded in `spawns`, minutes calls in `minuteSpawns`.
 */
function fakeSubprocess({
  stdout = '',
  stderr = '',
  exitCode = 0,
  executable = '/fake/tmeet',
  resolveError = null,
  respond = null,
  hang = false,
  hangMode = 'resolve',
  spawnError = null,
  doneError = null,
  minutes = null,
} = {}) {
  const spawns = []
  const minuteSpawns = []
  const resolveCalls = []
  const emptyMinutes = JSON.stringify({ message: 'success', data: { minutes: [] } })
  return {
    spawns,
    minuteSpawns,
    resolveCalls,
    async resolveExecutable(name, ...rest) {
      resolveCalls.push([name, ...rest])
      if (resolveError) throw resolveError
      return executable
    },
    spawn(request) {
      const isMinutes = Array.isArray(request.argv) && request.argv[1] === 'minutes' && request.argv[2] === 'get'
      if (isMinutes) minuteSpawns.push(request)
      else spawns.push(request)
      if (spawnError) throw spawnError
      const stream = (value) => ({ readFrom: () => ({ text: value, nextOffset: value.length, lossy: false }) })
      let done
      let reply = isMinutes
        ? { stdout: emptyMinutes, stderr: '', exitCode: 0, doneError: null }
        : { stdout, stderr, exitCode, doneError }
      let hangHere = !isMinutes && hang
      let mode = hangMode
      if (isMinutes) {
        if (typeof minutes === 'function') {
          reply = minutes(request, minuteSpawns.length - 1) ?? {}
          hangHere = reply.hang === true
          mode = reply.hangMode ?? 'resolve'
        }
      } else if (!hang && typeof respond === 'function') {
        reply = respond(request, spawns.length - 1)
      }
      if (reply.spawnError) throw reply.spawnError
      if (hangHere) {
        done =
          mode === 'ignore'
            ? new Promise(() => {})
            : new Promise((resolve) => {
                request.signal.addEventListener('abort', () => resolve({ exitCode: null, signal: 'SIGTERM' }), { once: true })
              })
      } else {
        done = reply.doneError
          ? Promise.reject(reply.doneError)
          : Promise.resolve({ exitCode: reply.exitCode ?? 0, signal: reply.signal ?? null })
      }
      return { done, collected: { stdout: stream(reply.stdout ?? ''), stderr: stream(reply.stderr ?? '') } }
    },
  }
}

/** Build a meeting_info_list entry. */
function meeting(id, start, end, extra = {}) {
  return { meeting_id: id, meeting_code: `code-${id}`, subject: `会议 ${id}`, start_time: start, end_time: end, ...extra }
}

/** JSON stdout page with a cursor. */
function page(items, next = '') {
  return JSON.stringify({ meeting_info_list: items, next_page_token: next, total_count: items.length })
}

// ------------------------------------------------------------ pure helpers ---
check('toEpochMs reads seconds as epoch ms', toEpochMs(localSec(4, 40)), localMs(4, 40))
check('toEpochMs passes milliseconds through', toEpochMs(localMs(4, 40)), localMs(4, 40))
check('toEpochMs reads microseconds', toEpochMs(localMs(4, 40) * 1000), localMs(4, 40))
check('toEpochMs reads a numeric string of seconds', toEpochMs(`${localSec(4, 40)}`), localMs(4, 40))
check('toEpochMs parses an ISO string', toEpochMs('2026-12-16T10:00:00+08:00'), Date.parse('2026-12-16T10:00:00+08:00'))
check('toEpochMs rejects garbage', [toEpochMs('soon'), toEpochMs(''), toEpochMs(null), toEpochMs(0), toEpochMs(true)], [null, null, null, null, null])

check('parseMeetingOutput rejects empty output', parseMeetingOutput(''), null)
check('parseMeetingOutput rejects non-JSON noise', parseMeetingOutput('tmeet: nothing to see'), null)
check('parseMeetingOutput rejects unrelated JSON', parseMeetingOutput('{"hello":"world"}'), null)
check(
  'parseMeetingOutput reads the documented envelope',
  parseMeetingOutput(JSON.stringify({ meeting_info_list: [], next_page_token: 'abc' })),
  { items: [], nextPageToken: 'abc' },
)
check('normaliseMeeting skips a record without an id', normaliseMeeting({ start_time: localSec(4, 40) }), null)
check('normaliseMeeting skips a record without a start', normaliseMeeting({ meeting_id: 'x' }), null)
const minimal = normaliseMeeting({
  meeting_id: 'z1',
  meeting_code: '987 654 321',
  subject: ' 评审 ',
  start_time: DAY.from / 1000,
  end_time: DAY.from / 1000 + 3600,
  creator: [{ user_name: '张三', userid: 'u-1' }],
  organizer: '王五',
  host: { name: '李四' },
})
check('normaliseMeeting returns only the five UI fields', Object.keys(minimal), ['id', 'subject', 'start', 'end', 'durationMinutes'])
check('normaliseMeeting drops code and organizer identities', /987|张三|王五|李四/.test(JSON.stringify(minimal)), false)
check('normaliseMeeting keeps the subject trimmed', minimal.subject, '评审')
const embedded = extractJsonValues('warn: {not json}\n[info] step 1\n{"a":1}\ntrailer')
check('extractJsonValues skips brace-looking log lines and keeps the JSON object', embedded, [{ a: 1 }])

// ---------------------------------------------------------- first real run ---
const sampleFake = fakeSubprocess({
  stdout: JSON.stringify({
    meeting_info_list: [
      meeting('m2', localSec(7, 40), localSec(8, 40), { subject: '项目复盘', creator: [{ user_name: '李四' }] }),
      meeting('m1', localSec(4, 40), localSec(5, 10), { subject: '   ', meeting_code: 123456789 }),
    ],
    next_page_token: '',
  }),
})
const sample = await collectMeetings({ subprocess: sampleFake, date: DATE })
check('collect succeeds on the standard envelope', sample.ok, true)
check('collect returns only meetings on success', Object.keys(sample).sort(), ['meetings', 'ok'])
check('collect sorts meetings by start ascending', sample.meetings.map((m) => m.id), ['m1', 'm2'])
check(
  'normalises a meeting to the minimal UI shape (no code, no organizer)',
  sample.meetings[0],
  {
    id: 'm1',
    subject: '线上会议',
    start: localMs(4, 40),
    end: localMs(5, 10),
    durationMinutes: 30,
    summary: '',
    summaryStatus: 'empty',
  },
)
check('the returned meeting keys are the five UI fields plus the two summary fields', Object.keys(sample.meetings[1]), ['id', 'subject', 'start', 'end', 'durationMinutes', 'summary', 'summaryStatus'])
check('a vendor meeting code is not retained', 'code' in sample.meetings[0], false)
check('creator/organizer identities are not retained', ['creator', 'organizer', 'host'].some((key) => key in sample.meetings[1]), false)
check('keeps a meaningful subject', sample.meetings[1].subject, '项目复盘')
check('computes duration from the timestamps', sample.meetings[1].durationMinutes, 60)
check('resolves the executable by name through subprocess', sampleFake.resolveCalls.map((call) => call[0]), ['tmeet'])
check(
  'passes the documented CLI arguments',
  sampleFake.spawns[0].argv,
  [
    '/fake/tmeet',
    'meeting',
    'list-ended',
    '--start',
    new Date(DAY.from).toISOString(),
    '--end',
    new Date(DAY.to).toISOString(),
    '--page-size',
    '30',
    '--format',
    'json',
  ],
)
check('never gives the CLI a stdin', sampleFake.spawns[0].stdio.stdin, 'ignore')
check('runs tmeet outside the plugin directory', typeof sampleFake.spawns[0].cwd, 'string')

// --------------------------------------------------- timestamp/title edges ---
const edges = await collectMeetings({
  subprocess: fakeSubprocess({
    stdout: JSON.stringify({
      meeting_info_list: [
        { meeting_id: 'ms', meeting_code: '111', subject: '毫秒', start_time: localMs(8, 40), end_time: localMs(9, 40) },
        {
          meeting_id: 'iso',
          meeting_code: '222',
          subject: 'ISO',
          start_time: new Date(localMs(10)).toISOString(),
          end_time: new Date(localMs(10, 45)).toISOString(),
        },
        { meeting_id: 'dur', subject: '只有时长', start_time: localSec(5, 40), duration_minutes: '25' },
        { meeting_id: 'none', subject: '什么都没有', start_time: localSec(5, 40) },
        { meeting_id: 'short', subject: '倒挂', start_time: localSec(5, 40), end_time: localSec(4, 20), durationMinutes: 10 },
      ],
    }),
  }),
  date: DATE,
})
const edgeById = Object.fromEntries(edges.meetings.map((m) => [m.id, m]))
check('ms timestamps pass through', [edgeById.ms.start, edgeById.ms.end, edgeById.ms.durationMinutes], [localMs(8, 40), localMs(9, 40), 60])
check(
  'ISO timestamps are parsed',
  [edgeById.iso.start, edgeById.iso.durationMinutes],
  [localMs(10), 45],
)
check(
  'a missing end falls back to an explicit minute count',
  [edgeById.dur.subject, edgeById.dur.end, edgeById.dur.durationMinutes],
  ['只有时长', localMs(5, 40) + 25 * 60000, 25],
)
check('a record with neither end nor duration is kept zero-length', [edgeById.none.end, edgeById.none.durationMinutes], [localMs(5, 40), 0])
check('an end before the start falls back to the explicit duration', [edgeById.short.end, edgeById.short.durationMinutes], [localMs(5, 40) + 10 * 60000, 10])
check('no edge record carries anything beyond the five UI fields plus summary fields', edges.meetings.every((m) => Object.keys(m).join(',') === 'id,subject,start,end,durationMinutes,summary,summaryStatus'), true)

// ------------------------------------------------- local-day window filter ---
// The day window is local midnight to next local midnight, half-open. Only
// the start decides membership; the CLI's own range is never trusted alone,
// and filtering happens after both pages have been merged.
const fromSec = DAY.from / 1000
const toSec = DAY.to / 1000
const windowFake = fakeSubprocess({
  respond: (_request, index) => {
    if (index === 0) {
      return {
        stdout: page(
          [
            meeting('before-day', fromSec - 60, fromSec + 1800), // started yesterday 23:59
            meeting('at-from', fromSec, fromSec + 1800), // starts exactly at local midnight
            meeting('tomorrow', toSec + 3600, toSec + 7200), // starts the next day
          ],
          'w1',
        ),
      }
    }
    return {
      stdout: page([
        meeting('at-to', toSec, toSec + 1800), // starts exactly at next local midnight
        meeting('late', toSec - 1800, toSec + 1800), // starts today 23:30, runs past midnight
        meeting('at-from', fromSec, fromSec + 1800), // duplicate from page 1
      ]),
    }
  },
})
const windowed = await collectMeetings({ subprocess: windowFake, date: DATE })
check('the boundary fixture really spans two pages', windowFake.spawns.length, 2)
check(
  'keeps only starts in [local midnight, next local midnight), deduped and sorted after merging pages',
  windowed.meetings.map((m) => m.id),
  ['at-from', 'late'],
)
check('a meeting that began before the day is excluded even when it ends inside', windowed.meetings.some((m) => m.id === 'before-day'), false)
check('a meeting starting exactly at next midnight is excluded', windowed.meetings.some((m) => m.id === 'at-to'), false)
check('a later day start is excluded', windowed.meetings.some((m) => m.id === 'tomorrow'), false)
check('a meeting that starts today and crosses midnight is kept', windowed.meetings.at(-1).id, 'late')
check('the kept midnight meeting starts exactly at window.from', windowed.meetings[0].start, DAY.from)

const mixedWindow = [
  meeting('before', fromSec - 3600, fromSec - 1800),
  meeting('on-start', fromSec, fromSec + 60),
  meeting('on-end', toSec - 60, toSec),
  meeting('after', toSec, toSec + 60),
]
check('normaliseMeetings without a window keeps every record', normaliseMeetings(mixedWindow).map((m) => m.id), ['before', 'on-start', 'on-end', 'after'])
check('normaliseMeetings applies a half-open start window when given', normaliseMeetings(mixedWindow, DAY).map((m) => m.id), ['on-start', 'on-end'])

// ---------------------------------------------------- tolerant response -----
const bare = await collectMeetings({ subprocess: fakeSubprocess({ stdout: JSON.stringify([meeting('a', localSec(4, 40), localSec(4, 50))]) }), date: DATE })
check('accepts a bare array response', [bare.ok, bare.meetings.length, bare.meetings[0]?.id], [true, 1, 'a'])

const unrelatedArray = await collectMeetings({ subprocess: fakeSubprocess({ stdout: JSON.stringify([{ hello: 'world' }]) }), date: DATE })
check('a non-empty array of unrelated JSON is not mistaken for meetings', [unrelatedArray.ok, unrelatedArray.code], [false, 'bad-json'])
const nullList = await collectMeetings({ subprocess: fakeSubprocess({ stdout: JSON.stringify({ meeting_info_list: null }) }), date: DATE })
check('a null meeting_info_list means an empty day', [nullList.ok, nullList.meetings.length], [true, 0])

const nested = await collectMeetings({
  subprocess: fakeSubprocess({ stdout: JSON.stringify({ data: { meeting_info_list: [meeting('n1', localSec(4, 40), localSec(4, 50))] } }) }),
  date: DATE,
})
check('accepts a meeting list nested under data', [nested.ok, nested.meetings.length, nested.meetings[0]?.id], [true, 1, 'n1'])

const nestedRespond = () => {
  let n = 0
  return fakeSubprocess({
    respond: () => {
      n += 1
      if (n === 1) return { stdout: JSON.stringify({ response: { meetings: [meeting('p1', localSec(4, 40), localSec(4, 50))], next_page_token: 'nx' } }) }
      return { stdout: JSON.stringify({ response: { meetings: [meeting('p2', localSec(5, 40), localSec(5, 50))] } }) }
    },
  })
}
const nestedPaged = await collectMeetings({ subprocess: nestedRespond(), date: DATE })
check('accepts meetings nested under response and keeps its cursor', nestedPaged.meetings.map((m) => m.id), ['p1', 'p2'])

const noisy = await collectMeetings({
  subprocess: fakeSubprocess({
    stdout:
      'tmeet: checking for updates...\n' +
      '[meeting] fetching {range} now\n' +
      JSON.stringify({ meeting_info_list: [meeting('q1', localSec(4, 40), localSec(4, 50), { subject: '讨论 {A} 与 [B] 和 "引号"' })] }) +
      '\n(done)\n',
  }),
  date: DATE,
})
check('extracts JSON surrounded by non-JSON lines', [noisy.ok, noisy.meetings.length], [true, 1])
check('keeps braces inside a JSON string intact', noisy.meetings[0]?.subject, '讨论 {A} 与 [B] 和 "引号"')

// ------------------------------------------------------------- pagination ---
const paged = fakeSubprocess({
  respond: (_request, index) => {
    if (index === 0) return { stdout: page([meeting('m1', localSec(4, 40), localSec(4, 50))], 't1') }
    if (index === 1) return { stdout: page([meeting('m1', localSec(4, 40), localSec(4, 50)), meeting('m2', localSec(5, 40), localSec(5, 50))], 't2') }
    return { stdout: page([meeting('m2', localSec(5, 40), localSec(5, 50)), meeting('m3', localSec(6, 40), localSec(6, 50))]) }
  },
})
const multi = await collectMeetings({ subprocess: paged, date: DATE })
check('reads every page', paged.spawns.length, 3)
check('dedupes ids across pages and sorts', multi.meetings.map((m) => m.id), ['m1', 'm2', 'm3'])
check('first request has no page token', paged.spawns[0].argv.includes('--page-token'), false)
check('second request carries --page-token t1', paged.spawns[1].argv.slice(-2), ['--page-token', 't1'])
check('third request carries --page-token t2', paged.spawns[2].argv.slice(-2), ['--page-token', 't2'])
check('later pages still carry the day window', paged.spawns[2].argv.includes(new Date(DAY.from).toISOString()), true)

const capped = fakeSubprocess({ respond: (_request, index) => ({ stdout: page([meeting(`c${index}`, localSec(4, 40) + index * 60, localSec(4, 50) + index * 60)], `tok-${index + 1}`) }) })
const cappedResult = await collectMeetings({ subprocess: capped, date: DATE })
check('stops after five pages even when a cursor remains', [capped.spawns.length, cappedResult.ok, cappedResult.meetings.length], [5, true, 5])

const looped = fakeSubprocess({ respond: (_request, index) => ({ stdout: page([meeting(`l${index}`, localSec(4, 40) + index * 60, localSec(4, 50) + index * 60)], 'same') }) })
const loopResult = await collectMeetings({ subprocess: looped, date: DATE })
check('stops when a cursor repeats', [looped.spawns.length, loopResult.ok, loopResult.meetings.length], [2, true, 2])

const pingPong = fakeSubprocess({
  respond: (_request, index) => ({ stdout: page([meeting(`p${index}`, localSec(4, 40) + index * 60, localSec(4, 50) + index * 60)], ['A', 'B', 'A'][index] ?? 'B') }),
})
const pingPongResult = await collectMeetings({ subprocess: pingPong, date: DATE })
check('stops when a cursor cycles back to an earlier token', [pingPong.spawns.length, pingPongResult.ok], [3, true])

const altToken = fakeSubprocess({
  respond: (_request, index) => {
    if (index === 0) return { stdout: JSON.stringify({ meetings: [meeting('k1', localSec(4, 40), localSec(4, 50))], page_token: 'p2' }) }
    return { stdout: JSON.stringify({ meetings: [meeting('k2', localSec(5, 40), localSec(5, 50))], page_token: '' }) }
  },
})
const altResult = await collectMeetings({ subprocess: altToken, date: DATE })
check('accepts page_token as the next cursor', [altToken.spawns.length, altResult.meetings.map((m) => m.id)], [2, ['k1', 'k2']])

const emptyPage = await collectMeetings({ subprocess: fakeSubprocess({ stdout: JSON.stringify({ meeting_info_list: [], next_page_token: '' }) }), date: DATE })
check('an empty list is success, not a failure', [emptyPage.ok, emptyPage.meetings.length], [true, 0])

// ------------------------------------------------------ no stdout clipping ---
// A maximum-size page (30 meetings) with long subjects must survive the
// subprocess stream and the parser byte-for-byte; only error text is clipped.
const longSubject = '季度复盘纪要'.repeat(60)
const fullPage = JSON.stringify({
  meeting_info_list: Array.from({ length: 30 }, (_, i) =>
    meeting(`full-${i}`, localSec(4, 40) + i * 60, localSec(4, 50) + i * 60, { subject: `${longSubject}-${i}`, creator: [{ user_name: 'x' }] }),
  ),
  next_page_token: '',
})
check('a maximum-size page is far below the 4 MiB stdout cap', Buffer.byteLength(fullPage) < (4 << 20), true)
const full = await collectMeetings({ subprocess: fakeSubprocess({ stdout: fullPage }), date: DATE })
check('a full normal page is not truncated', [full.ok, full.meetings.length, full.meetings[29]?.subject === `${longSubject}-29`], [true, 30, true])
check('the first subject is intact too', full.meetings[0]?.subject, `${longSubject}-0`)

// ------------------------------------------------------ environment order ---
process.env.TMEET_BIN = '/env/tmeet'
const envFake = fakeSubprocess({ stdout: page([meeting('e1', localSec(4, 40), localSec(4, 50))]) })
await collectMeetings({ subprocess: envFake, date: DATE })
check('TMEET_BIN overrides resolveExecutable', [envFake.spawns[0].argv[0], envFake.resolveCalls.length], ['/env/tmeet', 0])
const preferredFake = fakeSubprocess({ stdout: page([meeting('e2', localSec(4, 40), localSec(4, 50))]) })
await collectMeetings({ subprocess: preferredFake, date: DATE, executable: '/opt/tmeet' })
check('executable option overrides TMEET_BIN', preferredFake.spawns[0].argv[0], '/opt/tmeet')
delete process.env.TMEET_BIN

// Not installed + fallback candidates need a HOME without a real install.
const fakeHome = await mkdtemp(join(tmpdir(), 'dsh-meet-home-'))
const previousHome = process.env.HOME
try {
  process.env.HOME = fakeHome
  check('fake home has no fallback candidates on disk', candidateExecutables().map(isExecutableFile).every((ok) => !ok), true)

  const missing = await collectMeetings({ subprocess: fakeSubprocess({ executable: null }), date: DATE })
  check('a null resolveExecutable result is not-installed', [missing.ok, missing.code, missing.meetings], [false, 'not-installed', []])

  const thrown = await collectMeetings({ subprocess: fakeSubprocess({ resolveError: new Error('ENOENT: tmeet') }), date: DATE })
  check('a throwing resolveExecutable is not-installed', [thrown.ok, thrown.code], [false, 'not-installed'])
  check('not-installed carries an error message', typeof thrown.error, 'string')

  // Install a fake shim in the fake DSH profile and expect the fallback to win.
  const shim = join(fakeHome, '.dsh', 'profiles', 'desktop', 'node_modules', '.bin', 'tmeet')
  await mkdir(join(shim, '..'), { recursive: true })
  await writeFile(shim, '#!/bin/sh\nexit 0\n')
  await chmod(shim, 0o644)
  const notExecutable = await collectMeetings({ subprocess: fakeSubprocess({ executable: null }), date: DATE })
  check('a non-executable candidate is skipped', notExecutable.code, 'not-installed')
  await chmod(shim, 0o755)
  check('the npm shim is a fallback candidate', candidateExecutables()[0], shim)
  const fallbackFake = fakeSubprocess({ executable: null, stdout: page([meeting('fb', localSec(4, 40), localSec(4, 50))]) })
  const fallback = await collectMeetings({ subprocess: fallbackFake, date: DATE })
  check('a known existing executable is used when resolution fails', [fallback.ok, fallbackFake.spawns[0]?.argv[0]], [true, shim])
} finally {
  process.env.HOME = previousHome
  await rm(fakeHome, { recursive: true, force: true })
}

// ------------------------------------------------------- CLI error matrix ---
const loginFake = fakeSubprocess({ exitCode: 1, stderr: "Error: user config is empty, please use 'tmeet auth login'\n" })
const login = await collectMeetings({ subprocess: loginFake, date: DATE })
check('auth login hint is not-logged-in', [login.ok, login.code, login.meetings], [false, 'not-logged-in', []])
check('not-logged-in keeps the CLI hint', login.error.includes("tmeet auth login"), true)

const notLoggedIn = await collectMeetings({ subprocess: fakeSubprocess({ exitCode: 1, stderr: 'Error: Not logged in' }), date: DATE })
check('"Not logged in" is not-logged-in', notLoggedIn.code, 'not-logged-in')

const failed = await collectMeetings({ subprocess: fakeSubprocess({ exitCode: 1, stderr: 'Error: network unreachable\n' }), date: DATE })
check('non-zero exit without login hint is failed', [failed.ok, failed.code, failed.meetings], [false, 'failed', []])
check('failed keeps the stderr message', failed.error.includes('network unreachable'), true)

const silentFail = await collectMeetings({ subprocess: fakeSubprocess({ exitCode: 2 }), date: DATE })
check('a silent non-zero exit is still failed with its code', [silentFail.code, silentFail.error.includes('2')], ['failed', true])

const cliTimeout = await collectMeetings({ subprocess: fakeSubprocess({ exitCode: 1, stderr: 'Error: request timeout after 10s' }), date: DATE })
check('a CLI-reported timeout is code timeout', cliTimeout.code, 'timeout')

for (const [label, stdout] of [
  ['plain text', 'not json at all'],
  ['empty output', ''],
  ['unrelated JSON', '{"hello":"world"}'],
  ['a malformed list', '{"meeting_info_list":"oops"}'],
  ['broken JSON', '{"meeting_info_list": ['],
]) {
  const bad = await collectMeetings({ subprocess: fakeSubprocess({ stdout }), date: DATE })
  check(`bad-json for ${label}`, [bad.ok, bad.code, bad.meetings], [false, 'bad-json', []])
}

const crash = await collectMeetings({ subprocess: fakeSubprocess({ spawnError: new Error('spawn EACCES') }), date: DATE })
check('a synchronous spawn error becomes failed', [crash.ok, crash.code, crash.error.includes('EACCES')], [false, 'failed', true])

const brokenDone = await collectMeetings({ subprocess: fakeSubprocess({ doneError: new Error('ipc broken') }), date: DATE })
check('a rejected done promise becomes failed', [brokenDone.ok, brokenDone.code, brokenDone.error.includes('ipc broken')], [false, 'failed', true])

const badDate = await collectMeetings({ subprocess: fakeSubprocess(), date: '2026-13-40' })
check('an invalid date fails without throwing', [badDate.ok, badDate.code], [false, 'failed'])

const noSubprocess = await collectMeetings({ date: DATE })
check('missing subprocess capability fails without throwing', [noSubprocess.ok, noSubprocess.code], [false, 'failed'])

// ---------------------------------------------------------------- timeouts ---
for (const hangMode of ['ignore', 'resolve']) {
  const fake = fakeSubprocess({ hang: true, hangMode })
  const started = Date.now()
  const timedOut = await collectMeetings({ subprocess: fake, date: DATE, timeoutMs: 40 })
  const elapsed = Date.now() - started
  check(`a hung process (${hangMode}) resolves as timeout`, [timedOut.ok, timedOut.code, timedOut.meetings], [false, 'timeout', []])
  check(`a hung process (${hangMode}) is cut off promptly`, elapsed < 2000, true)
}

const hangingResolve = {
  resolveCalls: 0,
  async resolveExecutable() {
    this.resolveCalls += 1
    return new Promise(() => {})
  },
  spawn() {
    throw new Error('must not spawn after a hung resolveExecutable timed out')
  },
}
const resolveTimeout = await collectMeetings({ subprocess: hangingResolve, date: DATE, timeoutMs: 40 })
check('a hung resolveExecutable is also bounded', [resolveTimeout.ok, resolveTimeout.code], [false, 'timeout'])

// ----------------------------------------------------------- caller abort ----
const controller = new AbortController()
const abortFake = fakeSubprocess({ hang: true, hangMode: 'ignore' })
const aborted = collectMeetings({ subprocess: abortFake, signal: controller.signal, date: DATE, timeoutMs: 5000 })
controller.abort()
let abortCaught = null
try {
  await aborted
} catch (error) {
  abortCaught = error
}
check('a caller abort rejects with AbortError', abortCaught?.name, 'AbortError')

const already = new AbortController()
already.abort()
let earlyCaught = null
const earlyFake = fakeSubprocess({ stdout: page([]) })
try {
  await collectMeetings({ subprocess: earlyFake, signal: already.signal, date: DATE })
} catch (error) {
  earlyCaught = error
}
check('an already-aborted signal never spawns', [earlyCaught?.name, earlyFake.spawns.length, earlyFake.resolveCalls.length], ['AbortError', 0, 0])

// ------------------------------------------------ minutes: pure helpers -----
// Anonymous fixtures shaped like a real `tmeet minutes get --format json`
// response (data.minutes[] with created_at/overview/summary_points/todos).
const minutesEnvelope = (minutes) =>
  JSON.stringify({
    trace_id: 'anon-trace',
    message: 'success',
    data: { has_more: false, meeting_id: 'anon-meeting', minute_id: 'anon-minute', minutes, subject: '匿名会议' },
  })
const minuteRecord = (createdAt, overview, extra = {}) => ({
  created_at: new Date(createdAt).toISOString(),
  minute_id: 'anon-minute-id',
  overview,
  summary_points: 'SECRET_SUMMARY_POINTS',
  todos: [{ content: 'SECRET_TODO', owners: ['匿名同事'] }],
  ...extra,
})
const olderMinute = minuteRecord(localMs(13), '会议主题：匿名主题 发言人：匿名同事 会议摘要：旧摘要不应被选。---', { summary_points: 'OLDER_POINTS' })
const newerMinute = minuteRecord(localMs(14), '会议主题：匿名主题 发言人：匿名同事 会议摘要：   新摘要   第一行\n第二行。---', { summary_points: 'NEWER_POINTS_NOT_USED' })
check('parseMinuteOutput reads the real-shaped envelope', parseMinuteOutput(minutesEnvelope([olderMinute, newerMinute]))?.length, 2)
check('parseMinuteOutput tolerates notices around the JSON', parseMinuteOutput('notice: fetching\n' + minutesEnvelope([olderMinute]) + '\n(done)')?.length, 1)
check('parseMinuteOutput rejects non-JSON noise', parseMinuteOutput('tmeet: nothing to see'), null)
check('parseMinuteOutput rejects broken JSON', parseMinuteOutput('{"data":{"minutes":['), null)
check('parseMinuteOutput rejects an unrelated object', parseMinuteOutput('{"hello":"world"}'), null)
check('parseMinuteOutput rejects a non-array minutes field', parseMinuteOutput('{"data":{"minutes":"oops"}}'), null)
check('parseMinuteOutput treats minutes:null as empty', parseMinuteOutput('{"message":"success","data":{"minutes":null}}'), [])
check('parseMinuteOutput treats a success message without minutes as empty', parseMinuteOutput('{"message":"success","data":{"has_more":false}}'), [])
check('parseMinuteOutput accepts top-level minutes as a tolerance', parseMinuteOutput('{"minutes":[]}'), [])
check(
  'parseMinuteOutput skips an unrelated data object and still finds the real minutes envelope after it',
  parseMinuteOutput('{"data":{"elapsed":1}}\n' + minutesEnvelope([olderMinute, newerMinute]))?.map((m) => m.created_at),
  [olderMinute.created_at, newerMinute.created_at],
)
check(
  'parseMinuteOutput skips an unrelated data object, a non-array minutes field and an error envelope before the real response',
  [
    parseMinuteOutput('{"data":{"elapsed":1}}\n' + minutesEnvelope([olderMinute]))?.length,
    parseMinuteOutput('{"data":{"minutes":"oops"}}\n' + minutesEnvelope([olderMinute]))?.length,
    parseMinuteOutput('{"message":"error","data":[]}\n' + minutesEnvelope([olderMinute]))?.length,
  ],
  [1, 1, 1],
)
check(
  'parseMinuteOutput still returns null when all the JSON values are unrelated',
  [parseMinuteOutput('{"data":{"elapsed":1}}'), parseMinuteOutput('{"data":{"elapsed":1}}\n{"data":{"minutes":"oops"}}')],
  [null, null],
)
check(
  'parseMinuteOutput keeps the success-empty and top-level minutes tolerances after an unrelated data object',
  [
    parseMinuteOutput('{"data":{"elapsed":1}}\n{"message":"success","data":{"has_more":false}}'),
    parseMinuteOutput('{"data":{"elapsed":1}}\n' + JSON.stringify({ minutes: [] })),
  ],
  [[], []],
)
check(
  'parseMinuteOutput treats message success with a non-array minutes field as unusable, not empty',
  [
    parseMinuteOutput('{"message":"success","data":{"minutes":"oops"}}'),
    parseMinuteOutput('{"message":"success","data":{"minutes":{"items":[]}}}'),
  ],
  [null, null],
)
check(
  'parseMinuteOutput skips a success response with a non-array minutes field and still takes a later valid envelope',
  parseMinuteOutput('{"message":"success","data":{"minutes":"oops"}}\n' + minutesEnvelope([olderMinute]))?.length,
  1,
)
check(
  'parseMinuteOutput treats message success with missing/null data or no minutes field as empty',
  [
    parseMinuteOutput('{"message":"success"}'),
    parseMinuteOutput('{"message":"success","data":null}'),
    parseMinuteOutput('{"message":"success","data":{}}'),
  ],
  [[], [], []],
)
check(
  'pickMinuteSummary takes the newest created_at regardless of array order',
  [pickMinuteSummary([olderMinute, newerMinute]), pickMinuteSummary([newerMinute, olderMinute])],
  ['新摘要 第一行 第二行。', '新摘要 第一行 第二行。'],
)
const sameTimeA = minuteRecord(localMs(14), '会议摘要：同时间较早---')
const sameTimeB = minuteRecord(localMs(14), '会议摘要：同时间较晚---')
check(
  'pickMinuteSummary on equal timestamps prefers the later array entry',
  [pickMinuteSummary([sameTimeA, sameTimeB]), pickMinuteSummary([sameTimeB, sameTimeA])],
  ['同时间较晚', '同时间较早'],
)
const unknownTimeA = minuteRecord(0, '会议摘要：无时间较早---', { created_at: 'not-a-date' })
const unknownTimeB = minuteRecord(0, '会议摘要：无时间较晚---', { created_at: 'also-not-a-date' })
check(
  'pickMinuteSummary treats unparseable timestamps as oldest; equal ones keep the later entry first',
  [
    pickMinuteSummary([unknownTimeA, unknownTimeB]),
    pickMinuteSummary([unknownTimeB, unknownTimeA]),
    pickMinuteSummary([unknownTimeA, olderMinute, unknownTimeB]),
  ],
  ['无时间较晚', '无时间较早', '旧摘要不应被选。'],
)
check(
  'pickMinuteSummary without a 会议摘要 marker cleans the whole overview',
  pickMinuteSummary([minuteRecord(localMs(14), '  整段  摘要\n第二句  ---')]),
  '整段 摘要 第二句',
)
const metadataOverview = '会议主题：X\n发言人：A、B\n参会人员：C、D\n会议时间：14:00-15:00\n开始时间：14:00\n结束时间：15:00'
check(
  'pickMinuteSummary without a marker rejects a metadata-only overview and falls back to summary_points',
  pickMinuteSummary([minuteRecord(localMs(14), metadataOverview, { summary_points: '  要点甲\n要点乙  ' })]),
  '要点甲 要点乙',
)
check(
  'pickMinuteSummary without a marker and without summary_points returns empty for a metadata-only overview',
  pickMinuteSummary([minuteRecord(localMs(14), metadataOverview, { summary_points: '' })]),
  '',
)
const metadataHeaders = [
  '会议主题：X',
  '会议主题: X',
  '   会议主题：X',
  '发言人：A',
  '发言人: A',
  '参会人：A',
  '参会人员：A',
  '会议时间: 14:00',
  '开始时间：14:00',
  '结束时间: 15:00',
]
check(
  'pickMinuteSummary rejects every known metadata header on its own when no marker exists',
  metadataHeaders.map((overview) => pickMinuteSummary([minuteRecord(localMs(14), overview, { summary_points: '' })])),
  metadataHeaders.map(() => ''),
)
check(
  'pickMinuteSummary still keeps clean marker-less prose that merely mentions a metadata word without a colon',
  pickMinuteSummary([minuteRecord(localMs(14), '会议主题讨论很充分，大家确认了方案。', { summary_points: '' })]),
  '会议主题讨论很充分，大家确认了方案。',
)
check(
  'pickMinuteSummary keeps a marker-less narrative sentence that mentions a metadata field mid-sentence',
  pickMinuteSummary([
    minuteRecord(localMs(14), '大家讨论后发现，会议主题：定得太宽泛，于是重新聚焦到发布范围。', { summary_points: '不应使用的要点' }),
  ]),
  '大家讨论后发现，会议主题：定得太宽泛，于是重新聚焦到发布范围。',
)
check(
  'pickMinuteSummary rejects a metadata header at the start of a later line and falls back to summary_points',
  pickMinuteSummary([
    minuteRecord(localMs(14), '会议信息如下\n   发言人: A、B\n参会人员：C', { summary_points: '  要点甲   要点乙 ' }),
  ]),
  '要点甲 要点乙',
)
check(
  'pickMinuteSummary falls back to summary_points when the overview is empty',
  pickMinuteSummary([minuteRecord(localMs(14), '  ', { summary_points: '  要点一\n要点二  ' })]),
  '要点一 要点二',
)
check(
  'pickMinuteSummary falls back to summary_points when the marker leaves only a dash separator',
  pickMinuteSummary([minuteRecord(localMs(14), '会议摘要： ---', { summary_points: '要点甲  要点乙' })]),
  '要点甲 要点乙',
)
const fallbackSummary = pickMinuteSummary([minuteRecord(localMs(14), '', { summary_points: '要'.repeat(400) })])
check(
  'summary_points fallback is capped at ~300 code points with an ellipsis',
  [[...fallbackSummary].length, fallbackSummary.endsWith('…'), SUMMARY_POINTS_MAX_CHARS],
  [300, true, 300],
)
const cappedOverview = pickMinuteSummary([minuteRecord(localMs(14), '会议摘要：' + '摘'.repeat(600) + '---')])
check(
  'the final summary is capped at 500 code points with an ellipsis',
  [[...cappedOverview].length, cappedOverview.endsWith('…'), SUMMARY_MAX_CHARS],
  [500, true, 500],
)
check(
  'pickMinuteSummary returns empty when minutes have no usable text',
  pickMinuteSummary([minuteRecord(localMs(14), '   ', { summary_points: '   ' }), { created_at: new Date(localMs(15)).toISOString() }]),
  '',
)
check('pickMinuteSummary tolerates an empty or non-array input', [pickMinuteSummary([]), pickMinuteSummary(null)], ['', ''])

// -------------------------------------- minutes: collect integration --------
// The list-ended path is unchanged and still returns only its old envelope.
// After it succeeds each meeting gains summary + summaryStatus; raw minute
// records never leak into the returned objects.
const richFake = fakeSubprocess({
  stdout: page([meeting('m2', localSec(7, 40), localSec(8, 40)), meeting('m1', localSec(4, 40), localSec(5, 10))]),
  minutes: (request) =>
    request.argv[4] === 'm1'
      ? { stdout: 'tmeet: fetching minutes...\n' + minutesEnvelope([olderMinute, newerMinute]) + '\n(done)' }
      : { exitCode: 0, stdout: JSON.stringify({ message: 'success', data: { minutes: [] } }) },
})
const enriched = await collectMeetings({ subprocess: richFake, date: DATE })
check('minutes: collect stays ok and keeps every meeting', [enriched.ok, enriched.meetings.length, Object.keys(enriched).sort()], [true, 2, ['meetings', 'ok']])
check(
  'minutes: results stay sorted by start and minutes run in that same order',
  [enriched.meetings.map((m) => m.id), richFake.spawns.length, richFake.minuteSpawns.map((r) => r.argv)],
  [
    ['m1', 'm2'],
    1,
    [
      ['/fake/tmeet', 'minutes', 'get', '--meeting-id', 'm1', '--format', 'json'],
      ['/fake/tmeet', 'minutes', 'get', '--meeting-id', 'm2', '--format', 'json'],
    ],
  ],
)
const firstEnriched = enriched.meetings[0]
check('minutes: newest real-shaped minute becomes the cleaned summary', [firstEnriched.summary, firstEnriched.summaryStatus], ['新摘要 第一行 第二行。', 'ok'])
check(
  'minutes: the five UI fields are preserved',
  { id: firstEnriched.id, subject: firstEnriched.subject, start: firstEnriched.start, end: firstEnriched.end, durationMinutes: firstEnriched.durationMinutes },
  { id: 'm1', subject: '会议 m1', start: localMs(4, 40), end: localMs(5, 10), durationMinutes: 30 },
)
check(
  'minutes: the returned object has only the five UI fields plus summary/summaryStatus',
  Object.keys(firstEnriched),
  ['id', 'subject', 'start', 'end', 'durationMinutes', 'summary', 'summaryStatus'],
)
check('minutes: an empty minutes array is status empty with an empty string', [enriched.meetings[1].summary, enriched.meetings[1].summaryStatus], ['', 'empty'])
check(
  'minutes: raw summary_points/todos/minute ids or meeting codes never leak into the result',
  ['SECRET_SUMMARY_POINTS', 'NEWER_POINTS_NOT_USED', 'SECRET_TODO', 'anon-minute-id', 'code-m1', '会议主题：', '发言人：'].map((needle) => JSON.stringify(enriched).includes(needle)),
  [false, false, false, false, false, false, false],
)
check(
  'minutes: same executable, no stdin, a cwd and a live signal per call',
  [richFake.minuteSpawns[0].argv[0], richFake.minuteSpawns[0].stdio.stdin, typeof richFake.minuteSpawns[0].cwd, richFake.minuteSpawns.every((r) => r.signal instanceof AbortSignal && r.signal.aborted === false)],
  ['/fake/tmeet', 'ignore', 'string', true],
)

const emptyVariantsFake = fakeSubprocess({
  stdout: page([meeting('e-ok', localSec(4, 0), localSec(4, 10)), meeting('e-none', localSec(5, 0), localSec(5, 10))]),
  minutes: (request) =>
    request.argv[4] === 'e-none'
      ? { stdout: minutesEnvelope([minuteRecord(localMs(14), '   ', { summary_points: '  ' })]) }
      : { stdout: JSON.stringify({ message: 'success', data: { minutes: null } }) },
})
const emptyVariants = await collectMeetings({ subprocess: emptyVariantsFake, date: DATE })
check('minutes: minutes:null on success is empty', [emptyVariants.ok, emptyVariants.meetings[0].summary, emptyVariants.meetings[0].summaryStatus], [true, '', 'empty'])
check('minutes: a minute with no usable text is empty, not unavailable', [emptyVariants.meetings[1].summary, emptyVariants.meetings[1].summaryStatus], ['', 'empty'])

const failureReplies = [
  ['non-zero exit', { exitCode: 1, stderr: 'Error: upstream exploded token=SECRET_MINUTES_STDERR path=/private/anon\n' }],
  ['bad JSON', { stdout: 'not json SECRET_BAD_JSON' }],
  ['an error envelope without minutes', { stdout: JSON.stringify({ message: 'error', data: { code: 'E_UPSTREAM' } }) }],
  ['a spawn error', { spawnError: new Error('spawn EACCES SECRET_SPAWN') }],
  ['a rejected done', { doneError: new Error('ipc broken SECRET_DONE') }],
]
for (const [label, reply] of failureReplies) {
  const failing = fakeSubprocess({ stdout: page([meeting('f1', localSec(4, 40), localSec(4, 50))]), minutes: () => reply })
  const failedSummary = await collectMeetings({ subprocess: failing, date: DATE })
  check(
    `minutes failure (${label}) keeps the list ok and the meeting, marked unavailable`,
    [failedSummary.ok, failedSummary.meetings.length, failedSummary.meetings[0]?.id, failedSummary.meetings[0]?.summary, failedSummary.meetings[0]?.summaryStatus],
    [true, 1, 'f1', '', 'unavailable'],
  )
  check(`minutes failure (${label}) never leaks raw CLI output into the result`, /SECRET_/.test(JSON.stringify(failedSummary)), false)
}

const mixedFake = fakeSubprocess({
  stdout: page([
    meeting('mix3', localSec(6, 30), localSec(6, 40)),
    meeting('mix1', localSec(4, 40), localSec(4, 50)),
    meeting('mix2', localSec(5, 30), localSec(5, 40)),
  ]),
  minutes: (request) => {
    if (request.argv[4] === 'mix1') return { stdout: minutesEnvelope([minuteRecord(localMs(14), '会议摘要：第一场纪要。---')]) }
    if (request.argv[4] === 'mix2') return { exitCode: 1, stderr: 'Error: minutes backend 500\n' }
    return { stdout: minutesEnvelope([minuteRecord(localMs(14), '会议摘要：第三场纪要。---')]) }
  },
})
const mixed = await collectMeetings({ subprocess: mixedFake, date: DATE })
check('minutes: one failed minutes call does not affect the other meetings or the list', mixed.ok, true)
check(
  'minutes: attempts follow start order and every meeting gets its own result',
  [mixedFake.minuteSpawns.map((r) => r.argv[4]), mixed.meetings.map((m) => [m.id, m.summaryStatus, m.summary])],
  [
    ['mix1', 'mix2', 'mix3'],
    [
      ['mix1', 'ok', '第一场纪要。'],
      ['mix2', 'unavailable', ''],
      ['mix3', 'ok', '第三场纪要。'],
    ],
  ],
)

// Per-meeting timeout: only the slow meeting is unavailable, the next still runs.
const perMeetingFake = fakeSubprocess({
  stdout: page([meeting('slow', localSec(4, 40), localSec(4, 50)), meeting('fast', localSec(5, 40), localSec(5, 50))]),
  minutes: (request) =>
    request.argv[4] === 'slow'
      ? { hang: true }
      : { stdout: minutesEnvelope([minuteRecord(localMs(14), '会议摘要：快速结束的纪要。---')]) },
})
const perMeetingStart = Date.now()
const perMeeting = await collectMeetings({ subprocess: perMeetingFake, date: DATE, summaryMeetingTimeoutMs: 40, summaryTimeoutMs: 3000 })
check(
  'minutes: a per-meeting timeout only makes that meeting unavailable',
  [perMeeting.ok, perMeeting.meetings.map((m) => [m.id, m.summaryStatus, m.summary])],
  [true, [['slow', 'unavailable', ''], ['fast', 'ok', '快速结束的纪要。']]],
)
check(
  'minutes: a per-meeting timeout aborts that request and continues promptly',
  [perMeetingFake.minuteSpawns.length, perMeetingFake.minuteSpawns[0].signal.aborted, Date.now() - perMeetingStart < 1500],
  [2, true, true],
)

// Total budget: once spent, the current and every remaining meeting are unavailable
// and no further minutes CLI is spawned.
const totalBudgetFake = fakeSubprocess({
  stdout: page([
    meeting('tb1', localSec(4, 40), localSec(4, 50)),
    meeting('tb2', localSec(5, 40), localSec(5, 50)),
    meeting('tb3', localSec(6, 40), localSec(6, 50)),
  ]),
  minutes: () => ({ hang: true }),
})
const totalBudgetStart = Date.now()
const totalBudget = await collectMeetings({ subprocess: totalBudgetFake, date: DATE, summaryTimeoutMs: 80, summaryMeetingTimeoutMs: 2000 })
check(
  'minutes: a spent total budget marks the current and all remaining meetings unavailable',
  [totalBudget.ok, totalBudget.meetings.map((m) => [m.id, m.summaryStatus, m.summary])],
  [true, [['tb1', 'unavailable', ''], ['tb2', 'unavailable', ''], ['tb3', 'unavailable', '']]],
)
check(
  'minutes: the total budget stops spawning further minutes calls and bounds the phase',
  [totalBudgetFake.minuteSpawns.length, totalBudgetFake.minuteSpawns[0].signal.aborted, Date.now() - totalBudgetStart < 1200],
  [1, true, true],
)

// Quota: 500246 / the Chinese daily-limit wording marks everything unavailable
// and stops further CLI calls; raw stderr is never echoed.
const quotaFake = fakeSubprocess({
  stdout: page([
    meeting('q1', localSec(4, 40), localSec(4, 50)),
    meeting('q2', localSec(5, 40), localSec(5, 50)),
    meeting('q3', localSec(6, 40), localSec(6, 50)),
  ]),
  minutes: () => ({ exitCode: 1, stderr: `Error: {"error_code": 500246, "msg":"使用次数已达今日上限"} ${'x'.repeat(2000)} SECRET_QUOTA\n` }),
})
const quota = await collectMeetings({ subprocess: quotaFake, date: DATE })
check(
  'minutes: quota 500246 marks all meetings unavailable and still returns the list ok',
  [quota.ok, quota.meetings.length, quota.meetings.map((m) => [m.id, m.summaryStatus, m.summary])],
  [true, 3, [['q1', 'unavailable', ''], ['q2', 'unavailable', ''], ['q3', 'unavailable', '']]],
)
check('minutes: quota 500246 stops spawning after the first failed minutes call', [quotaFake.minuteSpawns.length, quotaFake.spawns.length], [1, 1])
check(
  'minutes: quota failure never echoes stderr, the error code or a long message',
  ['500246', 'SECRET_QUOTA', '使用次数已达今日上限', 'x'.repeat(50)].map((needle) => JSON.stringify(quota).includes(needle)),
  [false, false, false, false],
)
const quotaTextFake = fakeSubprocess({
  stdout: page([meeting('p1', localSec(4, 40), localSec(4, 50)), meeting('p2', localSec(5, 40), localSec(5, 50))]),
  minutes: () => ({ exitCode: 1, stderr: '错误：使用次数已达今日上限（今日额度用尽）\n' }),
})
const quotaText = await collectMeetings({ subprocess: quotaTextFake, date: DATE })
check(
  'minutes: the Chinese quota wording without an error code also stops early',
  [quotaText.ok, quotaTextFake.minuteSpawns.length, quotaText.meetings.map((m) => m.summaryStatus)],
  [true, 1, ['unavailable', 'unavailable']],
)
const quotaInTextFake = fakeSubprocess({
  stdout: page([meeting('k1', localSec(4, 40), localSec(4, 50)), meeting('k2', localSec(5, 40), localSec(5, 50))]),
  minutes: () => ({ stdout: minutesEnvelope([minuteRecord(localMs(14), '会议摘要：工单 500246 的正常讨论。使用次数已达今日上限只是正文引用。---')]) }),
})
const quotaInText = await collectMeetings({ subprocess: quotaInTextFake, date: DATE })
check(
  'minutes: quota wording inside a successful summary does not trigger the early stop',
  [quotaInText.ok, quotaInTextFake.minuteSpawns.length, quotaInText.meetings.map((m) => m.summaryStatus)],
  [true, 2, ['ok', 'ok']],
)
const quotaLookalikeFake = fakeSubprocess({
  stdout: page([meeting('qla', localSec(4, 40), localSec(4, 50)), meeting('qlb', localSec(5, 40), localSec(5, 50))]),
  minutes: (request) => ({
    exitCode: 1,
    stderr:
      request.argv[4] === 'qla'
        ? 'Error: request failed trace_id 15002460\n'
        : 'Error: upstream rejected token x500246y\n',
  }),
})
const quotaLookalike = await collectMeetings({ subprocess: quotaLookalikeFake, date: DATE })
check(
  'minutes: 15002460 and x500246y are not quota errors and do not stop later meetings',
  [quotaLookalike.ok, quotaLookalikeFake.minuteSpawns.map((r) => r.argv[4]), quotaLookalike.meetings.map((m) => [m.summaryStatus, m.summary])],
  [true, ['qla', 'qlb'], [['unavailable', ''], ['unavailable', '']]],
)
const quotaCodeFake = fakeSubprocess({
  stdout: page([meeting('qc1', localSec(4, 40), localSec(4, 50)), meeting('qc2', localSec(5, 40), localSec(5, 50))]),
  minutes: () => ({ exitCode: 1, stderr: '错误：请求失败（错误码 500246）\n' }),
})
const quotaCode = await collectMeetings({ subprocess: quotaCodeFake, date: DATE })
check(
  'minutes: a standalone 500246 after Chinese text still triggers the quota early stop',
  [quotaCode.ok, quotaCodeFake.minuteSpawns.length, quotaCode.meetings.map((m) => m.summaryStatus)],
  [true, 1, ['unavailable', 'unavailable']],
)

// Cap: only the first 20 meetings (after sorting by start) are asked for minutes.
const manyMeetings = Array.from({ length: 22 }, (_, i) =>
  meeting(`many-${String(i).padStart(2, '0')}`, localSec(4, 40) + i * 60, localSec(4, 50) + i * 60),
)
const manyIds = manyMeetings.map((entry) => entry.meeting_id)
const manyFake = fakeSubprocess({
  stdout: page([...manyMeetings].reverse()),
  minutes: (request) => ({ stdout: minutesEnvelope([minuteRecord(localMs(14), `会议摘要：纪要 ${request.argv[4]}。---`)]) }),
})
const manyResult = await collectMeetings({ subprocess: manyFake, date: DATE })
check(
  'minutes: at most the first 20 meetings by start get a minutes call',
  [MAX_SUMMARY_MEETINGS, manyFake.minuteSpawns.length, manyFake.minuteSpawns.map((r) => r.argv[4])],
  [20, 20, manyIds.slice(0, 20)],
)
check(
  'minutes: meetings beyond the cap are still returned with unavailable summaries',
  [manyResult.ok, manyResult.meetings.length, manyResult.meetings.slice(20).map((m) => [m.id, m.summary, m.summaryStatus])],
  [true, 22, [['many-20', '', 'unavailable'], ['many-21', '', 'unavailable']]],
)
check(
  'minutes: enriched meetings keep the summary from their own call',
  [manyResult.meetings[0].summary, manyResult.meetings[0].summaryStatus, manyResult.meetings[19].summary, manyResult.meetings[19].summaryStatus],
  ['纪要 many-00。', 'ok', '纪要 many-19。', 'ok'],
)

// Caller abort during the minutes phase still rejects (never becomes unavailable).
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const abortSummaryCtl = new AbortController()
const abortSummaryFake = fakeSubprocess({
  stdout: page([meeting('ab1', localSec(4, 40), localSec(4, 50)), meeting('ab2', localSec(5, 40), localSec(5, 50))]),
  minutes: () => ({ hang: true }),
})
const abortSummaryPromise = collectMeetings({
  subprocess: abortSummaryFake,
  signal: abortSummaryCtl.signal,
  date: DATE,
  summaryTimeoutMs: 5000,
  summaryMeetingTimeoutMs: 5000,
})
let abortSpins = 0
while (abortSummaryFake.minuteSpawns.length < 1 && abortSpins < 200) {
  await sleep(5)
  abortSpins += 1
}
abortSummaryCtl.abort()
let abortDuringMinutes = null
try {
  await abortSummaryPromise
} catch (error) {
  abortDuringMinutes = error
}
check('minutes: a caller abort during enrichment still rejects with AbortError', abortDuringMinutes?.name, 'AbortError')
check(
  'minutes: the caller abort stops the in-flight minutes call and never starts the next one',
  [abortSummaryFake.minuteSpawns.length, abortSummaryFake.minuteSpawns[0]?.signal.aborted, abortSummaryFake.spawns.length],
  [1, true, 1],
)

// --------------------------------------------------------------- cleanup -----
if (savedBin !== undefined) process.env.TMEET_BIN = savedBin
console.log(failures === 0 ? '\nmeetings: all checks passed' : `\nmeetings: ${failures} FAILED`)
process.exitCode = failures === 0 ? 0 : 1
