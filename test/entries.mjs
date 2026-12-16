// Hand-written entry validation: what is accepted, what is refused, and how
// pasted text is folded before it reaches the Markdown list.
import { normaliseEntry } from '../lib/entries.js'

let failures = 0
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${name}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
}

const base = { date: '2026-12-16', kind: 'done', category: 'work', text: '写日报' }

const folded = normaliseEntry({ ...base, text: '  第一行\n第二行\t第三  ' })
check('a stored entry is one line, whitespace folded', folded.text === '第一行 第二行 第三', JSON.stringify(folded.text))

let tooLong = null
try {
  normaliseEntry({ ...base, text: '字'.repeat(501) })
} catch (error) {
  tooLong = error
}
check('an entry over 500 characters is refused instead of silently cut', tooLong instanceof Error && /too long/.test(tooLong.message), String(tooLong?.message))

const exact = normaliseEntry({ ...base, text: '字'.repeat(500) })
check('exactly 500 characters is still accepted whole', exact.text.length === 500)

let empty = null
try {
  normaliseEntry({ ...base, text: ' \n\t ' })
} catch (error) {
  empty = error
}
check('whitespace-only text is refused', empty instanceof Error && /empty/.test(empty.message))

console.log('')
if (failures > 0) {
  console.log(`entries: ${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('entries: all checks passed')
}
