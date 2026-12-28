/**
 * Daily report for DeepSeek Harness.
 *
 * One day of work — sessions, file changes, git commits, todos — folded into a
 * readable report, stored in the plugin's own storage domain, exposed through a
 * tool, a slash command, a Host-side daily timer and the right sidebar.
 *
 * Everything the report states is computed by `lib/collector.js`; a model may
 * rewrite the prose, but it never invents the numbers.
 *
 * The daily run belongs to the Host, not to an agent: `lib/scheduler.js` arms
 * one timer that builds the report and delivers it, so a report still arrives
 * on a machine where nobody has a conversation open.
 */
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { writeFile, mkdir, realpath } from 'node:fs/promises'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

import { dailyReportDomain, openStore } from './lib/domain.js'
import {
  DB_FILENAME,
  cleanupOldDataDir,
  databaseFileIdentity,
  dataDirState,
  expandDataDir,
  migrateStoreTo,
  rollbackTargetArtifacts,
  sameDirectory,
  targetDatabaseFiles,
  validateDataDirInput,
  verifyOpenedStore,
  writeCleanupMarker,
} from './lib/data-dir.js'
import { collect } from './lib/collector.js'
import { collectMeetings } from './lib/meetings.js'
import { createTmeetLogin } from './lib/tmeet-login.js'
import { categoryGroups, renderMarkdown } from './lib/render.js'
import { pushTo } from './lib/push.js'
import { renderDocx } from './lib/docx.js'
import { toCsv } from './lib/csv.js'
import { renderXlsx } from './lib/xlsx.js'
import { PUSH_KINDS, labelOf, normaliseTarget, redactTarget } from './lib/targets.js'
import { enabledRepos, expandPath, normaliseRepo, repoLabel } from './lib/repos.js'
import { entriesOf, hasEntries, normaliseEntry, entryKey } from './lib/entries.js'
import { descriptionOf, renderIcs, summaryOf } from './lib/ics.js'
import { manualSections, scopedManualMarkdown } from './lib/manual.js'
import { writeCalendarEvent } from './lib/calendar.js'
import { catchUpDate, deliverDailyReport, startDailyRunner } from './lib/scheduler.js'
import { dayWindow, localClock, localDateKey, shiftDate, windowOf } from './lib/dates.js'
import {
  CategoryError,
  addCategory,
  categoryKeys,
  normaliseCalendarCategories,
  normaliseCategoriesConfig,
  removeCategory,
  renameCategory,
} from './lib/categories.js'

/**
 * Undo target artifacts created by a migration step that failed before the
 * config was committed. Deletion is bounded/retried for Windows file locks;
 * a persistent failure is appended to the response and logged without
 * replacing the primary error or its stage.
 */
function rollbackMigrationTarget(targetDir, targetDb, targetIdentity, logger, stage) {
  const failures = rollbackTargetArtifacts(targetDir, targetDb, targetIdentity)
  if (failures.length === 0) return ''
  const summary = failures.map(({ file, code, error }) => `${file} [${code}: ${error}]`).join('; ')
  const note = `rollback incomplete after stage ${stage}: could not remove ${summary}`
  logger.warn?.(`daily-report: ${note}`)
  return note
}

/** Cordis plugin name. */
export const name = 'daily-report'

/** The services the plugin cannot work without. */
export const inject = ['tools', 'sessionQuery', 'storageDomain']

/**
 * Bump when `renderMarkdown` changes the stored report format.
 * Reports written by an older renderer are re-rendered from their snapshot
 * when the plugin loads, so a fix reaches reports that already exist.
 */
const RENDER_VERSION = 12

/** Longest manual report body accepted by `report-edit`, in characters. */
const MAX_REPORT_MARKDOWN = 200000

/**
 * A fixed, safe summary for the last tmeet failure.
 *
 * Raw CLI stderr/stdout can contain paths, account fragments or a meeting
 * title. It is useful on the terminal, not in GET responses, backups or a
 * report's snapshot, so only this short code-derived text is stored.
 */
const MEETING_ERROR_TEXT = {
  'not-logged-in': 'tmeet 未登录，请在「设置 → 会议」登录',
  'not-installed': '未找到 tmeet，请先安装或配置 PATH',
  timeout: '读取腾讯会议超时',
  'bad-json': 'tmeet 返回格式无法识别',
  failed: '读取腾讯会议失败',
}
const meetingErrorText = (code) => MEETING_ERROR_TEXT[code] ?? MEETING_ERROR_TEXT.failed

/** Plugin configuration. */
export const Config = z.object({
  scheduleEnabled: z.boolean().default(true),
  scheduleTime: z.string().default('09:00'),
  exportDir: z.string().default('Downloads'),
  /**
   * Folder holding the plugin's own SQLite database (`daily_report.db`).
   *
   * Empty means the historical default, `~/.dsh/storages`. A non-empty value
   * (absolute, `~`-relative or relative to the home directory) is opened as a
   * SQLite store directly and never falls back to the legacy json file.
   * `DSH_DAILY_REPORT_DB` still overrides the whole path while it is set.
   */
  dataDir: z.string().default(''),
  maxSessions: z.number().default(40),
  excludeCwd: z.array(z.string()).default([]),
  pushEnabled: z.boolean().default(true),
  /**
   * Whether a built report also lands in Calendar.app.
   *
   * On by default: the report exists to be seen, and a report nobody opens is
   * the same as no report. Nothing is written when the platform is not macOS.
   */
  calendarEnabled: z.boolean().default(true),
  /** The calendar name written into the exported `.ics`. */
  calendarName: z.string().default('DSH 日报'),
  pushTargets: z
    .array(
      z.object({
        kind: z.union(['webhook', 'wecom', 'feishu']).default('webhook'),
        url: z.string().default(''),
        token: z.string().default(''),
        label: z.string().default(''),
      }),
    )
    .default([]),
})

/** The title of the task older versions created; removed on sight. */
const LEGACY_SCHEDULE_TITLE = 'DSH 日报'

/**
 * How long to wait after start before filling in a missing report.
 *
 * Long enough that the session store and the workspace index have settled, so
 * the catch-up report sees the same data a manual build would.
 */
const CATCH_UP_DELAY_MS = 20_000

/** A trimmed non-empty string, or null. */
function nonEmptyString(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** Expand a leading `~` (or `~/`) to the user's home directory. */
function expandHome(target) {
  if (target === '~') return homedir()
  if (target.startsWith('~/') || target.startsWith('~\\')) return join(homedir(), target.slice(2))
  return target
}

/**
 * Resolve the export directory for one report.
 *
 * Precedence: an explicit per-call override, then the folder saved from
 * Settings, then the static plugin config, then the default Downloads folder.
 * A leading `~` is expanded so a saved `~/Documents/reports` is not treated as
 * a relative path under the home directory literally named `~`.
 */
function exportDirOf(config, override, stored) {
  const target = nonEmptyString(override) ?? nonEmptyString(stored) ?? nonEmptyString(config.exportDir) ?? 'Downloads'
  const expanded = expandHome(target)
  return isAbsolute(expanded) ? expanded : resolve(join(homedir(), expanded))
}

/** Read a request body as JSON, with a size cap. */
async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1 << 20) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Like readJson, but a malformed or non-object body is a client error, not a 500. */
async function readJsonObject(req) {
  try {
    const body = await readJson(req)
    return body !== null && typeof body === 'object' && !Array.isArray(body) ? body : null
  } catch {
    return null
  }
}

/** Write one JSON response. */
function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

/** Read one request header from a Node request (or a minimal fake). */
function requestHeader(req, name) {
  const headers = req?.headers
  if (!headers) return ''
  const value = typeof headers.get === 'function' ? headers.get(name) : (headers[name] ?? headers[name.toLowerCase()])
  // Duplicate headers are joined: callers that need a single authority then
  // see a value that fails strict parsing instead of silently using [0].
  if (Array.isArray(value)) return value.map((item) => String(item)).join(', ')
  return typeof value === 'string' ? value : ''
}

/**
 * Same-origin guard for the login POST. Browsers send Origin on POSTs.
 * A present Origin must parse as a plain http(s) origin with no userinfo,
 * path, query or fragment, and its scheme/host/port must match the request
 * Host (and the request's http/https scheme). Anything malformed fails
 * closed. `Origin: null` is only trusted when the browser marks the request
 * `Sec-Fetch-Site: same-origin`. A request with neither Origin nor
 * Sec-Fetch-Site is accepted for older WebViews; an explicit cross-site or
 * same-site fetch is always rejected.
 */
function sameOriginRequest(req) {
  const hostHeader = requestHeader(req, 'host').trim()
  const origin = requestHeader(req, 'origin').trim()
  const site = requestHeader(req, 'sec-fetch-site').trim().toLowerCase()
  if (site === 'cross-site' || site === 'same-site') return false
  if (origin.length === 0) {
    // Compatibility for WebViews that omit both headers; an explicit
    // Sec-Fetch-Site must say same-origin to stand in for the Origin.
    return site.length === 0 || site === 'same-origin'
  }
  if (origin.toLowerCase() === 'null') return site === 'same-origin'
  if (origin.includes(',')) return false
  let parsed
  try {
    parsed = new URL(origin)
  } catch {
    // Present but not a URL we understand: fail closed, never fall back to
    // Sec-Fetch-Site or to the Host header.
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  if (parsed.username !== '' || parsed.password !== '') return false
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') return false
  if (hostHeader.length === 0) return false
  let host
  try {
    host = new URL(`http://${hostHeader}`)
  } catch {
    return false
  }
  if (host.pathname !== '/' || host.search !== '' || host.hash !== '' || host.username !== '' || host.password !== '') return false
  const forwarded = requestHeader(req, 'x-forwarded-proto').split(',')[0].trim().toLowerCase()
  const secure = req?.socket?.encrypted === true || forwarded === 'https'
  if (parsed.protocol !== (secure ? 'https:' : 'http:')) return false
  if (parsed.host.toLowerCase() !== host.host.toLowerCase()) {
    return false
  }
  return true
}

/** Accept `application/json` with optional parameters (e.g. charset). */
function isJsonContentType(req) {
  const raw = requestHeader(req, 'content-type')
  return raw.split(';', 1)[0].trim().toLowerCase() === 'application/json'
}

/**
 * Mount the daily-report plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {object} config - validated configuration.
 */
export async function apply(ctx, config) {
  const lifetime = new AbortController()
  // Storage location: env var > config.dataDir > the default folder. A
  // configured folder is always opened as SQLite at <dataDir>/daily_report.db;
  // only the default and the env override keep the historical auto backend
  // (and with it the one-time legacy json fallback).
  // `configDataDir` is the saved setting; `let` because a successful move
  // re-points this instance at the new folder without waiting for the host to
  // restart the plugin. Everything request-scoped (storage overview, reveal,
  // data-dir) recomputes the effective layout from the current environment
  // and this value, so a `DSH_DAILY_REPORT_DB` changed at runtime is honoured
  // immediately; only opening the store and the startup cleanup are fixed at
  // apply time, when the store is created.
  let configDataDir = typeof config.dataDir === 'string' ? config.dataDir : ''
  const currentDataDir = () => dataDirState({ ...config, dataDir: configDataDir })
  const dataDir = currentDataDir()
  const store = dataDir.dataDirCustom
    ? await openStore(ctx, { backend: 'sqlite', sqlitePath: dataDir.dbPath })
    : await openStore(ctx)
  ctx.effect(() => () => store.close(), 'daily-report: domainClose')
  ctx.effect(() => () => lifetime.abort(), 'daily-report: lifetime')

  const logger = ctx.logger ?? console
  // A finished data-directory move leaves a marker in the new folder. Remove
  // the old database files here, once the new store is open; a file still
  // locked by the outgoing process keeps the marker for the next start.
  if (!dataDir.envOverride) {
    try {
      cleanupOldDataDir(dataDir.dataDir, dataDir.dbPath, logger)
    } catch (error) {
      logger.warn?.(`daily-report: could not clean up the old data directory: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // ------------------------------------------------------ runtime schedule ---
  //
  // The schedule used to be read-only config. It can now be changed from the
  // Settings pane, so it lives in the store and can be re-armed in-process.
  // A stored override wins over the static config; a fresh install starts from
  // the config defaults.
  const isClockTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
  const storedSchedule = store.schedule.get('schedule')
  const scheduleState = {
    enabled: typeof storedSchedule?.enabled === 'boolean' ? storedSchedule.enabled : config.scheduleEnabled !== false,
    time: isClockTime(storedSchedule?.time) ? storedSchedule.time : (isClockTime(config.scheduleTime) ? config.scheduleTime : '09:00'),
  }
  // ------------------------------------------------------ runtime tmeet ---
  //
  // Tencent Meeting is an optional read-only enrichment of a report. The
  // switch lives in the plugin's own domain so the panel can change it
  // without editing the Host configuration file. An absent record means
  // "on": a fresh install tries the local `tmeet` CLI once per build, and a
  // missing or logged-out CLI is reported as a status, never as a build error.
  const storedTmeet = store.tmeet?.get('tmeet')
  const tmeetState = {
    enabled: typeof storedTmeet?.enabled === 'boolean' ? storedTmeet.enabled : true,
    last: null,
  }
  for (const [, record] of store.table.entries()) {
    const status = record?.snapshot?.meetingStatus
    if (status && typeof status === 'object' && Number.isFinite(status.at) && (tmeetState.last === null || status.at > tmeetState.last.at)) {
      tmeetState.last = status.ok === true
        ? { ...status, error: '' }
        : { ...status, error: meetingErrorText(status.code) }
    }
  }
  const publicTmeet = () => ({ enabled: tmeetState.enabled, last: tmeetState.last })
  // In-panel login: one quiet login attempt at a time, memory only. The URL
  // is a temporary credential and is never logged or persisted.
  const tmeetLogin = createTmeetLogin({
    subprocess: () => ctx.get('subprocess') ?? undefined,
    signal: lifetime.signal,
  })
  ctx.effect(() => () => tmeetLogin.dispose(), 'daily-report: tmeet login')
  let stopDailyRunner = null
  // The date the daily runner last started a build for in this process. Used
  // only to keep the startup catch-up from building the same day twice when
  // the app starts within the catch-up delay before the scheduled minute.
  let lastDailyRunDate = null
  // The export folder lives in the preferences table when the panel saves one;
  // an absent row keeps the static config as the default (Downloads).
  const PREF_EXPORT_DIR = 'exportDir'
  const storedExportDir = () => nonEmptyString(store.preferences.get(PREF_EXPORT_DIR)?.value)
  const effectiveExportDir = (override) => exportDirOf(config, override, storedExportDir())
  const publicConfig = () => {
    const configured = nonEmptyString(config.exportDir) ?? 'Downloads'
    return {
      scheduleEnabled: scheduleState.enabled,
      scheduleTime: scheduleState.time,
      calendarEnabled: config.calendarEnabled,
      calendarName: config.calendarName,
      pushEnabled: config.pushEnabled,
      exportDir: effectiveExportDir(),
      exportDirIsDefault: storedExportDir() === null && configured === 'Downloads',
    }
  }
  const runDailyReport = async () => {
    // A scheduled fire writes the report of the day it fires on ("today"), not
    // yesterday: the 18:00 run on the 17th builds the 17th's snapshot.
    const now = Date.now()
    lastDailyRunDate = localDateKey(now)
    return deliverDailyReport({ now, build, push, pushEnabled: config.pushEnabled, logger })
  }
  const rearmDailyRunner = () => {
    if (stopDailyRunner) {
      try { stopDailyRunner() } catch { /* the old timer is already gone */ }
      stopDailyRunner = null
    }
    if (!scheduleState.enabled) return
    try {
      stopDailyRunner = startDailyRunner({ time: scheduleState.time, logger, run: runDailyReport })
    } catch (error) {
      logger.warn(`daily-report: the daily runner could not start: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * The configured directories as the renderer wants them: the path plus the
   * categories chosen for it (an empty list means "decide from the path").
   */
  const categoryRules = () => [...store.repos.entries()].map(([, record]) => ({ path: record.path, categories: record.categories ?? [] }))

  // ------------------------------------------------------------ categories ---
  //
  // The life areas are data, not a constant: the panel can rename a built-in
  // category, add/remove a custom one and limit the calendar to some of them.
  // Preferences live in their own table; an absent row means the defaults, so
  // a unit from before categories were configurable opens unchanged.
  const PREF_CATEGORIES = 'categories'
  const PREF_CALENDAR_CATEGORIES = 'calendarCategories'

  /** Current category definitions, read live from the store. */
  const currentCategories = () => normaliseCategoriesConfig(store.preferences.get(PREF_CATEGORIES)?.value)

  /** Current category keys in report order. */
  const currentCategoryKeys = () => categoryKeys(currentCategories())

  /** Category keys the calendar is limited to; an empty list means "everything". */
  const currentCalendarCategories = () =>
    normaliseCalendarCategories(store.preferences.get(PREF_CALENDAR_CATEGORIES)?.value, currentCategories())

  /** The public category configuration returned by GET and POST /categories. */
  const categoriesState = () => ({
    categories: currentCategories(),
    calendarCategories: currentCalendarCategories(),
  })

  /**
   * A copy of one stored report limited to the given categories.
   *
   * Scoped push targets and the category-limited calendar read this copy
   * instead of the full record. Everything a downstream formatter touches —
   * markdown, snapshot, hand-written entries and stats — is rebuilt from the
   * scoped groups, so another category's work (and even its counts) cannot
   * leak through the header, a webhook payload or a calendar popover.
   * @param {object} record - the stored report.
   * @param {Array<{key: string, label: string, builtin: boolean}>} chosen - the categories in scope.
   * @returns {object} the scoped report record.
   */
  function scopedView(record, chosen) {
    const all = currentCategories()
    const keys = categoryKeys(chosen)
    const rules = categoryRules()
    const snapshot = record.snapshot ?? {}
    const entries = entriesOf(store.entries, record.date)
    const groups = categoryGroups(snapshot, entries, rules, all)
    const included = keys.map((key) => groups.get(key)).filter((group) => group !== undefined)
    const unique = (field) => {
      const seen = new Set()
      const out = []
      for (const group of included) {
        for (const item of group[field] ?? []) {
          if (seen.has(item)) continue
          seen.add(item)
          out.push(item)
        }
      }
      return out
    }
    const sessions = unique('sessions')
    const commits = unique('commits')
    const todos = [...unique('todosDone'), ...unique('todosOpen')]
    const meetings = unique('meetings')
    const scopedEntries = { done: unique('entriesDone'), doing: unique('entriesDoing'), note: unique('entriesNote') }
    const fileSet = new Set()
    for (const session of sessions) {
      for (const file of Array.isArray(session.files) ? session.files : []) fileSet.add(file)
    }
    const sum = (list, field) => list.reduce((total, item) => total + (Number.isFinite(item?.[field]) ? item[field] : 0), 0)
    const scopedStats = {
      sessions: sessions.length,
      turns: sum(sessions, 'turns'),
      userMessages: sum(sessions, 'userMessages'),
      toolCalls: sum(sessions, 'toolCalls'),
      filesChanged: fileSet.size,
      commits: commits.length,
      todosDone: todos.filter((todo) => todo.status === 'completed').length,
      todosOpen: todos.filter((todo) => todo.status !== 'completed').length,
    }
    const scopedSnapshot = {
      ...snapshot,
      sessions,
      commits,
      todos,
      meetings,
      files: (Array.isArray(snapshot.files) ? snapshot.files : []).filter((file) => fileSet.has(file?.file)),
      stats: scopedStats,
    }
    // A user-edited body is authoritative: never re-render over it. The whole
    // report returns the stored text verbatim with its built stats; a partial
    // scope gets only the `## <label>` sections it is allowed to see, under a
    // fresh title — never the full summary or another category's lines.
    const manual = typeof record.manualMarkdown === 'string'
    const coversAll = all.length > 0 && keys.length === all.length && all.every((category) => keys.includes(category.key))
    const manualMarkdown = manual
      ? coversAll
        ? record.manualMarkdown
        : scopedManualMarkdown(record.manualMarkdown, chosen, record.date)
      : undefined
    const markdown = manual
      ? manualMarkdown
      : renderMarkdown(scopedSnapshot, { entries: scopedEntries, repos: rules, categories: chosen })
    const view = {
      ...record,
      markdown,
      renderVersion: RENDER_VERSION,
      snapshot: scopedSnapshot,
      stats: coversAll && manual ? (record.stats ?? scopedStats) : scopedStats,
      entries: hasEntries(scopedEntries)
        ? {
            done: scopedEntries.done.map((entry) => entry.text),
            doing: scopedEntries.doing.map((entry) => entry.text),
            note: scopedEntries.note.map((entry) => entry.text),
          }
        : { done: [], doing: [], note: [] },
      sources: {
        sessionIds: sessions.map((session) => session.id),
        repos: [...new Set(commits.map((commit) => commit.repo))],
      },
    }
    if (manual) view.manualMarkdown = manualMarkdown
    else delete view.manualMarkdown
    return view
  }

  /** Build (and store) one day's report. */
  async function build(date, options = {}) {
    const window = dayWindow(date)
    const snapshot = await collect(
      { sessionQuery: ctx.sessionQuery, subprocess: ctx.get('subprocess') ?? undefined },
      window,
      lifetime.signal,
      {
        maxSessions: config.maxSessions,
        excludeCwd: config.excludeCwd,
        repoDirs: enabledRepos(store.repos).map((repo) => repo.path),
      },
    )
    // If there were sessions to read and not one of them could be opened
    // (SQLITE_BUSY, a transient storage error), the empty snapshot is not the
    // truth about the day — it is a failed read. Leave the previous report
    // untouched instead of overwriting it with zeros and "今天没有记录".
    if (snapshot.coverage.candidates > 0 && snapshot.coverage.readOk === 0) {
      throw new Error('could not read any candidate sessions; previous report left unchanged')
    }
    const previous = store.table.get(date)
    // Read Tencent Meeting only when the panel switch is on. Whatever happens
    // here — not installed, not logged in, timeout, bad JSON — the report is
    // still built from the local sessions. `meetingStatus` is what the panel
    // shows in Settings; `meetings` is what the renderer includes if non-empty.
    if (tmeetState.enabled) {
      let result
      try {
        result = await collectMeetings({ subprocess: ctx.get('subprocess') ?? undefined, signal: lifetime.signal, date })
      } catch (error) {
        result = { ok: false, code: 'failed', error: error instanceof Error ? error.message : String(error), meetings: [] }
      }
      const at = Date.now()
      const freshMeetings = Array.isArray(result?.meetings) ? result.meetings : []
      // A transient failure must not erase meetings that a previous successful
      // build already found for this same day. Keep those older meetings and
      // make the failed status visible in Settings instead of pretending the
      // day had no meetings.
      const previousMeetings = Array.isArray(previous?.snapshot?.meetings) ? previous.snapshot.meetings : []
      // A minutes-only failure (quota, timeout, bad JSON) for a meeting that
      // already has a usable saved summary is also transient: keep that older
      // summary instead of replacing it with an empty one. A fresh ok/empty
      // result always wins, and the meeting fields themselves stay fresh.
      const previousById = new Map()
      for (const old of previousMeetings) {
        if (old && typeof old === 'object' && typeof old.id === 'string' && old.id.length > 0) {
          previousById.set(old.id, old)
        }
      }
      const carrySavedSummary = (meeting) => {
        if (meeting?.summaryStatus !== 'unavailable') return meeting
        const old = previousById.get(meeting.id)
        if (
          old &&
          typeof old.summary === 'string' &&
          old.summary.trim().length > 0 &&
          old.summaryStatus !== 'empty'
        ) {
          return { ...meeting, summary: old.summary, summaryStatus: 'ok' }
        }
        return meeting
      }
      const meetings =
        result?.ok === true ? freshMeetings.map(carrySavedSummary) : (previousMeetings.length > 0 ? previousMeetings : freshMeetings)
      const failedCode = typeof result?.code === 'string' && result.code.length > 0 ? result.code : 'failed'
      snapshot.meetings = meetings
      snapshot.meetingStatus = result?.ok === true
        ? { ok: true, code: 'ok', error: '', at, count: meetings.length }
        : { ok: false, code: failedCode, error: meetingErrorText(failedCode), at }
      tmeetState.last = snapshot.meetingStatus
    } else {
      snapshot.meetings = []
      snapshot.meetingStatus = null
    }
    // Hand-written lines are read fresh on every build: they are the person's
    // own words about the day, and re-building must never drop them.
    const entries = entriesOf(store.entries, date)
    // A manual edit survives every rebuild: snapshot and stats stay fresh, the
    // prose stays what the person wrote. Only an explicit reset (or a newly
    // saved edit) replaces it.
    const inheritedManual = typeof previous?.manualMarkdown === 'string' ? previous.manualMarkdown : undefined
    const markdown =
      options.markdown ?? inheritedManual ?? renderMarkdown(snapshot, { entries, repos: categoryRules(), categories: currentCategories() })
    const now = Date.now()
    const record = {
      date,
      from: window.from,
      to: window.to,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      status: 'ready',
      markdown,
      ...(inheritedManual !== undefined ? { manualMarkdown: inheritedManual } : {}),
      renderVersion: RENDER_VERSION,
      snapshot,
      stats: snapshot.stats,
      sources: {
        sessionIds: snapshot.sessions.map((session) => session.id),
        repos: [...new Set(snapshot.commits.map((commit) => commit.repo))],
      },
      pushes: previous?.pushes ?? [],
      entries: hasEntries(entries)
        ? {
            done: entries.done.map((entry) => entry.text),
            doing: entries.doing.map((entry) => entry.text),
            note: entries.note.map((entry) => entry.text),
          }
        : { done: [], doing: [], note: [] },
      repos: snapshot.repos ?? [],
    }
    await store.table.put(date, record)
    // The report belongs in the calendar, not in a folder. Doing it here rather
    // than in each caller means the scheduled run, the catch-up, the tool, the
    // web API and the panel button all land the same day in the same place.
    // A failure is logged and ignored: the report itself is already stored, and
    // no calendar problem is worth losing it over.
    // Only macOS has a calendar this plugin can write into directly. On every
    // other platform an automatic build just stores the report: no warning on
    // each scheduled run about a feature those systems never had.
    if (config.calendarEnabled && process.platform === 'darwin') {
      try {
        const calendar = await putInCalendar(date)
        if (!calendar.ok) logger.warn(`daily-report: could not write ${date} into Calendar: ${calendar.error ?? 'unknown error'}`)
      } catch (error) {
        logger.warn(`daily-report: could not write ${date} into Calendar: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return record
  }

  /**
   * Pull one `## `-level section out of a report's Markdown. The section runs
   * until the next `## ` heading; `### ` sub-headings stay inside it. This is
   * how the table exports read the report's own three sections (要点/进展/风险)
   * instead of re-deriving counts from the snapshot.
   * @param {string} markdown - the report's Markdown.
   * @param {string} heading - the heading text, without the `## ` prefix.
   * @returns {string[]} the section's `- ` bullet items, markdown stripped.
   */
  function sectionItemsOf(markdown, heading) {
    const lines = String(markdown ?? '').split('\n')
    const start = lines.findIndex((line) => line.trim() === `## ${heading}`)
    if (start === -1) return []
    const items = []
    for (let index = start + 1; index < lines.length; index += 1) {
      const line = lines[index]
      if (/^## /.test(line)) break
      const bullet = /^\s*-\s+(.*)$/.exec(line)
      if (bullet) items.push(bullet[1].trim())
    }
    return items
  }

  /**
   * The report's three sections as plain text, ready for a table cell.
   * @param {object} record - a stored report.
   * @returns {{ highlights: string[], progress: { done: string[], doing: string[], todo: string[] }, risks: string[] }}
   */
  function reportSectionsOf(record) {
    const markdown = record.markdown ?? ''
    const progressMarkdown = (() => {
      const lines = markdown.split('\n')
      const start = lines.findIndex((line) => line.trim() === '## 关键进展')
      if (start === -1) return ''
      const collected = []
      for (let index = start + 1; index < lines.length; index += 1) {
        if (/^## /.test(lines[index])) break
        collected.push(lines[index])
      }
      return collected.join('\n')
    })()
    const subItems = (heading) => {
      const lines = progressMarkdown.split('\n')
      const start = lines.findIndex((line) => line.trim() === `### ${heading}`)
      if (start === -1) return []
      const items = []
      for (let index = start + 1; index < lines.length; index += 1) {
        if (/^### /.test(lines[index])) break
        const bullet = /^\s*-\s+(.*)$/.exec(lines[index])
        if (bullet) items.push(bullet[1].trim())
      }
      return items
    }
    return {
      highlights: sectionItemsOf(markdown, '今日要点'),
      progress: { done: subItems('完成'), doing: subItems('在做'), todo: subItems('待办') },
      risks: sectionItemsOf(markdown, '风险点'),
    }
  }

  /**
   * The day's highlights as one human sentence: the first two to three result
   * lines joined with a semicolon. Used by the 历史日报 sheet's summary column.
   * @param {string[]} highlights - the day's 要点 bullets.
   * @returns {string} the summary.
   */
  function highlightSummaryOf(highlights) {
    const items = (Array.isArray(highlights) ? highlights : []).slice(0, 3).map((item) => String(item ?? '').trim()).filter((item) => item.length > 0)
    return items.join('；')
  }

  /**
   * One cell of the structured table exports: the words without Markdown
   * decoration (backticks, `**`), whitespace folded to single spaces.
   * @param {unknown} value - the raw value.
   * @returns {string}
   */
  function plainCell(value) {
    return String(value ?? '')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*\*/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  /** `YYYY-MM-DD HH:MM` for a timestamp, or just the date when there is none. */
  function tableClock(date, time) {
    return Number.isFinite(time) ? `${date} ${localClock(time)}` : String(date ?? '')
  }

  /** The single table schema both CSV and the xlsx 日报 sheet use. */
  const TABLE_COLUMNS = ['分类', '类型', '时间', '来源', '内容']

  /**
   * One day's report as structured rows: 分类 / 类型 / 时间 / 来源 / 内容.
   *
   * Built from the stored snapshot + live entries + current category rules, the
   * same source the Markdown export renders from. Nothing is parsed back out of
   * frozen Markdown, so counts are the real rows (no truncated list is counted
   * as an item) and inline Markdown never reaches a spreadsheet cell.
   * @param {object} record - a stored report.
   * @returns {Array<Array<string>>} rows without the header.
   */
  function reportRowsOf(record) {
    const date = record.date ?? ''
    const snapshot = record.snapshot ?? {}
    const entries = entriesOf(store.entries, date)
    const rules = categoryRules()
    const categories = currentCategories()
    const groups = categoryGroups(snapshot, entries, rules, categories)
    const rows = []
    const push = (category, kind, time, source, content) => {
      const text = plainCell(content)
      if (text.length === 0) return
      rows.push([category, kind, time, source, text])
    }
    // Day-wide sections come from the same fresh render the Markdown export
    // uses, so the table and the prose agree on the day's 要点 and 风险点.
    const sections = reportSectionsOf({ markdown: renderMarkdown(snapshot, { entries, repos: rules, categories }) })
    for (const item of sections.highlights) push('全局', '今日要点', date, '自动', item)
    for (const item of sections.risks) push('全局', '风险点', date, '自动', item)
    for (const category of categories) {
      const group = groups.get(category.key)
      if (group === undefined) continue
      const label = group.label
      for (const entry of group.entriesDone) push(label, '完成', tableClock(date, entry.createdAt), '手写', entry.text)
      for (const todo of group.todosDone) push(label, '完成', date, '待办', todo.content)
      for (const commit of group.commits) {
        push(label, '完成', tableClock(date, commit.time), '提交', `${commit.hash ?? ''} ${commit.subject ?? ''}`)
      }
      for (const entry of group.entriesDoing) push(label, '在做', tableClock(date, entry.createdAt), '手写', entry.text)
      for (const todo of group.todosOpen) {
        push(label, todo.status === 'in_progress' ? '在做' : '待办', date, '待办', todo.content)
      }
      for (const session of group.sessions) {
        const name =
          typeof session.title === 'string' && session.title.trim() !== ''
            ? session.title.trim()
            : String(session.id ?? '').slice(-8)
        const excerpt = Array.isArray(session.excerpts) ? session.excerpts[0] : undefined
        const text =
          typeof excerpt === 'string' && excerpt.trim() !== ''
            ? `${name} — ${excerpt}`
            : `${name}（${Number.isFinite(session.turns) ? session.turns : 0} 轮对话）`
        push(label, '在做', tableClock(date, session.firstActivity), '会话', text)
      }
      for (const meeting of group.meetings) {
        const subject = meeting.subject ?? '线上会议'
        const time = Number.isFinite(meeting.start)
          ? `${date} ${localClock(meeting.start)}–${Number.isFinite(meeting.end) ? localClock(meeting.end) : '—'}`
          : date
        push(label, '会议', time, '腾讯会议', subject)
        if (typeof meeting.summary === 'string' && plainCell(meeting.summary).length > 0) {
          push(label, '会议纪要', time, '腾讯会议', meeting.summary)
        }
      }
      for (const entry of group.entriesNote) push(label, '备注', tableClock(date, entry.createdAt), '手写', entry.text)
    }
    return rows
  }

  /**
   * One day's 历史日报 row: date, highlight summary, and the counts of the
   * 完成 / 在做 / 风险点 rows the structured table actually written carries.
   * @param {object} record - a stored report.
   * @returns {Array<unknown>} the row.
   */
  function historyRowOf(record) {
    const rows = reportRowsOf(record)
    const count = (kind) => rows.filter((row) => row[1] === kind).length
    return [
      record.date ?? '',
      highlightSummaryOf(rows.filter((row) => row[1] === '今日要点').map((row) => row[4])),
      count('完成'),
      count('在做'),
      count('风险点'),
    ]
  }

  /**
   * The 历史日报 header row.
   * @returns {Array<string>} the header.
   */
  function historyHeader() {
    return ['日期', '今日要点（摘要）', '完成', '在做', '风险']
  }

  /**
   * One or more stored reports as a single CSV table: one header row
   * (分类/类型/时间/来源/内容), then the detail rows of every day. The date is
   * part of the 时间 cell, so a range needs no extra column and no second
   * table with a different width. UTF-8 with a BOM, CRLF endings.
   * @param {Array<object>|object} records - the reports to write.
   * @returns {string} the CSV text.
   */
  function reportToCsv(records) {
    const list = Array.isArray(records) ? records : [records]
    const rows = [TABLE_COLUMNS]
    for (const record of list) rows.push(...reportRowsOf(record))
    return toCsv(rows)
  }

  /** Read one stored report. */
  function read(date) {
    return store.table.get(date)
  }

  /** Every stored report, newest first, as metadata only. */
  function list() {
    const rows = []
    for (const [key, value] of store.table.entries()) {
      rows.push({
        date: value.date ?? key,
        status: value.status ?? 'ready',
        updatedAt: value.updatedAt ?? 0,
        stats: value.stats ?? {},
      })
    }
    rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    return rows
  }

  /**
   * Every stored report within an inclusive [from, to] date range, newest
   * first. Used by the range and all-history exports.
   * @param {string} [from] - inclusive start, `YYYY-MM-DD`.
   * @param {string} [to] - inclusive end, `YYYY-MM-DD`.
   * @returns {Array<object>} the records.
   */
  function recordsBetween(from, to) {
    const rows = []
    for (const [, record] of store.table.entries()) {
      const date = record.date ?? ''
      if (from !== undefined && date < from) continue
      if (to !== undefined && date > to) continue
      rows.push(record)
    }
    rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    return rows
  }

  /**
   * Resolve an export range into the records it covers and the file's name
   * stem. `today` is the single `date`; `range` is `{ from, to }`; `all` is the
   * whole history. The leading record is the day the 日报 sheet shows.
   * @param {string} date - the selected day.
   * @param {{ kind?: string, from?: string, to?: string }} [scope] - the range.
   * @returns {{ records: Array<object>, stem: string }}
   */
  function resolveExportScope(date, scope) {
    const kind = scope?.kind ?? 'today'
    if (kind === 'all') {
      const records = recordsBetween()
      if (records.length === 0) throw new Error('no reports to export')
      return { records, stem: '日报-全部' }
    }
    if (kind === 'range') {
      const from = String(scope?.from ?? date)
      const to = String(scope?.to ?? date)
      const records = recordsBetween(from, to)
      if (records.length === 0) throw new Error(`no report between ${from} and ${to}`)
      return { records, stem: `日报-${from}至${to}` }
    }
    const record = read(date)
    if (record === undefined) throw new Error(`no report for ${date}`)
    return { records: [record], stem: `日报-${date}` }
  }

  /**
   * The 日报 sheet's rows: the same structured five-column table as the CSV,
   * one header row then one row per detail. Risk rows carry the danger tint.
   * @param {object} record - the leading day's report.
   * @returns {Array<Array<{ value: unknown, style?: string }>>} the rows.
   */
  function daySheetRowsOf(record) {
    const rows = [TABLE_COLUMNS.map((value) => ({ value, style: 'header' }))]
    for (const cells of reportRowsOf(record)) {
      const style = cells[1] === '风险点' ? 'risk' : undefined
      rows.push(cells.map((value) => ({ value, style })))
    }
    return rows
  }

  /**
   * The 历史日报 sheet's rows: a header, then one row per day.
   * @param {Array<object>} records - the days, newest first.
   * @returns {Array<Array<{ value: unknown, style?: string }>>} the rows.
   */
  function historySheetRowsOf(records) {
    const rows = [historyHeader().map((value) => ({ value, style: 'header' }))]
    records.forEach((record, index) => {
      const [date, summary, done, doing, risks] = historyRowOf(record)
      const band = index % 2 === 0 ? 'band' : undefined
      rows.push([
        { value: date, style: band },
        { value: summary, style: band },
        { value: done, style: done === 0 && band ? 'numBand' : band ? 'numBand' : 'num' },
        { value: doing, style: band ? 'numBand' : 'num' },
        { value: risks, style: band ? 'numBand' : 'num' },
      ])
    })
    return rows
  }

  /**
   * The body current Markdown export writes for one stored report: a manual
   * edit when there is one, otherwise a fresh render of the stored snapshot
   * with the live entries, repos and categories (never the frozen Markdown a
   * report was generated with). `format` is forwarded to renderMarkdown so
   * the docx body has no HTML containers.
   * @param {object} record - a stored report.
   * @param {'md'|'docx'} format - the output format.
   * @returns {string}
   */
  function exportMarkdownOf(record, format) {
    if (typeof record.manualMarkdown === 'string') return record.manualMarkdown
    return renderMarkdown(record.snapshot ?? {}, {
      entries: entriesOf(store.entries, record.date),
      repos: categoryRules(),
      categories: currentCategories(),
      ...(format === 'docx' ? { format: 'docx' } : {}),
    })
  }

  /**
   * Write one report to disk.
   * @param {string} date - the report's day.
   * @param {string} [dir] - destination directory override.
   * @param {'md'|'docx'|'csv'|'xlsx'} [format] - output format; Markdown when omitted.
   * @param {{ kind?: 'today'|'range'|'all', from?: string, to?: string }} [scope] -
   *   the export range; defaults to the single `date`.
   * @returns {Promise<string>} the written path.
   */
  async function exportReport(date, dir, format, scope) {
    const directory = effectiveExportDir(dir)
    const extension = format === 'docx' ? 'docx' : format === 'csv' ? 'csv' : format === 'xlsx' ? 'xlsx' : 'md'
    // Markdown and Word stay single-day: they are the report's own prose, and a
    // range of them is just several files. The table formats carry a range.
    if (extension === 'md' || extension === 'docx') {
      const record = read(date)
      if (record === undefined) throw new Error(`no report for ${date}`)
      const file = join(directory, `日报-${date}.${extension}`)
      await mkdir(dirname(file), { recursive: true })
      const markdown = exportMarkdownOf(record, extension)
      if (extension === 'docx') await writeFile(file, renderDocx(markdown))
      else await writeFile(file, markdown, 'utf8')
      return file
    }
    const { records, stem } = resolveExportScope(date, scope)
    const lead = records[0]
    const file = join(directory, `${stem}.${extension}`)
    await mkdir(dirname(file), { recursive: true })
    if (extension === 'csv') await writeFile(file, reportToCsv(records), 'utf8')
    else {
      const sheets = [{ name: '日报', rows: daySheetRowsOf(lead), widths: [16, 12, 22, 14, 72] }]
      // A single-day export gets only the 日报 sheet; a range or the whole
      // history also gets the 历史日报 table.
      if (records.length > 1) sheets.push({ name: '历史日报', rows: historySheetRowsOf(records), widths: [12, 46, 8, 8, 8] })
      await writeFile(file, renderXlsx(sheets))
    }
    return file
  }

  /**
   * Seed the target table from configuration, once.
   *
   * Configuration is the bootstrap path — a profile written before the sidebar
   * existed, or a deployment that wants the address pinned. Once seeded, the
   * stored records win: the panel can then edit, disable or delete them without
   * a config change undoing the edit on the next restart.
   */
  async function seedTargets() {
    if (store.targets.size > 0) return
    for (const entry of config.pushTargets ?? []) {
      if (typeof entry?.url !== 'string' || entry.url.trim().length === 0) continue
      try {
        const record = normaliseTarget(entry, undefined, currentCategoryKeys())
        await store.targets.put(record.id, record)
      } catch (error) {
        logger.warn(`daily-report: ignoring configured push target: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /** Every stored destination, secrets redacted. */
  function listTargets() {
    return [...store.targets.entries()]
      .map(([, value]) => redactTarget(value))
      .sort((a, b) => a.createdAt - b.createdAt)
  }

  /**
   * Create or update one destination.
   * @param {object} input - `{ id?, kind, url, token?, label?, enabled? }`.
   * @returns {Promise<object>} the redacted record.
   */
  async function saveTarget(input) {
    const previous = typeof input?.id === 'string' ? store.targets.get(input.id) : undefined
    const record = normaliseTarget(input, previous, currentCategoryKeys())
    await store.targets.put(record.id, record)
    return redactTarget(record)
  }

  /**
   * Remove one destination.
   * @param {string} id - record id.
   * @returns {Promise<boolean>} whether a record was removed.
   */
  async function removeTarget(id) {
    if (store.targets.get(id) === undefined) return false
    await store.targets.delete(id)
    return true
  }

  // ------------------------------------------------------------ repositories ---

  /** Every configured directory, with a display label. */
  function listRepos() {
    return [...store.repos.entries()]
      .map(([, record]) => ({ ...record, display: repoLabel(record) }))
      .sort((a, b) => a.createdAt - b.createdAt)
  }

  /**
   * Create or update one directory.
   * @param {object} input - `{ id?, path, label?, enabled? }`.
   * @returns {Promise<object>} the stored record.
   */
  async function saveRepo(input) {
    const previous = typeof input?.id === 'string' ? store.repos.get(input.id) : undefined
    const record = normaliseRepo(input, previous, currentCategoryKeys())
    await store.repos.put(record.id, record)
    // Which life area a directory belongs to decides where every item from it
    // is listed, so a change re-renders the stored snapshots it appears in.
    // Re-rendering is pure string work — no collection, no calendar write.
    if (JSON.stringify(previous?.categories ?? []) !== JSON.stringify(record.categories ?? [])) {
      for (const [date] of [...store.table.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) await reweave(date)
    }
    return { ...record, display: repoLabel(record) }
  }

  /**
   * Remove one directory.
   * @param {string} id - record id.
   * @returns {Promise<boolean>} whether a record was removed.
   */
  async function removeRepo(id) {
    if (store.repos.get(id) === undefined) return false
    await store.repos.delete(id)
    return true
  }

  /**
   * Ask git about every configured directory, for the panel's "did it work" line.
   *
   * Deliberately a probe and not a report: it answers "is this a repository I
   * can read" without collecting a day of commits, so the answer is immediate
   * while the person is still typing the path.
   * @returns {Promise<Array<{ path: string, ok: boolean, reason: string }>>}
   */
  async function checkRepos() {
    const repos = listRepos()
    const subprocess = ctx.get('subprocess')
    if (subprocess === undefined) return repos.map((repo) => ({ path: repo.path, ok: false, reason: 'no-subprocess', count: 0 }))
    const { collectCommitsDetailed } = await import('./lib/git.js')
    const result = await collectCommitsDetailed({ subprocess }, lifetime.signal, repos.map((repo) => repo.path), windowOf())
    // The git collector canonicalises every path through realpath, so a repo
    // added as /var/... (macOS spells it /private/var/...) or through a
    // symlink comes back under a different spelling. Match both sides by
    // their real path and answer under the spelling the person configured.
    const canonical = await Promise.all(repos.map(async (repo) => {
      try { return await realpath(repo.path) } catch { return repo.path }
    }))
    return repos.map((repo, index) => {
      const status = result.repos.find((row) => row.path === canonical[index] || row.path === repo.path)
      return { path: repo.path, ok: status?.ok === true, reason: status?.reason ?? 'unknown', count: status?.ok === true ? (status.count ?? 0) : 0 }
    })
  }

  // ---------------------------------------------------------------- entries ---

  /**
   * One day's hand-written lines, flat and ordered.
   * @param {string} date - `YYYY-MM-DD`.
   * @returns {Array<object>}
   */
  function listEntries(date) {
    const groups = entriesOf(store.entries, date)
    // Records written before categories existed have no field at all; the
    // renderer already counts them as work, so say so here too.
    return [...groups.done, ...groups.doing, ...groups.note].map((entry) => ({ ...entry, category: entry.category ?? 'work' }))
  }

  /**
   * Create or update one hand-written line.
   *
   * The report is re-rendered immediately so the stored Markdown and the panel
   * never disagree about what the day contains.
   * @param {object} input - `{ id?, date, kind?, text }`.
   * @returns {Promise<object>} the stored record.
   */
  async function saveEntry(input) {
    const date = String(input?.date ?? '')
    const key = typeof input?.id === 'string' ? entryKey(date, input.id) : undefined
    const previous = key === undefined ? undefined : store.entries.get(key)
    const record = normaliseEntry({ ...input, date }, previous, currentCategoryKeys())
    await store.entries.put(entryKey(record.date, record.id), record)
    await reweave(record.date)
    return record
  }

  /**
   * Remove one hand-written line.
   * @param {string} date - `YYYY-MM-DD`.
   * @param {string} id - record id.
   * @returns {Promise<boolean>} whether a record was removed.
   */
  async function removeEntry(date, id) {
    const key = entryKey(date, id)
    if (store.entries.get(key) === undefined) return false
    await store.entries.delete(key)
    await reweave(date)
    return true
  }

  /**
   * Re-render a stored report after its entries changed.
   *
   * The snapshot is already on the record, so this is a pure re-render: no
   * session log is read and no git process runs. A day with no report yet is
   * left alone — adding a note before the report exists should not create a
   * half-empty one.
   * @param {string} date - `YYYY-MM-DD`.
   */
  async function reweave(date, { touch = true } = {}) {
    const record = read(date)
    if (record === undefined) return
    // A manually edited body is never re-rendered by category, entry or
    // version refreshes; only reset (or an explicit new save) changes it.
    if (typeof record.manualMarkdown === 'string') return record
    const markdown = renderMarkdown(record.snapshot ?? {}, {
      entries: entriesOf(store.entries, date),
      repos: categoryRules(),
      categories: currentCategories(),
    })
    await store.table.put(date, { ...record, markdown, renderVersion: RENDER_VERSION, updatedAt: touch ? Date.now() : record.updatedAt })
  }

  /** A strictly increasing timestamp, even for two writes in one millisecond. */
  function nextUpdatedAt(record) {
    return Math.max(Date.now(), (Number.isFinite(record?.updatedAt) ? record.updatedAt : 0) + 1)
  }

  /**
   * Store a user-edited body. Both `markdown` (what every reader and export
   * uses) and `manualMarkdown` (the marker that keeps rebuilds/reweaves away
   * from the prose) carry the same normalized text; snapshot, stats, sources
   * and renderVersion are left exactly as built.
   * @param {string} date - an existing report's day.
   * @param {string} markdown - validated, LF-normalized text.
   * @returns {Promise<object>} the full stored record.
   */
  async function saveReportEdit(date, markdown) {
    const record = read(date)
    if (record === undefined) throw new Error(`no report for ${date}`)
    const updated = { ...record, markdown, manualMarkdown: markdown, updatedAt: nextUpdatedAt(record) }
    await store.table.put(date, updated)
    return updated
  }

  /**
   * Drop the manual body and render the report again from what is stored
   * now: the snapshot, live hand-written entries and current categories.
   * @param {string} date - an existing report's day.
   * @returns {Promise<object>} the re-rendered record without `manualMarkdown`.
   */
  async function resetReportEdit(date) {
    const record = read(date)
    if (record === undefined) throw new Error(`no report for ${date}`)
    const markdown = renderMarkdown(record.snapshot ?? {}, {
      entries: entriesOf(store.entries, date),
      repos: categoryRules(),
      categories: currentCategories(),
    })
    const updated = { ...record, markdown, renderVersion: RENDER_VERSION, updatedAt: nextUpdatedAt(record) }
    delete updated.manualMarkdown
    await store.table.put(date, updated)
    return updated
  }

  /**
   * Re-render reports written by an older renderer. Their snapshots are
   * already stored, so this reads no logs and runs no git command; the
   * original `updatedAt` is kept because the report's content did not change,
   * only the way it is written down.
   */
  async function refreshStaleReports() {
    for (const [date, record] of [...store.table.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (record.renderVersion === RENDER_VERSION) continue
      await reweave(date, { touch: false })
    }
  }

  // -------------------------------------------------- category management ---

  /** Whether any stored entry, directory, target or the calendar scope still names a key. */
  function categoryInUse(key) {
    for (const [, entry] of store.entries.entries()) if (entry?.category === key) return true
    for (const [, repo] of store.repos.entries()) if (Array.isArray(repo?.categories) && repo.categories.includes(key)) return true
    for (const [, target] of store.targets.entries()) if (Array.isArray(target?.categories) && target.categories.includes(key)) return true
    return currentCalendarCategories().includes(key)
  }

  /** Re-render every stored report with the current category definitions. */
  async function reweaveAll() {
    for (const date of [...store.table.entries()].map(([date]) => date).sort()) await reweave(date)
  }

  /**
   * Apply one category configuration change and persist it. Adding, renaming
   * or removing a category re-renders every stored report (a label, a newly
   * added empty summary line, or a removed section); changing the calendar
   * scope only persists a preference.
   * @param {object} body - `{ op: 'add' | 'rename' | 'remove' | 'calendar-scope', ... }`.
   * @throws {CategoryError} when the change is refused.
   */
  async function applyCategoriesOp(body) {
    const op = body?.op
    const current = currentCategories()
    if (op === 'add') {
      const next = addCategory(current, body.label)
      await store.preferences.put(PREF_CATEGORIES, { value: next })
      await reweaveAll()
      return
    }
    if (op === 'rename') {
      const next = renameCategory(current, body.key, body.label)
      await store.preferences.put(PREF_CATEGORIES, { value: next })
      await reweaveAll()
      return
    }
    if (op === 'remove') {
      const next = removeCategory(current, body.key)
      if (categoryInUse(body.key)) throw new CategoryError('category-in-use', `category "${body.key}" is still in use`)
      await store.preferences.put(PREF_CATEGORIES, { value: next })
      await reweaveAll()
      return
    }
    if (op === 'calendar-scope') {
      if (!Array.isArray(body.categories)) {
        throw new CategoryError('invalid-categories', 'categories must be an array of category keys')
      }
      const allowed = categoryKeys(current)
      const chosen = []
      for (const key of body.categories) {
        if (typeof key !== 'string' || !allowed.includes(key)) {
          throw new CategoryError('unknown-category', `unknown category "${String(key)}"`)
        }
        if (!chosen.includes(key)) chosen.push(key)
      }
      const ordered = allowed.filter((key) => chosen.includes(key))
      await store.preferences.put(PREF_CALENDAR_CATEGORIES, { value: ordered })
      return
    }
    throw new CategoryError('bad-request', 'op must be "add", "rename", "remove" or "calendar-scope"')
  }

  // --------------------------------------------------------------- calendar ---

  /**
   * The record the calendar sees: the whole report, or the scope-limited view.
   *
   * Both branches rebuild from the live entry table through `scopedView`.
   * The stored record's `entries` snapshot predates hand-written edits since
   * the last build (reweave only refreshes the markdown), so returning it
   * as-is would put stale lines in the event description.
   */
  function calendarRecord(record) {
    const all = currentCategories()
    const stored = store.preferences.get(PREF_CALENDAR_CATEGORIES)?.value
    if (!Array.isArray(stored) || stored.length === 0) return scopedView(record, all)
    const scope = currentCalendarCategories()
    return scopedView(record, all.filter((category) => scope.includes(category.key)))
  }

  /**
   * Write one report as an `.ics` file, for readers other than Calendar.app.
   * @param {string} date - the report's day.
   * @param {string} [dir] - destination directory override.
   * @returns {Promise<string>} the written path.
   */
  async function exportCalendar(date, dir) {
    const record = read(date)
    if (record === undefined) throw new Error(`no report for ${date}`)
    const directory = effectiveExportDir(dir)
    const file = join(directory, `日报-${date}.ics`)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, renderIcs(calendarRecord(record), { prefix: config.calendarName, calendarName: config.calendarName }), 'utf8')
    return file
  }

  /**
   * Write one report into Calendar.app as an all-day event.
   *
   * The `.ics` export alone was the whole feature once, and it did not work: a
   * file on disk is not an event until someone double-clicks it, and nobody
   * does that every morning. This writes the event itself.
   *
   * @param {string} date - the report's day.
   * @returns {Promise<{ ok: boolean, action?: string, error?: string }>}
   */
  async function putInCalendar(date) {
    const record = read(date)
    if (record === undefined) throw new Error(`no report for ${date}`)
    const visible = calendarRecord(record)
    return writeCalendarEvent(ctx.get('subprocess') ?? undefined, visible, {
      calendarName: config.calendarName,
      prefix: config.calendarName,
      summary: summaryOf(visible, config.calendarName),
      description: descriptionOf(visible),
      signal: lifetime.signal,
    })
  }

  /**
   * Hand an exported `.ics` to the system's default application.
   *
   * Windows: `cmd.exe /d /c start "" <basename>` with the working directory set
   * to the file's folder. `cmd` treats `& | < > ^ %` as metacharacters and
   * Node does not quote arguments without spaces, so the full path (which
   * contains the user-chosen export folder) never reaches `cmd`: only the
   * basename the plugin itself generated (`日报-<YYYY-MM-DD>.ics`), resolved
   * against the spawn's cwd. Other non-macOS systems use `xdg-open` with the
   * full path as a single argv element (no shell involved).
   *
   * The spawn goes through the host's subprocess capability like every other
   * external command. Whether the file opened is reported, never required:
   * the export already succeeded on disk. Failures (no subprocess capability,
   * spawn refused, non-zero exit, timeout) all come back as `false`.
   * @param {string} file - absolute path of the written `.ics`.
   * @returns {Promise<boolean>} whether the opener reported success.
   */
  async function openCalendarFile(file) {
    const subprocess = ctx.get('subprocess') ?? undefined
    if (subprocess === undefined || subprocess === null) return false
    const argv = process.platform === 'win32'
      ? ['cmd.exe', '/d', '/c', 'start', '', basename(file)]
      : ['xdg-open', file]
    try {
      const handle = subprocess.spawn({
        argv,
        cwd: dirname(file),
        stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
        graceMs: 5000,
        signal: lifetime.signal,
      })
      const outcome = await Promise.resolve(handle?.done).catch(() => ({ exitCode: null }))
      return outcome?.exitCode === 0
    } catch {
      return false
    }
  }

  /**
   * Put one report into the calendar, and leave an `.ics` beside it.
   *
   * macOS: the event is written into Calendar.app through `osascript`, with
   * the `.ics` left next to it for other readers. Everywhere else: the `.ics`
   * *is* the result, and the default calendar application is asked to open
   * it. A system that refuses to open the file still has a successful export,
   * so the result is `{ ok: true, mode: 'ics', opened }` rather than an error.
   *
   * @param {string} date - the report's day.
   * @param {string} [dir] - destination directory override for the `.ics`.
   * @returns {Promise<{ file: string, calendar: { ok: boolean, action?: string, error?: string, mode?: 'ics', opened?: boolean } }>}
   */
  async function syncCalendar(date, dir) {
    const file = await exportCalendar(date, dir)
    if (process.platform !== 'darwin') {
      const opened = await openCalendarFile(file)
      return { file, calendar: { ok: true, mode: 'ics', opened } }
    }
    const calendar = await putInCalendar(date)
    if (!calendar.ok) {
      logger.warn(`daily-report: could not write ${date} into Calendar: ${calendar.error ?? 'unknown error'}`)
    }
    return { file, calendar }
  }

  /** Deliver one report to every enabled destination. */
  async function push(date) {
    const record = read(date)
    if (record === undefined) throw new Error(`no report for ${date}`)
    const results = []
    for (const [, target] of store.targets.entries()) {
      if (target.enabled === false) continue
      if (!PUSH_KINDS.includes(target.kind)) continue
      const rawScope = Array.isArray(target.categories) ? target.categories : []
      let report = record
      if (rawScope.length > 0) {
        const scope = normaliseCalendarCategories(rawScope, currentCategories())
        const view = scopedView(record, currentCategories().filter((category) => scope.includes(category.key)))
        // The webhook body carries `stats`; a total for the whole day would
        // reveal the categories that are out of scope, so a scoped push sends
        // no totals at all, only the scoped markdown.
        report = { ...view, stats: undefined }
      }
      const outcome = await pushTo(target, report, lifetime.signal)
      results.push({ target: labelOf(target), ok: outcome.ok, at: Date.now(), error: outcome.error ?? '' })
    }
    if (results.length > 0) {
      const updated = { ...record, pushes: [...(record.pushes ?? []), ...results], updatedAt: Date.now() }
      await store.table.put(date, updated)
    }
    return results
  }

  /** The service the tool, the command and the Web API all share. */
  const service = {
    build,
    read,
    list,
    exportReport,
    exportCalendar,
    putInCalendar,
    syncCalendar,
    push,
    listTargets,
    saveTarget,
    removeTarget,
    listRepos,
    saveRepo,
    removeRepo,
    checkRepos,
    listEntries,
    saveEntry,
    removeEntry,
    config,
  }
  ctx.provide('dailyReport', service)

  await seedTargets()
  await refreshStaleReports()

  // ---------------------------------------------------------------- tools ---
  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(
      () =>
        toolCtx.tools.register(
          defineTool({
            name: 'daily_report',
            description:
              'Read or build the DSH daily report: a day of work folded from session logs, file changes, git commits and todos. ' +
              'Actions: "build" collects and stores the report for a date (default yesterday), "read" returns the stored Markdown, ' +
              '"list" lists stored dates, "export" writes the report into a directory as Markdown, Word, CSV or Excel, "export-ics" puts the ' +
              'report into Calendar.app as an all-day event and leaves an .ics beside it, "push" delivers it to every enabled push target, "targets" lists them, "add-target" ' +
              'and "remove-target" manage them, "repos"/"add-repo"/"remove-repo" manage the directories git history is read from, and ' +
              '"entries"/"add-entry"/"remove-entry" manage lines the user dictated by hand. ' +
              'Always prefer "build" over writing a report by hand: its numbers come from the session logs.',
            parameters: {
              action: {
                type: 'string',
                required: true,
                enum: [
                  'build',
                  'read',
                  'list',
                  'export',
                  'export-ics',
                  'push',
                  'targets',
                  'add-target',
                  'remove-target',
                  'repos',
                  'add-repo',
                  'remove-repo',
                  'entries',
                  'add-entry',
                  'remove-entry',
                ],
                description: 'What to do.',
              },
              date: {
                type: 'string',
                description: 'Target day as YYYY-MM-DD. Defaults to yesterday for "build" and "export-ics", today for the rest.',
              },
              dir: {
                type: 'string',
                description: 'For "export": destination directory. Absolute, or relative to the home directory.',
              },
              format: {
                type: 'string',
                enum: ['md', 'docx', 'csv', 'xlsx'],
                description: 'For "export": output format. Defaults to "md".',
              },
              range: {
                type: 'string',
                enum: ['today', 'all'],
                description: 'For "export" (csv/xlsx): "today" (default) exports the one day; "all" exports the whole history. A custom from/to range is panel-only.',
              },
              from: {
                type: 'string',
                description: 'For "export": range start as YYYY-MM-DD (with "to"), for a custom range.',
              },
              to: {
                type: 'string',
                description: 'For "export": range end as YYYY-MM-DD (with "from"), for a custom range.',
              },
              url: {
                type: 'string',
                description: 'For "add-target": the webhook address the report is POSTed to.',
              },
              kind: {
                type: 'string',
                enum: ['webhook', 'wecom', 'feishu'],
                description: 'For "add-target": the body shape the destination expects. Defaults to "webhook".',
              },
              target: {
                type: 'string',
                description: 'For "remove-target": the id of the destination to delete.',
              },
              path: {
                type: 'string',
                description: 'For "add-repo": the directory to read git history from. "~" expands to the home directory.',
              },
              text: {
                type: 'string',
                description: 'For "add-entry": one hand-written line for the report, in the user\'s own words.',
              },
              entryKind: {
                type: 'string',
                enum: ['done', 'doing', 'note'],
                description: 'For "add-entry": which section the line belongs to. Defaults to "done".',
              },
              entry: {
                type: 'string',
                description: 'For "remove-entry": the id of the line to delete.',
              },
              categories: {
                type: 'array',
                items: { type: 'string' },
                description: 'For "add-repo" and "add-target": category keys from the current category list (GET /daily-report/api/categories). A directory may be in several at once; an empty list goes back to guessing from the path. A target with an empty list receives the whole report; a non-empty list only receives those categories.',
              },
              category: {
                type: 'string',
                description: 'For "add-entry": which life area the hand-written line belongs to. Defaults to "work"; any key from the current category list is accepted.',
              },
            },
            output: {
              schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  ok: { type: 'boolean' },
                  action: { type: 'string' },
                  date: { type: 'string' },
                  message: { type: 'string' },
                  markdown: { type: 'string' },
                  file: { type: 'string' },
                  error: { type: 'string' },
                  calendar: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      ok: { type: 'boolean' },
                      action: { type: 'string' },
                      error: { type: 'string' },
                      mode: { type: 'string' },
                      opened: { type: 'boolean' },
                    },
                  },
                  reports: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        date: { type: 'string' },
                        status: { type: 'string' },
                        sessions: { type: 'number' },
                        filesChanged: { type: 'number' },
                        commits: { type: 'number' },
                      },
                    },
                  },
                  targets: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        id: { type: 'string' },
                        kind: { type: 'string' },
                        label: { type: 'string' },
                        url: { type: 'string' },
                        token: { type: 'string' },
                        enabled: { type: 'boolean' },
                        categories: { type: 'array', items: { type: 'string' } },
                        createdAt: { type: 'number' },
                        updatedAt: { type: 'number' },
                      },
                    },
                  },
                  repos: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        id: { type: 'string' },
                        path: { type: 'string' },
                        label: { type: 'string' },
                        display: { type: 'string' },
                        categories: { type: 'array', items: { type: 'string' } },
                        enabled: { type: 'boolean' },
                        createdAt: { type: 'number' },
                        updatedAt: { type: 'number' },
                      },
                    },
                  },
                  entries: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        id: { type: 'string' },
                        date: { type: 'string' },
                        kind: { type: 'string' },
                        category: { type: 'string' },
                        text: { type: 'string' },
                        done: { type: 'boolean' },
                        createdAt: { type: 'number' },
                        updatedAt: { type: 'number' },
                      },
                    },
                  },
                },
              },
              render: (_args, value) => [{ type: 'text', text: value.message ?? '' }],
            },
            async execute(args) {
              const action = args.action
              const date = typeof args.date === 'string' && args.date.length > 0 ? args.date : defaultDateFor(action)
              try {
                if (action === 'build') {
                  const record = await build(date)
                  return {
                    ok: true,
                    action,
                    date,
                    markdown: record.markdown,
                    message: `已生成 ${date} 的日报:${record.stats.sessions} 个会话、${record.stats.turns} 轮对话、${record.stats.filesChanged} 个文件、${record.stats.commits} 次提交。`,
                  }
                }
                if (action === 'read') {
                  const record = read(date)
                  if (record === undefined) return { ok: false, action, date, error: `没有 ${date} 的日报`, message: `没有 ${date} 的日报,请先 build。` }
                  return { ok: true, action, date, markdown: record.markdown, message: record.markdown }
                }
                if (action === 'list') {
                  const rows = list()
                  return {
                    ok: true,
                    action,
                    reports: rows.map((row) => ({
                      date: row.date,
                      status: row.status,
                      sessions: row.stats?.sessions ?? 0,
                      filesChanged: row.stats?.filesChanged ?? 0,
                      commits: row.stats?.commits ?? 0,
                    })),
                    message: rows.length === 0 ? '还没有任何日报。' : rows.map((row) => `${row.date} · ${row.stats?.sessions ?? 0} 个会话`).join('\n'),
                  }
                }
                if (action === 'export') {
                  const scope = args.from || args.to
                    ? { kind: 'range', from: args.from, to: args.to }
                    : args.range === 'all'
                      ? { kind: 'all' }
                      : { kind: 'today' }
                  const file = await exportReport(date, args.dir, args.format, scope)
                  return { ok: true, action, date, file, message: `已导出到 ${file}` }
                }
                if (action === 'export-ics') {
                  const { file, calendar } = await syncCalendar(date, args.dir)
                  const where = calendar.ok
                    ? calendar.mode === 'ics'
                      ? calendar.opened === true
                        ? '已导出 .ics 并交给默认应用打开'
                        : '已导出 .ics(未能自动打开,可手动双击导入)'
                      : calendar.action === 'updated'
                        ? `已更新日历事件(${config.calendarName})`
                        : `已写入日历(${config.calendarName})`
                    : `日历未写入:${calendar.error ?? '未知原因'}`
                  return { ok: calendar.ok, action, date, file, calendar, message: `${where},文件已导出到 ${file}` }
                }
                if (action === 'repos') {
                  const rows = listRepos()
                  return {
                    ok: true,
                    action,
                    repos: rows,
                    message:
                      rows.length === 0
                        ? '还没有配置 git 目录。用 add-repo 指定一个目录。'
                        : rows.map((row) => `${row.enabled ? '' : '(停用) '}${row.display}${row.categories?.length > 0 ? ` · ${row.categories.join('+')}` : ''} · ${row.path}`).join('\n'),
                  }
                }
                if (action === 'add-repo') {
                  // A path already on the list is edited rather than duplicated:
                  // calling add-repo with categories is how an existing
                  // directory moves from one life area to another.
                  const wanted = expandPath(args.path)
                  const existing = listRepos().find((repo) => repo.path === wanted)
                  const chosen = args.categories ?? (args.category === undefined ? undefined : [args.category])
                  const saved = await saveRepo({ id: existing?.id, path: args.path, categories: chosen })
                  return {
                    ok: true,
                    action,
                    repos: listRepos(),
                    message: `${existing === undefined ? '已添加 git 目录' : '已更新 git 目录'}:${saved.display}${saved.categories?.length > 0 ? ` · ${saved.categories.join('+')}` : ''}`,
                  }
                }
                if (action === 'remove-repo') {
                  const removed = await removeRepo(String(args.target ?? ''))
                  return {
                    ok: removed,
                    action,
                    repos: listRepos(),
                    message: removed ? '已删除该 git 目录。' : `没有 id 为 "${args.target ?? ''}" 的 git 目录。`,
                  }
                }
                if (action === 'entries') {
                  const rows = listEntries(date)
                  return {
                    ok: true,
                    action,
                    date,
                    entries: rows,
                    message: rows.length === 0 ? `${date} 还没有手动录入的内容。` : rows.map((row) => `[${row.kind} · ${row.category ?? 'work'}] ${row.text}`).join('\n'),
                  }
                }
                if (action === 'add-entry') {
                  const text = String(args.text ?? '').trim()
                  if (text.length === 0) return { ok: false, action, date, error: 'text is empty', message: '手动录入的内容不能为空。' }
                  const saved = await saveEntry({ date, kind: args.entryKind, text, category: args.category })
                  return { ok: true, action, date, entries: listEntries(date), message: `已录入到 ${date} 的日报:${saved.text}` }
                }
                if (action === 'remove-entry') {
                  const removed = await removeEntry(date, String(args.entry ?? ''))
                  return {
                    ok: removed,
                    action,
                    date,
                    entries: listEntries(date),
                    message: removed ? '已删除该条录入。' : `没有 id 为 "${args.entry ?? ''}" 的录入。`,
                  }
                }
                if (action === 'targets') {
                  const rows = listTargets()
                  return {
                    ok: true,
                    action,
                    targets: rows,
                    message:
                      rows.length === 0
                        ? '还没有配置推送目标。'
                        : rows
                            .map((row) => `${row.enabled ? '' : '(停用) '}${row.label} · ${row.kind} · ${row.url}`)
                            .join('\n'),
                  }
                }
                if (action === 'add-target') {
                  const saved = await saveTarget({ kind: args.kind, url: args.url, categories: args.categories })
                  return { ok: true, action, targets: [saved], message: `已添加推送目标:${saved.label}(${saved.kind})` }
                }
                if (action === 'remove-target') {
                  const removed = await removeTarget(String(args.target ?? ''))
                  return {
                    ok: removed,
                    action,
                    targets: listTargets(),
                    message: removed ? '已删除该推送目标。' : `没有 id 为 "${args.target ?? ''}" 的推送目标。`,
                  }
                }
                const results = await push(date)
                const failed = results.filter((result) => !result.ok)
                return {
                  ok: failed.length === 0,
                  action,
                  date,
                  message:
                    results.length === 0
                      ? '没有启用中的推送目标。'
                      : results.map((result) => `${result.target}: ${result.ok ? '成功' : `失败(${result.error})`}`).join('\n'),
                }
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error)
                return { ok: false, action, date, error: message, message: `日报操作失败:${message}` }
              }
            },
          }),
        ),
      'daily-report: tool',
    )
  })

  /** The date an action defaults to. */
  function defaultDateFor(action) {
    const today = windowOf()
    if (action === 'build' || action === 'export-ics') return shiftDate(today.date, -1)
    return today.date
  }

  // -------------------------------------------------------------- command ---
  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.effect(
      () =>
        commandCtx.commands.register({
          name: 'daily',
          description: '生成或查看当日/指定日期的日报',
          input: { hint: '[YYYY-MM-DD]' },
          async handler({ rawInput }) {
            const input = String(rawInput ?? '').trim()
            const date = input.length > 0 ? input : shiftDate(localDateKey(Date.now()), -1)
            try {
              const record = await build(date)
              return {
                kind: 'success',
                text: `已生成 ${date} 的日报。\n\n${record.markdown}`,
              }
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error)
              return { kind: 'error', text: `生成 ${date} 的日报失败:${message}` }
            }
          },
        }),
      'daily-report: command',
    )
  })

  // ---------------------------------------------------------- daily runner ---
  //
  // The Host builds and delivers the report itself. No conversation is opened
  // and no model is asked to call a tool: a scheduled agent turn would do
  // nothing whenever the model is unreachable, and the report is bookkeeping,
  // not something that needs to be written by one.
  // The runner only fires while the app is open. A machine that was asleep at
  // the scheduled minute would otherwise never get that day's report, so the
  // startup path fills in today's report once today's scheduled minute has
  // already passed and that report is still missing. Before the minute the
  // runner itself will build today's report, so the catch-up must not start
  // early; a report already present (or one the runner just started building)
  // is left untouched.
  ctx.effect(() => {
    let disposed = false
    const timer = setTimeout(() => {
      if (disposed) return
      void (async () => {
        const now = Date.now()
        const today = localDateKey(now)
        const date = catchUpDate({
          now,
          time: scheduleState.time,
          enabled: scheduleState.enabled,
          hasReport: read(today) !== undefined || lastDailyRunDate === today,
        })
        if (date === null) return
        try {
          const record = await build(date)
          if (!config.pushEnabled) return
          await push(date)
          logger.info?.(`daily-report: caught up ${date} (${record.stats.sessions} sessions)`)
        } catch (error) {
          logger.warn(`daily-report: could not catch up ${date}: ${error instanceof Error ? error.message : String(error)}`)
        }
      })()
    }, CATCH_UP_DELAY_MS)
    if (typeof timer?.unref === 'function') timer.unref()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, 'daily-report: catch up')

  ctx.effect(() => {
    rearmDailyRunner()
    return () => {
      if (stopDailyRunner) {
        try { stopDailyRunner() } catch { /* already stopped */ }
        stopDailyRunner = null
      }
    }
  }, 'daily-report: daily runner')

  // -------------------------------------------------- legacy task cleanup ---
  //
  // Earlier versions created an agent-delivered schedule under this title. It
  // would now fire an agent turn that duplicates the Host runner, so any task
  // carrying that title is deleted once.
  ctx.inject(['schedule'], (scheduleCtx) => {
    scheduleCtx.effect(() => {
      let disposed = false
      const clean = async () => {
        try {
          const page = await scheduleCtx.schedule.list({ limit: 200 })
          for (const task of page?.items ?? []) {
            if (disposed) return
            if (task.title !== LEGACY_SCHEDULE_TITLE) continue
            await scheduleCtx.schedule.edit({ id: task.id, action: 'delete' })
            logger.info?.(`daily-report: removed the legacy agent-delivered task "${task.title}"`)
          }
        } catch (error) {
          logger.warn(`daily-report: could not clean up the legacy schedule: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      void clean()
      return () => {
        disposed = true
      }
    }, 'daily-report: legacy schedule')
  })

  // ------------------------------------------------------------- web API ----
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'prefix',
          path: '/daily-report/api',
          handler: async (req, res) => {
            const rejection = webCtx.get('connection')?.requestRejection?.(req)
            if (rejection !== undefined && rejection !== null) {
              sendJson(res, 403, { ok: false, error: 'forbidden' })
              return
            }
            const url = new URL(req.url ?? '/', 'http://dsh.internal')
            const method = url.pathname.slice('/daily-report/api'.length).replace(/^\//, '')
            try {
              if (method === 'list' && req.method === 'GET') {
                sendJson(res, 200, { ok: true, reports: list() })
                return
              }
              if (method === 'config' && req.method === 'GET') {
                // The panel has to be able to say when the next report is due.
                // A reader who does not know there is a timer behind the panel
                // has no way to tell "not built yet" from "will never be built",
                // so the schedule travels with the panel.
                sendJson(res, 200, {
                  ok: true,
                  config: publicConfig(),
                })
                return
              }
              if (method === 'storage' && req.method === 'GET') {
                // Read-only visibility into the local store: where the file is,
                // how large it is and how many rows each table holds. Never
                // sends record contents (targets can carry webhook tokens).
                const current = currentDataDir()
                const dbPath = current.dbPath
                let exists = false
                let sizeBytes = 0
                let walBytes = 0
                try {
                  const info = statSync(dbPath)
                  exists = info.isFile()
                  sizeBytes = exists ? info.size : 0
                } catch {
                  // The SQLite file is not created yet (legacy JSON store).
                }
                if (exists) {
                  try { walBytes = statSync(`${dbPath}-wal`).size } catch { /* no WAL file */ }
                }
                sendJson(res, 200, {
                  ok: true,
                  storage: {
                    dbPath,
                    dataDir: current.dataDir,
                    dataDirCustom: current.dataDirCustom,
                    dataDirIsDefault: current.dataDirIsDefault,
                    defaultDataDir: current.defaultDataDir,
                    dataDirEditable: current.dataDirEditable,
                    envOverride: current.envOverride,
                    exists,
                    sizeBytes,
                    walBytes,
                    exportDir: effectiveExportDir(),
                    exportDirIsDefault: publicConfig().exportDirIsDefault,
                    counts: {
                      reports: store.table.size,
                      entries: store.entries.size,
                      repos: store.repos.size,
                      targets: store.targets.size,
                      schedule: store.schedule.size,
                      tmeet: store.tmeet?.size ?? 0,
                      preferences: store.preferences.size,
                    },
                  },
                })
                return
              }
              if (method === 'export-dir' && req.method === 'POST') {
                if (!isJsonContentType(req)) {
                  sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
                  return
                }
                if (!sameOriginRequest(req)) {
                  sendJson(res, 403, { ok: false, error: 'forbidden' })
                  return
                }
                const body = await readJsonObject(req)
                if (body === null || typeof body.dir !== 'string') {
                  sendJson(res, 400, { ok: false, code: 'invalid-export-dir', error: 'dir must be a folder path string' })
                  return
                }
                const dir = body.dir.trim()
                if (dir.length > 1024 || dir.includes('\0')) {
                  sendJson(res, 400, { ok: false, code: 'invalid-export-dir', error: 'dir must be a valid folder path' })
                  return
                }
                // An empty path restores the default: remove the saved row so
                // the static config (default Downloads) is used again.
                if (dir.length === 0) await store.preferences.delete(PREF_EXPORT_DIR)
                else {
                  // A saved folder must already exist: exports write into it, so
                  // a typo would make the exported file vanish with no warning.
                  // The check resolves the path exactly like exportDirOf does
                  // for exports (~ expansion, then relative-to-home), and a
                  // path that exists but is not a directory is refused too.
                  const target = exportDirOf(config, null, dir)
                  let isDir = false
                  try {
                    isDir = statSync(target).isDirectory()
                  } catch {
                    // Missing, or unreadable metadata: either way the export
                    // folder is not usable, so treat it as missing.
                  }
                  if (!isDir) {
                    sendJson(res, 400, { ok: false, code: 'export-dir-missing', error: 'export dir folder does not exist' })
                    return
                  }
                  await store.preferences.put(PREF_EXPORT_DIR, { value: dir })
                }
                sendJson(res, 200, { ok: true, config: publicConfig() })
                return
              }
              if (method === 'data-dir' && req.method === 'POST') {
                // Move the SQLite database to a folder the user picks. The
                // request only ever moves the plugin's own seven tables: the
                // new file is built and verified beside the target, renamed
                // into place, and the new folder's config is saved. The old
                // file keeps serving this process until the host restarts
                // the plugin with the new config; the cleanup marker in the
                // new folder removes it on that next start.
                if (!isJsonContentType(req)) {
                  sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
                  return
                }
                if (!sameOriginRequest(req)) {
                  sendJson(res, 403, { ok: false, error: 'forbidden' })
                  return
                }
                const body = await readJsonObject(req)
                const input = validateDataDirInput(body?.dir)
                if (!input.ok) {
                  sendJson(res, 400, { ok: false, code: 'invalid-data-dir', error: input.error })
                  return
                }
                // Recompute at request time: DSH_DAILY_REPORT_DB may have been
                // changed since apply (tests do this). While it is set it owns
                // the location: the setting is read-only and no migration may
                // run behind it.
                const before = currentDataDir()
                if (before.envOverride) {
                  sendJson(res, 409, {
                    ok: false,
                    code: 'data-dir-env-override',
                    error: 'DSH_DAILY_REPORT_DB overrides the data directory',
                  })
                  return
                }
                const restoreDefault = input.dir.length === 0
                const targetDir = restoreDefault ? before.defaultDataDir : expandDataDir(input.dir)
                const targetDb = join(targetDir, DB_FILENAME)
                const nextValue = restoreDefault ? '' : input.dir
                const from = before.dataDir
                // Same effective folder: nothing to copy and nothing to save,
                // even when the request spells the path differently.
                if (sameDirectory(targetDir, from)) {
                  sendJson(res, 200, {
                    ok: true,
                    migrated: false,
                    from,
                    to: targetDir,
                    dbPath: targetDb,
                    dataDir: targetDir,
                  })
                  return
                }
                // An existing database in the target folder is someone else's
                // data (or a previous install's): never overwrite it. A bare
                // `-wal`/`-shm`/`-journal` is just as dangerous: opening a
                // fresh DB there would replay that old journal over the copy.
                const existingTargetFiles = targetDatabaseFiles(targetDb).filter((file) => existsSync(file))
                if (existingTargetFiles.includes(targetDb)) {
                  sendJson(res, 409, {
                    ok: false,
                    code: 'data-dir-target-exists',
                    error: 'the target data directory already contains daily_report.db',
                  })
                  return
                }
                if (existingTargetFiles.length > 0) {
                  sendJson(res, 409, {
                    ok: false,
                    code: 'data-dir-target-sidecars',
                    error: `the target data directory already contains SQLite sidecar file(s): ${existingTargetFiles.join(', ')}`,
                  })
                  return
                }
                // Saving goes through the host's config editor; without it
                // the move cannot be committed, so refuse before copying.
                const entry = ctx.fiber?.entry
                const editor = ctx.get?.('configEditor')
                if (entry === undefined || entry === null || editor === undefined || editor === null || typeof editor.edit !== 'function') {
                  sendJson(res, 409, {
                    ok: false,
                    code: 'data-dir-unavailable',
                    error: 'configuration cannot be saved in this profile',
                  })
                  return
                }
                try {
                  mkdirSync(targetDir, { recursive: true })
                } catch (error) {
                  sendJson(res, 400, {
                    ok: false,
                    code: 'data-dir-unusable',
                    error: `data directory cannot be created: ${error instanceof Error ? error.message : String(error)}`,
                  })
                  return
                }
                const migrationSource = {
                  reports: store.table,
                  targets: store.targets,
                  repos: store.repos,
                  entries: store.entries,
                  schedule: store.schedule,
                  tmeet: store.tmeet,
                  preferences: store.preferences,
                }
                try {
                  migrateStoreTo(migrationSource, targetDb, dailyReportDomain.tables)
                } catch (error) {
                  const detail = error instanceof Error ? error.message : String(error)
                  const stage = typeof error?.stage === 'string' && error.stage.length > 0 ? error.stage : 'migrate'
                  // migrateStoreTo only removes its own temporary files. Do
                  // NOT call removeDatabaseFiles here: if the target acquired
                  // a sidecar meanwhile, deleting it would destroy data this
                  // request never owned.
                  logger.warn?.(`daily-report: data directory migration failed at stage ${stage}: ${detail}`)
                  sendJson(res, 500, {
                    ok: false,
                    code: 'data-dir-migration-failed',
                    stage,
                    detail,
                    error: `data could not be migrated at stage ${stage}: ${detail}`,
                  })
                  return
                }
                // Identify the file this request created; later rollback must
                // not delete a target that another process replaced meanwhile.
                const targetIdentity = databaseFileIdentity(targetDb)
                // The marker is written before the config changes so the new
                // plugin instance (started by the config edit) always sees it.
                try {
                  writeCleanupMarker(targetDir, from)
                } catch (error) {
                  const detail = error instanceof Error ? error.message : String(error)
                  const stage = 'marker'
                  const cleanup = rollbackMigrationTarget(targetDir, targetDb, targetIdentity, logger, stage)
                  const fullDetail = cleanup.length === 0 ? detail : `${detail}; ${cleanup}`
                  logger.warn?.(`daily-report: data directory migration failed at stage ${stage}: ${fullDetail}`)
                  sendJson(res, 500, {
                    ok: false,
                    code: 'data-dir-migration-failed',
                    stage,
                    detail: fullDetail,
                    cleanup,
                    error: `the cleanup marker could not be written at stage ${stage}: ${fullDetail}`,
                  })
                  return
                }
                // Open the verified copy before saving, so a database that
                // cannot be opened still leaves the config untouched.
                let fresh
                try {
                  fresh = await openStore(ctx, { backend: 'sqlite', sqlitePath: targetDb })
                } catch (error) {
                  const detail = error instanceof Error ? error.message : String(error)
                  const stage = 'open-new'
                  const cleanup = rollbackMigrationTarget(targetDir, targetDb, targetIdentity, logger, stage)
                  const fullDetail = cleanup.length === 0 ? detail : `${detail}; ${cleanup}`
                  logger.warn?.(`daily-report: data directory migration failed at stage ${stage}: ${fullDetail}`)
                  sendJson(res, 500, {
                    ok: false,
                    code: 'data-dir-migration-failed',
                    stage,
                    detail: fullDetail,
                    cleanup,
                    error: `the new database could not be opened at stage ${stage}: ${fullDetail}`,
                  })
                  return
                }
                // The target is now open as the real WAL store. Re-check its
                // integrity and every row before any config or live-store
                // switch, so a target that changed (for example a replayed
                // journal) can never silently replace the source data.
                try {
                  verifyOpenedStore(migrationSource, fresh)
                } catch (error) {
                  const detail = error instanceof Error ? error.message : String(error)
                  const stage = typeof error?.stage === 'string' && error.stage.length > 0 ? error.stage : 'verify-new'
                  try { await fresh.close() } catch { /* best effort */ }
                  const cleanup = rollbackMigrationTarget(targetDir, targetDb, targetIdentity, logger, stage)
                  const fullDetail = cleanup.length === 0 ? detail : `${detail}; ${cleanup}`
                  logger.warn?.(`daily-report: data directory migration failed at stage ${stage}: ${fullDetail}`)
                  sendJson(res, 500, {
                    ok: false,
                    code: 'data-dir-migration-failed',
                    stage,
                    detail: fullDetail,
                    cleanup,
                    error: `the new database failed verification at stage ${stage}: ${fullDetail}`,
                  })
                  return
                }
                try {
                  await editor.edit(entry, (current) => ({ ...current, dataDir: nextValue }))
                } catch (error) {
                  // The config still points at the old folder, so the new
                  // files are unreferenced: remove them and the marker.
                  try { await fresh.close() } catch { /* best effort */ }
                  const detail = error instanceof Error ? error.message : String(error)
                  const stage = 'config-save'
                  const cleanup = rollbackMigrationTarget(targetDir, targetDb, targetIdentity, logger, stage)
                  const fullDetail = cleanup.length === 0 ? detail : `${detail}; ${cleanup}`
                  logger.warn?.(`daily-report: data directory migration failed at stage ${stage}: ${fullDetail}`)
                  sendJson(res, 409, {
                    ok: false,
                    code: 'data-dir-save-failed',
                    stage,
                    detail: fullDetail,
                    cleanup,
                    error: `configuration was not saved at stage ${stage}: ${fullDetail}`,
                  })
                  return
                }
                // Commit in this process as well. A host that restarts the
                // plugin on a config edit builds a replacement that opens the
                // new database itself; any other caller (and the tests) keeps
                // this instance, so the existing store facade is re-pointed at
                // the new database and the old connection is closed. Every
                // service closure reads `store.<table>` lazily, which is what
                // makes the swap visible to all of them at once.
                if (lifetime.signal.aborted) {
                  // Disposed while the config was being saved: this instance
                  // is already shut down, do not re-point it or leak `fresh`.
                  try { await fresh.close() } catch { /* best effort */ }
                } else {
                  const closeOld = store.close
                  store.table = fresh.table
                  store.targets = fresh.targets
                  store.repos = fresh.repos
                  store.entries = fresh.entries
                  store.schedule = fresh.schedule
                  store.tmeet = fresh.tmeet
                  store.preferences = fresh.preferences
                  store.close = fresh.close
                  try { await closeOld() } catch { /* the old file is no longer ours */ }
                }
                configDataDir = nextValue
                sendJson(res, 200, {
                  ok: true,
                  migrated: true,
                  from,
                  to: targetDir,
                  dbPath: targetDb,
                  dataDir: targetDir,
                })
                return
              }
              if (method === 'reveal' && req.method === 'POST') {
                if (!isJsonContentType(req)) {
                  sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
                  return
                }
                if (!sameOriginRequest(req)) {
                  sendJson(res, 403, { ok: false, error: 'forbidden' })
                  return
                }
                const body = await readJsonObject(req)
                if (body === null) {
                  sendJson(res, 400, { ok: false, code: 'bad-request', error: 'request body must be a JSON object' })
                  return
                }
                // Only two server-computed locations; the client never supplies
                // a path, so this cannot open an arbitrary file or folder.
                const target = body.target
                if (target !== 'db' && target !== 'exportDir') {
                  sendJson(res, 400, { ok: false, code: 'invalid-reveal-target', error: 'target must be "db" or "exportDir"' })
                  return
                }
                let location
                if (target === 'db') {
                  location = currentDataDir().dbPath
                  if (!existsSync(location)) {
                    sendJson(res, 404, { ok: false, code: 'db-not-created', error: 'database file has not been created yet' })
                    return
                  }
                } else {
                  location = effectiveExportDir()
                  try {
                    await mkdir(location, { recursive: true })
                  } catch {
                    sendJson(res, 503, { ok: false, code: 'reveal-unavailable', error: 'could not prepare the export folder' })
                    return
                  }
                }
                const subprocess = ctx.get('subprocess') ?? undefined
                if (subprocess === undefined || subprocess === null || typeof subprocess.spawn !== 'function') {
                  sendJson(res, 503, { ok: false, code: 'reveal-unavailable', error: 'opening the folder is not available' })
                  return
                }
                // argv arrays only: no shell, no interpolation of client input.
                let argv
                if (process.platform === 'darwin') {
                  argv = target === 'db' ? ['/usr/bin/open', '-R', location] : ['/usr/bin/open', location]
                } else if (process.platform === 'win32') {
                  argv = target === 'db' ? ['explorer.exe', `/select,${location}`] : ['explorer.exe', location]
                } else {
                  argv = ['xdg-open', target === 'db' ? dirname(location) : location]
                }
                try {
                  const handle = subprocess.spawn({
                    argv,
                    cwd: homedir(),
                    stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
                    graceMs: 5000,
                    signal: lifetime.signal,
                  })
                  const outcome = await Promise.resolve(handle?.done).catch(() => ({ exitCode: null }))
                  if (outcome?.exitCode !== 0) {
                    sendJson(res, 503, { ok: false, code: 'reveal-unavailable', error: 'could not open the folder' })
                    return
                  }
                } catch {
                  sendJson(res, 503, { ok: false, code: 'reveal-unavailable', error: 'could not open the folder' })
                  return
                }
                sendJson(res, 200, { ok: true })
                return
              }
              if (method === 'schedule' && req.method === 'POST') {
                const body = await readJsonObject(req)
                if (body === null || typeof body.enabled !== 'boolean') {
                  sendJson(res, 400, { ok: false, error: 'enabled must be a boolean' })
                  return
                }
                const time = typeof body.time === 'string' ? body.time.trim() : ''
                if (!isClockTime(time)) {
                  sendJson(res, 400, { ok: false, error: 'the time must look like HH:mm' })
                  return
                }
                await store.schedule.put('schedule', { enabled: body.enabled, time, updatedAt: Date.now() })
                scheduleState.enabled = body.enabled
                scheduleState.time = time
                rearmDailyRunner()
                sendJson(res, 200, { ok: true, config: publicConfig() })
                return
              }
              if (method === 'tmeet' && req.method === 'GET') {
                sendJson(res, 200, { ok: true, tmeet: publicTmeet() })
                return
              }
              if (method === 'tmeet' && req.method === 'POST') {
                const body = await readJsonObject(req)
                if (body === null || typeof body.enabled !== 'boolean') {
                  sendJson(res, 400, { ok: false, error: 'enabled must be a boolean' })
                  return
                }
                await store.tmeet.put('tmeet', { enabled: body.enabled, updatedAt: Date.now() })
                tmeetState.enabled = body.enabled
                if (body.enabled === false) tmeetLogin.cancel()
                sendJson(res, 200, { ok: true, tmeet: publicTmeet() })
                return
              }
              if (method === 'tmeet-login' && req.method === 'GET') {
                sendJson(res, 200, { ok: true, login: tmeetLogin.snapshot() })
                return
              }
              if (method === 'tmeet-login' && req.method === 'POST') {
                if (!isJsonContentType(req)) {
                  sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
                  return
                }
                if (!sameOriginRequest(req)) {
                  sendJson(res, 403, { ok: false, error: 'forbidden' })
                  return
                }
                const body = await readJsonObject(req)
                const action = body?.action
                if (body === null || (action !== 'start' && action !== 'cancel' && action !== 'logout')) {
                  sendJson(res, 400, { ok: false, error: 'action must be "start", "cancel" or "logout"' })
                  return
                }
                if (action === 'start') {
                  if (!tmeetState.enabled) {
                    sendJson(res, 400, { ok: false, code: 'disabled' })
                    return
                  }
                  if (tmeetLogin.isLoggingOut()) {
                    sendJson(res, 409, { ok: false, code: 'logout-in-progress' })
                    return
                  }
                  sendJson(res, 200, { ok: true, login: await tmeetLogin.start() })
                  return
                }
                if (action === 'cancel') {
                  sendJson(res, 200, { ok: true, login: tmeetLogin.cancel() })
                  return
                }
                const loggedOut = await tmeetLogin.logout()
                if (!loggedOut.ok) {
                  sendJson(res, 502, { ok: false, code: loggedOut.code })
                  return
                }
                // The CLI logout succeeded: the report snapshot is in-memory only
                // and the next meeting read will refresh it from the CLI state.
                tmeetState.last = { ok: false, code: 'not-logged-in', error: meetingErrorText('not-logged-in'), at: Date.now() }
                sendJson(res, 200, { ok: true, login: tmeetLogin.snapshot() })
                return
              }
              if (method === 'categories' && req.method === 'GET') {
                sendJson(res, 200, { ok: true, ...categoriesState() })
                return
              }
              if (method === 'categories' && req.method === 'POST') {
                if (!sameOriginRequest(req)) {
                  sendJson(res, 403, { ok: false, error: 'forbidden' })
                  return
                }
                const body = await readJsonObject(req)
                if (body === null) {
                  sendJson(res, 400, { ok: false, code: 'bad-request', error: 'request body must be a JSON object' })
                  return
                }
                try {
                  await applyCategoriesOp(body)
                } catch (error) {
                  if (error instanceof CategoryError) {
                    sendJson(res, error.code === 'category-in-use' ? 409 : 400, { ok: false, code: error.code, error: error.message })
                    return
                  }
                  throw error
                }
                sendJson(res, 200, { ok: true, ...categoriesState() })
                return
              }
              if (method === 'targets' && req.method === 'GET') {
                sendJson(res, 200, { ok: true, targets: listTargets() })
                return
              }
              if (method === 'repos' && req.method === 'GET') {
                sendJson(res, 200, { ok: true, repos: listRepos() })
                return
              }
              if (method === 'entries' && req.method === 'GET') {
                const date = url.searchParams.get('date') ?? defaultDateFor('entries')
                sendJson(res, 200, { ok: true, date, entries: listEntries(date) })
                return
              }
              if (method === 'targets' && req.method === 'POST') {
                const body = await readJson(req)
                if (body.op === 'remove') {
                  const removed = await removeTarget(String(body.id ?? ''))
                  sendJson(res, removed ? 200 : 404, removed ? { ok: true, targets: listTargets() } : { ok: false, error: 'not found' })
                  return
                }
                const saved = await saveTarget({
                  id: typeof body.id === 'string' ? body.id : undefined,
                  kind: body.kind,
                  url: body.url,
                  token: body.token,
                  label: body.label,
                  enabled: body.enabled,
                  categories: body.categories ?? body.category,
                })
                sendJson(res, 200, { ok: true, target: saved, targets: listTargets() })
                return
              }
              if (method === 'get' && req.method === 'GET') {
                const date = url.searchParams.get('date') ?? ''
                const record = read(date)
                sendJson(res, record === undefined ? 404 : 200, record === undefined ? { ok: false, error: 'not found' } : { ok: true, report: record })
                return
              }
              if (method === 'report-edit') {
                if (req.method !== 'POST') {
                  sendJson(res, 405, { ok: false, error: 'method not allowed' })
                  return
                }
                if (!sameOriginRequest(req)) {
                  sendJson(res, 403, { ok: false, error: 'forbidden' })
                  return
                }
                const body = await readJsonObject(req)
                if (body === null) {
                  sendJson(res, 400, { ok: false, code: 'bad-request', error: 'request body must be a JSON object' })
                  return
                }
                const date = typeof body.date === 'string' ? body.date : ''
                if (read(date) === undefined) {
                  sendJson(res, 404, { ok: false, code: 'report-not-found', error: `no report for ${date}` })
                  return
                }
                if (body.reset === true) {
                  sendJson(res, 200, { ok: true, report: await resetReportEdit(date) })
                  return
                }
                if (typeof body.markdown !== 'string') {
                  sendJson(res, 400, { ok: false, code: 'invalid-markdown', error: 'markdown must be a non-empty string' })
                  return
                }
                const markdown = body.markdown.replace(/\r\n/g, '\n')
                if (markdown.trim().length === 0 || markdown.length > MAX_REPORT_MARKDOWN) {
                  sendJson(res, 400, {
                    ok: false,
                    code: 'invalid-markdown',
                    error: `markdown must be non-empty and at most ${MAX_REPORT_MARKDOWN} characters`,
                  })
                  return
                }
                sendJson(res, 200, { ok: true, report: await saveReportEdit(date, markdown) })
                return
              }
              if (req.method !== 'POST') {
                sendJson(res, 405, { ok: false, error: 'method not allowed' })
                return
              }
              const body = await readJson(req)
              if (method === 'build') {
                const date = typeof body.date === 'string' && body.date.length > 0 ? body.date : defaultDateFor('build')
                const record = await build(date)
                sendJson(res, 200, { ok: true, report: record })
                return
              }
              if (method === 'export') {
                const date = typeof body.date === 'string' ? body.date : defaultDateFor('export')
                // `sessionId` is deliberately ignored: an export goes to the
                // export folder (Downloads by default), not beside the session.
                const dir = typeof body.dir === 'string' ? body.dir : undefined
                const scope =
                  typeof body.range === 'string' && body.range.length > 0
                    ? { kind: body.range, from: body.from, to: body.to }
                    : undefined
                const file = await exportReport(date, dir, body.format, scope)
                sendJson(res, 200, { ok: true, file })
                return
              }
              if (method === 'repos') {
                if (body.op === 'remove') {
                  const removed = await removeRepo(String(body.id ?? ''))
                  sendJson(res, removed ? 200 : 404, removed ? { ok: true, repos: listRepos() } : { ok: false, error: 'not found' })
                  return
                }
                if (body.op === 'check') {
                  sendJson(res, 200, { ok: true, status: await checkRepos() })
                  return
                }
                const saved = await saveRepo({
                  id: typeof body.id === 'string' ? body.id : undefined,
                  path: body.path,
                  label: body.label,
                  enabled: body.enabled,
                  categories: body.categories ?? body.category,
                })
                sendJson(res, 200, { ok: true, repo: saved, repos: listRepos() })
                return
              }
              if (method === 'entries') {
                if (body.op === 'remove') {
                  const removed = await removeEntry(String(body.date ?? ''), String(body.id ?? ''))
                  sendJson(res, removed ? 200 : 404, removed ? { ok: true, entries: listEntries(String(body.date ?? '')) } : { ok: false, error: 'not found' })
                  return
                }
                // An edit carries the id of an existing line. The line is
                // looked up under the requested date, so an id alone cannot
                // move an entry from another day's report.
                const editing = typeof body.id === 'string'
                if (editing && store.entries.get(entryKey(String(body.date ?? ''), body.id)) === undefined) {
                  sendJson(res, 404, { ok: false, error: 'not found' })
                  return
                }
                const saved = await saveEntry({
                  id: editing ? body.id : undefined,
                  date: body.date,
                  kind: body.kind,
                  text: body.text,
                  category: body.category,
                })
                sendJson(res, 200, { ok: true, entry: saved, entries: listEntries(saved.date) })
                return
              }
              if (method === 'ics') {
                const date = typeof body.date === 'string' ? body.date : defaultDateFor('ics')
                const dir = typeof body.dir === 'string' ? body.dir : undefined
                const { file, calendar } = await syncCalendar(date, dir)
                sendJson(res, 200, { ok: calendar.ok, file, calendar })
                return
              }
              if (method === 'push') {
                const date = typeof body.date === 'string' ? body.date : defaultDateFor('push')
                const results = await push(date)
                sendJson(res, 200, { ok: results.every((result) => result.ok), results })
                return
              }
              sendJson(res, 404, { ok: false, error: `unknown method "${method}"` })
            } catch (error) {
              sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
      'daily-report: web api',
    )
  })
}
