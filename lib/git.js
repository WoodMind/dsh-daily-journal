/**
 * Git commit collection through the host `subprocess` capability.
 *
 * There is no first-party git-log service, so the collector spawns `git`
 * itself. The macOS Xcode stub at `/usr/bin/git` opens an installer dialog
 * instead of running, so it only counts as present once `xcode-select -p`
 * succeeds — the same guard `dsh-workspace-changes` uses.
 */
import { homedir } from 'node:os'
import { realpath } from 'node:fs/promises'

/** Cap on the bytes one git invocation may return. */
const MAX_BYTES = 1 << 20

/** Field separator inside one `git log` record (unit separator). */
const FIELD = '\u001f'
/** Record separator between `git log` records. */
const RECORD = '\u001e'

/**
 * Resolve a usable `git` executable once per plugin lifetime.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context with `subprocess`.
 * @param {AbortSignal} signal - plugin lifetime.
 * @returns {Promise<string | null>} the executable path, or null when git is unavailable.
 */
export async function resolveGit(ctx, signal) {
  let executable
  try {
    executable = await ctx.subprocess.resolveExecutable('git', undefined, signal)
  } catch {
    return null
  }
  if (process.platform !== 'darwin' || executable !== '/usr/bin/git') return executable
  const probe = await ctx.subprocess
    .spawn({
      argv: ['/usr/bin/xcode-select', '-p'],
      cwd: homedir(),
      stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
      graceMs: 1000,
      signal,
    })
    .done.catch(() => ({ exitCode: null }))
  return probe.exitCode === 0 ? executable : null
}

/**
 * Run one command and return its stdout text.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context with `subprocess`.
 * @param {string} executable - resolved executable path.
 * @param {string[]} args - argv tail.
 * @param {string} cwd - working directory.
 * @param {AbortSignal} signal - cancellation.
 * @returns {Promise<{ exitCode: number | null, stdout: string }>}
 */
async function run(ctx, executable, args, cwd, signal) {
  const handle = ctx.subprocess.spawn({
    argv: [executable, ...args],
    cwd,
    stdio: { stdin: 'ignore', stdout: { maxBytes: MAX_BYTES }, stderr: { maxBytes: 65536 } },
    graceMs: 5000,
    signal,
  })
  const { exitCode } = await handle.done.catch(() => ({ exitCode: null }))
  // `readFrom` returns a read record, not bytes; the text field is already decoded.
  const stdout = handle.collected.stdout === undefined ? '' : String(handle.collected.stdout.readFrom(0)?.text ?? '')
  return { exitCode, stdout }
}

/**
 * Whether a directory is the root of a git work tree.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {string} executable - resolved git path.
 * @param {string} cwd - candidate directory.
 * @param {AbortSignal} signal - cancellation.
 * @returns {Promise<boolean>}
 */
async function isWorkTree(ctx, executable, cwd, signal) {
  const { exitCode } = await run(ctx, executable, ['rev-parse', '--is-inside-work-tree'], cwd, signal)
  return exitCode === 0
}

/**
 * 0.6.2: walk up from a directory that is not itself a work tree and return
 * the first ancestor directory that is — the repository that contains it.
 * This is the nested-work-tree case: a configured path or a session cwd sits
 * in a parent folder whose git repository lives in a subdirectory (or, less
 * often, the repository is an ancestor of the directory). Without this walk
 * the directory is reported `not-a-work-tree` and the commits of the
 * repository that actually contains it never reach the day's collection.
 *
 * The walk stops at the filesystem root. A path that has no repository
 * ancestor anywhere returns null, and the caller keeps reporting it as
 * `not-a-work-tree`.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {string} executable - resolved git path.
 * @param {string} cwd - a directory that is not itself a work tree.
 * @param {AbortSignal} signal - cancellation.
 * @returns {Promise<string | null>} the nearest ancestor work tree, or null.
 */
async function nearestWorkTree(ctx, executable, cwd, signal) {
  const trimmed = cwd.replace(/\/+$/, '')
  if (trimmed.length === 0) return null
  const separator = trimmed.includes('\\') && !trimmed.includes('/') ? '\\' : '/'
  let current = trimmed
  // Cap the walk so a pathological path cannot spin forever; a real filesystem
  // is never deeper than this.
  for (let depth = 0; depth < 64; depth += 1) {
    const parent = current.slice(0, Math.max(current.lastIndexOf(separator), 0))
    if (parent.length === 0 || parent === current) return null
    current = parent
    if (await isWorkTree(ctx, executable, current, signal)) return current
  }
  return null
}

/**
 * Read the commits of one repository inside a time window.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {string} executable - resolved git path.
 * @param {string} repo - repository directory.
 * @param {{ from: number, to: number }} window - half-open epoch bounds.
 * @param {AbortSignal} signal - cancellation.
 * @returns {Promise<Array<{ repo: string, hash: string, time: number, subject: string }>>}
 */
export async function commitsOf(ctx, executable, repo, window, signal) {
  const args = [
    'log',
    `--since=${new Date(window.from).toISOString()}`,
    `--until=${new Date(window.to).toISOString()}`,
    '--no-merges',
    `--pretty=format:%h${FIELD}%cI${FIELD}%s${RECORD}`,
    '--max-count=200',
  ]
  const { exitCode, stdout } = await run(ctx, executable, args, repo, signal)
  if (exitCode !== 0) return []
  const commits = []
  for (const record of stdout.split(RECORD)) {
    const trimmed = record.trim()
    if (trimmed.length === 0) continue
    const [hash, iso, ...subject] = trimmed.split(FIELD)
    if (hash === undefined || iso === undefined) continue
    const time = Date.parse(iso)
    if (!Number.isFinite(time) || time < window.from || time >= window.to) continue
    commits.push({ repo, hash, time, subject: subject.join(FIELD).trim() })
  }
  return commits
}

/**
 * Collect commits for every distinct repository among the given directories.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {AbortSignal} signal - plugin lifetime.
 * @param {string[]} directories - candidate working directories.
 * @param {{ from: number, to: number }} window - half-open epoch bounds.
 * @returns {Promise<Array<{ repo: string, hash: string, time: number, subject: string }>>}
 */
export async function collectCommits(ctx, signal, directories, window) {
  const result = await collectCommitsDetailed(ctx, signal, directories, window)
  return result.commits
}

/**
 * Collect commits, and say what happened to every directory asked about.
 *
 * A configured repository that contributes nothing is a question the person
 * will ask ("I added that path, why is it empty?"), and the answer is never
 * guessable from an empty list: the path may not be a work tree, git may be
 * missing, or the window may simply hold no commits. So each directory comes
 * back with its own status instead of being silently dropped.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {AbortSignal} signal - plugin lifetime.
 * @param {string[]} directories - candidate directories.
 * @param {{ from: number, to: number }} window - half-open epoch bounds.
 * @returns {Promise<{ commits: Array<object>, repos: Array<{ path: string, ok: boolean, reason: string, count: number }> }>}
 */
export async function collectCommitsDetailed(ctx, signal, directories, window) {
  const executable = await resolveGit(ctx, signal)
  // One repository can reach us under two spellings: a configured path and a
  // session's cwd that differ only in case are the same directory on macOS
  // (and Windows). Treating them as two repositories reads every commit twice
  // and doubles the day's count, so resolve each path to its real name first.
  // A path that cannot be resolved is kept as given — the work-tree probe
  // will report it as a failure rather than the whole collection throwing.
  const seen = new Set()
  const unique = []
  for (const dir of directories) {
    if (typeof dir !== 'string' || dir.length === 0) continue
    let canonical = dir
    try {
      canonical = await realpath(dir)
    } catch {
      // Missing directory: dedupe by the spelling we were given.
    }
    if (seen.has(canonical)) continue
    seen.add(canonical)
    unique.push(canonical)
  }
  if (executable === null) {
    return {
      commits: [],
      repos: unique.map((path) => ({ path, ok: false, reason: 'git-unavailable', count: 0 })),
    }
  }
  const commits = []
  const repos = []
  // A directory that is not a work tree may still sit inside one: a configured
  // path or a session cwd in a parent folder whose git repository lives in a
  // subdirectory (or an ancestor). Walking up finds that repository so its
  // commits still reach the day. The walk result is memoised per directory —
  // several directories under the same parent share one ancestor.
  const ancestorCache = new Map()
  for (const repo of unique.slice(0, 40)) {
    try {
      // Read the commits of the nearest work tree that contains `repo`. When
      // `repo` is itself one, that is `repo`; otherwise it is the ancestor the
      // walk finds. The row keeps `repo` as its path so the report still shows
      // the directory the person configured or the session ran in.
      let workTree = repo
      if (!(await isWorkTree(ctx, executable, repo, signal))) {
        if (!ancestorCache.has(repo)) ancestorCache.set(repo, await nearestWorkTree(ctx, executable, repo, signal))
        const found = ancestorCache.get(repo)
        if (found === null) {
          repos.push({ path: repo, ok: false, reason: 'not-a-work-tree', count: 0 })
          continue
        }
        workTree = found
      }
      const found = await commitsOf(ctx, executable, workTree, window, signal)
      // Tag each commit with the row it was read for, so the dedup and count
      // below can tell "which directory asked" from "which work tree answered".
      commits.push(...found.map((commit) => ({ ...commit, rowPath: repo })))
      repos.push({ path: repo, ok: true, reason: '', count: found.length })
    } catch (error) {
      // One unreadable repository must not sink the whole report.
      repos.push({ path: repo, ok: false, reason: error instanceof Error ? error.message : String(error), count: 0 })
    }
  }
  // A configured repository root and one of its subdirectories share the same
  // commits. Reading both produced one line per hash for each path and doubled
  // the day's commit count. Keep one entry per hash, preferring the ancestor
  // repository (root over subdirectory); unrelated repositories that happen to
  // contain the same hash keep their own copies.
  //
  // `rowPath` is the directory we were asked about (the report row); `commitRepo`
  // is the work tree the commits actually came from. An ancestor relationship
  // between two row paths still prefers the shallower row; an ancestor between
  // two commit repos prefers the shallower commit repo.
  const isAncestor = (a, b) => {
    const left = String(a ?? '').replace(/\/+$/, '')
    const right = String(b ?? '').replace(/\/+$/, '')
    return left.length > 0 && left !== right && (right.startsWith(left + '/') || right.startsWith(left + '\\'))
  }
  const byHash = new Map()
  for (const commit of commits) {
    const previous = byHash.get(commit.hash)
    if (previous === undefined) {
      byHash.set(commit.hash, commit)
      continue
    }
    // Prefer the commit whose work tree is the ancestor of the other's: the
    // shallower repository owns the hash. When neither work tree is an
    // ancestor of the other (unrelated repositories that happen to share a
    // hash), keep the first one read.
    if (isAncestor(commit.repo, previous.repo)) byHash.set(commit.hash, commit)
  }
  const uniqueCommits = [...byHash.values()].sort((a, b) => a.time - b.time)
  for (const row of repos) {
    // Count the commits that belong to this row. A commit belongs to the row
    // whose work tree is the ancestor of (or equal to) every other work tree
    // that produced the same hash — i.e. the shallowest repository that owns
    // it. A row that only ever served as a container for a shallower
    // repository's commits counts zero, exactly as before.
    if (row.ok) {
      row.count = uniqueCommits.filter((commit) => {
        if (commit.repo !== row.path) return false
        // This row's work tree owns the commit. It counts only when no other
        // row's work tree is a shallower ancestor of this row's work tree
        // (which would mean the commit was absorbed by a higher repository).
        return !repos.some((other) => other !== row && other.ok && isAncestor(other.path, row.path))
      }).length
    }
  }
  return { commits: uniqueCommits, repos }
}
