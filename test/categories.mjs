// 0.5.0 category configuration: the pure rules, the per-record validation with
// a dynamic key list, and category-aware rendering. No host, no network.
import {
  CATEGORIES,
  CATEGORY_LABELS,
  DEFAULT_CATEGORIES,
  CategoryError,
  addCategory,
  categoriesOf,
  categoryKeys,
  defaultCategories,
  guessCategory,
  normaliseCalendarCategories,
  normaliseCategories,
  normaliseCategoriesConfig,
  normaliseCategory,
  normaliseCategoryLabel,
  pathKey,
  removeCategory,
  renameCategory,
} from '../lib/categories.js'
import { categoryGroups, renderMarkdown } from '../lib/render.js'
import { normaliseEntry } from '../lib/entries.js'
import { normaliseRepo } from '../lib/repos.js'
import { normaliseTarget, redactTarget } from '../lib/targets.js'

let failures = 0
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${name}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
}
function equal(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  check(name, a === e, `got ${a}, expected ${e}`)
}
function thrown(fn) {
  try {
    fn()
    return null
  } catch (error) {
    return error
  }
}
function codeOf(fn) {
  const error = thrown(fn)
  return error instanceof CategoryError ? error.code : `not a CategoryError: ${String(error)}`
}

// ---------------------------------------------------------------- defaults ---
console.log('--- defaults ---')
equal('the default categories are the three built-ins in order', defaultCategories(), [
  { key: 'work', label: '工作', builtin: true },
  { key: 'study', label: '学习', builtin: true },
  { key: 'research', label: '个人研究', builtin: true },
])
check('the shared default definitions are frozen', Object.isFrozen(DEFAULT_CATEGORIES) && Object.isFrozen(DEFAULT_CATEGORIES[0]))
check('a fresh copy is not frozen and not shared', defaultCategories() !== DEFAULT_CATEGORIES && defaultCategories()[0] !== DEFAULT_CATEGORIES[0])
equal('CATEGORY_LABELS matches the built-ins', CATEGORY_LABELS, { work: '工作', study: '学习', research: '个人研究' })
equal('categoryKeys() gives the built-in keys', categoryKeys(), CATEGORIES)
equal('categoryKeys accepts definitions and drops duplicates', categoryKeys([{ key: 'work' }, 'study', { key: 'work' }]), ['work', 'study'])
equal('categoryKeys of a non-list is empty', categoryKeys('work'), [])

// --------------------------------------------------------- labels and keys ---
console.log('--- labels ---')
equal('a label is trimmed and inner whitespace folded', normaliseCategoryLabel('  生活   记录  '), '生活 记录')
check('a 20 code-point label is accepted', normaliseCategoryLabel('一二三四五六七八九十一二三四五六七八九十').length === 20)
equal('an emoji counts as one code point', [...normaliseCategoryLabel('😀😀')].length, 2)
for (const [name, value] of [
  ['empty label', ''],
  ['whitespace-only label', '   '],
  ['too-long label (21)', '一二三四五六七八九十一二三四五六七八九十一'],
  ['label with a newline', '生活\n记录'],
  ['label with a tab', '生活\t记录'],
  ['non-string label', 5],
  ['null label', null],
]) {
  check(`${name} is invalid-label`, codeOf(() => normaliseCategoryLabel(value)) === 'invalid-label', JSON.stringify(value))
}

console.log('--- addCategory ---')
const before = defaultCategories()
const added = addCategory(before, ' 生活 ')
const custom = added[3]
check('addCategory appends one custom category', added.length === 4 && added[0].key === 'work' && added[3].label === '生活')
check('a custom key looks like c- plus 8 base36 chars', /^c-[0-9a-z]{8}$/.test(custom.key), custom.key)
check('a custom category is not builtin', custom.builtin === false)
check('addCategory does not mutate its input', before.length === 3)
check('a duplicate label is refused regardless of case or spaces', codeOf(() => addCategory(before, ' 工作 ')) === 'duplicate-label')
check('adding an invalid label is refused as invalid-label', codeOf(() => addCategory(before, '  ')) === 'invalid-label')
check('addCategory returns a fresh key on every call', addCategory(before, '生活')[3].key !== addCategory(before, '生活')[3].key)

// ---------------------------------------------------------- stored config ---
console.log('--- normaliseCategoriesConfig ---')
const validCustom = [...defaultCategories(), { key: 'c-abcd1234', label: '生活', builtin: false }]
const normalised = normaliseCategoriesConfig(validCustom)
equal('a valid config keeps its custom category and order', normalised.map((c) => c.key), ['work', 'study', 'research', 'c-abcd1234'])
equal('builtin is recomputed from the key, not trusted from storage', normaliseCategoriesConfig([...defaultCategories(), { key: 'c-abcd1234', label: '生活', builtin: true }])[3].builtin, false)
for (const [name, value] of [
  ['absent config', undefined],
  ['null config', null],
  ['a string config', 'work'],
  ['an empty array', []],
  ['a config missing a built-in', defaultCategories().slice(0, 2)],
  ['a config with an unknown non-generated key', [...defaultCategories().slice(0, 2), { key: 'life', label: '生活', builtin: false }]],
  ['a config with a malformed custom key', [...defaultCategories(), { key: 'c-ABC', label: '生活', builtin: false }]],
  ['a config with duplicate keys', [...defaultCategories(), { key: 'work', label: '另一个', builtin: true }]],
  ['a config with duplicate labels (case-insensitive)', [...defaultCategories(), { key: 'c-abcd1234', label: '工作', builtin: false }]],
  ['a config with an over-long label', [...defaultCategories(), { key: 'c-abcd1234', label: '一二三四五六七八九十一二三四五六七八九十一', builtin: false }]],
]) {
  equal(`${name} falls back to the three defaults`, normaliseCategoriesConfig(value), defaultCategories())
}

// -------------------------------------------------------- rename / remove ---
console.log('--- renameCategory / removeCategory ---')
const renamed = renameCategory(added, 'work', ' 主业 ')
check('renaming a built-in keeps its key, position and builtin flag', renamed[0].key === 'work' && renamed[0].label === '主业' && renamed[0].builtin === true && renamed.length === 4)
check('renaming does not change the input list', added[0].label === '工作')
check('renaming to an existing label is refused', codeOf(() => renameCategory(added, 'work', '学习')) === 'duplicate-label')
check('renaming to its own label is allowed', renameCategory(added, 'work', '工作')[0].label === '工作')
check('renaming an unknown key is unknown-category', codeOf(() => renameCategory(added, 'c-deadbeef', 'x')) === 'unknown-category')
check('renaming with an invalid label is invalid-label', codeOf(() => renameCategory(added, 'work', '')) === 'invalid-label')
const renamedCustom = renameCategory(added, custom.key, '日常')
check('renaming a custom category keeps its key', renamedCustom.find((c) => c.key === custom.key)?.label === '日常')
check('a built-in cannot be removed', codeOf(() => removeCategory(added, 'work')) === 'builtin-category')
check('removing an unknown key is unknown-category', codeOf(() => removeCategory(added, 'c-deadbeef')) === 'unknown-category')
equal('removing a custom category returns the rest in order', removeCategory(added, custom.key).map((c) => c.key), CATEGORIES)

// --------------------------------------------------------------- scopes ----
console.log('--- calendar scope ---')
equal('an absent scope means all categories', normaliseCalendarCategories(undefined, added), [])
equal('a non-array scope means all categories', normaliseCalendarCategories('work', added), [])
equal('unknown and non-string keys are dropped and order follows the category list', normaliseCalendarCategories(['c-zzzzzzzz', 5, custom.key, 'work'], added), ['work', custom.key])
equal('an empty scope stays empty', normaliseCalendarCategories([], added), [])

// ----------------------------------------------------- per-record keys ------
console.log('--- dynamic key validation ---')
const cats = added
const customKey = custom.key
check('normaliseCategory accepts a custom key from the current list', normaliseCategory(customKey, cats) === customKey)
check('normaliseCategory still refuses an unknown key', /unknown category/.test(String(thrown(() => normaliseCategory('life', cats))?.message)))
check('normaliseCategory treats auto as undecided', normaliseCategory('auto', cats) === '' && normaliseCategory('', cats) === '')
equal('normaliseCategories follows the current order', normaliseCategories([customKey, 'study', 'work'], cats), ['work', 'study', customKey])
equal('normaliseCategories accepts a comma string', normaliseCategories('study,work', cats), ['work', 'study'])
equal('normaliseCategories of an empty value is empty', normaliseCategories('', cats), [])

const entry = normaliseEntry({ date: '2026-12-15', text: '生活记录', category: customKey }, undefined, cats)
check('an entry accepts a custom category', entry.category === customKey && entry.id.startsWith('e-'))
check('an entry with an unknown category is refused', /unknown category/.test(String(thrown(() => normaliseEntry({ date: '2026-12-15', text: 'x', category: 'life' }, undefined, cats))?.message)))
check('an entry without a category falls back to work when work exists', normaliseEntry({ date: '2026-12-15', text: 'x' }, undefined, cats).category === 'work')
check('an entry without a category falls back to the first category without work', normaliseEntry({ date: '2026-12-15', text: 'x' }, undefined, [{ key: 'study', label: '学习' }, { key: 'research', label: '研究' }]).category === 'study')
const entryPrevious = { id: 'e-1', date: '2026-12-15', kind: 'done', category: 'work', text: '旧文字', done: true, createdAt: 100, updatedAt: 100 }
const edited = normaliseEntry({ id: 'e-1', date: '2026-12-15', text: '新文字', category: customKey }, entryPrevious, cats)
check('an edited entry keeps its id, kind, done flag and createdAt', edited.id === 'e-1' && edited.kind === 'done' && edited.done === true && edited.createdAt === 100)
check('an edited entry takes the new text, category and updatedAt', edited.text === '新文字' && edited.category === customKey && edited.updatedAt > 100)
check('an edit without text keeps the previous text', normaliseEntry({ id: 'e-1', date: '2026-12-15' }, entryPrevious, cats).text === '旧文字')

const repo = normaliseRepo({ path: '/tmp/side-project', categories: [customKey] }, undefined, cats)
equal('a repo accepts a custom category', repo.categories, [customKey])
check('a repo with an unknown category is refused', thrown(() => normaliseRepo({ path: '/tmp/x', categories: ['life'] }, undefined, cats)) instanceof Error)
const target = normaliseTarget({ kind: 'webhook', url: 'https://example.invalid/hook', categories: [customKey] }, undefined, cats)
equal('a target accepts a custom category', target.categories, [customKey])
check('a target with an unknown category is refused', thrown(() => normaliseTarget({ kind: 'webhook', url: 'https://example.invalid/hook', categories: ['life'] }, undefined, cats)) instanceof Error)
const targetEdited = normaliseTarget({ id: target.id, categories: [] }, target, cats)
check('editing a target without a url keeps the previous url', targetEdited.url === target.url && targetEdited.id === target.id)
equal('an empty target category list means the whole report', targetEdited.categories, [])
equal('a redacted target carries its categories as a copy', redactTarget(target).categories, [customKey])
check('the redacted categories do not share the stored array', redactTarget(target).categories !== target.categories)

// ------------------------------------------------------------ path rules -----
console.log('--- categoriesOf ---')
equal('pathKey folds backslashes, trailing slashes and case', pathKey('C:\\Work\\Job\\'), 'c:/work/job')
equal('a work path guesses work', guessCategory('/Users/me/work/app'), 'work')
equal('a study path guesses study', guessCategory('/Users/me/learning/course'), 'study')
equal('anything else guesses research', guessCategory('/Users/me/misc'), 'research')
equal('the most specific configured directory wins', categoriesOf('/a/work/z', [{ path: '/a', categories: ['study'] }, { path: '/a/work', categories: ['work'] }]), ['work'])
equal('a directory can name several categories, normalised to report order', categoriesOf('/a/work/z', [{ path: '/a', categories: ['research', 'work'] }]), ['work', 'research'])
equal('an empty directory category list falls back to the path guess', categoriesOf('/a/study/z', [{ path: '/a', categories: [] }]), ['study'])
equal('a boundary prefix is not a match', categoriesOf('/a/work-other', [{ path: '/a/work', categories: ['study'] }]), ['research'])
equal('a guess with no research in the current list falls back to the last category', categoriesOf('/x/misc', [], ['work', 'study']), ['study'])
equal('a no-research list keeps work when it is last', categoriesOf('/x/misc', [], ['life', 'work']), ['work'])
check('a stored directory rule with a key no longer in the list is refused', /unknown category/.test(String(thrown(() => categoriesOf('/a/x', [{ path: '/a', categories: ['life'] }], CATEGORIES))?.message)))

// -------------------------------------------------------------- rendering ----
console.log('--- categoryGroups / renderMarkdown ---')
const day = new Date(2026, 11, 15, 0, 0, 0).getTime()
const snapshot = {
  from: day,
  to: day + 86_400_000,
  sessions: [
    { id: 's-work', title: '工作会话', cwd: '/Users/me/work/app', turns: 3, userMessages: 1, toolCalls: 2, excerpts: ['修了登录'], tools: [], files: [], errors: [], firstActivity: day + 1000, lastActivity: day + 2000 },
    { id: 's-life', title: '', cwd: '/Users/me/personal/x', turns: 2, userMessages: 0, toolCalls: 0, excerpts: ['跑步'], tools: [], files: [], errors: [], firstActivity: day + 3000, lastActivity: day + 4000 },
  ],
  commits: [{ repo: '/Users/me/work/app', subject: '修复登录', at: day + 5000, hash: 'abc1234', author: 'me' }],
  todos: [{ content: '写周报', status: 'completed', cwd: '/Users/me/work/app' }],
  files: [],
  stats: { sessions: 2, turns: 5 },
}
const entries = {
  done: [
    { id: 'e-1', date: '2026-12-15', kind: 'done', category: 'study', text: '读了书', createdAt: 1, updatedAt: 1 },
    { id: 'e-2', date: '2026-12-15', kind: 'done', category: customKey, text: '生活记录', createdAt: 2, updatedAt: 2 },
    { id: 'e-3', date: '2026-12-15', kind: 'done', category: 'gone', text: '旧分类行', createdAt: 3, updatedAt: 3 },
  ],
  doing: [],
  note: [],
}
const mapped = categoryGroups(snapshot, entries, [], cats)
equal('categoryGroups keys follow the configured order', [...mapped.keys()], ['work', 'study', 'research', customKey])
check('the custom category has its own group with its label', mapped.get(customKey).label === '生活')
check('a work path session lands in work', mapped.get('work').sessions.some((s) => s.id === 's-work'))
check('an unmatched path session lands in research', mapped.get('research').sessions.some((s) => s.id === 's-life'))
check('a commit follows its repo path', mapped.get('work').commits.length === 1)
check('a todo follows its cwd', mapped.get('work').todosDone.length === 1)
check('an entry uses its own category', mapped.get(customKey).entriesDone.some((e) => e.id === 'e-2') && mapped.get('study').entriesDone.some((e) => e.id === 'e-1'))
check('an entry with a removed key goes to the first category', mapped.get('work').entriesDone.some((e) => e.id === 'e-3'))

const noWork = categoryGroups(snapshot, { done: [{ id: 'e-9', category: 'gone', text: 'x' }] }, [], [{ key: 'life', label: '生活' }, { key: 'sport', label: '运动' }])
check('without work the first category is the fallback', noWork.get('life').entriesDone.some((e) => e.id === 'e-9'))
check('without work the last category catches unmatched paths', noWork.get('sport').sessions.length === 2)
const noResearch = categoryGroups(snapshot, {}, [], [{ key: 'life', label: '生活' }, { key: 'work', label: '工作' }])
check('without research the last category catches unmatched paths', noResearch.get('work').sessions.some((s) => s.id === 's-life') && noResearch.get('life').sessions.length === 0)
equal('an empty explicit category list yields no groups', [...categoryGroups(snapshot, entries, [], []).keys()], [])

const markdown = renderMarkdown(snapshot, { entries, repos: [], categories: cats })
// 0.6.0: the per-category overview lines moved from the old '## 总结' section
// into '## 明细' → '### 分类概览'; they still appear once per category, in order.
const overview = markdown.split('### 分类概览')[1]
check('the overview lists every category once, in order', ['工作', '学习', '个人研究', '生活'].every((label) => overview.includes(`**${label}**`)))
check('a custom category gets its own detail section', markdown.includes('## 生活') && markdown.includes('生活记录'))
check('a custom label renamed by the user is the section title', renderMarkdown(snapshot, { entries, repos: [], categories: renamed }).includes('## 主业') && !renderMarkdown(snapshot, { entries, repos: [], categories: renamed }).includes('## 工作'))
check('the old hard-coded labels do not appear for a fresh default render', markdown.indexOf('## 学习') < markdown.indexOf('## 个人研究') && markdown.indexOf('## 个人研究') < markdown.indexOf('## 生活'))
check('a first-category fallback entry renders under the first section', markdown.split('## 工作')[1].includes('旧分类行'))
const emptySnapshot = { ...snapshot, sessions: snapshot.sessions.slice(0, 1) }
const emptyMarkdown = renderMarkdown(emptySnapshot, { entries: {}, repos: [], categories: [{ key: 'work', label: '工作', builtin: true }, { key: 'study', label: '学习', builtin: true }] })
check('an empty category still gets a summary line but no body section', emptyMarkdown.includes('**学习**：今天没有记录。') && !emptyMarkdown.includes('\n## 学习\n'))
const renamedEntry = renderMarkdown(snapshot, { entries: { done: [{ id: 'e-1', kind: 'done', category: 'study', text: '读了书' }] }, repos: [], categories: renamed })
check('renaming a category keeps existing entries in that section', renamedEntry.includes('## 学习') && renamedEntry.includes('读了书'))
const tolerant = categoryGroups(snapshot, {}, [{ path: '/Users/me/work/app', categories: ['gone'] }], cats)
check('a stored directory rule with a removed key falls back to the default bucket', tolerant.get('research').sessions.some((session) => session.id === 's-work'))

console.log('')
if (failures > 0) {
  console.log(`categories: ${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('categories: all checks passed')
}
