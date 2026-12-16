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
import { CATEGORIES, categoryOf, guessCategory, normaliseCategory } from '../lib/categories.js'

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

// ------------------------------------------------------------- overrides ---
const repos = [
  { path: '/Users/liyu/person/react19Vite8', category: 'work' },
  { path: '/Users/liyu/person/react19Vite8/sub', category: 'study' },
  { path: '/Users/liyu/study', category: '' },
]
check(
  'a configured directory overrides the path guess',
  categoryOf('/Users/liyu/person/react19Vite8/app', repos),
  'work',
)
check(
  'the longest matching directory wins',
  categoryOf('/Users/liyu/person/react19Vite8/sub/x', repos),
  'study',
)
check(
  'an empty override falls back to the guess',
  categoryOf('/Users/liyu/study/course', repos),
  'study',
)
check(
  'the match ignores the case of the path',
  categoryOf('/Users/liyu/person/react19vite8/app', repos),
  'work',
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
  markdown.includes('- **学习**：完成 2 项。重点：手写一条学习笔记、读一章书'),
)
ok(
  'the research line counts the open todo',
  markdown.includes('- **个人研究**：1 个会话 · 1 次提交 · 进行中 1 项。重点：拆分超长页面'),
)
ok('the summary names highlights', markdown.includes('重点：拆分超长页面'))

ok('the work section lists its commit under 完成', markdown.includes('- 提交 `aaa1111` 修好对账表'))
ok('the work section lists its session under 在做', markdown.includes('- **healthy-finances** — 把对账表修好'))
ok('the study section lists the manual note', markdown.includes('- 手写一条学习笔记'))
ok('the research section has a note block', markdown.includes('### 备注') && markdown.includes('- 明天带伞'))
ok('the research section lists the open todo', markdown.includes('- 进行中：打磨图表'))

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
  repos: [{ path: '/Users/liyu/person/react19Vite8', category: 'work' }],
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

console.log('')
if (failures > 0) {
  console.log(`report: ${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('report: all checks passed')
}
