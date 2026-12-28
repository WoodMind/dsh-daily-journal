/**
 * Regression checks for the CHANGELOG parser used by `npm run check:release`.
 * A `## ` line inside a fenced code block is content, not a release heading;
 * treating it as one truncates the previous release notes.
 */
import assert from 'node:assert/strict'
import { parseChangelog } from '../tools/check-release.mjs'

const versions = (parsed) => parsed.sections.map((s) => s.version)

const basic = parseChangelog([
  '## 未发布',
  '- pending',
  '',
  '## 0.7.0 — 2026-12-28',
  '### Added',
  '- note',
  '',
  '## 0.6.4 — 2026-12-28',
  '- older',
].join('\n'))
assert.deepEqual(versions(basic), ['0.7.0', '0.6.4'])
assert.deepEqual(basic.malformed, [])
assert.equal(basic.sections[1].body, '- older')

const fenced = parseChangelog([
  '## 0.7.0 — 2026-12-28',
  '',
  '```markdown',
  '## 9.9.9 — 2026-12-28',
  '## v0.9.9',
  '```',
  '',
  '- actual note after fence',
  '',
  '## 0.6.4 — 2026-12-28',
  '- older',
].join('\n'))
assert.deepEqual(versions(fenced), ['0.7.0', '0.6.4'])
assert.deepEqual(fenced.malformed, [])
assert.match(fenced.sections[0].body, /## 9\.9\.9/)
assert.match(fenced.sections[0].body, /actual note after fence/)

const nested = parseChangelog([
  '## 0.7.0 — 2026-12-28',
  '~~~md',
  '```',
  '## 9.9.9 — 2026-12-28',
  '```',
  '## 8.8.8 — 2026-12-28',
  '~~~',
  '- done',
].join('\n'))
assert.deepEqual(versions(nested), ['0.7.0'])
assert.deepEqual(nested.malformed, [])

const unclosed = parseChangelog([
  '## 0.7.0 — 2026-12-28',
  '```',
  '## 0.6.4 — 2026-12-28',
].join('\n'))
assert.deepEqual(versions(unclosed), ['0.7.0'])
assert.match(unclosed.sections[0].body, /## 0\.6\.4/)

const malformed = parseChangelog('## 0.7.0 — 2026-12-28\n- ok\n\n## v0.6.4\n')
assert.deepEqual(malformed.malformed, ['## v0.6.4'])

console.log('release-check: all checks passed')
