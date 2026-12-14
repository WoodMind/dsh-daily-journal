/**
 * Put a report into macOS Calendar.
 *
 * Writing an `.ics` file next to the report looked like enough, and it is not:
 * a file on disk is not an event, and nobody double-clicks it every morning.
 * The report has to land in the calendar the reader actually opens, so this
 * talks to Calendar.app over AppleScript.
 *
 * Two things the obvious implementation gets wrong:
 *
 * - Re-running must not pile up duplicates. Every morning run, every manual
 *   rebuild, and every catch-up after the machine was asleep all describe the
 *   same day. The event is matched by its summary prefix within that day and
 *   updated in place, so one day is always one event.
 * - AppleScript dates are relative. `set month of d` on the 31st throws while
 *   February is being set, so the day is pinned to 1 before year and month are
 *   changed, and set again afterwards.
 */

import { homedir } from 'node:os'

/** How long an osascript call may take before it is killed. */
const TIMEOUT_MS = 20_000

/** The object model script. Args: calendar, summary, description, prefix, year, month, day. */
const SCRIPT = `
on run argv
	set calName to item 1 of argv
	set summaryText to item 2 of argv
	set descText to item 3 of argv
	set matchPrefix to item 4 of argv
	set y to (item 5 of argv) as integer
	set m to (item 6 of argv) as integer
	set d to (item 7 of argv) as integer

	tell application "Calendar"
		set targetCal to missing value
		repeat with c in calendars
			if name of c is calName then set targetCal to c
		end repeat
		if targetCal is missing value then
			set targetCal to make new calendar with properties {name:calName}
		end if

		set dayStart to current date
		set day of dayStart to 1
		set year of dayStart to y
		set month of dayStart to m
		set day of dayStart to d
		set time of dayStart to 0
		-- Calendar.app treats an all-day end date as inclusive and re-writes
		-- a midnight end into the previous day's 23:59:59, which then spans
		-- two days. Handing it the last second of the day is what keeps the
		-- event on one day; passing the next midnight gets pushed one day
		-- further whenever the event carries a description.
		set dayEnd to dayStart + 1 * days - 1

		tell targetCal
			set windowEnd to dayStart + 1 * days
			set hits to every event whose start date is greater than or equal to dayStart and start date is less than windowEnd
			set found to missing value
			repeat with e in hits
				if (summary of e) starts with matchPrefix then set found to e
			end repeat

			if found is missing value then
				make new event at end of events of targetCal with properties {summary:summaryText, description:descText, start date:dayStart, end date:dayEnd, allday event:true}
				return "created"
			else if (end date of found) is dayEnd then
				set summary of found to summaryText
				set description of found to descText
				return "updated"
			else
				-- An event an older build wrote spans two days. Its dates cannot
				-- be moved in place — Calendar.app answers -1700 when the end
				-- date is assigned and silently keeps the old value when the
				-- whole contents record is replaced — so the stale event is
				-- deleted and written again. Replacing only the stale ones keeps
				-- a correct event's identity, and its alarms, across rebuilds.
				delete found
				delay 0.2
				make new event at end of events of targetCal with properties {summary:summaryText, description:descText, start date:dayStart, end date:dayEnd, allday event:true}
				return "updated"
			end if
		end tell
	end tell
end run
`

/**
 * Write one report into Calendar as an all-day event.
 *
 * Platform-gated rather than try/catch-gated: on anything but macOS there is no
 * Calendar to write to, and reporting that as a failure every morning would be
 * noise. A macOS user who has never granted automation permission gets `-1743`
 * back from osascript — that is a setup problem worth showing once, not a
 * reason to retry, so the raw message is surfaced as the error.
 *
 * @param {object} subprocess - the host `subprocess` capability.
 * @param {object} report - a stored report record.
 * @param {object} [options] - naming options.
 * @param {string} [options.calendarName] - the calendar to write into, created on first use.
 * @param {string} [options.prefix] - summary prefix, also the match key for existing events.
 * @param {string} [options.summary] - the event title.
 * @param {string} [options.description] - the event body.
 * @param {AbortSignal} [options.signal] - cancellation.
 * @returns {Promise<{ ok: boolean, action?: 'created' | 'updated', error?: string }>}
 */
export async function writeCalendarEvent(subprocess, report, options = {}) {
  if (process.platform !== 'darwin') return { ok: false, error: 'calendar is only available on macOS' }
  if (subprocess === undefined || subprocess === null) return { ok: false, error: 'the subprocess capability is not available' }

  const date = String(report?.date ?? '')
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (match === null) return { ok: false, error: `report date "${date}" must be YYYY-MM-DD` }

  let osascript
  try {
    osascript = await subprocess.resolveExecutable('osascript', undefined, options.signal)
  } catch {
    return { ok: false, error: 'osascript is not available' }
  }

  const handle = subprocess.spawn({
    argv: [
      osascript,
      '-e',
      SCRIPT,
      options.calendarName ?? 'DSH 日报',
      options.summary ?? `日报 · ${date}`,
      options.description ?? '',
      options.prefix ?? '日报',
      match[1],
      String(Number(match[2])),
      String(Number(match[3])),
    ],
    // Required by the spawn seam, which applies no defaults of its own. The
    // script takes no relative paths, so the home directory is enough.
    cwd: homedir(),
    stdio: { stdin: 'ignore', stdout: { maxBytes: 16384 }, stderr: { maxBytes: 16384 } },
    graceMs: TIMEOUT_MS,
    signal: options.signal,
  })
  const { exitCode } = await handle.done.catch(() => ({ exitCode: null }))
  // `readFrom` hands back a read record (`{ text, nextOffset, lossy, spillPath }`),
  // not bytes — decoding it directly throws inside TextDecoder.
  const read = (stream) => (stream === undefined ? '' : String(stream.readFrom(0)?.text ?? '').trim())
  const out = read(handle.collected.stdout)
  const err = read(handle.collected.stderr)

  if (exitCode !== 0) return { ok: false, error: err.length > 0 ? err.split('\n').pop() : `osascript exited with ${exitCode}` }
  if (out === 'created' || out === 'updated') return { ok: true, action: out }
  return { ok: false, error: out.length > 0 ? out : 'osascript returned nothing' }
}
