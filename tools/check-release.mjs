#!/usr/bin/env node
/**
 * Release consistency check for dsh-daily-journal.
 *
 * A release version lives in three tracked places, and all three must agree:
 *
 *   1. package.json            -> "version": "X.Y.Z"
 *   2. CHANGELOG.md            -> newest version heading, e.g. `## 0.6.4 — 2026-12-28`
 *   3. docs/market/index.json  -> plugins[name = package.json "name"].versions[].version
 *
 * A `## 未发布` (or `## Unreleased`) section on top of CHANGELOG.md is skipped:
 * it is where notes are collected until the release commit turns them into a
 * versioned heading. Only `## ` headings can open or close a section, so the
 * body of a version section may contain any `### ` subsections.
 *
 * Usage:
 *   node tools/check-release.mjs                 # check the three files
 *   node tools/check-release.mjs --tag           # ... and require annotated tag v<version>
 *   node tools/check-release.mjs --notes         # print the CHANGELOG body of the package version
 *   node tools/check-release.mjs --root <dir>    # check another checkout (default: this repo)
 *
 * With --tag, a GITHUB_REF_NAME set by GitHub Actions must also equal v<version>
 * (this is how the tag-triggered Release workflow refuses mismatched tags).
 *
 * Exit codes: 0 = consistent, 1 = check failed, 2 = usage error.
 * No dependencies; Node.js >= 18.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?$/
const DASHES = '[—–-]'
const VERSION_PATTERN = '((?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?)'
// `## 0.6.4 — 2026-12-28` (em dash, en dash or hyphen; the date is optional).
// A trailing parenthetical note is tolerated for historical headings such as
// `## 0.2.0 — 2026-12-16（封版）`.
const VERSION_HEADING = new RegExp(`^##\\s+${VERSION_PATTERN}(?:\\s+${DASHES}\\s+(\\d{4}-\\d{2}-\\d{2}))?(?:\\s*(?:（[^）]*）|\\([^)]*\\)))?\\s*$`)

const USAGE = `Usage: node tools/check-release.mjs [--tag] [--notes] [--root <dir>]

  (no flags)   check package.json, CHANGELOG.md and docs/market/index.json agree
  --tag        also require an annotated git tag v<version> (and, when set,
               require GITHUB_REF_NAME to equal that tag)
  --notes      print the CHANGELOG section body of the package.json version
  --root DIR   repository root to check (default: the repo containing this script)

Exit codes: 0 consistent, 1 check failed, 2 usage error.`

function usage(message) {
  console.error(`check-release: ${message}\n\n${USAGE}`)
  process.exit(2)
}

function parseArgs(argv) {
  const opts = { tag: false, notes: false, root: fileURLToPath(new URL('..', import.meta.url)) }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--tag') opts.tag = true
    else if (arg === '--notes') opts.notes = true
    else if (arg === '--root') {
      const value = argv[++i]
      if (value === undefined || value === '') usage('--root needs a directory')
      opts.root = resolve(value)
    } else if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else usage(`unknown argument: ${arg}`)
  }
  return opts
}

/**
 * Split CHANGELOG.md into its versioned sections, in file order.
 *
 * Returns { sections, malformed }:
 *   sections   [{ version, date, heading, body }] for every `## X.Y.Z — DATE`
 *              (or `## X.Y.Z`) heading, body = everything until the next `## `.
 *   malformed  any `## ` heading that starts with something version-like but
 *              does not match the release heading format (e.g. `## v0.7.0`).
 * Other `## ` headings — `## 未发布`, `## Unreleased`, ... — are skipped; they
 * still end the previous section, and a `## 未发布` block on top never counts
 * as the newest version. Headings inside fenced code blocks are ignored.
 */
export function parseChangelog(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n')
  const sections = []
  const malformed = []
  let open = null
  let fence = null
  const close = (end) => {
    if (open === null) return
    sections.push({ version: open.version, date: open.date, heading: open.heading, body: lines.slice(open.start, end).join('\n').trim() })
    open = null
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fenceMatch !== null) {
      const marker = fenceMatch[1]
      if (fence === null) {
        if (!(marker[0] === '`' && fenceMatch[2].includes('`'))) fence = { char: marker[0], length: marker.length }
      } else if (marker[0] === fence.char && marker.length >= fence.length && fenceMatch[2].trim() === '') {
        fence = null
      }
      continue
    }
    if (fence !== null) continue
    if (!/^##\s/.test(line)) continue
    close(i)
    const match = VERSION_HEADING.exec(line)
    if (match !== null && (match[2] === undefined || isCalendarDate(match[2]))) {
      open = { version: match[1], date: match[2] ?? '', heading: line.trim(), start: i + 1 }
    } else if (match !== null || /^##\s+v?\d+\.\d/.test(line)) {
      malformed.push(line.trim())
    }
  }
  close(lines.length)
  return { sections, malformed }
}

function isCalendarDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (match === null) return false
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3])
}

function readText(path, failures, label) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    failures.push(`cannot read ${label}: ${error.message}`)
    return null
  }
}

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const failures = []
  const oks = []

  // ---- 1. package.json ------------------------------------------------------
  let pkg = null
  const pkgText = readText(join(opts.root, 'package.json'), failures, 'package.json')
  if (pkgText !== null) {
    try {
      pkg = JSON.parse(pkgText)
    } catch (error) {
      failures.push(`package.json is not valid JSON: ${error.message}`)
    }
  }
  const version = pkg !== null && typeof pkg.version === 'string' ? pkg.version : null
  const name = pkg !== null && typeof pkg.name === 'string' ? pkg.name : null
  if (pkg !== null) {
    if (version === null) failures.push('package.json has no string "version"')
    else if (!SEMVER.test(version)) failures.push(`package.json version "${version}" is not plain SemVer X.Y.Z (or X.Y.Z-prerelease); no leading "v"`)
    else oks.push(`package.json version ${version}`)
  }

  // ---- 2. CHANGELOG.md ------------------------------------------------------
  let sections = null
  const changelogText = readText(join(opts.root, 'CHANGELOG.md'), failures, 'CHANGELOG.md')
  if (changelogText !== null) {
    const parsed = parseChangelog(changelogText)
    sections = parsed.sections
    for (const heading of parsed.malformed) {
      failures.push(`CHANGELOG.md has a malformed version heading: "${heading}" (expected "## X.Y.Z — YYYY-MM-DD")`)
    }
    const versioned = sections
    if (versioned.length === 0) {
      failures.push('CHANGELOG.md has no "## X.Y.Z — YYYY-MM-DD" version heading')
    } else if (version !== null) {
      const newest = versioned[0]
      if (newest.version !== version) {
        failures.push(`CHANGELOG.md newest version heading is ${newest.version} ("${newest.heading}") but package.json is ${version}`)
      } else {
        oks.push(`CHANGELOG.md newest version heading is ${version} ("${newest.heading}")`)
      }
      const same = versioned.filter((s) => s.version === version)
      if (same.length > 1) failures.push(`CHANGELOG.md has ${same.length} version headings for ${version}; keep one`)
      const mine = same[0]
      if (mine !== undefined && mine.body === '') failures.push(`CHANGELOG.md section for ${version} is empty`)
      if (mine !== undefined && mine.body !== '') oks.push(`CHANGELOG.md section for ${version} has body text`)
    }
  }

  // ---- --notes: print the section body and stop ------------------------------
  if (opts.notes) {
    if (version === null || sections === null) process.exit(1)
    const mine = sections.find((s) => s.version === version)
    if (mine === undefined || mine.body === '') {
      console.error(`check-release: CHANGELOG.md has no non-empty section for ${version}`)
      process.exit(1)
    }
    process.stdout.write(`${mine.body}\n`)
    return
  }

  // ---- 3. docs/market/index.json --------------------------------------------
  const marketText = readText(join(opts.root, 'docs', 'market', 'index.json'), failures, 'docs/market/index.json')
  if (marketText !== null) {
    let market = null
    try {
      market = JSON.parse(marketText)
    } catch (error) {
      failures.push(`docs/market/index.json is not valid JSON: ${error.message}`)
    }
    if (market !== null) {
      const plugins = Array.isArray(market.plugins) ? market.plugins : []
      const entry = name === null ? undefined : plugins.find((p) => p !== null && typeof p === 'object' && p.name === name)
      if (entry === undefined) {
        failures.push(`docs/market/index.json has no plugin entry named ${name === null ? '(unknown)' : name}`)
      } else {
        const listed = Array.isArray(entry.versions) ? entry.versions.map((v) => (v !== null && typeof v === 'object' ? v.version : undefined)).filter((v) => typeof v === 'string') : []
        if (version !== null && listed.includes(version)) {
          oks.push(`docs/market/index.json lists ${version} for ${name}`)
        } else {
          failures.push(`docs/market/index.json plugin ${name} does not list ${version === null ? '(unknown version)' : version} (has: ${listed.join(', ') || 'none'})`)
        }
      }
    }
  }

  // ---- 4. optional tag check -------------------------------------------------
  if (opts.tag && version !== null) {
    const tag = `v${version}`
    const refName = process.env.GITHUB_REF_NAME
    if (refName !== undefined && refName !== '' && refName !== tag) {
      failures.push(`GITHUB_REF_NAME is "${refName}" but package.json version ${version} expects tag ${tag}`)
    }
    try {
      const type = git(opts.root, ['cat-file', '-t', `refs/tags/${tag}`])
      if (type !== 'tag') {
        failures.push(`tag ${tag} is ${type === 'commit' ? 'a lightweight tag' : `a ${type} object`}; release tags must be annotated (git tag -a ${tag} -m "...")`)
      } else {
        const target = git(opts.root, ['rev-list', '-n', '1', `refs/tags/${tag}`]).slice(0, 7)
        oks.push(`annotated tag ${tag} exists (commit ${target})`)
      }
    } catch {
      failures.push(`git tag ${tag} does not exist in this checkout (run "git fetch --tags" or create it with git tag -a ${tag} -m "...")`)
    }
  }

  const label = name === null ? opts.root : `${name} @ ${opts.root}`
  console.log(`check-release: ${label}`)
  for (const line of oks) console.log(`  ok    ${line}`)
  for (const line of failures) console.log(`  FAIL  ${line}`)
  if (failures.length > 0) {
    console.log(`\nFAIL: ${failures.length} problem${failures.length === 1 ? '' : 's'} found — package.json, CHANGELOG.md, docs/market/index.json${opts.tag ? ' and the release tag' : ''} must agree.`)
    process.exitCode = 1
  } else {
    console.log(`\nPASS: release metadata is consistent (${version}).`)
  }
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) main()
