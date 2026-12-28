/**
 * 0.5.0 independent routing / privacy regression.
 *
 * Drives the real plugin through its web routes and an in-memory
 * storage-domain. Every outbound webhook and calendar call is captured by a
 * fake; no real network, subprocess or tmeet call is possible from this file.
 */
import { mkdtempSync, cpSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { simulatePlatform } from './support/platform.mjs'

const PLUGIN_SRC = fileURLToPath(new URL('..', import.meta.url))
const PROFILE = join(homedir(), '.dsh/profiles/desktop/node_modules')
const SCRATCH = mkdtempSync(join(tmpdir(), 'dailytest-050-'))
const PLUGIN_DIR = join(SCRATCH, 'plugin')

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
writeFileSync(
  join(stub, 'index.js'),
  'export function defineTool(options) { return options }\n',
)
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))

// 0.6.0 storage isolation: point the plugin's `openStore` auto backend at a
// private sqlite database inside this test's scratch dir (never the real
// ~/.dsh/storages/daily_report.db) and restore the env on exit.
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

// A second handle onto the SAME scratch database the plugin opened. `openStore`
// auto now picks this private sqlite file (the fake in-memory storageDomain is
// never consulted), so the persistence/fixture assertions below read and write
// the real store. WAL keeps this connection in sync with the plugin's.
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
const tableOf = (name) => namedTables.get(name)

// Fake subprocess: osascript is scripted; tmeet must never be invoked.
const subprocessCalls = []
const subprocess = {
  async resolveExecutable(name) {
    if (name === 'osascript') return '/usr/bin/osascript'
    return null
  },
  spawn(request) {
    subprocessCalls.push(request.argv)
    const exe = String(request.argv?.[0] ?? '')
    if (/osascript$/.test(exe)) {
      const stream = (text) => ({ readFrom: () => ({ text, nextOffset: text.length, lossy: false }) })
      return {
        done: Promise.resolve({ exitCode: 0, signal: null }),
        collected: { stdout: stream('created\n'), stderr: stream('') },
      }
    }
    throw new Error(`unexpected real subprocess: ${request.argv?.join(' ')}`)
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
    async listSessions() { return [] },
    async readTitleSnapshots(ids) { return ids.map(() => ({ status: 'rejected' })) },
    async readSession() { return { events: [] } },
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

// Outbound push fake. Captures the exact body each target would receive.
const pushes = []
let pushReply = { status: 200, body: '{"ok":true}' }
globalThis.fetch = async (url, init) => {
  pushes.push({ url: String(url), init, body: JSON.parse(String(init?.body ?? 'null')) })
  const reply = pushReply
  return { ok: reply.status < 400, status: reply.status, statusText: '', text: async () => reply.body }
}

// The plugin starts from a clean in-memory store. Disable meeting collection
// before any build so no tmeet subprocess is ever requested.
const off = await api('POST', 'tmeet', { enabled: false })
check('setup: tmeet disabled through the API', off.status === 200 && off.json?.tmeet?.enabled === false, off.text)

// ------------------------------------------------------------ test sections ---
// Tests are appended below as the 0.5.0 routes land.

const DAY = '2026-12-15'
const DAY2 = '2026-12-16'
const readJsonOk = (result) => result.status === 200 && result.json?.ok === true

async function listEntries(date) {
  const result = await api('GET', `entries?date=${date}`)
  return result.json?.entries ?? []
}
async function getCategories() {
  const result = await api('GET', 'categories')
  return result.json
}
async function getReport(date) {
  const result = await api('GET', `get?date=${date}`)
  return result.json?.report
}

// ------------------------------------------------------ entries CRUD (0.5.0) ---
let r = await api('GET', 'categories')
const DEFAULT_CATEGORIES = [
  { key: 'work', label: '工作', builtin: true },
  { key: 'study', label: '学习', builtin: true },
  { key: 'research', label: '个人研究', builtin: true },
]
check('categories: defaults returned', r.status === 200 && r.json?.ok === true, r.text)
same('categories: three builtin defaults', r.json?.categories, DEFAULT_CATEGORIES)
same('categories: calendar scope starts empty (all)', r.json?.calendarCategories, [])

const workEntryRes = await api('POST', 'entries', { date: DAY, kind: 'done', category: 'work', text: '公开工作完成项' })
const researchEntryRes = await api('POST', 'entries', { date: DAY, kind: 'done', category: 'research', text: '私有人工条目' })
const studyEntryRes = await api('POST', 'entries', { date: DAY, kind: 'note', category: 'study', text: '学习私有笔记' })
const editSeedRes = await api('POST', 'entries', { date: DAY, kind: 'done', category: 'work', text: '待编辑条目' })
const day2EntryRes = await api('POST', 'entries', { date: DAY2, kind: 'done', category: 'work', text: '第二天条目' })
check('entries: create work/research/study/edit-seed/day2', [workEntryRes, researchEntryRes, studyEntryRes, editSeedRes, day2EntryRes].every(readJsonOk),
  [workEntryRes, researchEntryRes, studyEntryRes, editSeedRes, day2EntryRes].map((x) => x.text).join(' | '))
const workEntry = workEntryRes.json?.entry
const researchEntry = researchEntryRes.json?.entry
const studyEntry = studyEntryRes.json?.entry
const editSeed = editSeedRes.json?.entry
check('entries: created records carry ids and explicit categories',
  [workEntry, researchEntry, studyEntry, editSeed].every((e) => typeof e?.id === 'string' && e.id.length > 0) &&
  workEntry.category === 'work' && researchEntry.category === 'research' && studyEntry.category === 'study',
  JSON.stringify([workEntry, researchEntry, studyEntry]))

// The edit path: same id, createdAt survives, kind/text/category all change.
const beforeEdit = editSeed
const editRes = await api('POST', 'entries', {
  id: beforeEdit.id, date: DAY, kind: 'doing', category: 'study', text: '  已编辑学习进行项  ',
})
check('entries: edit existing is accepted', readJsonOk(editRes), editRes.text)
const edited = editRes.json?.entry
check('entries: edit keeps id and createdAt', edited?.id === beforeEdit.id && edited?.createdAt === beforeEdit.createdAt,
  `before=${JSON.stringify(beforeEdit)} after=${JSON.stringify(edited)}`)
same('entries: edit changes kind/text/category', [edited?.kind, edited?.text, edited?.category], ['doing', '已编辑学习进行项', 'study'])
const day1AfterEdit = await listEntries(DAY)
check('entries: edit replaces rather than appends',
  day1AfterEdit.filter((e) => e.id === beforeEdit.id).length === 1 &&
  day1AfterEdit.filter((e) => e.id === beforeEdit.id)[0]?.text === '已编辑学习进行项' &&
  !day1AfterEdit.some((e) => e.text === '待编辑条目'),
  JSON.stringify(day1AfterEdit))

// Cross-day must be rejected by id lookup — both an explicit other date and a missing date.
const day1BeforeCross = JSON.stringify(await listEntries(DAY))
const day2BeforeCross = JSON.stringify(await listEntries(DAY2))
const crossDate = await api('POST', 'entries', { id: beforeEdit.id, date: DAY2, kind: 'done', category: 'work', text: '越期改写' })
const crossNoDate = await api('POST', 'entries', { id: beforeEdit.id, kind: 'done', category: 'work', text: '无日期改写' })
const crossMissing = await api('POST', 'entries', { id: 'missing-entry-id', date: DAY, kind: 'done', category: 'work', text: '不存在改写' })
check('entries: explicit cross-day edit is rejected (404)', crossDate.status === 404 && crossDate.json?.ok === false, `${crossDate.status} ${crossDate.text}`)
check('entries: missing-date edit is rejected (404)', crossNoDate.status === 404 && crossNoDate.json?.ok === false, `${crossNoDate.status} ${crossNoDate.text}`)
check('entries: unknown id edit is rejected (404)', crossMissing.status === 404 && crossMissing.json?.ok === false, `${crossMissing.status} ${crossMissing.text}`)
check('entries: rejected edits leave both days unchanged',
  JSON.stringify(await listEntries(DAY)) === day1BeforeCross && JSON.stringify(await listEntries(DAY2)) === day2BeforeCross)
check('entries: rejected edits leave no stray entry text', !JSON.stringify([...inspectStore.entries.entries()].map(([, value]) => value)).includes('越期改写'))

// Empty/overlong text and unknown categories must be refused without changing state.
const beforeInvalid = JSON.stringify(await listEntries(DAY))
for (const [label, body] of [
  ['whitespace-only text', { date: DAY, kind: 'done', category: 'work', text: '   \t\n  ' }],
  ['501-character text', { date: DAY, kind: 'done', category: 'work', text: 'x'.repeat(501) }],
  ['unknown category', { date: DAY, kind: 'done', category: 'not-a-category', text: '不该写入的未知分类' }],
]) {
  const bad = await api('POST', 'entries', body)
  check(`entries: rejects ${label}`, bad.status >= 400 && bad.json?.ok === false, `${bad.status} ${bad.text}`)
}
check('entries: invalid writes leave the day unchanged', JSON.stringify(await listEntries(DAY)) === beforeInvalid)
const exact500 = await api('POST', 'entries', { date: DAY, kind: 'note', category: 'work', text: 'z'.repeat(500) })
check('entries: exactly 500 characters is accepted', readJsonOk(exact500) && exact500.json?.entry?.text?.length === 500, exact500.text.slice(0, 200))
if (readJsonOk(exact500)) {
  const removed = await api('POST', 'entries', { op: 'remove', date: DAY, id: exact500.json.entry.id })
  check('entries: exact-500 test entry removed again', removed.status === 200 && removed.json?.ok === true, removed.text.slice(0, 200))
}

// Build both reports BEFORE category ops: later renames/adds must reweave both.
let buildDay = await api('POST', 'build', { date: DAY })
let buildDay2 = await api('POST', 'build', { date: DAY2 })
check('report: build after entries succeeds', readJsonOk(buildDay) && readJsonOk(buildDay2),
  `${buildDay.status} ${buildDay.text.slice(0, 200)} | ${buildDay2.status} ${buildDay2.text.slice(0, 200)}`)
let md = buildDay.json?.report?.markdown ?? ''
for (const needle of ['## 工作', '## 学习', '## 个人研究', '公开工作完成项', '已编辑学习进行项', '学习私有笔记', '私有人工条目']) {
  includesText(`report: initial build contains ${needle}`, md, needle)
}

// --------------------------------------------------------- categories (0.5.0) ---
r = await api('POST', 'categories', { op: 'rename', key: 'work', label: '  工作事项  ' })
check('categories: rename work is accepted', readJsonOk(r), `${r.status} ${r.text}`)
let cats = r.json?.categories ?? []
same('categories: rename trims label and keeps key/order/builtin',
  cats[0], { key: 'work', label: '工作事项', builtin: true })
same('categories: GET persists renamed label', (await getCategories())?.categories, cats)

// Adding a category appends it; leave it referenced later to test removal guards.
r = await api('POST', 'categories', { op: 'add', label: '  副业  ' })
check('categories: add custom is accepted', readJsonOk(r), `${r.status} ${r.text}`)
cats = r.json?.categories ?? []
const side = cats.find((c) => c.label === '副业')
check('categories: added custom has generated key and builtin=false',
  side !== undefined && /^c-[a-z0-9]{8}$/i.test(side.key ?? '') && side.builtin === false, JSON.stringify(cats))
same('categories: added category is appended last', cats.at(-1), side)
const sideKey = side?.key

// Both pre-existing reports reread with the new label and the new empty category line.
for (const date of [DAY, DAY2]) {
  const stored = await getReport(date)
  const text = stored?.markdown ?? ''
  includesText(`reweave ${date}: renamed label in body`, text, '## 工作事项')
  excludesText(`reweave ${date}: old work heading gone`, text, '## 工作\n')
  includesText(`reweave ${date}: empty new category named in summary`, text, '- **副业**：今天没有记录。')
  excludesText(`reweave ${date}: empty category has no detail heading`, text, '## 副业')
  check(`reweave ${date}: renderVersion still present`, typeof stored?.renderVersion === 'number' && stored.renderVersion >= 9, JSON.stringify(stored?.renderVersion))
}
const renamedDayText = (await getReport(DAY))?.markdown ?? ''
includesText('reweave DAY: renamed section keeps work entries', renamedDayText, '公开工作完成项')
includesText('reweave DAY: renamed summary label', renamedDayText, '**工作事项**：')

// Invalid renames cannot mutate the stored config.
const catsBeforeBadRename = JSON.stringify(await getCategories())
const duplicateRename = await api('POST', 'categories', { op: 'rename', key: 'study', label: ' 工作事项 ' })
check('categories: rename to duplicate label is 400 duplicate-label', duplicateRename.status === 400 && duplicateRename.json?.code === 'duplicate-label',
  `${duplicateRename.status} ${duplicateRename.text}`)
const emptyRename = await api('POST', 'categories', { op: 'rename', key: 'study', label: '   ' })
check('categories: rename to blank is rejected 400', emptyRename.status === 400 && emptyRename.json?.ok === false, `${emptyRename.status} ${emptyRename.text}`)
const longRename = await api('POST', 'categories', { op: 'rename', key: 'study', label: 'x'.repeat(21) })
check('categories: rename to 21 chars is rejected 400', longRename.status === 400 && longRename.json?.ok === false, `${longRename.status} ${longRename.text}`)
const unknownRename = await api('POST', 'categories', { op: 'rename', key: 'no-such-key', label: '新名字' })
check('categories: rename unknown key is 400 unknown-category', unknownRename.status === 400 && unknownRename.json?.code === 'unknown-category',
  `${unknownRename.status} ${unknownRename.text}`)
check('categories: rejected renames leave config unchanged', JSON.stringify(await getCategories()) === catsBeforeBadRename)

// Invalid adds.
const catsBeforeBadAdd = JSON.stringify(await getCategories())
const dupAdd = await api('POST', 'categories', { op: 'add', label: ' 副业 ' })
check('categories: add duplicate label is 400 duplicate-label', dupAdd.status === 400 && dupAdd.json?.code === 'duplicate-label', `${dupAdd.status} ${dupAdd.text}`)
const emptyAdd = await api('POST', 'categories', { op: 'add', label: '   ' })
check('categories: add blank label is rejected 400', emptyAdd.status === 400 && emptyAdd.json?.ok === false, `${emptyAdd.status} ${emptyAdd.text}`)
const longAdd = await api('POST', 'categories', { op: 'add', label: 'y'.repeat(21) })
check('categories: add 21-char label is rejected 400', longAdd.status === 400 && longAdd.json?.ok === false, `${longAdd.status} ${longAdd.text}`)
check('categories: rejected adds leave config unchanged', JSON.stringify(await getCategories()) === catsBeforeBadAdd)

// Label length is counted in characters (code points), and a fresh empty category is removable.
r = await api('POST', 'categories', { op: 'add', label: '😀'.repeat(20) })
const emojiCat = (r.json?.categories ?? []).find((c) => c.label === '😀'.repeat(20))
check('categories: 20-emoji label is accepted as 20 characters', readJsonOk(r) && [...(emojiCat?.label ?? '')].length === 20,
  `${r.status} ${r.text.slice(0, 300)}`)
if (emojiCat !== undefined) {
  const removeEmoji = await api('POST', 'categories', { op: 'remove', key: emojiCat.key })
  check('categories: unreferenced custom category can be removed', readJsonOk(removeEmoji) &&
    !(removeEmoji.json?.categories ?? []).some((c) => c.key === emojiCat.key), `${removeEmoji.status} ${removeEmoji.text.slice(0, 300)}`)
}

// Built-in and unknown deletion guards.
const delBuiltin = await api('POST', 'categories', { op: 'remove', key: 'work' })
check('categories: builtin delete is 400 builtin-category', delBuiltin.status === 400 && delBuiltin.json?.code === 'builtin-category',
  `${delBuiltin.status} ${delBuiltin.text}`)
const delUnknown = await api('POST', 'categories', { op: 'remove', key: 'no-such-key' })
check('categories: unknown delete is 400 unknown-category', delUnknown.status === 400 && delUnknown.json?.code === 'unknown-category',
  `${delUnknown.status} ${delUnknown.text}`)
const unknownOp = await api('POST', 'categories', { op: 'explode' })
check('categories: unknown op is rejected 400', unknownOp.status === 400 && unknownOp.json?.ok === false, `${unknownOp.status} ${unknownOp.text}`)

// Reference guard 1/4: an entry in the custom category.
const sideEntryRes = await api('POST', 'entries', { date: DAY, kind: 'done', category: sideKey, text: '副业手记' })
check('categories: entry in custom category created', readJsonOk(sideEntryRes), sideEntryRes.text)
const sideEntry = sideEntryRes.json?.entry
let del = await api('POST', 'categories', { op: 'remove', key: sideKey })
check('categories: custom category referenced by entry cannot be removed (409 category-in-use)',
  del.status === 409 && del.json?.code === 'category-in-use' && (await getCategories())?.categories?.some((c) => c.key === sideKey),
  `${del.status} ${del.text}`)
let moveSide = await api('POST', 'entries', { id: sideEntry.id, date: DAY, kind: 'done', category: 'work', text: '并入工作的副业条目' })
check('categories: moving the entry clears the entry reference', readJsonOk(moveSide) && moveSide.json?.entry?.category === 'work', moveSide.text)

// Reference guard 2/4: a repository rule.
const sideRepoRes = await api('POST', 'repos', { path: '/tmp/e-test-050-private-repo', label: '隔离测试仓库', categories: [sideKey] })
const sideRepo = sideRepoRes.json?.repo
check('categories: repo scoped to custom category created', readJsonOk(sideRepoRes) && Array.isArray(sideRepo?.categories) && sideRepo.categories.includes(sideKey), sideRepoRes.text)
del = await api('POST', 'categories', { op: 'remove', key: sideKey })
check('categories: custom category referenced by repo cannot be removed (409 category-in-use)',
  del.status === 409 && del.json?.code === 'category-in-use', `${del.status} ${del.text}`)
const repoClearRes = await api('POST', 'repos', { id: sideRepo.id, path: sideRepo.path, label: sideRepo.label, enabled: false, categories: ['work'] })
check('categories: reassigning the repo clears its reference', readJsonOk(repoClearRes), repoClearRes.text)

// Reference guard 3/4: a push target (disabled so it can never send here).
const sideTargetRes = await api('POST', 'targets', { kind: 'webhook', url: 'https://example.invalid/050/side', label: '临时分类目标', enabled: false, categories: [sideKey] })
const sideTarget = sideTargetRes.json?.target
check('categories: target scoped to custom category created', readJsonOk(sideTargetRes) && sideTarget?.categories?.includes(sideKey), sideTargetRes.text)
del = await api('POST', 'categories', { op: 'remove', key: sideKey })
check('categories: custom category referenced by target cannot be removed (409 category-in-use)',
  del.status === 409 && del.json?.code === 'category-in-use', `${del.status} ${del.text}`)
const targetClearRes = await api('POST', 'targets', { id: sideTarget.id, categories: ['work'], enabled: false })
check('categories: reassigning the target clears its reference', readJsonOk(targetClearRes) && targetClearRes.json?.target?.categories?.includes('work'), targetClearRes.text)
const targetRemoveRes = await api('POST', 'targets', { op: 'remove', id: sideTarget.id })
check('categories: temporary target removed', targetRemoveRes.status === 200 && targetRemoveRes.json?.ok === true, targetRemoveRes.text)

// Reference guard 4/4: calendar scope, plus scope validation and normalization.
const scopeBadUnknown = await api('POST', 'categories', { op: 'calendar-scope', categories: ['work', 'ghost'] })
check('categories: calendar-scope rejects unknown key as 400 unknown-category',
  scopeBadUnknown.status === 400 && scopeBadUnknown.json?.code === 'unknown-category', `${scopeBadUnknown.status} ${scopeBadUnknown.text}`)
const scopeBadType = await api('POST', 'categories', { op: 'calendar-scope', categories: 'work' })
check('categories: calendar-scope rejects non-array as 400', scopeBadType.status === 400 && scopeBadType.json?.ok === false, `${scopeBadType.status} ${scopeBadType.text}`)
r = await api('POST', 'categories', { op: 'calendar-scope', categories: [sideKey, 'work', sideKey] })
check('categories: calendar-scope accepted and deduped', readJsonOk(r), `${r.status} ${r.text}`)
same('categories: calendar-scope follows current category order', r.json?.calendarCategories, ['work', sideKey])
del = await api('POST', 'categories', { op: 'remove', key: sideKey })
check('categories: custom category referenced by calendar scope cannot be removed (409 category-in-use)',
  del.status === 409 && del.json?.code === 'category-in-use', `${del.status} ${del.text}`)
const scopeClear = await api('POST', 'categories', { op: 'calendar-scope', categories: [] })
check('categories: empty calendar-scope clears the preference', readJsonOk(scopeClear) && Array.isArray(scopeClear.json?.calendarCategories) &&
  scopeClear.json.calendarCategories.length === 0, `${scopeClear.status} ${scopeClear.text}`)
const finalRemove = await api('POST', 'categories', { op: 'remove', key: sideKey })
check('categories: unreferenced custom category is deleted', readJsonOk(finalRemove) &&
  !(finalRemove.json?.categories ?? []).some((c) => c.key === sideKey), `${finalRemove.status} ${finalRemove.text}`)
const afterDelete = await getReport(DAY)
includesText('categories: deleting custom category reweaves report with merged entry', afterDelete?.markdown ?? '', '并入工作的副业条目')
excludesText('categories: deleted category summary line is gone', afterDelete?.markdown ?? '', '**副业**')

// ------------------------------------------- private snapshot fixture (privacy) ---
// Inject a rich snapshot directly, then trigger a real reweave through the entries route.
// cwd/repo words are work / study / research so path guessing lands each item in its category.
const reportTable = inspectStore.table
const storedDay = reportTable.get(DAY)
const recordedStats = { sessions: 4, turns: 12, userMessages: 12, toolCalls: 22, filesChanged: 7, commits: 3, todosDone: 2, todosOpen: 1 }
const privateStudyTitle = '私有学习标题BETA'
const privateResearchTitle = '私有研究标题ALPHA'
const privateStudyEntry = '学习私有笔记'
const privateResearchEntry = '私有人工条目'
const privateStudyCommit = '学习私有提交BETA'
const privateResearchCommit = '私有研究提交ALPHA'
const privateStudyTodo = '学习私有待办BETA'
const privateResearchTodo = '私有研究待办ALPHA'
const privateResearchExcerpt = '私密研究会话正文ALPHA'
const fixtures = [
  { id: 'sess-work-1', cwd: '/tmp/050/work/project', title: '公开工作会话标题', turns: 3, userMessages: 3, toolCalls: 5, excerpts: ['公开工作会话摘录'], files: [] },
  { id: 'sess-study-1', cwd: '/tmp/050/study/course', title: privateStudyTitle, turns: 3, userMessages: 3, toolCalls: 8, excerpts: ['学习私密正文BETA'], files: [] },
  { id: 'sess-research-1', cwd: '/tmp/050/research/secret', title: privateResearchTitle, turns: 6, userMessages: 6, toolCalls: 9, excerpts: [privateResearchExcerpt], files: [] },
]
storedDay.snapshot = {
  ...storedDay.snapshot,
  from: storedDay.snapshot?.from,
  to: storedDay.snapshot?.to,
  stats: recordedStats,
  sessions: fixtures,
  commits: [
    { hash: 'aaaa111', repo: '/tmp/050/work/project', subject: '公开工作提交' },
    { hash: 'bbbb222', repo: '/tmp/050/study/course', subject: privateStudyCommit },
    { hash: 'cccc333', repo: '/tmp/050/research/secret', subject: privateResearchCommit },
  ],
  todos: [
    { cwd: '/tmp/050/work/project', status: 'completed', content: '公开工作待办' },
    { cwd: '/tmp/050/study/course', status: 'completed', content: privateStudyTodo },
    { cwd: '/tmp/050/research/secret', status: 'in_progress', content: privateResearchTodo },
  ],
  meetings: [],
}
storedDay.stats = recordedStats
await reportTable.put(DAY, storedDay)
const trigger = await api('POST', 'entries', { date: DAY, kind: 'note', category: 'work', text: '重渲染触发备注' })
check('privacy fixture: reweave triggered through entries route', readJsonOk(trigger), trigger.text)
let fullDay = await getReport(DAY)
let fullText = fullDay?.markdown ?? ''
for (const needle of ['公开工作会话标题', '公开工作提交', '公开工作待办', '重渲染触发备注',
  privateStudyTitle, privateResearchTitle, privateStudyEntry, privateResearchEntry,
  privateStudyCommit, privateResearchCommit, privateStudyTodo, privateResearchTodo, privateResearchExcerpt]) {
  includesText(`privacy fixture: full report contains ${needle}`, fullText, needle)
}

// ---------------------------------------------------------- scoped pushes (0.5.0) ---
// Remove any pre-existing targets (none expected) and install isolated capture targets.
const workHookRes = await api('POST', 'targets', { kind: 'webhook', url: 'https://example.invalid/050/work-webhook', label: 'work webhook', categories: ['work'] })
const workWecomRes = await api('POST', 'targets', { kind: 'wecom', url: 'https://example.invalid/050/work-wecom', label: 'work wecom', categories: ['work'] })
const workFeishuRes = await api('POST', 'targets', { kind: 'feishu', url: 'https://example.invalid/050/work-feishu', label: 'work feishu', categories: ['work'] })
const mixedHookRes = await api('POST', 'targets', { kind: 'webhook', url: 'https://example.invalid/050/work-study-webhook', label: 'work+study webhook', categories: ['work', 'study'] })
const allHookRes = await api('POST', 'targets', { kind: 'webhook', url: 'https://example.invalid/050/all-webhook', label: 'all webhook' })
check('targets: scoped/unscoped targets created', [workHookRes, workWecomRes, workFeishuRes, mixedHookRes, allHookRes].every(readJsonOk),
  [workHookRes, workWecomRes, workFeishuRes, mixedHookRes, allHookRes].map((x) => x.text.slice(0, 100)).join(' | '))
same('targets: explicit categories preserved', workHookRes.json?.target?.categories, ['work'])
same('targets: omitted categories mean whole report', allHookRes.json?.target?.categories, [])
mixedHookRes.json.target.categories = ['work', 'study']

subprocessCalls.length = 0
pushes.length = 0
const pushRes = await api('POST', 'push', { date: DAY })
check('push: request succeeds for all five targets', readJsonOk(pushRes) && pushRes.json?.results?.length === 5 &&
  pushRes.json.results.every((x) => x.ok === true), `${pushRes.status} ${pushRes.text.slice(0, 500)}`)
same('push: one outbound request per enabled target', pushes.length, 5)
const payloadText = (kind, body) => kind === 'wecom' ? body?.markdown?.content ?? '' : kind === 'feishu' ? body?.content?.text ?? '' : body?.markdown ?? ''
const byUrl = (fragment) => pushes.find((p) => p.url.includes(fragment))
const sentWorkHook = byUrl('work-webhook')
const sentWorkWecom = byUrl('work-wecom')
const sentWorkFeishu = byUrl('work-feishu')
const sentMixedHook = byUrl('work-study-webhook')
const sentAllHook = byUrl('all-webhook')

const privateNeedles = [privateResearchEntry, privateStudyEntry, privateResearchTitle, privateStudyTitle,
  privateResearchExcerpt, privateResearchCommit, privateStudyCommit, privateResearchTodo, privateStudyTodo, '## 个人研究', '## 学习']
for (const [label, sent, kind] of [
  ['webhook', sentWorkHook, 'webhook'], ['wecom', sentWorkWecom, 'wecom'], ['feishu', sentWorkFeishu, 'feishu'],
]) {
  check(`push: work-only ${label} received`, sent !== undefined, `urls=${pushes.map((p) => p.url).join(',')}`)
  const body = sent?.body ?? {}
  const text = payloadText(kind, body)
  includesText(`push: work-only ${label} contains work entry`, text, '公开工作完成项')
  includesText(`push: work-only ${label} uses renamed work label`, text, '## 工作事项')
  includesText(`push: work-only ${label} contains work session`, text, '公开工作会话标题')
  for (const secret of privateNeedles) {
    if (secret === '## 学习') continue // the work label itself must not be "学习"; check the exact heading below
    excludesText(`push: work-only ${label} excludes ${secret}`, text, secret)
  }
  excludesText(`push: work-only ${label} has no study heading`, `\n${text}`, '\n## 学习\n')
  excludesText(`push: work-only ${label} has no research heading`, `\n${text}`, '\n## 个人研究\n')
  if (kind === 'wecom') check('push: wecom body shape', body.msgtype === 'markdown' && typeof body.markdown?.content === 'string', JSON.stringify(Object.keys(body)))
  if (kind === 'feishu') check('push: feishu body shape', body.msg_type === 'text' && typeof body.content?.text === 'string', JSON.stringify(Object.keys(body)))
  if (kind === 'webhook') check('push: scoped webhook omits whole-day stats', body.stats === undefined, JSON.stringify(body.stats))
}

const mixedText = payloadText('webhook', sentMixedHook?.body ?? {})
includesText('push: work+study includes work entry', mixedText, '公开工作完成项')
includesText('push: work+study includes study entry', mixedText, privateStudyEntry)
includesText('push: work+study includes study session title', mixedText, privateStudyTitle)
excludesText('push: work+study excludes research entry', mixedText, privateResearchEntry)
excludesText('push: work+study excludes research excerpt', mixedText, privateResearchExcerpt)

const allText = payloadText('webhook', sentAllHook?.body ?? {})
for (const needle of ['公开工作完成项', privateResearchEntry, privateStudyEntry, privateResearchTitle, privateResearchExcerpt,
  privateResearchCommit, privateResearchTodo]) includesText(`push: all-scope control includes ${needle}`, allText, needle)
check('push: all-scope webhook keeps full report stats', typeof sentAllHook?.body?.stats === 'object' && sentAllHook.body.stats.sessions === recordedStats.sessions,
  JSON.stringify(sentAllHook?.body?.stats))

// Disable capture targets so later unrelated work cannot send anything.
for (const response of [workHookRes, workWecomRes, workFeishuRes, mixedHookRes, allHookRes]) {
  if (response.json?.target?.id) await api('POST', 'targets', { id: response.json.target.id, enabled: false })
}

// ------------------------------------------------------ calendar scope (0.5.0) ---
const scopedCalendar = await api('POST', 'categories', { op: 'calendar-scope', categories: ['work'] })
check('calendar: setting work-only scope succeeds', readJsonOk(scopedCalendar) && JSON.stringify(scopedCalendar.json?.calendarCategories) === JSON.stringify(['work']),
  `${scopedCalendar.status} ${scopedCalendar.text}`)
const icsDir = join(SCRATCH, '050-ics')
mkdirSync(icsDir, { recursive: true })
// The calendar scenarios below drive the macOS adapter through its osascript
// stub; lib/calendar.js is platform-gated, so this section stands in for a
// macOS host. The push checks after it run under the real platform again.
const restoreCalendarHost = simulatePlatform('darwin')
subprocessCalls.length = 0
const icsRes = await api('POST', 'ics', { date: DAY, dir: icsDir })
check('calendar: sync/export succeeds', icsRes.status === 200 && icsRes.json?.calendar?.ok === true && typeof icsRes.json?.file === 'string',
  `${icsRes.status} ${icsRes.text.slice(0, 400)}`)
let icsText = ''
// RFC 5545 folds long lines at 75 octets; unfold before matching text so a
// Chinese character or an entry boundary at the fold is not a false failure.
const unfoldIcs = (text) => text.replace(/\r\n[ \t]+/g, '')
try { icsText = unfoldIcs(readFileSync(icsRes.json.file, 'utf8')) } catch (error) { check('calendar: ICS file is readable', false, String(error)) }
const calSpawns = subprocessCalls.filter((argv) => Array.isArray(argv) && /osascript$/.test(String(argv[0])) && argv[1] === '-e')
check('calendar: one Calendar write was attempted', calSpawns.length === 1, `spawns=${calSpawns.length}`)
const calendarDescription = String(calSpawns.at(-1)?.[5] ?? '')

includesText('calendar: work-only ICS contains work entry', icsText, '公开工作完成项')
includesText('calendar: work-only description contains work entry', calendarDescription, '公开工作完成项')
for (const secret of [privateResearchEntry, privateStudyEntry, privateResearchTitle, privateStudyTitle,
  privateResearchExcerpt, privateResearchCommit, privateResearchTodo, privateStudyTodo, privateStudyCommit]) {
  excludesText(`calendar: work-only ICS excludes ${secret}`, icsText, secret)
  excludesText(`calendar: work-only description excludes ${secret}`, calendarDescription, secret)
}
excludesText('calendar: work-only description excludes research body', calendarDescription, '私有人工条目')
excludesText('calendar: work-only ICS has no research heading', icsText, '个人研究')

const allCalendar = await api('POST', 'categories', { op: 'calendar-scope', categories: [] })
check('calendar: clearing scope restores whole report', readJsonOk(allCalendar) && (allCalendar.json?.calendarCategories ?? ['not-empty']).length === 0,
  allCalendar.text)
subprocessCalls.length = 0
const icsAllRes = await api('POST', 'ics', { date: DAY, dir: icsDir })
check('calendar: all-scope export succeeds', icsAllRes.status === 200 && icsAllRes.json?.calendar?.ok === true, `${icsAllRes.status} ${icsAllRes.text.slice(0, 300)}`)
let icsAllText = ''
try { icsAllText = unfoldIcs(readFileSync(icsAllRes.json.file, 'utf8')) } catch (error) { check('calendar: all-scope ICS is readable', false, String(error)) }
// The calendar digest shows hand-written done/doing lines (not notes/sessions/todos);
// these three prove all three categories are represented when the scope is empty.
for (const needle of ['公开工作完成项', privateResearchEntry, '已编辑学习进行项']) {
  includesText(`calendar: empty scope includes whole report (${needle})`, icsAllText, needle)
}
const allDescription = String(subprocessCalls.filter((argv) => Array.isArray(argv) && /osascript$/.test(String(argv[0])) && argv[1] === '-e').at(-1)?.[5] ?? '')
includesText('calendar: empty scope sends whole description', allDescription, privateResearchEntry)
includesText('calendar: empty scope whole description includes study doing entry', allDescription, '已编辑学习进行项')

// Editing after the report exists must also refresh the digest used by the
// whole-report calendar path (not only the rendered markdown). The scoped
// path derives its view live; the empty-scope path reads the stored record.
const postBuildEditText = '全量日历应更新为这条已完成内容'
const postBuildEdit = await api('POST', 'entries', { id: researchEntry.id, date: DAY, kind: 'done', category: 'research', text: postBuildEditText })
check('entries: post-build edit is accepted', readJsonOk(postBuildEdit) && postBuildEdit.json?.entry?.text === postBuildEditText, postBuildEdit.text.slice(0, 300))
subprocessCalls.length = 0
const icsAfterEditRes = await api('POST', 'ics', { date: DAY, dir: icsDir })
check('calendar: all-scope export after entry edit succeeds', icsAfterEditRes.status === 200 && icsAfterEditRes.json?.calendar?.ok === true, icsAfterEditRes.text.slice(0, 300))
let icsAfterEditText = ''
try { icsAfterEditText = unfoldIcs(readFileSync(icsAfterEditRes.json.file, 'utf8')) } catch (error) { check('calendar: post-edit ICS is readable', false, String(error)) }
const descriptionAfterEdit = String(subprocessCalls.filter((argv) => Array.isArray(argv) && /osascript$/.test(String(argv[0])) && argv[1] === '-e').at(-1)?.[5] ?? '')
includesText('calendar: all-scope ICS reflects a post-build entry edit', icsAfterEditText, postBuildEditText)
includesText('calendar: all-scope description reflects a post-build entry edit', descriptionAfterEdit, postBuildEditText)
excludesText('calendar: all-scope description no longer carries the old entry text', descriptionAfterEdit, privateResearchEntry)
restoreCalendarHost()

// The scoped push payload is generated from the live markdown too: editing a
// work entry after build must replace the old line in a work-only target, and
// the edited research entry must stay out of that payload.
const postBuildWorkText = '工作推送也应更新为新文案'
const postBuildWorkEdit = await api('POST', 'entries', { id: workEntry.id, date: DAY, kind: 'done', category: 'work', text: postBuildWorkText })
check('entries: post-build work edit is accepted', readJsonOk(postBuildWorkEdit) && postBuildWorkEdit.json?.entry?.text === postBuildWorkText, postBuildWorkEdit.text.slice(0, 300))
const postEditTargetRes = await api('POST', 'targets', { kind: 'webhook', url: 'https://example.invalid/050/post-edit-work', label: 'post edit work', categories: ['work'] })
check('push: post-edit work target is created', readJsonOk(postEditTargetRes) && postEditTargetRes.json?.target?.id !== undefined, postEditTargetRes.text.slice(0, 300))
pushes.length = 0
const postEditPush = await api('POST', 'push', { date: DAY })
check('push: post-edit push succeeds', readJsonOk(postEditPush) && pushes.length === 1, `${postEditPush.status} ${postEditPush.text.slice(0, 300)} pushes=${pushes.length}`)
const postEditPushText = String(pushes[0]?.body?.markdown ?? '')
includesText('push: work-only payload reflects a post-build entry edit', postEditPushText, postBuildWorkText)
excludesText('push: work-only payload dropped the pre-edit entry text', postEditPushText, '公开工作完成项')
excludesText('push: work-only payload excludes the edited research entry', postEditPushText, postBuildEditText)
check('push: scoped post-edit payload keeps no whole-day stats', !('stats' in (pushes[0]?.body ?? {})), JSON.stringify(Object.keys(pushes[0]?.body ?? {})))
if (postEditTargetRes.json?.target?.id) await api('POST', 'targets', { id: postEditTargetRes.json.target.id, enabled: false })

// ------------------------------------------------ render compatibility / schema ---
const renderModule = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/render.js')).href)
const domainModule = await import(pathToFileURL(join(PLUGIN_DIR, 'lib/domain.js')).href)

// Dynamic labels and order, independent of the routes.
const customCategories = [
  { key: 'study', label: '读写', builtin: true },
  { key: 'work', label: '搬砖', builtin: true },
  { key: 'research', label: '探索', builtin: true },
]
const orderSnap = {
  from: storedDay.snapshot.from, to: storedDay.snapshot.to, stats: { sessions: 0, turns: 0 },
  sessions: [{ id: 'ord-work', cwd: '/tmp/order/work', title: '排序测试工作会话', turns: 1 }],
  commits: [], todos: [], meetings: [],
}
const orderMd = renderModule.renderMarkdown(orderSnap, {
  entries: { done: [{ id: 'ord-entry', category: 'work', text: '排序测试工作条目' }], doing: [], note: [] },
  repos: [], categories: customCategories,
})
// 0.6.0: the per-category overview lines (the old '## 总结') moved into
// '## 明细' → '### 分类概览'; the explicit-order check runs there now.
const overviewStart = orderMd.indexOf('### 分类概览')
const overviewEnd = orderMd.indexOf('\n## ', overviewStart + 1)
const overviewText = orderMd.slice(overviewStart, overviewEnd < 0 ? orderMd.length : overviewEnd)
check('render: explicit order controls overview order', overviewText.indexOf('读写') >= 0 && overviewText.indexOf('读写') < overviewText.indexOf('搬砖') &&
  overviewText.indexOf('搬砖') < overviewText.indexOf('探索'), overviewText)
includesText('render: custom work label is a detail heading', orderMd, '## 搬砖')
excludesText('render: default work heading is not used with custom categories', orderMd, '## 工作')

// Old entries with a removed key fall back to the first category, not dropped.
const afterRemovalCats = [
  { key: 'work', label: '工作事项', builtin: true },
  { key: 'study', label: '学习', builtin: true },
  { key: 'research', label: '个人研究', builtin: true },
]
let legacyThrew = null
let legacyMd = ''
try {
  legacyMd = renderModule.renderMarkdown({
    from: storedDay.snapshot.from, to: storedDay.snapshot.to, stats: { sessions: 1, turns: 1 },
    sessions: [{ id: 'legacy-session', cwd: '/tmp/e-test-050-legacy-repo', title: '旧仓库会话标题', turns: 1 }],
    commits: [], todos: [], meetings: [],
  }, {
    entries: { done: [{ id: 'legacy-entry', category: 'removed-old-key', text: '旧分类遗留条目' }], doing: [], note: [] },
    repos: [{ path: '/tmp/e-test-050-legacy-repo', categories: ['removed-old-key'] }],
    categories: afterRemovalCats,
  })
} catch (error) { legacyThrew = error }
check('render: a removed entry/repo category key does not throw', legacyThrew === null, String(legacyThrew))
includesText('render: old entry key still renders its text', legacyMd, '旧分类遗留条目')
const legacyWorkAt = legacyMd.indexOf('## 工作事项')
const legacyNextHeading = legacyMd.indexOf('\n## ', legacyWorkAt + 1)
const legacyWorkSection = legacyWorkAt >= 0 ? legacyMd.slice(legacyWorkAt, legacyNextHeading < 0 ? legacyMd.length : legacyNextHeading) : ''
check('render: old entry key falls back into the first category', legacyWorkAt >= 0 && legacyWorkSection.includes('旧分类遗留条目'), legacyMd)
// 0.6.0: the session narration moved inside 明细, so the fallback check looks
// for the title under the 个人研究 section rather than after its first mention.
const legacyDetail = legacyMd.split('## 明细')[1] ?? ''
const legacyResearchAt = legacyDetail.indexOf('## 个人研究')
const legacyNextResearchHeading = legacyDetail.indexOf('\n## ', legacyResearchAt + 1)
const legacyResearchSection = legacyResearchAt >= 0 ? legacyDetail.slice(legacyResearchAt, legacyNextResearchHeading < 0 ? legacyDetail.length : legacyNextResearchHeading) : ''
check('render: unknown repo rule falls back to research without hiding the session', legacyResearchSection.includes('旧仓库会话标题'), legacyMd)

check('schema: domain is version 6 with preferences table', domainModule.dailyReportDomain.version === 6 && !!domainModule.dailyReportDomain.tables.preferences,
  JSON.stringify({ version: domainModule.dailyReportDomain.version, tables: Object.keys(domainModule.dailyReportDomain.tables) }))
same('schema: compatible versions are 1..5', domainModule.dailyReportDomain.compatibleVersions, [1, 2, 3, 4, 5])
const prefNull = domainModule.preferenceRecord.parse({})
const prefValue = domainModule.preferenceRecord.parse({ value: [{ key: 'work', label: '工作', builtin: true }] })
check('schema: preferences row defaults value to null and accepts JSON arrays', prefNull.value === null && Array.isArray(prefValue.value) && prefValue.value[0].key === 'work',
  JSON.stringify({ prefNull, prefValue }))
const targetSchema = domainModule.targetRecord.parse({ id: 't-schema', kind: 'webhook', url: 'https://example.invalid/hook', categories: ['work', 'study'] })
const repoSchema = domainModule.repoRecord.parse({ id: 'r-schema', path: '/tmp/schema', categories: ['research'], createdAt: 1, enabled: true, updatedAt: 1 })
check('schema: target/repo records persist category scopes', JSON.stringify(targetSchema.categories) === JSON.stringify(['work', 'study']) &&
  JSON.stringify(repoSchema.categories) === JSON.stringify(['research']), JSON.stringify({ targetSchema, repoSchema }))
const domainAfterDefault = await getCategories()
same('schema: fresh preferences table falls back to three default categories', domainAfterDefault.categories.map((c) => c.key), ['work', 'study', 'research'])

console.log('')
console.log(`routing-050: ${checks - failures}/${checks} checks passed, ${failures} FAIL`)
process.exitCode = failures === 0 ? 0 : 1
