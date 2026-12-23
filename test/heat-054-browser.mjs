/*
 * 0.5.4 real-browser geometry for the recording heatmap (owned by e-test).
 *
 * The React sandbox in heat-054.mjs proves the whole-year/two-band model,
 * month labels and keyboard semantics; it cannot measure pixels. This script
 * drives test/preview/index.html in headless Chrome and reads the raw DOM
 * geometry left by test/preview/heat-054.js in `<pre id="heat-facts">`.
 *
 * Run: node test/heat-054-browser.mjs
 *      CHROME_PATH=/path/to/chrome node test/heat-054-browser.mjs
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PREVIEW = pathToFileURL(join(here, 'preview', 'index.html')).href
const WIDTHS = [260, 290, 340, 380, 460, 560, 759, 760, 820]
const WHOLE_YEAR = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
// An isolated throwaway profile keeps headless Chrome from touching the user's
// real Chrome profile (which triggers the macOS "Chrome Safe Storage" keychain
// prompt). Same pattern as test/tmeet-qr.mjs; removed on exit.
const SCRATCH = mkdtempSync(join(tmpdir(), 'dr-heat-'))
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

let passed = 0
const failures = []
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1
    console.log(`  ok   ${name}`)
    return
  }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
}

const round = (n) => Math.round(n * 100) / 100
const show = (value) => JSON.stringify(value)
const decodeEntities = (text) => text
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

function runChrome() {
  const url = new URL(PREVIEW)
  const query = { mode: 'tab', w: 560, h: 1200, audit: 'heat', widths: WIDTHS.join(',') }
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value))
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync', '--metrics-recording-only',
    `--user-data-dir=${join(SCRATCH, 'profile')}`,
    '--window-size=1000,1300', '--virtual-time-budget=20000', '--dump-dom', url.href,
  ]
  let dom
  try {
    dom = execFileSync(CHROME, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (cause) {
    const stderr = String(cause?.stderr ?? '').split('\n').filter((line) => /error|Error/.test(line)).slice(-3).join(' | ')
    throw new Error(`Chrome exited with ${cause?.status ?? cause?.code ?? 'error'}${stderr ? `: ${stderr}` : ''}`)
  }
  const match = /<pre id="heat-facts"[^>]*>([\s\S]*?)<\/pre>/.exec(dom)
  if (match === null) throw new Error(`heat facts were not produced (DOM bytes=${dom.length})`)
  const facts = JSON.parse(decodeEntities(match[1]))
  if (facts.error !== undefined) throw new Error(`heat audit harness: ${String(facts.error).split('\n')[0]}`)
  return facts
}

function overlap(a, b) {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left)
}

function auditSample(sample) {
  const width = sample.width
  const tag = `heat browser ${width}`
  const expectedVisible = width >= 760 ? 'wide' : 'narrow'
  const focus = sample.variants.filter((v) => v.variant === expectedVisible)
  check(`${tag}: exactly one heat layout is visible, and it is ${expectedVisible}`,
    sample.variants.length === 1 && focus.length === 1 && sample.heatCards === 1,
    show(sample.variants.map((v) => v.variant)))
  if (focus.length !== 1) return
  const view = focus[0]
  check(`${tag}: host and root do not scroll horizontally (host ${sample.host.clientWidth}/${sample.host.scrollWidth}, root ${sample.root.clientWidth}/${sample.root.scrollWidth})`,
    sample.host.scrollWidth <= sample.host.clientWidth + 1 && sample.root.scrollWidth <= sample.root.clientWidth + 1 && sample.host.clientWidth === width,
    show({ host: sample.host, root: sample.root }))
  check(`${tag}: selected date is 2026-12-16 and summary is 今年已记录 2 天 · 最长连续 2 天`,
    sample.selectedDate === sample.fakeDates?.yday && view.summary === '今年已记录 2 天 · 最长连续 2 天' && view.meta === '2026 年',
    show({ selected: sample.selectedDate, yday: sample.fakeDates?.yday, summary: view.summary, meta: view.meta }))
  check(`${tag}: ${expectedVisible} variant exposes data-heat-layout=${expectedVisible === 'wide' ? 'year' : 'bands'}`,
    view.layout === (expectedVisible === 'wide' ? 'year' : 'bands'), show(view.layout))
  check(`${tag}: groups are two bands / 26+27 weeks (narrow) or one 53-week grid (wide)`,
    expectedVisible === 'narrow'
      ? view.groups.length === 2 && view.bands === 2 && view.groups.map((g) => g.weeks).join('+') === '26+27' && view.cellCount === 371
      : view.groups.length === 1 && view.bands === 0 && view.groups[0].weeks === 53 && view.gridEls === 1 && view.cellCount === 371,
    show({ groups: view.groups.map((g) => ({ band: g.band, weeks: g.weeks, grid: g.grid?.style })), bands: view.bands, cells: view.cellCount }))
  const monthTexts = view.groups.flatMap((g) => g.months.map((m) => m.text))
  check(`${tag}: all twelve labels are present exactly once and in order`,
    monthTexts.length === 12 && new Set(monthTexts).size === 12 && show(monthTexts) === show(WHOLE_YEAR),
    show(monthTexts))
  check(`${tag}: narrow bands split Jan–Jun / Jul–Dec; wide lists all twelve in one row`,
    expectedVisible === 'narrow'
      ? view.groups[0].months.map((m) => m.text).join(',') === '1月,2月,3月,4月,5月,6月' && view.groups[1].months.map((m) => m.text).join(',') === '7月,8月,9月,10月,11月,12月'
      : view.groups[0].months.length === 12,
    view.groups.map((g) => g.months.map((m) => m.text).join(',')).join(' | '))
  check(`${tag}: narrow band metadata is data-heat-band 1/2 with data-heat-weeks 26/27; grid columns are 26 then 27 (wide 53)`,
    expectedVisible === 'narrow'
      ? view.groups[0].band === '1' && view.groups[1].band === '2' && view.groups[0].grid?.style.includes('repeat(26,') && view.groups[1].grid?.style.includes('repeat(27,')
      : view.groups[0].grid?.style.includes('repeat(53,'),
    show(view.groups.map((g) => ({ band: g.band, style: g.grid?.style, template: g.grid?.template }))))

  const allMonths = view.groups.flatMap((g) => g.months)
  const badFit = []
  for (const m of allMonths) {
    const eps = 0.8
    const box = m.box
    const tr = m.textRect
    if (box.width <= 0 || box.height <= 0) badFit.push(`${m.text} zero box`)
    if (tr.left < box.left - eps || tr.right > box.right + eps || tr.width > box.width + eps) badFit.push(`${m.text} text ${tr.left}..${tr.right} outside box ${box.left}..${box.right}`)
    if (m.scrollWidth > m.clientWidth + 1) badFit.push(`${m.text} scroll ${m.scrollWidth}>${m.clientWidth}`)
    if (box.left < sample.host.rect.left - eps || box.right > sample.host.rect.right + eps || tr.right > sample.host.rect.right + eps) badFit.push(`${m.text} outside host`)
    if (m.whiteSpace !== 'nowrap') badFit.push(`${m.text} whiteSpace=${m.whiteSpace}`)
  }
  check(`${tag}: no month label is clipped or overflows its own grid track (text rect fits its span and the host)`,
    badFit.length === 0, badFit.slice(0, 6).join(' | '))
  for (const [gi, group] of view.groups.entries()) {
    const overlaps = []
    const months = [...group.months].sort((a, b) => a.box.left - b.box.left)
    for (let i = 1; i < months.length; i += 1) {
      const a = months[i - 1]
      const b = months[i]
      if (Math.abs(a.box.top - b.box.top) < 3 && overlap(a.textRect, b.textRect) > 0.75) overlaps.push(`${a.text}×${b.text} ${round(overlap(a.textRect, b.textRect))}px`)
    }
    const texts = group.months.map((m) => m.text)
    check(`${tag}: group ${gi + 1} month labels are distinct, have positive widths, and do not overlap one another`,
      overlaps.length === 0 && new Set(texts).size === texts.length && group.months.every((m) => m.box.width > 0 && m.box.height > 0),
      overlaps.join(' | ') || show(texts))
    const cols = group.months.map((m) => m.gridColumn)
    check(`${tag}: group ${gi + 1} month grid columns are unique and start inside the group`,
      new Set(cols).size === cols.length, show(cols))
  }
  check(`${tag}: all ${view.cellCount} day cells sit inside the host; first/last are Monday 2025-12-29 and Sunday 2027-01-03`,
    view.cellsOutOfHost.length === 0 && view.firstCell?.date === '2025-12-29' && view.lastCell?.date === '2027-01-03',
    show({ out: view.cellsOutOfHost.slice(0, 3), first: view.firstCell, last: view.lastCell }))
  check(`${tag}: nothing inside the host paints or scrolls horizontally past the host edge`,
    sample.hostOverflow.length === 0, sample.hostOverflow.slice(0, 6).join(' | '))
  check(`${tag}: in the wide layout the whole 371-cell year stays comfortably inside the card; in narrow the 26/27-week bands are the only grids`,
    view.groups.every((g) => g.grid !== null && g.grid.rect.left >= sample.host.rect.left - 0.75 && g.grid.rect.right <= sample.host.rect.right + 0.75),
    show(view.groups.map((g) => g.grid?.rect)))
}

async function main() {
  if (CHROME === undefined) {
    console.log('heat-054-browser: headless Chrome not found; set CHROME_PATH to run the browser geometry regression')
    return
  }
  console.log(`heat-054-browser: driving the preview in headless Chrome (${CHROME})`)
  console.log(`heat-054-browser: host widths ${WIDTHS.join('/')} (narrow < 760, wide ≥ 760)`)
  let facts
  try {
    facts = runChrome()
  } catch (cause) {
    check('heat-054-browser: headless Chrome produced heat facts', false, String(cause?.message ?? cause).slice(0, 700))
  }
  if (facts) {
    check('heat-054-browser: harness measured every requested width', facts.samples.length === WIDTHS.length && facts.samples.every((s, i) => s.width === WIDTHS[i]), show(facts.samples.map((s) => s.width)))
    for (const sample of facts.samples) auditSample(sample)
  }
  console.log(`\nheat-054-browser: ${passed} ok / ${failures.length} FAIL`)
  if (failures.length > 0) {
    for (const line of failures) console.log(`  FAILED: ${line}`)
    process.exitCode = 1
  }
}

await main()
