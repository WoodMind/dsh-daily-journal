/**
 * The three life areas a day is sorted into.
 *
 * A daily report that piles every session, commit and todo into one list reads
 * like a log file: the reader cannot tell a work task from a side project at a
 * glance. Every item therefore belongs to exactly one category, and the report
 * is written one category at a time.
 *
 * A directory may name its category explicitly; when it does not, the path
 * itself decides (a directory under `work/` is work, one under `study/` is
 * study, everything else is personal research). The guess is only a guess —
 * the stored value always wins.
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
 * The category of one path.
 *
 * The most specific configured directory wins, so a work repo inside a folder
 * that was tagged "study" still counts as work. An explicitly stored category
 * beats the path guess; an empty one falls through to the guess.
 * @param {unknown} value - a session cwd, commit repo, file path or todo cwd.
 * @param {Array<{ path: string, category?: string }>} [repos] - configured directories.
 * @returns {string} a category key.
 */
export function categoryOf(value, repos = []) {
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
  if (best !== undefined && typeof best.category === 'string' && CATEGORIES.includes(best.category)) return best.category
  return guessCategory(value)
}
