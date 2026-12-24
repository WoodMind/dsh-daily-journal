/**
 * Regression tests for the two export writers fixed on 2026-12-24:
 *
 * - lib/docx.js: the zip must be self-consistent (numbering part declared in
 *   [Content_Types].xml and referenced from word/_rels/document.xml.rels), the
 *   list styles must carry w:numPr so Word draws bullets/numbers, and the
 *   `<details>`/`<summary>`/`</details>` lines of frozen records must never
 *   reach document.xml as text.
 * - lib/ics.js: the digest must include 今日要点 and 会议 (subject, HH:MM–HH:MM,
 *   first sentence of the notes or 「暂无纪要」) before 今日完成/在做的事, every
 *   line must stay within 75 octets folded with CRLF, text must be escaped per
 *   RFC 5545, and the UID must be stable for the same input.
 *
 * The zip is read back through the same primitives the writer uses: a minimal
 * central-directory scan plus `inflateRawSync` for deflated parts.
 */
import { inflateRawSync } from 'node:zlib'
import { renderDocx } from '../lib/docx.js'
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
function assert(label, condition, detail = '') {
  if (condition) {
    console.log(`ok   ${label}`)
  } else {
    failures += 1
    console.log(`FAIL ${label}${detail === '' ? '' : `\n     ${detail}`}`)
  }
}

// ------------------------------------------------------------------ zip read ---
/** Read every part of a zip written by lib/docx.js back as { name -> string }. */
function readZip(buffer) {
  // Locate the end-of-central-directory record by scanning from the end.
  let eocd = -1
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  assert('zip has an end-of-central-directory record', eocd >= 0)
  const count = buffer.readUInt16LE(eocd + 10)
  let pointer = buffer.readUInt32LE(eocd + 16)
  const parts = new Map()
  for (let n = 0; n < count; n += 1) {
    assert(`central directory entry ${n} has a signature`, buffer.readUInt32LE(pointer) === 0x02014b50)
    const method = buffer.readUInt16LE(pointer + 10)
    const compressedSize = buffer.readUInt32LE(pointer + 20)
    const nameLength = buffer.readUInt16LE(pointer + 28)
    const extraLength = buffer.readUInt16LE(pointer + 30)
    const commentLength = buffer.readUInt16LE(pointer + 32)
    const localOffset = buffer.readUInt32LE(pointer + 42)
    const name = buffer.subarray(pointer + 46, pointer + 46 + nameLength).toString('utf8')
    // The local header repeats the name; jump past both headers to the data.
    assert('local header signature matches', buffer.readUInt32LE(localOffset) === 0x04034b50)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const body = buffer.subarray(dataStart, dataStart + compressedSize)
    parts.set(name, method === 8 ? inflateRawSync(body).toString('utf8') : body.toString('utf8'))
    pointer += 46 + nameLength + extraLength + commentLength
  }
  return parts
}

// ----------------------------------------------------------------------- docx ---
const folded = [
  '# 日报 · 2026-12-23',
  '',
  '## 明细',
  '',
  '<details>',
  '<summary>完整记录（7 个会话 · 23 次提交 · 2 场会议）</summary>',
  '',
  '### 工作',
  '',
  '- 提交 `abc1234` fix: 修复登录',
  '1. 第一件事',
  '',
  '</details>',
  '',
].join('\n')
const docx = renderDocx(folded)
const parts = readZip(docx)

assert('zip carries all six parts', ['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml'].every((name) => parts.has(name)), `got: ${[...parts.keys()].join(', ')}`)

const document = parts.get('word/document.xml') ?? ''
assert('document.xml has no <details> literal', !document.includes('<details>'))
assert('document.xml has no </details> literal', !document.includes('</details>'))
assert('document.xml has no <summary> literal', !document.includes('<summary>'))
assert('document.xml has no </summary> literal', !document.includes('</summary>'))
assert('document.xml keeps the surrounding prose', document.includes('日报 · 2026-12-23') && document.includes('工作') && !document.includes('分类概览'))
assert('document.xml keeps bullet and numbered items', document.includes('fix: 修复登录') && document.includes('第一件事'))

const contentTypes = parts.get('[Content_Types].xml') ?? ''
assert('[Content_Types].xml declares the numbering part', contentTypes.includes('PartName="/word/numbering.xml"') && contentTypes.includes('wordprocessingml.numbering+xml'))
const docRels = parts.get('word/_rels/document.xml.rels') ?? ''
assert('document.xml.rels references numbering.xml', docRels.includes('Target="numbering.xml"') && docRels.includes('relationships/numbering'))

const numbering = parts.get('word/numbering.xml') ?? ''
assert('numbering defines a bullet and a decimal level', numbering.includes('w:numFmt w:val="bullet"') && numbering.includes('w:numFmt w:val="decimal"'))
assert('numbering maps numId 1 and 2', numbering.includes('<w:num w:numId="1">') && numbering.includes('<w:num w:numId="2">'))

const styles = parts.get('word/styles.xml') ?? ''
assert('ListBullet style carries numPr -> numId 1', /styleId="ListBullet"[^]*?<w:numPr><w:ilvl w:val="0"\/><w:numId w:val="1"\/>/.test(styles))
assert('ListNumber style carries numPr -> numId 2', /styleId="ListNumber"[^]*?<w:numPr><w:ilvl w:val="0"\/><w:numId w:val="2"\/>/.test(styles))

// The fold tags are only skipped when they stand alone: content sharing the
// line stays plain text (defensive, not a content-rewriting parser).
const inlineTag = renderDocx('前文 <details> 后文')
const inlinePart = readZip(inlineTag).get('word/document.xml') ?? ''
assert('a tag sharing its line with content stays plain text', inlinePart.includes('前文 &lt;details&gt; 后文'))

// ------------------------------------------------------------------------ ics ---
const subjectA = '日报评审会'
const subjectB = '架构讨论, 第二阶段'
const base = Date.UTC(2026, 11, 23, 2, 0, 0) // 10:00 local +08:00
const report = {
  date: '2026-12-23',
  stats: { sessions: 7, turns: 84, filesChanged: 23, commits: 23 },
  entries: { done: [], doing: [], note: [] },
  snapshot: {
    commits: [{ repo: '/repo', hash: 'abc1234', time: base, subject: 'fix: 修复登录超时' }],
    todos: [],
    meetings: [
      { id: 'm1', subject: subjectA, start: base, end: base + 3600e3, durationMinutes: 60, summary: '确定了导出格式的修复排期。第二项：补回归测试。', summaryStatus: 'ok' },
      { id: 'm2', subject: subjectB, start: base + 4 * 3600e3, end: base + 5 * 3600e3, durationMinutes: 60, summaryStatus: 'empty' },
    ],
  },
}

const text = descriptionOf(report)
const textLines = text.split('\n')
check('digest leads with the overview line', textLines[0], '7 个会话 · 84 轮对话 · 23 个文件 · 23 次提交')
assert('digest has 今日要点 before 今日完成', text.indexOf('今日要点') > -1 && text.indexOf('今日要点') < text.indexOf('今日完成'))
assert('要点 carries the first sentence of the notes', text.includes('日报评审会：确定了导出格式的修复排期。'))
assert('digest has 会议 with both subjects', text.includes(subjectA) && text.includes(subjectB.replace(',', '\\,')) === false && text.includes('架构讨论, 第二阶段'))
assert('会议 rows carry HH:MM–HH:MM times', /\d{2}:\d{2}–\d{2}:\d{2} · /.test(text))
assert('a meeting with notes shows its first sentence only', text.includes('纪要：确定了导出格式的修复排期。') && !text.includes('第二项'))
assert('a meeting without notes says 暂无纪要', text.includes('纪要：暂无纪要'))
assert('会议 sits between 今日完成 and 在做的事', (() => {
  const icsReport = { ...report, entries: { done: ['手写完成项'], doing: ['手写进行项'], note: [] } }
  const t = descriptionOf(icsReport)
  return t.indexOf('今日完成') < t.indexOf('会议') && t.indexOf('会议') < t.indexOf('在做的事')
})())

// Long content must still fold inside 75 octets; commas/semicolons escape.
const nasty = {
  ...report,
  snapshot: {
    ...report.snapshot,
    meetings: [{ id: 'm3', subject: `${subjectB}; 带分号`, start: base, end: base + 3600e3, durationMinutes: 60, summary: '第一。'.repeat(60), summaryStatus: 'ok' }],
  },
}
const nastyText = descriptionOf(nasty)
assert('semicolons and commas survive as plain text in the digest', nastyText.includes('; 带分号'))

const ics = renderIcs(report)
const again = renderIcs(report)
assert('ics uses CRLF only', ics.includes('\r\n') && !/(?<!\r)\n/.test(ics))
assert('ics ends with CRLF', ics.endsWith('\r\n'))
// Escaped newlines stay inside the value: keep them for the escape checks and
// split copies only for the per-line octet bound.
const unfolded = ics.split('\r\n').reduce((acc, line) => {
  // RFC 5545 folding: any line starting with a space continues the previous
  // one — unfold by the leading space alone.
  if (line.startsWith(' ') && acc.length > 0) acc[acc.length - 1] += line.slice(1)
  else acc.push(line)
  return acc
}, [])
const worstLine = unfolded.flatMap((line) => line.split('\\n')).reduce((worst, line) => (Buffer.byteLength(line, 'utf8') > worst.bytes ? { line, bytes: Buffer.byteLength(line, 'utf8') } : worst), { line: '', bytes: 0 })
assert('every unfolded logical line stays within 75 octets', worstLine.bytes <= 75, `worst (${worstLine.bytes} octets): ${worstLine.line.slice(0, 90)}`)
assert('every folded physical line stays within 75 octets', ics.split('\r\n').every((line) => Buffer.byteLength(line, 'utf8') <= 75))
assert('UID is stable for the same input', ics.split('\r\n').find((l) => l.startsWith('UID:')) === again.split('\r\n').find((l) => l.startsWith('UID:')) && ics.split('\r\n').find((l) => l.startsWith('UID:')) === 'UID:daily-report-2026-12-23@dsh.local')
assert('DESCRIPTION escapes commas, semicolons and newlines', (() => {
  const description = unfolded.find((l) => l.startsWith('DESCRIPTION:')) ?? ''
  return description.includes('架构讨论\\, 第二阶段') && !description.includes('\n')
})())
assert('required fields are present', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:', 'BEGIN:VEVENT', 'UID:', 'DTSTAMP:', 'DTSTART;VALUE=DATE:20261223', 'DTEND;VALUE=DATE:20261224', 'SUMMARY:', 'DESCRIPTION:', 'STATUS:CONFIRMED', 'TRANSP:TRANSPARENT', 'END:VEVENT', 'END:VCALENDAR'].every((field) => ics.includes(field)))
const body = unfolded.find((l) => l.startsWith('DESCRIPTION:')) ?? ''
assert('the ics description carries meetings and highlights', body.includes('日报评审会') && body.includes('架构讨论') && body.includes('纪要：暂无纪要') && body.includes('会议'))
check('summary still describes the day', summaryOf(report, 'DSH 日报').startsWith('DSH 日报 · '), true)

// A day with nothing at all must still render, without empty sections.
const quiet = renderIcs({ date: '2026-12-20', stats: {}, entries: { done: [], doing: [], note: [] }, snapshot: { commits: [], todos: [], meetings: [] } })
assert('an idle day renders a valid empty digest', quiet.includes('没有记录到已完成的提交或待办') && !quiet.includes('会议') && !quiet.includes('今日要点'))

console.log(failures === 0 ? '\ndocx-ics: all checks passed' : `\ndocx-ics: ${failures} FAILED`)
process.exitCode = failures === 0 ? 0 : 1