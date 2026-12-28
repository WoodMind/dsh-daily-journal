/**
 * A sqlite persistence layer for the daily-report domain.
 *
 * The plugin's records used to live in `ctx.storageDomain`, whose sqlite
 * backend (`@deepseek-ai/dsh-storage-sqlite`) is not shipped with the
 * installation. Node 24 ships its own synchronous sqlite driver
 * (`node:sqlite`, `DatabaseSync`), so this module writes the same seven
 * tables into a local database file without depending on the missing package.
 *
 * The store handed back is deliberately API-compatible with the host's
 * `storageDomain.open(domain)` result: seven table accessors with
 * `get`/`put`/`delete`/`entries`/`keys`/`size` plus `close`. `put` validates
 * through the domain's `valueSchema` exactly like the json backend does, so a
 * corrupt value is refused on write and never replaces a good row.
 *
 * Every row keeps its complete record as JSON in the `record` column, which
 * is the authoritative copy: fields the record schemas do not declare
 * (snapshot extras such as `coverage`, `meetings`, `meetingStatus`) survive
 * byte-identical. The `value` column is a denormalised projection kept for
 * external inspection only; reads never consult it.
 *
 * `node:sqlite` is experimental; the runtime prints a one-line warning when
 * it is first required. That warning is expected and harmless.
 */

import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const require = createRequire(import.meta.url)

/**
 * The seven tables of the daily-report domain. `reports` is keyed by the
 * `YYYY-MM-DD` date; every table is a key → record map stored as JSON.
 */
export const TABLES = Object.freeze({
  reports: 'reports',
  targets: 'targets',
  repos: 'repos',
  entries: 'entries',
  schedule: 'schedule',
  tmeet: 'tmeet',
  preferences: 'preferences',
})

/**
 * One table accessor over sqlite. Mirrors the contract of the host's json
 * tables: `get` is synchronous and may return a corrupt stored row (the
 * caller's schema parse rejects it), `put` validates before writing.
 */
class SqliteTable {
  #db
  #name
  #schema
  #get
  #count
  #entries
  #keys

  /**
   * @param {import('node:sqlite').DatabaseSync} db - open database handle.
   * @param {string} name - table name (a key of `TABLES`).
   * @param {object} spec - the domain table spec `{ valueSchema }`.
   */
  constructor(db, name, spec) {
    this.#db = db
    this.#name = name
    this.#schema = spec.valueSchema
    this.#get = db.prepare(`SELECT record FROM ${name} WHERE key = ?`)
    this.#count = db.prepare(`SELECT COUNT(*) AS n FROM ${name}`)
    this.#entries = db.prepare(`SELECT key, record FROM ${name} ORDER BY key`)
    this.#keys = db.prepare(`SELECT key FROM ${name} ORDER BY key`)
  }

  /**
   * Read one row without validating it; a corrupt row is returned as stored
   * and rejected by the caller's schema, exactly like the json backend.
   * @param {string} key - primary key.
   * @returns {any} the parsed record, or undefined when absent.
   */
  get(key) {
    const row = this.#get.get(String(key))
    if (row === undefined) return undefined
    return JSON.parse(row.record)
  }

  /**
   * Validate then write one row. The validated record is what is stored, so
   * schema defaults apply on write just as they do on the json backend.
   * @param {string} key - primary key.
   * @param {any} value - candidate record.
   * @returns {Promise<any>} the validated record.
   */
  async put(key, value) {
    const parsed = this.#schema.parse(value)
    const json = JSON.stringify(parsed)
    this.#db
      .prepare(`INSERT OR REPLACE INTO ${this.#name} (key, value, record) VALUES (?, ?, ?)`)
      .run(String(key), projection(this.#name, String(key), parsed), json)
    return parsed
  }

  /**
   * Delete one row. Deleting a missing key is not an error.
   * @param {string} key - primary key.
   * @returns {Promise<void>}
   */
  async delete(key) {
    this.#db.prepare(`DELETE FROM ${this.#name} WHERE key = ?`).run(String(key))
  }

  /**
   * Iterate every row as `[key, record]`, keys in ascending order.
   * @returns {IterableIterator<[string, any]>}
   */
  *entries() {
    for (const row of this.#entries.all()) yield [row.key, JSON.parse(row.record)]
  }

  /**
   * Every key, ascending.
   * @returns {string[]}
   */
  keys() {
    return this.#keys.all().map((row) => row.key)
  }

  /**
   * Number of stored rows.
   * @returns {number}
   */
  get size() {
    return Number(this.#count.get().n)
  }
}

/**
 * The denormalised projection written to the `value` column. Only `reports`
 * carries a projection; every other table stores NULL there.
 * @param {string} table - table name.
 * @param {string} key - primary key.
 * @param {any} record - the validated record.
 * @returns {string|null} JSON text or null.
 */
function projection(table, key, record) {
  if (table !== 'reports') return null
  return JSON.stringify({ date: key, updatedAt: Number.isFinite(record?.updatedAt) ? record.updatedAt : 0 })
}

/** Create the seven tables when they are not there yet. */
function ensureSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reports (key TEXT PRIMARY KEY, value TEXT, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS targets (key TEXT PRIMARY KEY, value TEXT, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS repos (key TEXT PRIMARY KEY, value TEXT, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS entries (key TEXT PRIMARY KEY, value TEXT, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS schedule (key TEXT PRIMARY KEY, value TEXT, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tmeet (key TEXT PRIMARY KEY, value TEXT, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT, record TEXT NOT NULL);
  `)
}

/**
 * Open (or create) the daily-report database and return the seven table
 * accessors. The schema is created idempotently; WAL keeps reads and the
 * plugin's synchronous writes from blocking each other. Callers that only
 * build or verify a single-file copy (the data-directory migration) pass
 * `journalMode: 'DELETE'`: the database then never creates `-wal`/`-shm`
 * sidecars, which on Windows can stay locked by another process and make the
 * final rename fail.
 * @param {object} options
 * @param {string} options.path - database file path (required).
 * @param {object} options.specs - per-table specs `{ [table]: { valueSchema } }`, taken from `dailyReportDomain.tables`.
 * @param {'WAL'|'DELETE'} [options.journalMode] - journal mode; defaults to `'WAL'`.
 *   `'DELETE'` is verified and throws when SQLite did not honour it.
 * @returns {{ table: SqliteTable, targets: SqliteTable, repos: SqliteTable, entries: SqliteTable, schedule: SqliteTable, tmeet: SqliteTable, preferences: SqliteTable, close: () => void, db: import('node:sqlite').DatabaseSync }}
 */
export function openSqliteStore(options) {
  const path = options?.path
  const specs = options?.specs
  const journalMode = options?.journalMode === undefined ? 'WAL' : String(options.journalMode).toUpperCase()
  if (!specs) throw new Error('openSqliteStore: options.specs is required (pass dailyReportDomain.tables)')
  if (!path) throw new Error('openSqliteStore: options.path is required')
  if (journalMode !== 'WAL' && journalMode !== 'DELETE') {
    throw new Error(`openSqliteStore: unsupported journalMode ${JSON.stringify(options.journalMode)} (expected WAL or DELETE)`)
  }
  mkdirSync(dirname(path), { recursive: true })
  const { DatabaseSync } = require('node:sqlite')
  const db = new DatabaseSync(path)
  try {
    const actual = String(db.prepare(`PRAGMA journal_mode = ${journalMode}`).get()?.journal_mode ?? '').toUpperCase()
    // The normal store keeps its best-effort WAL behaviour (some filesystems
    // fall back to DELETE). A migration copy must be single-file: refusing a
    // silent fallback to WAL avoids leaving sidecars beside the temp file.
    if (journalMode === 'DELETE' && actual !== 'DELETE') {
      throw new Error(`openSqliteStore: could not use journal_mode=DELETE (SQLite reported ${actual || 'unknown'})`)
    }
    ensureSchema(db)
  } catch (error) {
    try { db.close() } catch { /* the file may be unusable anyway */ }
    throw error
  }
  const tables = {}
  for (const name of Object.keys(TABLES)) tables[name] = new SqliteTable(db, name, specs[name])
  let closed = false
  return {
    table: tables.reports,
    targets: tables.targets,
    repos: tables.repos,
    entries: tables.entries,
    schedule: tables.schedule,
    tmeet: tables.tmeet,
    preferences: tables.preferences,
    close: () => {
      if (closed) return
      closed = true
      db.close()
    },
    db,
  }
}

/**
 * Row counts of every table, for the migration check and diagnostics.
 * @param {ReturnType<typeof openSqliteStore>} store - open store.
 * @returns {Record<string, number>}
 */
export function tableSizes(store) {
  const out = {}
  for (const name of Object.keys(TABLES)) {
    out[name] = Number(store.db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get().n)
  }
  return out
}
