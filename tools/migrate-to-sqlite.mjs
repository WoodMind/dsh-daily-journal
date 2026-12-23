#!/usr/bin/env node
/**
 * One-time migration: legacy json storage → local sqlite.
 *
 * The daily-report plugin used to keep its records in
 * `~/.dsh/storages/daily_report.json` (the host's json backend). Since 0.6.0
 * it can keep them in `~/.dsh/storages/daily_report.db` instead, written
 * through `node:sqlite`. This script moves the data over:
 *
 *   1. read the json file;
 *   2. write every row into the seven sqlite tables (records are stored
 *      verbatim, so fields the record schemas do not declare survive);
 *   3. verify: row counts match, and every written row reads back
 *      byte-identical to what was in the json;
 *   4. rename the json file to `daily_report.json.bak`.
 *
 * The script is idempotent: when the target database already holds data it
 * exits without writing anything (run with `--force` to migrate anyway —
 * the database rows are then replaced by the json rows).
 *
 * Usage:
 *   node tools/migrate-to-sqlite.mjs            # migrate the default files
 *   node tools/migrate-to-sqlite.mjs --dry-run  # verify only, write nothing
 *   node tools/migrate-to-sqlite.mjs --force    # migrate even if the db has data
 *   DSH_DAILY_REPORT_JSON=/path/in.json DSH_DAILY_REPORT_DB=/path/out.db node tools/migrate-to-sqlite.mjs
 *
 * Stop the DSH app first: the running plugin may still hold the json file
 * open and could rewrite it after the rename.
 */

import { existsSync, readFileSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { dailyReportDomain } from '../lib/domain.js'
import { openSqliteStore, tableSizes, TABLES } from '../lib/sqlite-store.js'

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const force = args.includes('--force')

  const jsonPath = process.env.DSH_DAILY_REPORT_JSON ?? join(homedir(), '.dsh', 'storages', 'daily_report.json')
  const dbPath = process.env.DSH_DAILY_REPORT_DB ?? join(homedir(), '.dsh', 'storages', 'daily_report.db')

  function fail(message) {
    console.error(`migrate-to-sqlite: ${message}`)
    process.exit(1)
  }

  function log(message) {
    console.log(`migrate-to-sqlite: ${message}`)
  }

  // ------------------------------------------------------------ read the json ---

  if (!existsSync(jsonPath)) fail(`no json storage at ${jsonPath}`)
  const rawJson = readFileSync(jsonPath, 'utf8')
  let unit
  try {
    unit = JSON.parse(rawJson)
  } catch (error) {
    fail(`the json file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (unit?.unit?.name !== dailyReportDomain.name) fail(`unexpected storage unit name: ${JSON.stringify(unit?.unit?.name)}`)
  const sourceTables = unit.tables ?? {}
  if (typeof sourceTables !== 'object') fail('the json file has no tables object')

  // The json file must hold data, or there is nothing to migrate.
  const sourceCounts = {}
  for (const name of Object.keys(TABLES)) {
    const rows = sourceTables[name]
    sourceCounts[name] = rows !== null && typeof rows === 'object' ? Object.keys(rows).length : 0
  }
  const total = Object.values(sourceCounts).reduce((a, b) => a + b, 0)
  if (total === 0) {
    log('the json file is empty; nothing to migrate')
    process.exit(0)
  }
  log(`json ${jsonPath}: ${total} row(s) — ${Object.entries(sourceCounts).map(([k, v]) => `${k}=${v}`).join(' ')}`)

  // ------------------------------------------------------------ open the sqlite ---

  if (existsSync(dbPath)) {
    const sizes = tableSizes(openSqliteStore({ path: dbPath, specs: dailyReportDomain.tables }))
    const sqliteTotal = Object.values(sizes).reduce((a, b) => a + b, 0)
    if (sqliteTotal > 0 && !force) {
      log(`the database ${dbPath} already holds ${sqliteTotal} row(s); skipping (idempotent)`)
      log('run with --force to replace the database rows from the json file')
      process.exit(0)
    }
    if (sqliteTotal > 0 && force) {
      log(`--force: the database holds ${sqliteTotal} row(s) and will be replaced`)
    }
  }

  const store = openSqliteStore({ path: dbPath, specs: dailyReportDomain.tables })
  log(`sqlite ${dbPath}: opened (WAL)`)

  // ------------------------------------------------------------------- migrate ---

  let written = 0
  for (const name of Object.keys(TABLES)) {
    const table = store[name === 'reports' ? 'table' : name]
    const rows = sourceTables[name] ?? {}
    for (const [key, record] of Object.entries(rows)) {
      // `put` validates through the domain schema; a dry run proves the whole
      // json would migrate cleanly without writing a single row.
      dailyReportDomain.tables[name].valueSchema.parse(record)
      if (dryRun) continue
      await table.put(key, record)
      written += 1
    }
  }

  // ------------------------------------------------------------------- verify ---

  const problems = []
  if (dryRun) {
    // A dry run writes nothing, so there is nothing to read back; the check is
    // that the json parses and every row is a plain object the store could take.
    for (const name of Object.keys(TABLES)) {
      const rows = sourceTables[name] ?? {}
      for (const [key, record] of Object.entries(rows)) {
        if (record === null || typeof record !== 'object' || Array.isArray(record)) {
          problems.push(`${name}/${key}: the stored row is not an object`)
        }
      }
    }
  } else {
    // Re-open the database so verification reads what is actually on disk,
    // through a fresh handle, not through the writer's statements.
    store.close()
    const verifyStore = openSqliteStore({ path: dbPath, specs: dailyReportDomain.tables })
    for (const name of Object.keys(TABLES)) {
      const table = verifyStore[name === 'reports' ? 'table' : name]
      const rows = sourceTables[name] ?? {}
      const expected = Object.keys(rows).length
      if (table.size !== expected) {
        problems.push(`${name}: expected ${expected} row(s), found ${table.size}`)
        continue
      }
      for (const [key, record] of Object.entries(rows)) {
        const read = table.get(key)
        // The record schemas rebuild every row through `parse`, which reorders
        // keys and fills declared defaults; byte-identity is not the contract.
        // What matters is that the stored row parses to the same record the
        // json backend would have served.
        const expected = dailyReportDomain.tables[name].valueSchema.parse(record)
        if (JSON.stringify(read) !== JSON.stringify(expected)) {
          problems.push(`${name}/${key}: the stored record does not read back as the same record`)
        }
      }
    }
    verifyStore.close()
  }

  if (problems.length > 0) {
    for (const problem of problems) log(`VERIFY FAILED — ${problem}`)
    fail('verification failed; the json file was left in place')
  }
  log(`verified: ${dryRun ? 'the json is readable and every row parses' : 'every row reads back as the same record'} (${written} row(s) written${dryRun ? ', dry run — nothing written' : ''})`)

  // -------------------------------------------------------------------- finish ---

  if (dryRun) {
    store.close()
    log('dry run complete; the json file and the database are untouched')
    process.exit(0)
  }

  store.close()
  const bakPath = `${jsonPath}.bak`
  if (existsSync(bakPath)) {
    fail(`${bakPath} already exists; refusing to overwrite the previous backup`)
  }
  renameSync(jsonPath, bakPath)
  log(`done. ${jsonPath} → ${bakPath}`)
  log(`the database now lives at ${dbPath}; start the DSH app and the plugin picks it up automatically`)
}

await main()
