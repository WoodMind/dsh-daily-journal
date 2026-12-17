/**
 * Hand-written lines on a day's report.
 *
 * The collector only knows what the harness recorded, and a day's real outcome
 * is often something no tool call names: a decision made in a meeting, a bug
 * found by hand, a thing deliberately not done. So a report accepts entries
 * typed by a person, kept in their own table and folded into the Markdown next
 * to the computed sections.
 *
 * Entries are keyed `<date>#<id>` rather than by id alone, because the report
 * asks for one day at a time and a key prefix makes that a range scan instead
 * of a full-table filter.
 */

import { CATEGORIES, categoryKeys, normaliseCategory } from './categories.js'

/** The sections an entry can belong to. */
export const ENTRY_KINDS = ['done', 'doing', 'note']


/** The heading each kind is rendered under. */
export const ENTRY_HEADINGS = {
  done: '今日完成',
  doing: '进行中',
  note: '备注',
}

/** Short, collision-resistant id for a new entry. */
function newId() {
  return `e-${Math.random().toString(36).slice(2, 10)}`
}

/** The storage key for one entry. */
export function entryKey(date, id) {
  return `${date}#${id}`
}

/**
 * Validate and normalise one entry.
 * @param {object} input - `{ id?, date, kind?, text, category?, done? }`.
 * @param {object} [previous] - the stored record being edited, if any.
 * @param {unknown} [keys] - the keys the current category list allows.
 * @returns {object} a record ready to store.
 * @throws when the date or the text is unusable.
 */
export function normaliseEntry(input, previous, keys = CATEGORIES) {
  const date = String(input?.date ?? previous?.date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`entry date "${date}" must be YYYY-MM-DD`)
  // An entry is one line in the report's bullet list: fold every run of
  // whitespace (including newlines) so pasted multi-line text cannot break
  // out of the list; keep the length check after folding so it matches what
  // is stored and shown.
  const text = String(input?.text ?? previous?.text ?? '').replace(/\s+/g, ' ').trim()
  if (text.length === 0) throw new Error('entry text is empty')
  if (text.length > 500) throw new Error('entry text is too long (max 500 characters)')
  const kind = String(input?.kind ?? previous?.kind ?? 'done')
  if (!ENTRY_KINDS.includes(kind)) {
    throw new Error(`unknown entry kind "${kind}"; expected one of ${ENTRY_KINDS.join(', ')}`)
  }
  const now = Date.now()
  // A line has no path to guess from, so it always carries a category;
  // records written before categories existed count as work when work is a
  // current category, else as the first category.
  const allowed = categoryKeys(keys)
  const fallback = allowed.includes('work') || allowed.length === 0 ? 'work' : allowed[0]
  const category = normaliseCategory(input?.category ?? previous?.category ?? '', allowed) || fallback
  return {
    id: previous?.id ?? input?.id ?? newId(),
    date,
    kind,
    category,
    text,
    done: input?.done === undefined ? (previous?.done ?? kind === 'done') : Boolean(input.done),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  }
}

/**
 * Every entry of one day, grouped by kind and ordered as typed.
 * @param {object} table - the `entries` table.
 * @param {string} date - `YYYY-MM-DD`.
 * @returns {{ done: Array<object>, doing: Array<object>, note: Array<object> }}
 */
export function entriesOf(table, date) {
  const groups = { done: [], doing: [], note: [] }
  for (const [key, record] of table.entries()) {
    if (!key.startsWith(`${date}#`)) continue
    const bucket = groups[record.kind]
    if (bucket !== undefined) bucket.push(record)
  }
  for (const list of Object.values(groups)) list.sort((a, b) => a.createdAt - b.createdAt)
  return groups
}

/**
 * Whether a day has any hand-written entry at all.
 * @param {{ done: Array<object>, doing: Array<object>, note: Array<object> }} groups - grouped entries.
 * @returns {boolean}
 */
export function hasEntries(groups) {
  return groups.done.length > 0 || groups.doing.length > 0 || groups.note.length > 0
}
