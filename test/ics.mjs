/**
 * Calendar event text: the digest must stay a digest.
 *
 * The popover in Calendar.app is small, so descriptionOf() strips Markdown,
 * shows each item once, caps the list and says how many items are left. These
 * checks pin those rules: a duplicated commit, a backtick or a half-cut line
 * in a calendar entry is exactly the mess this function exists to avoid.
 */
import { descriptionOf, renderIcs, summaryOf } from '../lib/ics.js'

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

const subject = 'chore(security): nginx 安全加固（响应头/限流/TLS模板）'
const commit = (hash, text = subject) => ({ repo: '/repo', hash, time: 1, subject: text })
const commits = [
  commit('aaed5b4'),
  commit('aaed5b4'), // same commit seen through a differently-cased repo path
  commit('4ab05fb', 'refactor(chart): 类型债根治 + 6 处绕路简化'),
  commit('1dfb2da', 'test: Vitest 基建'),
  commit('88cc1e7', 'refactor(pages): 三个超大页拆分'),
  commit('25126d5', 'feat(auth): SSO cookie 免登陆'),
  commit('11f3e5b', 'fix(auth): 检查心跳'),
  commit('b59eaa8', 'docs: SSO 对接说明'),
  commit('8a4d468', 'fix(auth): 登出清理'),
  commit('091222a', 'fix(auth): 会话心跳'),
]
const todos = [
  { content: '扫描项目结构、依赖、配置、接口、数据表', status: 'completed' },
  { content: '还在做的那件事', status: 'in_progress' },
]
const report = {
  date: '2026-12-15',
  stats: { sessions: 7, turns: 70, filesChanged: 27, commits: 10 },
  entries: { done: [], doing: [], note: [] },
  snapshot: { commits, todos },
}

// ---------------------------------------------------------------- the digest ---
const text = descriptionOf(report)
const lines = text.split('\n')
check('leads with one line of numbers', lines[0], '7 个会话 · 70 轮对话 · 27 个文件 · 10 次提交')
check('shows the finished section', lines.includes('今日完成'), true)
check('a commit seen twice is listed once', text.split(subject).length - 1, 1)
check('no Markdown backticks are left behind', text.includes('`'), false)
check('unfinished todos stay out of the digest', text.includes('还在做的那件事'), false)
const bullets = lines.filter((line) => line.startsWith('• '))
check('stops after six lines', bullets.length, 6)
check('says how many are left instead of cutting mid-list', text.includes('… 另有 4 项，详见日报'), true)

const few = { ...report, snapshot: { commits: commits.slice(0, 3), todos } }
const fewText = descriptionOf(few)
check('completed todos sit beside the commits', fewText.includes('• 扫描项目结构、依赖、配置、接口、数据表'), true)

// ---------------------------------------------------------- hand-written wins ---
const handwritten = {
  ...report,
  entries: { done: ['自己写下的完成项'], doing: ['自己写下的进行项'], note: [] },
}
const handText = descriptionOf(handwritten)
check('hand-written lines replace the generated list', handText.includes('• 自己写下的完成项'), true)
check('hand-written lines keep commits out', handText.includes(subject), false)
check('hand-written in-progress gets its own heading', handText.includes('在做的事'), true)

// --------------------------------------------------------------- empty weekend ---
const quiet = descriptionOf({ stats: { sessions: 1, turns: 2 }, entries: { done: [], doing: [], note: [] }, snapshot: { commits: [], todos: [] } })
check('an idle day says so in words', quiet.includes('没有记录到已完成的提交或待办'), true)

// ------------------------------------------------------------------ line limit ---
const tiny = descriptionOf(report, 120)
check('respects a tight character limit', tiny.length <= 120, true)
check('cuts between lines, not inside one', tiny.endsWith('\n…'), true)
check('the line above the ellipsis is a whole bullet', tiny.split('\n').at(-2).startsWith('• '), true)

// ------------------------------------------------------- markdown-only fallback ---
const legacy = {
  stats: { sessions: 1, turns: 1 },
  entries: { done: [], doing: [], note: [] },
  markdown:
    '## 今日完成\n\n- 提交 `abc1234` fix: one\n- 提交 `abc1234` fix: one\n- 完成待办:写完文档\n\n## 在做的事\n\n- 别的\n',
}
const legacyText = descriptionOf(legacy)
check('fallback drops the 提交 prefix and hash', legacyText.includes('• fix: one'), true)
check('fallback lists a repeated bullet once', legacyText.split('fix: one').length - 1, 1)
check('fallback strips 完成待办:', legacyText.includes('• 写完文档'), true)
check('fallback does not pull in other sections', legacyText.includes('别的'), false)

// ------------------------------------------------------------------- the title ---
check('title still summarizes the day', summaryOf(report, 'DSH 日报'), 'DSH 日报 · 10 次提交 · 27 个文件 · 7 个会话')

// ------------------------------------------------------------ the ics document ---
const ics = renderIcs(report)
check('the ics description carries the digest', ics.includes('DESCRIPTION:7 个会话'), true)
check('the ics description has no backticks', ics.includes('`'), false)
check('all-day start and exclusive end', [ics.includes('DTSTART;VALUE=DATE:20261215'), ics.includes('DTEND;VALUE=DATE:20261216')], [true, true])
check('every ics line stays within 75 octets', ics.split('\r\n').every((line) => Buffer.byteLength(line, 'utf8') <= 75), true)

console.log(failures === 0 ? '\nics: all checks passed' : `\nics: ${failures} FAILED`)
process.exitCode = failures === 0 ? 0 : 1
