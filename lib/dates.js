/**
 * Date helpers for a report window.
 *
 * A report covers one local calendar day: `[local midnight, next local midnight)`.
 * Everything downstream works with those two epoch-millisecond bounds, so the
 * collector never has to know about time zones again.
 */

/** Pad to two digits. */
const pad = (n) => String(n).padStart(2, '0')

/**
 * Render an epoch timestamp as the local `YYYY-MM-DD` date it falls in.
 * @param {number} time - epoch milliseconds.
 * @returns {string}
 */
export function localDateKey(time) {
  const d = new Date(time)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Render an epoch timestamp as the local `HH:mm` clock time.
 * @param {number} time - epoch milliseconds.
 * @returns {string}
 */
export function localClock(time) {
  const d = new Date(time)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * Parse a `YYYY-MM-DD` date into the local day window it names.
 * @param {string} date - calendar date, `YYYY-MM-DD`.
 * @returns {{ date: string, from: number, to: number }}
 * @throws when the string is not a real calendar date.
 */
export function dayWindow(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (match === null) throw new Error(`date "${date}" must be YYYY-MM-DD`)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const from = new Date(year, month - 1, day, 0, 0, 0, 0)
  if (from.getFullYear() !== year || from.getMonth() !== month - 1 || from.getDate() !== day) {
    throw new Error(`date "${date}" is not a real calendar date`)
  }
  const to = new Date(year, month - 1, day + 1, 0, 0, 0, 0)
  return { date, from: from.getTime(), to: to.getTime() }
}

/**
 * The local day window containing `time`.
 * @param {number} [time] - epoch milliseconds, defaults to now.
 * @returns {{ date: string, from: number, to: number }}
 */
export function windowOf(time = Date.now()) {
  return dayWindow(localDateKey(time))
}

/**
 * Shift a date key by whole days.
 * @param {string} date - `YYYY-MM-DD`.
 * @param {number} days - signed day count.
 * @returns {string}
 */
export function shiftDate(date, days) {
  const { from } = dayWindow(date)
  const d = new Date(from)
  d.setDate(d.getDate() + days)
  return localDateKey(d.getTime())
}

/**
 * Whether a timestamp falls inside a half-open window.
 * @param {number} time - epoch milliseconds.
 * @param {{ from: number, to: number }} window - half-open bounds.
 * @returns {boolean}
 */
export function inWindow(time, window) {
  return time >= window.from && time < window.to
}
