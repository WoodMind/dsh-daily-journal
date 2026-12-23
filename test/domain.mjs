// The storage domain contract: the tmeet settings table, its defaults and
// validation, and the promise that a unit written by any earlier release
// (versions 1-5) still opens, keeps its rows, and gains the tables it lacks.
//
// The real host's `storageDomain` is not available under plain node, so the
// fake below implements only the contract `lib/domain.js` relies on:
// `open(domain)` accepts a stored unit whose version is either the current one
// or listed in `compatibleVersions`, creates tables this build knows but the
// unit lacks, bumps the unit to the build's version, and validates writes
// through each table's `valueSchema`. No file, no network, no real storage.
import { dailyReportDomain, openStore, preferenceRecord, tmeetRecord, reportRecord } from '../lib/domain.js'
import { openSqliteStore, tableSizes } from '../lib/sqlite-store.js'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 0.6.0 storage isolation (defense in depth): every `openStore` call below
// passes an explicit `backend` and/or `sqlitePath`/`jsonPath`, but the env
// vars still guard against any code path that falls through to
// `defaultSqlitePath()` / `defaultJsonPath()`. Point them at an empty scratch
// dir for the duration of this file and restore on exit, so nothing can ever
// reach the real ~/.dsh/storages/daily_report.db or its legacy json file.
const SCRATCH = mkdtempSync(join(tmpdir(), 'dr-domain-env-'))
const savedDbEnv = process.env.DSH_DAILY_REPORT_DB
const savedJsonEnv = process.env.DSH_DAILY_REPORT_JSON
process.env.DSH_DAILY_REPORT_DB = join(SCRATCH, 'daily_report.db')
process.env.DSH_DAILY_REPORT_JSON = join(SCRATCH, 'daily_report.json')
process.on('exit', () => {
  if (savedDbEnv === undefined) delete process.env.DSH_DAILY_REPORT_DB
  else process.env.DSH_DAILY_REPORT_DB = savedDbEnv
  if (savedJsonEnv === undefined) delete process.env.DSH_DAILY_REPORT_JSON
  else process.env.DSH_DAILY_REPORT_JSON = savedJsonEnv
  rmSync(SCRATCH, { recursive: true, force: true })
})

let failures = 0

function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${name}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
}

function equal(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  check(name, a === e, `got ${a}, expected ${e}`)
}

/** Run `fn` and return the error it threw, or null when it did not throw. */
function thrown(fn) {
  try {
    fn()
    return null
  } catch (error) {
    return error
  }
}

// ------------------------------------------------------------ test storage ---

/**
 * A unit on disk, seeded with the tables a given historical version had.
 * @param {number} version - domain version of the stored unit.
 */
function seedUnit(version) {
  const tables = { reports: new Map() }
  tables.reports.set(
    '2026-12-15',
    reportRecord.parse({ date: '2026-12-15', status: 'ready', markdown: '# 日报 · 2026-12-15\n', stats: { sessions: 2, turns: 5 } }),
  )
  if (version >= 2) {
    tables.targets = new Map([['t-1', { id: 't-1', kind: 'webhook', url: 'https://example.invalid/hook', token: '', label: '测试', enabled: true, createdAt: 1, updatedAt: 1 }]])
  }
  if (version >= 3) {
    tables.repos = new Map([['r-1', { id: 'r-1', path: '/Users/example/work/app', label: 'app', enabled: true, categories: ['work'], createdAt: 1, updatedAt: 1 }]])
    tables.entries = new Map([['2026-12-15#e-1', { id: 'e-1', date: '2026-12-15', kind: 'done', category: 'work', text: '写了日报', done: true, createdAt: 1, updatedAt: 1 }]])
  }
  if (version >= 4) {
    tables.schedule = new Map([['schedule', { enabled: false, time: '07:30', updatedAt: 1 }]])
  }
  if (version >= 5) {
    tables.tmeet = new Map([['tmeet', { enabled: false, updatedAt: 1 }]])
  }
  return { name: 'daily_report', version, tables }
}

/** Minimal in-memory stand-in for `ctx.storageDomain`, matching the real contract described above. */
function memoryHost(seed) {
  const unit = seed
  const opened = []
  const closed = []
  const ctx = {
    storageDomain: {
      async open(domain) {
        opened.push(domain)
        if (unit.name !== domain.name) throw new Error(`unit ${unit.name} does not belong to domain ${domain.name}`)
        if (unit.version !== domain.version && !(domain.compatibleVersions ?? []).includes(unit.version)) {
          throw new Error(`unit version ${unit.version} is not compatible with domain version ${domain.version}`)
        }
        // A table the build knows but the stored unit lacks loads empty.
        for (const name of Object.keys(domain.tables)) if (!unit.tables[name]) unit.tables[name] = new Map()
        unit.version = domain.version
        return {
          table(name) {
            const spec = domain.tables[name]
            if (spec === undefined) throw new Error(`unknown table ${name}`)
            const map = unit.tables[name]
            return {
              get: (key) => map.get(key),
              put: async (key, value) => {
                // Validation happens on write, as the real domain does.
                const parsed = spec.valueSchema.parse(value)
                map.set(key, parsed)
                return parsed
              },
              delete: async (key) => {
                map.delete(key)
              },
              entries: () => map.entries(),
              keys: () => [...map.keys()],
              get size() {
                return map.size
              },
            }
          },
          async close() {
            closed.push(true)
          },
        }
      },
    },
  }
  return { ctx, unit, opened, closed }
}

// ------------------------------------------------------------ domain shape ---

console.log('--- domain version ---')
check('the domain is still named daily_report', dailyReportDomain.name === 'daily_report', dailyReportDomain.name)
check('the domain version is bumped to 6', dailyReportDomain.version === 6, String(dailyReportDomain.version))
equal('compatibleVersions lists every older version 1-5', dailyReportDomain.compatibleVersions, [1, 2, 3, 4, 5])
check('the new tmeet table is declared and uses tmeetRecord', dailyReportDomain.tables.tmeet?.valueSchema === tmeetRecord)
check('the new preferences table is declared and uses preferenceRecord', dailyReportDomain.tables.preferences?.valueSchema === preferenceRecord)
equal(
  'all previous tables are still declared',
  Object.keys(dailyReportDomain.tables).sort(),
  ['entries', 'preferences', 'reports', 'repos', 'schedule', 'targets', 'tmeet'],
)

// -------------------------------------------------------- preferences schema ---

console.log('--- preferenceRecord ---')
equal('an empty preference row stores a null value', preferenceRecord.parse({}), { value: null })
equal('a category list value is kept as given', preferenceRecord.parse({ value: [{ key: 'work', label: '工作', builtin: true }] }), { value: [{ key: 'work', label: '工作', builtin: true }] })
equal('a calendar scope is kept as given', preferenceRecord.parse({ value: ['work'] }), { value: ['work'] })
for (const value of [null, undefined, [], 'work', 1, true]) {
  const error = thrown(() => preferenceRecord.parse(value))
  check(`a non-object preference row (${JSON.stringify(value)}) is rejected`, error instanceof Error && /expected an object/.test(error.message), String(error?.message))
}

// ------------------------------------------------------------- tmeet schema ---

console.log('--- tmeetRecord ---')
equal('an empty record defaults to enabled=true, updatedAt=0', tmeetRecord.parse({}), { enabled: true, updatedAt: 0 })
equal('a missing enabled flag defaults to true', tmeetRecord.parse({ updatedAt: 42 }), { enabled: true, updatedAt: 42 })
equal('an explicit false is kept', tmeetRecord.parse({ enabled: false, updatedAt: 7 }), { enabled: false, updatedAt: 7 })
equal('a valid record round-trips unchanged', tmeetRecord.parse({ enabled: true, updatedAt: 1700000000000 }), { enabled: true, updatedAt: 1700000000000 })

for (const value of [null, undefined, [], 'false', 1, true]) {
  const error = thrown(() => tmeetRecord.parse(value))
  check(`a non-object record (${JSON.stringify(value)}) is rejected`, error instanceof Error && /expected an object/.test(error.message), String(error?.message))
}

// Corrupt values must fail validation; none of them may be coerced to `true`.
const badFlags = ['false', 'true', '0', '1', '', 0, 1, null, {}, []]
for (const enabled of badFlags) {
  const error = thrown(() => tmeetRecord.parse({ enabled, updatedAt: 0 }))
  check(`enabled=${JSON.stringify(enabled)} is rejected instead of coerced`, error instanceof Error && /expected a boolean/.test(error.message), String(error?.message))
}
const safe = tmeetRecord.safeParse({ enabled: 'false', updatedAt: 0 })
check('safeParse reports failure for enabled="false"', safe.success === false, JSON.stringify(safe))

for (const updatedAt of ['now', null, NaN, Infinity, -Infinity, {}, []]) {
  const error = thrown(() => tmeetRecord.parse({ enabled: true, updatedAt }))
  check(`updatedAt=${JSON.stringify(updatedAt)} is rejected`, error instanceof Error && /expected a finite number/.test(error.message), String(error?.message))
}

// ----------------------------------------------------- old units still open ---

console.log('--- older units load and migrate ---')
for (const version of [1, 2, 3, 4, 5]) {
  const host = memoryHost(seedUnit(version))
  const store = await openStore(host.ctx, { backend: 'json' })
  const report = store.table.get('2026-12-15')
  check(`unit v${version}: opens and the stored report is intact`, report?.date === '2026-12-15' && report?.stats?.sessions === 2 && String(report?.markdown).startsWith('# 日报'))
  check(`unit v${version}: the unit is marked as version 6 after opening`, host.unit.version === 6, String(host.unit.version))
  if (version >= 2) check(`unit v${version}: push targets survive`, store.targets.get('t-1')?.label === '测试')
  if (version >= 3) {
    check(`unit v${version}: repos survive`, store.repos.get('r-1')?.path === '/Users/example/work/app')
    check(`unit v${version}: hand-written entries survive`, store.entries.get('2026-12-15#e-1')?.text === '写了日报')
  }
  if (version >= 4) check(`unit v${version}: the saved schedule survives`, store.schedule.get('schedule')?.time === '07:30' && store.schedule.get('schedule')?.enabled === false)
  if (version < 5) {
    check(`unit v${version}: the new tmeet table loads empty`, store.tmeet.get('tmeet') === undefined && store.tmeet.size === 0)
    equal(`unit v${version}: an absent tmeet row means enabled=true`, tmeetRecord.parse(store.tmeet.get('tmeet') ?? {}), { enabled: true, updatedAt: 0 })
  } else {
    check(`unit v${version}: the saved tmeet row survives`, store.tmeet.get('tmeet')?.enabled === false)
  }
  check(`unit v${version}: the preferences table loads empty`, store.preferences.size === 0)
  await store.close()
  check(`unit v${version}: close reaches the host unit`, host.closed.length === 1)
}

// A unit from the future (or an unknown older one) must be refused, not opened
// under a version contract that was never declared.
for (const version of [0, 7, 99]) {
  const host = memoryHost(seedUnit(4))
  host.unit.version = version
  const error = await openStore(host.ctx, { backend: 'json' }).then(() => null, (failure) => failure)
  check(`unit v${version}: refused as incompatible`, error instanceof Error && /not compatible/.test(error.message), String(error?.message))
  check(`unit v${version}: its stored version is left untouched`, host.unit.version === version, String(host.unit.version))
}

// --------------------------------------------------------- save, read, keep ---

console.log('--- saving and reading tmeet ---')
{
  const host = memoryHost(seedUnit(4))
  const store = await openStore(host.ctx, { backend: 'json' })
  check('openStore exposes a tmeet accessor beside schedule', typeof store.tmeet?.get === 'function' && typeof store.tmeet?.put === 'function' && typeof store.schedule?.get === 'function')
  equal(
    'openStore returns all seven table accessors: reports, targets, repos, entries, schedule, tmeet, preferences',
    ['table', 'targets', 'repos', 'entries', 'schedule', 'tmeet', 'preferences'].map((key) => typeof store[key]?.get),
    ['function', 'function', 'function', 'function', 'function', 'function', 'function'],
  )

  const saved = await store.tmeet.put('tmeet', { enabled: false, updatedAt: 1700000000000 })
  equal('a saved record is stored as given', store.tmeet.get('tmeet'), { enabled: false, updatedAt: 1700000000000 })
  equal('put returns the validated record', saved, { enabled: false, updatedAt: 1700000000000 })
  check('the stored row is the only row', store.tmeet.size === 1 && store.tmeet.keys()[0] === 'tmeet')

  // Saving a corrupt value is refused and leaves the previous row in place.
  for (const bad of ['false', 1, null, {}]) {
    const error = await store.tmeet.put('tmeet', { enabled: bad, updatedAt: 2 }).then(() => null, (failure) => failure)
    check(`put with enabled=${JSON.stringify(bad)} is refused`, error instanceof Error && /expected a boolean/.test(error.message), String(error?.message))
  }
  equal('the refused writes did not touch the saved row', store.tmeet.get('tmeet'), { enabled: false, updatedAt: 1700000000000 })

  // Re-saving with fields omitted falls back to the schema defaults, not to a
  // boolean coercion of whatever was stored before.
  await store.tmeet.put('tmeet', {})
  equal('saving an empty record falls back to enabled=true, updatedAt=0', store.tmeet.get('tmeet'), { enabled: true, updatedAt: 0 })
  await store.tmeet.put('tmeet', { enabled: false, updatedAt: 1700000000001 })
  await store.close()

  // Re-open the same unit: the choice survives a restart, and the version stays 5.
  const reopened = await openStore(host.ctx, { backend: 'json' })
  equal('a saved disabled choice survives a reopen', reopened.tmeet.get('tmeet'), { enabled: false, updatedAt: 1700000000001 })
  check('reopening keeps the unit at version 6', host.unit.version === 6, String(host.unit.version))
  check('the earlier report is still there after the tmeet write', reopened.table.get('2026-12-15')?.date === '2026-12-15')
  await reopened.close()
}

console.log('--- preferences persist ---')
{
  const host = memoryHost(seedUnit(4))
  const store = await openStore(host.ctx, { backend: 'json' })
  const categories = [{ key: 'work', label: '工作', builtin: true }]
  await store.preferences.put('categories', { value: categories })
  await store.preferences.put('calendarCategories', { value: ['work'] })
  check('a preference row is stored only under its key', store.preferences.size === 2 && store.preferences.keys().includes('categories'))
  await store.close()
  const reopened = await openStore(host.ctx, { backend: 'json' })
  equal('the saved category list survives a reopen', reopened.preferences.get('categories')?.value, categories)
  equal('the saved calendar scope survives a reopen', reopened.preferences.get('calendarCategories')?.value, ['work'])
  await reopened.close()
}

// A row already corrupted on disk is rejected on read: it is not silently
// turned into enabled=true.
console.log('--- corrupt stored rows fail closed ---')
for (const enabled of ['false', 1, null]) {
  const unit = seedUnit(4)
  unit.tables.tmeet = new Map([['tmeet', { enabled, updatedAt: 1 }]])
  const host = memoryHost(unit)
  const store = await openStore(host.ctx, { backend: 'json' })
  const raw = store.tmeet.get('tmeet')
  const error = thrown(() => tmeetRecord.parse(raw))
  check(`a stored enabled=${JSON.stringify(enabled)} is rejected when parsed`, error instanceof Error && /expected a boolean/.test(error.message), String(error?.message))
  await store.close()
}
{
  const unit = seedUnit(4)
  unit.tables.tmeet = new Map([['tmeet', { enabled: false, updatedAt: 'yesterday' }]])
  const store = await openStore(memoryHost(unit).ctx, { backend: 'json' })
  const error = thrown(() => tmeetRecord.parse(store.tmeet.get('tmeet')))
  check('a stored updatedAt that is not a number is rejected when parsed', error instanceof Error && /expected a finite number/.test(error.message), String(error?.message))
  await store.close()
}

// ------------------------------------------------------ sqlite persistence ---

console.log('--- sqlite persistence layer ---')
{
  const dir = mkdtempSync(join(tmpdir(), 'dr-domain-test-'))
  const dbPath = join(dir, 'daily_report.db')
  try {
    // A fresh database opens with all seven tables empty.
    const store = openSqliteStore({ path: dbPath, specs: dailyReportDomain.tables })
    equal('a fresh sqlite database has all seven tables empty', tableSizes(store), { reports: 0, targets: 0, repos: 0, entries: 0, schedule: 0, tmeet: 0, preferences: 0 })

    // A report round-trips with its snapshot extras intact.
    const report = reportRecord.parse({ date: '2026-12-23', status: 'ready', markdown: '# 日报', snapshot: { coverage: 0.9, meetings: [], meetingStatus: { ok: true, at: 1 } }, stats: { sessions: 2 } })
    await store.table.put('2026-12-23', report)
    const read = store.table.get('2026-12-23')
    check('a stored report reads back with its date and markdown', read?.date === '2026-12-23' && read?.markdown === '# 日报')
    check('snapshot fields the schema does not declare survive', read?.snapshot?.coverage === 0.9 && read?.snapshot?.meetingStatus?.ok === true)
    equal('schema defaults are applied on write', read?.entries, { done: [], doing: [], note: [] })

    // Validation rejects corrupt values and leaves the previous row alone.
    const corrupt = await store.tmeet.put('tmeet', { enabled: 'false', updatedAt: 1 }).then(() => null, (failure) => failure)
    check('a corrupt tmeet value is refused on write', corrupt instanceof Error && /expected a boolean/.test(corrupt.message), String(corrupt?.message))
    check('the refused write did not create a row', store.tmeet.get('tmeet') === undefined && store.tmeet.size === 0)

    // Persistence across a close/reopen.
    await store.schedule.put('schedule', { enabled: true, time: '09:00' })
    await store.close()
    const reopened = openSqliteStore({ path: dbPath, specs: dailyReportDomain.tables })
    check('the report survives a close and reopen', reopened.table.get('2026-12-23')?.markdown === '# 日报')
    equal('the schedule survives a close and reopen', reopened.schedule.get('schedule'), { enabled: true, time: '09:00', updatedAt: 0 })
    await reopened.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ------------------------------------------------------------ openStore backends ---

console.log('--- openStore backend selection ---')
{
  const dir = mkdtempSync(join(tmpdir(), 'dr-domain-open-'))
  const dbPath = join(dir, 'daily_report.db')
  const jsonPath = join(dir, 'daily_report.json')
  try {
    // No storageDomain and no database file yet: auto starts sqlite and
    // creates the file, because there is no json backend to fall back to.
    let store = await openStore({}, { backend: 'auto', sqlitePath: dbPath })
    check('auto with no storageDomain and no database starts sqlite', store.table.size === 0)
    check('choosing sqlite creates the database file', existsSync(dbPath))
    await store.table.put('2026-12-23', { date: '2026-12-23', status: 'ready', markdown: '# 日报' })
    await store.close()

    // The database now holds data: auto picks sqlite again and the row is there.
    store = await openStore({}, { backend: 'auto', sqlitePath: dbPath })
    check('auto with data in the database picks sqlite', store.table.get('2026-12-23')?.markdown === '# 日报')
    await store.close()

    // A legacy json file with data and no storageDomain: there is no json
    // backend to fall back to, so sqlite is created and wins.
    const emptyDb = join(dir, 'empty.db')
    writeFileSync(jsonPath, JSON.stringify({ unit: { name: 'daily_report', version: 6 }, tables: { reports: { '2026-12-22': { date: '2026-12-22', status: 'ready', markdown: '# old' } }, targets: {}, repos: {}, entries: {}, schedule: {}, tmeet: {}, preferences: {} } }))
    store = await openStore({}, { backend: 'auto', sqlitePath: emptyDb, jsonPath })
    check('auto with a non-empty json file and no storageDomain stays on sqlite', store.table.size === 0)
    await store.close()

    // The same situation with a storageDomain present: the json file wins
    // until the migration script moves the data over.
    const fakeDomain = {
      table(name) {
        const map = new Map()
        if (name === 'reports') map.set('2026-12-22', { date: '2026-12-22', status: 'ready', markdown: '# old' })
        return { get: (k) => map.get(k), put: async (k, v) => map.set(k, v), delete: async (k) => map.delete(k), entries: () => map.entries(), keys: () => [...map.keys()], get size() { return map.size } }
      },
      close: async () => {},
    }
    const ctx = { storageDomain: { async open() { return fakeDomain } } }
    store = await openStore(ctx, { backend: 'auto', sqlitePath: emptyDb, jsonPath })
    check('auto with an empty database and a non-empty json file falls back to json', store.table.get('2026-12-22')?.markdown === '# old')
    await store.close()

    // Forced backends.
    store = await openStore(ctx, { backend: 'json' })
    check('backend=json opens through the host storageDomain', typeof store.table.get === 'function')
    await store.close()
    store = await openStore({}, { backend: 'sqlite', sqlitePath: dbPath })
    check('backend=sqlite opens the database directly', store.table.get('2026-12-23')?.markdown === '# 日报')
    await store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

console.log('')
if (failures > 0) {
  console.log(`domain: ${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('domain: all checks passed')
}
