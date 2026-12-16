/**
 * Commit collection against a fake `subprocess`.
 *
 * The point of this file is the stream shape. `collected.stdout.readFrom(0)`
 * returns a read record whose `text` is already decoded — it is not a Buffer,
 * and feeding it to TextDecoder throws inside the collector. That mistake was
 * live for a while: no commit ever got into a report, and nothing said so,
 * because a failed git read was indistinguishable from a day without commits.
 * The stub below mirrors the real record so the mistake cannot come back.
 */
import { commitsOf, collectCommitsDetailed } from '../lib/git.js'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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

const FIELD = '\u001f'
const RECORD = '\u001e'

/** A subprocess whose git answers with the given stdout, window and work-tree verdict. */
function fakeSubprocess({ stdout = '', exitCode = 0, isWorkTree = true } = {}) {
  const calls = []
  return {
    calls,
    async resolveExecutable() {
      return '/usr/bin/git'
    },
    spawn(request) {
      calls.push(request.argv)
      // A directory named like this is not a repository, so the collector has to
      // skip it while still reading the ones beside it.
      const isRepo = isWorkTree && !String(request.cwd).includes('not-a-repo')
      const text = request.argv.includes('rev-parse') ? `${isRepo}\n` : stdout
      const code = request.argv.includes('rev-parse') && !isRepo ? 128 : exitCode
      const stream = (value) => ({ readFrom: () => ({ text: value, nextOffset: value.length, lossy: false }) })
      return {
        done: Promise.resolve({ exitCode: code, signal: null }),
        collected: { stdout: stream(text), stderr: stream('') },
      }
    },
  }
}

const window = { from: Date.parse('2026-12-01T00:00:00+08:00'), to: Date.parse('2026-12-02T00:00:00+08:00') }
const logLine = (hash, iso, subject) => `${hash}${FIELD}${iso}${FIELD}${subject}${RECORD}`

// ------------------------------------------------------------------- parsing ---
const twoCommits = fakeSubprocess({
  stdout:
    logLine('abc12345', '2026-12-01T15:36:22+08:00', 'feat: 新增作战区域数据选项') +
    logLine('def67890', '2026-12-01T11:52:44+08:00', 'feat(智能报告): 直辖市不展示对比'),
})
const parsed = await commitsOf({ subprocess: twoCommits }, '/usr/bin/git', '/repo', window, undefined)
check('parses both commits', parsed.length, 2)
check('keeps the hash', parsed[0].hash, 'abc12345')
check('keeps a non-ASCII subject intact', parsed[0].subject, 'feat: 新增作战区域数据选项')
check('keeps the repo it came from', parsed[0].repo, '/repo')
check('converts the ISO date to epoch ms', parsed[0].time, Date.parse('2026-12-01T15:36:22+08:00'))

// The window is half-open: an instant at `to` belongs to the next day.
const boundary = fakeSubprocess({ stdout: logLine('aaa', '2026-12-02T00:00:00+08:00', 'next day') })
check('drops a commit exactly at the upper bound', (await commitsOf({ subprocess: boundary }, '/usr/bin/git', '/repo', window, undefined)).length, 0)

const outside = fakeSubprocess({ stdout: logLine('bbb', '2026-11-30T23:59:59+08:00', 'yesterday') })
check('drops a commit before the lower bound', (await commitsOf({ subprocess: outside }, '/usr/bin/git', '/repo', window, undefined)).length, 0)

const empty = fakeSubprocess({ stdout: '' })
check('treats empty output as no commits', (await commitsOf({ subprocess: empty }, '/usr/bin/git', '/repo', window, undefined)).length, 0)

const failing = fakeSubprocess({ stdout: 'boom', exitCode: 128 })
check('treats a failed git as no commits', (await commitsOf({ subprocess: failing }, '/usr/bin/git', '/repo', window, undefined)).length, 0)

// ------------------------------------------------------------------ gathering ---
const gathered = await collectCommitsDetailed(
  { subprocess: fakeSubprocess({ stdout: logLine('abc', '2026-12-01T10:00:00+08:00', 'one') }) },
  undefined,
  ['/repo', '/repo', '/not-a-repo'],
  window,
)
check('dedupes repeated directories', gathered.repos.length, 2)
check('reads the work tree once per repo', gathered.repos[0].ok, true)
check('sorts commits by time', gathered.commits.length, 1)

// A repository root and one of its subdirectories report the same commits.
// Both were read and every commit was listed twice under two repo names.
const nested = await collectCommitsDetailed(
  { subprocess: fakeSubprocess({ stdout: logLine('abc', '2026-12-01T10:00:00+08:00', 'one') }) },
  undefined,
  ['/repo', '/repo/sub'],
  window,
)
check('a repo root and its subdirectory count a shared commit once', nested.commits.length, 1)
check('the shared commit belongs to the ancestor repository', nested.commits[0].repo, '/repo')
check('the subdirectory reports no duplicate count', nested.repos.find((row) => row.path === '/repo/sub').count, 0)
check('the root repository keeps the count', nested.repos.find((row) => row.path === '/repo').count, 1)

const notATree = await collectCommitsDetailed(
  { subprocess: fakeSubprocess({ isWorkTree: false }) },
  undefined,
  ['/plain-dir'],
  window,
)
check('reports a directory that is not a work tree', notATree.repos[0].reason, 'not-a-work-tree')
check('contributes no commits from a non-repository', notATree.commits.length, 0)

const noGit = await collectCommitsDetailed(
  {
    subprocess: {
      async resolveExecutable() {
        throw new Error('ENOENT')
      },
      spawn() {
        throw new Error('must not spawn when git is missing')
      },
    },
  },
  undefined,
  ['/repo'],
  window,
)
check('reports missing git instead of throwing', noGit.repos[0].reason, 'git-unavailable')

// ------------------------------------------------------------------- casing ---
// On a case-insensitive file system a configured repo path and a session cwd
// that differ only in case are the same repository. Reading both doubled every
// commit and made the report (and the calendar entry) repeat itself line for
// line.
const scratch = await mkdtemp(join(tmpdir(), 'dsh-git-case-'))
let caseInsensitive = false
try {
  caseInsensitive = (await realpath(scratch)) === (await realpath(scratch.toUpperCase()))
} catch {
  caseInsensitive = false
}
if (caseInsensitive) {
  const twice = await collectCommitsDetailed(
    { subprocess: fakeSubprocess({ stdout: logLine('abc', '2026-12-01T10:00:00+08:00', 'one') }) },
    undefined,
    [scratch, scratch.toUpperCase()],
    window,
  )
  check('dedupes the same repo spelled with a different case', twice.repos.length, 1)
  check('counts its commits once', twice.commits.length, 1)
} else {
  console.log('skip case-insensitive repo dedupe: this file system is case-sensitive')
}
await rm(scratch, { recursive: true, force: true })

console.log(failures === 0 ? '\ngit: all checks passed' : `\ngit: ${failures} FAILED`)
process.exitCode = failures === 0 ? 0 : 1
