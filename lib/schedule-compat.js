/**
 * Schedule service compatibility across DSH generations.
 *
 * DSH 0.2.x lists tasks with `catalog()` and removes them with
 * `delete({ sessionId, id })`; 0.3.x/0.4.x keep `catalog()` but remove with
 * `edit({ id, action: 'delete' })`.  Their `list()` shapes also differ
 * (array of tasks vs `{ items, ... }`).  Keep the adaptation in one small
 * unit-tested place so startup cleanup never silently skips old hosts.
 */

function taskList(value) {
  if (Array.isArray(value)) return value
  return Array.isArray(value?.items) ? value.items : []
}

/** List every scheduled task, whichever API the host exposes. */
export async function listSchedules(service) {
  if (typeof service?.catalog === 'function') return taskList(await service.catalog())
  if (typeof service?.list === 'function') return taskList(await service.list({ limit: 200 }))
  return []
}

/** Delete one scheduled task using the host's available mutation. */
export async function deleteSchedule(service, task) {
  if (typeof service?.edit === 'function') return service.edit({ id: task.id, action: 'delete' })
  if (typeof service?.delete === 'function') return service.delete({ sessionId: task.sessionId, id: task.id })
  throw new Error('schedule service exposes neither edit() nor delete()')
}

/**
 * Remove every task carrying the legacy title.  Failures are reported through
 * `onError` and never reject, so a host-side cleanup can never block startup.
 */
export async function cleanupLegacySchedules(
  service,
  legacyTitle,
  { shouldStop = () => false, onRemoved = () => {}, onError = () => {} } = {},
) {
  let tasks
  try {
    tasks = await listSchedules(service)
  } catch (error) {
    onError(error)
    return 0
  }
  let removed = 0
  for (const task of tasks) {
    if (shouldStop()) break
    if (!task || task.title !== legacyTitle) continue
    try {
      await deleteSchedule(service, task)
      removed += 1
      onRemoved(task)
    } catch (error) {
      onError(error)
    }
  }
  return removed
}
