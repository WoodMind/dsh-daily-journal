/**
 * 0.6.1 导出管线独立回归（e-test 写，不改产品源码）。
 *
 * 通过真实插件的 web 路由驱动导出，隔离 scratch sqlite；fake subprocess 提供
 * 会话/提交/会议数据，绝不触真实网络、git、Calendar 或 tmeet。
 * 覆盖 e-backend 合同：
 *   - 文件名：单日 `日报-<date>.{md,docx,csv,xlsx,ics}`、范围 `日报-<from}至<to>.<ext>`、
 *     全量 `日报-全部.xlsx`；
 *   - CSV 单表五列（分类,类型,时间,来源,内容）、BOM、无「历史日报」混表、剥反引号/星号；
 *   - xlsx 日报 sheet 同五列；多日/全量才加「历史日报」sheet（日期/今日要点（摘要）/完成/在做/风险）；
 *   - md/docx/csv/xlsx 用 record.snapshot + live entries/repos/categories 重渲；manualMarkdown 存在时 md/docx 原样优先；
 *   - ics 文件名 `日报-<date>.ics`，内容由 lib/ics 负责；
 *   - 空报告日不产生 CSV 行（今日要点可能 0 条）。
 * 独立边界：
 *   - range/all 空集报错、格式缺省、dir override、分类重命名后重渲、会议行/纪要行、
 *     会话行（excerpt 或 N 轮对话）、风险点行、手写条目/待办/提交/备注行。
 */
import { mkdtempSync, cpSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { simulatePlatform } from './support/platform.mjs'

const PLUGIN_SRC = fileURLToPath(new URL('..', import.meta.url))
const PROFILE = join(homedir(), '.dsh/profiles/desktop/node_modules')
const SCRATCH = mkdtempSync(join(tmpdir(), 'dailytest-061-export-'))
const PLUGIN_DIR = join(SCRATCH, 'plugin')
const OUT = join(SCRATCH, 'export-out')
mkdirSync(OUT, { recursive: true })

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

// 0.6.0 storage isolation: private sqlite inside scratch, never the real store.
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
function includesText(name, haystack, needle) {
  check(name, String(haystack).includes(needle), `missing ${JSON.stringify(needle)}`)
}
function excludesText(name, haystack, needle) {
  check(name, !String(haystack).includes(needle), `unexpected ${JSON.stringify(needle)}`)
}

const plugin = await import(pathToFileURL(join(PLUGIN_DIR, 'index.js')).href)

// A second handle onto the SAME scratch database (WAL keeps it in sync).
const { openSqliteStore: openInspectStore } = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/sqlite-store.js')).href)
const { dailyReportDomain: inspectDomain } = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/domain.js')).href)
const inspectStore = openInspectStore({ path: STORE_DB, specs: inspectDomain.tables })
process.on('exit', () => { try { inspectStore.close() } catch { /* already closed */ } })

const recorded = { tools: [], routes: [], commands: [], schedules: [], effects: [] }
const tables = new Map()
const makeTable = () => {
  const map = new Map()
  tables.set(map, true)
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
const namedTables = new Map()
const domain = {
  table: (name) => {
    if (!namedTables.has(name)) namedTables.set(name, makeTable())
    return namedTables.get(name)
  },
  close: async () => {},
}

// ---------------------------------------------------------------------------
// Fixtures: one rich day (D1), one light day (D2), one empty day (D3).
// ---------------------------------------------------------------------------
const DAY1 = '2026-12-15'
const DAY2 = '2026-12-16'
const DAY3 = '2026-12-17'
const HOUR = 3600000
const at = (day, hour) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`).getTime()

// git log stub output: hash \x1f iso \x1f subject, records separated by \x1e
const GIT_FIELD = '\u001f'
const GIT_RECORD = '\u001e'
const gitLogFor = (day) =>
  [
    `a1b2c3d${GIT_FIELD}${new Date(`${day}T10:30:00`).toISOString()}${GIT_FIELD}feat: 重写导出面板${GIT_RECORD}`,
    `d4e5f6a${GIT_FIELD}${new Date(`${day}T14:00:00`).toISOString()}${GIT_FIELD}fix: \`修\`好**对账**表`,
  ].join('') + GIT_RECORD

const sessionsByCwd = new Map()
function seedSession(cwd, day, opts = {}) {
  const id = opts.id ?? `sess-${cwd}-${day}`
  const events = [
    { time: at(day, 9), type: 'session/start', data: {} },
    { time: at(day, 9, 0), type: 'user/message', data: { content: [{ type: 'text', text: opts.prompt ?? '帮我看下这个导出' }] } },
    { time: at(day, 10), type: 'turn/start', data: {} },
    { time: at(day, 10), type: 'tool/call', data: { name: 'bash', arguments: JSON.stringify({ command: 'git status' }) } },
    { time: at(day, 11), type: 'turn/end', data: { reason: 'end_turn' } },
    { time: at(day, 11), type: 'session/end-seed', data: { reason: 'finished' } },
  ]
  if (opts.todos) {
    events.push({ time: at(day, 12), type: 'todo/write', data: { todos: opts.todos } })
  }
  sessionsByCwd.set(`${cwd}|${day}`, { id, cwd, events })
  return id
}
const WORK_CWD = '/Users/liyu/work/health-finances'
const STUDY_CWD = '/Users/liyu/study/notes'
const RESEARCH_CWD = '/Users/liyu/research/papers'

seedSession(WORK_CWD, DAY1, {
  id: 'sess-work-1',
  prompt: '重写导出面板',
  todos: [
    { content: '完成待办：导出面板联调', status: 'completed' },
    { content: '补一条回滚说明', status: 'in_progress' },
  ],
})
seedSession(STUDY_CWD, DAY1, { id: 'sess-study-1', prompt: '学习 sqlite WAL' })
seedSession(WORK_CWD, DAY2, { id: 'sess-work-2', prompt: '修导出命名' })

const tmeetMeetings = [
  { meeting_id: 'mt-1', meeting_code: '555666', subject: '导出联调会', start_time: at(DAY1, 15), end_time: at(DAY1, 16) },
]

const subprocessCalls = []
const subprocess = {
  async resolveExecutable(name) {
    if (name === 'git') return '/usr/bin/git'
    if (name === 'osascript') return '/usr/bin/osascript'
    if (name === 'tmeet') return '/stub/tmeet'
    return null
  },
  spawn(request) {
    subprocessCalls.push(request.argv ?? [])
    const argv = request.argv ?? []
    const exe = String(argv[0] ?? '')
    const stream = (text) => ({ readFrom: () => ({ text, nextOffset: text.length, lossy: false }) })
    if (/xcode-select$/.test(exe)) {
      return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream('/Applications/Xcode.app'), stderr: stream('') } }
    }
    if (/git$/.test(exe)) {
      const args = argv.slice(1)
      if (args.includes('rev-parse')) {
        return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream('true\n'), stderr: stream('') } }
      }
      if (args.includes('log')) {
        const day = DAY1
        return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream(gitLogFor(day)), stderr: stream('') } }
      }
    }
    if (/tmeet/.test(exe)) {
      const args = argv.slice(1)
      if (args[0] === 'meeting' && args[1] === 'list-ended') {
        return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream(JSON.stringify({ meeting_info_list: tmeetMeetings })), stderr: stream('') } }
      }
      if (args[0] === 'minutes' && args[1] === 'get') {
        return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream(JSON.stringify({ message: 'success', data: { minutes: [{ overview: '确定了导出命名规范与历史 sheet 结构。', summary_points: [] }] } })), stderr: stream('') } }
      }
      throw new Error(`unexpected tmeet argv: ${argv.join(' ')}`)
    }
    if (/osascript$/.test(exe)) {
      return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream('created\n'), stderr: stream('') } }
    }
    throw new Error(`unexpected real subprocess: ${argv.join(' ')}`)
  },
}

const tools = { register(def) { recorded.tools.push(def); return () => {} } }
const commands = { register(def) { recorded.commands.push(def); return () => {} } }
const schedule = {
  async list() { return { items: [], shown: 0, total: 0, limit: 200, offset: 0 } },
  async create(request) { recorded.schedules.push(request); return { record: request } },
}
const webServer = { register(route) { recorded.routes.push(route); return () => {} } }
const child = (extra) => ({
  effect(fn, label) { recorded.effects.push(label); const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
  provide() {},
  get(name) { return name === 'subprocess' ? subprocess : extra[name] },
  logger: console,
  ...extra,
})
const ctx = {
  logger: console,
  storageDomain: { async open() { return domain } },
  sessionQuery: {
    async listSessions() {
      return [...sessionsByCwd.values()].map((session) => ({
        header: { id: session.id, createdAt: at(session.cwd === WORK_CWD ? DAY1 : DAY2, 8), cwd: session.cwd },
      }))
    },
    async readTitleSnapshots(ids) {
      return ids.map((id) => {
        const session = [...sessionsByCwd.values()].find((item) => item.id === id)
        return { status: 'fulfilled', value: { title: session ? `会话 ${session.cwd.split('/').pop()}` : id } }
      })
    },
    async readSession(id) {
      const session = [...sessionsByCwd.values()].find((item) => item.id === id)
      return { events: session?.events ?? [] }
    },
  },
  effect(fn, label) { recorded.effects.push(label); const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
  provide() {},
  get(name) { return name === 'subprocess' ? subprocess : undefined },
  inject(deps, cb) {
    const extra = {}
    if (deps.includes('tools')) extra.tools = tools
    if (deps.includes('commands')) extra.commands = commands
    if (deps.includes('schedule')) extra.schedule = schedule
    if (deps.includes('webServer')) extra.webServer = webServer
    if (deps.includes('connection')) extra.connection = { requestRejection: () => undefined }
    return cb(child(extra))
  },
}
await plugin.apply(ctx, plugin.Config({}))
await new Promise((resolve) => setTimeout(resolve, 50))
const route = recorded.routes.find((r) => r.path === '/daily-report/api' || String(r.path).includes('daily-report'))
if (route === undefined) {
  console.error('route not registered:', recorded.routes.map((r) => r.path))
  process.exit(1)
}

async function api(method, path, body) {
  const out = { status: 0, headers: {}, text: '' }
  const init = { method, url: `/daily-report/api/${path}`, headers: { 'content-type': 'application/json' } }
  if (body !== undefined) {
    init[Symbol.asyncIterator] = async function* () {
      yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    }
  }
  await route.handler(init, {
    writeHead(status, headers) { out.status = status; out.headers = headers ?? {} },
    end(chunk) { out.text += chunk === undefined ? '' : String(chunk) },
  })
  let json
  try { json = JSON.parse(out.text) } catch { json = undefined }
  return { ...out, json }
}

const readJsonOk = (result) => result.status === 200 && result.json?.ok === true

// ---------------------------------------------------------------------------
// zip reader (independent of lib/docx.js / lib/xlsx.js internals)
// ---------------------------------------------------------------------------
function readZip(buffer) {
  let eocd = -1
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) return null
  const count = buffer.readUInt16LE(eocd + 10)
  let pointer = buffer.readUInt32LE(eocd + 16)
  const parts = new Map()
  for (let n = 0; n < count; n += 1) {
    const method = buffer.readUInt16LE(pointer + 10)
    const compressedSize = buffer.readUInt32LE(pointer + 20)
    const nameLength = buffer.readUInt16LE(pointer + 28)
    const extraLength = buffer.readUInt16LE(pointer + 30)
    const commentLength = buffer.readUInt16LE(pointer + 32)
    const localOffset = buffer.readUInt32LE(pointer + 42)
    const name = buffer.subarray(pointer + 46, pointer + 46 + nameLength).toString('utf8')
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const body = buffer.subarray(dataStart, dataStart + compressedSize)
    parts.set(name, method === 8 ? inflateRawSync(body).toString('utf8') : body.toString('utf8'))
    pointer += 46 + nameLength + extraLength + commentLength
  }
  return parts
}

// ---------------------------------------------------------------------------
// CSV parser (RFC 4180, independent)
// ---------------------------------------------------------------------------
function parseCsv(text) {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') { cell += '"'; i += 1 } else quoted = false
      } else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\r' && body[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i += 1 }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row) }
  return rows
}

// ---------------------------------------------------------------------------
// Setup: disable tmeet? No — we want a meeting in the rich day. Keep it on.
// Build the three days, add hand-written entries.
// ---------------------------------------------------------------------------
console.log('export-061: setup')
const offCheck = await api('GET', 'tmeet')
check('setup: tmeet enabled by default', offCheck.status === 200 && offCheck.json?.tmeet?.enabled === true, offCheck.text)

for (const day of [DAY1, DAY2, DAY3]) {
  const built = await api('POST', 'build', { date: day })
  check(`setup: build ${day} succeeds`, readJsonOk(built), `${built.status} ${built.text.slice(0, 200)}`)
}

const entriesSeed = [
  { date: DAY1, kind: 'done', category: 'work', text: '完成导出面板重写' },
  { date: DAY1, kind: 'done', category: 'study', text: '读完 WAL 论文' },
  { date: DAY1, kind: 'doing', category: 'work', text: '在做导出回归' },
  { date: DAY1, kind: 'note', category: 'work', text: '备注：明天补单测' },
  { date: DAY2, kind: 'done', category: 'work', text: '完成命名修复' },
]
for (const entry of entriesSeed) {
  const created = await api('POST', 'entries', entry)
  check(`setup: entry ${entry.kind}/${entry.category} on ${entry.date}`, readJsonOk(created), created.text.slice(0, 160))
}
// Rebuild DAY1 so entries are woven into the stored snapshot path.
const rebuild = await api('POST', 'build', { date: DAY1 })
check('setup: rebuild DAY1 after entries', readJsonOk(rebuild), rebuild.text.slice(0, 160))

// ---------------------------------------------------------------------------
// CSV contract
// ---------------------------------------------------------------------------
console.log('export-061: csv')
const csvRes = await api('POST', 'export', { date: DAY1, dir: OUT, format: 'csv' })
check('csv: export succeeds', readJsonOk(csvRes), csvRes.text.slice(0, 200))
const csvFile = csvRes.json?.file
check('csv: filename is 日报-<date>.csv', csvFile?.endsWith(`日报-${DAY1}.csv`), csvFile)
check('csv: file exists', existsSync(csvFile))
const csvText = readFileSync(csvFile, 'utf8')
check('csv: starts with BOM', csvText.charCodeAt(0) === 0xfeff)
check('csv: CRLF endings', csvText.includes('\r\n') && !/[^\r]\n/.test(csvText))
check('csv: trailing CRLF', csvText.endsWith('\r\n'))
const csvRows = parseCsv(csvText)
same('csv: header is the five columns', csvRows[0], ['分类', '类型', '时间', '来源', '内容'])
check('csv: every row has exactly five cells', csvRows.every((row) => row.length === 5), JSON.stringify(csvRows.filter((r) => r.length !== 5)))
check('csv: no 历史日报 mixed table', !csvText.includes('历史日报') && !csvRows.some((row) => row[0] === '日期' && row[1] === '今日要点（摘要）'))
const csvKinds = csvRows.slice(1).map((row) => `${row[0]}/${row[1]}`)
check('csv: carries 今日要点 rows', csvKinds.some((k) => k.endsWith('/今日要点')), csvKinds.join(','))
check('csv: carries 完成 rows from entries', csvRows.slice(1).some((row) => row[0] === '工作' && row[1] === '完成' && row[4] === '完成导出面板重写'))
check('csv: carries 在做 rows from entries', csvRows.slice(1).some((row) => row[0] === '工作' && row[1] === '在做' && row[4] === '在做导出回归'))
check('csv: carries 备注 rows from entries', csvRows.slice(1).some((row) => row[0] === '工作' && row[1] === '备注' && row[4] === '备注：明天补单测'))
check('csv: carries 待办 rows (completed)', csvRows.slice(1).some((row) => row[0] === '工作' && row[1] === '完成' && row[3] === '待办' && row[4] === '完成待办：导出面板联调'))
check('csv: carries 在做 rows (in_progress todo)', csvRows.slice(1).some((row) => row[0] === '工作' && row[1] === '在做' && row[3] === '待办' && row[4] === '补一条回滚说明'))
check('csv: carries 会话 rows', csvRows.slice(1).some((row) => row[1] === '在做' && row[3] === '会话' && /会话/.test(row[4])))
check('csv: carries 提交 rows', csvRows.slice(1).some((row) => row[1] === '完成' && row[3] === '提交' && /a1b2c3d/.test(row[4])))
check('csv: commit cell strips backticks and bold', csvRows.slice(1).some((row) => row[3] === '提交' && row[4] === 'd4e5f6a fix: 修好对账表'), JSON.stringify(csvRows.filter((r) => r[3] === '提交')))
check('csv: carries 会议 rows', csvRows.slice(1).some((row) => row[1] === '会议' && row[3] === '腾讯会议' && row[4] === '导出联调会'))
check('csv: carries 会议纪要 rows', csvRows.slice(1).some((row) => row[1] === '会议纪要' && row[3] === '腾讯会议' && /导出命名规范/.test(row[4])))
check('csv: no markdown backticks leak into cells', !csvText.includes('`'))
check('csv: time column carries the date', csvRows.slice(1).every((row) => /^\d{4}-\d{2}-\d{2}/.test(row[2])), JSON.stringify(csvRows.slice(1, 3)))

// Empty day (D3): no 今日要点 rows, but the export still writes the file.
const csvEmptyRes = await api('POST', 'export', { date: DAY3, dir: OUT, format: 'csv' })
check('csv: empty day export succeeds', readJsonOk(csvEmptyRes), csvEmptyRes.text.slice(0, 200))
const csvEmptyRows = parseCsv(readFileSync(csvEmptyRes.json.file, 'utf8'))
same('csv: empty day keeps only the header', csvEmptyRows, [['分类', '类型', '时间', '来源', '内容']])

// ---------------------------------------------------------------------------
// XLSX contract
// ---------------------------------------------------------------------------
console.log('export-061: xlsx')
const xlsxRes = await api('POST', 'export', { date: DAY1, dir: OUT, format: 'xlsx' })
check('xlsx: single-day export succeeds', readJsonOk(xlsxRes), xlsxRes.text.slice(0, 200))
const xlsxFile = xlsxRes.json?.file
check('xlsx: filename is 日报-<date>.xlsx', xlsxFile?.endsWith(`日报-${DAY1}.xlsx`), xlsxFile)
let xlsxParts = readZip(readFileSync(xlsxFile))
check('xlsx: single day has only the 日报 sheet', xlsxParts !== null && !xlsxParts.has('xl/worksheets/sheet2.xml'), xlsxParts ? [...xlsxParts.keys()].join(',') : 'null')
const sheet1 = xlsxParts?.get("xl/worksheets/sheet1.xml") ?? ""
includesText('xlsx: sheet carries the five-column header', sheet1, '>分类</t>')
includesText('xlsx: sheet carries 今日要点 rows', sheet1, '今日要点')
includesText('xlsx: sheet carries the commit text', sheet1, 'a1b2c3d feat: 重写导出面板')
excludesText('xlsx: sheet has no backticks', sheet1, '`')

const xlsxRangeRes = await api('POST', 'export', { date: DAY2, dir: OUT, format: 'xlsx', range: 'range', from: DAY1, to: DAY2 })
check('xlsx: range export succeeds', readJsonOk(xlsxRangeRes), xlsxRangeRes.text.slice(0, 200))
const xlsxRangeFile = xlsxRangeRes.json?.file
check('xlsx: range filename is 日报-<from}至<to>.xlsx', xlsxRangeFile?.endsWith(`日报-${DAY1}至${DAY2}.xlsx`), xlsxRangeFile)
let xlsxRangeParts = readZip(readFileSync(xlsxRangeFile))
check('xlsx: range adds the 历史日报 sheet', xlsxRangeParts !== null && xlsxRangeParts.has('xl/worksheets/sheet2.xml'), xlsxRangeParts ? [...xlsxRangeParts.keys()].join(',') : 'null')
const sheet2 = xlsxRangeParts?.get('xl/worksheets/sheet2.xml') ?? ''
includesText('xlsx: history sheet header carries 日期/今日要点（摘要）/完成/在做/风险', sheet2, '>日期</t>')
includesText('xlsx: history sheet carries both days', sheet2, `>${DAY1}</t>`)
includesText('xlsx: history sheet carries the second day', sheet2, `>${DAY2}</t>`)
check('xlsx: history sheet has one row per day plus header', (sheet2.match(/<row /g) ?? []).length === 3, String((sheet2.match(/<row /g) ?? []).length))

const xlsxAllRes = await api('POST', 'export', { date: DAY2, dir: OUT, format: 'xlsx', range: 'all' })
check('xlsx: all export succeeds', readJsonOk(xlsxAllRes), xlsxAllRes.text.slice(0, 200))
const xlsxAllFile = xlsxAllRes.json?.file
check('xlsx: all filename is 日报-全部.xlsx', xlsxAllFile?.endsWith('日报-全部.xlsx'), xlsxAllFile)
let xlsxAllParts = readZip(readFileSync(xlsxAllFile))
check('xlsx: all has both sheets', xlsxAllParts !== null && xlsxAllParts.has('xl/worksheets/sheet2.xml'), xlsxAllParts ? [...xlsxAllParts.keys()].join(',') : 'null')
const allSheet2 = xlsxAllParts?.get('xl/worksheets/sheet2.xml') ?? ''
check('xlsx: all history sheet covers every stored day', (allSheet2.match(/<row /g) ?? []).length >= 4, String((allSheet2.match(/<row /g) ?? []).length))

// ---------------------------------------------------------------------------
// Markdown / docx contract
// ---------------------------------------------------------------------------
console.log('export-061: md/docx')
const mdRes = await api('POST', 'export', { date: DAY1, dir: OUT })
check('md: default format is markdown', readJsonOk(mdRes), mdRes.text.slice(0, 200))
const mdFile = mdRes.json?.file
check('md: filename is 日报-<date>.md', mdFile?.endsWith(`日报-${DAY1}.md`), mdFile)
const mdText = readFileSync(mdFile, 'utf8')
includesText('md: carries the day heading', mdText, `# 日报 · ${DAY1}`)
includesText('md: carries the hand-written done line', mdText, '完成导出面板重写')
includesText('md: carries the commit subject', mdText, '重写导出面板')

const docxRes = await api('POST', 'export', { date: DAY1, dir: OUT, format: 'docx' })
check('docx: export succeeds', readJsonOk(docxRes), docxRes.text.slice(0, 200))
const docxFile = docxRes.json?.file
check('docx: filename is 日报-<date>.docx', docxFile?.endsWith(`日报-${DAY1}.docx`), docxFile)
const docxParts = readZip(readFileSync(docxFile))
check('docx: zip carries six parts', docxParts !== null && ['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml'].every((name) => docxParts.has(name)), docxParts ? [...docxParts.keys()].join(',') : 'null')
const docXml = docxParts?.get('word/document.xml') ?? ''
includesText('docx: document carries the hand-written line', docXml, '完成导出面板重写')
excludesText('docx: document has no <details> fold tags', docXml, '<details>')
excludesText('docx: document has no summary tag', docXml, '<summary>')

// manualMarkdown: md and docx prefer the stored manual body verbatim.
const editRes = await api('POST', 'report-edit', { date: DAY1, markdown: '# 手工日报\n\n- 手工完成项\n' })
check('manual: report-edit saves', readJsonOk(editRes), editRes.text.slice(0, 200))
const mdManualRes = await api('POST', 'export', { date: DAY1, dir: OUT })
check('manual: md export after edit succeeds', readJsonOk(mdManualRes), mdManualRes.text.slice(0, 200))
const mdManualText = readFileSync(mdManualRes.json.file, 'utf8')
check('manual: md export is the manual body verbatim', mdManualText === '# 手工日报\n\n- 手工完成项\n', JSON.stringify(mdManualText.slice(0, 80)))
const docxManualRes = await api('POST', 'export', { date: DAY1, dir: OUT, format: 'docx' })
check('manual: docx export after edit succeeds', readJsonOk(docxManualRes), docxManualRes.text.slice(0, 200))
const docxManualParts = readZip(readFileSync(docxManualRes.json.file))
const docxManualXml = docxManualParts?.get('word/document.xml') ?? ''
includesText('manual: docx export carries the manual body', docxManualXml, '手工完成项')
// csv/xlsx must NOT use manualMarkdown: they re-render from the snapshot.
const csvAfterEditRes = await api('POST', 'export', { date: DAY1, dir: OUT, format: 'csv' })
const csvAfterEditText = readFileSync(csvAfterEditRes.json.file, 'utf8')
excludesText('manual: csv export ignores manualMarkdown', csvAfterEditText, '手工完成项')
check('manual: csv export still carries the real entries', csvAfterEditText.includes('完成导出面板重写'))

// Reset the manual edit so later sections see the rendered body.
const resetRes = await api('POST', 'report-edit', { date: DAY1, reset: true })
check('manual: reset clears manualMarkdown', readJsonOk(resetRes), resetRes.text.slice(0, 200))

// ---------------------------------------------------------------------------
// ICS contract
// ---------------------------------------------------------------------------
console.log('export-061: ics')
// The route writes the ICS and then asks the macOS Calendar adapter to add
// the event; the subprocess above is the osascript stub, so this call stands
// in for a macOS host and the rest of the script keeps the real platform.
const restoreCalendarHost = simulatePlatform('darwin')
const icsRes = await api('POST', 'ics', { date: DAY1, dir: OUT })
restoreCalendarHost()
check('ics: sync succeeds', icsRes.status === 200 && icsRes.json?.ok === true, icsRes.text.slice(0, 200))
const icsFile = icsRes.json?.file
check('ics: filename is 日报-<date>.ics', icsFile?.endsWith(`日报-${DAY1}.ics`), icsFile)
const icsText = readFileSync(icsFile, 'utf8')
includesText('ics: carries VCALENDAR', icsText, 'BEGIN:VCALENDAR')
includesText('ics: carries the all-day DTSTART', icsText, 'DTSTART;VALUE=DATE:20261215')
includesText('ics: DTEND is the next day', icsText, 'DTEND;VALUE=DATE:20261216')
includesText('ics: carries the report date in SUMMARY', icsText, 'SUMMARY:')
includesText('ics: carries the hand-written done line in DESCRIPTION', icsText, '完成导出面板重写')
includesText('ics: carries the meeting in DESCRIPTION', icsText, '导出联调会')

// ---------------------------------------------------------------------------
// Scope errors and boundaries
// ---------------------------------------------------------------------------
console.log('export-061: boundaries')
const missingRes = await api('POST', 'export', { date: '2020-01-01', dir: OUT })
check('scope: missing single-day report is a 500 with a clear message', missingRes.status === 500 && /no report for 2020-01-01/.test(missingRes.text), `${missingRes.status} ${missingRes.text.slice(0, 160)}`)

const emptyRangeRes = await api('POST', 'export', { date: DAY1, dir: OUT, format: 'csv', range: 'range', from: '2020-01-01', to: '2020-01-02' })
check('scope: empty range is rejected', emptyRangeRes.status === 500 && /no report between 2020-01-01 and 2020-01-02/.test(emptyRangeRes.text), `${emptyRangeRes.status} ${emptyRangeRes.text.slice(0, 160)}`)

const badRangeRes = await api('POST', 'export', { date: DAY1, dir: OUT, format: 'csv', range: 'nonsense' })
check('scope: unknown range kind falls back to single day', readJsonOk(badRangeRes), `${badRangeRes.status} ${badRangeRes.text.slice(0, 160)}`)

const csvRangeRes = await api('POST', 'export', { date: DAY2, dir: OUT, format: 'csv', range: 'range', from: DAY1, to: DAY2 })
check('csv: range export succeeds', readJsonOk(csvRangeRes), csvRangeRes.text.slice(0, 200))
check('csv: range filename is 日报-<from}至<to>.csv', csvRangeRes.json?.file?.endsWith(`日报-${DAY1}至${DAY2}.csv`), csvRangeRes.json?.file)
const csvRangeRows = parseCsv(readFileSync(csvRangeRes.json.file, 'utf8'))
const csvRangeDates = new Set(csvRangeRows.slice(1).map((row) => row[2].slice(0, 10)))
check('csv: range covers both days', csvRangeDates.has(DAY1) && csvRangeDates.has(DAY2), [...csvRangeDates].join(','))
check('csv: range keeps a single five-column table', csvRangeRows.every((row) => row.length === 5))

const csvAllRes = await api('POST', 'export', { date: DAY2, dir: OUT, format: 'csv', range: 'all' })
check('csv: all export succeeds', readJsonOk(csvAllRes), csvAllRes.text.slice(0, 200))
check('csv: all filename is 日报-全部.csv', csvAllRes.json?.file?.endsWith('日报-全部.csv'), csvAllRes.json?.file)

// Category rename re-renders the table with the new label.
const renameRes = await api('POST', 'categories', { op: 'rename', key: 'work', label: '工作任务' })
check('categories: rename work succeeds', readJsonOk(renameRes), renameRes.text.slice(0, 160))
const csvRenamedRes = await api('POST', 'export', { date: DAY1, dir: OUT, format: 'csv' })
const csvRenamedText = readFileSync(csvRenamedRes.json.file, 'utf8')
includesText('categories: renamed label appears in the CSV', csvRenamedText, '工作任务')
excludesText('categories: old label is gone from the CSV', csvRenamedText, ',工作,')

console.log('')
console.log(`export-061: ${checks} checks, ${checks - failures} ok, ${failures} FAIL`)
process.exitCode = failures === 0 ? 0 : 1
