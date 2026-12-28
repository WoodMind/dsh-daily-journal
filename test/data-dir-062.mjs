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
 *
 * Every scenario uses a private fake HOME and scratch DBs; the real ~/.dsh
 * store and the real profile are never opened or written.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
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
} catch (error) {
  failures += 1
  console.log(`  FAIL unexpected exception — ${error?.stack ?? error}`)
} finally {
  try { chmodSync(join(SCRATCH, 'home-cleanup', '.dsh', 'storages'), 0o755) } catch { /* absent or already writable */ }
  await cleanup()
}

console.log(failures === 0 ? `\ndata-dir: all ${checks} checks passed` : `\ndata-dir: ${failures} FAILED of ${checks} checks`)
process.exitCode = failures === 0 ? 0 : 1
