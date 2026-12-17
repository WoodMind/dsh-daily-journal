/**
 * Independent QA acceptance for 0.4.3 (QR-first Tencent Meeting authorization).
 *
 * This file mounts the shipped client in a tiny vm and inspects the real QR
 * <svg> React element.  It deliberately does not reuse the client's QR
 * encoder or e-ui's QR tests: the SVG geometry is parsed back into a module
 * matrix by this file, drawn to a fresh PNG, and decoded with macOS Apple
 * Vision.  The actual SVG is also rasterized with headless Chrome and decoded
 * separately.  Both payloads must be strictly equal to the authorization URL.
 *
 * It also exercises the sidebar-opener boundaries, external-link fallback,
 * cancellation / repeated login, and checks the host login manager never
 * spawns a system browser process.  Nothing here touches real tmeet, real
 * browser tabs, the network, the user's store, or reports.
 * Run with: node test/tmeet-qr.mjs
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { deflateSync } from 'node:zlib'
import vm from 'node:vm'

import { createTmeetLogin } from '../lib/tmeet-login.js'

const HERE = fileURLToPath(new URL('..', import.meta.url))
const SOURCE = readFileSync(join(HERE, 'client.js'), 'utf8')
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SWIFT = '/usr/bin/swift'
const SCRATCH = mkdtempSync(join(tmpdir(), 'tmeet-qr-qa-'))
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))

const AUTH_SHORT = 'https://meeting.tencent.com/authorize?code=QA_043_SHORT_7a2c&state=scan'
const AUTH_REFRESH = 'https://meeting.tencent.com/authorize?code=QA_043_REFRESH-9d1e&state=scan&sig=AbCdEf0123456789'
const AUTH_LONG = 'https://meeting.tencent.com/authorize?code=QA_043_LONG&state='
  + 'longState0123456789ABCDEF'.repeat(4)
  + '&redirect_uri=' + encodeURIComponent('https://meeting.tencent.com/auth/callback?from=desktop&lang=zh-CN')
  + '&nonce=' + 'N0nce_0123456789-abcdef'.repeat(2)
const AUTH_HUGE = 'https://meeting.tencent.com/authorize?code=' + 'X'.repeat(3000)

const IDLE = { state: 'idle', url: null, code: null, error: null }
const DONE = { state: 'done', url: null, code: null, error: null }
const CANCELLED = { state: 'cancelled', url: null, code: null, error: null }
const PENDING = (url = AUTH_SHORT) => ({ state: 'pending', url, code: null, error: null })
const LOGGED_OUT = { ok: false, code: 'not-logged-in', error: '', at: Date.now() }
const LAST_OK = { ok: true, code: 'ok', error: '', at: Date.now(), count: 2 }
const TXT = {
  pending: '用手机扫一扫下面的二维码，在手机上完成授权。',
  qrNote: '二维码在本机生成，不上传、不写入磁盘或日志。',
  qrLabel: '腾讯会议授权二维码',
  qrFailed: '二维码生成失败，请改用浏览器打开授权页。',
  manual: '在右侧浏览器中打开授权页',
  openFailed: '无法在面板内打开授权页',
  waiting: '正在获取授权链接…',
  cancel: '取消登录',
  signIn: '登录腾讯会议',
  again: '重新登录',
  logout: '取消授权',
  hint: '会清除本机 tmeet 的登录凭证，不会撤销腾讯会议账号侧的授权。',
}

let checks = 0
let failures = 0
let scenarioErrors = 0
const show = (v) => {
  let s
  try { s = JSON.stringify(v) } catch { s = String(v) }
  return s === undefined ? 'undefined' : s.length > 700 ? `${s.slice(0, 700)}…` : s
}
function check(label, actual, expected) {
  checks += 1
  if (isDeepStrictEqual(actual, expected)) { console.log(`ok   ${label}`); return }
  failures += 1
  console.log(`FAIL ${label}\n     actual:   ${show(actual)}\n     expected: ${show(expected)}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(predicate, label, timeout = 3000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    try { const value = await predicate(); if (value) return value } catch { /* keep waiting */ }
    await sleep(5)
  }
  throw new Error(`timed out waiting for ${label}`)
}
async function scenario(name, fn) {
  try { await fn() } catch (error) {
    scenarioErrors += 1; failures += 1
    console.log(`FAIL [${name}] threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
}

// ---------------------------------------------------------------- QR checks ---

function fnv1a(text) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

const childElements = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (Array.isArray(node)) return node.flatMap(childElements)
  if (typeof node === 'object') return [node]
  return []
}

/** Recover an N x N matrix from the SVG path geometry, independent of QrCode. */
function inspectQr(svg) {
  const errors = []
  const result = { errors, matrix: null, n: 0, hash: '', modules: '' }
  if (!svg || svg.type !== 'svg') { errors.push('not an svg element'); return result }
  const p = svg.props ?? {}
  result.hash = p['data-qr-url-hash']
  result.modules = p['data-qr-modules']
  const n = Number(p['data-qr-modules'])
  if (!Number.isInteger(n) || n < 21 || n > 177 || (n - 17) % 4 !== 0) errors.push(`invalid module count ${show(p['data-qr-modules'])}`)
  else result.n = n
  const total = n + 8
  if (p.viewBox !== `0 0 ${total} ${total}`) errors.push(`viewBox ${show(p.viewBox)}, expected "0 0 ${total} ${total}"`)
  if (p.width !== 176 || p.height !== 176) errors.push('svg is not 176x176')
  if (p.role !== 'img' || p['aria-label'] !== TXT.qrLabel) errors.push('svg img role / aria-label mismatch')
  if (!/^[0-9a-f]{8}$/.test(String(p['data-qr-url-hash'] ?? ''))) errors.push('svg URL hash is not 8 lowercase hex')
  const kids = childElements(svg.children)
  const rects = kids.filter((k) => k.type === 'rect')
  const paths = kids.filter((k) => k.type === 'path')
  if (rects.length !== 1 || paths.length !== 1 || kids.length !== 2) errors.push(`expected exactly rect+path, got ${rects.length} rect / ${paths.length} path / ${kids.length} nodes`)
  const rect = rects[0]?.props ?? {}
  if (!(Number(rect.x) === 0 && Number(rect.y) === 0 && Number(rect.width) === total && Number(rect.height) === total && rect.fill === '#ffffff')) errors.push('background rect is not a full white quiet-zone square')
  const path = paths[0]?.props ?? {}
  if (path.fill !== '#000000') errors.push('module path is not black')
  const d = String(path.d ?? '')
  const re = /M(\d+) (\d+)h(\d+)v1h-(\d+)z/g
  const matrix = Array.from({ length: n }, () => Array(n).fill(false))
  let count = 0
  let m
  while ((m = re.exec(d)) !== null) {
    count += 1
    const x = Number(m[1]); const y = Number(m[2]); const run = Number(m[3]); const close = Number(m[4])
    if (close !== run) { errors.push(`run close mismatch at ${x},${y}`); continue }
    if (x < 4 || y < 4 || run < 1 || x + run > n + 4 || y >= n + 4) { errors.push(`dark run outside matrix at ${x},${y} length ${run}`); continue }
    for (let i = 0; i < run; i += 1) {
      const px = x - 4 + i; const py = y - 4
      if (!Number.isInteger(px) || px < 0 || px >= n || !Number.isInteger(py) || py < 0) { errors.push('non-integer/out-of-bounds dark module'); continue }
      if (matrix[py][px]) errors.push(`overlapping dark run at ${px},${py}`)
      matrix[py][px] = true
    }
  }
  if (d.replace(re, '') !== '') errors.push('path d contains commands outside the expected absolute run grammar')
  if (count === 0) errors.push('path has no dark runs')
  result.matrix = matrix
  if (!errors.length) {
    let dark = 0
    for (const row of matrix) for (const cell of row) if (cell) dark += 1
    const ratio = dark / (n * n)
    if (ratio < 0.2 || ratio > 0.7) errors.push(`implausible dark ratio ${ratio.toFixed(3)}`)
    const at = (x, y) => matrix[y][x] === true
    for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      for (let dy = 0; dy < 7; dy += 1) {
        for (let dx = 0; dx < 7; dx += 1) {
          const want = dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4)
          if (at(ox + dx, oy + dy) !== want) errors.push(`finder pattern mismatch at origin ${ox},${oy}`)
        }
      }
    }
    // Standard QR timing patterns: row 6 and column 6 alternate, dark on even
    // coordinates, from module 8 up to the last module before the separators.
    for (let i = 8; i <= n - 9; i += 1) {
      if (at(i, 6) !== (i % 2 === 0)) errors.push(`horizontal timing mismatch at ${i},6`)
      if (at(6, i) !== (i % 2 === 0)) errors.push(`vertical timing mismatch at 6,${i}`)
    }
  }
  return result
}

function matrixFingerprint(matrix) {
  if (!Array.isArray(matrix)) return ''
  return matrix.map((row) => row.map((v) => (v ? '1' : '0')).join('')).join('\n')
}

function serializeSvg(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (Array.isArray(node)) return node.map(serializeSvg).join('')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const attrs = []
  for (const [key, value] of Object.entries(node.props ?? {})) {
    if (key === 'key' || key === 'children' || key === 'ref' || key === 'dangerouslySetInnerHTML') continue
    if (/^on[A-Z]/.test(key) || typeof value === 'function' || value === null || value === undefined || value === false) continue
    if (typeof value === 'object') continue
    attrs.push(` ${key === 'className' ? 'class' : key}="${esc(value)}"`)
  }
  const tag = node.type
  return `<${tag}${attrs.join('')}>${serializeSvg(node.children)}</${tag}>`
}

// -------------------------------------------------------- decode job batch ---

const decodeJobs = []
let matrixPngSeq = 0
let svgPngSeq = 0

function verifyQr(label, svg, expected, { screenshot = false } = {}) {
  const info = inspectQr(svg)
  check(`${label}: geometry parses to a structurally valid QR matrix`, info.errors, [])
  check(`${label}: data-qr-url-hash equals independent FNV-1a(url)`, info.hash, fnv1a(expected))
  check(`${label}: SVG markup never embeds the URL plaintext`, serializeSvg(svg).includes(expected), false)
  if (info.matrix) {
    const file = `matrix-${++matrixPngSeq}.png`
    writeFileSync(join(SCRATCH, file), matrixPng(info.matrix, 10, 4))
    decodeJobs.push({ kind: 'matrix', label, expected, file })
  }
  if (screenshot) {
    const file = `svg-${++svgPngSeq}.png`
    decodeJobs.push({ kind: 'svg', label, expected, file, svg: serializeSvg(svg) })
  }
  return info
}

function crcTable() {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
}
const CRC_TABLE = crcTable()
function crc32(buffer) {
  let c = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0)
  const name = Buffer.from(type, 'ascii')
  const body = Buffer.concat([name, data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}
function matrixPng(matrix, scale, quiet) {
  const n = matrix.length
  const dim = (n + quiet * 2) * scale
  const raw = Buffer.alloc((dim + 1) * dim)
  for (let y = 0; y < dim; y += 1) {
    const rowStart = y * (dim + 1)
    raw[rowStart] = 0 // PNG filter: None
    const my = Math.floor(y / scale) - quiet
    for (let x = 0; x < dim; x += 1) {
      const mx = Math.floor(x / scale) - quiet
      const dark = my >= 0 && my < n && mx >= 0 && mx < n && matrix[my][mx]
      raw[rowStart + 1 + x] = dark ? 0 : 255
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(dim, 0); ihdr.writeUInt32BE(dim, 4)
  ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))])
}

const SWIFT_SOURCE = [
  'import Foundation',
  'import AppKit',
  'import Vision',
  '',
  'var result: [[String: Any]] = []',
  'for path in CommandLine.arguments.dropFirst() {',
  '    let url = URL(fileURLWithPath: path)',
  '    var entry: [String: Any] = ["file": url.lastPathComponent]',
  '    guard let image = NSImage(contentsOf: url),',
  '          let tiff = image.tiffRepresentation,',
  '          let rep = NSBitmapImageRep(data: tiff),',
  '          let cg = rep.cgImage else {',
  '        entry["error"] = "image-load-failed"',
  '        result.append(entry)',
  '        continue',
  '    }',
  '    let request = VNDetectBarcodesRequest()',
  '    request.symbologies = [.qr]',
  '    let handler = VNImageRequestHandler(cgImage: cg, options: [:])',
  '    do {',
  '        try handler.perform([request])',
  '        let payloads: [String] = (request.results ?? []).compactMap { $0.payloadStringValue }',
  '        entry["count"] = payloads.count',
  '        entry["payloads"] = payloads',
  '    } catch {',
  '        entry["error"] = String(describing: error)',
  '    }',
  '    result.append(entry)',
  '}',
  'let json = try JSONSerialization.data(withJSONObject: result, options: [])',
  'if let text = String(data: json, encoding: .utf8) { print(text) }',
].join('\n')

function renderSvgWithChrome(job) {
  const htmlPath = join(SCRATCH, `${job.file}.html`)
  const profile = join(SCRATCH, `${job.file}.profile`)
  const html = [
    '<!doctype html><html><head><meta charset="utf-8"><style>',
    'html,body{margin:0;padding:0;background:#ffffff}',
    'svg{display:block;width:176px;height:176px}',
    '</style></head><body>',
    job.svg,
    '</body></html>',
  ].join('\n')
  writeFileSync(htmlPath, html)
  const out = join(SCRATCH, job.file)
  const result = spawnSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--force-device-scale-factor=2', '--window-size=176,176',
    `--user-data-dir=${profile}`, `--screenshot=${out}`, pathToFileURL(htmlPath).href,
  ], { encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024 })
  if (result.error) throw new Error(`Chrome spawn failed: ${result.error.message}`)
  if (!existsSync(out) || statSync(out).size < 300) {
    throw new Error(`Chrome produced no screenshot (status ${result.status}): ${String(result.stderr ?? '').split('\n').slice(-3).join(' | ')}`)
  }
}

function visionDecode(files) {
  const scriptPath = join(SCRATCH, 'vision-decode.swift')
  writeFileSync(scriptPath, SWIFT_SOURCE)
  const result = spawnSync(SWIFT, [scriptPath, ...files], { encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024 })
  if (result.error) throw new Error(`Swift spawn failed: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`Swift Vision exited ${result.status}: ${String(result.stderr ?? '').split('\n').slice(-6).join(' | ')}`)
  const line = String(result.stdout ?? '').trim().split('\n').filter(Boolean).pop()
  if (!line) throw new Error('Swift Vision printed no JSON')
  const parsed = JSON.parse(line)
  return new Map(parsed.map((entry) => [entry.file, entry]))
}

// ---------------------------------------------------------------- vm harness ---

const clone = (value) => JSON.parse(JSON.stringify(value))
const cls = (node) => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
const buttonList = (rows) => rows.filter((n) => n.type === 'button')
const button = (rows, label) => buttonList(rows).find((n) => textOf(n).trim() === label)
const byClass = (rows, name) => rows.find((n) => cls(n).includes(name))
const textOf = (node) => {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.text ?? '') + (node.children ?? []).map(textOf).join('')
}
const allText = (rows) => rows.map(textOf).join('')
const hasText = (rows, needle) => allText(rows).includes(needle)
const sleep4 = () => sleep(4)
const yesterdayKey = () => {
  const d = new Date(Date.now() - 86400000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

async function boot({
  tmeet = { enabled: true, last: { ...LOGGED_OUT } },
  login = { ...IDLE },
  startLogin = PENDING(),
  sidebarMode = 'async-ok',
} = {}) {
  const server = { tmeet: clone(tmeet), login: clone(login), startLogin: clone(startLogin), queue: [], failLoginGet: false, failTmeet: false }
  const calls = { gets: [], posts: [] }
  const counters = { windowOpens: 0, anchorClicks: 0, anchorQueries: 0, sidebarGets: 0 }
  const open = { mode: sidebarMode, calls: [] }
  const timers = new Map()
  let timerSeq = 0
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })
  const sidebarRight = {
    openTab(kind, payload) {
      open.calls.push({ kind, payload })
      if (open.mode === 'throw') throw new Error('RAW_OPEN_THROW_SECRET')
      if (open.mode === 'reject') return Promise.reject(new Error('RAW_OPEN_REJECT_SECRET'))
      if (open.mode === 'async-ok') return Promise.resolve(undefined)
      return undefined
    },
  }
  let loaded = null
  const sandbox = {
    window: {
      __ModuleLoader__: { load(spec) { loaded = spec } },
      open(...args) { counters.windowOpens += 1; return args.length >= 0 ? null : undefined },
    },
    document: {
      baseURI: 'dsh-app://app/',
      createElement: (tag) => ({
        tagName: String(tag).toUpperCase(), id: '', textContent: '', style: {},
        setAttribute() {}, appendChild() {}, remove() {},
        click() { counters.anchorClicks += 1 },
      }),
      getElementById: () => null,
      querySelector() { counters.anchorQueries += 1; return null },
      querySelectorAll() { counters.anchorQueries += 1; return [] },
      head: { appendChild: () => {} },
    },
    setTimeout: (fn, ms, ...args) => { timerSeq += 1; timers.set(timerSeq, { fn, ms, args }); return timerSeq },
    clearTimeout: (id) => { timers.delete(id) },
    fetch: async (url, init = {}) => {
      const full = String(url)
      const rest = full.slice(full.indexOf('daily-report/api/') + 'daily-report/api/'.length)
      const path = rest.split('?')[0]
      const method = String(init.method ?? 'GET').toUpperCase()
      if (method === 'POST') {
        let body = null
        try { body = JSON.parse(init.body) } catch { /* keep null */ }
        calls.posts.push({ path, body, headers: init.headers })
        if (path === 'tmeet-login') {
          if (body?.action === 'start') {
            if (server.tmeet.enabled !== true) return reply(400, { ok: false, code: 'disabled' })
            server.login = clone(server.startLogin)
            return reply(200, { ok: true, login: server.login })
          }
          if (body?.action === 'cancel') {
            server.login = clone(CANCELLED)
            return reply(200, { ok: true, login: server.login })
          }
          return reply(400, { ok: false, code: 'bad-action' })
        }
        if (path === 'tmeet') {
          server.tmeet = { ...server.tmeet, enabled: body?.enabled === true }
          return reply(200, { ok: true, tmeet: server.tmeet })
        }
        if (path === 'build') return reply(200, { ok: true, report: { date: yesterdayKey(), markdown: '## QA unchanged' } })
        return reply(200, { ok: true })
      }
      calls.gets.push(path)
      if (path === 'tmeet-login') {
        if (server.failLoginGet) return reply(500, { ok: false, error: 'RAW LOGIN GET SECRET' })
        if (server.queue.length > 0) server.login = clone(server.queue.shift())
        return reply(200, { ok: true, login: server.login })
      }
      if (path === 'tmeet') {
        if (server.failTmeet) return reply(500, { ok: false, error: 'RAW TMEET GET SECRET' })
        return reply(200, { ok: true, tmeet: server.tmeet })
      }
      if (path === 'list') return reply(200, { ok: true, reports: [{ date: yesterdayKey(), status: 'ready', updatedAt: Date.now(), stats: { sessions: 1, turns: 2, filesChanged: 0, commits: 0 } }] })
      if (path === 'get') return reply(200, { ok: true, report: { date: yesterdayKey(), updatedAt: Date.now(), stats: { sessions: 1, turns: 2, filesChanged: 0, commits: 0 }, pushes: [], markdown: '## QA report unchanged' } })
      if (path === 'entries') return reply(200, { ok: true, entries: [] })
      if (path === 'targets') return reply(200, { ok: true, targets: [] })
      if (path === 'repos') return reply(200, { ok: true, repos: [] })
      if (path === 'config') return reply(200, { ok: true, config: { scheduleEnabled: false, scheduleTime: '09:00' } })
      return reply(200, { ok: true })
    },
    console, URL, JSON, Date, String, Number, Array, Object, Set, Promise, Math, AbortController,
  }
  const tab = (() => {
    sandbox.globalThis = sandbox
    vm.createContext(sandbox)
    vm.runInContext(SOURCE, sandbox)
    return loaded
  })()
  sandbox.__qa = { loaded }
  if (!tab) throw new Error('QR QA: client.js did not register a module')
  const cells = []
  let cursor = 0
  let pendingEffects = []
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children }, children }),
    useState(initial) {
      const i = cursor++
      if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial
      return [cells[i], (next) => { cells[i] = typeof next === 'function' ? next(cells[i]) : next }]
    },
    useRef(initial) {
      const i = cursor++
      if (!(i in cells)) cells[i] = { current: typeof initial === 'function' ? initial() : initial }
      return cells[i]
    },
    useMemo(fn, deps) {
      const i = cursor++
      const previous = cells[i]
      if (previous && same(previous.deps, deps)) return previous.value
      const value = fn()
      cells[i] = { deps: Array.isArray(deps) ? deps.slice() : undefined, value }
      return value
    },
    useCallback(fn, deps) {
      const i = cursor++
      const previous = cells[i]
      if (previous && same(previous.deps, deps)) return previous.fn
      cells[i] = { deps: Array.isArray(deps) ? deps.slice() : undefined, fn }
      return fn
    },
    useEffect(fn, deps) {
      const i = cursor++
      const previous = cells[i]
      if (previous && same(previous.deps, deps)) return
      const cell = { deps: Array.isArray(deps) ? deps.slice() : undefined, cleanup: undefined }
      cells[i] = cell
      pendingEffects.push(() => {
        if (previous && typeof previous.cleanup === 'function') previous.cleanup()
        const result = fn()
        if (typeof result === 'function') cell.cleanup = result
      })
    },
  }
  const registered = []
  const ctx = {
    effect(fn) { return fn() },
    locale: { active: 'zh', register: () => () => {} },
    slots: {
      inject: (_name, cb) => cb(),
      register: (spec, component) => { registered.push({ spec, component }); return () => {} },
    },
    get: (name) => {
      if (name === 'sidebarRight') { counters.sidebarGets += 1; return open.mode !== 'missing' ? sidebarRight : undefined }
      return undefined
    },
    inject: (_deps, cb) => cb({ get: (name) => (name === 'sidebarRightTabs' ? { register: () => () => {} } : undefined) }),
  }
  sandbox.__qa.loaded.factory((name) => {
    if (name === 'react') return React
    throw new Error(`unexpected module: ${name}`)
  }).apply(ctx)
  const pane = registered.find((r) => r.spec.name === 'sidebar.right.pane.tab')
  if (!pane) throw new Error('QR QA: sidebar.right.pane.tab was not registered')
  const props = pane.spec.inject('qa-session')
  let rows = []
  const flatten = (node, out = []) => {
    if (node === null || node === undefined || typeof node === 'boolean') return out
    if (Array.isArray(node)) { for (const item of node) flatten(item, out); return out }
    if (typeof node === 'string' || typeof node === 'number') { out.push({ text: String(node) }); return out }
    if (typeof node.type === 'function') { flatten(node.type(node.props), out); return out }
    if (typeof node === 'object') {
      out.push(node)
      for (const child of node.children ?? []) flatten(child, out)
    }
    return out
  }
  const commit = () => {
    cursor = 0
    pendingEffects = []
    rows = flatten(pane.component(props))
    const queued = pendingEffects
    pendingEffects = []
    for (const run of queued) run()
  }
  const settle = async (rounds = 10) => {
    for (let i = 0; i < rounds; i += 1) { commit(); await sleep4() }
    commit()
    return rows
  }
  const clickTab = async (label) => {
    const node = buttonList(rows).find((n) => n.props?.role === 'tab' && textOf(n).trim().startsWith(label))
    if (!node) throw new Error(`QR QA: no tab ${label}`)
    node.props.onClick?.()
    rows = await settle(8)
    return rows
  }
  const openMeeting = async () => {
    rows = await settle(10)
    const settings = buttonList(rows).find((n) => n.props?.role === 'tab' && textOf(n).trim() === '设置')
    if (!settings) throw new Error('QR QA: settings tab missing')
    settings.props.onClick?.()
    rows = await settle(10)
    const meeting = buttonList(rows).find((n) => n.props?.role === 'tab' && textOf(n).trim().startsWith('会议'))
    if (!meeting) throw new Error('QR QA: meeting subtab missing')
    meeting.props.onClick?.()
    rows = await settle(12)
    return rows
  }
  const pollTimers = () => [...timers.entries()].filter(([, timer]) => timer.ms === 1000)
  const firePoll = async () => {
    const poll = pollTimers()
    if (poll.length !== 1) throw new Error(`QR QA: expected one 1s poll timer, got ${poll.length}`)
    const [id, timer] = poll[0]
    timers.delete(id)
    await timer.fn(...(timer.args ?? []))
    rows = await settle(10)
    return rows
  }
  const unmount = () => {
    for (const cell of cells) {
      if (cell && typeof cell.cleanup === 'function') { try { cell.cleanup() } catch { /* recorded by caller assertions elsewhere */ } }
    }
    timers.clear()
  }
  const loginPosts = () => calls.posts.filter((p) => p.path === 'tmeet-login')
  const qrNodes = () => rows.filter((n) => n.type === 'svg' && cls(n).includes('dsh-dr-qr') && cls(n).includes('dsh-dr-loginqr') && n.props?.['data-tmeet-qr'] === '1')
  const qr = () => qrNodes()[0]
  const link = () => rows.find((n) => n.type === 'a' && cls(n).includes('dsh-dr-loginlink'))
  return {
    server, calls, counters, open, timers, loginPosts, button: (label) => button(rows, label),
    allButtons: () => buttonList(rows), row: (name) => byClass(rows, name), link, qr, qrNodes,
    hasText: (needle) => hasText(rows, needle), text: () => allText(rows),
    settle, openMeeting, firePoll, pollTimers, unmount, clickTab,
    get rows() { return rows },
  }
}

// ----------------------------------------------------------- host no opener ---

async function hostNoSystemBrowser() {
  console.log('host: login manager never spawns a system browser')
  const calls = []
  let loginHandle = null
  const subprocess = {
    calls,
    async resolveExecutable() { return '/qa/stub/tmeet' },
    spawn(request) {
      calls.push(request)
      const argv = Array.isArray(request?.argv) ? request.argv : []
      if (!(argv[1] === 'auth' && argv[2] === 'login')) throw new Error(`QR QA: unexpected host argv ${show(argv)}`)
      let settle
      const done = new Promise((resolve) => { settle = resolve })
      const buffers = { stdout: [], stderr: [] }
      const stream = (name) => ({
        readFrom(offset = 0) {
          const bytes = Buffer.concat(buffers[name])
          const start = Number.isFinite(offset) && offset > 0 ? Math.min(offset, bytes.length) : 0
          return { text: bytes.subarray(start).toString('utf8'), nextOffset: bytes.length, lossy: false }
        },
      })
      const handle = new EventEmitter()
      let settled = false
      Object.assign(handle, {
        done,
        collected: { stdout: stream('stdout'), stderr: stream('stderr') },
        terminateCalls: 0,
        terminate() {
          handle.terminateCalls += 1
          if (!settled) { settled = true; settle({ exitCode: null, signal: 'SIGTERM' }) }
        },
        async waitForExit() { await done; return true },
        writeStdout(text) { buffers.stdout.push(Buffer.from(String(text))) },
        writeStderr(text) { buffers.stderr.push(Buffer.from(String(text))) },
      })
      handle.writeStdout(`authorize url: ${AUTH_SHORT}\n`)
      loginHandle = handle
      return handle
    },
  }
  const manager = createTmeetLogin({
    subprocess, executable: '/qa/stub/tmeet', env: {},
    timeoutMs: 4000, urlTimeoutMs: 2000, statusIntervalMs: 100000, statusTimeoutMs: 1000,
    pollIntervalMs: 2, pollDelayMs: 1, logoutTimeoutMs: 1000,
  })
  try {
    await manager.start()
    await waitFor(() => manager.snapshot().state === 'pending' && manager.snapshot().url === AUTH_SHORT, 'host URL capture', 1500)
    await sleep(20)
    check('host: authorization URL is surfaced from the fake login CLI', [manager.snapshot().state, manager.snapshot().url], ['pending', AUTH_SHORT])
    check('host: exactly one subprocess after URL appears, login --no-browser only; no open/xdg-open/cmd', [calls.length, calls.map((c) => c.argv)], [1, [['/qa/stub/tmeet', 'auth', 'login', '--no-browser']]])
    check('host: no opener argv was ever spawned for the authorization URL', calls.some((c) => ['open', 'xdg-open', 'cmd'].includes(c.argv?.[0])), false)
    manager.cancel()
    await sleep(20)
    check('host: cancel tears down the attempt without spawning any browser', [manager.snapshot().state, manager.snapshot().url, calls.length, loginHandle?.terminateCalls >= 1], ['cancelled', null, 1, true])
  } finally {
    manager.dispose()
  }
}

// --------------------------------------------------------- client scenarios ---

let shortInfo = null

async function clientScenarios() {
  await scenario('QR-first short URL: no auto-open; manual open; refreshed QR; done', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE } })
    try {
      await app.openMeeting()
      check('idle signed-out: no QR, no automatic opener, sign-in offered', [app.qrNodes().length, app.open.calls.length, app.counters.windowOpens, app.button(TXT.signIn)?.props?.disabled, app.pollTimers().length], [0, 0, 0, false, 0])
      app.button(TXT.signIn)?.props?.onClick?.()
      await app.settle(16)
      check('pending: one QR SVG, no fallback link, manual+cancel controls, one poll', [app.qrNodes().length, app.link(), app.button(TXT.cancel)?.props?.disabled, app.button(TXT.manual)?.props?.disabled, app.pollTimers().length], [1, undefined, false, false, 1])
      check('pending initial render: zero sidebar open, window.open, element click, DOM query, sidebar get', [app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks, app.counters.anchorQueries, app.counters.sidebarGets], [0, 0, 0, 0, 0])
      check('pending: QR-first copy is shown; visible text does not contain the raw URL', [app.hasText(TXT.pending), app.hasText(TXT.qrNote), app.text().includes(AUTH_SHORT)], [true, true, false])
      check('pending: clicking sign-in only posted start once', [app.loginPosts().map((p) => p.body), app.calls.posts.length], [[{ action: 'start' }], 1])
      shortInfo = verifyQr('short URL QR', app.qr(), AUTH_SHORT, { screenshot: true })
      const fingerprint1 = matrixFingerprint(shortInfo.matrix)

      app.button(TXT.manual)?.props?.onClick?.()
      await app.settle(16)
      check('manual open: one sidebar browser call with the exact URL, remains pending with QR', [app.open.calls.length, app.open.calls[0]?.kind, app.open.calls[0]?.payload?.params?.url, app.row('dsh-dr-login')?.props?.['data-login-state'], app.qrNodes().length, app.hasText(TXT.openFailed), app.link(), app.counters.windowOpens, app.counters.anchorClicks], [1, 'browser', AUTH_SHORT, 'pending', 1, false, undefined, 0, 0])
      check('manual open: sidebarRight is requested only for the explicit button action', app.counters.sidebarGets, 1)

      app.server.login = PENDING(AUTH_REFRESH)
      await app.firePoll()
      const refreshed = verifyQr('refreshed URL QR', app.qr(), AUTH_REFRESH, { screenshot: true })
      check('poll URL refresh: QR changes payload, nothing opens again, still one poll', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks, matrixFingerprint(refreshed.matrix) !== fingerprint1, refreshed.hash === fnv1a(AUTH_REFRESH), app.pollTimers().length], ['pending', 1, 0, 0, true, true, 1])

      await app.clickTab('定时')
      check('away from meeting pane: poll is torn down and no opener appears', [app.pollTimers().length, app.open.calls.length, app.counters.windowOpens], [0, 1, 0])
      await app.clickTab('会议')
      check('back on meeting pane: same refreshed QR, poll resumes, no automatic reopen', [app.qrNodes().length, app.qr()?.props?.['data-qr-url-hash'], app.pollTimers().length, app.open.calls.length], [1, fnv1a(AUTH_REFRESH), 1, 1])
      check('back on meeting pane: still no window.open, programmatic click or DOM query', [app.counters.windowOpens, app.counters.anchorClicks, app.counters.anchorQueries], [0, 0, 0])

      app.server.login = { ...DONE }
      await app.firePoll()
      check('done: QR and poll stop, signed-in controls return, no extra open/logout/post', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.qrNodes().length, app.pollTimers().length, app.open.calls.length, app.button(TXT.again) !== undefined, app.button(TXT.logout) !== undefined, app.calls.posts.filter((p) => p.body?.action === 'logout').length], ['done', 0, 0, 1, true, true, 0])
      check('done: no new auto-open occurred after completion', [app.counters.windowOpens, app.counters.anchorClicks, app.counters.anchorQueries], [0, 0, 0])
    } finally { app.unmount() }
  })

  await scenario('QR-first: long real-sized URL matrix and actual SVG both decode', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE }, startLogin: PENDING(AUTH_LONG) })
    try {
      await app.openMeeting()
      app.button(TXT.signIn)?.props?.onClick?.()
      await app.settle(16)
      check('long URL: one QR is shown, no fallback link, no automatic opener/get', [app.qrNodes().length, app.link(), app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks, app.counters.sidebarGets, app.pollTimers().length], [1, undefined, 0, 0, 0, 0, 1])
      check('long URL: visible text never contains URL plaintext', app.text().includes(AUTH_LONG), false)
      const info = verifyQr('long URL QR', app.qr(), AUTH_LONG, { screenshot: true })
      check('long URL: QR uses a larger matrix than the short URL', Number.isInteger(info.n) && info.n > (shortInfo?.n ?? 0), true)
      check('long URL: long authorization URL is exactly preserved by the host fixture', info.hash, fnv1a(AUTH_LONG))
    } finally { app.unmount() }
  })

  await scenario('QR generation failure: over-capacity URL falls back to a manual safe link', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE }, startLogin: PENDING(AUTH_HUGE) })
    try {
      await app.openMeeting()
      app.button(TXT.signIn)?.props?.onClick?.()
      await app.settle(16)
      const fallback = app.link()
      check('over-capacity URL: no QR, failure copy, and a manually clickable safe link; no auto-opener', [app.qrNodes().length, app.hasText(TXT.qrFailed), fallback?.props?.href, fallback?.props?.target, fallback?.props?.rel, fallback?.props?.onClick, app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks, app.pollTimers().length], [0, true, AUTH_HUGE, '_blank', 'noopener noreferrer', undefined, 0, 0, 0, 1])
      check('over-capacity URL: manual open button now hands the full URL to the explicit sidebar call', [app.hasText(TXT.openFailed), app.button(TXT.manual)?.props?.disabled], [false, false])
      app.button(TXT.manual)?.props?.onClick?.()
      await app.settle(16)
      check('over-capacity URL: manual open uses the full URL, fallback stays because there is no QR', [app.open.calls.length, app.open.calls[0]?.payload?.params?.url, app.link()?.props?.href, app.counters.windowOpens, app.counters.anchorClicks, app.counters.sidebarGets], [1, AUTH_HUGE, AUTH_HUGE, 0, 0, 1])
    } finally { app.unmount() }
  })

  await scenario('no sidebarRight: QR remains usable, safe external fallback, manual retry', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE }, sidebarMode: 'missing' })
    try {
      await app.openMeeting()
      app.button(TXT.signIn)?.props?.onClick?.()
      await app.settle(16)
      check('pending, no sidebar API: QR appears with no fallback/error yet and no auto-opener', [app.qrNodes().length, app.hasText(TXT.openFailed), app.link(), app.open.calls.length, app.counters.sidebarGets, app.counters.windowOpens, app.counters.anchorClicks, app.pollTimers().length], [1, false, undefined, 0, 0, 0, 0, 1])
      const first = verifyQr('no-sidebar pending QR', app.qr(), AUTH_SHORT)
      const fp1 = matrixFingerprint(first.matrix)

      app.button(TXT.manual)?.props?.onClick?.()
      await app.settle(16)
      const fallback = app.link()
      check('manual open, no sidebar: safe anchor fallback appears, QR stays, zero sidebar opens', [app.open.calls.length, app.counters.sidebarGets, app.hasText(TXT.openFailed), fallback?.props?.href, fallback?.props?.target, fallback?.props?.rel, fallback?.props?.onClick, app.qrNodes().length, app.counters.windowOpens, app.counters.anchorClicks, app.counters.anchorQueries], [0, 1, true, AUTH_SHORT, '_blank', 'noopener noreferrer', undefined, 1, 0, 0, 0])

      app.server.login = PENDING(AUTH_REFRESH)
      await app.firePoll()
      const second = verifyQr('no-sidebar refreshed QR', app.qr(), AUTH_REFRESH)
      // Current implementation resets tmeetOpen (and therefore the fallback marker)
      // when the pending URL changes, to stop a stale manual-open result applying to
      // the new URL.  Assert that trade-off explicitly, including that the manual
      // button and poll remain available for a retry.
      check('no sidebar, URL refresh: QR and poll update without auto-open; stale fallback clears', [app.link(), app.hasText(TXT.openFailed), app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks, matrixFingerprint(second.matrix) !== fp1, app.button(TXT.manual) !== undefined, app.button(TXT.cancel) !== undefined, app.pollTimers().length], [undefined, false, 0, 0, 0, true, true, true, 1])

      app.open.mode = 'async-ok'
      app.button(TXT.manual)?.props?.onClick?.()
      await app.settle(16)
      check('after sidebar becomes available, manual retry opens refreshed URL and clears fallback', [app.open.calls.length, app.open.calls[0]?.payload?.params?.url, app.counters.sidebarGets, app.hasText(TXT.openFailed), app.link(), app.hasText(TXT.pending), app.qrNodes().length, app.counters.windowOpens, app.counters.anchorClicks], [1, AUTH_REFRESH, 2, false, undefined, true, 1, 0, 0])
      app.server.login = { ...DONE }
      await app.firePoll()
      check('no-sidebar path still reaches done without an automatic tab open', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.pollTimers().length, app.qrNodes().length, app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks], ['done', 0, 0, 1, 0, 0])
    } finally { app.unmount() }
  })

  await scenario('manual opener rejection: caught, fallback visible, retry succeeds', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE }, sidebarMode: 'reject' })
    try {
      await app.openMeeting()
      app.button(TXT.signIn)?.props?.onClick?.()
      await app.settle(16)
      verifyQr('reject-case pending QR', app.qr(), AUTH_SHORT)
      check('pending before manual click: no auto-open even with rejecting sidebar', [app.open.calls.length, app.counters.sidebarGets, app.counters.windowOpens, app.counters.anchorClicks], [0, 0, 0, 0])
      app.button(TXT.manual)?.props?.onClick?.()
      await app.settle(16)
      check('manual rejection: caught, fallback link shown, raw rejection secret never rendered, QR stays', [app.open.calls.length, app.counters.sidebarGets, app.hasText(TXT.openFailed), app.link()?.props?.href, app.link()?.props?.target, app.link()?.props?.rel, app.text().includes('RAW_OPEN_REJECT_SECRET'), app.qrNodes().length, app.counters.windowOpens, app.counters.anchorClicks, app.counters.anchorQueries], [1, 1, true, AUTH_SHORT, '_blank', 'noopener noreferrer', false, 1, 0, 0, 0])
      check('manual rejection: no unhandled rejection or automatic fallback navigation', app.counters.anchorClicks, 0)
      app.open.mode = 'sync-ok'
      app.button(TXT.manual)?.props?.onClick?.()
      await app.settle(16)
      check('manual retry with sync sidebar success: second explicit open clears fallback, QR remains', [app.open.calls.length, app.open.calls[1]?.payload?.params?.url, app.hasText(TXT.openFailed), app.link(), app.hasText(TXT.pending), app.qrNodes().length, app.counters.windowOpens, app.counters.anchorClicks], [2, AUTH_SHORT, false, undefined, true, 1, 0, 0])
    } finally { app.unmount() }
  })

  await scenario('cancel login and repeat login: QR/poll lifecycle and no auto-opener', async () => {
    const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE }, startLogin: PENDING(AUTH_SHORT) })
    try {
      await app.openMeeting()
      app.button(TXT.signIn)?.props?.onClick?.()
      await app.settle(16)
      const first = verifyQr('QR before cancel', app.qr(), AUTH_SHORT)
      check('before cancel: pending QR, one poll, no auto-opener', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.qrNodes().length, app.pollTimers().length, app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks], ['pending', 1, 1, 0, 0, 0])
      app.button(TXT.cancel)?.props?.onClick?.()
      await app.settle(20)
      check('cancel: one cancel POST after start; state cancelled, QR/poll gone, sign-in returns, no auto-open', [app.loginPosts().map((p) => p.body), app.row('dsh-dr-login')?.props?.['data-login-state'], app.qrNodes().length, app.pollTimers().length, app.button(TXT.signIn)?.props?.disabled, app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks], [[{ action: 'start' }, { action: 'cancel' }], 'cancelled', 0, 0, false, 0, 0, 0])

      app.server.startLogin = PENDING(AUTH_REFRESH)
      app.button(TXT.signIn)?.props?.onClick?.()
      await app.settle(16)
      const second = verifyQr('QR after repeated login', app.qr(), AUTH_REFRESH)
      check('repeat login after cancel: new pending QR encodes refreshed URL, new poll, still no automatic open', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.qrNodes().length, app.pollTimers().length, app.open.calls.length, app.loginPosts().map((p) => p.body), matrixFingerprint(second.matrix) !== matrixFingerprint(first.matrix), app.counters.windowOpens, app.counters.anchorClicks, app.counters.anchorQueries], ['pending', 1, 1, 0, [{ action: 'start' }, { action: 'cancel' }, { action: 'start' }], true, 0, 0, 0])
      app.button(TXT.cancel)?.props?.onClick?.()
      await app.settle(20)
      check('second cancel: zero auto-open/add click; state/QR/poll clean', [app.row('dsh-dr-login')?.props?.['data-login-state'], app.qrNodes().length, app.pollTimers().length, app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks, app.counters.anchorQueries], ['cancelled', 0, 0, 0, 0, 0, 0])
    } finally { app.unmount() }
  })

  await scenario('non-https or empty pending URL: no QR, no link, no auto-opener', async () => {
    const badUrls = [null, '', '   ', 'http://meeting.tencent.com/authorize?code=http_only', 'javascript:alert(1)', 'data:text/html,<script>alert(1)</script>']
    for (const bad of badUrls) {
      const app = await boot({ tmeet: { enabled: true, last: { ...LOGGED_OUT } }, login: { ...IDLE }, startLogin: { state: 'pending', url: bad, code: null, error: null } })
      try {
        await app.openMeeting()
        app.button(TXT.signIn)?.props?.onClick?.()
        await app.settle(16)
        check(`pending URL ${JSON.stringify(bad)}: waiting text, no QR or link, cancel offered, zero auto-open`, [app.qrNodes().length, app.link(), app.hasText(TXT.waiting), app.hasText(TXT.pending), app.button(TXT.cancel) !== undefined, app.open.calls.length, app.counters.windowOpens, app.counters.anchorClicks, app.counters.anchorQueries, app.pollTimers().length], [0, undefined, true, false, true, 0, 0, 0, 0, 1])
      } finally { app.unmount() }
    }
  })
}

async function decodeAllRenderedQr() {
  console.log('\n-- independent Apple Vision decode of rendered QR images --')
  for (const job of decodeJobs) {
    if (job.kind !== 'svg') continue
    try { renderSvgWithChrome(job) } catch (error) { job.renderError = error instanceof Error ? error.message : String(error) }
  }
  const renderedJobs = decodeJobs.filter((job) => !job.renderError)
  check('Chrome rendered every registered actual SVG without error', decodeJobs.filter((job) => job.renderError).map((job) => `${job.label}: ${job.renderError}`), [])
  let decoded = new Map()
  let visionError = null
  if (renderedJobs.length > 0) {
    try { decoded = visionDecode(renderedJobs.map((job) => join(SCRATCH, job.file))) } catch (error) { visionError = error instanceof Error ? error.message : String(error) }
  }
  check('Apple Vision batch decoder executed for all PNGs', visionError, null)
  for (const job of renderedJobs) {
    const entry = decoded.get(job.file)
    check(`Vision decodes ${job.kind === 'matrix' ? 'matrix-PNG' : 'actual-SVG-Chrome-PNG'} [${job.label}] strictly to the auth URL`, entry ? [entry.count ?? 0, entry.payloads ?? null, entry.error ?? null] : ['missing result'], [1, [job.expected], null])
  }
  const matrixJobs = decodeJobs.filter((job) => job.kind === 'matrix').length
  const actualJobs = decodeJobs.filter((job) => job.kind === 'svg').length
  check('decode batch covered at least 8 independently recovered matrices and short+long+refresh actual SVGs', [matrixJobs >= 8, actualJobs >= 3], [true, true])
  console.log(`     decode jobs: ${decodeJobs.length} (matrix PNG ${matrixJobs}, actual SVG Chrome PNG ${actualJobs})`)
}

console.log('tmeet-qr: independent QR-first acceptance (SVG geometry -> matrix PNG / Chrome render -> Apple Vision)')
console.log(`     URL lengths: short=${AUTH_SHORT.length}, refresh=${AUTH_REFRESH.length}, long=${AUTH_LONG.length}, oversized=${AUTH_HUGE.length}`)
console.log(`     tools: swift=${existsSync(SWIFT)}, chrome=${existsSync(CHROME)}`)
await hostNoSystemBrowser()
await clientScenarios()
await decodeAllRenderedQr()

console.log('')
check('no uncaught scenario errors', scenarioErrors, 0)
console.log(`${checks - failures}/${checks} checks passed`)
if (failures > 0) {
  console.log(`${failures} assertion(s) failed / ${checks} checks`)
  process.exitCode = 1
} else {
  console.log(`tmeet-qr: ${checks}/${checks} checks passed`)
}
