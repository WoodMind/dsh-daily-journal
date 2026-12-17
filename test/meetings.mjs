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
  candidateExecutables,
  collectMeetings,
  extractJsonValues,
  isExecutableFile,
  normaliseMeeting,
  normaliseMeetings,
  parseMeetingOutput,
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
 * `{ stdout, stderr, exitCode, signal }` per call; without it every call gets
 * the fixed `stdout`/`stderr`/`exitCode`. `hang` keeps `done` pending until the
 * request signal aborts (`hangMode: 'ignore'` ignores the signal entirely).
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
} = {}) {
  const spawns = []
  const resolveCalls = []
  return {
    spawns,
    resolveCalls,
    async resolveExecutable(name, ...rest) {
      resolveCalls.push([name, ...rest])
      if (resolveError) throw resolveError
      return executable
    },
    spawn(request) {
      spawns.push(request)
      if (spawnError) throw spawnError
      const stream = (value) => ({ readFrom: () => ({ text: value, nextOffset: value.length, lossy: false }) })
      let done
      let reply = { stdout, stderr, exitCode, doneError }
      if (hang) {
        done =
          hangMode === 'ignore'
            ? new Promise(() => {})
            : new Promise((resolve) => {
                request.signal.addEventListener('abort', () => resolve({ exitCode: null, signal: 'SIGTERM' }), { once: true })
              })
      } else {
        if (typeof respond === 'function') reply = respond(request, spawns.length - 1)
        if (reply.spawnError) throw reply.spawnError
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
  },
)
check('the returned meeting keys are exactly the five UI fields', Object.keys(sample.meetings[1]), ['id', 'subject', 'start', 'end', 'durationMinutes'])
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
check('no edge record carries anything beyond the minimal keys', edges.meetings.every((m) => Object.keys(m).join(',') === 'id,subject,start,end,durationMinutes'), true)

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

// --------------------------------------------------------------- cleanup -----
if (savedBin !== undefined) process.env.TMEET_BIN = savedBin
console.log(failures === 0 ? '\nmeetings: all checks passed' : `\nmeetings: ${failures} FAILED`)
process.exitCode = failures === 0 ? 0 : 1
