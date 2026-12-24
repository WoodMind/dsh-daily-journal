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
// 0.6.0: the report is 要点 → 关键进展 → 风险点 → 明细. The per-category
// overview lines (the old '## 总结') moved into '## 明细' → '### 分类概览'.
const detailBlock = markdown.split('## 明细')[1]
const overviewBlock = detailBlock.split('### 分类概览')[1].split('\n## ')[0]

ok('the report has the 今日要点 section', markdown.includes('## 今日要点'))
ok('the report has the 关键进展 section', markdown.includes('## 关键进展'))
ok('the report folds the detail into 明细', markdown.includes('## 明细') && markdown.includes('<details>') && markdown.includes('</details>'))
ok('the report has a work section', markdown.includes('## 工作'))
ok('the report has a study section', markdown.includes('## 学习'))
ok('the report has a research section', markdown.includes('## 个人研究'))
check(
  'the overview has exactly three lines',
  overviewBlock.split('\n').filter((line) => line.trim().length > 0).length,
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
ok('the overview names highlights', markdown.includes('重点：拆分超长页面'))

// ------------------------------------------------- 今日要点 (rule version) ---
// Hand-written done lines lead; then completed todos; then commits. Every
// number is the snapshot's own. Nothing is invented for a day that has no
// result sentence to offer.
const highlightsBlock = markdown.split('## 今日要点')[1].split('\n## ')[0]
const highlightLines = highlightsBlock.split('\n').filter((line) => line.trim().startsWith('- '))
ok(highlightLines.length <= 5, 'the rule-based highlights are at most five lines (the band is a summary, not a checklist)')
ok('a hand-written done line leads the highlights', highlightLines[0] === '- 手写一条学习笔记')
ok('a completed todo becomes a highlight', highlightLines.includes('- 待办「读一章书」做完了'))
ok('a lone commit becomes a result sentence', highlightLines.includes('- 修好对账表'))
ok('the highlights keep every candidate this day has (3 of them, cap 5 not reached)', highlightLines.length === 3)
ok('a highlight carries no 完成提交 ledger prefix', !highlightLines.some((line) => line.includes('完成提交')))
ok('a risk-free day has no 风险点 section', !markdown.includes('## 风险点'))

// UI-060: the cap is five result sentences, and it holds even when the day
// offers more. Six distinct candidates → exactly five lines, the last one
// being the lowest-priority that still fits (P0 leads, P2 commits fill).
const sixCandidateSnapshot = {
  from: snapshot.from,
  to: snapshot.to,
  sessions: [],
  commits: [
    { repo: '/Users/liyu/work/web/healthy-finances', hash: 'c1', time: day + 1000, subject: '修好对账表' },
    { repo: '/Users/liyu/work/web/healthy-finances', hash: 'c2', time: day + 2000, subject: '拆分超长页面' },
    { repo: '/Users/liyu/work/web/healthy-finances', hash: 'c3', time: day + 3000, subject: '补上回滚说明' },
  ],
  todos: [
    { content: '读一章书', status: 'completed', cwd: '/Users/liyu/study/rust-book' },
    { content: '打磨图表', status: 'completed', cwd: '/Users/liyu/person/react19Vite8' },
    { content: '补单测', status: 'completed', cwd: '/Users/liyu/work/web/healthy-finances' },
  ],
  stats: { sessions: 0, turns: 0, userMessages: 0, toolCalls: 0, filesChanged: 0, commits: 3, todosDone: 3, todosOpen: 0 },
}
const sixCandidateEntries = { done: [{ text: '手写一条学习笔记', category: 'study' }], doing: [], note: [] }
const sixReport = renderMarkdown(sixCandidateSnapshot, { entries: sixCandidateEntries })
const sixHighlightLines = sixReport.split('## 今日要点')[1].split('\n## ')[0].split('\n').filter((line) => line.trim().startsWith('- '))
ok('six candidates cap at five highlight lines', sixHighlightLines.length === 5, `got ${sixHighlightLines.length}`)
ok('the cap keeps the highest-priority sentences (hand-written line first)', sixHighlightLines[0] === '- 手写一条学习笔记')
ok('the capped day still carries the remaining detail lines', sixReport.includes('### 完成') && sixReport.includes('补上回滚说明'))

// The reader-facing contract of the band: options.highlights (the AI hook) is
// capped the same way — a caller handing over ten sentences gets five.
const tenReport = renderMarkdown(snapshot, { entries, highlights: ['句一', '句二', '句三', '句四', '句五', '句六', '句七', '句八', '句九', '句十'] })
const tenHighlightLines = tenReport.split('## 今日要点')[1].split('\n## ')[0].split('\n').filter((line) => line.trim().startsWith('- '))
ok('options.highlights is capped at five as well', tenHighlightLines.length === 5 && tenHighlightLines[0] === '- 句一' && tenHighlightLines[4] === '- 句五' && !tenReport.includes('- 句六'))

const emptyDay = renderMarkdown(
  { from: snapshot.from, to: snapshot.to, sessions: [], commits: [], todos: [], stats: { sessions: 0, turns: 0, userMessages: 0, toolCalls: 0, filesChanged: 0, commits: 0, todosDone: 0, todosOpen: 0 } },
  { entries: {} },
)
ok('a truly empty day has no 今日要点 section', !emptyDay.includes('## 今日要点'))
const noResultDay = renderMarkdown(
  { ...snapshot, commits: [], todos: [] },
  { entries: {} },
)
ok('a day with activity but no result sentence has no 今日要点 section', !noResultDay.includes('## 今日要点'))

// options.highlights is the reserved AI hook: a provided array replaces the
// rule-based section wholesale.
const aiReport = renderMarkdown(snapshot, { entries, highlights: ['AI 整理的一句话要点', '第二句'] })
const aiHighlights = aiReport.split('## 今日要点')[1].split('\n## ')[0]
ok('options.highlights replaces the rule-based highlights', aiHighlights.includes('- AI 整理的一句话要点') && aiHighlights.includes('- 第二句') && !aiHighlights.includes('- 手写一条学习笔记'))
ok('a non-array highlights falls back to the rule version', renderMarkdown(snapshot, { entries, highlights: 'nope' }).includes('- 手写一条学习笔记'))

// A highlight is an outcome the reader may never open the tab to see, so a
// long commit subject is written in full instead of being clipped mid-word.
const longSubject =
  'chore(security): nginx 安全加固（响应头/限流/TLS模板）+ 占位页裁决注释 + 改进计划文档'
const longReport = renderMarkdown(
  { ...snapshot, commits: [{ repo: '/Users/liyu/work/web/healthy-finances', hash: 'ccc3333', time: day + 3000, subject: longSubject }] },
  { entries: {} },
)
const longOverview = longReport.split('### 分类概览')[1].split('\n## ')[0]
ok('a highlight longer than 24 characters is shown in full', longOverview.includes(`重点：${longSubject}`))
ok('the overview does not clip a highlight with an ellipsis', !longOverview.includes('…'))

// A checklist item nobody has started is not work in progress: the overview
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
// 0.6.2: the detail fold's 进行中/待开始 sections and the summary band's 在做/待办
// buckets must count the same todos — a not-started item is never work underway,
// and the overview's 进行中 N 项 / 待开始 N 项 match the lines actually drawn.
const bulletCount = (block) => (block.match(/^- /gm) ?? []).length
const mixedProgress = mixedTodos.split('## 关键进展')[1]?.split('\n## ')[0] ?? ''
const mixedBandDoing = mixedProgress.split('### 在做')[1]?.split('### ')[0] ?? ''
const mixedBandTodo = mixedProgress.split('### 待办')[1]?.split('### ')[0] ?? ''
ok('the summary 在做 bucket holds the one in-progress todo plus the session lines', bulletCount(mixedBandDoing) === 3 && mixedBandDoing.includes('- 正在改的页面') && mixedBandDoing.includes('- **healthy-finances**') && mixedBandDoing.includes('- **react19Vite8**'))
ok('the summary 待办 bucket holds exactly the two not-started todos', bulletCount(mixedBandTodo) === 2 && mixedBandTodo.includes('- 还没开始的测试') && mixedBandTodo.includes('- 另一条待开始'))
ok('the detail 进行中 section counts match the overview 进行中 count', bulletCount(mixedDoingBlock) === 1 && mixedTodos.includes('进行中 1 项'))
ok('the detail 待开始 section counts match the overview 待开始 count', bulletCount(mixedPendingBlock) === 2 && mixedTodos.includes('待开始 2 项'))
ok('the summary 待办 bucket counts match the detail 待开始 section', bulletCount(mixedBandTodo) === bulletCount(mixedPendingBlock))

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
// 0.6.1: the 关键进展/完成 band no longer lists commits one by one (it says
// 「完成 N 次提交」 instead), so the backticked hashes only remain in the two
// detail-section 完成 blocks: two commits × two backticks each.
ok('only commit hashes stay in backticks', (markdown.match(/`/g) ?? []).length === 4)

// 关键进展 — 完成 / 在做 / 待办, flat across categories.
const progressBlock = markdown.split('## 关键进展')[1].split('\n## 明细')[0]
const progressDone = progressBlock.split('### 完成')[1]?.split('### ')[0] ?? ''
const progressDoing = progressBlock.split('### 在做')[1]?.split('### ')[0] ?? ''
ok('关键进展 has 完成 and 在做', progressBlock.includes('### 完成') && progressBlock.includes('### 在做'))
// 0.6.2: the 关键进展/完成 band keeps only hand-written and todo outcome lines.
// The per-commit rows and the bare 「完成 N 次提交」 tally both moved out of the
// band — the same count already appears in the detail fold's summary line, and
// a bare commit tally reads as noise next to real outcomes.
ok('完成 holds the hand-written line and the completed todo', progressDone.includes('- 手写一条学习笔记') && progressDone.includes('- 完成待办：读一章书'))
ok('完成 no longer lists the commits one by one', !progressDone.includes('提交 `aaa1111`') && !progressDone.includes('提交 `bbb2222`'))
ok('完成 no longer carries a 完成 N 次提交 tally', !/完成\s*\d+\s*次提交/.test(progressDone))
ok('在做 holds the in-progress todo and both session narrations', progressDoing.includes('- 打磨图表') && progressDoing.includes('- **healthy-finances** — 把对账表修好') && progressDoing.includes('- **react19Vite8** — 总结项目'))
ok('an empty 待办 subsection is omitted', !progressBlock.includes('### 待办'))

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

// Long categories get an overflow line instead of a silent cut. The detail
// fold's per-category commit cap is 200 (0.6.2); a day that reaches it says so
// and points at the database, keeping the fold's own count consistent.
const many = Array.from({ length: 205 }, (_, index) => ({
  repo: '/Users/liyu/work/app',
  hash: `c${String(index).padStart(6, '0')}`,
  time: day + index,
  subject: `提交 ${index}`,
}))
const crowded = renderMarkdown({ ...snapshot, commits: many, sessions: [], todos: [] }, { entries: {} })
ok('a crowded category says how many commits are left', crowded.includes('- …… 另有 5 次提交（见数据库 reports 表）'))
ok('it still lists the first two hundred', crowded.includes('`c000199`') && !crowded.includes('`c000200`'))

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
// 0.6.0: the per-category detail (meetings first, then 完成/进行中/待开始/在做/备注)
// now lives inside 明细, so the ordering check runs within the detail block.
const detailMeetings = withMeetings.split('## 明细')[1]
ok('the meeting subsection comes before the completed items', detailMeetings.indexOf('### 腾讯会议') < detailMeetings.indexOf('### 完成'))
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

// ------------------------------------------------------------- 风险点 ---
// Risk is a rule block over what the snapshot already knows: sessions that hit
// errors, a pending backlog over threshold, and meeting reads that failed. A
// risk-free day gets no section at all.
const riskySnapshot = {
  ...snapshot,
  sessions: [
    { id: 's-work-1111', title: '工作会话', cwd: '/Users/liyu/work/web/healthy-finances', turns: 4, excerpts: ['把对账表修好'], errors: ['命令失败：npm test 超时', '连接被拒绝'] },
    { id: 's-research-2222', title: '', cwd: '/Users/liyu/person/react19Vite8', turns: 9, excerpts: ['总结项目'], errors: ['git 拉取失败'] },
  ],
  todos: [
    { content: '读一章书', status: 'completed', cwd: '/Users/liyu/study/rust-book' },
    ...Array.from({ length: 6 }, (_, index) => ({ content: `积压的待办 ${index}`, status: 'pending', cwd: '/Users/liyu/person/react19Vite8' })),
  ],
  meetings: [{ id: 'm-fail', subject: '设计评审', start: day + 14 * 3600000, end: day + 15 * 3600000, durationMinutes: 60, summaryStatus: 'unavailable' }],
  meetingStatus: { ok: false, code: 'auth-failed', error: '未登录', at: day },
}
const riskyReport = renderMarkdown(riskySnapshot, { entries: {} })
const riskBlock = riskyReport.split('## 风险点')[1].split('\n## 明细')[0]
ok('a risky day gets a 风险点 section before 明细', riskyReport.includes('## 风险点') && riskyReport.indexOf('## 风险点') < riskyReport.indexOf('## 明细'))
ok('session errors are counted with their sessions named', riskBlock.includes('- 2 个会话出现错误（已记录 3 条）：'))
ok('a pending backlog over threshold is a risk', riskBlock.includes('- 待开始待办积压 6 项（超过 5 项），注意排期'))
ok('a failed meeting read is a risk', riskBlock.includes('- 腾讯会议信息读取失败，今天的会议可能有遗漏'))
ok('unreadable meeting notes are a risk', riskBlock.includes('纪要读取失败：「设计评审」'))
ok('the rule-based highlights still lead on a risky day', riskyReport.includes('## 今日要点') && riskyReport.split('## 今日要点')[1].split('\n## ')[0].includes('- 待办「读一章书」做完了'))

// A pending backlog at or below threshold is not a risk.
const calmReport = renderMarkdown(
  { ...snapshot, todos: [{ content: '还行的待办', status: 'pending', cwd: '/Users/liyu/work/web/healthy-finances' }] },
  { entries: {} },
)
ok('a backlog at or below the threshold stays out of 风险点', !calmReport.includes('## 风险点'))

// ------------------------------------------------------------ docx format ---
// The docx parser only knows headings, paragraphs, lists, tables and quotes;
// <details> would leak into the document as plain text, so format:'docx' emits
// 明细 unfolded.
const docxReport = renderMarkdown(snapshot, { entries, format: 'docx' })
ok('the docx format does not fold 明细', !docxReport.includes('<details>') && docxReport.includes('## 明细') && docxReport.includes('### 分类概览'))
ok('the docx format keeps the three top sections', docxReport.includes('## 今日要点') && docxReport.includes('## 关键进展') && docxReport.includes('- 手写一条学习笔记'))

console.log('')
if (failures > 0) {
  console.log(`report: ${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('report: all checks passed')
}
