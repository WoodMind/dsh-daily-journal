/*
 * Real-browser geometry for the action row and the "no enabled push target"
 * note. Loaded by index.html; only runs with `?audit=layout`. Every requested
 * width is measured in the same page (the host is resized and the CSS container
 * queries re-evaluate), and the facts are left in `<pre id="layout-facts">` for
 * test/layout.mjs to read out of Chrome's `--dump-dom`.
 *
 *   index.html?mode=tab&w=560&h=1100&targets=off&today=1&theme=dark&audit=layout
 *
 * `widths=372,374,...` overrides the default list. A `targets=off` page must
 * show the note before measuring starts; the default preview has an enabled
 * target and therefore no note.
 */
(() => {
  const params = new URLSearchParams(location.search)
  if (params.get('audit') !== 'layout') return

  const widths = (params.get('widths') ?? '372,374,380,421,560,600,860')
    .split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0)
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const round = (n) => Math.round(n * 100) / 100
  const rectOf = (el) => {
    const r = el.getBoundingClientRect()
    return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height) }
  }
  const styleOf = (el, keys) => {
    const cs = getComputedStyle(el)
    return Object.fromEntries(keys.map((key) => [key, cs[key]]))
  }
  const describe = (el) => {
    const r = rectOf(el)
    return {
      tag: el.tagName.toLowerCase(),
      className: typeof el.className === 'string' ? el.className : '',
      ariaLabel: el.getAttribute('aria-label') ?? '',
      text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
      disabled: el.disabled === true,
      rect: r,
    }
  }

  async function waitForReady() {
    const deadline = performance.now() + 10000
    for (;;) {
      const host = document.getElementById('host')
      const root = host?.querySelector('.dsh-dr-root')
      const actions = root?.querySelector('.dsh-dr-actions')
      const note = root?.querySelector('.dsh-dr-actionnote')
      const select = root?.querySelector('select')
      const dates = window.__fakeDates
      const wantToday = params.get('today') === '1' || params.get('report') === 'today'
      const dateReady = select !== undefined && select !== null && dates !== undefined && (!wantToday || select.value === dates.today || (params.get('report') === 'today' && root.querySelector('.dsh-dr-detail') !== null))
      const noteReady = params.get('targets') === 'off' ? note !== undefined && note !== null : true
      const loading = root?.querySelector('.dsh-dr-loading') !== undefined && root?.querySelector('.dsh-dr-loading') !== null
      if (root !== undefined && root !== null && actions !== undefined && actions !== null && select !== undefined && select !== null
        && dates !== undefined && dateReady && noteReady && !loading) return
      if (performance.now() > deadline) {
        throw new Error(`panel did not become ready (root=${!!root}, actions=${!!actions}, note=${!!note}, select=${select?.value ?? 'none'}, dates=${dates?.today ?? 'none'}, loading=${loading})`)
      }
      await wait(40)
    }
  }

  async function measureWidth(width) {
    const host = document.getElementById('host')
    host.style.width = `${width}px`
    // Reading geometry below flushes layout synchronously at the new width, so
    // the container queries re-evaluate without waiting on an animation frame
    // (which never arrives under Chrome's virtual-time `--dump-dom` budget).
    await wait(1)
    const root = host.querySelector('.dsh-dr-root')
    const overview = root.querySelector('.dsh-dr-overview')
    const actions = overview.querySelector('.dsh-dr-actions')
    const note = root.querySelector('.dsh-dr-actionnote')
    const content = root.querySelector('.dsh-dr-content')
    const oCS = getComputedStyle(overview)
    const overviewRect = rectOf(overview)
    const contentLeft = round(overviewRect.left + parseFloat(oCS.borderLeftWidth) + parseFloat(oCS.paddingLeft))
    const contentRight = round(overviewRect.right - parseFloat(oCS.borderRightWidth) - parseFloat(oCS.paddingRight))
    const actionItems = [...actions.children].map((el) => ({
      ...describe(el),
      buttons: [...el.querySelectorAll('button')].map((button) => describe(button)),
    }))
    const buttons = [...actions.querySelectorAll('button')].map((button) => describe(button))
    const noteChildren = note === null ? [] : [...note.children].map((el) => describe(el))
    const summary = overview.querySelector('.dsh-dr-summarysection')
    const overviewChildren = [...overview.children].map((el) => ({ className: typeof el.className === 'string' ? el.className : el.tagName.toLowerCase(), tag: el.tagName.toLowerCase() }))
    return {
      width,
      theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
      selectedDate: root.querySelector('select')?.value ?? '',
      dates: window.__fakeDates,
      hasDetail: root.querySelector('.dsh-dr-detail') !== null,
      viewport: { innerWidth: window.innerWidth, docClientWidth: document.documentElement.clientWidth, docScrollWidth: document.documentElement.scrollWidth },
      host: { clientWidth: host.clientWidth, scrollWidth: host.scrollWidth, rect: rectOf(host) },
      root: { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth, rect: rectOf(root), overflowX: getComputedStyle(root).overflowX },
      content: { clientWidth: content.clientWidth, scrollWidth: content.scrollWidth, rect: rectOf(content) },
      overview: { rect: overviewRect, clientWidth: overview.clientWidth, scrollWidth: overview.scrollWidth, contentLeft, contentRight },
      actions: {
        rect: rectOf(actions), clientWidth: actions.clientWidth, scrollWidth: actions.scrollWidth,
        style: styleOf(actions, ['display', 'flexWrap', 'justifyContent', 'alignItems', 'columnGap', 'rowGap', 'paddingLeft', 'paddingRight']),
        childCount: actions.children.length,
        containsNote: actions.contains(note),
        items: actionItems,
        buttons,
      },
      note: note === null ? null : {
        rect: rectOf(note),
        style: styleOf(note, ['display', 'flexDirection', 'flexWrap', 'flexGrow', 'flexShrink', 'flexBasis', 'justifyContent', 'alignItems', 'columnGap', 'rowGap', 'marginTop', 'fontSize', 'lineHeight', 'color', 'backgroundColor']),
        parentClass: typeof note.parentElement?.className === 'string' ? note.parentElement.className : '',
        parentIsActions: note.parentElement === actions,
        parentIsOverview: note.parentElement === overview,
        previousIsActions: note.previousElementSibling === actions,
        nextIsSummary: summary === null ? null : note.nextElementSibling === summary,
        children: noteChildren,
      },
      summaryPresent: summary !== null,
      overviewChildren,
    }
  }

  async function run() {
    await waitForReady()
    // Let post-fetch state updates settle before the first measurement.
    await wait(80)
    const samples = []
    for (const width of widths) samples.push(await measureWidth(width))
    return {
      theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
      scenario: Object.fromEntries(['targets', 'report', 'today', 'none', 'theme', 'mode'].map((key) => [key, params.get(key)])),
      errors: [],
      samples,
    }
  }

  const pre = document.createElement('pre')
  pre.id = 'layout-facts'
  pre.style.display = 'none'
  document.body.appendChild(pre)
  run().then((facts) => {
    pre.textContent = JSON.stringify(facts)
  }).catch((cause) => {
    pre.textContent = JSON.stringify({ error: String(cause && cause.stack ? cause.stack : cause), samples: [] })
  })
})()
