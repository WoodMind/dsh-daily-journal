/**
 * The three life areas a day is sorted into.
 *
 * A daily report that piles every session, commit and todo into one list reads
 * like a log file: the reader cannot tell a work task from a side project at a
 * glance. Every item therefore carries a category, and the report is written
 * one category at a time.
 *
 * A directory names its categories explicitly — one, several, or none. With
 * none the path itself decides (a directory under `work/` is work, one under
 * `study/` is study, everything else is personal research). A directory that
 * belongs to several areas has its items appear under each of them; the areas
 * are places a thing happened, not exclusive boxes. The guess is only a guess:
 * the stored list always wins.
 */

/** The three categories, in the order the report shows them. */
export const CATEGORIES = ['work', 'study', 'research']

/** How each category is titled in the report and the panel. */
export const CATEGORY_LABELS = {
  work: '工作',
  study: '学习',
  research: '个人研究',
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
 * @returns {string} one of '', 'work', 'study', 'research'.
 * @throws when the value is not a known category.
 */
export function normaliseCategory(value) {
  if (value === undefined || value === null) return ''
  const raw = String(value).trim().toLowerCase()
  if (raw === '' || raw === 'auto') return ''
  if (!CATEGORIES.includes(raw)) {
    throw new Error(`unknown category "${value}"; expected one of ${CATEGORIES.join(', ')}`)
  }
  return raw
}

/**
 * Normalise a set of categories: a list of known keys, in report order.
 *
 * Accepts an array, or a comma-separated string for callers that still pass
 * one value. Empty means "decide from the path".
 * @param {unknown} value - raw categories.
 * @returns {string[]} unique category keys.
 * @throws when any entry is not a known category.
 */
export function normaliseCategories(value) {
  if (value === undefined || value === null || value === '') return []
  const list = Array.isArray(value) ? value : String(value).split(',')
  const chosen = new Set()
  for (const item of list) {
    const key = normaliseCategory(item)
    if (key !== '') chosen.add(key)
  }
  return CATEGORIES.filter((key) => chosen.has(key))
}

/**
 * The categories of one path.
 *
 * The most specific configured directory wins, so a work repo inside a folder
 * tagged "study" still counts as work. A directory may be in several areas at
 * once; an empty list falls through to the path guess.
 * @param {unknown} value - a session cwd, commit repo or todo cwd.
 * @param {Array<{ path: string, categories?: string[] }>} [repos] - configured directories.
 * @returns {string[]} one or more category keys.
 */
export function categoriesOf(value, repos = []) {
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
  const chosen = best === undefined ? [] : normaliseCategories(best.categories ?? best.category ?? '')
  if (chosen.length > 0) return chosen
  return [guessCategory(value)]
}
