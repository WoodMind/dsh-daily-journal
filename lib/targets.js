import { CATEGORIES, normaliseCategories } from './categories.js'

/**
 * Push destinations, as stored records.
 *
 * A destination is data, not configuration: the address changes far more often
 * than a restart, and a webhook URL is a secret that belongs in the plugin's own
 * store rather than in a file the profile rewrites. The record shape is
 * deliberately flat so the sidebar can edit it field by field.
 */

/** The target flavours this plugin speaks. */
export const PUSH_KINDS = ['webhook', 'wecom', 'feishu']

/** Short, collision-resistant id for a new destination. */
function newId() {
  return `t-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Validate and normalise one destination.
 * @param {object} input - `{ id?, kind?, url, token?, label?, enabled?, categories? }`.
 * @param {object} [previous] - the stored record being edited, if any.
 * @param {unknown} [keys] - the keys the current category list allows.
 * @returns {object} a record ready to store.
 * @throws when the kind is unknown or the URL is unusable.
 */
export function normaliseTarget(input, previous, keys = CATEGORIES) {
  const kind = String(input?.kind ?? previous?.kind ?? 'webhook')
  if (!PUSH_KINDS.includes(kind)) {
    throw new Error(`unknown push kind "${kind}"; expected one of ${PUSH_KINDS.join(', ')}`)
  }
  const url = String(input?.url ?? previous?.url ?? '').trim()
  if (url.length === 0) throw new Error('push url is empty')
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`push url "${url}" is not a valid URL`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`push url "${url}" must be http or https`)
  }
  const now = Date.now()
  return {
    id: previous?.id ?? input?.id ?? newId(),
    kind,
    url,
    token: String(input?.token ?? previous?.token ?? ''),
    label: cleanLabel(input?.label ?? previous?.label),
    enabled: input?.enabled === undefined ? (previous?.enabled ?? true) : Boolean(input.enabled),
    // An empty list means "the whole report"; a non-empty list scopes what
    // this destination receives. The keys are validated against the current
    // category list so a removed category can never linger on a target.
    categories: normaliseCategories(input?.categories ?? input?.category ?? previous?.categories ?? previous?.category ?? [], keys),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  }
}

/**
 * A label is shown verbatim, so it must never carry the address.
 *
 * Most robot webhooks put their token in the path, which means a label copied
 * from the URL would leak the secret into every panel render. Anything that
 * looks like an address is therefore dropped and the host is used instead.
 * @param {unknown} value - the proposed label.
 * @returns {string} a label safe to display.
 */
function cleanLabel(value) {
  if (typeof value !== 'string') return ''
  const label = value.trim()
  if (label.length === 0) return ''
  if (label.includes('//') || /^[\w.-]+\.[a-z]{2,}\//i.test(label)) return ''
  return label
}

/**
 * The label to show for a destination: its own label, else the host it posts to.
 * @param {object} target - a stored destination.
 * @returns {string}
 */
export function labelOf(target) {
  if (typeof target.label === 'string' && target.label.length > 0) return target.label
  try {
    return new URL(target.url).host
  } catch {
    return target.kind
  }
}

/**
 * Whether a destination may be shown to a client.
 *
 * The token is part of the URL for most robot webhooks, so a listing that
 * carried it would leak the secret into every panel render and log. Only the
 * last path segment is kept, enough for a person to tell two hooks apart.
 * @param {object} target - a stored destination.
 * @returns {object} a redacted copy.
 */
export function redactTarget(target) {
  let tail = ''
  try {
    const parsed = new URL(target.url)
    tail = parsed.pathname.split('/').filter(Boolean).pop() ?? ''
  } catch {
    tail = ''
  }
  return {
    id: target.id,
    kind: target.kind,
    label: labelOf(target),
    enabled: target.enabled !== false,
    categories: Array.isArray(target.categories) ? [...target.categories] : [],
    token: target.token.length > 0 ? '••••' : '',
    url: tail.length > 0 ? `…/${tail.length > 6 ? `${tail.slice(0, 3)}…${tail.slice(-3)}` : tail}` : '…',
    createdAt: target.createdAt ?? 0,
    updatedAt: target.updatedAt ?? 0,
  }
}
