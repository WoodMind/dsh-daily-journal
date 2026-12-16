// Collector regressions: what counts as a session and what counts as a file
// change. These numbers reach the report's header and summary; no other test
// drives lib/collector.js directly.
import { collect } from '../lib/collector.js'

const HOUR = 3600000
const FROM = Date.UTC(2026, 11, 15, 0, 0, 0)
const TO = FROM + 24 * HOUR
const window = { from: FROM, to: TO }
const signal = new AbortController().signal

let failures = 0
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${name}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
}

async function collectWith(sessions) {
  const byId = new Map(sessions.map((session) => [session.id, session]))
  const deps = {
    sessionQuery: {
      listSessions: async () => sessions.map((session) => ({
        header: {
          id: session.id,
          createdAt: FROM - HOUR,
          cwd: session.cwd ?? '/Users/liyu/workspace',
          parentSession: session.parentSession,
        },
      })).reverse(),
      readTitleSnapshots: async (ids) => ids.map((id) => ({ status: 'fulfilled', value: { title: id } })),
      readSession: async (id) => ({ events: byId.get(id)?.events ?? [] }),
    },
  }
  return collect(deps, window, signal)
}

const at = (minutes) => FROM + minutes * 60000

console.log('collector: session activity')
{
  const snapshot = await collectWith([
    {
      id: 'only-seed',
      events: [
        { time: at(1), type: 'session/start', data: {} },
        { time: at(2), type: 'turn/end', data: { reason: 'end_turn' } },
        { time: at(3), type: 'session/end-seed', data: { reason: 'finished' } },
      ],
    },
    {
      id: 'continued-tools',
      cwd: '/Users/liyu/work/healthy-finances',
      events: [
        { time: at(4), type: 'session/end-seed', data: {} },
        { time: at(5), type: 'tool/call', data: { name: 'bash', arguments: JSON.stringify({ command: 'git status' }) } },
        { time: at(6), type: 'tool/call', data: { name: 'read', arguments: JSON.stringify({ file_path: '/tmp/x' }) } },
      ],
    },
    {
      id: 'typed-today',
      events: [
        { time: at(7), type: 'user/message', data: { content: [{ type: 'text', text: '帮我看下这个报错' }] } },
      ],
    },
  ])
  const ids = snapshot.sessions.map((session) => session.id).sort()
  check('a session with only lifecycle events is not counted', snapshot.stats.sessions === 2 && !ids.includes('only-seed'), JSON.stringify(ids))
  check('a session continued across midnight through tool calls is counted', ids.includes('continued-tools'))
  const continued = snapshot.sessions.find((session) => session.id === 'continued-tools')
  check('its turns stay zero because none started today', continued?.turns === 0)
  check('its tool calls are still attributed to today', continued?.toolCalls === 2 && snapshot.stats.toolCalls === 2)
  const typed = snapshot.sessions.find((session) => session.id === 'typed-today')
  check('a session with a typed message is counted with its excerpt', typed?.userMessages === 1 && typed.excerpts[0] === '帮我看下这个报错')
  check('lifecycle-only traffic does not inflate the turn count', snapshot.stats.turns === 0)
}

console.log('collector: files touched by apply_patch')
{
  const patch = [
    '*** Begin Patch',
    '*** Add File: /repo/a.ts',
    '+export const a = 1',
    '*** Update File: /repo/a.ts',
    '@@ -1 +1 @@',
    '-export const a = 1',
    '+export const a = 2',
    '*** Add File: /repo/b.ts',
    '+export const b = 2',
    '*** Update File: src/rel.ts',
    '@@ -1 +1 @@',
    '-old',
    '+new',
    '*** Delete File: /repo/old.ts',
    '*** Update File: /repo/a.ts',
    '*** Move to: /repo/moved.ts',
    '*** End Patch',
  ].join('\n')
  const snapshot = await collectWith([
    {
      id: 'patchy',
      cwd: '/repo',
      events: [
        { time: at(10), type: 'tool/call', data: { name: 'apply_patch', arguments: JSON.stringify({ input: patch }) } },
        { time: at(11), type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ file_path: '/repo/out.md' }) } },
        { time: at(12), type: 'tool/call', data: { name: 'apply_patch', arguments: '{not json' } },
      ],
    },
  ])
  const session = snapshot.sessions[0]
  const files = (session?.files ?? []).slice().sort()
  const expected = [
    '/repo/a.ts',
    '/repo/b.ts',
    '/repo/moved.ts',
    '/repo/old.ts',
    '/repo/out.md',
    '/repo/src/rel.ts',
  ]
  check('every add/update/delete/move target is collected', JSON.stringify(files) === JSON.stringify(expected), JSON.stringify(files))
  check('a path repeated in one patch and a repeated patch target are deduplicated', files.filter((file) => file === '/repo/a.ts').length === 1)
  check('a relative patch target is resolved against the session cwd', files.includes('/repo/src/rel.ts'))
  check('the header file count includes patch targets', snapshot.stats.filesChanged === expected.length, String(snapshot.stats.filesChanged))
  check('a plain write tool still counts as a file change', files.includes('/repo/out.md'))
  check('malformed arguments do not drop the tool call', snapshot.stats.toolCalls === 3)
}

console.log('collector: shared files across sessions')
{
  const snapshot = await collectWith([
    {
      id: 'one',
      cwd: '/repo',
      events: [{ time: at(20), type: 'tool/call', data: { name: 'edit', arguments: { file_path: '/repo/shared.ts' } } }],
    },
    {
      id: 'two',
      cwd: '/repo',
      events: [
        { time: at(21), type: 'tool/call', data: { name: 'edit', arguments: { file_path: '/repo//shared.ts' } } },
        { time: at(22), type: 'tool/call', data: { name: 'write', arguments: { file_path: 'only-two.ts' } } },
      ],
    },
  ])
  const files = snapshot.sessions.flatMap((session) => session.files).sort()
  check('an edit tool object argument and a path written relative both count', files.includes('/repo/shared.ts') && files.includes('/repo/only-two.ts'), JSON.stringify(files))
  check('the header counts unique files, not tool calls', snapshot.stats.filesChanged === 2, String(snapshot.stats.filesChanged))
}

// The helper above reverses its input; these cases need explicit newest-first
// order and per-session read failures, so they build the query double directly.
function queryFor(entries) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  return {
    listSessions: async () => entries.map((entry) => ({
      header: { id: entry.id, createdAt: FROM - HOUR, cwd: entry.cwd ?? '/repo' },
    })),
    readTitleSnapshots: async (ids) => ids.map((id) => ({ status: 'fulfilled', value: { title: id } })),
    readSession: async (id) => {
      const entry = byId.get(id)
      if (entry?.fail) throw new Error('SQLITE_BUSY')
      return { events: entry?.events ?? [], inheritedEventCount: entry?.inheritedEventCount }
    },
  }
}

console.log('collector: newest todo status wins over an older pending copy')
{
  const snapshot = await collect({ sessionQuery: queryFor([
    {
      id: 'newer',
      events: [
        { time: at(1), type: 'todo/write', data: { todos: [{ content: '同一待办', status: 'completed' }] } },
        { time: at(2), type: 'user/message', data: { content: [{ type: 'text', text: '收尾' }] } },
      ],
    },
    {
      id: 'older',
      events: [
        { time: at(3), type: 'todo/write', data: { todos: [{ content: '同一待办', status: 'pending' }] } },
        { time: at(4), type: 'tool/call', data: { name: 'read', arguments: {} } },
      ],
    },
  ]) }, window, signal)
  const todo = snapshot.todos.find((item) => item.content === '同一待办')
  check('a completed todo is not reverted by an older session copy', todo?.status === 'completed', JSON.stringify(todo))
  check('the completed todo is counted as done', snapshot.stats.todosDone === 1 && snapshot.stats.todosOpen === 0, JSON.stringify(snapshot.stats))
}

console.log('collector: a fork prefix is not counted twice')
{
  const snapshot = await collect({ sessionQuery: queryFor([
    {
      id: 'fork',
      inheritedEventCount: 2,
      events: [
        { time: at(5), type: 'user/message', data: { content: [{ type: 'text', text: '父会话提问' }] } },
        { time: at(6), type: 'tool/call', data: { name: 'write', arguments: { file_path: '/repo/inherited.ts' } } },
        { time: at(7), type: 'user/message', data: { content: [{ type: 'text', text: 'fork 自己的提问' }] } },
        { time: at(8), type: 'tool/call', data: { name: 'write', arguments: { file_path: '/repo/own.ts' } } },
      ],
    },
  ]) }, window, signal)
  check('only the fork’s own prompt is counted', snapshot.stats.userMessages === 1, String(snapshot.stats.userMessages))
  check('only the fork’s own tool call is counted', snapshot.stats.toolCalls === 1, String(snapshot.stats.toolCalls))
  check('the inherited file is not counted as changed by the fork', snapshot.stats.filesChanged === 1 && snapshot.sessions[0]?.files?.includes('/repo/own.ts') && !snapshot.sessions[0]?.files?.includes('/repo/inherited.ts'), JSON.stringify(snapshot.sessions[0]?.files))
}

console.log('collector: equivalent file spellings are one file')
{
  const snapshot = await collectWith([
    {
      id: 'same-file',
      cwd: '/repo',
      events: [
        { time: at(9), type: 'tool/call', data: { name: 'write', arguments: { file_path: '/repo/./a.ts' } } },
        { time: at(10), type: 'tool/call', data: { name: 'write', arguments: { file_path: '/repo//a.ts' } } },
        { time: at(11), type: 'tool/call', data: { name: 'write', arguments: { file_path: '/repo/b.ts/' } } },
        { time: at(12), type: 'tool/call', data: { name: 'write', arguments: { file_path: '/repo/sub/../b.ts' } } },
      ],
    },
  ])
  const files = snapshot.sessions[0]?.files?.slice().sort()
  check('dot and double-slash segments collapse to one canonical path', JSON.stringify(files) === JSON.stringify(['/repo/a.ts', '/repo/b.ts']), JSON.stringify(files))
  check('the changed-file count uses the canonical paths', snapshot.stats.filesChanged === 2, String(snapshot.stats.filesChanged))
}

console.log('collector: read failures are reported as coverage, not as a quiet zero day')
{
  const snapshot = await collect({ sessionQuery: queryFor([
    { id: 'busy-a', fail: true, events: [] },
    { id: 'busy-b', fail: true, events: [] },
  ]) }, window, signal)
  check('all failed reads are tallied', snapshot.coverage?.candidates === 2 && snapshot.coverage?.readOk === 0 && snapshot.coverage?.readFailed === 2, JSON.stringify(snapshot.coverage))
  check('without readable sessions the snapshot says nothing was read', snapshot.stats.sessions === 0)
}

if (failures > 0) {
  console.error(`\n${failures} collector assertion(s) failed`)
  process.exit(1)
}
console.log('\ncollector: all checks passed')
