/**
 * Where the daily-report database lives, and how it moves.
 *
 * Historically the SQLite file was pinned to `~/.dsh/storages/daily_report.db`
 * (or `DSH_DAILY_REPORT_DB`). The plugin can now keep it in a directory chosen
 * in the panel's storage page (`config.dataDir`), because on Windows the
 * profile folder is often on a drive the user would rather not fill up.
 *
 * Precedence, highest first:
 *   1. `DSH_DAILY_REPORT_DB` — the full database path; the setting is read-only
 *      while it is set (tests and power users rely on it).
 *   2. `config.dataDir` — a folder; `~` and relative paths resolve against the
 *      user's home, and the database is `<dir>/daily_report.db`. A configured
 *      folder never falls back to the legacy json store.
 *   3. `~/.dsh/storages` — the default folder.
 *
 * Moving the data never copies a live database file (its WAL may not be
 * checkpointed): every row of the seven tables is rewritten into a fresh
 * SQLite file next to the target, validated, and only then renamed into
 * place. The old directory is not deleted during the request. A cleanup
 * marker written into the new directory names the old folder; the next time
 * the plugin starts with the new directory it removes only the three
 * database files recorded there, and keeps the marker for a retry when any
 * of them cannot be removed yet (a Windows file lock, typically).
 */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, posix as pathPosix, resolve, win32 as pathWin32 } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { TABLES, openSqliteStore } from './sqlite-store.js'

/** The database file name inside a data directory. */
export const DB_FILENAME = 'daily_report.db'

/** The only files a data-directory cleanup is ever allowed to remove. */
export const DB_SIDECARS = Object.freeze([DB_FILENAME, `${DB_FILENAME}-wal`, `${DB_FILENAME}-shm`])

/**
 * Every file SQLite may consider part of the target database. A target
 * directory holding only a `-wal`, `-shm` or `-journal` is NOT empty: opening
 * a fresh database there would replay that old WAL over the migrated rows.
 */
export function targetDatabaseFiles(dbPath) {
  return [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`]
}

/** Marker left in the new directory so the next start can remove the old files. */
export const CLEANUP_MARKER = '.daily-report-cleanup.json'

/** Longest folder path accepted from the web API. */
const MAX_DIR_LENGTH = 1024

/** The path flavour for one platform (allows deterministic win32 tests on any host). */
function pathFor(platform) {
  return platform === 'win32' ? pathWin32 : pathPosix
}

/** `DSH_DAILY_REPORT_DB` when it is set to a non-empty value. */
function environmentDbPath() {
  const value = process.env.DSH_DAILY_REPORT_DB
  if (typeof value !== 'string' || value.trim().length === 0) return ''
  return value.trim()
}

/** The default data directory: `~/.dsh/storages`. */
export function defaultDataDir(options = {}) {
  const platform = options.platform ?? process.platform
  return pathFor(platform).join(options.home ?? homedir(), '.dsh', 'storages')
}

/**
 * Resolve one data-directory setting to an absolute folder path.
 * An empty value means the default folder. `~`, `~/x` and relative paths are
 * resolved against the current user's home, not the process working directory.
 * @param {string} value - the folder typed by the user, or an empty string.
 * @param {{ platform?: string, home?: string }} [options] - test seams; defaults to this host.
 * @returns {string} absolute, normalised directory path.
 */
export function expandDataDir(value, options = {}) {
  const platform = options.platform ?? process.platform
  const path = pathFor(platform)
  const home = options.home ?? homedir()
  const raw = typeof value === 'string' ? value.trim() : ''
  if (raw === '') return defaultDataDir({ platform, home })
  let expanded = raw
  if (raw === '~') expanded = home
  else if (raw.startsWith('~/') || raw.startsWith('~\\')) expanded = path.join(home, raw.slice(2))
  return path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(home, expanded)
}

/**
 * Whether two folder paths name the same directory. Windows paths compare
 * case-insensitively and accept either slash, so `D:/test/` and `D:\test`
 * are the same location rather than a target collision.
 * @param {string} left - one absolute folder path.
 * @param {string} right - another absolute folder path.
 * @param {string} [platform] - defaults to this host.
 * @returns {boolean}
 */
export function sameDirectory(left, right, platform = process.platform) {
  const path = pathFor(platform)
  const a = path.resolve(left)
  const b = path.resolve(right)
  return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/**
 * The effective storage layout for one plugin configuration.
 * @param {object} config - validated plugin configuration (may lack `dataDir`).
 * @returns {{ dataDir: string, dataDirCustom: boolean, dataDirIsDefault: boolean, defaultDataDir: string, dataDirEditable: boolean, envOverride: boolean, dbPath: string }}
 */
export function dataDirState(config = {}) {
  const envPath = environmentDbPath()
  const envOverride = envPath.length > 0
  const configured = typeof config?.dataDir === 'string' ? config.dataDir.trim() : ''
  const custom = configured.length > 0
  const dataDir = envOverride ? dirname(resolve(envPath)) : expandDataDir(configured)
  const dbPath = envOverride ? envPath : join(dataDir, DB_FILENAME)
  return {
    dataDir,
    dataDirCustom: !envOverride && custom,
    dataDirIsDefault: !envOverride && !custom,
    defaultDataDir: defaultDataDir(),
    dataDirEditable: !envOverride,
    envOverride,
    dbPath,
  }
}

/**
 * Validate the `dir` field of `POST /data-dir`.
 * @param {unknown} value - the request value.
 * @returns {{ ok: true, dir: string } | { ok: false, error: string }}
 */
export function validateDataDirInput(value) {
  if (typeof value !== 'string') return { ok: false, error: 'dir must be a folder path string' }
  const dir = value.trim()
  if (dir.length > MAX_DIR_LENGTH || dir.includes('\0')) return { ok: false, error: 'dir must be a valid folder path' }
  // `D:` and `D:test` are drive-relative on Windows and silently resolve
  // against the process working directory. Require a rooted path instead.
  if (/^[A-Za-z]:(?![\\/])/.test(dir)) {
    return { ok: false, error: 'a Windows drive path must include a slash, for example D:\\test' }
  }
  return { ok: true, dir }
}

/**
 * Record that `fromDir` may be removed once the plugin runs on `dataDir`.
 * The marker only names whole database files inside that one directory; a
 * cleanup can therefore never touch anything else, even if the marker is
 * edited by hand.
 * @param {string} dataDir - the new (active) data directory.
 * @param {string} fromDir - the previous data directory.
 * @returns {string} the marker path.
 */
export function writeCleanupMarker(dataDir, fromDir) {
  const markerPath = join(dataDir, CLEANUP_MARKER)
  const payload = `${JSON.stringify({ version: 1, from: resolve(fromDir), files: [...DB_SIDECARS] }, null, 2)}\n`
  writeFileSync(markerPath, payload, { encoding: 'utf8', mode: 0o600 })
  return markerPath
}

/** Remove the cleanup marker from a directory; missing is fine. */
export function removeCleanupMarker(dataDir) {
  return removeFilesWithRetry([join(dataDir, CLEANUP_MARKER)]).length === 0
}

/**
 * Delete a database file and its SQLite sidecars after a failed move, using
 * the same bounded retry as other rollback/cleanup paths. A leftover file
 * must not hide the original error, so failures are returned for the caller
 * to attach to that error instead of being thrown.
 * @param {string} dbPath - database path.
 * @returns {Array<{file: string, code: string, error: string}>} files still present after the bounded retries.
 */
export function removeDatabaseFiles(dbPath) {
  return removeFilesWithRetry(targetDatabaseFiles(dbPath))
}

/**
 * A cheap identity for a database file that survives rename and normal SQLite
 * open/close. Rollback uses it to avoid deleting a target another process
 * replaced after our rename/error.
 * @param {string} dbPath - database path.
 * @returns {string|null} `dev:ino`, or null when the file is absent.
 */
export function databaseFileIdentity(dbPath) {
  try {
    const stat = statSync(dbPath, { bigint: true })
    return `${stat.dev}:${stat.ino}`
  } catch {
    return null
  }
}

/**
 * Remove only the artifacts this request created after a migration step failed:
 * the target DB, its SQLite sidecars and the cleanup marker. If an expected
 * target identity is supplied and another file has replaced our target, leave
 * that file (and its sidecars) alone and report the ownership mismatch.
 * @param {string} dataDir - target directory holding the cleanup marker.
 * @param {string} dbPath - target database path.
 * @param {string|null} [expectedIdentity] - identity captured right after our rename.
 * @returns {Array<{file: string, code: string, error: string}>} rollback failures.
 */
export function rollbackTargetArtifacts(dataDir, dbPath, expectedIdentity = null) {
  const marker = join(dataDir, CLEANUP_MARKER)
  if (expectedIdentity !== null) {
    const current = databaseFileIdentity(dbPath)
    if (current !== expectedIdentity) {
      // Main DB already gone: remove only our marker, never a stray sidecar.
      if (current === null) return removeFilesWithRetry([marker])
      return [{
        file: dbPath,
        code: 'EEXIST',
        error: 'target database was replaced by another file after this migration created it; rollback left the replacement in place',
      }]
    }
  }
  return removeFilesWithRetry([...targetDatabaseFiles(dbPath), marker])
}

/**
 * Remove the old directory's database files listed by a cleanup marker.
 *
 * Runs at plugin start, after the new store is open. Only the names recorded
 * in `files` (restricted to `daily_report.db`, `-wal`, `-shm`) inside the
 * recorded `from` directory are removed. A file that is already gone counts
 * as cleaned. On any other failure the marker is kept so the next start tries
 * again. The active database directory and file are never touched.
 *
 * @param {string} dataDir - the active data directory holding the marker.
 * @param {string} activeDbPath - the database file currently in use.
 * @param {{ warn?: Function }} [logger] - optional logger.
 * @returns {{ done: boolean, cleaned: string[], failed: string[] }}
 */
export function cleanupOldDataDir(dataDir, activeDbPath, logger) {
  const summary = { done: true, cleaned: [], failed: [] }
  const markerPath = join(dataDir, CLEANUP_MARKER)
  if (!existsSync(markerPath)) return summary
  let marker = null
  try {
    marker = JSON.parse(readFileSync(markerPath, 'utf8'))
  } catch {
    marker = null
  }
  const from = marker !== null && typeof marker === 'object' && typeof marker.from === 'string' && isAbsolute(marker.from)
    ? resolve(marker.from)
    : null
  const files = marker !== null && typeof marker === 'object' && Array.isArray(marker.files)
    ? marker.files.filter((name) => typeof name === 'string' && DB_SIDECARS.includes(name))
    : []
  // A marker that names no removable file is dropped without touching disk
  // beyond the marker itself.
  if (from === null || files.length === 0) {
    try { unlinkSync(markerPath) } catch { /* already gone */ }
    return summary
  }
  const active = resolve(activeDbPath)
  // Never clean the directory the live database sits in, whatever the marker says.
  if (from === dirname(active)) {
    try { unlinkSync(markerPath) } catch { /* already gone */ }
    return summary
  }
  for (const name of files) {
    const candidate = join(from, name)
    if (candidate === active || candidate === `${active}-wal` || candidate === `${active}-shm`) continue
    try {
      unlinkSync(candidate)
      summary.cleaned.push(candidate)
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      summary.failed.push(candidate)
    }
  }
  summary.done = summary.failed.length === 0
  if (summary.done) {
    try {
      unlinkSync(markerPath)
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        summary.done = false
        summary.failed.push(markerPath)
      }
    }
  }
  if (!summary.done) {
    logger?.warn?.(`daily-report: old data directory is not removed yet; will retry on the next start (${summary.failed.join(', ')})`)
  }
  return summary
}

/** The `value` projection `SqliteTable.put` writes for reports; other tables keep NULL. */
function projectionOf(table, key, record) {
  if (table !== 'reports') return null
  return JSON.stringify({ date: key, updatedAt: Number.isFinite(record?.updatedAt) ? record.updatedAt : 0 })
}

/** One table of a raw `openSqliteStore` result (`reports` is exposed as `table`). */
function tableOf(raw, name) {
  return name === 'reports' ? raw.table : raw[name]
}

/**
 * Stage identifiers reported on a failed migration. They are stable, kebab-case
 * keys the panel maps to translated stage names; the original system error is
 * kept in the message so a reader can see why the stage failed.
 */
export const MIGRATION_STAGES = Object.freeze({
  openTemp: 'open-temp',
  write: 'write',
  closeTemp: 'close-temp',
  verify: 'verify',
  closeVerify: 'close-verify',
  rename: 'rename',
  verifyNew: 'verify-new',
})

/** Rename attempts and linear back-off: a Windows scanner/indexer can hold the
 * fresh file briefly. 80+160+240+320+400 ms ≈ 1.2 s of patience in total. */
const RENAME_ATTEMPTS = 6
const RENAME_RETRY_MS = 80

/** Only a transient sharing violation is retried; a missing source or an
 * existing target must fail immediately and be reported with its own code. */
const RENAME_RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

/** Wrap an error with the stage and original system code (e.g. EBUSY). */
function stageError(stage, error) {
  if (error !== null && typeof error === 'object' && error.stage === stage) return error
  const detail = error instanceof Error ? error.message : String(error)
  const sysCode = typeof error?.code === 'string' ? error.code : undefined
  const wrapped = new Error(
    `migration stage "${stage}" failed${sysCode === undefined ? '' : ` [${sysCode}]`}: ${detail}`,
    error instanceof Error ? { cause: error } : undefined,
  )
  wrapped.stage = stage
  if (sysCode !== undefined) wrapped.sysCode = sysCode
  return wrapped
}

/** Block this synchronous migration flow briefly between rename attempts. */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** Cleanup/rollback unlink attempts: 40+80+120 ms max per locked file. */
const CLEANUP_ATTEMPTS = 4
const CLEANUP_RETRY_MS = 40

/** Windows sharing violations are transient; other unlink errors fail at once. */
const CLEANUP_RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

/**
 * Unlink files with a bounded Windows-friendly retry. ENOENT is success (the
 * caller's goal is "absent"). Persistent failures are returned, including the
 * original system code/message, so callers can keep them visible without
 * replacing the primary failure or hanging the request.
 * @param {string[]} files - absolute file paths to remove.
 * @returns {Array<{file: string, code: string, error: string}>} files not removed.
 */
export function removeFilesWithRetry(files) {
  const failures = []
  for (const file of files) {
    let lastError = null
    for (let attempt = 0; attempt < CLEANUP_ATTEMPTS; attempt += 1) {
      try {
        unlinkSync(file)
        lastError = null
        break
      } catch (error) {
        if (error?.code === 'ENOENT') {
          lastError = null
          break
        }
        lastError = error
        if (!CLEANUP_RETRY_CODES.has(error?.code) || attempt === CLEANUP_ATTEMPTS - 1) break
        sleepSync(CLEANUP_RETRY_MS * (attempt + 1))
      }
    }
    if (lastError !== null) {
      failures.push({
        file,
        code: typeof lastError?.code === 'string' ? lastError.code : 'UNKNOWN',
        error: lastError instanceof Error ? lastError.message : String(lastError),
      })
    }
  }
  return failures
}

/** Append residual cleanup file names to an error without losing its stage/code. */
function withCleanupFailures(error, failures) {
  const detail = error instanceof Error ? error.message : String(error)
  const leftovers = failures.map(({ file, code, error: reason }) => `${file} [${code}: ${reason}]`).join(', ')
  const annotated = new Error(`${detail}; cleanup could not remove: ${leftovers}`, error instanceof Error ? { cause: error } : undefined)
  if (error !== null && typeof error === 'object') {
    if (typeof error.stage === 'string') annotated.stage = error.stage
    if (typeof error.sysCode === 'string') annotated.sysCode = error.sysCode
  }
  annotated.cleanupFailures = failures
  return annotated
}

/**
 * Refuse a target database or any of its SQLite sidecars. Checking only the
 * main file is unsafe: a directory with just a stale `daily_report.db-wal`
 * would accept the rename, and the next WAL open would replay that journal
 * over the migrated data.
 */
function targetConflict(targetDbPath) {
  const found = targetDatabaseFiles(targetDbPath).filter((file) => existsSync(file))
  if (found.length === 0) return null
  const mainExists = found.includes(targetDbPath)
  const error = new Error(mainExists
    ? `target database already exists: ${targetDbPath}`
    : `target database has SQLite sidecar file(s) that must be moved away first: ${found.join(', ')}`)
  error.code = 'EEXIST'
  return error
}

/**
 * Rename the verified copy into place. The source directory and target
 * directory are the same, so this is a same-filesystem rename. On Windows a
 * freshly written file can be held for a moment by an antivirus scanner,
 * indexer or backup agent; only EBUSY/EPERM/EACCES are retried, with a short
 * linear back-off. A target that appeared meanwhile is never overwritten.
 */
function renameTempToTarget(tempPath, targetDbPath) {
  let lastError
  for (let attempt = 0; attempt < RENAME_ATTEMPTS; attempt += 1) {
    const conflict = targetConflict(targetDbPath)
    if (conflict !== null) throw conflict
    try {
      renameSync(tempPath, targetDbPath)
      return
    } catch (error) {
      lastError = error
      if (!RENAME_RETRY_CODES.has(error?.code) || attempt === RENAME_ATTEMPTS - 1) break
      sleepSync(RENAME_RETRY_MS * (attempt + 1))
    }
  }
  throw lastError
}

/**
 * Build the temporary database in DELETE journal mode. It never enters WAL,
 * so no `-wal`/`-shm` sidecar is created beside the temp file; the single file
 * that remains is what gets verified and renamed. Writing and closing are
 * reported as separate stages, and a close failure is not allowed to hide a
 * write failure.
 */
function writeTempDatabase(source, tempPath, specs) {
  let dest
  try {
    dest = openSqliteStore({ path: tempPath, specs, journalMode: 'DELETE' })
  } catch (error) {
    throw stageError(MIGRATION_STAGES.openTemp, error)
  }
  let failure = null
  try {
    for (const name of Object.keys(TABLES)) {
      const table = source[name]
      if (table === undefined || table === null) throw new Error(`source table ${name} is missing`)
      const schema = specs?.[name]?.valueSchema
      const insert = dest.db.prepare(`INSERT INTO ${name} (key, value, record) VALUES (?, ?, ?)`)
      for (const [key, record] of table.entries()) {
        if (schema !== undefined) {
          try {
            schema.parse(record)
          } catch (error) {
            throw new Error(
              `table ${name} row ${String(key)} failed schema validation: ${error instanceof Error ? error.message : String(error)}`,
              error instanceof Error ? { cause: error } : undefined,
            )
          }
        }
        const text = JSON.stringify(record)
        if (typeof text !== 'string') throw new Error(`table ${name} row ${key} cannot be serialised`)
        insert.run(String(key), projectionOf(name, String(key), record), text)
      }
    }
  } catch (error) {
    failure = stageError(MIGRATION_STAGES.write, error)
  }
  try {
    dest.close()
  } catch (error) {
    if (failure === null) failure = stageError(MIGRATION_STAGES.closeTemp, error)
  }
  if (failure !== null) throw failure
}

/**
 * Verify the closed temp database from disk. The verification connection is
 * also opened in DELETE journal mode (never WAL), so it leaves no sidecars to
 * unlink and cannot trip over a Windows file lock on them.
 */
function verifyTempDatabase(source, tempPath, specs) {
  let check
  try {
    check = openSqliteStore({ path: tempPath, specs, journalMode: 'DELETE' })
  } catch (error) {
    throw stageError(MIGRATION_STAGES.verify, error)
  }
  const counts = {}
  let failure = null
  try {
    for (const name of Object.keys(TABLES)) {
      const expected = new Map(source[name].entries())
      const copied = tableOf(check, name)
      if (copied === undefined) throw new Error(`table ${name}: missing from the reopened copy`)
      const actual = new Map(copied.entries())
      if (expected.size !== actual.size || copied.size !== expected.size) {
        throw new Error(`table ${name}: expected ${expected.size} rows, copied ${copied.size}`)
      }
      for (const [key, record] of expected) {
        if (!actual.has(key)) throw new Error(`table ${name}: row ${key} is missing in the copy`)
        if (!isDeepStrictEqual(actual.get(key), record)) throw new Error(`table ${name}: row ${key} differs in the copy`)
      }
      counts[name] = actual.size
    }
  } catch (error) {
    failure = stageError(MIGRATION_STAGES.verify, error)
  }
  try {
    check.close()
  } catch (error) {
    if (failure === null) failure = stageError(MIGRATION_STAGES.closeVerify, error)
  }
  if (failure !== null) throw failure
  return counts
}

/**
 * Re-check the target after it has been opened as a real WAL store, before
 * any config is saved or the running service is switched. `integrity_check`
 * plus a row-by-row comparison catches a replayed or altered database that
 * would otherwise silently replace the migrated rows.
 * @param {object} source - the still-live source tables.
 * @param {{ db?: import('node:sqlite').DatabaseSync, table?: object }} target - the just-opened target store.
 * @returns {Record<string, number>} verified row counts.
 */
export function verifyOpenedStore(source, target) {
  const counts = {}
  try {
    const db = target?.db
    if (db === undefined || db === null || typeof db.prepare !== 'function') {
      throw new Error('the opened target does not expose a SQLite connection for integrity_check')
    }
    const rows = db.prepare('PRAGMA integrity_check').all()
    const result = rows.map((row) => Object.values(row).join(' ')).join('; ')
    if (rows.length !== 1 || String(Object.values(rows[0])[0] ?? '').toLowerCase() !== 'ok') {
      throw new Error(`PRAGMA integrity_check reported: ${result || 'no result'}`)
    }
    for (const name of Object.keys(TABLES)) {
      const expected = new Map(source[name].entries())
      const copied = tableOf(target, name)
      if (copied === undefined || typeof copied.entries !== 'function') {
        throw new Error(`table ${name}: missing from the opened target`)
      }
      const actual = new Map(copied.entries())
      if (expected.size !== actual.size || copied.size !== expected.size) {
        throw new Error(`table ${name}: expected ${expected.size} rows, target has ${actual.size}`)
      }
      for (const [key, record] of expected) {
        if (!actual.has(key)) throw new Error(`table ${name}: row ${key} is missing in the target`)
        if (!isDeepStrictEqual(actual.get(key), record)) throw new Error(`table ${name}: row ${key} differs in the target`)
      }
      counts[name] = actual.size
    }
  } catch (error) {
    throw stageError(MIGRATION_STAGES.verifyNew, error)
  }
  return counts
}

/**
 * Copy every row of the seven tables into a fresh SQLite file at `targetDbPath`.
 *
 * The new file is built under a temporary name in the same directory in
 * single-file DELETE journal mode (never WAL), written and closed, reopened
 * from disk in DELETE mode and compared row by row with the live store (every
 * key and record; row order is not significant). Only when that check passes
 * is it renamed onto `targetDbPath` — atomic on the same filesystem. The
 * rename retries transient sharing violations (EBUSY/EPERM/EACCES), and never
 * replaces a target that already exists. Any failure removes the temporary
 * files when possible and throws an error carrying the failing `stage` and
 * original system message/code; the source store is never modified.
 *
 * Records are inserted as-is (after schema validation) rather than through
 * `put`, so fields an older version stored survive the move unchanged.
 *
 * @param {{ reports: object, targets: object, repos: object, entries: object, schedule: object, tmeet: object, preferences: object }} source - live tables.
 * @param {string} targetDbPath - final database path; its directory must exist.
 * @param {object} specs - `dailyReportDomain.tables`.
 * @returns {{ path: string, tables: Record<string, number> }} row counts.
 */
export function migrateStoreTo(source, targetDbPath, specs) {
  // Refuse before building anything when the target (or a leftover sidecar)
  // is already there; renameTempToTarget checks again immediately before the
  // rename to narrow the race window.
  const conflict = targetConflict(targetDbPath)
  if (conflict !== null) throw stageError(MIGRATION_STAGES.rename, conflict)
  const tempPath = join(
    dirname(targetDbPath),
    `.${DB_FILENAME}.migrate-${process.pid}-${Date.now()}-${randomBytes(6).toString('hex')}.tmp`,
  )
  const tempFiles = [tempPath, `${tempPath}-wal`, `${tempPath}-shm`, `${tempPath}-journal`]
  try {
    writeTempDatabase(source, tempPath, specs)
    const counts = verifyTempDatabase(source, tempPath, specs)
    try {
      renameTempToTarget(tempPath, targetDbPath)
    } catch (error) {
      throw stageError(MIGRATION_STAGES.rename, error)
    }
    return { path: targetDbPath, tables: counts }
  } catch (error) {
    const cleanupFailures = removeFilesWithRetry(tempFiles)
    if (cleanupFailures.length > 0) throw withCleanupFailures(error, cleanupFailures)
    throw error
  }
}
