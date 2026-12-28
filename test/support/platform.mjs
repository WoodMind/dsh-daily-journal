/**
 * Test-only host-platform simulation.
 *
 * Some product seams are gated on `process.platform`: the Apple Calendar
 * adapter (lib/calendar.js) only talks to osascript on macOS. The scripts
 * that replace that subprocess with a stub still assert the macOS behaviour
 * (the argv handed to osascript, `calendar.ok`, the event description). On a
 * Linux CI runner the gate short-circuits before the stub is ever consulted,
 * so such a scenario has to say which host it stands in for.
 *
 * `simulatePlatform` swaps process.platform for the duration of the scenario
 * and returns a restore function. Each test script runs in its own process
 * and is sequential, so no other scenario observes the swap. Product code is
 * untouched: a real user's host still decides through its real platform, and
 * the refusal itself is pinned in test/calendar.mjs under a simulated linux.
 */
export function simulatePlatform(platform) {
  const own = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform, configurable: true, enumerable: true })
  let restored = false
  return function restorePlatform() {
    if (restored) return
    restored = true
    if (own !== undefined) Object.defineProperty(process, 'platform', own)
  }
}
