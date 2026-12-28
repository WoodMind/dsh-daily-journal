/**
 * The two locale tables and the code that reads them.
 *
 * A key that the panel asks for but the table does not have renders as the raw
 * key — `errNetwork` instead of a sentence — and a key nobody asks for is dead
 * weight that hides the fact that something was renamed. Both are silent, so
 * they are checked here instead of being noticed by a reader.
 */
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const zhStart = src.indexOf('const zh = {')
const enStart = src.indexOf('const en = {')

function keysOf(start) {
  const end = src.indexOf('\n    }', start)
  const body = src.slice(start, end)
  return new Set([...body.matchAll(/^\s{6}([A-Za-z0-9_]+):/gm)].map((m) => m[1]))
}

const zhKeys = keysOf(zhStart)
const enKeys = keysOf(enStart)

const used = new Set([
  ...[...src.matchAll(/\bt\(\s*(['"])([A-Za-z0-9_]+)\1/g)].map((m) => m[2]),
  // Keys reached indirectly through a lookup table (e.g. the repo-probe reason
  // or migration-stage maps) are referenced by their string value, not by a
  // literal t('key') call.
  ...[...src.matchAll(/'(repoReason[A-Za-z0-9_]+|dbDataDirStage[A-Za-z0-9_]+)'/g)].map((m) => m[1]),
])

const missingZh = [...used].filter((k) => !zhKeys.has(k))
const missingEn = [...used].filter((k) => !enKeys.has(k))
const unused = [...zhKeys].filter((k) => !used.has(k))
// A key declared in one table but not the other is a translation gap: the
// English panel falls back to Chinese for it.
const zhOnly = [...zhKeys].filter((k) => !enKeys.has(k))
const enOnly = [...enKeys].filter((k) => !zhKeys.has(k))

console.log(`used=${used.size} zh=${zhKeys.size} en=${enKeys.size}`)
console.log('missing in zh:', missingZh.join(', ') || '(none)')
console.log('missing in en:', missingEn.join(', ') || '(none)')
console.log('declared but unused:', unused.join(', ') || '(none)')
console.log('zh only:', zhOnly.join(', ') || '(none)')
console.log('en only:', enOnly.join(', ') || '(none)')

const problems = [
  ...missingZh.map((k) => `used in the panel but not in zh: ${k}`),
  ...missingEn.map((k) => `used in the panel but not in en: ${k}`),
  ...unused.map((k) => `declared but never used: ${k}`),
  ...zhOnly.map((k) => `missing from en: ${k}`),
  ...enOnly.map((k) => `missing from zh: ${k}`),
]
if (problems.length > 0) {
  console.log(`\n${problems.length} locale problem(s):`)
  for (const line of problems) console.log(`  - ${line}`)
  process.exitCode = 1
} else {
  console.log('locale tables agree with the panel')
}
