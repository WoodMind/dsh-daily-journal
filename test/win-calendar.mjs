/**
 * Windows / Linux / macOS calendar sync regression, through the real plugin.
 *
 * Contract under test:
 *   - every platform exports the `.ics` first;
 *   - win32 returns `calendar: { ok: true, mode: 'ics', opened: boolean }`: an
 *     attempted hand-off to the default calendar app that succeeds (`opened:
 *     true`), fails (`opened: false`), throws (`opened: false`) or is missing
 *     altogether (no subprocess capability) never turns the sync into an error
 *     and never surfaces the macOS-only refusal;
 *   - other non-darwin hosts take the same ICS success path;
 *   - darwin keeps the osascript path (`action: 'created' | 'updated'`, error
 *     surfaces unchanged) and its failure is still logged;
 *   - automatic build only writes Apple Calendar on darwin and does not log a
 *     calendar warning on other platforms.
 *
 * Everything runs in a scratch copy with a fake subprocess and a private
 * sqlite file; the real ~/.dsh store, real Calendar and any real app launch
 * are never touched.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { installPluginCopy, importFromCopy, mountPlugin } from './support/plugin-instance.mjs'
import { simulatePlatform } from './support/platform.mjs'

const REAL_ENV = {
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  DSH_DAILY_REPORT_DB: process.env.DSH_DAILY_REPORT_DB,
  DSH_DAILY_REPORT_JSON: process.env.DSH_DAILY_REPORT_JSON,
}
const SCRATCH = mkdtempSync(join(tmpdir(), 'dailytest-win-calendar-'))
const FAKE_HOME = join(SCRATCH, 'home')
const STORE_DIR = join(SCRATCH, 'store')
const STORE_DB = join(STORE_DIR, 'daily_report.db')
mkdirSync(FAKE_HOME, { recursive: true })
mkdirSync(STORE_DIR, { recursive: true })
// Never resolve the user's real home or real storage from this process.
process.env.HOME = FAKE_HOME
process.env.USERPROFILE = FAKE_HOME
process.env.DSH_DAILY_REPORT_DB = STORE_DB
process.env.DSH_DAILY_REPORT_JSON = join(STORE_DIR, 'daily_report.json')

let failures = 0
let checks = 0
function check(name, condition, detail = '') {
  checks += 1
  if (condition) {
    console.log(`  ok   ${name}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
}
function same(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  check(name, a === e, `got ${a}, expected ${e}`)
}

const instances = []
let restorePlatform = () => {}
async function cleanup() {
  restorePlatform()
  for (const instance of instances.splice(0)) {
    try {
      await instance.dispose()
    } catch {
      /* already closed */
    }
  }
  rmSync(SCRATCH, { recursive: true, force: true })
  for (const [key, value] of Object.entries(REAL_ENV)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}
process.on('exit', () => {
  // Synchronous best-effort in case a scenario threw before cleanup().
  try { restorePlatform() } catch { /* ignore */ }
  try { rmSync(SCRATCH, { recursive: true, force: true }) } catch { /* ignore */ }
})

const pluginDir = installPluginCopy(SCRATCH)
const plugin = await importFromCopy(pluginDir, 'index.js')
const { openSqliteStore } = await importFromCopy(pluginDir, 'lib/sqlite-store.js')
const { dailyReportDomain } = await importFromCopy(pluginDir, 'lib/domain.js')

const DATE = '2026-12-15'
// Seed one ready report so syncCalendar has something real to export.
{
  const store = openSqliteStore({ path: STORE_DB, specs: dailyReportDomain.tables })
  await store.table.put(DATE, {
    date: DATE,
    status: 'ready',
    markdown: '# 日报 · 2026-12-15\n\n## 今日要点\n\n- 完成 Windows 日历导出\n',
    renderVersion: 12,
    stats: { sessions: 2, turns: 5 },
  })
  store.close()
}

// A subprocess stub whose behaviour each scenario swaps: `behaviour` is one of
// 'open-ok' | 'no-open' | 'open-fail' | 'open-throw' | 'mac-ok' | 'mac-fail'.
let behaviour = 'open-ok'
const calls = []
function argvOf(request) {
  return request?.argv ?? request?.args ?? []
}
const subprocess = {
  async resolveExecutable(name) {
    calls.push({ kind: 'resolve', name })
    if (name === 'osascript') return '/usr/bin/osascript'
    if (name === 'tmeet') return null
    if (behaviour === 'no-open') return null
    if (name === 'cmd' || name === 'cmd.exe' || name === 'explorer' || name === 'explorer.exe' || name === 'open' || name === 'xdg-open') return `/stub/${name}`
    return null
  },
  spawn(request) {
    const argv = argvOf(request)
    calls.push({ kind: 'spawn', argv })
    const stream = (text) => ({ readFrom: () => ({ text, nextOffset: text.length, lossy: false }) })
    if (/osascript$/.test(String(argv[0] ?? ''))) {
      if (behaviour === 'mac-fail') {
        return { done: Promise.resolve({ exitCode: 1, signal: null }), collected: { stdout: stream(''), stderr: stream('execution error: Not authorized (-1743)\n') } }
      }
      return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream('created\n'), stderr: stream('') } }
    }
    if (behaviour === 'open-throw') throw new Error('spawn failed: no handler')
    if (behaviour === 'open-fail') {
      return { done: Promise.resolve({ exitCode: 1, signal: null }), collected: { stdout: stream(''), stderr: stream('no association for .ics') } }
    }
    if (behaviour === 'no-open') {
      // The opener never got off the ground (killed, no exit code reported).
      return { done: Promise.resolve({ exitCode: null, signal: null }), collected: { stdout: stream(''), stderr: stream('') } }
    }
    return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream(''), stderr: stream('') } }
  },
}
const spawnCalls = () => calls.filter((call) => call.kind === 'spawn')
const osascriptCalls = () => spawnCalls().filter((call) => /osascript/.test(String(call.argv[0] ?? '')))
const calendarWarnings = (logs) => logs.warn.filter((line) => /Calendar|日历|macOS|osascript/i.test(line))

function resetCalls(nextBehaviour) {
  calls.length = 0
  behaviour = nextBehaviour
}

try {
  const instance = await mountPlugin(plugin, {
    config: { calendarEnabled: false, calendarName: 'DSH 日报' },
    host: { subprocess },
  })
  instances.push(instance)
  const service = instance.service
  check('the plugin exposes the dailyReport service', service !== undefined && typeof service.syncCalendar === 'function')

  // ------------------------------------------------------------- win32: opened ---
  console.log('--- win32: hand-off to the default calendar app succeeds ---')
  restorePlatform = simulatePlatform('win32')
  {
    const out = join(SCRATCH, 'out-win-open')
    resetCalls('open-ok')
    instance.logs.warn.length = 0
    const result = await service.syncCalendar(DATE, out)
    const expectedFile = join(out, `日报-${DATE}.ics`)
    same('calendar is a success with mode ics and opened true', result.calendar, { ok: true, mode: 'ics', opened: true })
    check('the .ics is written to the requested directory', result.file === expectedFile && existsSync(expectedFile), `file=${result.file}`)
    const text = existsSync(expectedFile) ? readFileSync(expectedFile, 'utf8') : ''
    check('the .ics is a real VCALENDAR payload', text.includes('BEGIN:VCALENDAR') && text.includes('END:VCALENDAR'), text.slice(0, 80))
    check('no macOS-only error is returned', !/macOS/i.test(JSON.stringify(result)), JSON.stringify(result))
    check('osascript is never spawned on win32', osascriptCalls().length === 0, JSON.stringify(spawnCalls()))
    const handedOff = spawnCalls().some((call) => call.argv.map(String).join(' ').includes(`日报-${DATE}.ics`))
    check('the exported .ics is handed to the DSH subprocess for opening', handedOff, JSON.stringify(spawnCalls()))
    check('a successful sync logs no calendar warning', calendarWarnings(instance.logs).length === 0, calendarWarnings(instance.logs).join(' | '))
  }

  // ------------------------------------------------------------ win32: opened=false ---
  console.log('--- win32: opening fails but the export still succeeds ---')
  for (const [label, nextBehaviour] of [
    ['the opener reports no exit code', 'no-open'],
    ['the launcher exits non-zero', 'open-fail'],
    ['spawning the launcher throws', 'open-throw'],
  ]) {
    const out = join(SCRATCH, `out-win-${nextBehaviour}`)
    resetCalls(nextBehaviour)
    instance.logs.warn.length = 0
    let result
    let thrown = null
    try {
      result = await service.syncCalendar(DATE, out)
    } catch (error) {
      thrown = error
    }
    check(`[${label}] syncCalendar does not throw`, thrown === null, String(thrown))
    if (result === undefined) continue
    const expectedFile = join(out, `日报-${DATE}.ics`)
    same(`[${label}] ok true, mode ics, opened false`, result.calendar, { ok: true, mode: 'ics', opened: false })
    check(`[${label}] the .ics is still written`, result.file === expectedFile && existsSync(expectedFile), `file=${result.file}`)
    check(`[${label}] the result never mentions macOS`, !/macOS/i.test(JSON.stringify(result)), JSON.stringify(result))
    check(`[${label}] no calendar warning is logged`, calendarWarnings(instance.logs).length === 0, calendarWarnings(instance.logs).join(' | '))
    check(`[${label}] osascript is never spawned`, osascriptCalls().length === 0, JSON.stringify(spawnCalls()))
  }

  // ------------------------------------------------------------- win32: no subprocess ---
  console.log('--- win32: no subprocess capability at all ---')
  {
    const bare = await mountPlugin(plugin, { config: { calendarEnabled: false }, host: {} })
    instances.push(bare)
    restorePlatform()
    restorePlatform = simulatePlatform('win32')
    const out = join(SCRATCH, 'out-win-bare')
    const result = await bare.service.syncCalendar(DATE, out)
    same('without a subprocess the export still succeeds with opened false', result.calendar, { ok: true, mode: 'ics', opened: false })
    check('the .ics exists without a subprocess', existsSync(join(out, `日报-${DATE}.ics`)))
    check('no calendar warning is logged without a subprocess', calendarWarnings(bare.logs).length === 0, calendarWarnings(bare.logs).join(' | '))
  }

  // ------------------------------------------------------------------- linux ---
  console.log('--- other non-darwin hosts take the ICS success path ---')
  {
    restorePlatform()
    restorePlatform = simulatePlatform('linux')
    const out = join(SCRATCH, 'out-linux')
    resetCalls('open-ok')
    instance.logs.warn.length = 0
    const result = await instance.service.syncCalendar(DATE, out)
    check('linux calendar.ok is true', result.calendar?.ok === true, JSON.stringify(result.calendar))
    check('linux calendar.mode is ics', result.calendar?.mode === 'ics', JSON.stringify(result.calendar))
    check('linux opened is a boolean', typeof result.calendar?.opened === 'boolean', JSON.stringify(result.calendar))
    check('linux still writes the .ics', existsSync(join(out, `日报-${DATE}.ics`)))
    check('linux never spawns osascript', osascriptCalls().length === 0, JSON.stringify(spawnCalls()))
    check('linux logs no calendar warning', calendarWarnings(instance.logs).length === 0, calendarWarnings(instance.logs).join(' | '))
  }

  // ------------------------------------------------------------------ darwin ---
  console.log('--- darwin keeps the Apple Calendar path ---')
  {
    restorePlatform()
    restorePlatform = simulatePlatform('darwin')
    const out = join(SCRATCH, 'out-mac-ok')
    resetCalls('mac-ok')
    instance.logs.warn.length = 0
    const result = await instance.service.syncCalendar(DATE, out)
    check('darwin calendar.ok is true', result.calendar?.ok === true, JSON.stringify(result.calendar))
    check('darwin reports the created action', result.calendar?.action === 'created', JSON.stringify(result.calendar))
    check('darwin does not report mode ics', result.calendar?.mode === undefined, JSON.stringify(result.calendar))
    check('darwin writes the .ics as well', existsSync(join(out, `日报-${DATE}.ics`)))
    check('darwin spawns osascript once', osascriptCalls().length === 1, JSON.stringify(spawnCalls()))
    check('darwin logs no failure warning', calendarWarnings(instance.logs).length === 0, calendarWarnings(instance.logs).join(' | '))

    const failOut = join(SCRATCH, 'out-mac-fail')
    resetCalls('mac-fail')
    instance.logs.warn.length = 0
    const failed = await instance.service.syncCalendar(DATE, failOut)
    check('darwin osascript failure stays an error surface', failed.calendar?.ok === false, JSON.stringify(failed.calendar))
    check('darwin passes the osascript error through', String(failed.calendar?.error ?? '').includes('Not authorized'), JSON.stringify(failed.calendar))
    check('darwin failure still leaves the .ics', existsSync(join(failOut, `日报-${DATE}.ics`)))
    check('darwin logs the failure', calendarWarnings(instance.logs).some((line) => line.includes('could not write')), calendarWarnings(instance.logs).join(' | '))
  }

  // ---------------------------------------------------------- automatic build ---
  console.log('--- automatic build only writes Apple Calendar on darwin ---')
  {
    for (const old of instances.splice(0)) {
      try {
        await old.dispose()
      } catch {
        /* already closed */
      }
    }
    const auto = await mountPlugin(plugin, { config: { calendarEnabled: true }, host: { subprocess } })

    restorePlatform()
    restorePlatform = simulatePlatform('win32')
    resetCalls('open-ok')
    auto.logs.warn.length = 0
    const winDate = '2026-12-16'
    await auto.service.build(winDate)
    check('win32 build produced the report', auto.service.read(winDate) !== undefined)
    check('win32 build never spawns osascript', osascriptCalls().length === 0, JSON.stringify(spawnCalls()))
    check('win32 build logs no calendar warning', calendarWarnings(auto.logs).length === 0, calendarWarnings(auto.logs).join(' | '))

    restorePlatform()
    restorePlatform = simulatePlatform('darwin')
    resetCalls('mac-ok')
    auto.logs.warn.length = 0
    const macDate = '2026-12-17'
    await auto.service.build(macDate)
    check('darwin build produced the report', auto.service.read(macDate) !== undefined)
    check('darwin build writes Apple Calendar through osascript', osascriptCalls().length >= 1, JSON.stringify(spawnCalls()))
    check('darwin build logs no calendar warning', calendarWarnings(auto.logs).length === 0, calendarWarnings(auto.logs).join(' | '))
    instances.push(auto)
  }
} catch (error) {
  failures += 1
  console.log(`  FAIL unexpected exception — ${error?.stack ?? error}`)
} finally {
  await cleanup()
}

console.log(failures === 0 ? `\nwin-calendar: all ${checks} checks passed` : `\nwin-calendar: ${failures} FAILED of ${checks} checks`)
process.exitCode = failures === 0 ? 0 : 1
