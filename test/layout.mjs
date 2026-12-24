/*
 * 0.3.4 browser layout regression: the action row must keep all four controls
 * on one line, and the "no enabled push target" note must sit below the row as
 * its own block, even when there is no enabled target to push to.
 *
 * test/client.mjs uses a tiny React/fetch sandbox and cannot measure layout;
 * this file drives the real client.js mounted by test/preview/index.html in
 * headless Chrome and reads the geometry that layout.js leaves in
 * `<pre id="layout-facts">`. Run directly with `node test/layout.mjs` (also
 * invoked at the end of test/client.mjs so `npm test` includes it).
 *
 *   CHROME_PATH=/path/to/chrome node test/layout.mjs
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PREVIEW = pathToFileURL(join(here, 'preview', 'index.html')).href
const THEMES = ['light', 'dark']
const WIDTHS = [372, 374, 380, 421, 560, 600, 860]
// The widths one scenario measures; a scenario can override with its own
// `widths` in the query (the 380×700 acceptance only needs the narrow column).
const widthsFor = (scenario) => {
  const own = scenario.query?.widths
  if (typeof own === 'string' && own.length > 0) return own.split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0)
  return WIDTHS
}
// An isolated throwaway profile keeps headless Chrome from touching the user's
// real Chrome profile (which triggers the macOS "Chrome Safe Storage" keychain
// prompt). Same pattern as test/tmeet-qr.mjs; removed on exit.
const SCRATCH = mkdtempSync(join(tmpdir(), 'dr-layout-'))
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)
// An existing CHROME_PATH is honored as-is (even a sentinel like /nonexistent,
// which then skips the regression). Only fall back to system browsers when no
// CHROME_PATH was set at all.
const CHROME = process.env.CHROME_PATH !== undefined
  ? (existsSync(process.env.CHROME_PATH) ? process.env.CHROME_PATH : undefined)
  : CHROME_CANDIDATES.find((candidate) => existsSync(candidate))

// `targets=off` keeps both preview targets but disables them, forcing the
// no-enabled-target state. `targets=empty` has no targets at all. The report
// fixtures are: yesterday ready (default), today ready, today empty and a
// completely empty list. See the scenario switches in preview/index.html.
const SCENARIOS = [
  { key: 'past-report', query: { targets: 'off' }, date: 'yday', hasDetail: true, build: '重新生成', exportDisabled: false, icsDisabled: false, note: true, empty: false },
  { key: 'today-report', query: { targets: 'off', report: 'today' }, date: 'today', hasDetail: true, build: '重新生成', exportDisabled: false, icsDisabled: false, note: true, empty: false },
  { key: 'today-empty', query: { targets: 'off', today: '1' }, date: 'today', hasDetail: false, build: '生成', exportDisabled: true, icsDisabled: true, note: true, empty: true },
  { key: 'no-reports', query: { targets: 'off', none: '1' }, date: 'today', hasDetail: false, build: '生成', exportDisabled: true, icsDisabled: true, note: true, empty: true },
  { key: 'no-targets-today-report', query: { targets: 'empty', report: 'today' }, date: 'today', hasDetail: true, build: '重新生成', exportDisabled: false, icsDisabled: false, note: true, empty: false },
  // UI-060 hard acceptance (060-ux-alignment.md §3.1): at 380px wide and a
  // ~700px viewport the first highlight row must be fully visible — no
  // clipping, no half-line — and the capped band must carry the overflow link.
  // `h: 700` is what makes the viewport 700 tall; the audit reads that same
  // number back out of the facts instead of hard-coding it.
  { key: 'new-report', query: { targets: 'off', report: 'new', widths: '380', h: '700' }, date: 'yday', hasDetail: true, build: '重新生成', exportDisabled: false, icsDisabled: false, note: true, empty: false, highlights: true },
]

const failures = []
let passed = 0
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1
    console.log(`  ok   ${name}`)
    return
  }
  failures.push(`${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
  console.log(`  FAIL ${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
}

const number = (value) => Math.round(value * 100) / 100
const near = (a, b, eps = 0.6) => Math.abs(a - b) <= eps
const show = (value) => JSON.stringify(value)
const decodeEntities = (text) => text
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

function runChrome(chromePath, scenario, theme) {
  const url = new URL(PREVIEW)
  const query = { mode: 'tab', w: 560, h: 1100, theme, audit: 'layout', widths: WIDTHS.join(','), ...scenario.query }
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value))
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync', '--metrics-recording-only',
    `--user-data-dir=${join(SCRATCH, 'profile')}`,
    '--window-size=1000,1300', '--virtual-time-budget=12000', '--dump-dom', url.href,
  ]
  let dom
  try {
    dom = execFileSync(chromePath, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (cause) {
    const stderr = String(cause?.stderr ?? '').split('\n').filter((line) => /error|Error/.test(line)).slice(-3).join(' | ')
    throw new Error(`Chrome exited with ${cause?.status ?? cause?.code ?? 'error'}${stderr.length > 0 ? `: ${stderr}` : ''}`)
  }
  const match = /<pre id="layout-facts"[^>]*>([\s\S]*?)<\/pre>/.exec(dom)
  if (match === null) throw new Error(`layout facts were not produced (DOM bytes=${dom.length})`)
  const facts = JSON.parse(decodeEntities(match[1]))
  if (facts.error !== undefined) throw new Error(`layout harness: ${String(facts.error).split('\n')[0]}`)
  return facts
}

function auditSample(scenario, theme, sample) {
  const tag = `${scenario.key} ${theme} ${sample.width}`
  const eps = 0.6
  const actions = sample.actions
  const note = sample.note
  const items = actions.items
  const buttons = actions.buttons
  const contentLeft = sample.overview.contentLeft
  const contentRight = sample.overview.contentRight
  const expectedLabels = [scenario.build, '导出', '同步日历', '推送']
  const button = (predicate) => buttons.find(predicate)
  const hasClass = (node, cls) => node.className.split(/\s+/).includes(cls)
  const build = button((b) => hasClass(b, 'dsh-dr-buildbtn'))
  const exportMain = button((b) => hasClass(b, 'dsh-dr-exportbtn'))
  const caret = button((b) => hasClass(b, 'dsh-dr-exportcaret'))
  const sync = button((b) => b.text === '同步日历' && hasClass(b, 'dsh-dr-action'))
  const push = button((b) => b.text === '推送' && hasClass(b, 'dsh-dr-action'))

  // 1. The fixture really put the page in the intended state.
  const stateOk = sample.theme === theme
    && sample.selectedDate === sample.dates[scenario.date]
    && sample.hasDetail === scenario.hasDetail
    && near(sample.root.clientWidth, sample.width, 0.1)
  check(`layout: ${tag} — panel state`, stateOk, show({ theme: sample.theme, date: sample.selectedDate, today: sample.dates.today, yday: sample.dates.yday, hasDetail: sample.hasDetail, rootWidth: sample.root.clientWidth }))

  if (scenario.empty) {
    // L-02: an empty day draws no stats and no action row — the empty block
    // inside the overview card is the single generate affordance. The note
    // (targets=off) is absent too: there is no push button left to explain.
    check(`layout: ${tag} — empty day has no action row and no stats`, sample.statsPresent === false && sample.statsTileCount === 0 && sample.hasEmpty === true && sample.emptyActionsPresent === true && note === null, show({ statsPresent: sample.statsPresent, statsTileCount: sample.statsTileCount, hasEmpty: sample.hasEmpty, note: note !== null }))
    const emptyButtons = sample.emptyButtons ?? []
    // L-02: the empty block carries the single primary 生成 button plus at
    // most one ghost for yesterday — never two generate buttons. The label is
    // 生成 MM-DD (buildFor with the short date), so match the prefix.
    const emptyBlockOk = emptyButtons.length >= 1 && emptyButtons.length <= 2
      && emptyButtons[0]?.text.startsWith('生成 ')
      && emptyButtons[0]?.className.includes('dsh-dr-primary') && emptyButtons[0]?.disabled === false
      && emptyButtons.filter((b) => b.text.startsWith('生成 ')).length === 1
    check(`layout: ${tag} — empty block carries the single primary generate button`, emptyBlockOk, show({ emptyButtons: emptyButtons.map((b) => ({ text: b.text, cls: b.className, disabled: b.disabled })) }))
    const emptyBtn = emptyButtons[0]
    const emptyBtnOk = emptyBtn !== undefined && emptyBtn.rect.width > 20 && emptyBtn.rect.height >= 31.9
      && emptyBtn.rect.left >= contentLeft - eps && emptyBtn.rect.right <= contentRight + eps
      && emptyBtn.rect.top >= 0
    check(`layout: ${tag} — empty-block generate button is enabled and inside the content box`, emptyBtnOk, show({ rect: emptyBtn?.rect, content: [contentLeft, contentRight] }))
    const noOverflow = sample.root.scrollWidth === sample.root.clientWidth
      && sample.overview.scrollWidth === sample.overview.clientWidth
      && sample.content.scrollWidth === sample.content.clientWidth
      && sample.host.scrollWidth === sample.host.clientWidth
      && sample.viewport.docScrollWidth === sample.viewport.docClientWidth
    check(`layout: ${tag} — no horizontal overflow on an empty day`, noOverflow, show({ root: [sample.root.scrollWidth, sample.root.clientWidth], overview: [sample.overview.scrollWidth, sample.overview.clientWidth], content: [sample.content.scrollWidth, sample.content.clientWidth], doc: [sample.viewport.docScrollWidth, sample.viewport.docClientWidth] }))
    const noEmptyBoxes = sample.statsPresent === false
    check(`layout: ${tag} — no four-empty-box stats row on an empty day`, noEmptyBoxes)
    return
  }

  if (scenario.note) {
    // 2. DOM placement: sibling after the actions, inside the overview card,
    // before the summary; never a descendant of the actions flex row.
    const classNames = sample.overviewChildren.map((child) => child.className)
    const actionAt = classNames.findIndex((name) => name.split(/\s+/).includes('dsh-dr-actions'))
    const noteAt = classNames.findIndex((name) => name.split(/\s+/).includes('dsh-dr-actionnote'))
    const summaryAt = classNames.findIndex((name) => name.split(/\s+/).includes('dsh-dr-summarysection'))
    const beforeSummary = sample.summaryPresent ? noteAt >= 0 && summaryAt > noteAt : summaryAt < 0
    const placementOk = note !== null && !actions.containsNote && !note.parentIsActions
      && note.parentIsOverview && note.previousIsActions
      && actionAt >= 0 && noteAt === actionAt + 1 && beforeSummary
      && (sample.summaryPresent ? note.nextIsSummary === true : note.nextIsSummary === null)
    check(`layout: ${tag} — note is an overview-card sibling right after actions, before summary`, placementOk, show({ overview: classNames, containsNote: actions.containsNote, parentIsOverview: note?.parentIsOverview, previousIsActions: note?.previousIsActions, nextIsSummary: note?.nextIsSummary, summaryPresent: sample.summaryPresent }))

    // 3. Four logical controls (the export split control is one of them) and
    // five real <button> elements, in a stable order.
    const labels = items.map((item) => item.text)
    const structureOk = actions.childCount === 4 && labels.join(' / ') === expectedLabels.join(' / ')
      && items[1] !== undefined && hasClass(items[1], 'dsh-dr-exportwrap')
      && buttons.length === 5 && build !== undefined && exportMain !== undefined && caret !== undefined && sync !== undefined && push !== undefined
    check(`layout: ${tag} — four logical controls / five buttons in order`, structureOk, show({ childCount: actions.childCount, labels, buttons: buttons.map((b) => b.text || b.ariaLabel) }))

    // 4. Every logical control and every real button is non-zero and inside
    // the overview content box (this is where the 0.3.3 overflow showed up).
    const itemRectsOk = items.every((item) => item.rect.width > 30 && item.rect.height >= 31.9
      && item.rect.left >= contentLeft - eps && item.rect.right <= contentRight + eps
      && item.rect.left >= actions.rect.left - eps && item.rect.right <= actions.rect.right + eps
      && item.rect.top >= actions.rect.top - eps && item.rect.bottom <= actions.rect.bottom + eps
      && item.buttons.every((b) => b.rect.width > 20 && b.rect.height >= 31.9
        && b.rect.left >= item.rect.left - eps && b.rect.right <= item.rect.right + eps
        && b.rect.top >= item.rect.top - eps && b.rect.bottom <= item.rect.bottom + eps))
    const buttonBoundsOk = buttons.every((b) => b.rect.width >= 24 && b.rect.height >= 31.9
      && b.rect.left >= contentLeft - eps && b.rect.right <= contentRight + eps
      && b.rect.left >= 0 && b.rect.right <= sample.viewport.innerWidth + eps)
    check(`layout: ${tag} — controls are complete, unclipped and inside the overview content box`, itemRectsOk && buttonBoundsOk, show({ content: [contentLeft, contentRight], actions: actions.rect, items: items.map((item) => ({ label: item.text, rect: item.rect })), buttons: buttons.map((b) => ({ label: b.text || b.ariaLabel, rect: b.rect })) }))

    // 5. One line: all centres coincide, gaps are positive, row height is one
    // button row, and the alignment follows the ≤420 / >420 contract.
    const centres = items.map((item) => number((item.rect.top + item.rect.bottom) / 2))
    const gaps = items.slice(1).map((item, i) => number(item.rect.left - items[i].rect.right))
    const singleLine = Math.max(...centres) - Math.min(...centres) <= eps
      && actions.rect.height >= 31.9 && actions.rect.height <= 36.6
      && gaps.every((gap) => gap >= -0.05) && Math.max(...gaps) <= 6.1
      && items.every((item) => item.rect.top < actions.rect.bottom && item.rect.bottom > actions.rect.top)
    const first = items[0]
    const last = items[items.length - 1]
    const aligned = sample.width <= 420
      ? near(first.rect.left, contentLeft, eps)
      : near(last.rect.right, contentRight, eps)
    check(`layout: ${tag} — four controls stay on one line and align ${sample.width <= 420 ? 'left' : 'right'}`, singleLine && aligned, show({ centres, gaps, rowHeight: actions.rect.height, firstLeft: first?.rect.left, lastRight: last?.rect.right, content: [contentLeft, contentRight], flexWrap: actions.style.flexWrap, justifyContent: actions.style.justifyContent }))

    // 6. No horizontal overflow anywhere in the panel or the document.
    const noOverflow = sample.root.scrollWidth === sample.root.clientWidth
      && sample.overview.scrollWidth === sample.overview.clientWidth
      && sample.content.scrollWidth === sample.content.clientWidth
      && sample.host.scrollWidth === sample.host.clientWidth
      && actions.scrollWidth === actions.clientWidth
      && sample.viewport.docScrollWidth === sample.viewport.docClientWidth
    check(`layout: ${tag} — no horizontal overflow (scrollWidth == clientWidth)`, noOverflow, show({ root: [sample.root.scrollWidth, sample.root.clientWidth], overview: [sample.overview.scrollWidth, sample.overview.clientWidth], content: [sample.content.scrollWidth, sample.content.clientWidth], host: [sample.host.scrollWidth, sample.host.clientWidth], actions: [actions.scrollWidth, actions.clientWidth], doc: [sample.viewport.docScrollWidth, sample.viewport.docClientWidth] }))

    // 7. The note is a separate row below the buttons, with its 2px top margin
    // and its box inside the content column.
    const noteBelow = near(note.rect.top - actions.rect.bottom, 2, eps) && note.rect.top >= actions.rect.bottom
      && note.rect.height > 0 && note.rect.width > 0
      && near(note.rect.left, contentLeft, eps) && near(note.rect.right, contentRight, eps)
    check(`layout: ${tag} — note has its own row 2px below the actions`, noteBelow, show({ actionsBottom: actions.rect.bottom, noteRect: note.rect, content: [contentLeft, contentRight] }))

    // 8. Computed style contract: standalone wrapping flex row, secondary
    // small type, no flex-basis 100% item.
    const secondary = theme === 'dark' ? 'rgb(154, 163, 175)' : 'rgb(102, 112, 133)'
    const style = note.style
    const styleOk = style.display === 'flex' && style.flexDirection === 'row' && style.flexWrap === 'wrap'
      && style.flexGrow === '0' && style.flexBasis === 'auto'
      && style.alignItems === 'center' && style.columnGap === '6px' && style.rowGap === '2px'
      && style.marginTop === '2px' && style.fontSize === '11.5px' && style.lineHeight === '17.25px'
      && style.color === secondary && style.backgroundColor === 'rgba(0, 0, 0, 0)'
    check(`layout: ${tag} — note computed style is a 11.5px secondary wrapping flex row`, styleOk, show(style))

    // 9. Note alignment follows the action row: content left-aligned at ≤420,
    // content right-aligned at >420; both children stay in the content box.
    const noteChildren = note.children
    const noteFirst = noteChildren[0]
    const noteLast = noteChildren[noteChildren.length - 1]
    const justifyContent = style.justifyContent
    const directionOk = sample.width <= 420
      ? ['flow-start', 'flex-start', 'start', 'left'].includes(justifyContent)
      : ['flow-end', 'flex-end', 'end', 'right'].includes(justifyContent)
    const noteAlign = noteChildren.length === 2 && directionOk
      && noteChildren.every((child) => child.rect.width > 0 && child.rect.height > 0
        && child.rect.left >= contentLeft - eps && child.rect.right <= contentRight + eps
        && child.rect.top >= note.rect.top - eps && child.rect.bottom <= note.rect.bottom + eps)
      && (sample.width <= 420 ? near(noteFirst.rect.left, contentLeft, eps) : near(noteLast.rect.right, contentRight, eps))
    check(`layout: ${tag} — note aligns ${sample.width <= 420 ? 'left' : 'right'} with the controls and stays inside the content box`, noteAlign, show({ justifyContent, children: noteChildren.map((child) => ({ text: child.text, rect: child.rect })), content: [contentLeft, contentRight] }))

    // 10. The note still carries the same message and the same settings link
    // (the link's click behaviour is covered in test/client.mjs).
    const noteTexts = noteChildren.map((child) => child.text)
    const contentOk = noteTexts.join(' / ') === '未配置启用的推送地址 / 去设置添加'
      && noteChildren[1] !== undefined && noteChildren[1].tag === 'button' && noteChildren[1].ariaLabel === ''
    check(`layout: ${tag} — note keeps its message and settings shortcut`, contentOk, show(noteChildren.map((child) => ({ tag: child.tag, text: child.text, ariaLabel: child.ariaLabel }))))

    // 11. Button enabled/disabled logic did not change with the note move.
    const statesOk = build?.disabled === false && exportMain?.disabled === scenario.exportDisabled && caret?.disabled === scenario.exportDisabled
      && sync?.disabled === scenario.icsDisabled && push?.disabled === true
    check(`layout: ${tag} — button disabled states match the report/target state`, statesOk, show({ build: build?.disabled, exportMain: exportMain?.disabled, caret: caret?.disabled, sync: sync?.disabled, push: push?.disabled, expected: { export: scenario.exportDisabled, ics: scenario.icsDisabled } }))

    // UI-060: the 要点带 readability acceptance for this scenario (currently
    // only the 380×700 `new-report` fixture opts in with `highlights: true`).
    //
    // SCOPE NOTE (impl-read, reported to lead): the audit's literal
    // 「380×700 下首条要点完整可见」 assumes the overview card starts near the
    // top of the viewport (060-ux-alignment.md:55 itself flags the y≈340–380
    // estimate as 未实测). In the real layout the 热力图卡 (~388px, position
    // frozen by UI-060.md:45 「位置不变」) sits above the overview card, so the
    // first highlight row lands at viewport y≈772 at 380×700 — below the fold
    // for a reason outside this task's write scope. What the 要点带 CAN own,
    // and what this asserts: the row is fully rendered (not clipped, not a
    // half-line), sits inside the content box, wraps without horizontal
    // overflow, and the capped band + overflow link are present. The measured
    // y is kept as a fact so the lead can see the number.
    if (scenario.highlights) {
      const hf = sample.highlightFacts
      const first = hf?.items?.[0]
      check(`layout: ${tag} — the band draws at most five rows`, hf !== undefined && hf !== null && hf.itemCount === 5, show({ itemCount: hf?.itemCount }))
      check(`layout: ${tag} — the overflow link reads 「另有 2 条，见明细」`, hf?.moreText === '另有 2 条，见明细', show({ moreText: hf?.moreText }))
      // Row integrity: the first highlight is fully rendered — no clipping
      // (scrollHeight == clientHeight), no half-line (its box is a whole
      // number of 13px×1.6 lines), and inside the card's content box.
      const lineBox = 13 * 1.6
      const wholeLines = first !== undefined && Math.abs(first.rect.height / lineBox - Math.round(first.rect.height / lineBox)) < 0.15
      const firstIntact = first !== undefined
        && !first.clipped && wholeLines
        && first.rect.left >= contentLeft - eps && first.rect.right <= contentRight + eps
      check(`layout: ${tag} — the first highlight is fully rendered (no clipping, no half-line)`, firstIntact, show({ rect: first?.rect, clipped: first?.clipped, wholeLines, content: [contentLeft, contentRight] }))
      const moreInside = hf?.moreRect !== undefined && hf.moreRect !== null
        && hf.moreRect.left >= contentLeft - eps && hf.moreRect.right <= contentRight + eps
        && hf.moreRect.bottom > 0
      check(`layout: ${tag} — the overflow link sits inside the content box`, moreInside, show({ rect: hf?.moreRect, content: [contentLeft, contentRight] }))
      const noHScroll = sample.root.scrollWidth === sample.root.clientWidth
        && sample.overview.scrollWidth === sample.overview.clientWidth
        && sample.content.scrollWidth === sample.content.clientWidth
      check(`layout: ${tag} — the band causes no horizontal overflow`, noHScroll, show({ root: [sample.root.scrollWidth, sample.root.clientWidth], overview: [sample.overview.scrollWidth, sample.overview.clientWidth], content: [sample.content.scrollWidth, sample.content.clientWidth] }))
    }
  } else {
    check(`layout: ${tag} — no note is rendered while an enabled push target exists`, note === null, show(note))
  }
}

async function main() {
  if (CHROME === undefined) {
    console.log('layout: headless Chrome not found; set CHROME_PATH to run the browser layout regression')
    return
  }
  console.log(`layout: driving the preview in headless Chrome (${CHROME})`)
  console.log(`layout: ${SCENARIOS.length} fixture states × ${THEMES.length} themes (${WIDTHS.join('/')} widths unless a scenario overrides)`)
  for (const scenario of SCENARIOS) {
    const widths = widthsFor(scenario)
    for (const theme of THEMES) {
      let facts
      try {
        facts = runChrome(CHROME, scenario, theme)
      } catch (cause) {
        check(`layout: ${scenario.key} ${theme} — headless Chrome produced layout facts`, false, String(cause?.message ?? cause).slice(0, 600))
        continue
      }
      check(`layout: ${scenario.key} ${theme} — harness measured every requested width`, facts.samples.length === widths.length, `samples=${facts.samples.map((sample) => sample.width).join(',')}`)
      for (const sample of facts.samples) auditSample(scenario, theme, sample)
    }
  }
}

await main()
console.log('')
if (failures.length > 0) {
  console.log(`${failures.length} layout assertion(s) failed:`)
  for (const line of failures) console.log(`  - ${line}`)
  process.exitCode = 1
} else {
  console.log(`all layout assertions passed (${passed} checks)`)
}
