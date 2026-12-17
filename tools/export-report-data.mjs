#!/usr/bin/env node
/**
 * Standalone "get my data back" command for dsh-daily-journal.
 *
 * It reads the plain storage-domain file DSH already keeps on disk
 * (`~/.dsh/storages/daily_report.json`) and writes a human-readable export.
 * It does NOT import the plugin, talk to a server, or change the source file,
 * so it still works after the plugin has been disabled or removed.
 *
 *   node tools/export-report-data.mjs
 *   node tools/export-report-data.mjs --out ~/Desktop/my-daily-reports
 *   node tools/export-report-data.mjs --storage /path/to/daily_report.json
 *
 * Output: reports/<date>.md, entries.csv, backup.json, README.txt
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'

const HERE = dirname(fileURLToPath(import.meta.url))

function ownVersion() {
  try {
    return JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8')).version ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

/** Key-sorted JSON so a checksum does not depend on property insertion order. */
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function checksumOf(data) {
  return `sha256:${createHash('sha256').update(stableStringify(data), 'utf8').digest('hex')}`
}

const countRows = (table) => (table && typeof table === 'object' ? Object.keys(table).length : 0)
const cloneTable = (table) => JSON.parse(JSON.stringify(table && typeof table === 'object' ? table : {}))

/**
 * Build the versioned backup envelope described in docs/BACKUP.md.
 * Push targets contain webhook URLs/tokens, so they are omitted unless the
 * caller explicitly opts in with `includeSecrets: true`.
 */
export function buildBackup(storage, { includeSecrets = false, now = new Date(), pluginVersion = ownVersion() } = {}) {
  const tables = storage?.tables ?? {}
  const data = {
    reports: cloneTable(tables.reports),
    entries: cloneTable(tables.entries),
    repos: cloneTable(tables.repos),
    schedule: cloneTable(tables.schedule),
    tmeet: cloneTable(tables.tmeet),
    // Schema v6: user category definitions and the calendar scope. Older
    // storages have no preferences table and export an empty object.
    preferences: cloneTable(tables.preferences),
  }
  if (includeSecrets) data.targets = cloneTable(tables.targets)
  const omittedTargets = includeSecrets ? 0 : countRows(tables.targets)
  return {
    format: 'dsh-daily-report-backup',
    formatVersion: 1,
    pluginVersion,
    createdAt: now.toISOString(),
    domainVersion: storage?.unit?.version ?? null,
    containsSecrets: includeSecrets,
    data,
    counts: {
      reports: countRows(data.reports),
      entries: countRows(data.entries),
      repos: countRows(data.repos),
      targets: countRows(data.targets),
      schedule: countRows(data.schedule),
      tmeet: countRows(data.tmeet),
      preferences: countRows(data.preferences),
    },
    ...(omittedTargets > 0 ? { omittedTargets } : {}),
    checksum: checksumOf(data),
  }
}

const KIND_TEXT = { done: '完成', doing: '进行中', note: '备注' }
const CATEGORY_TEXT = { work: '工作', study: '学习', research: '个人研究' }

/**
 * Resolve category labels for the CSV: the built-in labels first, overridden
 * by the current definitions in `preferences.categories.value`. A key that is
 * no longer defined (an old custom category) falls back to the key itself.
 * @param {unknown} categories - current `[{ key, label }]` definitions.
 * @returns {Map<string, string>}
 */
export function categoryLabels(categories) {
  const labels = new Map(Object.entries(CATEGORY_TEXT))
  if (Array.isArray(categories)) {
    for (const item of categories) {
      if (
        item && typeof item.key === 'string' && item.key.length > 0 &&
        typeof item.label === 'string' && item.label.trim().length > 0
      ) {
        labels.set(item.key, item.label.trim())
      }
    }
  }
  return labels
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * One row per hand-written entry, UTF-8 with a BOM so Excel shows Chinese properly.
 * @param {object} entries - the entries table.
 * @param {unknown} [categories] - current `preferences.categories.value` definitions;
 *   omitted means built-in labels, and unknown keys fall back to the raw key.
 */
export function toEntriesCsv(entries, categories = []) {
  const labels = categoryLabels(categories)
  const rows = Object.values(entries && typeof entries === 'object' ? entries : {})
  rows.sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')) || Number(a.createdAt ?? 0) - Number(b.createdAt ?? 0))
  const header = ['日期', '类型', '类别', '内容', '创建时间']
  const lines = rows.map((entry) => [
    entry.date ?? '',
    KIND_TEXT[entry.kind] ?? entry.kind ?? '',
    entry.category ? (labels.get(entry.category) ?? entry.category) : '',
    entry.text ?? '',
    typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt) ? new Date(entry.createdAt).toISOString() : '',
  ].map(csvCell).join(','))
  return `\ufeff${[header.join(','), ...lines].join('\r\n')}\r\n`
}

function safeName(value) {
  const cleaned = String(value ?? '').replace(/[^0-9A-Za-z._-]/g, '_')
  return cleaned.length > 0 ? cleaned : 'report'
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--help' || token === '-h') args.help = true
    else if (token === '--include-secrets') args.includeSecrets = true
    else if (token === '--storage' || token === '--out') {
      const key = token.slice(2)
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) throw new Error(`${token} needs a path`)
      args[key] = value
      i += 1
    } else if (token.startsWith('--storage=')) args.storage = token.slice('--storage='.length)
    else if (token.startsWith('--out=')) args.out = token.slice('--out='.length)
    else throw new Error(`unknown argument: ${token}`)
  }
  return args
}

function defaultStoragePath() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME.length > 0 ? process.env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, 'storages', 'daily_report.json')
}

function stamp(date) {
  const p = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log([
      '用法: node tools/export-report-data.mjs [--storage <daily_report.json>] [--out <目录>] [--include-secrets]',
      '',
      '  --storage   DSH 存储文件，默认 ~/.dsh/storages/daily_report.json',
      '  --out       导出目录，默认 ./dsh-daily-report-export-<时间>',
      '  --include-secrets  备份里同时写入推送地址（含 webhook 密钥），默认不写',
      '',
      '产出: reports/<日期>.md、entries.csv、backup.json、README.txt',
    ].join('\n'))
    return
  }
  const storagePath = resolve(args.storage ?? defaultStoragePath())
  let raw
  try {
    raw = await readFile(storagePath, 'utf8')
  } catch (error) {
    throw new Error(`读不到存储文件 ${storagePath}：${error instanceof Error ? error.message : String(error)}。可用 --storage 指定 daily_report.json 的位置。`)
  }
  let storage
  try {
    storage = JSON.parse(raw)
  } catch {
    throw new Error(`${storagePath} 不是有效的 JSON，未导出任何内容。`)
  }
  if (storage === null || typeof storage !== 'object' || storage.tables === null || typeof storage.tables !== 'object') {
    throw new Error(`${storagePath} 不像 DSH 的日报存储文件（缺少 tables），未导出任何内容。`)
  }
  const now = new Date()
  const outDir = resolve(args.out ?? `dsh-daily-report-export-${stamp(now)}`)
  const backup = buildBackup(storage, { includeSecrets: args.includeSecrets === true, now })
  await mkdir(join(outDir, 'reports'), { recursive: true })
  await writeFile(join(outDir, 'backup.json'), `${JSON.stringify(backup, null, 2)}\n`, 'utf8')
  await writeFile(
    join(outDir, 'entries.csv'),
    toEntriesCsv(storage.tables.entries, storage.tables.preferences?.categories?.value),
    'utf8',
  )
  let markdownCount = 0
  for (const [key, record] of Object.entries(backup.data.reports)) {
    if (!record || typeof record.markdown !== 'string') continue
    const name = safeName(record.date ?? key)
    await writeFile(join(outDir, 'reports', `${name}.md`), record.markdown, 'utf8')
    markdownCount += 1
  }
  const readme = [
    '日报数据离线导出',
    '================',
    '',
    `来源: ${storagePath}`,
    `时间: ${backup.createdAt}`,
    `导出: ${backup.counts.reports} 篇日报 (${markdownCount} 个 Markdown 文件), ${backup.counts.entries} 条手动录入, ${backup.counts.repos} 个 Git 目录`,
    '',
    '文件说明',
    '- reports/YYYY-MM-DD.md  每天的日报原文，可直接用任何 Markdown 阅读器打开。',
    '- entries.csv            所有手动录入。UTF-8（带 BOM），可直接用 Excel / Numbers 打开。',
    '- backup.json            完整、带版本号和 sha256 校验的备份，供导入恢复使用（格式见 docs/BACKUP.md）。',
    backup.containsSecrets
      ? '- 本备份包含推送地址与密钥（--include-secrets）：属于敏感文件，不要公开分享。'
      : '- 本备份不包含推送地址与 webhook 密钥；需要导出它们时加 --include-secrets。',
    '',
    '本导出由 tools/export-report-data.mjs 生成，不依赖插件是否仍然安装。',
    '源数据文件没有被修改。',
    '',
  ].join('\n')
  await writeFile(join(outDir, 'README.txt'), readme, 'utf8')
  console.log(`来源: ${storagePath}`)
  console.log(`已导出 ${backup.counts.reports} 篇日报、${backup.counts.entries} 条手动录入、${backup.counts.repos} 个 Git 目录`)
  if (backup.omittedTargets > 0) console.log(`已跳过 ${backup.omittedTargets} 个推送地址（含密钥；需要时加 --include-secrets）`)
  console.log(`写入: ${outDir}`)
  console.log(`  reports/  ${markdownCount} 个 Markdown 文件`)
  console.log('  entries.csv')
  console.log('  backup.json')
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`导出失败: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
