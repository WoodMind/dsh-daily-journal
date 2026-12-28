/**
 * Calendar write path, with a fake `subprocess`.
 *
 * The real call shells out to osascript and would put events in the user's
 * Calendar; a test must never do that. What is worth checking here is the part
 * that can be wrong without anyone noticing: the argv the script receives, the
 * created-vs-updated reading of its output, and the error surfaces.
 */
import { writeCalendarEvent } from '../lib/calendar.js'
import { simulatePlatform } from './support/platform.mjs'

let failures = 0
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : ` -> ${JSON.stringify(actual)} expected ${JSON.stringify(expected)}`}`)
}

/** A subprocess stub that records the argv it was handed. */
function fakeSubprocess(behaviour) {
  const calls = []
  return {
    calls,
    async resolveExecutable() {
      return '/usr/bin/osascript'
    },
    spawn(request) {
      calls.push(request.argv)
      this.cwd = request.cwd
      const { stdout = '', stderr = '', exitCode = 0 } = behaviour(request.argv) ?? {}
      // Shapes a real collected stream: `readFrom` returns a read record whose
      // `text` is already decoded, and TextDecoder must never see it.
      const stream = (text) => ({ readFrom: () => ({ text, nextOffset: text.length, lossy: false }) })
      return {
        done: Promise.resolve({ exitCode, signal: null }),
        collected: { stdout: stream(stdout), stderr: stream(stderr) },
      }
    },
  }
}

const report = { date: '2026-12-01', stats: { sessions: 5 }, entries: { done: [], doing: [], note: [] } }

// This script pins the macOS adapter: the osascript argv contract, the
// created-vs-updated reading and the error surfaces. Its subprocess is a
// stub, so the one host trait the scenarios need is the platform gate letting
// them through; state that explicitly instead of relying on macOS developers.
const restoreMacHost = simulatePlatform('darwin')

// ---------------------------------------------------------------- happy path ---
const created = fakeSubprocess(() => ({ stdout: 'created\n' }))
check('create', await writeCalendarEvent(created, report, { calendarName: 'DSH 日报', prefix: 'DSH 日报', summary: 'S', description: 'D' }), {
  ok: true,
  action: 'created',
})
const argv = created.calls[0]
check('argv[1] is -e', argv[1], '-e')
// argv is [osascript, '-e', SCRIPT, calendar, summary, description, prefix, year, month, day].
check('argv tail', argv.slice(-7), ['DSH 日报', 'S', 'D', 'DSH 日报', '2026', '12', '1'])
check('day has no leading zero', argv[argv.length - 1], '1')

const updated = fakeSubprocess(() => ({ stdout: 'updated\n' }))
check('update', (await writeCalendarEvent(updated, report, {})).action, 'updated')

// ------------------------------------------------------------------- failures ---
const busy = fakeSubprocess(() => ({ exitCode: 1, stderr: 'execution error: Not authorized (-1743)\n' }))
check('permission error is passed through', await writeCalendarEvent(busy, report, {}), {
  ok: false,
  error: 'execution error: Not authorized (-1743)',
})

const silent = fakeSubprocess(() => ({ stdout: '' }))
check('empty output is a failure', (await writeCalendarEvent(silent, report, {})).error, 'osascript returned nothing')

check('bad date', (await writeCalendarEvent(created, { date: '2026/12/01' }, {})).error, 'report date "2026/12/01" must be YYYY-MM-DD')
check('no subprocess', (await writeCalendarEvent(undefined, report, {})).error, 'the subprocess capability is not available')

// Every spawn must carry a cwd: the seam applies no defaults and rejects it otherwise.
check('cwd is provided', typeof created.cwd, 'string')

// ------------------------------------------------------------ script contract ---
// These pin the two things that took a real Calendar.app to discover, so a later
// edit cannot quietly bring either back.
const script = argv[2]
check(
  'all-day end is the last second of the day, not the next midnight',
  script.includes('set dayEnd to dayStart + 1 * days - 1'),
  true,
)
check('stale two-day events are replaced, not patched in place', script.includes('delete found'), true)

// ------------------------------------------------------------- platform gate ---
// The other half of the contract: on a non-macOS host the adapter refuses
// before touching the subprocess. CI's real runner is Linux, so pin that here
// too instead of only exercising the simulated macOS host above.
restoreMacHost()
const restoreLinuxHost = simulatePlatform('linux')
const refused = fakeSubprocess(() => ({ stdout: 'created\n' }))
check('a non-macOS host refuses with a clear message', await writeCalendarEvent(refused, report, {}), {
  ok: false,
  error: 'calendar is only available on macOS',
})
check('the refusal never spawns osascript', refused.calls.length, 0)
restoreLinuxHost()

console.log(failures === 0 ? '\ncalendar: all checks passed' : `\ncalendar: ${failures} FAILED`)
process.exitCode = failures === 0 ? 0 : 1
