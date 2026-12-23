/**
 * 0.5.4 scheduled-run semantics.
 *
 * Unit layer: the due-time comparison and the "today's report" delivery helper
 * with fake clocks. Integration layer: the real plugin under node:test mock
 * timers — no real waiting, no real push, no Calendar write, no real profile.
 */
import { mock } from 'node:test'
import { mkdtempSync, cpSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN_SRC = fileURLToPath(new URL('..', import.meta.url))
const PROFILE = join(homedir(), '.dsh/profiles/desktop/node_modules')
const SCRATCH = mkdtempSync(join(tmpdir(), 'dailytest-054-'))
const PLUGIN_DIR = join(SCRATCH, 'plugin')
cpSync(PLUGIN_SRC, PLUGIN_DIR, {
  recursive: true,
  filter: (src) => !src.includes('/node_modules/') && !src.includes('/.git/'),
})
const scope = join(PLUGIN_DIR, 'node_modules', '@deepseek-ai')
mkdirSync(scope, { recursive: true })
symlinkSync(join(PROFILE, '@deepseek-ai/schemastery'), join(scope, 'schemastery'))
const stub = join(scope, 'dsh-tools')
mkdirSync(stub, { recursive: true })
writeFileSync(join(stub, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', exports: { '.': './index.js' } }))
writeFileSync(join(stub, 'index.js'), 'export function defineTool(options) { return options }\n')
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))

// 0.6.0 storage isolation: point the plugin's `openStore` auto backend at a
// private sqlite database inside this test's scratch dir (never the real
// ~/.dsh/storages/daily_report.db) and restore the env on exit.
const STORE_DIR = join(SCRATCH, 'store')
const STORE_DB = join(STORE_DIR, 'daily_report.db')
const savedDbEnv = process.env.DSH_DAILY_REPORT_DB
const savedJsonEnv = process.env.DSH_DAILY_REPORT_JSON
process.env.DSH_DAILY_REPORT_DB = STORE_DB
process.env.DSH_DAILY_REPORT_JSON = join(STORE_DIR, 'daily_report.json')
process.on('exit', () => {
  if (savedDbEnv === undefined) delete process.env.DSH_DAILY_REPORT_DB
  else process.env.DSH_DAILY_REPORT_DB = savedDbEnv
  if (savedJsonEnv === undefined) delete process.env.DSH_DAILY_REPORT_JSON
  else process.env.DSH_DAILY_REPORT_JSON = savedJsonEnv
})

let checks = 0
let failures = 0
function check(name, condition, detail = '') {
  checks += 1
  if (condition) {
    console.log(`  ok   ${name}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
}

const plugin = await import(pathToFileURL(join(PLUGIN_DIR, 'index.js')).href)
const { catchUpDate, deliverDailyReport, hasReachedScheduleTime, nextOccurrence } = await import(
  pathToFileURL(join(PLUGIN_DIR, 'lib/scheduler.js')).href
)
const { localDateKey } = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/dates.js')).href)
// A second handle onto the SAME scratch database the plugin opened, so the
// `host.reports()` assertions below read the real store the plugin writes
// (the fake in-memory storageDomain is never consulted once the env points at
// this sqlite file). WAL keeps the two connections in sync.
const { openSqliteStore: openInspectStore } = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/sqlite-store.js')).href)
const { dailyReportDomain: inspectDomain } = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/domain.js')).href)
let hostSeq = 0

/** Epoch ms for a local wall-clock moment. */
const at = (year, month, day, hours, minutes, seconds = 0) => new Date(year, month - 1, day, hours, minutes, seconds, 0).getTime()
const silent = { info() {}, warn() {} }

console.log('--- due-time comparison and catch-up decision (fake clocks) ---')
check('09:00 is not reached at 08:59:59', hasReachedScheduleTime('09:00', at(2026, 12, 17, 8, 59, 59)) === false)
check('09:00 is reached at exactly 09:00:00', hasReachedScheduleTime('09:00', at(2026, 12, 17, 9, 0, 0)) === true)
check('09:00 is reached after it (09:00:01)', hasReachedScheduleTime('09:00', at(2026, 12, 17, 9, 0, 1)) === true)
check('18:00 is not reached at 17:59', hasReachedScheduleTime('18:00', at(2026, 12, 17, 17, 59)) === false)
check('18:00 is reached at 18:00', hasReachedScheduleTime('18:00', at(2026, 12, 17, 18, 0)) === true)

const dueNow = at(2026, 12, 17, 9, 30)
check('enabled + missing + after time → today', catchUpDate({ now: dueNow, time: '09:00', enabled: true, hasReport: false }) === '2026-12-17')
check('enabled + missing + exactly at time → today', catchUpDate({ now: at(2026, 12, 17, 9, 0, 0), time: '09:00', enabled: true, hasReport: false }) === '2026-12-17')
check('enabled + missing + before time → no early build', catchUpDate({ now: at(2026, 12, 17, 9, 29), time: '09:30', enabled: true, hasReport: false }) === null)
check('report already exists → no-op', catchUpDate({ now: dueNow, time: '09:00', enabled: true, hasReport: true }) === null)
check('schedule disabled → no write even when due and missing', catchUpDate({ now: dueNow, time: '09:00', enabled: false, hasReport: false }) === null)
check('midnight local time keeps today\'s date (00:01, schedule 00:00)', catchUpDate({ now: at(2027, 1, 1, 0, 1), time: '00:00', enabled: true, hasReport: false }) === '2027-01-01')
check('late night before a 23:59 schedule stays unpicked on that day', catchUpDate({ now: at(2026, 12, 31, 23, 58), time: '23:59', enabled: true, hasReport: false }) === null)
check('year boundary: 23:59 on Dec 31 is still 2026-12-31', catchUpDate({ now: at(2026, 12, 31, 23, 59), time: '23:59', enabled: true, hasReport: false }) === '2026-12-31')

console.log('--- daily delivery builds/pushes today, not yesterday ---')
{
  const buildCalls = []
  const pushCalls = []
  const logs = { info: [], warn: [] }
  const logger = { info: (m) => logs.info.push(m), warn: (m) => logs.warn.push(m) }
  const build = async (date) => { buildCalls.push(date); return { stats: { sessions: 2 } } }
  const push = async (date) => { pushCalls.push(date); return [{ ok: true }, { ok: false }] }
  const result = await deliverDailyReport({ now: at(2026, 12, 17, 18, 0), build, push, pushEnabled: true, logger })
  check('18:00 fire on the 17th builds the 17th', buildCalls.join(',') === '2026-12-17', buildCalls.join(','))
  check('18:00 fire on the 17th pushes the 17th', pushCalls.join(',') === '2026-12-17', pushCalls.join(','))
  check('delivery reports the built date and target count', result.date === '2026-12-17' && result.pushed === 2, JSON.stringify(result))
  check('a failed target is still logged', logs.warn.some((m) => m.includes('2026-12-17') && m.includes('1/2')), JSON.stringify(logs))
  check('success log names the delivered day and target count', logs.info.some((m) => m.includes('2026-12-17') && m.includes('2 targets')), JSON.stringify(logs))
  buildCalls.length = 0
  pushCalls.length = 0
  await deliverDailyReport({ now: at(2026, 12, 18, 18, 0), build, push, pushEnabled: true, logger })
  check('the next day\'s 18:00 fire builds the next day', buildCalls.join(',') === '2026-12-18', buildCalls.join(','))
  check('the next day\'s 18:00 fire pushes the next day', pushCalls.join(',') === '2026-12-18', pushCalls.join(','))
  buildCalls.length = 0
  pushCalls.length = 0
  const noPush = await deliverDailyReport({ now: at(2026, 12, 17, 18, 0), build, push, pushEnabled: false, logger })
  check('pushEnabled=false builds today but does not push', buildCalls.join(',') === '2026-12-17' && pushCalls.length === 0 && noPush.pushed === 0, JSON.stringify({ buildCalls, pushCalls, noPush }))
  buildCalls.length = 0
  pushCalls.length = 0
  const none = await deliverDailyReport({ now: at(2026, 12, 17, 18, 0), build, push: async () => [], pushEnabled: true, logger })
  check('no targets: push returns empty and is reported as zero', none.date === '2026-12-17' && none.pushed === 0, JSON.stringify(none))
}
check('nextOccurrence: before 09:00 → same day 09:00', nextOccurrence('09:00', at(2026, 12, 17, 8, 0)) === at(2026, 12, 17, 9, 0, 0))
check('nextOccurrence: at/after 09:00 → next day 09:00', nextOccurrence('09:00', at(2026, 12, 17, 9, 0)) === at(2026, 12, 18, 9, 0, 0) && nextOccurrence('09:00', at(2026, 12, 17, 23, 0)) === at(2026, 12, 18, 9, 0, 0))

console.log('--- plugin apply: startup catch-up and scheduled fire (mock timers) ---')

const sessionQuery = {
  async listSessions() { return [] },
  async readTitleSnapshots(ids) { return ids.map(() => ({ status: 'fulfilled', value: { title: '' } })) },
  async readSession() { return { events: [] } },
}
const subprocess = {
  async resolveExecutable(name) { return name === 'osascript' ? '/usr/bin/osascript' : null },
  spawn(request) {
    const exe = String(request.argv?.[0] ?? '')
    if (/osascript$/.test(exe)) {
      const stream = (text) => ({ readFrom: () => ({ text, nextOffset: text.length, lossy: false }) })
      return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream('created\n'), stderr: stream('') } }
    }
    throw new Error(`unexpected real subprocess in schedule test: ${request.argv?.join(' ')}`)
  },
}
const makeTable = () => {
  const map = new Map()
  return {
    get: (k) => map.get(k),
    put: async (k, v) => { map.set(k, v) },
    entries: () => map.entries(),
    keys: () => [...map.keys()],
    get size() { return map.size },
    delete: async (k) => { map.delete(k) },
    deleteMany: async (ks) => { for (const k of ks) map.delete(k) },
    update: async (k, fn) => { map.set(k, fn(map.get(k))) },
  }
}
async function openHost(now, { enabled, time = '09:00', pushEnabled = false, seed, query } = {}) {
  const queryService = query ?? sessionQuery
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  // The plugin's `openStore` auto backend reads DSH_DAILY_REPORT_DB at apply()
  // time, so point it at this scenario's own private sqlite database inside
  // SCRATCH (never the real ~/.dsh/storages/daily_report.db) for the duration
  // of this host, then restore the previous value. The fake storageDomain is
  // therefore never consulted, and the assertions below inspect the real
  // persisted rows through a second handle on the same file.
  const hostDb = join(STORE_DIR, `host-${hostSeq++}.db`)
  const prevDb = process.env.DSH_DAILY_REPORT_DB
  const prevJson = process.env.DSH_DAILY_REPORT_JSON
  process.env.DSH_DAILY_REPORT_DB = hostDb
  process.env.DSH_DAILY_REPORT_JSON = join(STORE_DIR, `host-${hostSeq}.json`)
  const hostStore = openInspectStore({ path: hostDb, specs: inspectDomain.tables })
  const table = (name) => hostStore[name === 'reports' ? 'table' : name]
  const disposers = []
  const logger = { info() {}, warn() {} }
  const tools = { register() { return () => {} } }
  const commands = { register() { return () => {} } }
  const scheduleService = { async list() { return { items: [], shown: 0, total: 0, limit: 200, offset: 0 } }, async create() { return { record: {} } } }
  const webServer = { register() { return () => {} } }
  const domain = { table, close: async () => {} }
  const child = (extra) => ({
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
    provide() {},
    get(name) { return name === 'subprocess' ? subprocess : extra[name] },
    logger,
    ...extra,
  })
  const ctx = {
    logger,
    storageDomain: { async open() { return domain } },
    sessionQuery: queryService,
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    provide() {},
    get(name) { return name === 'subprocess' ? subprocess : undefined },
    inject(deps, cb) {
      const extra = {}
      if (deps.includes('tools')) extra.tools = tools
      if (deps.includes('commands')) extra.commands = commands
      if (deps.includes('schedule')) extra.schedule = scheduleService
      if (deps.includes('webServer')) extra.webServer = webServer
      if (deps.includes('connection')) extra.connection = { requestRejection: () => undefined }
      return cb(child(extra))
    },
  }
  // tmeet is off so builds never resolve or spawn the real CLI.
  await table('tmeet').put('tmeet', { enabled: false, updatedAt: 0 })
  if (seed !== undefined) await seed(table)
  await plugin.apply(ctx, plugin.Config({ scheduleEnabled: enabled, scheduleTime: time, pushEnabled }))
  const reports = () => table('reports')
  return {
    reports,
    async dispose() {
      for (const dispose of [...disposers].reverse()) {
        try { dispose() } catch { /* already gone */ }
      }
      mock.timers.reset()
      if (prevDb === undefined) delete process.env.DSH_DAILY_REPORT_DB
      else process.env.DSH_DAILY_REPORT_DB = prevDb
      if (prevJson === undefined) delete process.env.DSH_DAILY_REPORT_JSON
      else process.env.DSH_DAILY_REPORT_JSON = prevJson
      try { hostStore.close() } catch { /* already closed */ }
    },
  }
}
async function flush(rounds = 40) {
  for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

{
  const host = await openHost(at(2026, 12, 17, 8, 0, 0), { enabled: true, time: '09:00' })
  try {
    mock.timers.tick(20_000)
    await flush()
    check('startup 08:00 + 20s: before 09:00 builds nothing (no early today, no yesterday)', host.reports().size === 0, JSON.stringify([...host.reports().keys()]))
    mock.timers.tick(3_580_000)
    await flush()
    check('09:00 daily fire builds today\'s report (2026-12-17)', host.reports().get('2026-12-17')?.date === '2026-12-17', JSON.stringify([...host.reports().keys()]))
    check('...and never backfills yesterday', host.reports().get('2026-12-16') === undefined && host.reports().size === 1, JSON.stringify([...host.reports().keys()]))
    check('today\'s record is complete (markdown + stats)', typeof host.reports().get('2026-12-17')?.markdown === 'string' && typeof host.reports().get('2026-12-17')?.stats === 'object')
  } finally {
    await host.dispose()
  }
}
{
  const host = await openHost(at(2026, 12, 17, 9, 30, 0), { enabled: true, time: '09:00' })
  try {
    check('setup: no report exists before startup catch-up', host.reports().size === 0)
    mock.timers.tick(20_000)
    await flush()
    check('09:30 startup (after 09:00) catches up today', host.reports().get('2026-12-17')?.date === '2026-12-17', JSON.stringify([...host.reports().keys()]))
    check('due catch-up never writes yesterday', host.reports().get('2026-12-16') === undefined && host.reports().size === 1, JSON.stringify([...host.reports().keys()]))
  } finally {
    await host.dispose()
  }
}
{
  const sentinel = { date: '2026-12-17', markdown: 'ORIGINAL-REPORT', updatedAt: 123, stats: { sessions: 7 }, renderVersion: 10 }
  const host = await openHost(at(2026, 12, 17, 10, 0, 0), {
    enabled: true,
    time: '09:00',
    seed: async (table) => { await table('reports').put('2026-12-17', sentinel) },
  })
  try {
    mock.timers.tick(20_000)
    await flush()
    const record = host.reports().get('2026-12-17')
    check('missing report exists already → catch-up is a no-op (markdown untouched)', record?.markdown === 'ORIGINAL-REPORT', JSON.stringify(record?.markdown))
    check('existing report → updatedAt untouched (no rebuild)', record?.updatedAt === 123, String(record?.updatedAt))
    check('existing report → no yesterday write either', host.reports().size === 1, JSON.stringify([...host.reports().keys()]))
  } finally {
    await host.dispose()
  }
}
{
  const host = await openHost(at(2026, 12, 17, 10, 0, 0), { enabled: false, time: '09:00' })
  try {
    mock.timers.tick(20_000)
    await flush()
    mock.timers.tick(6 * 60 * 60 * 1000)
    await flush()
    check('disabled schedule: due time + missing report still writes nothing', host.reports().size === 0, JSON.stringify([...host.reports().keys()]))
  } finally {
    await host.dispose()
  }
}

{
  // Startup 10s before the scheduled minute: the runner starts today's build at
  // 09:00:00; the catch-up timer at 09:00:10 must not start a second build of
  // the same day while the first is still running.
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let listCalls = 0
  const slowQuery = {
    async listSessions() { listCalls += 1; if (listCalls === 1) await gate; return [] },
    async readTitleSnapshots(ids) { return ids.map(() => ({ status: 'fulfilled', value: { title: '' } })) },
    async readSession() { return { events: [] } },
  }
  const host = await openHost(at(2026, 12, 17, 8, 59, 50), { enabled: true, time: '09:00', query: slowQuery })
  try {
    mock.timers.tick(10_000)
    await flush()
    check('overlap setup: 09:00:00 runner started one build and is still reading', listCalls === 1, String(listCalls))
    mock.timers.tick(10_000)
    await flush()
    check('09:00:10 catch-up does not start a second build of the same day', listCalls === 1, String(listCalls))
    release()
    await flush()
    check('the single in-flight build finishes and stores today once', host.reports().get('2026-12-17')?.date === '2026-12-17' && host.reports().size === 1, JSON.stringify([...host.reports().keys()]))
  } finally {
    release()
    await host.dispose()
  }
}

mock.timers.reset()
console.log(`schedule-054: ${checks - failures}/${checks} ok, ${failures} FAIL`)
if (failures > 0) process.exit(1)
