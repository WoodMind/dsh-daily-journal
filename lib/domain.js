/**
 * The daily-report storage domain.
 *
 * Records live in `ctx.storageDomain`, never in the session log: appending an
 * unknown event type to a live session makes that session unreadable, so a
 * report is plugin state, not conversation state.
 *
 * Schemas are validated through a plain `{ parse }` object. `defineDomain` only
 * ever calls `tableSpec.valueSchema.parse(raw)`, so any object with a `parse`
 * method is a valid table schema — this keeps the plugin free of a `zod`
 * dependency it would otherwise have to install into the profile.
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { openSqliteStore } from './sqlite-store.js'

/** Raise like every other validation failure in this plugin. */
function invalid(what) {
  throw new Error(`daily-report record: ${what}`)
}

const string = () => ({
  parse(value) {
    if (typeof value !== 'string') invalid(`expected a string, got ${typeof value}`)
    return value
  },
})

/** A string field that older records never had; absent means "not manual". */
const optionalString = () => ({
  parse(value) {
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'string') invalid(`expected a string, got ${typeof value}`)
    return value
  },
})

const number = () => ({
  parse(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) invalid(`expected a finite number, got ${typeof value}`)
    return value
  },
})

const boolean = () => ({
  parse(value) {
    if (typeof value !== 'boolean') invalid(`expected a boolean, got ${typeof value}`)
    return value
  },
})

/** An array of strings, defaulted to `[]` when the field is absent. */
const strings = () => ({
  parse(value) {
    if (value === undefined) return []
    if (!Array.isArray(value)) invalid('expected an array of strings')
    for (const item of value) if (typeof item !== 'string') invalid('expected an array of strings')
    return value
  },
})

/** A record whose fields are each parsed by `fields`, absent fields falling back to `defaults`. */
function object(fields, defaults = {}) {
  const schema = {
    parse(value) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('expected an object')
      const out = { ...defaults }
      for (const [key, fieldSchema] of Object.entries(fields)) {
        const raw = value[key]
        out[key] = raw === undefined ? (key in defaults ? defaults[key] : undefined) : fieldSchema.parse(raw)
      }
      return out
    },
    /**
     * The non-throwing form `defineDomain` uses to prove a global schema
     * rejects `null`, the medium's "never written" sentinel.
     * @param {unknown} value - candidate value.
     * @returns {{ success: boolean, data?: unknown }}
     */
    safeParse(value) {
      try {
        return { success: true, data: schema.parse(value) }
      } catch {
        return { success: false }
      }
    },
  }
  return schema
}

/** Any JSON-shaped value, kept verbatim (the snapshot's own shape is the collector's contract). */
const json = () => ({
  parse(value) {
    if (value === undefined) return {}
    if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('expected an object')
    return value
  },
})

const statsSchema = object(
  {
    sessions: number(),
    turns: number(),
    userMessages: number(),
    toolCalls: number(),
    filesChanged: number(),
    commits: number(),
    todosDone: number(),
    todosOpen: number(),
  },
  { sessions: 0, turns: 0, userMessages: 0, toolCalls: 0, filesChanged: 0, commits: 0, todosDone: 0, todosOpen: 0 },
)

const pushSchema = object(
  {
    target: string(),
    ok: boolean(),
    at: number(),
    // Older push records stored `error: null` for "no error"; absent and null
    // both mean an empty string. Other wrong types remain invalid.
    error: {
      parse(value) {
        if (value === undefined || value === null) return ''
        return string().parse(value)
      },
    },
  },
  { error: '' },
)

const sourcesSchema = object(
  {
    sessionIds: strings(),
    repos: strings(),
  },
  { sessionIds: [], repos: [] },
)

/** The hand-written lines folded into a report, kept so the panel can list them. */
const entriesSchema = object(
  {
    done: strings(),
    doing: strings(),
    note: strings(),
  },
  { done: [], doing: [], note: [] },
)

/** What happened to each directory the collector asked git about. */
const repoStatusSchema = {
  parse(value) {
    if (value === undefined) return []
    if (!Array.isArray(value)) invalid('repos must be an array')
    return value.map((item) =>
      object(
        { path: string(), ok: boolean(), reason: string(), count: number() },
        { ok: false, reason: '', count: 0 },
      ).parse(item),
    )
  },
}

/** One configured push destination, keyed by its own id. */
export const targetRecord = object(
  {
    id: string(),
    kind: string(),
    url: string(),
    token: string(),
    label: string(),
    enabled: boolean(),
    // Empty means "the whole report"; otherwise only these category keys.
    categories: strings(),
    createdAt: number(),
    updatedAt: number(),
  },
  { kind: 'webhook', url: '', token: '', label: '', enabled: true, categories: [], createdAt: 0, updatedAt: 0 },
)

/** One directory the report reads git history from, keyed by its own id. */
export const repoRecord = object(
  {
    id: string(),
    path: string(),
    label: string(),
    enabled: boolean(),
    // Any of work / study / research; empty means "decide from the path".
    categories: strings(),
    createdAt: number(),
    updatedAt: number(),
  },
  { path: '', label: '', enabled: true, categories: [], createdAt: 0, updatedAt: 0 },
)

/** One hand-written line on a day's report, keyed by `<date>#<id>`. */
export const entryRecord = object(
  {
    id: string(),
    date: string(),
    kind: string(),
    text: string(),
    // Which life area the line belongs to; absent older records count as work.
    category: string(),
    done: boolean(),
    createdAt: number(),
    updatedAt: number(),
  },
  { kind: 'done', text: '', category: 'work', done: false, createdAt: 0, updatedAt: 0 },
)

/**
 * The daily-runner override written by the Settings pane.
 *
 * One record lives under the `schedule` key. Absence means "use the static
 * plugin configuration"; once the panel saves a schedule, this record wins and
 * survives restarts. `time` is always stored as `HH:mm`.
 */
export const scheduleRecord = object(
  {
    enabled: boolean(),
    time: string(),
    updatedAt: number(),
  },
  { enabled: true, time: '09:00', updatedAt: 0 },
)

/**
 * The Tencent Meeting (tmeet) integration switch written by the panel.
 *
 * One record lives under the `tmeet` key. Absence means "on": the feature
 * ships enabled and the panel can turn it off without a restart. `enabled` is
 * parsed as a real boolean — a string such as `"false"` is a corrupt record
 * and is rejected by the schema instead of being coerced into `true`.
 */
export const tmeetRecord = object(
  {
    enabled: boolean(),
    updatedAt: number(),
  },
  { enabled: true, updatedAt: 0 },
)

/**
 * One preferences row: a key-value pair whose value is JSON (categories are an
 * array, calendarCategories are an array of keys). Rows live under the
 * `categories` and `calendarCategories` keys; absence falls back to defaults.
 */
export const preferenceRecord = {
  parse(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('expected an object')
    const out = { value: value.value === undefined ? null : value.value }
    return out
  },
}

/** One stored daily report, keyed by its `YYYY-MM-DD` date. */
export const reportRecord = object(
  {
    date: string(),
    from: number(),
    to: number(),
    createdAt: number(),
    updatedAt: number(),
    status: string(),
    markdown: string(),
    // The user-edited body. `markdown` carries the same text so every reader
    // and export uses the edit; this marker tells rebuilds and reweaves to
    // keep the prose instead of rendering the snapshot over it.
    manualMarkdown: optionalString(),
    // Renderer generation; absent on reports stored before it was recorded.
    renderVersion: number(),
    snapshot: json(),
    stats: statsSchema,
    sources: sourcesSchema,
    entries: entriesSchema,
    repos: repoStatusSchema,
    pushes: {
      parse(value) {
        if (value === undefined) return []
        if (!Array.isArray(value)) invalid('pushes must be an array')
        return value.map(pushSchema.parse)
      },
    },
  },
  {
    status: 'draft',
    markdown: '',
    snapshot: {},
    stats: { sessions: 0, turns: 0, userMessages: 0, toolCalls: 0, filesChanged: 0, commits: 0, todosDone: 0, todosOpen: 0 },
    sources: { sessionIds: [], repos: [] },
    entries: { done: [], doing: [], note: [] },
    repos: [],
    pushes: [],
  },
)

/** The plugin's domain: reports keyed by date, plus the push targets. */
export const dailyReportDomain = {
  name: 'daily_report',
  version: 6,
  // Version 1 stored only `reports`, version 2 added `targets`. The JSON
  // backend accepts an older unit as long as its version is listed here, and a
  // table this build knows but the stored unit lacks simply loads empty.
  // Version 4 adds the `schedule` settings table; older units load with an
  // empty schedule table, so the static plugin config stays the default.
  // Version 5 adds the `tmeet` settings table; older units load with an empty
  // tmeet table, so the integration starts enabled by default.
  // Version 6 adds the `preferences` table (categories, calendarCategories);
  // older units load with an empty table and fall back to the default
  // categories and an all-day calendar scope.
  compatibleVersions: [1, 2, 3, 4, 5],
  tables: {
    reports: { valueSchema: reportRecord },
    targets: { valueSchema: targetRecord },
    repos: { valueSchema: repoRecord },
    entries: { valueSchema: entryRecord },
    schedule: { valueSchema: scheduleRecord },
    tmeet: { valueSchema: tmeetRecord },
    preferences: { valueSchema: preferenceRecord },
  },
}

/**
 * Default database location: `~/.dsh/storages/daily_report.db`, beside the
 * json file the plugin used to write. `DSH_DAILY_REPORT_DB` overrides the
 * whole path (used by the tests to stay off the real database).
 * @returns {string}
 */
export function defaultSqlitePath() {
  return process.env.DSH_DAILY_REPORT_DB ?? join(homedir(), '.dsh', 'storages', 'daily_report.db')
}

/** Default legacy json location: `~/.dsh/storages/daily_report.json`. */
export function defaultJsonPath() {
  return join(homedir(), '.dsh', 'storages', 'daily_report.json')
}

/**
 * Open the domain and hand back its tables.
 *
 * Since 0.6.0 the records may live in a local sqlite file
 * (`~/.dsh/storages/daily_report.db`) written through `node:sqlite`, because
 * the host's `storage-sqlite` backend is not shipped with the installation.
 * The default is `auto`:
 *
 * - a sqlite file with data wins, and is the store used from then on;
 * - an empty sqlite file with a non-empty legacy json file falls back to
 *   json, so nothing is lost before `tools/migrate-to-sqlite.mjs` runs;
 * - no database file and no json data (or no json backend) starts a fresh
 *   sqlite database;
 * - a sqlite file that cannot be opened falls back to json;
 * - the database file is never created while json still holds the data —
 *   booting the plugin against a legacy json file leaves no empty `.db`
 *   behind (the migration script is what creates it).
 *
 * `options.backend` forces one of `'sqlite'` / `'json'` / `'auto'` and
 * `options.sqlitePath` / `options.jsonPath` override the file locations.
 * When `ctx.storageDomain` is missing entirely (plain node, tests) the json
 * backend is unavailable and `auto` starts sqlite instead of failing.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context owning `storageDomain`.
 * @param {object} [options] - `{ backend?: 'auto'|'sqlite'|'json', sqlitePath?: string, jsonPath?: string }`.
 * @returns {Promise<{ table: object, targets: object, repos: object, entries: object, schedule: object, tmeet: object, preferences: object, close: () => Promise<void> }>}
 */
export async function openStore(ctx, options = {}) {
  const backend = options.backend ?? 'auto'
  const sqlitePath = options.sqlitePath ?? defaultSqlitePath()
  if (backend === 'sqlite') {
    return wrapSqlite(openSqliteStore({ path: sqlitePath, specs: dailyReportDomain.tables }))
  }
  if (backend === 'json') return openJsonStore(ctx)
  // auto: prefer sqlite once it holds data, otherwise fall back to the json
  // file until the migration script moves it over. A host without
  // `storageDomain` has no json backend at all, so sqlite is the only choice.
  //
  // The database file is only ever created when sqlite is actually chosen:
  // a test or a plain-node caller that boots the plugin against a legacy
  // json file must not leave an empty `daily_report.db` behind.
  const jsonPath = options.jsonPath ?? defaultJsonPath()
  const jsonReady = jsonHasData(jsonPath) && ctx.storageDomain !== undefined
  if (existsSync(sqlitePath)) {
    const sqlite = openSqliteOrNull(sqlitePath)
    if (sqlite !== null) {
      if (storeHasRows(sqlite)) return wrapSqlite(sqlite)
      if (jsonReady) {
        sqlite.close()
        return openJsonStore(ctx, jsonPath)
      }
      return wrapSqlite(sqlite)
    }
  }
  if (jsonReady) return openJsonStore(ctx, jsonPath)
  return wrapSqlite(openSqliteStore({ path: sqlitePath, specs: dailyReportDomain.tables }))
}

/** Whether any of the seven tables holds at least one row. */
function storeHasRows(store) {
  return store.table.size > 0 || store.targets.size > 0 || store.repos.size > 0 || store.entries.size > 0
    || store.schedule.size > 0 || store.tmeet.size > 0 || store.preferences.size > 0
}

/** Wrap the sqlite store in the same shape `openStore` promises, with an async close. */
function wrapSqlite(store) {
  return {
    db: store.db,
    table: store.table,
    targets: store.targets,
    repos: store.repos,
    entries: store.entries,
    schedule: store.schedule,
    tmeet: store.tmeet,
    preferences: store.preferences,
    close: async () => store.close(),
  }
}

/** Open sqlite, or null when the file cannot be opened (caller falls back). */
function openSqliteOrNull(sqlitePath) {
  try {
    return openSqliteStore({ path: sqlitePath, specs: dailyReportDomain.tables })
  } catch {
    return null
  }
}

/** Whether the legacy json file exists and holds at least one row. */
function jsonHasData(jsonPath) {
  try {
    const raw = readFileSync(jsonPath, 'utf8')
    const unit = JSON.parse(raw)
    const tables = unit?.tables ?? {}
    return Object.values(tables).some((rows) => rows !== null && typeof rows === 'object' && Object.keys(rows).length > 0)
  } catch {
    return false
  }
}

/** Open the domain through the host's `storageDomain` (the json backend). */
async function openJsonStore(ctx, jsonPath) {
  const domain = await ctx.storageDomain.open(dailyReportDomain)
  return {
    table: domain.table('reports'),
    targets: domain.table('targets'),
    repos: domain.table('repos'),
    entries: domain.table('entries'),
    schedule: domain.table('schedule'),
    tmeet: domain.table('tmeet'),
    preferences: domain.table('preferences'),
    close: () => domain.close(),
  }
}
