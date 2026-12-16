/**
 * The collector: turn one day of raw session logs into a bounded, structured
 * snapshot.
 *
 * Everything here is deterministic. The snapshot is what a report is written
 * FROM — the numbers and file lists must never be invented by a model, so they
 * are computed here and handed over as data.
 */
import { collectCommitsDetailed } from './git.js'
import { resolve as resolvePath, posix } from 'node:path'

/** How many sessions at most are inspected for one day. */
const DEFAULT_MAX_SESSIONS = 40
/** Longest user-message excerpt kept per session. */
const EXCERPT_MAX = 160
/** Tools whose arguments name a file the session wrote to. */
const WRITE_TOOLS = new Set(['write', 'edit', 'multi_edit', 'apply_patch', 'notebook_edit', 'create_file'])

/**
 * Strip the harness's own inline blocks from user text.
 *
 * The runtime's own turns are already filtered out by `isUserAuthored`; this
 * handles the wrappers that can still be inlined in a genuine user message —
 * a quoted reminder, an addressable-message tag, a compression note. They are
 * environment boilerplate, not something the person wrote.
 * @param {string} text - raw message text.
 * @returns {string} the text with those blocks removed.
 */
function stripInjected(text) {
  return String(text ?? '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '\n')
    .replace(/<acp\b[^>]*>[\s\S]*?<\/acp>/gi, '\n')
    .replace(/\[Compressed conversation section\][\s\S]*?(?=\n\n|$)/gi, '\n')
    .replace(/[ \t]+/g, ' ')
}

/** First line of a text, clipped. */
function excerpt(text, max = EXCERPT_MAX) {
  const line = stripInjected(text).replace(/\s+/g, ' ').trim()
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`
}

/**
 * Whether a `user/message` event was actually typed by a person.
 *
 * The runtime appends its own turns through the same event type, and each one
 * carries a `source.kind` saying what it is: a runtime-context snapshot, a
 * time sample, a skill catalog, a subagent's closing notice, a finished job, a
 * relayed agent message. Counting those as questions inflates every number and
 * fills the excerpts with boilerplate, so only `kind: "user"` counts. A
 * message with no source predates the field and is taken at face value.
 * @param {object} event - one `user/message` event.
 * @returns {boolean} whether a person wrote it.
 */
function isUserAuthored(event) {
  const kind = event.data?.source?.kind
  return kind === undefined || kind === 'user'
}

/** Concatenate the text blocks of a message's content array. */
function messageText(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/** Every path named by an `apply_patch` body (`*** Add File:`, `*** Update File:`, `*** Move to:` ...). */
function patchFiles(text) {
  const found = []
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/.exec(line.trim())
    if (match !== null && match[1].trim().length > 0) found.push(match[1].trim())
  }
  return [...new Set(found)]
}

/** The files a write-like tool call names. */
function filesOfCall(name, args) {
  if (!WRITE_TOOLS.has(name) || args === null || typeof args !== 'object') return []
  for (const key of ['file_path', 'filePath', 'path', 'target_file']) {
    const value = args[key]
    if (typeof value === 'string' && value.length > 0) return [value]
  }
  // apply_patch names its targets inside the patch body, not in a path argument.
  // Its files were previously missed entirely, so filesChanged undercounted.
  if (name === 'apply_patch') {
    for (const key of ['input', 'patch', 'diff']) {
      if (typeof args[key] === 'string') return patchFiles(args[key])
    }
  }
  return []
}

/** A relative patch target is relative to the session's working directory. */
function resolveFile(file, cwd) {
  // Canonicalise the spelling: `/repo/./a.ts`, `/repo//a.ts` and a trailing
  // slash all name the same file. Without this the files-changed count
  // treated every variant as a separate file.
  const clean = (value) => {
    const normal = posix.normalize(value)
    return normal.length > 1 ? normal.replace(/\/+$/, '') : normal
  }
  if (file.startsWith('/')) return clean(file)
  if (typeof cwd !== 'string' || cwd.length === 0) return clean(file)
  return clean(resolvePath(cwd, file))
}

/** Parse a tool call's raw arguments into an object, tolerating malformed JSON. */
function parseArguments(raw) {
  if (raw !== null && typeof raw === 'object') return raw
  if (typeof raw !== 'string') return undefined
  try {
    const parsed = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * Fold one session's raw events inside a window into its contribution.
 * @param {string} sessionId - session identity.
 * @param {Array<object>} events - the session's complete raw event log.
 * @param {{ from: number, to: number }} window - half-open epoch bounds.
 * @returns {object} the session's contribution to the snapshot.
 */
function foldSession(sessionId, events, window, cwd) {
  let userMessages = 0
  let turns = 0
  let toolCalls = 0
  let firstActivity
  let lastActivity
  const excerpts = []
  const tools = new Map()
  const files = new Map()
  let todos
  const errors = []

  for (const event of events) {
    if (event.time < window.from || event.time >= window.to) continue
    firstActivity ??= event.time
    lastActivity = event.time
    switch (event.type) {
      case 'user/message': {
        if (!isUserAuthored(event)) break
        userMessages += 1
        const text = excerpt(messageText(event.data?.content))
        if (text.length > 0 && excerpts.length < 8) excerpts.push(text)
        break
      }
      case 'turn/start':
        turns += 1
        break
      case 'turn/end': {
        const reason = event.data?.reason
        if (reason !== null && typeof reason === 'object' && reason.kind === 'error') {
          const message = reason.error?.message
          if (typeof message === 'string') errors.push(excerpt(message, 120))
        }
        break
      }
      case 'tool/call': {
        toolCalls += 1
        const name = typeof event.data?.name === 'string' ? event.data.name : 'unknown'
        tools.set(name, (tools.get(name) ?? 0) + 1)
        for (const file of filesOfCall(name, parseArguments(event.data?.arguments))) {
          files.set(resolveFile(file, cwd), true)
        }
        break
      }
      case 'todo/write': {
        const list = event.data?.todos
        if (Array.isArray(list)) todos = list
        break
      }
      default:
        break
    }
  }

  return {
    sessionId,
    firstActivity,
    lastActivity,
    userMessages,
    turns,
    toolCalls,
    excerpts,
    tools: [...tools.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    files: [...files.keys()],
    todos,
    errors,
    // A window that only contains lifecycle traffic (for example a single
    // session/end-seed) is not a day's work. A session counts when it has a
    // real conversation event, a turn, or at least one tool call inside the
    // window — the last two also cover work continued from the day before.
    active: userMessages > 0 || turns > 0 || toolCalls > 0,
  }
}

/**
 * Collect one day's work.
 * @param {object} deps - the host capabilities the collector needs.
 * @param {object} deps.sessionQuery - the session-query engine.
 * @param {object} [deps.subprocess] - host subprocess capability, for git.
 * @param {{ from: number, to: number }} window - half-open epoch bounds.
 * @param {AbortSignal} signal - cancellation.
 * @param {object} [options] - collection bounds.
 * @param {number} [options.maxSessions] - cap on inspected sessions.
 * @param {string[]} [options.excludeCwd] - working directories to skip.
 * @param {string[]} [options.repoDirs] - directories to read git history from
 *   in addition to the sessions' working directories.
 * @returns {Promise<object>} the day's snapshot.
 */
export async function collect(deps, window, signal, options = {}) {
  const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS
  const excluded = options.excludeCwd ?? []
  const records = await deps.sessionQuery.listSessions(signal)

  const candidates = records
    .filter((record) => record.header.createdAt <= window.to)
    // A delegated child session is part of its parent's work, not separate work
    // of its own: counting both double-counts every turn and fills the report
    // with the prompts the parent agent wrote for itself.
    .filter((record) => record.header.parentSession === undefined)
    .filter((record) => {
      const cwd = record.header.cwd
      if (typeof cwd !== 'string') return true
      return !excluded.some((prefix) => cwd === prefix || cwd.startsWith(`${prefix}/`))
    })
    // Newest first: a day's work almost always lives in recent sessions, and
    // the cap has to cut the OLDEST candidates, not the newest.
    .slice(0, maxSessions)

  const titles = new Map()
  try {
    const snapshots = await deps.sessionQuery.readTitleSnapshots(
      candidates.map((record) => record.header.id),
      signal,
    )
    candidates.forEach((record, index) => {
      const result = snapshots[index]
      if (result?.status === 'fulfilled' && typeof result.value?.title === 'string') {
        titles.set(record.header.id, result.value.title)
      }
    })
  } catch {
    // Titles are cosmetic; a failed batch read must not sink the report.
  }

  const sessions = []
  const files = new Map()
  const todoItems = new Map()
  let todosDone = 0
  let todosOpen = 0
  let readOk = 0
  let readFailed = 0

  for (const record of candidates) {
    signal.throwIfAborted()
    const id = record.header.id
    let events
    try {
      const read = await deps.sessionQuery.readSession(id)
      readOk += 1
      events = Array.isArray(read.events) ? read.events : []
      // A forked session's log starts with the parent's inherited prefix.
      // Those events were already counted in the parent; counting them again
      // doubles prompts, tool calls and files. The count says how many leading
      // events are inherited (a normal fork has no parentSession header).
      const inherited = Number(read.inheritedEventCount ?? 0)
      if (Number.isFinite(inherited) && inherited > 0) events = events.slice(Math.trunc(inherited))
    } catch {
      readFailed += 1
      continue
    }
    const folded = foldSession(id, events, window, record.header.cwd)
    if (!folded.active) continue
    for (const file of folded.files) files.set(file, (files.get(file) ?? 0) + 1)
    if (Array.isArray(folded.todos)) {
      for (const item of folded.todos) {
        if (typeof item?.content !== 'string') continue
        // The todo list is global (one latest status per content), so each item
        // remembers the directory of the session that wrote it. Candidates are
        // newest first: a pending item in an older session must not overwrite
        // the completed status a newer session recorded for the same content.
        if (!todoItems.has(item.content)) {
          todoItems.set(item.content, { status: item.status, cwd: record.header.cwd ?? '' })
        }
      }
    }
    sessions.push({
      id,
      title: titles.get(id) ?? '',
      cwd: record.header.cwd ?? '',
      createdAt: record.header.createdAt,
      firstActivity: folded.firstActivity,
      lastActivity: folded.lastActivity,
      userMessages: folded.userMessages,
      turns: folded.turns,
      toolCalls: folded.toolCalls,
      excerpts: folded.excerpts,
      tools: folded.tools.slice(0, 6),
      files: folded.files.slice(0, 40),
      errors: folded.errors.slice(0, 5),
    })
  }

  for (const todo of todoItems.values()) {
    if (todo.status === 'completed') todosDone += 1
    else todosOpen += 1
  }

  // Repositories come from two places: the directories the person configured,
  // and the working directories the day's sessions actually ran in. The first
  // covers a repo worked in without a session started inside it; the second
  // keeps the report useful on a machine where nobody configured anything.
  const directories = [
    ...new Set([
      ...(options.repoDirs ?? []),
      ...sessions.map((session) => session.cwd).filter((cwd) => typeof cwd === 'string' && cwd.length > 0),
    ]),
  ]
  let commits = []
  let repos = []
  if (deps.subprocess !== undefined) {
    try {
      const result = await collectCommitsDetailed({ subprocess: deps.subprocess }, signal, directories, window)
      commits = result.commits
      repos = result.repos
    } catch {
      commits = []
      repos = []
    }
  }

  sessions.sort((a, b) => a.firstActivity - b.firstActivity)

  const stats = {
    sessions: sessions.length,
    turns: sessions.reduce((sum, session) => sum + session.turns, 0),
    userMessages: sessions.reduce((sum, session) => sum + session.userMessages, 0),
    toolCalls: sessions.reduce((sum, session) => sum + session.toolCalls, 0),
    filesChanged: files.size,
    commits: commits.length,
    todosDone,
    todosOpen,
  }

  return {
    from: window.from,
    to: window.to,
    // How much of the candidate set was actually readable. The caller checks
    // this before replacing an existing report: a transient failure reading
    // every session must not turn a real day into an empty "no work" report.
    coverage: { candidates: candidates.length, readOk, readFailed },
    sessions,
    files: [...files.entries()].sort((a, b) => b[1] - a[1]).map(([file, count]) => ({ file, count })),
    commits,
    repos,
    todos: [...todoItems.entries()].map(([content, todo]) => ({ content, status: todo.status, cwd: todo.cwd })),
    stats,
  }
}
