/**
 * Host-side daily runner.
 *
 * The report is built by the Host itself, on its own clock. Nothing here
 * touches an agent: a scheduled task that wakes a conversation and asks a model
 * to call a tool would fail silently whenever the model is unavailable, and
 * would spend a turn on work that is pure bookkeeping.
 *
 * A single `setTimeout` is re-armed after every run rather than an interval:
 * an interval drifts across daylight-saving changes and can fire twice for one
 * wall-clock time, while re-arming from the current time cannot.
 */

/** Longest delay a `setTimeout` accepts without overflowing. */
const MAX_DELAY = 2 ** 31 - 1

/**
 * Parse `HH:mm` (or `HH:mm:ss`) into its parts.
 * @param {string} time - clock time.
 * @returns {{ hours: number, minutes: number, seconds: number }}
 * @throws when the string is not a clock time.
 */
function parseClock(time) {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(time ?? '').trim())
  if (match === null) throw new Error(`"${time}" must be HH:mm`)
  const hours = Number(match[1])
  const minutes = Number(match[2])
  const seconds = Number(match[3] ?? '0')
  if (hours > 23 || minutes > 59 || seconds > 59) throw new Error(`"${time}" is not a clock time`)
  return { hours, minutes, seconds }
}

/**
 * The next local occurrence of a clock time, strictly after `now`.
 *
 * Computed in local calendar terms — `new Date(y, m, d, h, min)` — so the run
 * stays at the same wall-clock time across a daylight-saving change instead of
 * sliding by an hour.
 * @param {string} time - `HH:mm`.
 * @param {number} [now] - epoch milliseconds, defaults to now.
 * @returns {number} epoch milliseconds of the next occurrence.
 */
export function nextOccurrence(time, now = Date.now()) {
  const { hours, minutes, seconds } = parseClock(time)
  const from = new Date(now)
  const at = new Date(from.getFullYear(), from.getMonth(), from.getDate(), hours, minutes, seconds, 0)
  if (at.getTime() <= now) at.setDate(at.getDate() + 1)
  return at.getTime()
}

/**
 * Start the daily runner.
 *
 * `run` is awaited before the next occurrence is armed, so a slow build can
 * never stack runs on top of each other. A throwing `run` is logged and
 * swallowed: the schedule must survive one bad night.
 * @param {object} options - runner options.
 * @param {string} options.time - `HH:mm` local clock time.
 * @param {() => Promise<void>} options.run - the work to do at each occurrence.
 * @param {{ warn?: (message: string) => void }} [options.logger] - diagnostics sink.
 * @returns {() => void} disposer that cancels the pending timer.
 */
export function startDailyRunner(options) {
  const { time, run, logger } = options
  let timer
  let stopped = false

  const arm = () => {
    if (stopped) return
    let delay = nextOccurrence(time) - Date.now()
    if (!Number.isFinite(delay) || delay <= 0) delay = 1000
    timer = setTimeout(() => void fire(), Math.min(delay, MAX_DELAY))
    // A pending report must not be the reason the process cannot exit.
    if (typeof timer?.unref === 'function') timer.unref()
  }

  const fire = async () => {
    if (stopped) return
    try {
      await run()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger?.warn?.(`daily-report: scheduled build failed: ${message}`)
    }
    arm()
  }

  arm()
  return () => {
    stopped = true
    if (timer !== undefined) clearTimeout(timer)
  }
}
