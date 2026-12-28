/**
 * Data-directory contract regression (task-8), through the real plugin Web API.
 *
 * Covered:
 *   - dataDir precedence: DSH_DAILY_REPORT_DB > config.dataDir (~ expansion,
 *     relative to home) > ~/.dsh/storages; the effective DB is always
 *     `<dataDir>/daily_report.db` and never falls back to the legacy JSON store;
 *   - GET storage exposes dataDir / dataDirCustom / dataDirIsDefault /
 *     defaultDataDir / dataDirEditable / envOverride with correct values;
 *   - POST data-dir validation (same-origin, JSON content type, body shape,
 *     length, NUL, non-directory targets) leaves config and data untouched;
 *   - a successful migration copies all seven tables, switches the running
 *     service to the new DB, and saves dataDir through
 *     ctx.get('configEditor').edit(ctx.fiber.entry, change(prevConfig));
 *   - same-path is a no-op without touching the config editor;
 *   - empty dir restores the default location;
 *   - a target that already holds a daily_report.db (even empty) is refused;
 *   - an environment override makes POST data-dir refuse without side effects;
 *   - a config save failure rolls back the new DB and leaves the service on the
 *     old one; a later save still succeeds;
 *   - the cleanup marker on the next start removes only the migrated old
 *     daily_report.db / -wal / -shm, keeps unrelated files, and retries after
 *     a failed cleanup (read-only directory) without breaking startup.
 *   - migration failures keep a stable stage + system error (temp open/write/
 *     verify/close, rename retries, marker, open-new, post-open verify-new),
 *     roll back only the files the request owns, and never silently replace
 *     the live store; residual target WAL/SHM/journal files are refused;
 *   - legacy push records with error:null still migrate, and Windows drive
 *     path/case semantics are deterministic on every host.
 *
 * Every scenario uses a private fake HOME and scratch DBs; the real ~/.dsh
 * store and the real profile are never opened or written.
 */
import fs from 'node:fs'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { createApi, createEditor, importFromCopy, installPluginCopy, mountPlugin } from './support/plugin-instance.mjs'

const REAL_ENV = {
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  DSH_DAILY_REPORT_DB: process.env.DSH_DAILY_REPORT_DB,
  DSH_DAILY_REPORT_JSON: process.env.DSH_DAILY_REPORT_JSON,
}
const SCRATCH = mkdtempSync(join(tmpdir(), 'dailytest-data-dir-'))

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

const mounted = []
async function disposeAll() {
  for (const instance of mounted.splice(0)) {
    try {
      await instance.dispose()
    } catch {
      /* already closed */
    }
  }
}
function restoreRealEnv() {
  for (const [key, value] of Object.entries(REAL_ENV)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}
async function cleanup() {
  await disposeAll()
  rmSync(SCRATCH, { recursive: true, force: true })
  restoreRealEnv()
}
process.on('exit', () => {
  try { rmSync(SCRATCH, { recursive: true, force: true }) } catch { /* ignore */ }
})

const pluginDir = installPluginCopy(SCRATCH)
const plugin = await importFromCopy(pluginDir, 'index.js')
const { openSqliteStore } = await importFromCopy(pluginDir, 'lib/sqlite-store.js')
const { dailyReportDomain } = await importFromCopy(pluginDir, 'lib/domain.js')
const { expandDataDir, sameDirectory, validateDataDirInput } = await importFromCopy(pluginDir, 'lib/data-dir.js')

const STORES = ['reports', 'targets', 'repos', 'entries', 'schedule', 'tmeet', 'preferences']
function accessor(store, name) {
  return name === 'reports' ? store.table : store[name]
}

// One record per table; every value passes the domain schema unchanged.
const SEED = {
  reports: [
    ['2026-12-15', {
      date: '2026-12-15',
      status: 'ready',
      markdown: '# 日报 · 2026-12-15\n\n## 今日要点\n\n- 迁移验证\n',
      renderVersion: 12,
      stats: { sessions: 3, turns: 8, userMessages: 2, toolCalls: 4, filesChanged: 1, commits: 0, todosDone: 0, todosOpen: 0 },
    }],
  ],
  targets: [
    ['t-1', { id: 't-1', kind: 'webhook', url: 'https://example.invalid/hook', token: '', label: '个人微信', enabled: false, categories: ['work'], createdAt: 1, updatedAt: 2 }],
  ],
  repos: [
    ['repo-1', { id: 'repo-1', path: '/tmp/fake-repo', label: 'fake-repo', enabled: false, categories: ['work'], createdAt: 1, updatedAt: 2 }],
  ],
  entries: [
    ['2026-12-15#e-1', { id: 'e-1', date: '2026-12-15', kind: 'done', text: '整理迁移脚本', category: 'work', done: false, createdAt: 1, updatedAt: 2 }],
  ],
  schedule: [
    ['schedule', { enabled: false, time: '07:30', updatedAt: 3 }],
  ],
  tmeet: [
    ['tmeet', { enabled: false, updatedAt: 4 }],
  ],
  preferences: [
    ['calendarCategories', { value: ['work'] }],
  ],
}

async function seedDb(dbPath, { extra = {} } = {}) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const store = openSqliteStore({ path: dbPath, specs: dailyReportDomain.tables })
  for (const name of STORES) {
    const rows = [...(SEED[name] ?? []), ...(extra[name] ?? [])]
    for (const [key, value] of rows) await accessor(store, name).put(key, value)
  }
  store.close()
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) out[key] = canonical(value[key])
    return out
  }
  return value
}
/** Dump every table of a scratch DB, canonicalised for deep comparison. */
function dumpDb(dbPath) {
  const store = openSqliteStore({ path: dbPath, specs: dailyReportDomain.tables })
  const out = {}
  for (const name of STORES) {
    out[name] = [...accessor(store, name).entries()].map(([key, value]) => [key, canonical(value)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  }
  store.close()
  return out
}

/** Point this process at a private fake home and unset the env override. */
function setHome(name) {
  const home = join(SCRATCH, `home-${name}`)
  mkdirSync(home, { recursive: true })
  process.env.HOME = home
  process.env.USERPROFILE = home
  delete process.env.DSH_DAILY_REPORT_DB
  process.env.DSH_DAILY_REPORT_JSON = join(home, 'legacy', 'daily_report.json')
  return { home, defaultDir: join(home, '.dsh', 'storages'), defaultDb: join(home, '.dsh', 'storages', 'daily_report.db') }
}

async function mount({ config = {}, editor, host = {} } = {}) {
  const configEditor = editor ?? createEditor()
  const instance = await mountPlugin(plugin, { config, host: { configEditor, ...host } })
  mounted.push(instance)
  return { instance, editor: configEditor, api: createApi(instance.routes), service: instance.service }
}
async function unmount(handle) {
  const index = mounted.indexOf(handle.instance)
  if (index !== -1) mounted.splice(index, 1)
  await handle.instance.dispose()
}
async function getStorage(handle) {
  const res = await handle.api('GET', 'storage')
  return { res, storage: res.json?.storage ?? {}, json: res.json }
}
async function postDir(handle, body, options) {
  return handle.api('POST', 'data-dir', body, options)
}
function validFailure(label, res) {
  check(`[${label}] responds with an error status`, res.status >= 400, `status ${res.status} body ${res.text.slice(0, 160)}`)
  check(`[${label}] body is ok:false with an error`, res.json?.ok === false && typeof res.json?.error === 'string' && res.json.error.length > 0, res.text.slice(0, 200))
}

/** An Error shaped like a Node fs error, for Windows-semantics fault injection. */
function fsFaultError(code, text, syscall, path, destination) {
  const error = new Error(`${code}: ${text}, ${syscall} '${path}'${destination === undefined ? '' : ` -> '${destination}'`}`)
  error.code = code
  error.errno = -1
  error.syscall = syscall
  error.path = path
  if (destination !== undefined) error.dest = destination
  return error
}

/**
 * Temporarily replace fs functions for the duration of `fn`. Each fault handler
 * gets the original arguments and returns an Error to throw (or undefined to
 * call the real function). `syncBuiltinESMExports` updates the named
 * `import { … } from 'node:fs'` bindings used inside the plugin modules.
 */
async function withFsFaults(faults, fn) {
  const names = Object.keys(faults)
  const originals = {}
  for (const name of names) {
    originals[name] = fs[name]
    fs[name] = function (...args) {
      const injected = faults[name](...args)
      if (injected instanceof Error) throw injected
      return originals[name].apply(fs, args)
    }
  }
  syncBuiltinESMExports()
  try {
    return await fn()
  } finally {
    for (const name of names) fs[name] = originals[name]
    syncBuiltinESMExports()
  }
}

/** The temporary database file(s) a migration builds beside the target. */
function isMigrationTemp(path) {
  return String(path).includes('.daily_report.db.migrate-')
}
function migrationLeftovers(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.includes('.daily_report.db.migrate-')) : []
}

// ============================================================ A: precedence ===
async function scenarioPrecedence() {
  console.log('--- A. dataDir precedence and GET storage fields ---')
  let { home, defaultDir, defaultDb } = setHome('precedence-default')

  let h = await mount()
  let { res, storage } = await getStorage(h)
  check('GET storage succeeds', res.status === 200 && res.json?.ok === true, res.text.slice(0, 200))
  for (const key of ['dataDir', 'dataDirCustom', 'dataDirIsDefault', 'defaultDataDir', 'dataDirEditable', 'envOverride']) {
    check(`storage exposes ${key}`, key in storage, Object.keys(storage).join(','))
  }
  same('default dataDir is ~/.dsh/storages', storage.dataDir, defaultDir)
  same('defaultDataDir is ~/.dsh/storages', storage.defaultDataDir, defaultDir)
  same('default dbPath is ~/.dsh/storages/daily_report.db', storage.dbPath, defaultDb)
  check('default flags: custom=false, isDefault=true, editable=true, envOverride=false', storage.dataDirCustom === false && storage.dataDirIsDefault === true && storage.dataDirEditable === true && storage.envOverride === false, JSON.stringify(storage))
  check('the default DB lives inside the fake home, never the real one', existsSync(defaultDb) && defaultDb.startsWith(home))
  await unmount(h)

  // A fresh fake home for the configured-directory cases, so nothing from the
  // default-mount case above can be mistaken for a fallback.
  ;({ home, defaultDir, defaultDb } = setHome('precedence-config'))
  const customDir = join(SCRATCH, 'precedence-data', 'custom-a')
  h = await mount({ config: { dataDir: customDir } })
  ;({ storage } = await getStorage(h))
  same('config.dataDir beats the default dir', storage.dataDir, customDir)
  same('dbPath follows config.dataDir', storage.dbPath, join(customDir, 'daily_report.db'))
  check('custom flags: custom=true, isDefault=false, editable=true, envOverride=false', storage.dataDirCustom === true && storage.dataDirIsDefault === false && storage.dataDirEditable === true && storage.envOverride === false, JSON.stringify(storage))
  same('defaultDataDir still reports the default', storage.defaultDataDir, defaultDir)
  check('config DB file was created', existsSync(join(customDir, 'daily_report.db')))
  check('no DB was created at the default location when config.dataDir is set', !existsSync(defaultDb))
  check('legacy JSON fallback was never opened', !existsSync(join(home, 'legacy', 'daily_report.json')))
  await unmount(h)

  h = await mount({ config: { dataDir: '~/journal-data' } })
  ;({ storage } = await getStorage(h))
  same('~ expands to the home directory', storage.dataDir, join(home, 'journal-data'))
  same('~ dbPath is under the expanded dir', storage.dbPath, join(home, 'journal-data', 'daily_report.db'))
  await unmount(h)

  h = await mount({ config: { dataDir: 'journal-rel' } })
  ;({ storage } = await getStorage(h))
  same('relative dataDir resolves against home', storage.dataDir, join(home, 'journal-rel'))
  same('relative dbPath is under the resolved dir', storage.dbPath, join(home, 'journal-rel', 'daily_report.db'))
  await unmount(h)

  // env override > config.dataDir
  ;({ home, defaultDir, defaultDb } = setHome('precedence-env'))
  const envDir = join(SCRATCH, 'precedence-data', 'env-dir')
  const envDb = join(envDir, 'daily_report.db')
  process.env.DSH_DAILY_REPORT_DB = envDb
  const ignoredDir = join(SCRATCH, 'precedence-data', 'ignored-config-dir')
  h = await mount({ config: { dataDir: ignoredDir } })
  ;({ storage } = await getStorage(h))
  same('DSH_DAILY_REPORT_DB beats config.dataDir', storage.dbPath, envDb)
  check('env flags: envOverride=true, editable=false, isDefault=false', storage.envOverride === true && storage.dataDirEditable === false && storage.dataDirIsDefault === false, JSON.stringify(storage))
  same('dataDir reports the env directory', storage.dataDir, envDir)
  check('the env DB file was created', existsSync(envDb))
  check('config.dataDir is not created under an env override', !existsSync(ignoredDir))
  check('the default dir is not created under an env override', !existsSync(defaultDb))
  await unmount(h)

  // env override with a non-default file name still reports the parent dir + full path
  const namedDir = join(SCRATCH, 'precedence-data', 'env-named')
  const namedDb = join(namedDir, 'team-journal.db')
  process.env.DSH_DAILY_REPORT_DB = namedDb
  h = await mount()
  ;({ storage } = await getStorage(h))
  same('a custom-named env DB is used verbatim', storage.dbPath, namedDb)
  same('dataDir is the custom-named env DB parent directory', storage.dataDir, namedDir)
  check('the custom-named env DB file exists', existsSync(namedDb))
  await unmount(h)
  delete process.env.DSH_DAILY_REPORT_DB
}

// ============================================================ B: validation ===
async function scenarioValidation() {
  console.log('--- B. POST data-dir validation leaves everything untouched ---')
  const { home, defaultDb } = setHome('validation')
  const editor = createEditor()
  const h = await mount({ editor })
  const before = dumpDb(defaultDb)

  const fresh = () => join(SCRATCH, 'validation-targets', `case-${Math.random().toString(36).slice(2)}`)

  // content-type
  {
    const target = fresh()
    const res = await postDir(h, undefined, { headers: { 'content-type': 'text/plain' }, rawBody: JSON.stringify({ dir: target }) })
    validFailure('non-JSON content type', res)
    check('[non-JSON content type] target was not created', !existsSync(target))
  }
  // cross-origin
  {
    const target = fresh()
    const res = await postDir(h, { dir: target }, { headers: { host: 'dsh.internal', origin: 'http://evil.example' } })
    validFailure('cross-origin Origin header', res)
    check('[cross-origin Origin header] target was not created', !existsSync(target))
  }
  {
    const target = fresh()
    const res = await postDir(h, { dir: target }, { headers: { 'sec-fetch-site': 'cross-site' } })
    validFailure('Sec-Fetch-Site cross-site', res)
    check('[Sec-Fetch-Site cross-site] target was not created', !existsSync(target))
  }
  // malformed JSON
  {
    const res = await postDir(h, undefined, { rawBody: '{"dir":' })
    validFailure('malformed JSON', res)
  }
  // non-object JSON
  {
    const res = await postDir(h, ['/tmp/x'])
    validFailure('array body', res)
  }
  // missing dir
  {
    const res = await postDir(h, {})
    validFailure('missing dir', res)
  }
  // wrong type
  {
    const res = await postDir(h, { dir: 42 })
    validFailure('non-string dir', res)
  }
  // NUL byte
  {
    const res = await postDir(h, { dir: join(SCRATCH, 'bad\u0000dir') })
    validFailure('NUL byte in dir', res)
    check('[NUL byte in dir] returns 400', res.status === 400, `status ${res.status}`)
  }
  // overlong
  {
    const target = `/${'x'.repeat(1100)}`
    const res = await postDir(h, { dir: target })
    validFailure('overlong dir', res)
    check('[overlong dir] nothing was created', !existsSync(target))
  }
  // existing regular file as target
  {
    const fileTarget = join(SCRATCH, 'validation-targets', 'a-regular-file')
    mkdirSync(dirname(fileTarget), { recursive: true })
    writeFileSync(fileTarget, 'not a directory')
    const res = await postDir(h, { dir: fileTarget })
    validFailure('target is a regular file', res)
    check('[target is a regular file] the file is left untouched', existsSync(fileTarget) && readFileSync(fileTarget, 'utf8') === 'not a directory')
  }
  // parent is a regular file
  {
    const blocker = join(SCRATCH, 'validation-targets', 'blocker-file')
    mkdirSync(dirname(blocker), { recursive: true })
    writeFileSync(blocker, 'blocker')
    const res = await postDir(h, { dir: join(blocker, 'sub') })
    validFailure('parent path is a regular file', res)
    check('[parent path is a regular file] the blocker is left untouched', readFileSync(blocker, 'utf8') === 'blocker')
  }
  // directory containing NUL creation attempts must not have touched config
  check('no invalid request called the config editor', editor.calls.length === 0, `calls=${editor.calls.length}`)
  same('config keeps its dataDir', editor.config.dataDir, '')

  const { storage } = await getStorage(h)
  same('storage still reports the default dir', storage.dataDir, join(home, '.dsh', 'storages'))
  same('storage dbPath is unchanged', storage.dbPath, defaultDb)
  check('default DB content is unchanged after invalid requests', JSON.stringify(dumpDb(defaultDb)) === JSON.stringify(before))
  await unmount(h)
}

// ======================================= C: migrate, write, restore & cleanup ===
async function scenarioRoundtrip() {
  console.log('--- C. migrate -> runtime write -> startup cleanup -> restore default ---')
  const { home, defaultDir, defaultDb } = setHome('roundtrip')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor, config: {} })
  const sourceBefore = dumpDb(defaultDb)
  let { storage } = await getStorage(h)
  same('seeded source exposes one record per table', storage.counts, { reports: 1, entries: 1, repos: 1, targets: 1, schedule: 1, tmeet: 1, preferences: 1 })

  const targetDir = join(SCRATCH, 'roundtrip-data', 'nested', 'custom')
  const targetDb = join(targetDir, 'daily_report.db')
  check('migration target does not exist yet', !existsSync(targetDir))

  const res = await postDir(h, { dir: targetDir })
  check('POST data-dir succeeds', res.status === 200 && res.json?.ok === true, `status ${res.status} body ${res.text.slice(0, 240)}`)
  const body = res.json ?? {}
  same('response reports migrated:true', body.migrated, true)
  same('response from is the old data directory', body.from, defaultDir)
  same('response to is the new data directory', body.to, targetDir)
  same('response dbPath is the new DB path', body.dbPath, targetDb)
  same('response dataDir is the normalized target dir', body.dataDir, targetDir)

  check('the new DB exists (nested dirs created)', existsSync(targetDb))
  same('all seven tables were migrated losslessly', dumpDb(targetDb), sourceBefore)
  check('the old DB still exists right after migration (cleanup is deferred)', existsSync(defaultDb))
  same('the old DB is still intact right after migration', dumpDb(defaultDb), sourceBefore)

  check('configEditor.edit was called exactly once', editor.calls.length === 1, `calls=${editor.calls.length}`)
  check('edit received ctx.fiber.entry as the entry', editor.calls[0]?.entry === h.instance.ctx.fiber.entry, JSON.stringify(editor.calls[0]?.entry))
  check('edit received a function change(previousConfig)', typeof editor.calls[0]?.change === 'function')
  const basePrev = { calendarName: 'DSH 日报', exportDir: 'Downloads', calendarEnabled: false, pushEnabled: false, scheduleEnabled: false, dataDir: '' }
  if (typeof editor.calls[0]?.change === 'function') {
    const next = await editor.calls[0].change({ ...basePrev })
    check('change(prev) returns a config carrying the new dataDir', next?.dataDir === targetDir, JSON.stringify(next))
    check('change(prev) preserves unrelated config fields', next?.calendarName === 'DSH 日报' && next?.exportDir === 'Downloads', JSON.stringify(next))
  }
  same('editor config now stores dataDir', editor.config.dataDir, targetDir)
  same('editor config keeps other fields', { calendarName: editor.config.calendarName, exportDir: editor.config.exportDir }, { calendarName: 'DSH 日报', exportDir: 'Downloads' })

  ;({ storage } = await getStorage(h))
  // The same running instance now serves the new DB.
  same('GET storage switches dataDir to the target', storage.dataDir, targetDir)
  same('GET storage switches dbPath to the target DB', storage.dbPath, targetDb)
  check('storage flags after migration: custom=true, isDefault=false, editable=true, envOverride=false', storage.dataDirCustom === true && storage.dataDirIsDefault === false && storage.dataDirEditable === true && storage.envOverride === false, JSON.stringify(storage))
  same('storage counts still match the migrated data', storage.counts, { reports: 1, entries: 1, repos: 1, targets: 1, schedule: 1, tmeet: 1, preferences: 1 })
  check('the running instance reads the migrated report from the new DB', h.service.read('2026-12-15') !== undefined)
  check('the cleanup marker is waiting in the new directory', existsSync(join(targetDir, '.daily-report-cleanup.json')))

  // Runtime writes after the switch land in the new DB, not the old one.
  await h.service.saveEntry({ date: '2026-12-16', kind: 'done', text: '切换数据目录后新增的一行' })
  const afterWrite = dumpDb(targetDb)
  check('a runtime write lands in the new DB', afterWrite.entries.some(([key, value]) => key.startsWith('2026-12-16#') && value.text === '切换数据目录后新增的一行'), JSON.stringify(afterWrite.entries.map(([k]) => k)))
  same('the old DB receives none of the new writes', dumpDb(defaultDb), sourceBefore)
  check('the new DB keeps all original rows too', afterWrite.targets.length === 1 && afterWrite.repos.length === 1 && afterWrite.preferences.length === 1 && afterWrite.schedule.length === 1 && afterWrite.tmeet.length === 1 && afterWrite.reports.length === 1)
  ;({ storage } = await getStorage(h))
  same('storage counts now include the new entry', storage.counts.entries, 2)

  await unmount(h)

  // Next start with dataDir=custom: cleanup marker removes the old DB files.
  const editor2 = createEditor()
  const savedConfig = { ...editor.config }
  const h2 = await mount({ editor: editor2, config: savedConfig })
  check('next start: old DB was removed by the cleanup marker', !existsSync(defaultDb))
  check('next start: old DB -wal was removed', !existsSync(`${defaultDb}-wal`))
  check('next start: old DB -shm was removed', !existsSync(`${defaultDb}-shm`))
  check('next start: the new DB is intact', existsSync(targetDb))
  check('next start: the consumed marker is gone from the new dir', !existsSync(join(targetDir, '.daily-report-cleanup.json')))
  ;({ storage } = await getStorage(h2))
  same('next start: storage reports the new dataDir', storage.dataDir, targetDir)
  same('next start: storage reports the new dbPath', storage.dbPath, targetDb)
  check('next start: flags describe a custom dir', storage.dataDirCustom === true && storage.dataDirIsDefault === false && storage.dataDirEditable === true && storage.envOverride === false, JSON.stringify(storage))
  same('next start: the migrated data and the runtime entry survive the restart', storage.counts.entries, 2)
  same('next start: the report survives the restart', storage.counts.reports, 1)
  const targetBeforeRestore = dumpDb(targetDb)

  // Restore default with dir: ''
  const restore = await postDir(h2, { dir: '' })
  check('POST data-dir "" succeeds', restore.status === 200 && restore.json?.ok === true, `status ${restore.status} body ${restore.text.slice(0, 240)}`)
  const rb = restore.json ?? {}
  same('restore reports migrated:true', rb.migrated, true)
  same('restore from is the custom data directory', rb.from, targetDir)
  same('restore to is the default data directory', rb.to, defaultDir)
  same('restore dbPath is the default DB', rb.dbPath, defaultDb)
  check('restore returns dataDir as a string', typeof rb.dataDir === 'string', JSON.stringify(rb))
  check('restore returns a normalized dataDir (default dir or empty)', rb.dataDir === defaultDir || rb.dataDir === '', `dataDir=${JSON.stringify(rb.dataDir)}`)
  same('restore persisted dataDir as empty string', editor2.config.dataDir, '')
  check('the default DB was recreated with all migrated data', existsSync(defaultDb))
  same('restore migrated all seven tables from the custom DB', dumpDb(defaultDb), targetBeforeRestore)
  check('the custom DB still exists right after restore (cleanup deferred)', existsSync(targetDb))
  check('restore left a cleanup marker in the default dir', existsSync(join(defaultDir, '.daily-report-cleanup.json')))

  ;({ storage } = await getStorage(h2))
  same('GET storage returns to the default dir immediately after restore', storage.dataDir, defaultDir)
  same('GET storage returns to the default DB immediately after restore', storage.dbPath, defaultDb)
  check('storage flags after restore: isDefault=true, custom=false, editable=true', storage.dataDirIsDefault === true && storage.dataDirCustom === false && storage.dataDirEditable === true && storage.envOverride === false, JSON.stringify(storage))
  same('storage counts after restore include the runtime entry', storage.counts.entries, 2)
  check('the running instance reads the report from the default DB after restore', h2.service.read('2026-12-15') !== undefined)

  await unmount(h2)

  // Next start back on the default config: cleanup removes the custom DB files.
  const h3 = await mount({ config: { ...editor2.config }, editor: createEditor() })
  check('after restart the old custom DB was removed', !existsSync(targetDb))
  check('after restart the old custom DB -wal was removed', !existsSync(`${targetDb}-wal`))
  check('after restart the old custom DB -shm was removed', !existsSync(`${targetDb}-shm`))
  check('after restart the default-dir marker was consumed', !existsSync(join(defaultDir, '.daily-report-cleanup.json')))
  ;({ storage } = await getStorage(h3))
  same('after restart the default DB serves the data', storage.dbPath, defaultDb)
  same('after restart the runtime entry is still served', storage.counts.entries, 2)
  same('after restart the default DB on disk equals the restored snapshot', dumpDb(defaultDb), targetBeforeRestore)
  await unmount(h3)
}

// ====================================================== D: same-path no-op ===
async function scenarioSamePath() {
  console.log('--- D. same-path requests are a no-op ---')
  const { home, defaultDir, defaultDb } = setHome('samepath')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const before = dumpDb(defaultDb)

  const res = await postDir(h, { dir: defaultDir })
  check('same explicit default path succeeds', res.status === 200 && res.json?.ok === true, `status ${res.status} body ${res.text.slice(0, 200)}`)
  same('same explicit default path reports migrated:false', res.json?.migrated, false)
  same('same explicit default path reports from=to=default dir', { from: res.json?.from, to: res.json?.to }, { from: defaultDir, to: defaultDir })
  same('same explicit default path reports dbPath/dataDir', { dbPath: res.json?.dbPath, dataDir: res.json?.dataDir }, { dbPath: defaultDb, dataDir: defaultDir })

  const spelled = await postDir(h, { dir: '~/.dsh/storages' })
  check('same path spelled with ~ is also a no-op', spelled.status === 200 && spelled.json?.ok === true && spelled.json?.migrated === false, `status ${spelled.status} body ${spelled.text.slice(0, 200)}`)
  same('~ spelling normalizes to the default dir', spelled.json?.to, defaultDir)

  const dotty = await postDir(h, { dir: join(home, '.dsh', 'storages', '..', 'storages', '.') })
  check('same path spelled with . and .. is also a no-op', dotty.status === 200 && dotty.json?.ok === true && dotty.json?.migrated === false, `status ${dotty.status} body ${dotty.text.slice(0, 200)}`)

  check('same-path requests never called the config editor', editor.calls.length === 0, `calls=${editor.calls.length}`)
  same('same-path requests left config.dataDir alone', editor.config.dataDir, '')
  same('same-path requests left the DB unchanged', dumpDb(defaultDb), before)
  check('same-path requests wrote no cleanup marker', !existsSync(join(defaultDir, '.daily-report-cleanup.json')))
  const { storage } = await getStorage(h)
  same('storage still reports the default dir', storage.dataDir, defaultDir)
  await unmount(h)

  // Same path against a configured custom dir, spelled differently.
  const customDir = join(SCRATCH, 'samepath-data', 'custom')
  const h2 = await mount({ config: { dataDir: customDir } })
  const customDb = join(customDir, 'daily_report.db')
  check('custom-dir instance opened its DB', existsSync(customDb))
  const before2 = dumpDb(customDb)
  const res2 = await postDir(h2, { dir: `${customDir}/.` })
  check('same custom path (with trailing /.) is a no-op', res2.status === 200 && res2.json?.ok === true && res2.json?.migrated === false, `status ${res2.status} body ${res2.text.slice(0, 200)}`)
  same('same custom path reports the custom dir', { from: res2.json?.from, to: res2.json?.to }, { from: customDir, to: customDir })
  same('same custom path left the custom DB unchanged', dumpDb(customDb), before2)
  await unmount(h2)
}

// ==================================================== D/E: no-op & refusals ===
async function scenarioTargetAlreadyHasDb() {
  console.log('--- E. migration refuses a target that already has a database ---')
  const { defaultDb } = setHome('existing')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)

  const occupiedDir = join(SCRATCH, 'existing-data', 'occupied')
  const occupiedDb = join(occupiedDir, 'daily_report.db')
  await seedDb(occupiedDb, {
    extra: {
      targets: [['keep-existing', { id: 'keep-existing', kind: 'webhook', url: 'https://example.invalid/keep', token: '', label: '已有目标', enabled: true, categories: [], createdAt: 10, updatedAt: 11 }]],
    },
  })
  const occupiedBefore = dumpDb(occupiedDb)
  const res = await postDir(h, { dir: occupiedDir })
  validFailure('occupied target', res)
  check('[occupied target] returns 400 or 409', res.status === 400 || res.status === 409, `status ${res.status}`)
  check('[occupied target] config editor was not called', editor.calls.length === 0, `calls=${editor.calls.length}`)
  same('[occupied target] existing target DB content is untouched', dumpDb(occupiedDb), occupiedBefore)
  same('[occupied target] source DB content is untouched', dumpDb(defaultDb), sourceBefore)
  const leftInOccupied = readdirSync(occupiedDir).filter((name) => !['daily_report.db', 'daily_report.db-wal', 'daily_report.db-shm'].includes(name))
  same('[occupied target] no temp/marker files are left behind', leftInOccupied, [])

  // An existing but empty file named daily_report.db is still someone else's file.
  const emptyDir = join(SCRATCH, 'existing-data', 'empty-file')
  mkdirSync(emptyDir, { recursive: true })
  const emptyDb = join(emptyDir, 'daily_report.db')
  writeFileSync(emptyDb, '')
  const resEmpty = await postDir(h, { dir: emptyDir })
  validFailure('empty daily_report.db file in target', resEmpty)
  check('[empty daily_report.db file in target] the zero-byte file is preserved', existsSync(emptyDb) && readFileSync(emptyDb).length === 0)
  check('[empty daily_report.db file in target] config editor was not called', editor.calls.length === 0, `calls=${editor.calls.length}`)

  let { storage } = await getStorage(h)
  same('storage stays on the default DB after refusals', storage.dbPath, defaultDb)
  same('default DB keeps its content after refusals', dumpDb(defaultDb), sourceBefore)

  // The service is still healthy: a fresh target migrates fine.
  const goodDir = join(SCRATCH, 'existing-data', 'fresh')
  const good = await postDir(h, { dir: goodDir })
  check('a fresh target still migrates after refusals', good.status === 200 && good.json?.ok === true && good.json?.migrated === true, `status ${good.status} body ${good.text.slice(0, 200)}`)
  same('the fresh target holds the full seven-table snapshot', dumpDb(join(goodDir, 'daily_report.db')), sourceBefore)
  same('the saved config now points at the fresh target', editor.config.dataDir, goodDir)
  ;({ storage } = await getStorage(h))
  same('the running instance switched to the fresh target', storage.dbPath, join(goodDir, 'daily_report.db'))
  await unmount(h)
}

async function scenarioEnvOverrideRefuses() {
  console.log('--- F. env override refuses POST data-dir ---')
  const { home } = setHome('envguard')
  const envDir = join(SCRATCH, 'envguard-data', 'env-store')
  const envDb = join(envDir, 'daily_report.db')
  await seedDb(envDb)
  process.env.DSH_DAILY_REPORT_DB = envDb
  const editor = createEditor()
  const h = await mount({ editor, config: { dataDir: join(SCRATCH, 'envguard-data', 'config-ignored') } })
  const envBefore = dumpDb(envDb)

  let { storage } = await getStorage(h)
  check('GET storage flags env override as not editable', storage.envOverride === true && storage.dataDirEditable === false, JSON.stringify(storage))
  same('storage dbPath is the env DB', storage.dbPath, envDb)

  const freshDir = join(SCRATCH, 'envguard-data', 'fresh-target')
  const res = await postDir(h, { dir: freshDir })
  validFailure('env override custom dir', res)
  check('[env override custom dir] config editor was not called', editor.calls.length === 0, `calls=${editor.calls.length}`)
  check('[env override custom dir] target dir was not created', !existsSync(freshDir))
  same('[env override custom dir] env DB content untouched', dumpDb(envDb), envBefore)

  const resDefault = await postDir(h, { dir: '' })
  validFailure('env override restore default', resDefault)
  check('[env override restore default] config editor was not called', editor.calls.length === 0, `calls=${editor.calls.length}`)
  check('[env override restore default] config.dataDir target still not created', !existsSync(join(SCRATCH, 'envguard-data', 'config-ignored')))
  check('[env override restore default] default dir not created', !existsSync(join(home, '.dsh')))

  ;({ storage } = await getStorage(h))
  same('storage stays on the env DB after refusals', storage.dbPath, envDb)
  check('storage still reports envOverride', storage.envOverride === true)
  await unmount(h)
  delete process.env.DSH_DAILY_REPORT_DB
}

// ================================================ G: save failure rolls back ===
async function scenarioSaveFailure() {
  console.log('--- G. config save failure rolls back the new DB ---')
  const { defaultDb } = setHome('savefail')
  await seedDb(defaultDb)
  const editor = createEditor()
  editor.fail = 'EACCES: config file is read-only (injected by test)'
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)

  const targetDir = join(SCRATCH, 'savefail-data', 'rolled-back')
  const targetDb = join(targetDir, 'daily_report.db')
  const res = await postDir(h, { dir: targetDir })
  validFailure('save failure', res)
  check('[save failure] the config editor was attempted once', editor.calls.length === 1, `calls=${editor.calls.length}`)
  check('[save failure] the error message reaches the response', String(res.json?.error ?? '').includes('read-only'), JSON.stringify(res.json))
  same('[save failure] config.dataDir is unchanged', editor.config.dataDir, '')
  check('[save failure] the new DB was rolled back', !existsSync(targetDb))
  const leftovers = existsSync(targetDir) ? readdirSync(targetDir) : []
  same('[save failure] no temp files are left in the target dir', leftovers, [])

  const { storage } = await getStorage(h)
  same('[save failure] storage stays on the default DB', storage.dbPath, defaultDb)
  same('[save failure] storage flags stay default', { dataDirCustom: storage.dataDirCustom, dataDirIsDefault: storage.dataDirIsDefault, dataDirEditable: storage.dataDirEditable }, { dataDirCustom: false, dataDirIsDefault: true, dataDirEditable: true })
  same('[save failure] source DB is untouched', dumpDb(defaultDb), sourceBefore)

  // Recovery: once the editor works again, the same running instance migrates.
  editor.fail = null
  const goodDir = join(SCRATCH, 'savefail-data', 'recovered')
  const good = await postDir(h, { dir: goodDir })
  check('[recovery] a later migration succeeds', good.status === 200 && good.json?.ok === true && good.json?.migrated === true, `status ${good.status} body ${good.text.slice(0, 200)}`)
  check('[recovery] editor was called again', editor.calls.length === 2, `calls=${editor.calls.length}`)
  same('[recovery] config now stores the new dataDir', editor.config.dataDir, goodDir)
  same('[recovery] the new DB holds all seven tables', dumpDb(join(goodDir, 'daily_report.db')), sourceBefore)
  const after = await getStorage(h)
  same('[recovery] storage switched to the recovered target', after.storage.dbPath, join(goodDir, 'daily_report.db'))
  same('[recovery] the old DB is unchanged after the move', dumpDb(defaultDb), sourceBefore)
  await unmount(h)
}

// ====================================== H: cleanup marker scoping & retries ===
async function scenarioCleanupMarker() {
  console.log('--- H. cleanup marker: only migrated old DB files, retry after failure ---')
  const { defaultDir, defaultDb } = setHome('cleanup')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)

  const customDir = join(SCRATCH, 'cleanup-data', 'custom-live')
  const customDb = join(customDir, 'daily_report.db')
  const migrated = await postDir(h, { dir: customDir })
  check('initial migration succeeds', migrated.status === 200 && migrated.json?.migrated === true, `status ${migrated.status} body ${migrated.text.slice(0, 200)}`)
  await unmount(h)
  check('old DB still present before restart', existsSync(defaultDb))

  // Placeholder WAL/SHM files next to the old DB and unrelated neighbours.
  const sidecars = { [`${defaultDb}-wal`]: 'wal-sidecar', [`${defaultDb}-shm`]: 'shm-sidecar' }
  for (const [path, text] of Object.entries(sidecars)) if (!existsSync(path)) writeFileSync(path, text)
  const unrelated = {
    'other.db': 'other-db-content',
    'daily_report.json': '{"reports":[]}',
    'notes.txt': 'keep-me',
    'daily_report.db.bak': 'keep-backup',
    'daily_report.db2': 'keep-db2',
  }
  for (const [name, text] of Object.entries(unrelated)) writeFileSync(join(defaultDir, name), text)
  // Unrelated neighbour in the new live dir and a foreign dir that also owns a daily_report.db.
  writeFileSync(join(customDir, 'user-notes.txt'), 'live-dir-note')
  const otherStoreDir = join(SCRATCH, 'cleanup-data', 'other-store')
  const otherStoreDb = join(otherStoreDir, 'daily_report.db')
  await seedDb(otherStoreDb)
  const otherBefore = dumpDb(otherStoreDb)

  const savedConfig = { ...editor.config }
  const probe = join(defaultDir, 'probe-writability')
  writeFileSync(probe, 'probe')
  chmodSync(defaultDir, 0o555)
  let readOnlyEnforced = false
  try {
    unlinkSync(probe)
  } catch {
    readOnlyEnforced = true
  }
  if (!readOnlyEnforced) {
    console.log('  note read-only directory could not be enforced in this environment; retry-after-failure assertions will be skipped')
    chmodSync(defaultDir, 0o755)
  }

  // Restart #1: cleanup fails (read-only old dir); startup must still succeed,
  // and the marker must survive for a retry.
  const h2 = await mount({ config: savedConfig, editor: createEditor() })
  const s1 = await getStorage(h2)
  check('startup succeeds even when cleanup fails', s1.res.status === 200 && s1.storage.dbPath === customDb, s1.res.text.slice(0, 200))
  same('the live DB still serves the report', s1.storage.counts.reports, 1)
  if (readOnlyEnforced) {
    check('failed cleanup left the old DB in place', existsSync(defaultDb))
    check('failed cleanup left the old WAL sidecar in place', existsSync(`${defaultDb}-wal`))
    check('failed cleanup left the old SHM sidecar in place', existsSync(`${defaultDb}-shm`))
    await unmount(h2)
    chmodSync(defaultDir, 0o755)

    // Restart #2: the retained marker retries and now succeeds.
    const h3 = await mount({ config: savedConfig, editor: createEditor() })
    check('retry removed the old DB', !existsSync(defaultDb))
    check('retry removed the old DB -wal', !existsSync(`${defaultDb}-wal`))
    check('retry removed the old DB -shm', !existsSync(`${defaultDb}-shm`))
    await checkSurvivors(h3, customDir, customDb, defaultDir, unrelated, otherStoreDir, otherStoreDb, otherBefore, sourceBefore)
    await unmount(h3)
  } else {
    await unmount(h2)
    chmodSync(defaultDir, 0o755)
    // Without enforcement we can still verify the normal cleanup path below.
    const h3 = await mount({ config: savedConfig, editor: createEditor() })
    await checkSurvivors(h3, customDir, customDb, defaultDir, unrelated, otherStoreDir, otherStoreDb, otherBefore, sourceBefore)
    await unmount(h3)
  }

  // Restart #3 (idempotent): no marker left, same files, same data.
  const h4 = await mount({ config: savedConfig, editor: createEditor() })
  await checkSurvivors(h4, customDir, customDb, defaultDir, unrelated, otherStoreDir, otherStoreDb, otherBefore, sourceBefore)
  const s4 = await getStorage(h4)
  check('third start still loads with the live dir', s4.res.status === 200 && s4.storage.dbPath === customDb)
  await unmount(h4)
}

async function checkSurvivors(h, customDir, customDb, defaultDir, unrelated, otherStoreDir, otherStoreDb, otherBefore, sourceBefore) {
  check('cleanup kept unrelated files: other.db', existsSync(join(defaultDir, 'other.db')) && readFileSync(join(defaultDir, 'other.db'), 'utf8') === unrelated['other.db'])
  check('cleanup kept unrelated files: daily_report.json', existsSync(join(defaultDir, 'daily_report.json')) && readFileSync(join(defaultDir, 'daily_report.json'), 'utf8') === unrelated['daily_report.json'])
  check('cleanup kept unrelated files: notes.txt', existsSync(join(defaultDir, 'notes.txt')) && readFileSync(join(defaultDir, 'notes.txt'), 'utf8') === unrelated['notes.txt'])
  check('cleanup kept lookalike files: daily_report.db.bak', existsSync(join(defaultDir, 'daily_report.db.bak')) && readFileSync(join(defaultDir, 'daily_report.db.bak'), 'utf8') === unrelated['daily_report.db.bak'])
  check('cleanup kept lookalike files: daily_report.db2', existsSync(join(defaultDir, 'daily_report.db2')) && readFileSync(join(defaultDir, 'daily_report.db2'), 'utf8') === unrelated['daily_report.db2'])
  check('cleanup kept the live DB in the new dir', existsSync(customDb))
  check('cleanup kept unrelated files in the live dir', existsSync(join(customDir, 'user-notes.txt')) && readFileSync(join(customDir, 'user-notes.txt'), 'utf8') === 'live-dir-note')
  check('cleanup did not touch another directory that owns a daily_report.db', existsSync(otherStoreDb))
  check('another directory DB content was untouched', JSON.stringify(dumpDb(otherStoreDb)) === JSON.stringify(otherBefore))
  same('the live DB still holds the migrated seven-table snapshot', dumpDb(customDb), sourceBefore)
  const { storage } = await getStorage(h)
  check('service is running on the live DB after cleanup', h.instance.service !== undefined && storage.dataDir === customDir && storage.dbPath === customDb, JSON.stringify({ dataDir: storage.dataDir, dbPath: storage.dbPath }))
}

// ============================ J: single-file temp database (Windows locks) ===
async function scenarioTempDatabaseIsSingleFile() {
  console.log('--- J. migration temp database stays single-file (no WAL sidecars) ---')
  const { defaultDb } = setHome('nowal')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)

  const probeDir = join(SCRATCH, 'nowal-data', 'probe')
  const probePath = join(probeDir, 'probe.db')
  let deleteMode = ''
  let openNames = []
  let closeNames = []
  try {
    const probe = openSqliteStore({ path: probePath, specs: dailyReportDomain.tables, journalMode: 'DELETE' })
    await probe.preferences.put('probe', { value: ['work'] })
    deleteMode = String(probe.db.prepare('PRAGMA journal_mode').get().journal_mode)
    openNames = readdirSync(probeDir).sort()
    probe.close()
    closeNames = readdirSync(probeDir).sort()
  } catch (error) {
    check('DELETE-mode store can be opened and written', false, String(error?.stack ?? error))
  }
  check('journalMode DELETE is honoured (reported: delete)', deleteMode === 'delete', `reported ${JSON.stringify(deleteMode)}`)
  same('no -wal/-shm sidecars while the DELETE-mode store is open and written', openNames, ['probe.db'])
  same('no -wal/-shm sidecars after the DELETE-mode store closes', closeNames, ['probe.db'])

  const targetDir = join(SCRATCH, 'nowal-data', 'target')
  const targetDb = join(targetDir, 'daily_report.db')
  const sidecarUnlinks = []
  let res
  await withFsFaults({
    unlinkSync(path) {
      const name = String(path)
      if (isMigrationTemp(name) && (name.endsWith('-wal') || name.endsWith('-shm'))) {
        sidecarUnlinks.push(name)
        return fsFaultError('EBUSY', 'resource busy or locked (injected Windows lock)', 'unlink', name)
      }
      return undefined
    },
  }, async () => {
    res = await postDir(h, { dir: targetDir })
  })
  check('migration succeeds although unlinking a temp sidecar would be EBUSY on Windows', res.status === 200 && res.json?.ok === true, `status ${res.status} body ${res.text.slice(0, 300)}`)
  same('migration never attempts to unlink temp -wal/-shm sidecars', sidecarUnlinks, [])
  check('the migrated DB exists and is intact', existsSync(targetDb) && JSON.stringify(dumpDb(targetDb)) === JSON.stringify(sourceBefore))
  same('no temp files are left in the target dir', migrationLeftovers(targetDir), [])
  same('config now points at the migrated folder', editor.config.dataDir, targetDir)
  const { storage } = await getStorage(h)
  same('running service switched to the migrated DB', storage.dbPath, targetDb)
  await unmount(h)
}

// ==================== K: transient sharing violation on rename is retried ===
async function scenarioTransientRenameRetry() {
  console.log('--- K. transient sharing violation on rename is retried ---')
  const { defaultDb } = setHome('rename-transient')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)
  const targetDir = join(SCRATCH, 'rename-transient-data', 'target')
  const targetDb = join(targetDir, 'daily_report.db')
  let attempts = 0
  let res
  await withFsFaults({
    renameSync(path, destination) {
      if (isMigrationTemp(path) && String(destination) === targetDb) {
        attempts += 1
        if (attempts <= 2) return fsFaultError('EBUSY', 'resource busy or locked (injected transient lock)', 'rename', String(path), String(destination))
      }
      return undefined
    },
  }, async () => {
    res = await postDir(h, { dir: targetDir })
  })
  check('migration succeeds after transient EBUSY rename failures', res.status === 200 && res.json?.ok === true && res.json?.migrated === true, `status ${res.status} body ${res.text.slice(0, 300)}`)
  same('rename was retried until it succeeded', attempts, 3)
  check('the target DB holds the full snapshot', existsSync(targetDb) && JSON.stringify(dumpDb(targetDb)) === JSON.stringify(sourceBefore))
  check('the old DB still holds its data (cleanup is deferred)', JSON.stringify(dumpDb(defaultDb)) === JSON.stringify(sourceBefore))
  same('no temp files remain after the retried rename', migrationLeftovers(targetDir), [])
  same('config was saved after the retry', editor.config.dataDir, targetDir)
  await unmount(h)
}

// ============ L: persistent rename failure is diagnostic and recoverable ===
async function scenarioPersistentRenameFailure() {
  console.log('--- L. persistent rename failure is diagnostic, leaves the old store usable ---')
  const { defaultDir, defaultDb } = setHome('rename-fail')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)
  const targetDir = join(SCRATCH, 'rename-fail-data', 'target')
  const targetDb = join(targetDir, 'daily_report.db')
  let attempts = 0
  let res
  await withFsFaults({
    renameSync(path, destination) {
      if (isMigrationTemp(path) && String(destination) === targetDb) {
        attempts += 1
        return fsFaultError('EPERM', 'operation not permitted (injected persistent lock)', 'rename', String(path), String(destination))
      }
      return undefined
    },
  }, async () => {
    res = await postDir(h, { dir: targetDir })
  })
  check('persistent rename failure responds with an error', res.status === 500, `status ${res.status} body ${res.text.slice(0, 300)}`)
  same('error code stays data-dir-migration-failed', res.json?.code, 'data-dir-migration-failed')
  same('error carries the failing stage', res.json?.stage, 'rename')
  check('error message names the stage, system code and underlying error', String(res.json?.error ?? '').includes('rename') && String(res.json?.error ?? '').includes('EPERM') && String(res.json?.error ?? '').includes('injected persistent lock'), JSON.stringify(res.json))
  check('detail keeps the full stage error', typeof res.json?.detail === 'string' && res.json.detail.includes('EPERM') && res.json.detail.includes('injected persistent lock'), JSON.stringify(res.json))
  same('rename was attempted the bounded number of times', attempts, 6)
  check('config editor was never called', editor.calls.length === 0, `calls=${editor.calls.length}`)
  same('config.dataDir is unchanged', editor.config.dataDir, '')
  check('the target DB was not created', !existsSync(targetDb))
  same('no temp files are left in the target dir', migrationLeftovers(targetDir), [])
  same('source DB is untouched', dumpDb(defaultDb), sourceBefore)
  let { storage } = await getStorage(h)
  same('storage still points at the default DB', storage.dbPath, defaultDb)
  same('storage still reports the default dir', storage.dataDir, defaultDir)
  // The original store keeps serving writes after the failed move.
  await h.service.saveEntry({ date: '2026-12-17', kind: 'done', text: '迁移失败后仍可写入' })
  const afterFailedWrite = dumpDb(defaultDb)
  check('a write through the running service succeeds after the failure', afterFailedWrite.entries.some(([key, value]) => key.startsWith('2026-12-17#') && value.text === '迁移失败后仍可写入'), JSON.stringify(afterFailedWrite.entries.map(([k]) => k)))
  ;({ storage } = await getStorage(h))
  same('storage counts include the new entry', storage.counts.entries, 2)
  // Recovery on the same instance once the lock is gone.
  const goodDir = join(SCRATCH, 'rename-fail-data', 'recovered')
  const good = await postDir(h, { dir: goodDir })
  check('a later migration succeeds once rename is possible again', good.status === 200 && good.json?.ok === true && good.json?.migrated === true, `status ${good.status} body ${good.text.slice(0, 300)}`)
  check('recovered target holds the data written after the failed attempt', JSON.stringify(dumpDb(join(goodDir, 'daily_report.db'))) === JSON.stringify(afterFailedWrite))
  await unmount(h)
}

// =================== M: cleanup-marker failure is diagnostic, rolls back ===
async function scenarioMarkerFailure() {
  console.log('--- M. cleanup-marker failure is diagnostic and rolls back the new DB ---')
  const { defaultDir, defaultDb } = setHome('marker-fail')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)
  const targetDir = join(SCRATCH, 'marker-fail-data', 'target')
  const targetDb = join(targetDir, 'daily_report.db')
  const marker = join(targetDir, '.daily-report-cleanup.json')
  let res
  await withFsFaults({
    writeFileSync(path) {
      if (String(path) === marker) return fsFaultError('EACCES', 'permission denied (injected marker failure)', 'open', String(path))
      return undefined
    },
  }, async () => {
    res = await postDir(h, { dir: targetDir })
  })
  check('marker failure responds with an error', res.status === 500, `status ${res.status}`)
  same('error code stays data-dir-migration-failed', res.json?.code, 'data-dir-migration-failed')
  same('error carries stage marker', res.json?.stage, 'marker')
  check('error names the marker stage and system error', String(res.json?.error ?? '').includes('marker') && String(res.json?.error ?? '').includes('EACCES') && String(res.json?.error ?? '').includes('injected marker failure'), JSON.stringify(res.json))
  check('detail keeps the system error', typeof res.json?.detail === 'string' && res.json.detail.includes('injected marker failure'), JSON.stringify(res.json))
  check('the migrated target DB was rolled back', !existsSync(targetDb))
  check('no marker was left behind', !existsSync(marker))
  same('target dir is empty after rollback', existsSync(targetDir) ? readdirSync(targetDir) : [], [])
  check('config editor was never called', editor.calls.length === 0, `calls=${editor.calls.length}`)
  same('config.dataDir is unchanged', editor.config.dataDir, '')
  same('source DB is untouched', dumpDb(defaultDb), sourceBefore)
  const { storage } = await getStorage(h)
  same('storage still points at the default DB', storage.dbPath, defaultDb)
  same('storage still reports the default dir', storage.dataDir, defaultDir)
  await h.service.saveEntry({ date: '2026-12-18', kind: 'done', text: '标记失败后仍可写入' })
  const afterWrite = dumpDb(defaultDb)
  check('the old store still accepts writes after the marker failure', afterWrite.entries.some(([key, value]) => key.startsWith('2026-12-18#') && value.text === '标记失败后仍可写入'))
  await unmount(h)
}

// ============= N: opening the new DB failure is diagnostic, rolls back ===
async function scenarioNewDatabaseOpenFailure() {
  console.log('--- N. opening the new DB failure is diagnostic and rolls back ---')
  const { defaultDir, defaultDb } = setHome('open-new-fail')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)
  const targetDir = join(SCRATCH, 'open-new-fail-data', 'target')
  const targetDb = join(targetDir, 'daily_report.db')
  const marker = join(targetDir, '.daily-report-cleanup.json')
  const require = createRequire(import.meta.url)
  const { DatabaseSync } = require('node:sqlite')
  const originalPrepare = DatabaseSync.prototype.prepare
  let injected = 0
  DatabaseSync.prototype.prepare = function (sql, ...rest) {
    if (typeof sql === 'string' && /PRAGMA\s+journal_mode\s*=\s*WAL/i.test(sql)) {
      injected += 1
      throw fsFaultError('EACCES', 'unable to open database file (injected WAL failure)', 'prepare', String(sql))
    }
    return originalPrepare.call(this, sql, ...rest)
  }
  let res
  try {
    res = await postDir(h, { dir: targetDir })
  } finally {
    DatabaseSync.prototype.prepare = originalPrepare
  }
  check('open-new failure responds with an error', res.status === 500, `status ${res.status}`)
  same('the fresh WAL open was attempted once (only after temp build/verify)', injected, 1)
  same('error code stays data-dir-migration-failed', res.json?.code, 'data-dir-migration-failed')
  same('error carries stage open-new', res.json?.stage, 'open-new')
  check('error names the open-new stage and system error', String(res.json?.error ?? '').includes('open-new') && String(res.json?.error ?? '').includes('EACCES') && String(res.json?.error ?? '').includes('injected WAL failure'), JSON.stringify(res.json))
  check('detail keeps the system error', typeof res.json?.detail === 'string' && res.json.detail.includes('injected WAL failure'), JSON.stringify(res.json))
  check('the new DB was rolled back', !existsSync(targetDb))
  check('the marker was rolled back', !existsSync(marker))
  same('target dir is empty after rollback', existsSync(targetDir) ? readdirSync(targetDir) : [], [])
  check('config editor was never called', editor.calls.length === 0, `calls=${editor.calls.length}`)
  same('config.dataDir is unchanged', editor.config.dataDir, '')
  same('source DB is untouched', dumpDb(defaultDb), sourceBefore)
  const { storage } = await getStorage(h)
  same('storage still points at the default DB', storage.dbPath, defaultDb)
  same('storage still reports the default dir', storage.dataDir, defaultDir)
  await h.service.saveEntry({ date: '2026-12-19', kind: 'done', text: '打开新库失败后仍可写入' })
  check('the old store still accepts writes after the open-new failure', dumpDb(defaultDb).entries.some(([key, value]) => key.startsWith('2026-12-19#') && value.text === '打开新库失败后仍可写入'))
  // Recovery after the failure source is gone.
  const goodDir = join(SCRATCH, 'open-new-fail-data', 'recovered')
  const good = await postDir(h, { dir: goodDir })
  check('a later migration succeeds once the new DB can be opened', good.status === 200 && good.json?.ok === true && good.json?.migrated === true, `status ${good.status} body ${good.text.slice(0, 300)}`)
  await unmount(h)
}

// ====== O: a target with only stale WAL/SHM/journal must be refused ======
async function scenarioResidualTargetSidecars() {
  console.log('--- O. residual target sidecars are refused before any write ---')
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const label = `sidecar ${suffix}`
    const { defaultDb } = setHome(`residual-${suffix.slice(1)}`)
    await seedDb(defaultDb)
    const editor = createEditor()
    const h = await mount({ editor })
    const sourceBefore = dumpDb(defaultDb)
    const targetDir = join(SCRATCH, `residual-${suffix.slice(1)}-data`)
    mkdirSync(targetDir, { recursive: true })
    const targetDb = join(targetDir, 'daily_report.db')
    const sidecar = `${targetDb}${suffix}`
    writeFileSync(sidecar, 'stale journal bytes', 'utf8')
    const res = await postDir(h, { dir: targetDir })
    check(`[${label}] responds 409 without touching the target`, res.status === 409, `status ${res.status} body ${res.text.slice(0, 200)}`)
    same(`[${label}] error code is data-dir-target-sidecars`, res.json?.code, 'data-dir-target-sidecars')
    check(`[${label}] error names the residual file`, String(res.json?.error ?? '').includes(`daily_report.db${suffix}`), JSON.stringify(res.json))
    check(`[${label}] the stale sidecar is left byte-for-byte intact`, existsSync(sidecar) && readFileSync(sidecar, 'utf8') === 'stale journal bytes')
    check(`[${label}] no main database is created`, !existsSync(targetDb))
    same(`[${label}] no migration temp or marker is left`, readdirSync(targetDir), [`daily_report.db${suffix}`])
    same(`[${label}] config editor was never called`, editor.calls.length, 0)
    same(`[${label}] config.dataDir is unchanged`, editor.config.dataDir, '')
    same(`[${label}] source DB is untouched`, dumpDb(defaultDb), sourceBefore)
    await unmount(h)
  }
}

// ==== P: a corrupt source row reports table/key/stage and writes nothing ====
async function scenarioSchemaFailureContext() {
  console.log('--- P. schema failure names the table/key and leaves both DBs untouched ---')
  const require = createRequire(import.meta.url)
  const { DatabaseSync } = require('node:sqlite')
  const { defaultDb } = setHome('schema-fail')
  await seedDb(defaultDb)
  const raw = new DatabaseSync(defaultDb)
  const row = raw.prepare('SELECT record FROM reports WHERE key = ?').get('2026-12-15')
  const bad = JSON.parse(row.record)
  bad.stats.sessions = 'many'
  raw.prepare('UPDATE reports SET record = ? WHERE key = ?').run(JSON.stringify(bad), '2026-12-15')
  raw.close()
  const sourceBefore = dumpDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const targetDir = join(SCRATCH, 'schema-fail-data')
  const res = await postDir(h, { dir: targetDir })
  check('schema failure responds 500', res.status === 500, `status ${res.status} body ${res.text.slice(0, 160)}`)
  same('error code stays data-dir-migration-failed', res.json?.code, 'data-dir-migration-failed')
  same('error stage is write', res.json?.stage, 'write')
  check('error names table and row key', String(res.json?.error ?? '').includes('table reports row 2026-12-15 failed schema validation'), JSON.stringify(res.json))
  check('detail keeps the schema reason', typeof res.json?.detail === 'string' && /schema validation/i.test(res.json.detail) && res.json.detail.includes('reports'), JSON.stringify(res.json))
  check('no target database is created', !existsSync(join(targetDir, 'daily_report.db')))
  same('no temp or marker is left in the target dir', existsSync(targetDir) ? readdirSync(targetDir) : [], [])
  same('config editor was never called', editor.calls.length, 0)
  same('source DB is untouched', dumpDb(defaultDb), sourceBefore)
  await unmount(h)
}

// ===== Q: legacy push records with `error: null` are still migratable =====
async function scenarioLegacyNullPushError() {
  console.log('--- Q. legacy push records with error:null migrate unchanged ---')
  const require = createRequire(import.meta.url)
  const { DatabaseSync } = require('node:sqlite')
  const { defaultDb } = setHome('legacy-null-push')
  await seedDb(defaultDb)
  const raw = new DatabaseSync(defaultDb)
  const row = raw.prepare('SELECT record FROM reports WHERE key = ?').get('2026-12-15')
  const record = JSON.parse(row.record)
  record.pushes = [{ target: 't-1', ok: false, at: 1, error: null }]
  raw.prepare('UPDATE reports SET record = ? WHERE key = ?').run(JSON.stringify(record), '2026-12-15')
  raw.close()
  const editor = createEditor()
  const h = await mount({ editor })
  const targetDir = join(SCRATCH, 'legacy-null-push-data')
  const targetDb = join(targetDir, 'daily_report.db')
  const res = await postDir(h, { dir: targetDir })
  check('a legacy null push.error does not block migration', res.status === 200 && res.json?.ok === true && res.json?.migrated === true, `status ${res.status} body ${res.text.slice(0, 300)}`)
  const migrated = dumpDb(targetDb)
  same('the legacy push record survives byte-for-byte with error:null', migrated.reports.find(([key]) => key === '2026-12-15')?.[1]?.pushes, canonical([{ target: 't-1', ok: false, at: 1, error: null }]))
  await unmount(h)
}

// ==== R: target altered after rename is caught by verify-new and rolled back ====
async function scenarioOpenedTargetChanged() {
  console.log('--- R. target changed after rename is caught by verify-new and rolled back ---')
  const require = createRequire(import.meta.url)
  const { DatabaseSync } = require('node:sqlite')
  const { defaultDb } = setHome('verify-new-fail')
  await seedDb(defaultDb)
  const sourceBefore = dumpDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const targetDir = join(SCRATCH, 'verify-new-fail-data')
  const targetDb = join(targetDir, 'daily_report.db')
  const originalRename = fs.renameSync
  let injected = 0
  fs.renameSync = function (from, to) {
    originalRename.call(fs, from, to)
    if (String(to) === targetDb && isMigrationTemp(from)) {
      const db = new DatabaseSync(targetDb)
      try {
        db.prepare('UPDATE schedule SET record = ? WHERE key = ?').run(JSON.stringify({ enabled: true, time: '07:30', updatedAt: 3 }), 'schedule')
      } finally {
        db.close()
      }
      injected += 1
    }
  }
  syncBuiltinESMExports()
  let res
  try {
    res = await postDir(h, { dir: targetDir })
  } finally {
    fs.renameSync = originalRename
    syncBuiltinESMExports()
  }
  same('the target was altered exactly once after rename', injected, 1)
  check('verify-new failure responds 500', res.status === 500, `status ${res.status} body ${res.text.slice(0, 200)}`)
  same('error code stays data-dir-migration-failed', res.json?.code, 'data-dir-migration-failed')
  same('error stage is verify-new', res.json?.stage, 'verify-new')
  check('error and detail name the differing table', String(res.json?.error ?? '').includes('verify-new') && String(res.json?.detail ?? '').includes('table schedule: row schedule differs in the target'), JSON.stringify(res.json))
  check('the altered target DB was rolled back', !existsSync(targetDb))
  check('the cleanup marker was rolled back', !existsSync(join(targetDir, '.daily-report-cleanup.json')))
  same('target dir is empty after rollback', existsSync(targetDir) ? readdirSync(targetDir) : [], [])
  same('config editor was never called', editor.calls.length, 0)
  same('config.dataDir is unchanged', editor.config.dataDir, '')
  same('source DB is untouched', dumpDb(defaultDb), sourceBefore)
  await h.service.saveEntry({ date: '2026-12-20', kind: 'done', text: 'verify-new 失败后仍可写入' })
  check('the old store still accepts writes after verify-new failure', dumpDb(defaultDb).entries.some(([key, value]) => key.startsWith('2026-12-20#') && value.text === 'verify-new 失败后仍可写入'))
  await unmount(h)
}

// ======= T: transient EBUSY on temp cleanup is retried; same target retries ======
async function scenarioTempCleanupTransientBusy() {
  console.log('--- T. temp cleanup retries one EBUSY and the same target can be retried ---')
  const { defaultDb } = setHome('temp-cleanup-transient')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)
  const targetDir = join(SCRATCH, 'temp-cleanup-transient-data', 'target')
  const targetDb = join(targetDir, 'daily_report.db')
  let tempUnlinkAttempts = 0
  let res
  await withFsFaults({
    renameSync(path, destination) {
      if (isMigrationTemp(path) && String(destination) === targetDb) {
        return fsFaultError('EBUSY', 'rename lock (injected)', 'rename', String(path), String(destination))
      }
      return undefined
    },
    unlinkSync(path) {
      if (isMigrationTemp(path)) {
        tempUnlinkAttempts += 1
        if (tempUnlinkAttempts === 1) {
          return fsFaultError('EBUSY', 'temp file busy once (injected)', 'unlink', String(path))
        }
      }
      return undefined
    },
  }, async () => {
    res = await postDir(h, { dir: targetDir })
  })
  check('[temp cleanup] the rename failure still responds 500', res.status === 500, `status ${res.status}`)
  same('[temp cleanup] error code stays data-dir-migration-failed', res.json?.code, 'data-dir-migration-failed')
  same('[temp cleanup] stage remains rename', res.json?.stage, 'rename')
  check('[temp cleanup] error keeps the original rename EBUSY', String(res.json?.error ?? '').includes('rename lock (injected)') && String(res.json?.error ?? '').includes('EBUSY'), JSON.stringify(res.json))
  check('[temp cleanup] transient unlink failure was retried', tempUnlinkAttempts >= 2, `attempts=${tempUnlinkAttempts}`)
  check('[temp cleanup] detail does not report residual cleanup', !String(res.json?.detail ?? '').includes('cleanup could not remove'), JSON.stringify(res.json))
  same('[temp cleanup] no temp files remain after the retry', migrationLeftovers(targetDir), [])
  check('[temp cleanup] the target DB was not created', !existsSync(targetDb))
  same('[temp cleanup] config.dataDir is unchanged', editor.config.dataDir, '')
  same('[temp cleanup] source DB is untouched', dumpDb(defaultDb), sourceBefore)
  const retry = await postDir(h, { dir: targetDir })
  check('[temp cleanup] the same target migrates after the lock is gone', retry.status === 200 && retry.json?.ok === true && retry.json?.migrated === true, `status ${retry.status} body ${retry.text.slice(0, 300)}`)
  same('[temp cleanup] retried target holds the full snapshot', dumpDb(targetDb), sourceBefore)
  same('[temp cleanup] config now points at the retried target', editor.config.dataDir, targetDir)
  await unmount(h)
}

// ==== U: persistent EBUSY temp cleanup is diagnostic, does not lose data =====
async function scenarioTempCleanupPersistentBusy() {
  console.log('--- U. persistent temp-cleanup EBUSY is reported without losing data ---')
  const { defaultDb } = setHome('temp-cleanup-persistent')
  await seedDb(defaultDb)
  const editor = createEditor()
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)
  const targetDir = join(SCRATCH, 'temp-cleanup-persistent-data', 'target')
  const targetDb = join(targetDir, 'daily_report.db')
  let res
  await withFsFaults({
    renameSync(path, destination) {
      if (isMigrationTemp(path) && String(destination) === targetDb) {
        return fsFaultError('EBUSY', 'rename lock (injected)', 'rename', String(path), String(destination))
      }
      return undefined
    },
    unlinkSync(path) {
      if (isMigrationTemp(path)) {
        return fsFaultError('EBUSY', 'temp file permanently busy (injected)', 'unlink', String(path))
      }
      return undefined
    },
  }, async () => {
    res = await postDir(h, { dir: targetDir })
  })
  check('[temp cleanup persistent] responds 500', res.status === 500, `status ${res.status}`)
  same('[temp cleanup persistent] error code stays data-dir-migration-failed', res.json?.code, 'data-dir-migration-failed')
  same('[temp cleanup persistent] stage remains rename', res.json?.stage, 'rename')
  check('[temp cleanup persistent] error names the residual temp file and cleanup failure', String(res.json?.error ?? '').includes('cleanup could not remove') && String(res.json?.error ?? '').includes('EBUSY') && String(res.json?.error ?? '').includes('.daily_report.db.migrate-'), JSON.stringify(res.json))
  check('[temp cleanup persistent] detail still carries the original rename failure and the residual name', String(res.json?.detail ?? '').includes('rename lock (injected)') && String(res.json?.detail ?? '').includes('cleanup could not remove'), JSON.stringify(res.json))
  check('[temp cleanup persistent] the locked temp file really remains', migrationLeftovers(targetDir).length >= 1, JSON.stringify(migrationLeftovers(targetDir)))
  check('[temp cleanup persistent] the target DB was not created', !existsSync(targetDb))
  same('[temp cleanup persistent] config.dataDir is unchanged', editor.config.dataDir, '')
  same('[temp cleanup persistent] source DB is untouched', dumpDb(defaultDb), sourceBefore)
  await h.service.saveEntry({ date: '2026-12-21', kind: 'done', text: '临时库残留不阻塞使用' })
  const afterWrite = dumpDb(defaultDb)
  check('[temp cleanup persistent] the old store still accepts writes', afterWrite.entries.some(([key, value]) => key.startsWith('2026-12-21#') && value.text === '临时库残留不阻塞使用'))
  const retry = await postDir(h, { dir: targetDir })
  check('[temp cleanup persistent] the same target still migrates once the lock is gone', retry.status === 200 && retry.json?.ok === true, `status ${retry.status} body ${retry.text.slice(0, 300)}`)
  same('[temp cleanup persistent] retry target holds all rows including the new entry', dumpDb(targetDb), afterWrite)
  await unmount(h)
}

// ======= V: rollback target DB retries one EBUSY; same target retries ======
async function scenarioRollbackTransientBusy() {
  console.log('--- V. config-save rollback retries one EBUSY on the target DB and can reuse the target ---')
  const { defaultDb } = setHome('rollback-transient')
  await seedDb(defaultDb)
  const editor = createEditor()
  editor.fail = 'EACCES: config file is read-only (injected by test)'
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)
  const targetDir = join(SCRATCH, 'rollback-transient-data', 'target')
  const targetDb = join(targetDir, 'daily_report.db')
  const marker = join(targetDir, '.daily-report-cleanup.json')
  let targetUnlinkAttempts = 0
  let res
  await withFsFaults({
    unlinkSync(path) {
      if (String(path) === targetDb) {
        targetUnlinkAttempts += 1
        if (targetUnlinkAttempts === 1) {
          return fsFaultError('EBUSY', 'target busy once (injected)', 'unlink', String(path))
        }
      }
      return undefined
    },
  }, async () => {
    res = await postDir(h, { dir: targetDir })
  })
  check('[rollback transient] config save failure still responds 409', res.status === 409, `status ${res.status}`)
  same('[rollback transient] code stays data-dir-save-failed', res.json?.code, 'data-dir-save-failed')
  same('[rollback transient] stage is config-save', res.json?.stage, 'config-save')
  check('[rollback transient] detail keeps the original config error', String(res.json?.detail ?? '').includes('read-only'), JSON.stringify(res.json))
  check('[rollback transient] the target DB unlink was retried', targetUnlinkAttempts >= 2, `attempts=${targetUnlinkAttempts}`)
  check('[rollback transient] no rollback leftover is reported', res.json?.cleanup === '' && !String(res.json?.detail ?? '').includes('rollback incomplete'), JSON.stringify(res.json))
  check('[rollback transient] the rolled-back target DB is gone', !existsSync(targetDb))
  check('[rollback transient] the cleanup marker is gone', !existsSync(marker))
  same('[rollback transient] target dir is empty after rollback', existsSync(targetDir) ? readdirSync(targetDir) : [], [])
  same('[rollback transient] config.dataDir is unchanged', editor.config.dataDir, '')
  same('[rollback transient] source DB is untouched', dumpDb(defaultDb), sourceBefore)
  let { storage } = await getStorage(h)
  same('[rollback transient] storage stays on the default DB', storage.dbPath, defaultDb)
  editor.fail = null
  const retry = await postDir(h, { dir: targetDir })
  check('[rollback transient] the same target migrates successfully on the immediate retry', retry.status === 200 && retry.json?.ok === true && retry.json?.migrated === true, `status ${retry.status} body ${retry.text.slice(0, 300)}`)
  same('[rollback transient] retried target holds the full snapshot', dumpDb(targetDb), sourceBefore)
  same('[rollback transient] config points at the retried target', editor.config.dataDir, targetDir)
  ;({ storage } = await getStorage(h))
  same('[rollback transient] storage switched to the retried target', storage.dbPath, targetDb)
  await unmount(h)
}

// ======= W: persistent EBUSY rollback is diagnostic and keeps old store ======
async function scenarioRollbackPersistentBusy() {
  console.log('--- W. persistent rollback EBUSY is reported and leaves the old store usable ---')
  const { defaultDb } = setHome('rollback-persistent')
  await seedDb(defaultDb)
  const editor = createEditor()
  editor.fail = 'EACCES: config file is read-only (injected by test)'
  const h = await mount({ editor })
  const sourceBefore = dumpDb(defaultDb)
  const targetDir = join(SCRATCH, 'rollback-persistent-data', 'target')
  const targetDb = join(targetDir, 'daily_report.db')
  let res
  await withFsFaults({
    unlinkSync(path) {
      if (String(path) === targetDb) {
        return fsFaultError('EBUSY', 'target permanently busy (injected)', 'unlink', String(path))
      }
      return undefined
    },
  }, async () => {
    res = await postDir(h, { dir: targetDir })
  })
  check('[rollback persistent] config save failure responds 409', res.status === 409, `status ${res.status}`)
  same('[rollback persistent] code stays data-dir-save-failed', res.json?.code, 'data-dir-save-failed')
  same('[rollback persistent] stage stays config-save', res.json?.stage, 'config-save')
  check('[rollback persistent] error keeps the original config failure and reports incomplete rollback', String(res.json?.error ?? '').includes('read-only') && String(res.json?.error ?? '').includes('rollback incomplete after stage config-save'), JSON.stringify(res.json))
  check('[rollback persistent] detail names the lingering DB and EBUSY', String(res.json?.detail ?? '').includes('daily_report.db') && String(res.json?.detail ?? '').includes('EBUSY'), JSON.stringify(res.json))
  check('[rollback persistent] cleanup field names the lingering DB and EBUSY', String(res.json?.cleanup ?? '').includes('daily_report.db') && String(res.json?.cleanup ?? '').includes('EBUSY'), JSON.stringify(res.json))
  check('[rollback persistent] the target DB really remains after bounded retries', existsSync(targetDb))
  same('[rollback persistent] config.dataDir is unchanged', editor.config.dataDir, '')
  same('[rollback persistent] source DB is untouched', dumpDb(defaultDb), sourceBefore)
  const { storage } = await getStorage(h)
  same('[rollback persistent] storage stays on the default DB', storage.dbPath, defaultDb)
  await h.service.saveEntry({ date: '2026-12-22', kind: 'done', text: '回滚残留时旧库仍可写' })
  check('[rollback persistent] the old store still accepts writes', dumpDb(defaultDb).entries.some(([key, value]) => key.startsWith('2026-12-22#') && value.text === '回滚残留时旧库仍可写'))
  await unmount(h)
}

// ============ S: Windows path semantics are deterministic on macOS ============
function scenarioWindowsPathSemantics() {
  console.log('--- S. Windows drive paths and case-insensitive same-directory checks ---')
  check('win32 treats D:/test/ and d:\\\\test as the same directory', sameDirectory('D:/test/', 'd:\\test', 'win32'))
  check('win32 keeps different folders distinct', !sameDirectory('D:\\test', 'D:\\test2', 'win32'))
  check('posix keeps case-sensitive paths distinct', !sameDirectory('/tmp/Test', '/tmp/test', 'darwin'))
  const bad = validateDataDirInput('D:test')
  check('drive-relative D:test is rejected with a slash hint', bad.ok === false && bad.error.includes('slash'))
  const good = validateDataDirInput('D:\\test')
  check('rooted D:\\\\test is accepted', good.ok === true && good.dir === 'D:\\test')
  same('win32 expands d:/test/ to a canonical rooted path', expandDataDir('d:/test/', { platform: 'win32', home: 'C:\\Users\\zhouzhou' }), 'd:\\test')
}

// ======================================================================= main ===
try {
  await scenarioPrecedence()
  await scenarioValidation()
  await scenarioRoundtrip()
  await scenarioSamePath()
  await scenarioTargetAlreadyHasDb()
  await scenarioEnvOverrideRefuses()
  await scenarioSaveFailure()
  await scenarioCleanupMarker()
  await scenarioTempDatabaseIsSingleFile()
  await scenarioTransientRenameRetry()
  await scenarioPersistentRenameFailure()
  await scenarioMarkerFailure()
  await scenarioNewDatabaseOpenFailure()
  await scenarioResidualTargetSidecars()
  await scenarioSchemaFailureContext()
  await scenarioLegacyNullPushError()
  await scenarioOpenedTargetChanged()
  await scenarioTempCleanupTransientBusy()
  await scenarioTempCleanupPersistentBusy()
  await scenarioRollbackTransientBusy()
  await scenarioRollbackPersistentBusy()
  scenarioWindowsPathSemantics()
} catch (error) {
  failures += 1
  console.log(`  FAIL unexpected exception — ${error?.stack ?? error}`)
} finally {
  try { chmodSync(join(SCRATCH, 'home-cleanup', '.dsh', 'storages'), 0o755) } catch { /* absent or already writable */ }
  await cleanup()
}

console.log(failures === 0 ? `\ndata-dir: all ${checks} checks passed` : `\ndata-dir: ${failures} FAILED of ${checks} checks`)
process.exitCode = failures === 0 ? 0 : 1
