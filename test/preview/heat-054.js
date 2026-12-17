/*
 * Real-browser geometry for the 0.5.4 whole-year heatmap.
 *
 * Loaded by test/preview/index.html and active only with `?audit=heat`.
 * Every requested host width is measured in one page; the facts are left in
 * `<pre id="heat-facts">` for test/heat-054-browser.mjs to read from Chrome's
 * `--dump-dom`. This follows the same pattern as layout.js for the action row.
 *
 *   index.html?mode=tab&w=560&h=1100&audit=heat&widths=260,290,340,380,460,560,820
 */
(() => {
  const params = new URLSearchParams(location.search)
  if (params.get('audit') !== 'heat') return

  const widths = (params.get('widths') ?? '260,290,340,380,460,560,820')
    .split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0)
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const round = (n) => Math.round(n * 100) / 100
  const rectOf = (el) => {
    const r = el.getBoundingClientRect()
    return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height) }
  }
  const textRectOf = (el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const r = range.getBoundingClientRect()
    return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height) }
  }
  const describeMonth = (el) => {
    const box = rectOf(el)
    return {
      text: (el.textContent ?? '').trim(),
      box,
      textRect: textRectOf(el),
      gridColumn: getComputedStyle(el).gridColumn,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      overflowX: getComputedStyle(el).overflowX,
      whiteSpace: getComputedStyle(el).whiteSpace,
      fontSize: getComputedStyle(el).fontSize,
    }
  }

  async function waitForReady() {
    const deadline = performance.now() + 10000
    for (;;) {
      const host = document.getElementById('host')
      const root = host?.querySelector('.dsh-dr-root')
      const select = root?.querySelector('select')
      const narrow = root?.querySelector('.dsh-dr-heat-narrow')
      const wide = root?.querySelector('.dsh-dr-heat-wide')
      const loading = root?.querySelector('.dsh-dr-loading')
      const cells = root?.querySelectorAll('.dsh-dr-hm').length ?? 0
      if (root && select && select.value && narrow && wide && !loading && cells > 0) return
      if (performance.now() > deadline) {
        throw new Error(`panel did not become ready (root=${!!root}, select=${select?.value ?? 'none'}, narrow=${!!narrow}, wide=${!!wide}, cells=${cells}, loading=${!!loading})`)
      }
      await wait(40)
    }
  }

  async function measureWidth(width) {
    const host = document.getElementById('host')
    host.style.width = `${width}px`
    // Force layout at the new host width so container queries re-evaluate.
    const hostRect = rectOf(host)
    void host.offsetWidth
    await wait(1)

    const root = host.querySelector('.dsh-dr-root')
    const sections = [...root.querySelectorAll('.dsh-dr-heat-narrow, .dsh-dr-heat-wide')]
    const visible = sections.filter((section) => rectOf(section).width > 0 && rectOf(section).height > 0)

    const variants = visible.map((section) => {
      const variant = section.classList.contains('dsh-dr-heat-narrow') ? 'narrow' : 'wide'
      const gridEls = [...section.querySelectorAll('.dsh-dr-heatgrid')]
      const bands = [...section.querySelectorAll('.dsh-dr-heatband')]
      const groups = (bands.length > 0 ? bands : [section]).map((groupEl) => {
        const grid = groupEl.matches?.('.dsh-dr-heatgrid') ? groupEl : groupEl.querySelector('.dsh-dr-heatgrid')
        const monthsEl = groupEl.matches?.('.dsh-dr-heatgrid') ? null : (bands.length > 0 ? groupEl.querySelector('.dsh-dr-heatmonths') : section.querySelector('.dsh-dr-heatmonths'))
        const months = [...(monthsEl?.querySelectorAll('.dsh-dr-heatmonth') ?? [])].map(describeMonth)
        return {
          band: groupEl.getAttribute?.('data-heat-band') ?? null,
          fromCol: groupEl.getAttribute?.('data-heat-from-col') ?? null,
          toCol: groupEl.getAttribute?.('data-heat-to-col') ?? null,
          weeks: Number(grid?.getAttribute('data-heat-weeks') ?? 0),
          rect: rectOf(groupEl),
          grid: grid ? { rect: rectOf(grid), style: grid.getAttribute('style') ?? '', template: getComputedStyle(grid).gridTemplateColumns } : null,
          months,
        }
      })
      const sectionRect = rectOf(section)
      const cells = [...section.querySelectorAll('.dsh-dr-hm')].filter((cell) => rectOf(cell).width > 0)
      return {
        variant,
        layout: section.getAttribute('data-heat-layout') ?? '',
        rect: sectionRect,
        scrollWidth: section.scrollWidth,
        clientWidth: section.clientWidth,
        gridEls: gridEls.length,
        bands: bands.length,
        groups,
        cellCount: cells.length,
        firstCell: cells[0] ? { rect: rectOf(cells[0]), type: cells[0].tagName.toLowerCase(), date: cells[0].getAttribute('data-date') } : null,
        lastCell: cells.length > 0 ? { rect: rectOf(cells[cells.length - 1]), type: cells[cells.length - 1].tagName.toLowerCase(), date: cells[cells.length - 1].getAttribute('data-date') } : null,
        cellsOutOfHost: cells.filter((cell) => {
          const r = rectOf(cell)
          return r.left < hostRect.left - 0.75 || r.right > hostRect.right + 0.75
        }).map((cell) => ({ date: cell.getAttribute('data-date'), rect: rectOf(cell) })).slice(0, 8),
        summary: (section.querySelector('.dsh-dr-heatsum')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        meta: (section.querySelector('.dsh-dr-heatmeta')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      }
    })

    // Any visible element inside the host that paints past its right edge, or
    // scrolls on its own (a horizontal-scroll escape hatch is also a defect).
    const hostOverflow = []
    for (const el of host.querySelectorAll('*')) {
      const r = rectOf(el)
      if (r.width === 0 || r.height === 0) continue
      if (r.right > hostRect.right + 1) hostOverflow.push(`paint ${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className ?? '').replace(/\s+/g, '.')} right=${r.right}>${hostRect.right}`)
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) hostOverflow.push(`scroll ${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className ?? '').replace(/\s+/g, '.')} ${el.scrollWidth}>${el.clientWidth}`)
    }

    return {
      width,
      requestedHostWidth: width,
      host: { clientWidth: host.clientWidth, scrollWidth: host.scrollWidth, rect: hostRect },
      viewport: { innerWidth: window.innerWidth, docClientWidth: document.documentElement.clientWidth, docScrollWidth: document.documentElement.scrollWidth },
      root: { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth },
      selectedDate: root.querySelector('select')?.value ?? '',
      fakeDates: window.__fakeDates ?? null,
      heatCards: root.querySelectorAll('.dsh-dr-heatcard').length,
      variants,
      hostOverflow: [...new Set(hostOverflow)],
      scrollX: window.scrollX,
    }
  }

  async function run() {
    await waitForReady()
    // Let post-fetch state updates settle before measuring.
    await wait(120)
    const samples = []
    for (const width of widths) samples.push(await measureWidth(width))
    return {
      theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
      mode: params.get('mode') ?? 'page',
      requestedWidths: widths,
      samples,
      errors: [],
    }
  }

  const pre = document.createElement('pre')
  pre.id = 'heat-facts'
  pre.style.display = 'none'
  document.body.appendChild(pre)
  run().then((facts) => {
    pre.textContent = JSON.stringify(facts)
  }).catch((cause) => {
    pre.textContent = JSON.stringify({ error: String(cause && cause.stack ? cause.stack : cause), samples: [] })
  })
})()
