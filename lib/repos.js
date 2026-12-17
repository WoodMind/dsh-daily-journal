/**
 * Directories the report reads git history from.
 *
 * A day's commits are worth having, but the sessions' working directories are
 * only a guess at where they live: a person works in a repo for weeks without
 * starting a session inside it, and a session's cwd is often a scratch folder
 * several levels above the repository. So the list is explicit data the person
 * maintains, and the collector unions it with whatever the sessions name.
 *
 * A stored path is validated by asking git about it, never by looking at the
 * filesystem: the Host may be sandboxed away from the directory, and git is
 * the only thing that actually knows whether a path is a work tree.
 */
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { CATEGORIES, normaliseCategories } from './categories.js'

/** Short, collision-resistant id for a new directory. */
function newId() {
  return `r-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Expand `~` and make a path absolute against the home directory.
 *
 * The panel's input is typed by a person, and `~/code/app` is the form they
 * write; `resolve` alone would turn it into `<cwd>/~/code/app`.
 * @param {unknown} value - the typed path.
 * @returns {string} an absolute path, or an empty string when none was given.
 */
export function expandPath(value) {
  const raw = String(value ?? '').trim()
  if (raw.length === 0) return ''
  if (raw === '~') return homedir()
  if (raw.startsWith('~/')) return resolve(homedir(), raw.slice(2))
  return isAbsolute(raw) ? resolve(raw) : resolve(homedir(), raw)
}

/**
 * Validate and normalise one directory record.
 * @param {object} input - `{ id?, path, label?, enabled?, categories? }`.
 * @param {object} [previous] - the stored record being edited, if any.
 * @param {unknown} [keys] - the keys the current category list allows.
 * @returns {object} a record ready to store.
 * @throws when no path was given.
 */
export function normaliseRepo(input, previous, keys = CATEGORIES) {
  const path = expandPath(input?.path ?? previous?.path)
  if (path.length === 0) throw new Error('repository path is empty')
  const now = Date.now()
  const label = String(input?.label ?? previous?.label ?? '').trim()
  return {
    id: previous?.id ?? input?.id ?? newId(),
    path,
    // A label is display text only; the path stays the identity of the record.
    label: label.length > 0 ? label : '',
    enabled: input?.enabled === undefined ? (previous?.enabled ?? true) : Boolean(input.enabled),
    // A list, not one value: a directory may belong to several life areas at
    // once. An empty list is not an error — it means "guess from the path".
    categories: normaliseCategories(input?.categories ?? input?.category ?? previous?.categories ?? previous?.category ?? [], keys),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  }
}

/**
 * The enabled directories, newest-edited last.
 * @param {object} table - the `repos` table.
 * @returns {Array<object>}
 */
export function enabledRepos(table) {
  return [...table.entries()]
    .map(([, record]) => record)
    .filter((record) => record.enabled !== false && typeof record.path === 'string' && record.path.length > 0)
    .sort((a, b) => a.createdAt - b.createdAt)
}

/**
 * The label to show for a directory: its own label, else the last path segment.
 * @param {object} repo - a stored directory.
 * @returns {string}
 */
export function repoLabel(repo) {
  if (typeof repo.label === 'string' && repo.label.length > 0) return repo.label
  const parts = String(repo.path).split(/[\\/]/).filter(Boolean)
  return parts.at(-1) ?? String(repo.path)
}
