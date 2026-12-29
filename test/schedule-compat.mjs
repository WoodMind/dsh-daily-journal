/**
 * Cross-generation schedule cleanup contract.
 *
 * DSH 0.2.x: catalog() -> array, delete({sessionId,id}); no edit().
 * DSH 0.3/0.4: catalog() -> array, edit({id,action:'delete'}); no delete().
 * Also covers hosts without catalog() and with list() shape variants.
 */
import { cleanupLegacySchedules, deleteSchedule } from '../lib/schedule-compat.js'

const TITLE = 'DSH 日报'
let checks = 0
let failures = 0
function check(name, condition, detail = '') {
  checks += 1
  if (condition) {
    console.log(`  ok   ${name}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
}

const legacy = { id: 'old', sessionId: 'session-1', title: TITLE, status: 'active' }
const other = { id: 'keep', sessionId: 'session-2', title: '另一个任务', status: 'active' }

{
  const removed = []
  const errors = []
  const notices = []
  const service = {
    catalog: async () => [legacy, other],
    delete: async (request) => removed.push(request),
  }
  const count = await cleanupLegacySchedules(service, TITLE, {
    onRemoved: (task) => notices.push(task.id),
    onError: (error) => errors.push(error),
  })
  check('0.2.x: catalog()+delete removes only the legacy task', count === 1 && removed.length === 1 &&
    removed[0].id === 'old' && removed[0].sessionId === 'session-1', JSON.stringify({ removed, errors: errors.map(String) }))
  check('0.2.x: removal notice fires once', notices.join(',') === 'old' && errors.length === 0, JSON.stringify(notices))
}

{
  const edited = []
  const errors = []
  const service = {
    catalog: async () => [legacy, other],
    edit: async (request) => edited.push(request),
  }
  const count = await cleanupLegacySchedules(service, TITLE, { onError: (error) => errors.push(error) })
  check('0.3+/0.4: catalog()+edit removes only the legacy task', count === 1 && edited.length === 1 &&
    edited[0].id === 'old' && edited[0].action === 'delete' && errors.length === 0,
  JSON.stringify({ edited, errors: errors.map(String) }))
}

{
  const removed = []
  let listed = null
  const service = {
    list: async (request) => {
      listed = request
      return { items: [legacy, other], shown: 2, total: 2, limit: 200, offset: 0 }
    },
    edit: async (request) => removed.push(request),
  }
  const count = await cleanupLegacySchedules(service, TITLE)
  check('fallback: list({items})+edit works without catalog()', count === 1 && listed?.limit === 200 &&
    removed.length === 1 && removed[0].id === 'old', JSON.stringify({ listed, removed }))
}

{
  const removed = []
  const service = {
    list: async () => [legacy],
    delete: async (request) => removed.push(request),
  }
  const count = await cleanupLegacySchedules(service, TITLE)
  check('fallback: array-shaped list()+delete works without catalog()', count === 1 && removed.length === 1 &&
    removed[0].sessionId === 'session-1', JSON.stringify(removed))
}

{
  const errors = []
  const removed = []
  const service = {
    catalog: async () => [
      { id: 'bad', sessionId: 'session-3', title: TITLE },
      legacy,
    ],
    delete: async (request) => {
      if (request.id === 'bad') throw new Error('locked')
      removed.push(request)
    },
  }
  const count = await cleanupLegacySchedules(service, TITLE, { onError: (error) => errors.push(error) })
  check('a failed deletion is reported without aborting later tasks', count === 1 && removed.length === 1 &&
    errors.length === 1 && errors[0].message === 'locked', JSON.stringify({ removed, errors: errors.map(String) }))
}

{
  const errors = []
  const count = await cleanupLegacySchedules({}, TITLE, { onError: (error) => errors.push(error) })
  check('a service without schedule methods is a harmless no-op', count === 0 && errors.length === 0)
  let failed = false
  try {
    await deleteSchedule({ list: async () => [] }, legacy)
  } catch (error) {
    failed = /neither edit\(\) nor delete\(\)/.test(error.message)
  }
  check('deleteSchedule rejects when neither mutation exists', failed)
}

{
  const service = { catalog: async () => { throw new Error('catalog down') } }
  const errors = []
  const count = await cleanupLegacySchedules(service, TITLE, { onError: (error) => errors.push(error) })
  check('a failing catalog() is caught and reported', count === 0 && errors.length === 1 && errors[0].message === 'catalog down')
}

if (failures) {
  console.error(`\n${failures} of ${checks} schedule compatibility checks failed`)
  process.exit(1)
}
console.log(`\n${checks} schedule compatibility checks passed`)
