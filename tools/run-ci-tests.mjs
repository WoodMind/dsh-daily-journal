#!/usr/bin/env node
/**
 * CI-safe test entry for dsh-daily-journal: `npm run test:ci`.
 *
 * The full suite is `npm test --silent` in package.json (a chain of
 * `node test/<file>.mjs` steps). This runner reads that very chain from
 * package.json — there is no second list to keep in sync — and executes each
 * script as its own process, in the same order, with a per-script timeout.
 * `npm test` itself is left untouched.
 *
 * What CI adapts, and why:
 *   - `test/tmeet-qr.mjs` renders the login QR with
 *     /Applications/Google Chrome.app and decodes it with /usr/bin/swift and
 *     Apple Vision. It is macOS-only and cannot run on Linux runners, so it is
 *     skipped on every OS other than macOS.
 *   - `test/layout.mjs` and `test/heat-054-browser.mjs` (started by
 *     test/client.mjs and test/heat-054.mjs) need a Chrome binary. Without one
 *     they print a skip line and exit 0; CI sets CHROME_PATH to a sentinel that
 *     does not exist so this is deterministic even when a runner ships Chrome.
 *   - Every other script (host.mjs, routing-050.mjs, tmeet-*.mjs, ...) loads
 *     the real plugin and expects `@deepseek-ai/schemastery` under
 *     ~/.dsh/profiles/desktop/node_modules. On a hosted runner that directory
 *     does not exist until the workflow prepares it (see .github/workflows/ci.yml).
 *
 * This runner adds no test weakening beyond the macOS-only skip above: a
 * failing script fails the run, and the skipped file is named in the summary.
 *
 * Environment:
 *   CI_TEST_TIMEOUT_MS   per-script timeout in ms (default 900000 = 15 min)
 *   RUNNER_TEMP          when set (GitHub Actions), the output of each failing
 *                        script is also saved there as ci-fail-<name>.log
 *
 * Usage: node tools/run-ci-tests.mjs [--list] [--help]
 * Exit codes: 0 all ran-and-passed (skips allowed), 1 failures/timeouts, 2 usage/config error.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/**
 * Tests that cannot run unchanged on every OS.
 * Anything not listed here runs on every platform, and a listed test runs
 * again as soon as its OS condition is met — the entry is not a mute button.
 */
const PLATFORM_SKIPS = {
  'test/tmeet-qr.mjs': {
    os: ['darwin'],
    reason: 'macOS only: renders the QR with /Applications/Google Chrome.app and decodes it with /usr/bin/swift + Apple Vision',
  },
}

const USAGE = `Usage: node tools/run-ci-tests.mjs [--list] [--help]

  (no flags)   run every script of package.json "scripts.test" that this OS supports
  --list       print the run/skip plan for this OS without running anything
  --help       show this text

Environment: CI_TEST_TIMEOUT_MS (per script, default 900000), RUNNER_TEMP (failure logs).`

/** Read the `node test/<file>.mjs` chain out of package.json. */
function testChain() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const chain = typeof pkg?.scripts?.test === 'string' ? pkg.scripts.test.trim() : ''
  if (chain === '') throw new Error('package.json has no scripts.test')
  return chain.split('&&').map((raw) => {
    const step = raw.trim().replace(/\s+/g, ' ')
    const match = /^node (test\/[A-Za-z0-9_./-]+\.mjs)$/.exec(step)
    if (match === null) {
      throw new Error(
        `scripts.test step ${JSON.stringify(step)} is not of the form "node test/<file>.mjs". ` +
          'tools/run-ci-tests.mjs reads that chain verbatim; update this runner if the test layout changes.',
      )
    }
    return match[1]
  })
}

function timeoutMs() {
  const raw = process.env.CI_TEST_TIMEOUT_MS
  if (raw === undefined || raw.trim() === '') return 900_000
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) throw new Error(`CI_TEST_TIMEOUT_MS must be a positive number, got ${JSON.stringify(raw)}`)
  return value
}

function plan() {
  const files = testChain()
  const run = []
  const skipped = []
  for (const file of files) {
    const rule = PLATFORM_SKIPS[file]
    if (rule !== undefined && !rule.os.includes(process.platform)) {
      skipped.push({ file, reason: rule.reason })
    } else {
      run.push(file)
    }
  }
  return { files, run, skipped }
}

function main() {
  const args = process.argv.slice(2)
  let listOnly = false
  for (const arg of args) {
    if (arg === '--list') listOnly = true
    else if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      return
    } else {
      console.error(`run-ci-tests: unknown argument: ${arg}\n\n${USAGE}`)
      process.exit(2)
    }
  }

  let planned
  let limit
  try {
    planned = plan()
    limit = timeoutMs()
  } catch (error) {
    console.error(`run-ci-tests: ${error.message}`)
    process.exit(2)
  }
  const { files, run, skipped } = planned

  if (listOnly) {
    for (const file of files) {
      const skip = skipped.find((s) => s.file === file)
      if (skip !== undefined) console.log(`skip  ${file} — ${skip.reason}`)
      else console.log(`run   ${file}`)
    }
    console.log(`\n${run.length} to run, ${skipped.length} skipped on ${process.platform} (${files.length} scripts in package.json "test")`)
    return
  }

  console.log(`[ci] node ${process.version} on ${process.platform}; ${run.length} scripts to run, ${skipped.length} skipped, ${Math.round(limit / 1000)}s timeout each`)
  for (const skip of skipped) console.log(`[ci] SKIP ${skip.file} — ${skip.reason}`)

  const started = Date.now()
  const results = []
  for (const [index, file] of run.entries()) {
    const t0 = Date.now()
    process.stdout.write(`[ci] RUN  ${file} (${index + 1}/${run.length})\n`)
    const result = spawnSync(process.execPath, [file], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: limit,
      killSignal: 'SIGKILL',
    })
    const ms = Date.now() - t0
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
    const ok = result.error === undefined && result.status === 0
    results.push({ file, ok, ms, output, error: result.error, status: result.status, signal: result.signal })

    if (ok) {
      const lines = output.split('\n').map((line) => line.trim()).filter(Boolean)
      const digest = lines.length > 0 ? lines[lines.length - 1] : ''
      console.log(`[ci] ok   ${file} (${(ms / 1000).toFixed(1)}s)${digest === '' ? '' : ` — ${digest.slice(0, 160)}`}`)
      continue
    }

    // A script prints `ok` lines for earlier assertions even when it fails at
    // the end, so the failing output is shown in full context, not only the last line.
    const reason =
      result.error !== undefined
        ? result.error.message
        : result.signal !== null && result.signal !== undefined
          ? `killed by ${result.signal}`
          : `exit ${result.status}`
    console.log(`[ci] FAIL ${file} (${(ms / 1000).toFixed(1)}s) — ${reason}`)
    if (process.env.RUNNER_TEMP) {
      try {
        const logPath = join(process.env.RUNNER_TEMP, `ci-fail-${basename(file)}.log`)
        writeFileSync(logPath, output)
        console.log(`[ci]      full output saved to ${logPath}`)
      } catch (writeError) {
        console.log(`[ci]      could not save failure log: ${writeError.message}`)
      }
    }
    const lines = output.replace(/\n$/, '').split('\n')
    for (const line of lines.slice(-60)) console.log(`[ci]      | ${line}`)
    if (lines.length > 60) console.log(`[ci]      | ... (${lines.length - 60} earlier lines omitted)`)
  }

  const passed = results.filter((r) => r.ok)
  const failed = results.filter((r) => !r.ok)
  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  console.log(`\n[ci] ${passed.length} passed, ${failed.length} failed, ${skipped.length} skipped (${files.length} scripts in package.json "test") in ${seconds}s`)
  if (failed.length > 0) {
    console.log(`[ci] failed: ${failed.map((r) => r.file).join(', ')}`)
    process.exitCode = 1
  }
}

main()
