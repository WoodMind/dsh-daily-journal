/**
 * The report is a daily report, not a dump.
 *
 * A day of work is split into three life areas (work, study, personal
 * research) and opens with a summary of three lines. These checks pin the
 * split — path guesses, configured overrides, todos and hand-written lines —
 * and the shape of the Markdown: the summary, the category sections, and the
 * old detail sections that must stay gone.
 */
import { categoryGroups, renderMarkdown } from '../lib/render.js'
import { CATEGORIES, categoriesOf, guessCategory, normaliseCategories, normaliseCategory } from '../lib/categories.js'

let failures = 0
function ok(label, condition) {
  if (condition) console.log(`ok   ${label}`)
  else {
    failures += 1
    console.log(`FAIL ${label}`)
  }
}
function check(label, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) console.log(`ok   ${label}`)
  else {
    failures += 1
    console.log(`FAIL ${label}\n     got:      ${a}\n     expected: ${e}`)
  }
}

// ----------------------------------------------------------- path guesses ---
check('a work directory is work', guessCategory('/Users/liyu/work/web/gz/healthy-finances'), 'work')
check('a study directory is study', guessCategory('/Users/liyu/study/rust-book'), 'study')
check('a person directory is personal research', guessCategory('/Users/liyu/person/react19Vite8'), 'research')
check('an unconfigured path is personal research', guessCategory('/Users/liyu/Desktop/插件/dsh-daily-journal'), 'research')
check('a trailing slash does not matter', guessCategory('/Users/liyu/study/'), 'study')
check('a Windows path is still a path', guessCategory('C:\\Users\\liyu\\work\\app'), 'work')

check('normaliseCategory accepts the three names', normaliseCategory('study'), 'study')
check('normaliseCategory turns "auto" into empty', normaliseCategory('auto'), '')
check('normaliseCategory turns empty into empty', normaliseCategory(''), '')
let badCategory = ''
try {
  normaliseCategory('life')
} catch (error) {
  badCategory = error.message
}
ok('normaliseCategory rejects an unknown name', badCategory.includes('unknown category "life"'))

// A directory may be in several areas at once, and the order is always the
// report's order (work, study, research) whatever order the caller gave.
check('normaliseCategories keeps several areas in report order', normaliseCategories(['research', 'work']), ['work', 'research'])
check('normaliseCategories drops repeats', normaliseCategories(['work', 'work', 'study']), ['work', 'study'])
check('normaliseCategories reads a comma-separated string', normaliseCategories('study, work'), ['work', 'study'])
check('normaliseCategories on nothing is empty (auto)', normaliseCategories([]), [])
check('normaliseCategories on "auto" is empty (auto)', normaliseCategories('auto'), [])
let badCategories = ''
try {
  normaliseCategories(['work', 'life'])
} catch (error) {
  badCategories = error.message
}
ok('normaliseCategories rejects an unknown name', badCategories.includes('unknown category "life"'))

// ------------------------------------------------------------- overrides ---
const repos = [
  { path: '/Users/liyu/person/react19Vite8', categories: ['work'] },
  { path: '/Users/liyu/person/react19Vite8/sub', categories: ['study', 'work'] },
  { path: '/Users/liyu/study', categories: [] },
]
check(
  'a configured directory overrides the path guess',
  categoriesOf('/Users/liyu/person/react19Vite8/app', repos),
  ['work'],
)
check(
  'the longest matching directory wins and may list several areas',
  categoriesOf('/Users/liyu/person/react19Vite8/sub/x', repos),
  ['work', 'study'],
)
check(
  'an empty override falls back to the guess',
  categoriesOf('/Users/liyu/study/course', repos),
  ['study'],
)
check(
  'the match ignores the case of the path',
  categoriesOf('/Users/liyu/person/react19vite8/app', repos),
  ['work'],
)
check(
  'a path nobody configured is guessed',
  categoriesOf('/Users/liyu/Desktop/插件/dsh-daily-journal', repos),
  ['research'],
)

// ------------------------------------------------------------ the snapshot ---
const day = new Date(2026, 11, 15, 0, 0, 0).getTime()
const snapshot = {
  from: day,
  to: day + 24 * 60 * 60 * 1000,
  sessions: [
    { id: 's-work-1111', title: '', cwd: '/Users/liyu/work/web/healthy-finances', turns: 4, excerpts: ['把对账表修好'] },
    { id: 's-research-2222', title: '', cwd: '/Users/liyu/person/react19Vite8', turns: 9, excerpts: ['总结项目'] },
  ],
  commits: [
    { repo: '/Users/liyu/work/web/healthy-finances', hash: 'aaa1111', time: day + 1000, subject: '修好对账表' },
    { repo: '/Users/liyu/person/react19Vite8', hash: 'bbb2222', time: day + 2000, subject: '拆分超长页面' },
  ],
  todos: [
    { content: '读一章书', status: 'completed', cwd: '/Users/liyu/study/rust-book' },
    { content: '打磨图表', status: 'in_progress', cwd: '/Users/liyu/person/react19Vite8' },
  ],
  stats: { sessions: 2, turns: 13, userMessages: 2, toolCalls: 5, filesChanged: 3, commits: 2, todosDone: 1, todosOpen: 1 },
}
const entries = {
  done: [{ text: '手写一条学习笔记', category: 'study' }],
  doing: [],
  note: [{ text: '明天带伞', category: 'research' }],
}

// ------------------------------------------------------------- groups ---
const groups = categoryGroups(snapshot, entries, [])
check('group keys are the three categories', [...groups.keys()], CATEGORIES)
check('the work group has one session', groups.get('work').sessions.length, 1)
check('the study group has the hand-written note', groups.get('study').entriesDone.length, 1)
check('the study group has its todo', groups.get('study').todosDone.length, 1)
check('the research group has one session', groups.get('research').sessions.length, 1)
check('the research group has its todo', groups.get('research').todosOpen.length, 1)

// ------------------------------------------------------------- markdown ---
const markdown = renderMarkdown(snapshot, { entries })
const lines = markdown.split('\n')
const summaryBlock = markdown.split('## 总结')[1].split('\n## ')[0]

ok('the report has a summary', markdown.includes('## 总结'))
ok('the report has a work section', markdown.includes('## 工作'))
ok('the report has a study section', markdown.includes('## 学习'))
ok('the report has a research section', markdown.includes('## 个人研究'))
check(
  'the summary has exactly three lines',
  summaryBlock.split('\n').filter((line) => line.trim().length > 0).length,
  3,
)
ok(
  'the work line says how much happened',
  markdown.includes('- **工作**：1 个会话 · 1 次提交。重点：修好对账表'),
)
ok(
  'the study line counts the finished todo and the manual note',
  markdown.includes('- **学习**：完成 2 项。重点：手写一条学习笔记 ｜ 读一章书'),
)
ok(
  'the research line counts the open todo',
  markdown.includes('- **个人研究**：1 个会话 · 1 次提交 · 进行中 1 项。重点：拆分超长页面'),
)
ok('the summary names highlights', markdown.includes('重点：拆分超长页面'))

// A highlight is an outcome the reader may never open the tab to see, so a
// long commit subject is written in full instead of being clipped mid-word.
const longSubject =
  'chore(security): nginx 安全加固（响应头/限流/TLS模板）+ 占位页裁决注释 + 改进计划文档'
const longReport = renderMarkdown(
  { ...snapshot, commits: [{ repo: '/Users/liyu/work/web/healthy-finances', hash: 'ccc3333', time: day + 3000, subject: longSubject }] },
  { entries: {} },
)
const longSummary = longReport.split('## 总结')[1].split('\n## ')[0]
ok('a highlight longer than 24 characters is shown in full', longSummary.includes(`重点：${longSubject}`))
ok('the summary does not clip a highlight with an ellipsis', !longSummary.includes('…'))

// A checklist item nobody has started is not work in progress: the summary
// used to call both "进行中" and inflate the count of a busy-looking day.
const mixedTodos = renderMarkdown(
  {
    ...snapshot,
    commits: [{ repo: '/Users/liyu/work/web/healthy-finances', hash: 'ddd4444', time: day + 4000, subject: '修好对账表' }],
    todos: [
      { content: '正在改的页面', status: 'in_progress', cwd: '/Users/liyu/work/web/healthy-finances' },
      { content: '还没开始的测试', status: 'pending', cwd: '/Users/liyu/work/web/healthy-finances' },
      { content: '另一条待开始', status: 'pending', cwd: '/Users/liyu/work/web/healthy-finances' },
    ],
  },
  { entries: {} },
)
ok(
  'the summary counts in-progress todos separately from not-started ones',
  mixedTodos.includes('- **工作**：1 个会话 · 1 次提交 · 进行中 1 项 · 待开始 2 项。'),
)
const mixedDoingBlock = mixedTodos.split('### 进行中')[1]?.split('### ')[0] ?? ''
const mixedPendingBlock = mixedTodos.split('### 待开始')[1]?.split('### ')[0] ?? ''
ok('a not-started todo is listed under its own 待开始 block', mixedPendingBlock.includes('- 还没开始的测试') && mixedPendingBlock.includes('- 另一条待开始'))
ok('the 进行中 block only holds work actually underway', mixedDoingBlock.includes('- 正在改的页面') && !mixedDoingBlock.includes('还没开始的测试') && !mixedDoingBlock.includes('另一条待开始'))

ok('the work section lists its commit under 完成', markdown.includes('- 提交 `aaa1111` 修好对账表'))
ok('the work section lists its session under 在做', markdown.includes('- **healthy-finances** — 把对账表修好'))
ok('the study section lists the manual note', markdown.includes('- 手写一条学习笔记'))
ok('the research section has a note block', markdown.includes('### 备注') && markdown.includes('- 明天带伞'))
ok('the research section lists the open todo under 进行中', markdown.includes('### 进行中\n\n- 打磨图表'))

ok('the old changed-files section is gone', !markdown.includes('## 改动文件'))
ok('the old overview is gone', !markdown.includes('## 数据概览'))
ok('the old session table is gone', !markdown.includes('## 会话明细'))
ok('the old error section is gone', !markdown.includes('## 遇到的错误'))
ok('there is no stray table row separator', !markdown.includes('| ---'))
ok('only commit hashes stay in backticks', (markdown.match(/`/g) ?? []).length === 4)

// An empty category stays out of the detail but is still named in the summary.
const onlyWork = renderMarkdown(
  {
    ...snapshot,
    sessions: snapshot.sessions.slice(0, 1),
    commits: snapshot.commits.slice(0, 1),
    todos: [],
  },
  { entries: { done: [], doing: [], note: [] } },
)
ok('an empty category is still named in the summary', onlyWork.includes('- **学习**：今天没有记录。'))
ok('an empty category gets no detail section', !onlyWork.includes('## 学习'))
ok('an empty category does not drop the others', onlyWork.includes('## 工作'))

// A repo category from the store overrides the path guess.
const moved = renderMarkdown(snapshot, {
  entries: { done: [], doing: [], note: [] },
  repos: [{ path: '/Users/liyu/person/react19Vite8', categories: ['work'] }],
})
ok('an override moves the commit into work', moved.includes('- 提交 `bbb2222` 拆分超长页面'))
ok(
  'the override leaves personal research without a section',
  !moved.includes('## 个人研究'),
)
ok(
  'the work line now counts both sessions',
  moved.includes('- **工作**：2 个会话 · 2 次提交 · 进行中 1 项。'),
)

// A directory may be in several areas at once: its session, its commit and its
// open todo are listed under each of them. The areas may add up to more than
// the day's totals — that is the price of crossing, not a bug.
const sharedRepos = [{ path: '/Users/liyu/person/react19Vite8', categories: ['work', 'study'] }]
const shared = categoryGroups(snapshot, {}, sharedRepos)
check(
  'an overlapping directory lists its session under both areas',
  [shared.get('work').sessions.length, shared.get('study').sessions.length],
  [2, 1],
)
check(
  'its commit is listed under both areas as well',
  [shared.get('work').commits.length, shared.get('study').commits.length],
  [2, 1],
)
check(
  'its open todo is listed under both areas too',
  [shared.get('work').todosOpen.length, shared.get('study').todosOpen.length],
  [1, 1],
)
ok('the third area has nothing left and stays quiet', shared.get('research').sessions.length === 0)
const sharedReport = renderMarkdown(snapshot, { entries: {}, repos: sharedRepos })
ok('both overlapping areas get a section', sharedReport.includes('## 工作') && sharedReport.includes('## 学习'))
ok('an area with nothing in it is not a section', !sharedReport.includes('## 个人研究'))
ok('the summary counts the shared session twice', sharedReport.includes('- **工作**：2 个会话 · 2 次提交 · 进行中 1 项。'))
ok('the other area says what it holds too', sharedReport.includes('- **学习**：1 个会话 · 1 次提交 · 完成 1 项 · 进行中 1 项。'))

// Long categories get an overflow line instead of a silent cut.
const many = Array.from({ length: 25 }, (_, index) => ({
  repo: '/Users/liyu/work/app',
  hash: `c${String(index).padStart(6, '0')}`,
  time: day + index,
  subject: `提交 ${index}`,
}))
const crowded = renderMarkdown({ ...snapshot, commits: many, sessions: [], todos: [] }, { entries: {} })
ok('a crowded category says how many commits are left', crowded.includes('- …… 另有 5 次提交'))
ok('it still lists the first twenty', crowded.includes('`c000019`') && !crowded.includes('`c000020`'))

// A todo written by an older version has no cwd. It must not disappear from
// the report just because the category lookup has nothing to match.
const legacyGroups = categoryGroups(
  { ...snapshot, sessions: [], commits: [], todos: [{ content: '旧版本的待办', status: 'pending' }] },
  {},
  [],
)
ok('a todo without a cwd falls back to work instead of being dropped', legacyGroups.get('work').todosOpen.length === 1)
ok('a todo without a cwd is not moved into research', legacyGroups.get('research').todosOpen.length === 0)

// A hand-written entry pasted with line breaks must stay one bullet. Otherwise
// its second line is rendered as a stray paragraph outside the list.
const pasted = renderMarkdown(
  { ...snapshot, sessions: [], commits: [], todos: [] },
  {
    entries: {
      done: [{ text: '第一行\n第二行', category: 'work' }],
      doing: [{ text: '正在做\n第二段', category: 'work' }],
      note: [{ text: '备注一行\n备注二行', category: 'work' }],
    },
  },
)
ok('a pasted multi-line done entry stays on one bullet', pasted.includes('- 第一行 第二行') && !pasted.includes('第一行\n第二行'))
ok('a pasted multi-line in-progress entry stays on one bullet', pasted.includes('- 正在做 第二段') && !pasted.includes('正在做\n第二段'))
ok('a pasted multi-line note stays on one bullet', pasted.includes('- 备注一行 备注二行') && !pasted.includes('备注一行\n备注二行'))

// ---------------------------------------------------------- 腾讯会议 ---
// Meetings come from the read-only local tmeet CLI. They belong to 工作 and
// must be shown as their own block without disturbing any other category.
const meetingSnapshot = {
  ...snapshot,
  sessions: [snapshot.sessions[0]],
  commits: [snapshot.commits[0]],
  todos: [],
  meetings: [
    { id: 'm-late', code: '222', subject: '设计评审', start: day + 14 * 3600000, end: day + 15 * 3600000, durationMinutes: 60 },
    { id: 'm-early', code: '111', subject: '周例会', start: day + 9 * 3600000, end: day + 9 * 3600000 + 45 * 60000, durationMinutes: 45 },
  ],
}
const withMeetings = renderMarkdown(meetingSnapshot, { entries: {} })
check(
  'meetings are counted in the work summary',
  withMeetings.match(/^- \*\*工作\*\*：.*$/m)?.[0],
  '- **工作**：1 个会话 · 1 次提交 · 2 场会议。重点：周例会 ｜ 设计评审 ｜ 修好对账表',
)
ok('a meeting gets its own subsection inside 工作', withMeetings.includes('## 工作') && withMeetings.includes('### 腾讯会议'))
ok(
  'meeting rows show start, end, subject and duration',
  withMeetings.includes('- 09:00–09:45 · 周例会（45 分钟）') && withMeetings.includes('- 14:00–15:00 · 设计评审（1 小时）'),
)
ok('meetings are sorted by start time even when the snapshot is out of order', withMeetings.indexOf('周例会（45 分钟）') < withMeetings.indexOf('设计评审（1 小时）'))
ok('the meeting subsection comes before the completed items', withMeetings.indexOf('### 腾讯会议') < withMeetings.indexOf('### 完成'))
ok('a report without meetings does not gain an empty meeting subsection', !markdown.includes('### 腾讯会议'))
ok('category groups carry an empty meeting list when there are none', groups.get('work').meetings.length === 0)

const fallbackMeeting = renderMarkdown(
  {
    ...snapshot,
    sessions: [],
    commits: [],
    todos: [],
    meetings: [{ id: 'm-tiny', subject: '   ', start: day + 10 * 3600000, end: day + 10 * 3600000 + 30000, durationMinutes: 0.5 }],
  },
  { entries: {} },
)
ok('a meeting without a subject still has a readable name', fallbackMeeting.includes('线上会议'))
ok('a very short meeting is described without a zero count', fallbackMeeting.includes('不足 1 分钟'))
ok('a meeting-only work day still gets a detail section', fallbackMeeting.includes('## 工作') && fallbackMeeting.includes('### 腾讯会议'))

const manyMeetings = Array.from({ length: 22 }, (_, index) => ({
  id: `m-${index}`,
  subject: `会议 ${index}`,
  start: day + (9 * 60 + index) * 60000,
  end: day + (10 * 60 + index) * 60000,
  durationMinutes: 60,
}))
const crowdedMeetings = renderMarkdown({ ...snapshot, sessions: [], commits: [], todos: [], meetings: manyMeetings }, { entries: {}, maxMeetings: 20 })
ok('a busy meeting day says how many rows are left out', crowdedMeetings.includes('- …… 另有 2 场会议'))
ok('the meeting list respects its row limit', crowdedMeetings.includes('会议 19') && !crowdedMeetings.includes('会议 20'))

// ---------------------------------------------- 0.4.5 meeting notes ---
// Tencent Meeting can attach the notes it generated for a finished meeting.
// The finished summary becomes a single nested bullet under its own row; the
// two-space indent is the one level of nesting client.js's parseMarkdown
// understands. Raw speaker points, todos and names stay in the snapshot.
const notesMeeting = (extra) => ({
  id: 'm-notes',
  subject: '项目同步',
  start: day + 10 * 3600000,
  end: day + 10 * 3600000 + 30 * 60000,
  durationMinutes: 30,
  ...extra,
})
const withNote = (extra) => renderMarkdown(
  { ...snapshot, sessions: [], commits: [], todos: [], meetings: [notesMeeting(extra)] },
  { entries: {} },
)
const ROW = '- 10:00–10:30 · 项目同步（30 分钟）'

const summarised = withNote({
  summary: '确认了下周发布的三个风险点，并约定周四前给出回滚方案。',
  summaryStatus: 'ok',
  summaryPoints: ['原始要点甲：不应出现在日报里'],
  summary_points: [{ text: '原始要点乙：不应出现在日报里' }],
  summaryTodos: ['原始待办丙：不应出现在日报里'],
  summary_todos: ['原始待办丁：不应出现在日报里'],
  participants: ['张三'],
})
ok(
  'a meeting summary becomes a nested bullet directly under its row',
  summarised.includes(`${ROW}\n  - 会议摘要：确认了下周发布的三个风险点，并约定周四前给出回滚方案。`),
)
ok(
  'the nested summary uses exactly two leading spaces and one "- " prefix',
  summarised.includes('\n  - 会议摘要：') && !summarised.includes('\n   - 会议摘要'),
)
ok(
  'only the finished summary is rendered — raw points, todos and participants stay out',
  !summarised.includes('原始要点') && !summarised.includes('原始待办') && !summarised.includes('张三'),
)
ok(
  'a meeting that has a summary is not labelled as missing notes',
  !summarised.includes('暂无会议纪要') && !summarised.includes('暂时读取失败'),
)

const unstatused = withNote({ summary: '有摘要但没有状态字段也照样显示。' })
ok(
  'a summary without a summaryStatus still shows under the meeting',
  unstatused.includes(`${ROW}\n  - 会议摘要：有摘要但没有状态字段也照样显示。`),
)

const folded = withNote({ summary: '  第一行\n第二行\t\t第三行  ' })
ok(
  'a summary with newlines or tabs is folded onto one single bullet line',
  new RegExp(`${ROW.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\n  - 会议摘要：第一行 第二行 第三行(\\n|$)`).test(folded),
)

const longMeetingSummary = `${'这是一段很长的会议摘要，'.repeat(40)}结尾。`
const longMeetingLine = withNote({ summary: longMeetingSummary }).split('\n').find((line) => line.startsWith('  - 会议摘要：'))
ok(
  'a long summary stays on a single bullet and the renderer does not cut it',
  longMeetingLine === `  - 会议摘要：${longMeetingSummary}` && longMeetingLine.length > 400,
)

const emptyNotes = withNote({ summary: '  \n ', summaryStatus: 'empty' })
ok(
  'an empty Tencent Meeting summary says the notes were not generated',
  emptyNotes.includes(`${ROW}\n  - 暂无会议纪要（腾讯会议未生成元宝纪要）`),
)
ok(
  'the empty-notes wording never claims there were no meetings or a read failure',
  !emptyNotes.includes('今天没有会议') && !emptyNotes.includes('暂时读取失败'),
)

const failedNotes = withNote({ summaryStatus: 'unavailable' })
ok(
  'an unreadable summary says reading failed and that the report can be rebuilt later',
  failedNotes.includes(`${ROW}\n  - 会议纪要暂时读取失败，可稍后重新生成日报`),
)
ok(
  'the unreadable-summary wording is not confused with the empty-notes state',
  !failedNotes.includes('暂无会议纪要') && !failedNotes.includes('今天没有会议'),
)

ok(
  'an old snapshot without summary fields keeps exactly its old rows and no nested bullet',
  !withMeetings.includes('\n  - ') && withMeetings.includes('- 09:00–09:45 · 周例会（45 分钟）\n- 14:00–15:00 · 设计评审（1 小时）'),
)

const notedMany = renderMarkdown(
  {
    ...snapshot,
    sessions: [],
    commits: [],
    todos: [],
    meetings: manyMeetings.map((meeting, index) => ({ ...meeting, summary: `摘要 ${index}`, summaryStatus: 'ok' })),
  },
  { entries: {}, maxMeetings: 20 },
)
ok(
  'the meeting row limit still caps meetings whose summaries exist',
  notedMany.includes('### 腾讯会议') && notedMany.includes('摘要 19') && !notedMany.includes('摘要 20') && notedMany.includes('- …… 另有 2 场会议'),
)

console.log('')
if (failures > 0) {
  console.log(`report: ${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('report: all checks passed')
}
