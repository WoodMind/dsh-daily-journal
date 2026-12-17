/**
 * Life areas a day is sorted into.
 *
 * A daily report that piles every session, commit and todo into one list reads
 * like a log file: the reader cannot tell a work task from a side project at a
 * glance. Every item therefore carries a category, and the report is written
 * one category at a time.
 *
 * Three categories are built in (work, study, research) and keep their keys,
 * but their labels can be renamed. A person can add their own categories; a
 * custom key looks like `c-<8 base36 chars>` and is never reused by the
 * built-ins. The order of the list is the order of the report.
 *
 * A directory names its categories explicitly — one, several, or none. With
 * none the path itself decides (a directory under `work/` is work, one under
 * `study/` is study, everything else is personal research). The guess is only
 * a guess: the stored list always wins. The three built-in keys are the
 * defaults for callers that pass no explicit key list; the panel passes the
 * keys read from its own store so custom categories validate and render.
 */
import { randomBytes } from 'node:crypto'

/** The three built-in category keys, in the order the report shows them. */
export const CATEGORIES = ['work', 'study', 'research']

/** Default titles for the three built-in keys. */
export const CATEGORY_LABELS = {
  work: '工作',
  study: '学习',
  research: '个人研究',
}

/**
 * The default category definitions in display order: the three built-ins.
 * Frozen so a caller cannot accidentally edit the shared defaults.
 */
export const DEFAULT_CATEGORIES = Object.freeze([
  Object.freeze({ key: 'work', label: '工作', builtin: true }),
  Object.freeze({ key: 'study', label: '学习', builtin: true }),
  Object.freeze({ key: 'research', label: '个人研究', builtin: true }),
])

/**
 * A refusal from a category configuration operation. `code` is the stable
 * machine-readable reason (`invalid-label`, `duplicate-label`,
 * `unknown-category`, `builtin-category`, `category-in-use`).
 */
export class CategoryError extends Error {
  /**
   * @param {string} code - machine-readable reason.
   * @param {string} message - human-readable explanation.
   */
  constructor(code, message) {
    super(message)
    this.name = 'CategoryError'
    this.code = code
  }
}

/** A fresh copy of the three default category definitions. */
export function defaultCategories() {
  return DEFAULT_CATEGORIES.map((category) => ({ ...category }))
}

/**
 * Reduce a category list (definitions or plain keys) to its keys in order.
 * @param {unknown} categories - definitions or keys.
 * @returns {string[]}
 */
export function categoryKeys(categories = DEFAULT_CATEGORIES) {
  const list = categories === undefined || categories === null ? CATEGORIES : categories
  if (!Array.isArray(list)) return []
  const keys = []
  for (const item of list) {
    const key = typeof item === 'string' ? item : item?.key
    if (typeof key === 'string' && key.length > 0 && !keys.includes(key)) keys.push(key)
  }
  return keys
}

/**
 * Validate a display label: a string with no control characters or line
 * breaks, trimmed and with inner whitespace folded to single spaces, between
 * 1 and 20 code points (`[...label].length`, so an emoji counts as one).
 * @param {unknown} value - raw label.
 * @returns {string} the cleaned label.
 * @throws {CategoryError} `invalid-label` when the text is unusable.
 */
export function normaliseCategoryLabel(value) {
  if (typeof value !== 'string') {
    throw new CategoryError('invalid-label', 'category label must be a string of 1 to 20 characters')
  }
  // Control characters cover newlines and tabs too: a label is one line of
  // display text, not a place to paste a multi-line note.
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new CategoryError('invalid-label', 'category label must not contain control characters or line breaks')
  }
  const label = value.replace(/\s+/g, ' ').trim()
  const length = [...label].length
  if (length < 1 || length > 20) {
    throw new CategoryError('invalid-label', 'category label must be 1 to 20 characters')
  }
  return label
}

/**
 * Normalise stored category definitions. Absent or malformed data falls back
 * to the three defaults: a corrupt preference must not make the panel or a
 * report unreadable (the write API validates before anything is stored).
 * @param {unknown} value - the stored `categories` preference value.
 * @returns {Array<{key: string, label: string, builtin: boolean}>}
 */
export function normaliseCategoriesConfig(value) {
  if (!Array.isArray(value)) return defaultCategories()
  const out = []
  const seenKeys = new Set()
  const seenLabels = new Set()
  for (const item of value) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return defaultCategories()
    const key = item.key
    if (typeof key !== 'string' || key.length === 0 || seenKeys.has(key)) return defaultCategories()
    const builtin = CATEGORIES.includes(key)
    // Only the generated custom-key space may add new keys; anything else in
    // storage is corruption, not a category a person can create.
    if (!builtin && !/^c-[0-9a-z]{8}$/.test(key)) return defaultCategories()
    let label
    try {
      label = normaliseCategoryLabel(item.label)
    } catch {
      return defaultCategories()
    }
    const folded = label.toLowerCase()
    if (seenLabels.has(folded)) return defaultCategories()
    seenKeys.add(key)
    seenLabels.add(folded)
    out.push({ key, label, builtin })
  }
  if (!CATEGORIES.every((key) => seenKeys.has(key))) return defaultCategories()
  return out
}

/** A new custom category key: `c-` plus 8 base36 characters. */
function newCategoryKey() {
  const value = randomBytes(5).readUIntBE(0, 5)
  return `c-${value.toString(36).padStart(8, '0')}`
}

/**
 * Add one custom category to the end of the list.
 * @param {Array<{key: string, label: string, builtin: boolean}>} categories - current definitions.
 * @param {unknown} label - proposed label.
 * @returns {Array<{key: string, label: string, builtin: boolean}>} the new list.
 * @throws {CategoryError} `invalid-label` or `duplicate-label`.
 */
export function addCategory(categories, label) {
  const list = normaliseCategoriesConfig(categories)
  const clean = normaliseCategoryLabel(label)
  const folded = clean.toLowerCase()
  if (list.some((category) => category.label.toLowerCase() === folded)) {
    throw new CategoryError('duplicate-label', `category label "${clean}" already exists`)
  }
  let key = newCategoryKey()
  while (list.some((category) => category.key === key)) key = newCategoryKey()
  return [...list, { key, label: clean, builtin: false }]
}

/**
 * Rename one category (built-in or custom); its key and order stay the same.
 * @param {Array<{key: string, label: string, builtin: boolean}>} categories - current definitions.
 * @param {unknown} key - category key to rename.
 * @param {unknown} label - new label.
 * @returns {Array<{key: string, label: string, builtin: boolean}>} the new list.
 * @throws {CategoryError} `unknown-category`, `invalid-label` or `duplicate-label`.
 */
export function renameCategory(categories, key, label) {
  const list = normaliseCategoriesConfig(categories)
  const index = list.findIndex((category) => category.key === key)
  if (index < 0) throw new CategoryError('unknown-category', `unknown category "${String(key ?? '')}"`)
  const clean = normaliseCategoryLabel(label)
  const folded = clean.toLowerCase()
  if (list.some((category, at) => at !== index && category.label.toLowerCase() === folded)) {
    throw new CategoryError('duplicate-label', `category label "${clean}" already exists`)
  }
  return list.map((category, at) => (at === index ? { ...category, label: clean } : category))
}

/**
 * Remove one custom category. Built-ins cannot be removed; callers check
 * whether the key is still referenced before calling this.
 * @param {Array<{key: string, label: string, builtin: boolean}>} categories - current definitions.
 * @param {unknown} key - category key to remove.
 * @returns {Array<{key: string, label: string, builtin: boolean}>} the new list.
 * @throws {CategoryError} `unknown-category` or `builtin-category`.
 */
export function removeCategory(categories, key) {
  const list = normaliseCategoriesConfig(categories)
  const found = list.find((category) => category.key === key)
  if (found === undefined) throw new CategoryError('unknown-category', `unknown category "${String(key ?? '')}"`)
  if (found.builtin) throw new CategoryError('builtin-category', `the built-in category "${found.key}" cannot be removed`)
  return list.filter((category) => category.key !== key)
}

/**
 * Normalise the stored calendar scope against the current keys: unknown or
 * non-string entries are dropped, the result follows the category order, and
 * an empty list means "the whole report".
 * @param {unknown} value - stored `calendarCategories` preference value.
 * @param {unknown} [categories] - current category definitions or keys.
 * @returns {string[]}
 */
export function normaliseCalendarCategories(value, categories = DEFAULT_CATEGORIES) {
  const keys = categoryKeys(categories)
  if (!Array.isArray(value)) return []
  const chosen = new Set(value.filter((item) => typeof item === 'string'))
  return keys.filter((key) => chosen.has(key))
}

const WORK_SEGMENTS = new Set(['work', 'works', 'job', 'jobwork', 'company', '工作'])
const STUDY_SEGMENTS = new Set(['study', 'studies', 'learn', 'learning', 'course', 'courses', 'school', '学习', '课程'])

/** A path folded to a comparable key: forward slashes, no trailing slash, lower case. */
export function pathKey(value) {
  return String(value ?? '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
}

/**
 * Guess a category from the path's own words.
 * @param {unknown} value - a directory path.
 * @returns {'work' | 'study' | 'research'}
 */
export function guessCategory(value) {
  const segments = pathKey(value).split('/').filter(Boolean)
  if (segments.some((segment) => WORK_SEGMENTS.has(segment))) return 'work'
  if (segments.some((segment) => STUDY_SEGMENTS.has(segment))) return 'study'
  return 'research'
}

/**
 * Validate a stored category. An empty value means "decide from the path".
 * @param {unknown} value - raw category.
 * @param {unknown} [keys] - the keys the current category list allows.
 * @returns {string} '' or one of the current keys.
 * @throws when the value is not a known category.
 */
export function normaliseCategory(value, keys = CATEGORIES) {
  if (value === undefined || value === null) return ''
  const raw = String(value).trim().toLowerCase()
  if (raw === '' || raw === 'auto') return ''
  const allowed = categoryKeys(keys)
  if (!allowed.includes(raw)) {
    throw new Error(`unknown category "${value}"; expected one of ${allowed.join(', ')}`)
  }
  return raw
}

/**
 * Normalise a set of categories: a list of known keys, in the current
 * category order.
 *
 * Accepts an array, or a comma-separated string for callers that still pass
 * one value. Empty means "decide from the path".
 * @param {unknown} value - raw categories.
 * @param {unknown} [keys] - the keys the current category list allows.
 * @returns {string[]} unique category keys.
 * @throws when any entry is not a known category.
 */
export function normaliseCategories(value, keys = CATEGORIES) {
  if (value === undefined || value === null || value === '') return []
  const list = Array.isArray(value) ? value : String(value).split(',')
  const chosen = new Set()
  for (const item of list) {
    const key = normaliseCategory(item, keys)
    if (key !== '') chosen.add(key)
  }
  const allowed = categoryKeys(keys)
  return allowed.filter((key) => chosen.has(key))
}

/**
 * The categories of one path.
 *
 * The most specific configured directory wins, so a work repo inside a folder
 * tagged "study" still counts as work. A directory may be in several areas at
 * once; an empty list falls through to the path guess. When the guess names a
 * key that is not in the current list, research wins if it exists, otherwise
 * the last category does.
 * @param {unknown} value - a session cwd, commit repo or todo cwd.
 * @param {Array<{ path: string, categories?: string[] }>} [repos] - configured directories.
 * @param {unknown} [keys] - the keys the current category list allows.
 * @returns {string[]} one or more category keys.
 */
export function categoriesOf(value, repos = [], keys = CATEGORIES) {
  const allowed = categoryKeys(keys)
  const key = pathKey(value)
  let best
  let bestLength = -1
  for (const repo of repos) {
    const base = pathKey(repo?.path)
    if (base.length === 0) continue
    if (key !== base && !key.startsWith(`${base}/`)) continue
    if (base.length > bestLength) {
      bestLength = base.length
      best = repo
    }
  }
  const chosen = best === undefined ? [] : normaliseCategories(best.categories ?? best.category ?? '', keys)
  if (chosen.length > 0) return chosen
  const guess = guessCategory(value)
  if (allowed.length === 0) return [guess]
  if (allowed.includes(guess)) return [guess]
  return [allowed.includes('research') ? 'research' : allowed[allowed.length - 1]]
}
