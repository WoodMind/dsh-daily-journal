/**
 * Independent QA acceptance for 0.4.5 (Tencent Meeting content minutes).
 *
 * Everything here is offline: a scripted Host subprocess answers list-ended
 * and minutes commands, the plugin runs against an in-memory storage domain,
 * and the shipped client is mounted in a tiny vm for the renderer check.
 * No real tmeet process, network, user storage or report is touched.
 *
 * Run with: node test/tmeet-summary.mjs
 * (While only the renderer is landed, `--render-only` runs just its checks.)
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { EventEmitter } from 'node:events'
import vm from 'node:vm'

import { renderMarkdown } from '../lib/render.js'
import {
  MAX_SUMMARY_MEETINGS,
  SUMMARY_MAX_CHARS,
  SUMMARY_MEETING_TIMEOUT_MS,
  SUMMARY_POINTS_MAX_CHARS,
  SUMMARY_TIMEOUT_MS,
  collectMeetings,
  parseMinuteOutput,
  pickMinuteSummary,
} from '../lib/meetings.js'

delete process.env.TMEET_BIN

let checks = 0
let failures = 0
const show = (value) => {
  let text
  try { text = JSON.stringify(value) } catch { text = String(value) }
  if (text === undefined) return 'undefined'
  return text.length > 900 ? `${text.slice(0, 900)}…` : text
}
function check(label, actual, expected) {
  checks += 1
  if (isDeepStrictEqual(actual, expected)) {
    console.log(`ok   ${label}`)
    return
  }
  failures += 1
  console.log(`FAIL ${label}\n     got:      ${show(actual)}\n     expected: ${show(expected)}`)
}
async function scenario(name, fn) {
  try { await fn() } catch (error) {
    failures += 1
    console.log(`FAIL [${name}] threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
}

// --------------------------------------------------------------- renderer ---
const FROM = new Date(2026, 11, 17, 0, 0, 0, 0).getTime()
const TO = new Date(2026, 11, 18, 0, 0, 0, 0).getTime()
const clockMs = (hour, minute = 0) => new Date(2026, 11, 17, hour, minute, 0, 0).getTime()
const DAY = '2026-12-17'
const MEETING_A = { id: 'sum-a', subject: '周会', start: clockMs(9, 30), end: clockMs(10, 0), durationMinutes: 30 }
const MEETING_B = { id: 'sum-b', subject: '复盘会', start: clockMs(13, 0), end: clockMs(13, 45), durationMinutes: 45 }
const MEETING_C = { id: 'sum-c', subject: '评审会', start: clockMs(16, 0), end: clockMs(16, 20), durationMinutes: 20 }
const ROW_A = '- 09:30–10:00 · 周会（30 分钟）'
const ROW_B = '- 13:00–13:45 · 复盘会（45 分钟）'
const ROW_C = '- 16:00–16:20 · 评审会（20 分钟）'
const EMPTY_CHILD = '  - 暂无会议纪要（腾讯会议未生成元宝纪要）'
const FAILED_CHILD = '  - 会议纪要暂时读取失败，可稍后重新生成日报'

function snapshotOf(meetings, extra = {}) {
  return { from: FROM, to: TO, stats: { sessions: 0, turns: 0 }, sessions: [], commits: [], todos: [], meetings, ...extra }
}
const meetingWith = (base, extra) => ({ ...base, ...extra })

async function rendererScenarios() {
  await scenario('renderMarkdown: ok/empty/unavailable/legacy and precedence', async () => {
    const okMd = renderMarkdown(snapshotOf([meetingWith(MEETING_A, { summary: '确认了发布风险，周四前给出回滚方案。', summaryStatus: 'ok' })]))
    check('summary row contains the unchanged meeting line plus exact two-space child indent', okMd.includes(`${ROW_A}\n  - 会议摘要：确认了发布风险，周四前给出回滚方案。`), true)
    check('summary row does not use a deeper or shallower indent', [okMd.includes(`${ROW_A}\n   - 会议摘要：`), okMd.includes(`${ROW_A}\n - 会议摘要：`)], [false, false])
    check('work overview still counts the meeting', okMd.includes('**工作**：1 场会议'), true)

    const folded = renderMarkdown(snapshotOf([meetingWith(MEETING_A, { summary: '  第一段\n\t第二段   第三段  结尾---  ', summaryStatus: 'ok' })]))
    check('renderer folds summary whitespace into one child line', folded.includes(`${ROW_A}\n  - 会议摘要：第一段 第二段 第三段 结尾---\n`), true)
    // 0.6.0: 今日要点 legitimately quotes the folded summary as its own
    // top-level bullet ('- 周会：第一段 …'), so the assertion now pins the
    // summary to its two-space child row under the meeting, not to the file.
    const foldedDetail = folded.split('## 明细')[1]
    check('whitespace-folded summary stays a two-space child bullet under the meeting row', foldedDetail.includes(`${ROW_A}\n  - 会议摘要：第一段 第二段 第三段 结尾---`) && !/^-[^\n]*第一段/m.test(foldedDetail.replace(/^- 周会：[^\n]*\n/gm, '')), true)

    const nonEmptyWins = renderMarkdown(snapshotOf([meetingWith(MEETING_A, { summary: '仍要显示的摘要。', summaryStatus: 'unavailable' })]))
    check('a non-empty summary renders even when status says unavailable', [nonEmptyWins.includes(`${ROW_A}\n  - 会议摘要：仍要显示的摘要。`), nonEmptyWins.includes('暂时读取失败')], [true, false])

    const emptyMd = renderMarkdown(snapshotOf([meetingWith(MEETING_B, { summary: '', summaryStatus: 'empty' })]))
    check('empty status renders the exact no-minutes child', emptyMd.includes(`${ROW_B}\n${EMPTY_CHILD}`), true)
    check('empty status has no summary prefix or failure wording', [emptyMd.includes('会议摘要：'), emptyMd.includes('暂时读取失败')], [false, false])

    const failedMd = renderMarkdown(snapshotOf([meetingWith(MEETING_C, { summary: '', summaryStatus: 'unavailable' })]))
    check('unavailable status renders the exact retry-later child', failedMd.includes(`${ROW_C}\n${FAILED_CHILD}`), true)
    check('unavailable status does not claim no minutes were generated', failedMd.includes('暂无会议纪要'), false)

    const legacy = meetingWith(MEETING_A, {})
    const oldMd = renderMarkdown(snapshotOf([legacy]))
    check('legacy snapshot without summary fields renders exactly the old row', [oldMd.includes(`${ROW_A}\n`) && !oldMd.includes(`${ROW_A}\n  - `), oldMd === renderMarkdown(snapshotOf([meetingWith(MEETING_A, {})]))], [true, true])
    const emptyStringNoStatus = renderMarkdown(snapshotOf([meetingWith(MEETING_A, { summary: '' })]))
    check('empty summary without status keeps the old output (no invented child)', emptyStringNoStatus.includes(`${ROW_A}\n`) && !emptyStringNoStatus.includes(`${ROW_A}\n  - `), true)

    const raw = renderMarkdown(snapshotOf([meetingWith(MEETING_A, { summary: '', summaryStatus: 'unavailable', summary_points: ['RAW_POINT_LEAK'], todos: ['RAW_TODO_LEAK'], participants: ['RAW_NAME_LEAK'] })]))
    check('renderer never prints summary_points/todos/participants fields', [raw.includes('RAW_POINT_LEAK'), raw.includes('RAW_TODO_LEAK'), raw.includes('RAW_NAME_LEAK')], [false, false, false])

    const mixed = renderMarkdown(snapshotOf([
      meetingWith(MEETING_A, { summary: '摘要甲', summaryStatus: 'ok' }),
      meetingWith(MEETING_B, { summary: '', summaryStatus: 'empty' }),
      meetingWith(MEETING_C, { summary: '', summaryStatus: 'unavailable' }),
    ]))
    check('mixed day shows all three meeting rows and their own children', [mixed.includes(`${ROW_A}\n  - 会议摘要：摘要甲`), mixed.includes(`${ROW_B}\n${EMPTY_CHILD}`), mixed.includes(`${ROW_C}\n${FAILED_CHILD}`)], [true, true, true])
    check('mixed day keeps the meeting count at three', mixed.includes('**工作**：3 场会议'), true)
  })
}

// ---------------------------------------------------------------- client ---
async function clientScenarios() {
  console.log('client: independent nested-children DOM check for meeting summaries')
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const clone = (value) => JSON.parse(JSON.stringify(value))
  const sleep4 = () => new Promise((resolve) => setTimeout(resolve, 4))
  const cls = (node) => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
  const textOf = (node) => {
    if (node === null || node === undefined) return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    return (node.text ?? '') + (node.children ?? []).map(textOf).join('')
  }
  const hasText = (rows, needle) => rows.map(textOf).join('').includes(needle)
  const yesterdayKey = () => {
    const d = new Date(Date.now() - 86400000)
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  async function mountReport(reportMarkdown) {
    let loaded = null
    const timers = new Map()
    let timerSeq = 0
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })
    const day = yesterdayKey()
    const sandbox = {
      window: { __ModuleLoader__: { load(spec) { loaded = spec } } },
      document: {
        baseURI: 'dsh-app://app/',
        createElement: (tag) => ({ tagName: tag, id: '', textContent: '' }),
        getElementById: () => null,
        head: { appendChild: () => {} },
      },
      setTimeout: (fn, ms, ...args) => { timerSeq += 1; timers.set(timerSeq, { fn, ms, args }); return timerSeq },
      clearTimeout: (id) => { timers.delete(id) },
      fetch: async (url, init = {}) => {
        const full = String(url)
        const rest = full.slice(full.indexOf('daily-report/api/') + 'daily-report/api/'.length)
        const path = rest.split('?')[0]
        const method = String(init.method ?? 'GET').toUpperCase()
        if (method === 'POST') return reply(200, { ok: true })
        if (path === 'list') return reply(200, { ok: true, reports: [{ date: day, status: 'ready', updatedAt: Date.now(), stats: { sessions: 0, turns: 0, filesChanged: 0, commits: 0 } }] })
        if (path === 'get') return reply(200, { ok: true, report: { date: day, updatedAt: Date.now(), stats: { sessions: 0, turns: 0, filesChanged: 0, commits: 0 }, pushes: [], markdown: reportMarkdown } })
        if (path === 'tmeet') return reply(200, { ok: true, tmeet: { enabled: true, last: null } })
        if (path === 'tmeet-login') return reply(200, { ok: true, login: { state: 'idle', url: null, code: null, error: null } })
        if (path === 'entries') return reply(200, { ok: true, entries: [] })
        if (path === 'targets') return reply(200, { ok: true, targets: [] })
        if (path === 'repos') return reply(200, { ok: true, repos: [] })
        if (path === 'config') return reply(200, { ok: true, config: { scheduleEnabled: false, scheduleTime: '09:00' } })
        return reply(200, { ok: true })
      },
      console, URL, JSON, Date, String, Number, Array, Object, Set, Promise, Math, AbortController,
    }
    const tab = (() => {
      sandbox.globalThis = sandbox
      vm.createContext(sandbox)
      vm.runInContext(source, sandbox)
      return loaded
    })()
    const cells = []
    let cursor = 0
    let pendingEffects = []
    const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
    const React = {
      createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children }, children }),
      useState(initial) {
        const i = cursor++
        if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial
        return [cells[i], (next) => { cells[i] = typeof next === 'function' ? next(cells[i]) : next }]
      },
      useRef(initial) {
        const i = cursor++
        if (!(i in cells)) cells[i] = { current: typeof initial === 'function' ? initial() : initial }
        return cells[i]
      },
      useMemo(fn, deps) {
        const i = cursor++
        const previous = cells[i]
        if (previous && same(previous.deps, deps)) return previous.value
        const value = fn()
        cells[i] = { deps: Array.isArray(deps) ? deps.slice() : undefined, value }
        return value
      },
      useCallback(fn, deps) {
        const i = cursor++
        const previous = cells[i]
        if (previous && same(previous.deps, deps)) return previous.fn
        cells[i] = { deps: Array.isArray(deps) ? deps.slice() : undefined, fn }
        return fn
      },
      useEffect(fn, deps) {
        const i = cursor++
        const previous = cells[i]
        if (previous && same(previous.deps, deps)) return
        const cell = { deps: Array.isArray(deps) ? deps.slice() : undefined, cleanup: undefined }
        cells[i] = cell
        pendingEffects.push(() => {
          if (previous && typeof previous.cleanup === 'function') previous.cleanup()
          const result = fn()
          if (typeof result === 'function') cell.cleanup = result
        })
      },
    }
    const registered = []
    const ctx = {
      effect(fn) { return fn() },
      locale: { active: 'zh', register: () => () => {} },
      slots: {
        inject: (_name, cb) => cb(),
        register: (spec, component) => { registered.push({ spec, component }); return () => {} },
      },
      get: () => undefined,
      inject: (_deps, cb) => cb({ get: (name) => (name === 'sidebarRightTabs' ? { register: () => () => {} } : undefined) }),
    }
    sandbox.__qa = { loaded }
    sandbox.__qa.loaded.factory((name) => {
      if (name === 'react') return React
      throw new Error(`unexpected module: ${name}`)
    }).apply(ctx)
    const pane = registered.find((r) => r.spec.name === 'sidebar.right.pane.tab')
    if (!pane) throw new Error('summary QA: sidebar.right.pane.tab was not registered')
    const props = pane.spec.inject('qa-session')
    let rows = []
    const flatten = (node, out = []) => {
      if (node === null || node === undefined || typeof node === 'boolean') return out
      if (Array.isArray(node)) { for (const item of node) flatten(item, out); return out }
      if (typeof node === 'string' || typeof node === 'number') { out.push({ text: String(node) }); return out }
      if (typeof node.type === 'function') { flatten(node.type(node.props), out); return out }
      if (typeof node === 'object') {
        out.push(node)
        for (const child of node.children ?? []) flatten(child, out)
      }
      return out
    }
    const commit = () => {
      cursor = 0
      pendingEffects = []
      rows = flatten(pane.component(props))
      const queued = pendingEffects
      pendingEffects = []
      for (const run of queued) run()
    }
    for (let i = 0; i < 16; i += 1) { commit(); await sleep4() }
    commit()
    // 0.6.0: a generated report folds its 明细 by default. The meeting rows
    // live inside that fold, so open it the way a reader would (click the
    // fold head) before inspecting the rendered record.
    const foldBtn = rows.find((node) => node.type === 'button' && cls(node).includes('dsh-dr-detailfold') && node.props?.['aria-expanded'] === false)
    if (foldBtn !== undefined) {
      foldBtn.props?.onClick?.()
      for (let i = 0; i < 4; i += 1) { commit(); await sleep4() }
      commit()
    }
    return {
      get rows() { return rows },
      hasText: (needle) => hasText(rows, needle),
      nestedLists: () => rows.filter((node) => node.type === 'ul' && cls(node).includes('dsh-dr-list-child')),
      unmount() {
        for (const cell of cells) if (cell && typeof cell.cleanup === 'function') { try { cell.cleanup() } catch { /* teardown */ } }
        timers.clear()
      },
    }
  }

  await scenario('client parser: rendered summary children become a nested list', async () => {
    const markdown = renderMarkdown(snapshotOf([
      meetingWith(MEETING_A, { summary: '确认了发布风险，周四前给出回滚方案。', summaryStatus: 'ok', summary_points: ['RAW_PARSE_POINT'], todos: ['RAW_PARSE_TODO'] }),
      meetingWith(MEETING_B, { summary: '', summaryStatus: 'empty' }),
      meetingWith(MEETING_C, { summary: '', summaryStatus: 'unavailable' }),
    ]))
    const app = await mountReport(markdown)
    try {
      check('loaded report shows the summary child text after inline parsing', app.hasText('会议摘要：确认了发布风险，周四前给出回滚方案。'), true)
      check('loaded report shows the empty-minutes child text', app.hasText('暂无会议纪要（腾讯会议未生成元宝纪要）'), true)
      check('loaded report shows the unavailable-minutes child text', app.hasText('会议纪要暂时读取失败，可稍后重新生成日报'), true)
      const nested = app.nestedLists()
      check('one nested ul.dsh-dr-list-child exists under each of the three meeting rows', nested.length, 3)
      check('each nested ul holds exactly one summary child item', nested.map((node) => Array.isArray(node.props?.children) ? node.props.children.length : 0), [1, 1, 1])
      check('nested uls contain the three child texts in order and no raw vendor fields', nested.map((node) => textOf(node)), ['会议摘要：确认了发布风险，周四前给出回滚方案。', '暂无会议纪要（腾讯会议未生成元宝纪要）', '会议纪要暂时读取失败，可稍后重新生成日报'])
      check('raw summary_points/todos text is not rendered', [app.hasText('RAW_PARSE_POINT'), app.hasText('RAW_PARSE_TODO')], [false, false])
      check('old report without summary fields still renders its meeting row', await (async () => {
        const oldApp = await mountReport(renderMarkdown(snapshotOf([meetingWith(MEETING_A, {})])))
        try { return [oldApp.hasText('09:30–10:00 · 周会（30 分钟）'), oldApp.nestedLists().length] } finally { oldApp.unmount?.() }
      })(), [true, 0])
    } finally { app.unmount?.() }
  })
}

// --------------------------------------------------------------- backend ---
const EXE = '/fake/summary-tmeet'
const isoDay = (day) => new Date(2026, 11, day, 0, 0, 0, 0).getTime()
const HOST_DAY = '2026-12-17'
const HOST_START = clockMs(9, 30)
const HOST_END = clockMs(10, 0)
const RAW_POINT = 'RAW_POINT_SHOULD_NOT_LEAK'
const RAW_TODO = 'RAW_TODO_SHOULD_NOT_LEAK'
const RAW_MINUTE_ID = 'RAW_MINUTE_ID_SHOULD_NOT_LEAK'

const rawMeeting = (id, start, end, subject) => ({ meeting_id: id, subject, start_time: start, end_time: end })
const listStdout = (items) => JSON.stringify({ meeting_info_list: items, next_page_token: '' })
const minutesEnvelope = (minutes) => JSON.stringify({ message: 'success', data: { minutes } })
const minutesOf = (overview, extra = {}) => ({
  minute_id: RAW_MINUTE_ID,
  created_at: HOST_START,
  overview,
  summary_points: [RAW_POINT],
  todos: [RAW_TODO],
  participants: [{ name: 'RAW_PARTICIPANT' }],
  ...extra,
})

/**
 * Offline subprocess capability shared by collectMeetings and the real plugin
 * entry point. list/minutes answer only the two tmeet commands; any other
 * spawn (the collector's git lookup) gets an empty successful result. A reply
 * can hang on abort, ignore abort, throw on spawn or reject its done promise.
 */
function makeScriptedSubprocess({ list = () => ({}), minutes = () => ({}) } = {}) {
  const listCalls = []
  const minuteCalls = []
  const otherCalls = []
  const resolveCalls = []
  const stream = (value) => {
    const text = String(value ?? '')
    return { readFrom: (offset = 0) => ({ text: text.slice(offset), nextOffset: text.length, lossy: false }) }
  }
  return {
    listCalls,
    minuteCalls,
    otherCalls,
    resolveCalls,
    async resolveExecutable(name) {
      resolveCalls.push(name)
      return EXE
    },
    spawn(request) {
      const argv = Array.isArray(request.argv) ? request.argv : []
      let reply
      let kind
      if (argv[1] === 'meeting' && argv[2] === 'list-ended') {
        kind = 'list'
        listCalls.push(request)
        reply = list(request, listCalls.length - 1) ?? {}
      } else if (argv[1] === 'minutes' && argv[2] === 'get') {
        kind = 'minutes'
        minuteCalls.push(request)
        reply = minutes(request, minuteCalls.length - 1) ?? {}
      } else {
        kind = 'other'
        otherCalls.push(request)
        return {
          done: Promise.resolve({ exitCode: 0, signal: null }),
          collected: { stdout: stream(''), stderr: stream('') },
        }
      }
      if (reply.spawnError) throw reply.spawnError
      let done
      if (reply.doneError) {
        done = Promise.reject(reply.doneError)
      } else if (reply.hang === true) {
        if (reply.hangMode === 'ignore') {
          done = new Promise(() => {})
        } else {
          done = new Promise((resolve) => {
            const abort = () => resolve({ exitCode: null, signal: 'SIGTERM' })
            if (request.signal?.aborted) abort()
            else request.signal?.addEventListener('abort', abort, { once: true })
          })
        }
      } else {
        done = Promise.resolve({ exitCode: reply.exitCode ?? 0, signal: reply.signal ?? null })
      }
      return {
        done,
        collected: { stdout: stream(reply.stdout ?? ''), stderr: stream(reply.stderr ?? '') },
        terminate() {},
      }
    },
  }
}

const minuteId = (request) => {
  const at = request.argv.indexOf('--meeting-id')
  return at >= 0 ? request.argv[at + 1] : undefined
}

async function backendScenarios() {
  // ---------------------------------------------------------- pure parser ---
  await scenario('parseMinuteOutput / pickMinuteSummary boundaries', async () => {
    const one = parseMinuteOutput(JSON.stringify({ message: 'success', data: { minutes: [{ minute_id: 'one' }] } }))
    check('parseMinuteOutput returns data.minutes array', [Array.isArray(one), one?.length, one?.[0]?.minute_id], [true, 1, 'one'])
    check('parseMinuteOutput accepts a top-level minutes array',
      parseMinuteOutput(JSON.stringify({ minutes: [{ minute_id: 'top' }] }))?.map((m) => m.minute_id), ['top'])
    check('parseMinuteOutput treats data.minutes:null as empty', parseMinuteOutput('{"data":{"minutes":null}}'), [])
    check('parseMinuteOutput treats success without a minutes field as empty', parseMinuteOutput('{"message":"success","data":{}}'), [])
    const embeddedMinutes = parseMinuteOutput('warn: {not json}\n' + JSON.stringify({ message: 'success', data: { minutes: [{ minute_id: 'from-warning' }] } }) + '\nbye')
    check('parseMinuteOutput skips non-JSON warnings and keeps the real envelope', embeddedMinutes?.map((m) => m.minute_id), ['from-warning'])
    const afterUnrelatedEnvelope = parseMinuteOutput(
      '{"data":{"elapsed":1}}\n' + JSON.stringify({ message: 'success', data: { minutes: [{ minute_id: 'after-elapsed' }] } }),
    )
    check('parseMinuteOutput keeps scanning past an unrelated JSON envelope', afterUnrelatedEnvelope?.map((m) => m.minute_id), ['after-elapsed'])
    check('parseMinuteOutput rejects malformed or non-array payloads', [
      parseMinuteOutput(''), parseMinuteOutput('not json'), parseMinuteOutput('{"data":{"minutes":{}}}'), parseMinuteOutput('{"message":"error","data":[]}'),
    ], [null, null, null, null])

    const overviewRaw = '会议主题：周会\n发言人：张三  李四\n会议摘要：\n  确认发布风险，\t周四前给出回滚方案。\n——'
    const overviewClean = '确认发布风险， 周四前给出回滚方案。'
    const overviewPicked = pickMinuteSummary([{
      minute_id: RAW_MINUTE_ID, created_at: HOST_START, overview: overviewRaw,
      summary_points: [RAW_POINT], todos: [RAW_TODO], participants: [{ name: 'participant-secret' }],
    }])
    check('summary uses overview after 会议摘要, collapses whitespace and strips trailing dashes', overviewPicked, overviewClean)
    check('overview summary does not mix in summary_points, todos or participants', /RAW_POINT|RAW_TODO|participant-secret/.test(overviewPicked), false)

    const fallback = pickMinuteSummary([{
      overview: '会议主题：周会 会议摘要：---',
      summary_points: ['  要点一\n要点二  ', '——'],
      todos: [RAW_TODO],
    }])
    check('empty cleaned overview falls back to collapsed summary_points without todos', fallback, '要点一 要点二')
    const longPointRaw = '甲'.repeat(SUMMARY_POINTS_MAX_CHARS + 21)
    const longPoint = pickMinuteSummary([{ overview: '', summary_points: [longPointRaw], todos: [RAW_TODO] }])
    check('summary_points fallback is clipped to 300 code points with an ellipsis', [
      Array.from(longPoint).length, longPoint, longPoint.endsWith('…'), longPoint.includes(RAW_TODO),
    ], [SUMMARY_POINTS_MAX_CHARS, `${'甲'.repeat(SUMMARY_POINTS_MAX_CHARS - 1)}…`, true, false])

    const longOverview = '会议摘要：' + '😀'.repeat(SUMMARY_MAX_CHARS + 37)
    const longSummary = pickMinuteSummary([{ overview: longOverview, summary_points: [RAW_POINT], todos: [RAW_TODO] }])
    check('final overview summary is capped at 500 Unicode code points, not UTF-16 units', [
      Array.from(longSummary).length, longSummary, longSummary.includes(RAW_POINT),
    ], [SUMMARY_MAX_CHARS, `${'😀'.repeat(SUMMARY_MAX_CHARS - 1)}…`, false])

    const newest = pickMinuteSummary([
      { created_at: HOST_START + 1000, overview: '会议摘要：旧摘要' },
      { created_at: HOST_START + 2000, overview: '会议摘要：中摘要' },
      { created_at: HOST_START + 3000, overview: '会议摘要：新摘要' },
    ])
    check('pickMinuteSummary chooses the newest created_at regardless of array order', newest, '新摘要')
    check('an empty newer minute falls through to the newest usable older summary', pickMinuteSummary([
      { created_at: HOST_START + 5000, overview: '会议摘要：---', summary_points: [], todos: [RAW_TODO] },
      { created_at: HOST_START + 1000, overview: '会议摘要：旧但可用' },
    ]), '旧但可用')
    check('equal timestamps choose the later array entry', pickMinuteSummary([
      { created_at: HOST_START, overview: '会议摘要：先出现' },
      { created_at: HOST_START, overview: '会议摘要：后出现' },
    ]), '后出现')
    check('missing or unparseable timestamps are treated as oldest', pickMinuteSummary([
      { overview: '会议摘要：无时间' }, { created_at: 'not-a-date', overview: '会议摘要：坏时间' }, { created_at: HOST_START, overview: '会议摘要：有时间' },
    ]), '有时间')
    check('all empty minutes produce an empty summary', pickMinuteSummary([{ created_at: HOST_START, overview: '会议主题：只有元信息 会议摘要：---', summary_points: ['  '] }]), '')
    const metadataOnlyOverview = '会议主题：X\n发言人：A'
    const metadataFallback = pickMinuteSummary([{ overview: metadataOnlyOverview, summary_points: ['要点甲', '要点乙'] }])
    check('metadata-only overview without a 会议摘要 marker does not leak into summary_points fallback', [
      metadataFallback, metadataFallback.includes('X'), metadataFallback.includes('A'),
    ], ['要点甲 要点乙', false, false])
    check('metadata-only overview with no usable summary_points is empty', pickMinuteSummary([
      { overview: metadataOnlyOverview, summary_points: [] },
    ]), '')
    check('pickMinuteSummary tolerates a non-array', pickMinuteSummary(null), '')
    check('documented backend constants are stable', [MAX_SUMMARY_MEETINGS, SUMMARY_TIMEOUT_MS, SUMMARY_MEETING_TIMEOUT_MS, SUMMARY_MAX_CHARS, SUMMARY_POINTS_MAX_CHARS], [20, 20000, 6000, 500, 300])
  })

  // ---------------------------------------------------- collect integration ---
  await scenario('collectMeetings enriches two meetings and emits minimal safe fields', async () => {
    const early = FROM + 9 * 3600_000
    const late = FROM + 14 * 3600_000
    const fake = makeScriptedSubprocess({
      list: () => ({ stdout: listStdout([rawMeeting('m-late', late, late + 3600_000, '复盘会'), rawMeeting('m-early', early, early + 1800_000, '周会')]) }),
      minutes: (request) => {
        if (minuteId(request) === 'm-early') {
          return { stdout: minutesEnvelope([
            minutesOf('会议摘要：旧摘要', { created_at: HOST_START }),
            minutesOf('会议主题：周会 会议摘要：\n  新摘要确认发布风险。  ——', { created_at: HOST_START + 5000 }),
          ]) }
        }
        return { stdout: minutesEnvelope([]) }
      },
    })
    const result = await collectMeetings({ subprocess: fake, date: DAY })
    check('collect succeeds and sorts by start before enriching', [result.ok, result.meetings.map((m) => m.id)], [true, ['m-early', 'm-late']])
    check('first meeting keeps old five fields and adds only summary + summaryStatus', Object.keys(result.meetings[0]), ['id', 'subject', 'start', 'end', 'durationMinutes', 'summary', 'summaryStatus'])
    check('first meeting summary is the newest minute overview, clean and bounded', [result.meetings[0].summary, result.meetings[0].summaryStatus], ['新摘要确认发布风险。', 'ok'])
    check('empty minutes is the empty state, not unavailable', [result.meetings[1].summary, result.meetings[1].summaryStatus], ['', 'empty'])
    check('minutes argv is exact and sequential in sorted start order', fake.minuteCalls.map((c) => c.argv), [
      [EXE, 'minutes', 'get', '--meeting-id', 'm-early', '--format', 'json'],
      [EXE, 'minutes', 'get', '--meeting-id', 'm-late', '--format', 'json'],
    ])
    check('minutes uses the same resolved executable as list-ended', [fake.listCalls[0]?.argv[0], fake.minuteCalls[0]?.argv[0], fake.minuteCalls[1]?.argv[0]], [EXE, EXE, EXE])
    const serialized = JSON.stringify(result)
    check('raw minute ids, summary_points, todos and participants never reach the result', /RAW_POINT|RAW_TODO|RAW_MINUTE_ID|RAW_PARTICIPANT/.test(serialized), false)
  })

  await scenario('minutes get stdout skips an unrelated envelope before the real minutes payload', async () => {
    const fake = makeScriptedSubprocess({
      list: () => ({ stdout: listStdout([rawMeeting('elapsed-first', FROM + 3600_000, FROM + 4200_000, '先打印进度再给纪要')]) }),
      minutes: () => ({
        stdout: '{"data":{"elapsed":1}}\n' + minutesEnvelope([minutesOf('会议摘要：后续真实纪要仍可用。')]),
      }),
    })
    const result = await collectMeetings({ subprocess: fake, date: DAY })
    check('unrelated envelope followed by real minutes still yields summary ok', [
      result.ok, result.meetings.map((m) => m.summaryStatus), result.meetings[0]?.summary,
    ], [true, ['ok'], '后续真实纪要仍可用。'])
  })

  await scenario('per-meeting timeout marks one meeting unavailable and continues to the next', async () => {
    const fake = makeScriptedSubprocess({
      list: () => ({ stdout: listStdout([rawMeeting('slow', FROM + 3600_000, FROM + 4200_000, '慢会'), rawMeeting('next', FROM + 7200_000, FROM + 7800_000, '下一场')]) }),
      minutes: (request) => {
        if (minuteId(request) === 'slow') return { hang: true }
        return { stdout: minutesEnvelope([minutesOf('会议摘要：下一场仍可读')]) }
      },
    })
    const safeTimeout = setTimeout(() => { throw new Error('collectMeetings did not settle after per-meeting timeout') }, 2000)
    let result
    try { result = await collectMeetings({ subprocess: fake, date: DAY, summaryMeetingTimeoutMs: 35, summaryTimeoutMs: 1500 }) }
    finally { clearTimeout(safeTimeout) }
    check('single slow minutes only makes that meeting unavailable, next meeting succeeds', [result.ok, result.meetings.map((m) => m.summaryStatus), result.meetings[1].summary], [true, ['unavailable', 'ok'], '下一场仍可读'])
    check('the slow meeting is terminated through its request signal and the next still spawns', [fake.minuteCalls.length, fake.minuteCalls[0]?.signal?.aborted, fake.minuteCalls.map(minuteId)], [2, true, ['slow', 'next']])
  })

  await scenario('total minutes budget stops the remaining meetings without spawning them', async () => {
    const ids = ['total-1', 'total-2', 'total-3']
    const fake = makeScriptedSubprocess({
      list: () => ({ stdout: listStdout(ids.map((id, i) => rawMeeting(id, FROM + (i + 1) * 3600_000, FROM + (i + 1) * 3600_000 + 600_000, id))) }),
      minutes: () => ({ hang: true }),
    })
    const result = await collectMeetings({ subprocess: fake, date: DAY, summaryTimeoutMs: 40, summaryMeetingTimeoutMs: 5000 })
    check('budget exhaustion marks current and remaining meetings unavailable', [result.ok, result.meetings.map((m) => m.summaryStatus), result.meetings.map((m) => m.summary)], [true, ['unavailable', 'unavailable', 'unavailable'], ['', '', '']])
    check('only the in-flight minutes command was spawned before the total budget expired', [fake.minuteCalls.map(minuteId), fake.minuteCalls[0]?.signal?.aborted], [['total-1'], true])
  })

  await scenario('500246 quota stops enrichment early; a successful summary mentioning it does not', async () => {
    const ids = ['quota-1', 'quota-2', 'quota-3']
    const makeFake = (firstReply) => makeScriptedSubprocess({
      list: () => ({ stdout: listStdout(ids.map((id, i) => rawMeeting(id, FROM + (i + 1) * 3600_000, FROM + (i + 1) * 3600_000 + 600_000, id))) }),
      minutes: (request) => (minuteId(request) === 'quota-1' ? firstReply : { stdout: minutesEnvelope([minutesOf('会议摘要：不应被调用')]) }),
    })
    const quotaFail = makeFake({ exitCode: 1, stdout: '', stderr: 'API error 500246: 使用次数已达今日上限' })
    const quotaResult = await collectMeetings({ subprocess: quotaFail, date: DAY })
    check('nonzero minutes with quota error stops immediately and marks all remaining unavailable', [quotaResult.ok, quotaResult.meetings.map((m) => m.summaryStatus), quotaFail.minuteCalls.map(minuteId)], [true, ['unavailable', 'unavailable', 'unavailable'], ['quota-1']])

    const quotaBadJson = makeFake({ exitCode: 0, stdout: 'not json: 使用次数已达今日上限', stderr: '' })
    const badJsonResult = await collectMeetings({ subprocess: quotaBadJson, date: DAY })
    check('exit 0 but unparseable minutes with quota wording also stops spawning', [badJsonResult.ok, badJsonResult.meetings.map((m) => m.summaryStatus), quotaBadJson.minuteCalls.map(minuteId)], [true, ['unavailable', 'unavailable', 'unavailable'], ['quota-1']])

    const harmless = makeFake({ exitCode: 0, stdout: minutesEnvelope([minutesOf('会议摘要：编号500246只是正常正文，不是额度错误。')]), stderr: '' })
    const harmlessResult = await collectMeetings({ subprocess: harmless, date: DAY })
    check('a valid successful minutes body containing 500246 does not trigger the quota stop', [harmlessResult.meetings.map((m) => m.summaryStatus), harmless.minuteCalls.length, harmlessResult.meetings[0].summary.includes('500246')], [['ok', 'ok', 'ok'], 3, true])

    for (const [label, stderr] of [
      ['trace id trace_id 15002460', 'minutes failed: trace_id 15002460'],
      ['alphanumeric token x500246y', 'minutes failed: x500246y'],
    ]) {
      const lookalike = makeFake({ exitCode: 1, stdout: '', stderr })
      const lookalikeResult = await collectMeetings({ subprocess: lookalike, date: DAY })
      check(`${label} is not the 500246 quota code and later meetings still run`, [
        lookalikeResult.meetings.map((m) => m.summaryStatus), lookalike.minuteCalls.map(minuteId),
        lookalikeResult.meetings[1]?.summary,
      ], [['unavailable', 'ok', 'ok'], ids, '不应被调用'])
    }

    const standalone = makeFake({ exitCode: 1, stdout: '', stderr: 'minutes failed: 错误码 500246' })
    const standaloneResult = await collectMeetings({ subprocess: standalone, date: DAY })
    check('standalone numeric 500246 with an error label still stops all later meetings', [
      standaloneResult.meetings.map((m) => m.summaryStatus), standalone.minuteCalls.map(minuteId),
    ], [['unavailable', 'unavailable', 'unavailable'], ['quota-1']])
  })

  await scenario('minutes spawn and done failures affect only that meeting', async () => {
    const ids = ['bad-spawn', 'bad-done', 'still-ok']
    const fake = makeScriptedSubprocess({
      list: () => ({ stdout: listStdout(ids.map((id, i) => rawMeeting(id, FROM + (i + 1) * 3600_000, FROM + (i + 1) * 3600_000 + 600_000, id))) }),
      minutes: (request) => {
        const id = minuteId(request)
        if (id === 'bad-spawn') return { spawnError: new Error('spawn EACCES') }
        if (id === 'bad-done') return { doneError: new Error('ipc broken') }
        return { stdout: minutesEnvelope([minutesOf('会议摘要：第三场成功')]) }
      },
    })
    const result = await collectMeetings({ subprocess: fake, date: DAY })
    check('spawn/done failures become unavailable without failing the meeting list or later minutes', [result.ok, result.meetings.map((m) => m.summaryStatus), result.meetings[2].summary, fake.minuteCalls.map(minuteId)], [true, ['unavailable', 'unavailable', 'ok'], '第三场成功', ids])
  })

  await scenario('caller abort during minutes rejects and stops further minutes spawns', async () => {
    const controller = new AbortController()
    const fake = makeScriptedSubprocess({
      list: () => ({ stdout: listStdout([rawMeeting('abort-1', FROM + 3600_000, FROM + 4200_000, '一'), rawMeeting('abort-2', FROM + 7200_000, FROM + 7800_000, '二')]) }),
      minutes: () => { setTimeout(() => controller.abort(), 15); return { hang: true, hangMode: 'ignore' } },
    })
    let caught = null
    try { await collectMeetings({ subprocess: fake, date: DAY, signal: controller.signal }) } catch (error) { caught = error }
    check('caller abort during minutes rejects with AbortError and spawns no later minutes', [caught?.name, fake.minuteCalls.map(minuteId)], ['AbortError', ['abort-1']])
  })

  await scenario('list-ended failure bypasses minutes enrichment entirely', async () => {
    const fake = makeScriptedSubprocess({ list: () => ({ exitCode: 1, stderr: "please use 'tmeet auth login'" }) })
    const result = await collectMeetings({ subprocess: fake, date: DAY })
    check('list failure returns the original failure shape and never spawns minutes', [result, fake.minuteCalls.length], [{ ok: false, meetings: [], code: 'not-logged-in', error: expect_auth_hint() }, 0])
  })

  await scenario('minutes enrichment is capped at the first 20 meetings in start order', async () => {
    const many = Array.from({ length: 21 }, (_, i) => rawMeeting(`cap-${String(i + 1).padStart(2, '0')}`, FROM + (i + 1) * 3600_000, FROM + (i + 1) * 3600_000 + 600_000, `会-${i + 1}`))
    const fake = makeScriptedSubprocess({
      list: () => ({ stdout: listStdout([...many].reverse()) }),
      minutes: (request) => ({ stdout: minutesEnvelope([minutesOf(`会议摘要：摘要-${minuteId(request)}`)]) }),
    })
    const result = await collectMeetings({ subprocess: fake, date: DAY })
    check('all 21 meetings are still listed, but only the first 20 spawn minutes get', [result.ok, result.meetings.length, fake.minuteCalls.length], [true, 21, 20])
    check('the 21st meeting is unavailable without calling minutes; the 20th is ok', [result.meetings[19].summaryStatus, result.meetings[19].summary, result.meetings[20].summaryStatus, result.meetings[20].summary], ['ok', '摘要-cap-20', 'unavailable', ''])
    check('minutes cap follows start order of the sorted list', [fake.minuteCalls[0] && minuteId(fake.minuteCalls[0]), minuteId(fake.minuteCalls[19])], ['cap-01', 'cap-20'])
  })

  // -------------------------------------------------------- host build ------
  await scenario('real plugin build stores safe summaries, renders them and keeps good saved summaries on transient minutes failure', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'dr-summary-host-'))
    const pluginSrc = fileURLToPath(new URL('..', import.meta.url))
    const profileModules = join(homedir(), '.dsh/profiles/desktop/node_modules')
    let host = null
    try {
      const pluginDir = join(scratch, 'plugin')
      cpSync(pluginSrc, pluginDir, { recursive: true, filter: (src) => !src.includes('/node_modules/') && !src.includes('/.git/') })
      mkdirSync(join(pluginDir, 'node_modules', '@deepseek-ai'), { recursive: true })
      symlinkSync(join(profileModules, '@deepseek-ai/schemastery'), join(pluginDir, 'node_modules', '@deepseek-ai/schemastery'))
      const toolsStub = join(pluginDir, 'node_modules', '@deepseek-ai/dsh-tools')
      mkdirSync(toolsStub, { recursive: true })
      writeFileSync(join(toolsStub, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', exports: { '.': './index.js' } }))
      writeFileSync(join(toolsStub, 'index.js'), 'export function defineTool(options) { return { name: options.name, description: options.description, parameters: options.parameters, output: options.output, execute: options.execute } }\n')
      const plugin = await import(pathToFileURL(join(pluginDir, 'index.js')).href)

      let phase = 'ok'
      const rawSessions = {
        async listSessions() { return [] },
        async readTitleSnapshots(ids) { return ids.map(() => ({ status: 'fulfilled', value: { title: '' } })) },
        async readSession() { return { events: [] } },
      }
      const subprocess = makeScriptedSubprocess({
        list: () => phase === 'list-fail'
          ? { exitCode: 1, stderr: "please use 'tmeet auth login'" }
          : { stdout: listStdout([rawMeeting('host-a', HOST_START, HOST_END, '周会')]) },
        minutes: () => {
          if (phase === 'minutes-fail') return { exitCode: 1, stdout: '', stderr: 'network unreachable' }
          if (phase === 'empty') return { stdout: minutesEnvelope([]) }
          return { stdout: minutesEnvelope([
            minutesOf('会议摘要：旧摘要', { created_at: HOST_START }),
            minutesOf('会议摘要：确认发布风险，周四前给出回滚方案。', { created_at: HOST_START + 5000 }),
          ]) }
        },
      })
      const backing = new Map()
      const state = { routes: [], tools: [], disposers: [] }
      const makeTable = (map) => ({
        get: (key) => map.get(key),
        put: async (key, value) => { map.set(key, value) },
        delete: async (key) => { map.delete(key) },
        update: async (key, fn) => { map.set(key, fn(map.get(key))) },
        keys: () => [...map.keys()],
        entries: () => map.entries(),
        values: () => map.values(),
        get size() { return map.size },
      })
      const logger = { info() {}, warn() {}, error() {}, debug() {} }
      const effect = (fn) => { const cleanup = fn(); if (typeof cleanup === 'function') state.disposers.push(cleanup); return () => {} }
      const makeContext = (extra) => ({
        ...extra,
        logger,
        effect,
        provide() {},
        get: (name) => extra[name],
        inject(deps, callback) {
          const enriched = { ...extra }
          if (deps.includes('tools')) enriched.tools = { register(def) { state.tools.push(def); return () => {} } }
          if (deps.includes('commands')) enriched.commands = { register() { return () => {} } }
          if (deps.includes('webServer')) enriched.webServer = { register(route) { state.routes.push(route); return () => {} } }
          if (deps.includes('connection')) enriched.connection = { requestRejection() { return undefined } }
          return callback(makeContext(enriched))
        },
      })
      const storageDomain = {
        async open() {
          return {
            table(name) { if (!backing.has(name)) backing.set(name, new Map()); return makeTable(backing.get(name)) },
            async close() {},
          }
        },
      }
      const ctx = makeContext({
        subprocess,
        connection: { requestRejection() { return undefined } },
        sessionQuery: rawSessions,
        storageDomain,
      })
      // 0.6.0 storage isolation: the plugin's openStore auto backend reads
      // DSH_DAILY_REPORT_DB at apply() time, so point it at a private sqlite
      // database inside this scenario's scratch dir (never the real
      // ~/.dsh/storages/daily_report.db) for the duration of apply. The fake
      // storageDomain above is therefore never consulted.
      const storeDb = join(scratch, 'store', 'daily_report.db')
      const storeJson = join(scratch, 'store', 'daily_report.json')
      const prevDb = process.env.DSH_DAILY_REPORT_DB
      const prevJson = process.env.DSH_DAILY_REPORT_JSON
      process.env.DSH_DAILY_REPORT_DB = storeDb
      process.env.DSH_DAILY_REPORT_JSON = storeJson
      try {
        await plugin.apply(ctx, plugin.Config({ scheduleEnabled: false, pushEnabled: false, calendarEnabled: false }))
      } finally {
        if (prevDb === undefined) delete process.env.DSH_DAILY_REPORT_DB
        else process.env.DSH_DAILY_REPORT_DB = prevDb
        if (prevJson === undefined) delete process.env.DSH_DAILY_REPORT_JSON
        else process.env.DSH_DAILY_REPORT_JSON = prevJson
      }
      const route = state.routes.find((r) => r.path === '/daily-report/api')
      check('real plugin entry registers its api prefix route', Boolean(route?.handler), true)
      async function api(method, path, body) {
        const req = { method, url: `/daily-report/api/${path}`, headers: {} }
        if (body !== undefined) {
          const bytes = Buffer.from(JSON.stringify(body))
          req[Symbol.asyncIterator] = async function* () { yield bytes }
        }
        const response = { status: null, body: '' }
        await route.handler(req, { writeHead(status) { response.status = status }, end(chunk) { response.body = String(chunk ?? '') } })
        try { response.json = JSON.parse(response.body) } catch { response.json = undefined }
        return response
      }
      host = { async dispose() { for (const cleanup of state.disposers.splice(0).reverse()) { try { await cleanup() } catch { /* teardown */ } } } }

      const first = await api('POST', 'build', { date: HOST_DAY })
      const firstReport = first.json?.report
      const firstSnap = firstReport?.snapshot?.meetings?.[0]
      check('first real build succeeds with renderVersion 10 and one summary-ok meeting', [first.status, first.json?.ok, firstReport?.renderVersion, firstSnap?.summaryStatus, firstSnap?.summary], [200, true, 10, 'ok', '确认发布风险，周四前给出回滚方案。'])
      check('stored snapshot meeting has only the five original fields plus summary fields', Object.keys(firstSnap ?? {}), ['id', 'subject', 'start', 'end', 'durationMinutes', 'summary', 'summaryStatus'])
      check('stored snapshot never carries raw minutes fields', /RAW_POINT|RAW_TODO|RAW_MINUTE_ID|RAW_PARTICIPANT/.test(JSON.stringify(firstReport?.snapshot)), false)
      check('first markdown shows the summary as an exact two-space nested child under the unchanged meeting row', firstReport?.markdown?.includes(`${ROW_A}\n  - 会议摘要：确认发布风险，周四前给出回滚方案。`), true)
      check('meetingStatus records ok and the meeting count', [firstReport?.snapshot?.meetingStatus?.ok, firstReport?.snapshot?.meetingStatus?.code, firstReport?.snapshot?.meetingStatus?.count, firstReport?.snapshot?.meetingStatus?.error], [true, 'ok', 1, ''])
      check('build spawned exactly one minutes get with the raw host meeting id', [subprocess.minuteCalls.length, subprocess.minuteCalls[0]?.argv], [1, [EXE, 'minutes', 'get', '--meeting-id', 'host-a', '--format', 'json']])

      phase = 'minutes-fail'
      const second = await api('POST', 'build', { date: HOST_DAY })
      const secondSnap = second.json?.report?.snapshot?.meetings?.[0]
      check('transient minutes failure keeps the previously saved usable summary and ok status', [second.status, second.json?.ok, secondSnap?.summary, secondSnap?.summaryStatus, second.json?.report?.snapshot?.meetingStatus?.ok], [200, true, '确认发布风险，周四前给出回滚方案。', 'ok', true])
      check('markdown after transient minutes failure still shows the saved summary, not failure wording', [second.json?.report?.markdown?.includes('确认发布风险，周四前给出回滚方案。'), second.json?.report?.markdown?.includes('会议纪要暂时读取失败')], [true, false])

      phase = 'empty'
      const third = await api('POST', 'build', { date: HOST_DAY })
      const thirdSnap = third.json?.report?.snapshot?.meetings?.[0]
      check('a fresh empty-minutes result overrides an older saved summary with the empty state', [third.status, thirdSnap?.summary, thirdSnap?.summaryStatus, thirdSnap?.summaryStatus === 'empty'], [200, '', 'empty', true])
      check('fresh empty markdown uses the exact empty-minutes child, not the old summary', [third.json?.report?.markdown?.includes(`${ROW_A}\n  - 暂无会议纪要（腾讯会议未生成元宝纪要）`), third.json?.report?.markdown?.includes('确认发布风险')], [true, false])

      phase = 'list-fail'
      const fourth = await api('POST', 'build', { date: HOST_DAY })
      const fourthSnap = fourth.json?.report?.snapshot?.meetings?.[0]
      const fourthStatus = fourth.json?.report?.snapshot?.meetingStatus
      check('list failure does not fail the build and preserves the previous meetings snapshot', [fourth.status, fourth.json?.ok, fourthSnap?.id, fourthSnap?.summaryStatus, fourthStatus?.ok, fourthStatus?.code], [200, true, 'host-a', 'empty', false, 'not-logged-in'])
      check('list failure records a safe Chinese error and does not re-run minutes', [typeof fourthStatus?.error === 'string' && fourthStatus.error.length > 0 && !fourthStatus.error.includes('tmeet auth login'), subprocess.minuteCalls.length], [true, 3])
      check('list failure build still renders the preserved meeting row', fourth.json?.report?.markdown?.includes(ROW_A), true)
    } finally {
      try { await host?.dispose() } catch { /* best-effort teardown */ }
      rmSync(scratch, { recursive: true, force: true })
    }
  })
}

function expect_auth_hint() {
  // The collector returns clipped CLI stderr for list-ended auth failures.
  return "please use 'tmeet auth login'"
}

await rendererScenarios()
await clientScenarios()
if (!process.argv.includes('--render-only')) await backendScenarios()

console.log(`\n${checks} checks, ${checks - failures} ok, ${failures} FAIL`)
if (failures > 0) process.exitCode = 1
