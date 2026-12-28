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
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { TABLES, openSqliteStore } from './sqlite-store.js'

/** The database file name inside a data directory. */
export const DB_FILENAME = 'daily_report.db'

/** The only files a data-directory cleanup is ever allowed to remove. */
export const DB_SIDECARS = Object.freeze([DB_FILENAME, `${DB_FILENAME}-wal`, `${DB_FILENAME}-shm`])

/** Marker left in the new directory so the next start can remove the old files. */
export const CLEANUP_MARKER = '.daily-report-cleanup.json'

/** Longest folder path accepted from the web API. */
const MAX_DIR_LENGTH = 1024

/** `DSH_DAILY_REPORT_DB` when it is set to a non-empty value. */
function environmentDbPath() {
  const value = process.env.DSH_DAILY_REPORT_DB
  if (typeof value !== 'string' || value.trim().length === 0) return ''
  return value.trim()
}

/** The default data directory: `~/.dsh/storages`. */
export function defaultDataDir() {
  return join(homedir(), '.dsh', 'storages')
}

/**
 * Resolve one data-directory setting to an absolute folder path.
 * An empty value means the default folder. `~`, `~/x` and relative paths are
 * resolved against the current user's home, not the process working directory.
 * @param {string} value - the folder typed by the user, or an empty string.
 * @returns {string} absolute, normalised directory path.
 */
export function expandDataDir(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (raw === '') return defaultDataDir()
  let expanded = raw
  if (raw === '~') expanded = homedir()
  else if (raw.startsWith('~/') || raw.startsWith('~\\')) expanded = join(homedir(), raw.slice(2))
  return isAbsolute(expanded) ? resolve(expanded) : resolve(homedir(), expanded)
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
  try {
    unlinkSync(join(dataDir, CLEANUP_MARKER))
    return true
  } catch {
    return false
  }
}

/**
 * Delete a database file and its WAL/SHM sidecars after a failed move.
 * Best effort: a leftover file must not hide the original error.
 * @param {string} dbPath - database path.
 */
export function removeDatabaseFiles(dbPath) {
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    try {
      unlinkSync(file)
    } catch {
      /* absent, or not removable; the caller reports the original failure */
    }
  }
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
 * Copy every row of the seven tables into a fresh SQLite file at `targetDbPath`.
 *
 * The new file is built under a temporary name in the same directory, written
 * and closed, reopened from disk and compared row by row with the live store
 * (every key and record; row order is not significant). Only when that check
 * passes is it renamed onto `targetDbPath` — atomic on the same filesystem.
 * Any failure removes the temporary files and leaves the target absent, so the
 * source store is never modified and the caller can keep using it.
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
  const tempPath = join(
    dirname(targetDbPath),
    `.${DB_FILENAME}.migrate-${process.pid}-${Date.now()}-${randomBytes(6).toString('hex')}.tmp`,
  )
  const tempFiles = [tempPath, `${tempPath}-wal`, `${tempPath}-shm`]
  const removeTemps = () => {
    for (const file of tempFiles) {
      try { unlinkSync(file) } catch { /* absent */ }
    }
  }
  try {
    const dest = openSqliteStore({ path: tempPath, specs })
    try {
      // A fresh single-writer build does not need WAL: DELETE journal mode
      // keeps everything in the one temp file that is renamed at the end.
      dest.db.exec('PRAGMA journal_mode = DELETE')
      for (const name of Object.keys(TABLES)) {
        const table = source[name]
        if (table === undefined || table === null) throw new Error(`source table ${name} is missing`)
        const schema = specs?.[name]?.valueSchema
        const insert = dest.db.prepare(`INSERT INTO ${name} (key, value, record) VALUES (?, ?, ?)`)
        for (const [key, record] of table.entries()) {
          if (schema !== undefined) schema.parse(record)
          const text = JSON.stringify(record)
          if (typeof text !== 'string') throw new Error(`table ${name} row ${key} cannot be serialised`)
          insert.run(String(key), projectionOf(name, String(key), record), text)
        }
      }
    } finally {
      dest.close()
    }

    // Verify from disk: reopen the closed file and compare all seven tables.
    const counts = {}
    const check = openSqliteStore({ path: tempPath, specs })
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
      try { check.db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch { /* closing checkpoints anyway */ }
    } finally {
      check.close()
    }
    // The verification connection used WAL; its sidecars are empty after the
    // checkpoint. Refuse to proceed if anything was left behind.
    for (const extra of tempFiles.slice(1)) {
      try {
        unlinkSync(extra)
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
    }
    renameSync(tempPath, targetDbPath)
    return { path: targetDbPath, tables: counts }
  } catch (error) {
    removeTemps()
    throw error
  }
}
