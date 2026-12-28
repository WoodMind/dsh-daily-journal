/**
 * Test-only harness: loads a scratch copy of the real plugin so the suite can
 * exercise `apply()` and its Web API without ever resolving the user's real
 * `~/.dsh` profile or storage. Every caller creates its own temp directory and
 * removes it on exit.
 *
 * The copy only adds the two bare imports index.js needs under plain node:
 * `@deepseek-ai/schemastery` (symlinked from the installed desktop profile)
 * and a tiny `@deepseek-ai/dsh-tools` stub (defineTool returns its options).
 */
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Resolved when this module is first evaluated, before a test overrides HOME.
const REAL_HOME = homedir()
const PLUGIN_SRC = fileURLToPath(new URL('../..', import.meta.url))
const PROFILE = join(REAL_HOME, '.dsh/profiles/desktop/node_modules')

/**
 * Copy the plugin into `<scratch>/<name>` and make its two bare imports
 * resolvable. Returns the copy's directory.
 */
export function installPluginCopy(scratch, name = 'plugin') {
  const pluginDir = join(scratch, name)
  cpSync(PLUGIN_SRC, pluginDir, {
    recursive: true,
    filter: (src) => !src.includes('/node_modules/') && !src.includes('/.git/') && !src.includes('/.github/'),
  })
  const scope = join(pluginDir, 'node_modules', '@deepseek-ai')
  mkdirSync(scope, { recursive: true })
  symlinkSync(join(PROFILE, '@deepseek-ai/schemastery'), join(scope, 'schemastery'))
  const stub = join(scope, 'dsh-tools')
  mkdirSync(stub, { recursive: true })
  writeFileSync(join(stub, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', exports: { '.': './index.js' } }))
  writeFileSync(join(stub, 'index.js'), 'export function defineTool(options) { return options }\n')
  return pluginDir
}

/** Import a module from inside the scratch plugin copy. */
export function importFromCopy(pluginDir, relativePath) {
  return import(pathToFileURL(join(pluginDir, relativePath)).href)
}

/**
 * A `configEditor` stand-in matching the contract the plugin uses:
 * `edit(entry, change)` where `change(previousConfig)` returns the next config.
 * `editor.fail` makes the next edits reject, to pin save-failure rollback.
 */
export function createEditor(initial = {}) {
  const editor = {
    config: { calendarName: 'DSH 日报', exportDir: 'Downloads', calendarEnabled: false, pushEnabled: false, scheduleEnabled: false, dataDir: '', ...initial },
    calls: [],
    fail: null,
    async edit(entry, change) {
      editor.calls.push({ entry, change })
      if (editor.fail) throw new Error(editor.fail)
      const previous = { ...editor.config }
      const next = await change(previous)
      editor.config = next
      return next
    },
  }
  return editor
}

/** A subprocess stub; `resolveExecutable`/`spawn` delegates can be swapped per scenario. */
export function createSubprocess({ resolveExecutable, spawn } = {}) {
  const calls = []
  return {
    calls,
    resolveExecutable: resolveExecutable ?? (async (name) => (name === 'osascript' ? '/usr/bin/osascript' : null)),
    spawn: spawn ?? ((request) => {
      calls.push(request.argv ?? [])
      const stream = (text) => ({ readFrom: () => ({ text, nextOffset: text.length, lossy: false }) })
      return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: { stdout: stream(''), stderr: stream('') } }
    }),
  }
}

/**
 * Minimal Cordis-like host: effects, provide/get, and the three inject
 * channels the plugin uses at apply time. `storageDomain.open` throws so any
 * silent fallback to the legacy JSON backend fails loudly.
 */
export function createHost({ configEditor, subprocess, extraServices = {}, fiberEntry } = {}) {
  const services = new Map()
  const disposers = []
  const routes = []
  const logs = { warn: [], info: [], error: [] }
  const logger = {
    warn: (...args) => logs.warn.push(args.map(String).join(' ')),
    info: (...args) => logs.info.push(args.map(String).join(' ')),
    error: (...args) => logs.error.push(args.map(String).join(' ')),
  }
  const fiber = { entry: fiberEntry ?? { id: 'daily-report-entry', name: 'daily-report' } }
  const make = (extra = {}) => ({
    ...extra,
    logger,
    fiber,
    storageDomain: {
      async open() {
        throw new Error('unexpected legacy JSON storageDomain.open')
      },
    },
    sessionQuery: {
      async listSessions() {
        return []
      },
      async readTitleSnapshots(ids) {
        return ids.map((id) => ({ status: 'fulfilled', value: { title: id } }))
      },
      async readSession() {
        return { events: [] }
      },
    },
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') disposers.push(disposer)
      return () => {}
    },
    provide(name, value) {
      services.set(name, value)
    },
    get(name) {
      if (name in extra) return extra[name]
      if (services.has(name)) return services.get(name)
      if (name === 'configEditor') return configEditor
      if (name === 'subprocess') return subprocess
      return undefined
    },
    inject(deps, cb) {
      const channel = {}
      if (deps.includes('webServer')) {
        channel.webServer = {
          register(route) {
            routes.push(route)
            return () => {}
          },
        }
      }
      if (deps.includes('tools')) channel.tools = { register() { return () => {} } }
      if (deps.includes('commands')) channel.commands = { register() { return () => {} } }
      if (deps.includes('schedule')) {
        channel.schedule = { async list() { return { items: [] } }, async create(request) { return { record: request } }, async edit() { return {} } }
      }
      if (deps.includes('connection')) channel.connection = { requestRejection: () => undefined }
      return cb(make(channel))
    },
  })
  const ctx = make(extraServices)
  return {
    ctx,
    logger,
    logs,
    routes,
    get service() {
      return services.get('dailyReport')
    },
    /** Run every registered effect disposer (closes the store, clears timers). */
    async dispose() {
      for (const dispose of disposers.splice(0).reverse()) {
        try {
          await dispose()
        } catch {
          /* already closed */
        }
      }
    },
  }
}

/** Mount the real plugin against a fresh host with deterministic defaults. */
export async function mountPlugin(plugin, { config = {}, host = {} } = {}) {
  const instance = createHost(host)
  const resolved = plugin.Config({
    scheduleEnabled: false,
    calendarEnabled: false,
    pushEnabled: false,
    ...config,
  })
  await plugin.apply(instance.ctx, resolved)
  return instance
}

/**
 * A fake HTTP request/response pair against the registered `/daily-report/api`
 * route, mirroring the shape the existing export tests use.
 */
export function createApi(routes) {
  const route = routes.find((item) => String(item.path).includes('daily-report')) ?? routes[0]
  if (route === undefined) throw new Error('daily-report route was not registered')
  return async function api(method, path, body, options = {}) {
    const out = { status: 0, headers: {}, text: '' }
    const headers = { 'content-type': 'application/json', ...(options.headers ?? {}) }
    if (options.contentType === null) delete headers['content-type']
    const raw = options.rawBody ?? (body === undefined ? undefined : JSON.stringify(body))
    const init = { method, url: `/daily-report/api/${path}`, headers }
    if (raw !== undefined) {
      init[Symbol.asyncIterator] = async function* () {
        yield Buffer.from(raw)
      }
    }
    await route.handler(init, {
      writeHead(status, responseHeaders) {
        out.status = status
        out.headers = responseHeaders ?? {}
      },
      end(chunk) {
        out.text += chunk === undefined ? '' : String(chunk)
      },
    })
    try {
      out.json = JSON.parse(out.text)
    } catch {
      out.json = undefined
    }
    return out
  }
}
