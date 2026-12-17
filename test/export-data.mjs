/**
 * The offline "take my data with me" command.
 *
 * A user may remove the plugin and still want their reports and hand-written
 * entries. DSH keeps that data in ~/.dsh/storages/daily_report.json, so this
 * standalone tool reads that file directly and never imports the plugin.
 * These checks cover the backup envelope, checksums, the defaults that keep
 * webhook secrets out, the readable outputs and the CLI's failure messages.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBackup, categoryLabels, checksumOf, stableStringify, toEntriesCsv } from '../tools/export-report-data.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const TOOL = join(HERE, '..', 'tools', 'export-report-data.mjs')
const pkg = JSON.parse(await readFile(join(HERE, '..', 'package.json'), 'utf8'))

let failures = 0
function check(label, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) {
    console.log(`ok   ${label}`)
  } else {
    failures += 1
    console.log(`FAIL ${label}\n     got:      ${a}\n     expected: ${e}`)
  }
}
const truthy = (label, value) => check(label, Boolean(value), true)

const now = new Date('2026-12-17T01:00:00.000Z')
const SECRET = 'https://open.feishu.cn/open-apis/bot/v2/hook/super-secret-token'
const CATEGORIES = [
  { key: 'work', label: '主业', builtin: true },
  { key: 'study', label: '学习', builtin: true },
  { key: 'research', label: '个人研究', builtin: true },
  { key: 'c-side01', label: '副业', builtin: false },
]
const storage = {
  unit: { name: 'daily_report', version: 6 },
  tables: {
    reports: {
      '2026-12-15': { date: '2026-12-15', markdown: '# 12月15日\n\n- 重写了日报面板\n', sessions: 2, updatedAt: 1765800000000 },
      '2026-12-16': { date: '2026-12-16', markdown: '# 12月16日\n\n今天没有记录。\n', sessions: 0, updatedAt: 1765900000000 },
    },
    entries: {
      '2026-12-16#e1': { id: 'e1', date: '2026-12-16', kind: 'done', category: 'work', text: '写日报, 并发布', createdAt: 1765900000000 },
      '2026-12-15#e2': { id: 'e2', date: '2026-12-15', kind: 'note', text: '没有类别', createdAt: 1765800000000 },
      '2026-12-15#e3': { id: 'e3', date: '2026-12-15', kind: 'done', category: 'c-side01', text: '做副业', createdAt: 1765800001000 },
      '2026-12-15#e4': { id: 'e4', date: '2026-12-15', kind: 'doing', category: 'c-gone', text: '旧分类', createdAt: 1765800002000 },
    },
    repos: { r1: { id: 'r1', path: '/Users/me/repo', name: 'repo', categories: ['work'] } },
    targets: {
      t1: { id: 't1', kind: 'feishu', label: '飞书', enabled: true, url: SECRET },
      t2: { id: 't2', kind: 'wecom', label: '企业微信', enabled: false, url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=also-secret' },
    },
    schedule: { schedule: { enabled: true, time: '18:00', updatedAt: 1765800000000 } },
    tmeet: { tmeet: { enabled: true, updatedAt: 1765800000000 } },
    preferences: {
      categories: { value: CATEGORIES },
      calendarCategories: { value: ['work', 'c-side01'] },
    },
  },
}

// ---- pure helpers ---------------------------------------------------------
check('stableStringify sorts keys at every depth', stableStringify({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }), '{"a":{"c":[3,{"y":2,"z":1}],"d":2},"b":1}')
truthy('a checksum is a sha256 over data', /^sha256:[0-9a-f]{64}$/.test(checksumOf({ a: 1 })))
check('key order does not change the checksum', checksumOf({ b: 1, a: 2 }), checksumOf({ a: 2, b: 1 }))

const safe = buildBackup(storage, { now, pluginVersion: '9.9.9' })
check('backup names its format and version', [safe.format, safe.formatVersion], ['dsh-daily-report-backup', 1])
check('backup records the plugin and domain version', [safe.pluginVersion, safe.domainVersion], ['9.9.9', 6])
check('backup createdAt is UTC ISO', safe.createdAt, '2026-12-17T01:00:00.000Z')
check('default backup counts reports, entries, repos, schedule, tmeet, preferences', safe.counts, { reports: 2, entries: 4, repos: 1, targets: 0, schedule: 1, tmeet: 1, preferences: 2 })
check('backup carries the tmeet switch', safe.data.tmeet, storage.tables.tmeet)
check('backup carries preferences: custom categories and calendar scope', safe.data.preferences, storage.tables.preferences)
check('backup preferences is a copy, not the live table', safe.data.preferences !== storage.tables.preferences, true)
check('an older storage without tmeet still exports an empty table', buildBackup({ unit: { version: 4 }, tables: { reports: {}, entries: {}, repos: {}, targets: {}, schedule: {} } }).counts.tmeet, 0)
check('an older storage without preferences exports an empty table and zero count', (() => {
  const old = buildBackup({ unit: { version: 4 }, tables: { reports: {}, entries: {}, repos: {}, targets: {}, schedule: {} } })
  return [old.data.preferences, old.counts.preferences]
})(), [{}, 0])
check('default backup leaves out push targets', ['targets' in safe.data, safe.containsSecrets], [false, false])
check('default backup says how many targets were skipped', safe.omittedTargets, 2)
check('checksum covers data exactly as stored', safe.checksum, checksumOf(safe.data))
truthy('default backup contains no webhook URL or token', !JSON.stringify(safe).includes('secret-token') && !JSON.stringify(safe).includes('open.feishu.cn'))
truthy('changing one record changes the checksum', checksumOf({ ...safe.data, entries: {} }) !== safe.checksum)
check('backup data is a copy, not the live tables', safe.data.reports !== storage.tables.reports, true)

const full = buildBackup(storage, { now, pluginVersion: '9.9.9', includeSecrets: true })
check('includeSecrets writes targets and says so', [full.containsSecrets, 'targets' in full.data, full.counts.targets], [true, true, 2])
check('includeSecrets keeps the target rows untouched', full.data.targets, storage.tables.targets)
check('includeSecrets reports no omitted targets', 'omittedTargets' in full, false)
check('includeSecrets checksum covers targets too', full.checksum, checksumOf(full.data))

const csv = toEntriesCsv(storage.tables.entries, storage.tables.preferences.categories.value)
truthy('CSV starts with a UTF-8 BOM for Excel', csv.startsWith('\ufeff'))
check('CSV header is readable Chinese', csv.replace('\ufeff', '').split('\r\n')[0], '日期,类型,类别,内容,创建时间')
truthy('CSV quotes a field containing a comma', csv.includes('"写日报, 并发布"'))
truthy('CSV uses the current custom label for a renamed category', csv.includes('完成,主业'))
truthy('CSV uses the current label for a custom category', csv.includes('完成,副业'))
truthy('CSV falls back to the raw key for an unknown category', csv.includes('进行中,c-gone'))
truthy('CSV writes an ISO time from createdAt', csv.includes(new Date(1765900000000).toISOString()))
truthy('CSV leaves a missing category empty instead of guessing', csv.includes('2026-12-15,备注,,没有类别'))
check('categoryLabels seeds built-ins and applies overrides', [...categoryLabels(CATEGORIES).entries()], [
  ['work', '主业'], ['study', '学习'], ['research', '个人研究'], ['c-side01', '副业'],
])
const legacyCsv = toEntriesCsv(storage.tables.entries)
truthy('entries exported without preferences keep the built-in labels', legacyCsv.includes('完成,工作'))
truthy('a renamed label replaces the old label on that row', !legacyCsv.includes('完成,主业'))

// ---- CLI ------------------------------------------------------------------
const dir = await mkdtemp(join(tmpdir(), 'dr-export-test-'))
try {
  const source = join(dir, 'daily_report.json')
  await writeFile(source, JSON.stringify(storage), 'utf8')
  const before = await readFile(source, 'utf8')
  const out = join(dir, 'out')
  const stdout = execFileSync(process.execPath, [TOOL, '--storage', source, '--out', out], { encoding: 'utf8' })
  truthy('CLI prints a short Chinese summary', stdout.includes('已导出 2 篇日报、4 条手动录入、1 个 Git 目录'))
  truthy('CLI mentions skipped push targets', stdout.includes('已跳过 2 个推送地址'))
  check('CLI does not modify the source file', await readFile(source, 'utf8'), before)

  const written = JSON.parse(await readFile(join(out, 'backup.json'), 'utf8'))
  check('backup.json format is stable', [written.format, written.formatVersion], ['dsh-daily-report-backup', 1])
  check('backup.json uses the package version', written.pluginVersion, pkg.version)
  check('backup.json checksum verifies after reload', written.checksum, checksumOf(written.data))
  truthy('backup.json encrypts nothing and carries no webhook URL by default', !JSON.stringify(written).includes('secret-token'))
  check('backup.json has no targets by default', 'targets' in written.data, false)
  check('backup.json counts match the export', written.counts, { reports: 2, entries: 4, repos: 1, targets: 0, schedule: 1, tmeet: 1, preferences: 2 })
  check('backup.json carries the current preferences', written.data.preferences, storage.tables.preferences)
  check('report Markdown file matches stored report', await readFile(join(out, 'reports', '2026-12-15.md'), 'utf8'), '# 12月15日\n\n- 重写了日报面板\n')
  truthy('a second report Markdown file was written', existsSync(join(out, 'reports', '2026-12-16.md')))
  check('entries.csv matches the table with the current category labels', await readFile(join(out, 'entries.csv'), 'utf8'), csv)
  truthy('README explains what was exported', (await readFile(join(out, 'README.txt'), 'utf8')).includes('不包含推送地址'))

  const secretsOut = join(dir, 'secrets')
  execFileSync(process.execPath, [TOOL, `--storage=${source}`, `--out=${secretsOut}`, '--include-secrets'], { encoding: 'utf8' })
  const withSecrets = JSON.parse(await readFile(join(secretsOut, 'backup.json'), 'utf8'))
  check('--include-secrets carries the target rows', withSecrets.data.targets, storage.tables.targets)
  check('--include-secrets marks containsSecrets', withSecrets.containsSecrets, true)
  truthy('README warns that the secrets copy is sensitive', (await readFile(join(secretsOut, 'README.txt'), 'utf8')).includes('敏感文件'))

  // A storage written before schema v6 has no preferences table: the export
  // must stay valid and the CSV must use the built-in category labels.
  const legacy = {
    unit: { name: 'daily_report', version: 4 },
    tables: { reports: {}, entries: storage.tables.entries, repos: {}, schedule: {}, tmeet: {} },
  }
  const legacySource = join(dir, 'legacy.json')
  await writeFile(legacySource, JSON.stringify(legacy), 'utf8')
  const legacyOut = join(dir, 'legacy-out')
  execFileSync(process.execPath, [TOOL, '--storage', legacySource, '--out', legacyOut], { encoding: 'utf8' })
  const legacyBackup = JSON.parse(await readFile(join(legacyOut, 'backup.json'), 'utf8'))
  check('legacy backup exports an empty preferences table with zero count', [legacyBackup.data.preferences, legacyBackup.counts.preferences], [{}, 0])
  truthy('legacy entries still use built-in labels in entries.csv', (await readFile(join(legacyOut, 'entries.csv'), 'utf8')).includes('完成,工作'))

  const help = execFileSync(process.execPath, [TOOL, '--help'], { encoding: 'utf8' })
  truthy('--help explains the three options', help.includes('--storage') && help.includes('--out') && help.includes('--include-secrets'))

  const missing = spawnSync(process.execPath, [TOOL, '--storage', join(dir, 'nope.json'), '--out', join(dir, 'x')], { encoding: 'utf8' })
  check('a missing storage file exits non-zero', missing.status, 1)
  truthy('a missing file gets a plain Chinese error', missing.stderr.includes('读不到存储文件') && missing.stderr.includes('--storage'))
  const broken = join(dir, 'broken.json')
  await writeFile(broken, '{ not json', 'utf8')
  const invalid = spawnSync(process.execPath, [TOOL, '--storage', broken, '--out', join(dir, 'y')], { encoding: 'utf8' })
  check('invalid JSON exits non-zero', invalid.status, 1)
  truthy('invalid JSON says nothing was exported', invalid.stderr.includes('不是有效的 JSON') && invalid.stderr.includes('未导出'))
  const wrongShape = join(dir, 'wrong.json')
  await writeFile(wrongShape, JSON.stringify({ hello: 'world' }), 'utf8')
  const shape = spawnSync(process.execPath, [TOOL, '--storage', wrongShape, '--out', join(dir, 'z')], { encoding: 'utf8' })
  check('a file without tables is rejected', shape.status, 1)
  truthy('wrong shape says it is not a report storage file', shape.stderr.includes('缺少 tables'))
} finally {
  await rm(dir, { recursive: true, force: true })
}

if (failures > 0) {
  console.log(`\nexport-data: ${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nexport-data: all checks passed')
}
