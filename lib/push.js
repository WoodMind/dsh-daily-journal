/**
 * Outbound delivery of a finished report.
 *
 * Webhook, WeCom and Feishu all accept one JSON POST; only the body shape and
 * the response convention differ. A push failure is recorded on the report, not
 * thrown: a delivery problem must never lose the report itself.
 */

/** Per-request timeout for one push. */
const PUSH_TIMEOUT_MS = 10000

/**
 * Build the JSON body a target expects.
 * @param {'webhook' | 'wecom' | 'feishu'} kind - target flavour.
 * @param {object} report - the stored report record.
 * @returns {object}
 */
export function bodyFor(kind, report) {
  switch (kind) {
    case 'wecom':
      // WeCom's robot rejects a markdown payload longer than 4096 bytes.
      return {
        msgtype: 'markdown',
        markdown: { content: truncate(report.markdown, 4000) },
      }
    case 'feishu':
      return {
        msg_type: 'text',
        content: { text: truncate(report.markdown, 20000) },
      }
    default:
      return {
        date: report.date,
        markdown: report.markdown,
        stats: report.stats,
        url: report.url ?? '',
      }
  }
}

/** Clip a string to a byte-safe length. */
function truncate(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 20)}\n\n……(已截断)`
}

/**
 * Whether a response body reports failure even at HTTP 200.
 * @param {'webhook' | 'wecom' | 'feishu'} kind - target flavour.
 * @param {string} text - response body.
 * @returns {string | undefined} the failure message, or undefined when accepted.
 */
function refusalOf(kind, text) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object') return undefined
  if (kind === 'wecom' && typeof parsed.errcode === 'number' && parsed.errcode !== 0) {
    return `wecom errcode ${parsed.errcode}: ${parsed.errmsg ?? ''}`
  }
  if (kind === 'feishu') {
    const code = parsed.code ?? parsed.StatusCode
    if (typeof code === 'number' && code !== 0) return `feishu code ${code}: ${parsed.msg ?? ''}`
  }
  if (typeof parsed.ok === 'boolean' && !parsed.ok) return `target rejected the report`
  return undefined
}

/**
 * Deliver one report to one target.
 * @param {{ kind: 'webhook' | 'wecom' | 'feishu', url: string, token?: string }} target - destination.
 * @param {object} report - the stored report record.
 * @param {AbortSignal} [signal] - cancellation.
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function pushTo(target, report, signal) {
  const url = typeof target.url === 'string' ? target.url.trim() : ''
  if (url.length === 0) return { ok: false, error: 'target url is empty' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('push timed out')), PUSH_TIMEOUT_MS)
  const onAbort = () => controller.abort(signal.reason)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(bodyFor(target.kind, report)),
      signal: controller.signal,
    })
    const text = await response.text().catch(() => '')
    if (!response.ok) return { ok: false, error: `HTTP ${response.status} ${response.statusText}`.trim() }
    const refusal = refusalOf(target.kind, text)
    return refusal === undefined ? { ok: true } : { ok: false, error: refusal }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
