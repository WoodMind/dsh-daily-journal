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
      // L-02: an empty day has no action row — the empty block inside the
      // overview card carries the single generate button instead.
      const emptyActions = root?.querySelector('.dsh-dr-emptyactions')
      const note = root?.querySelector('.dsh-dr-actionnote')
      const select = root?.querySelector('select')
      const dates = window.__fakeDates
      const wantToday = params.get('today') === '1' || params.get('report') === 'today'
      const dateReady = select !== undefined && select !== null && dates !== undefined && (!wantToday || select.value === dates.today || (params.get('report') === 'today' && root.querySelector('.dsh-dr-detail') !== null))
      const noteReady = params.get('targets') === 'off' ? (note !== undefined && note !== null) || root?.querySelector('.dsh-dr-empty') !== undefined && root?.querySelector('.dsh-dr-empty') !== null : true
      const loading = root?.querySelector('.dsh-dr-loading') !== undefined && root?.querySelector('.dsh-dr-loading') !== null
      if (root !== undefined && root !== null && (actions !== undefined && actions !== null || emptyActions !== undefined && emptyActions !== null) && select !== undefined && select !== null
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
    // L-02: the empty block replaces the action row on an empty day.
    const empty = overview.querySelector('.dsh-dr-empty')
    const emptyActions = overview.querySelector('.dsh-dr-emptyactions')
    const note = root.querySelector('.dsh-dr-actionnote')
    const content = root.querySelector('.dsh-dr-content')
    const oCS = getComputedStyle(overview)
    const overviewRect = rectOf(overview)
    const contentLeft = round(overviewRect.left + parseFloat(oCS.borderLeftWidth) + parseFloat(oCS.paddingLeft))
    const contentRight = round(overviewRect.right - parseFloat(oCS.borderRightWidth) - parseFloat(oCS.paddingRight))
    const actionHost = actions ?? emptyActions
    const actionItems = actionHost === null ? [] : [...actionHost.children].map((el) => ({
      ...describe(el),
      buttons: [...el.querySelectorAll('button')].map((button) => describe(button)),
    }))
    const buttons = actionHost === null ? [] : [...actionHost.querySelectorAll('button')].map((button) => describe(button))
    const noteChildren = note === null ? [] : [...note.children].map((el) => describe(el))
    const summary = overview.querySelector('.dsh-dr-summarysection')
    const overviewChildren = [...overview.children].map((el) => {
      const self = { className: typeof el.className === 'string' ? el.className : el.tagName.toLowerCase(), tag: el.tagName.toLowerCase() }
      // L-02: the empty-actions block needs its button texts; sampling only
      // that one child keeps the rest of the overview facts small.
      if (el.classList?.contains('dsh-dr-emptyactions')) {
        self.buttons = [...el.querySelectorAll('button')].map((b) => describe(b))
      }
      return self
    })
    // L-02: the generate button lives inside the empty block, one level down
    // (overview > .dsh-dr-empty > .dsh-dr-emptyactions > button), so the
    // audit reads it from the block itself, not from overview.children.
    const emptyButtons = emptyActions === null ? [] : [...emptyActions.querySelectorAll('button')].map((b) => describe(b))
    // UI-060: the 要点带 facts for the narrow-screen readability audit — how
    // many rows the capped band drew, whether the first row is fully inside
    // the viewport (no half-line, no clipping), and whether the overflow link
    // rendered. Measured at every width; only the 380 sample asserts on it.
    const hlband = root.querySelector('.dsh-dr-hlband')
    const hllist = hlband === null ? null : hlband.querySelector('.dsh-dr-hllist')
    const hlitems = hllist === null ? [] : [...hllist.querySelectorAll(':scope > li')].map((li) => ({
      text: (li.textContent ?? '').replace(/\s+/g, ' ').trim(),
      rect: rectOf(li),
      clipped: li.scrollHeight > li.clientHeight + 1,
    }))
    const hlmore = hlband === null ? null : hlband.querySelector('.dsh-dr-hlmorebtn')
    const highlightFacts = hlband === null ? null : {
      itemCount: hlitems.length,
      items: hlitems,
      moreText: hlmore === null ? null : (hlmore.textContent ?? '').replace(/\s+/g, ' ').trim(),
      moreRect: hlmore === null ? null : rectOf(hlmore),
    }
    // L-02/L-03: empty-day block and folded-grid facts.
    const stats = overview.querySelector('.dsh-dr-stats')
    const grid = root.querySelector('.dsh-dr-readgrid')
    const detail = root.querySelector('.dsh-dr-detail')
    const foldHead = root.querySelector('.dsh-dr-foldhead')
    const gridRect = grid === null ? null : rectOf(grid)
    const detailRect = detail === null ? null : rectOf(detail)
    const overviewInGrid = grid === null ? null : grid.contains(overview)
    return {
      width,
      theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
      selectedDate: root.querySelector('select')?.value ?? '',
      dates: window.__fakeDates,
      hasDetail: root.querySelector('.dsh-dr-detail') !== null,
      hasEmpty: root.querySelector('.dsh-dr-empty') !== null,
      emptyActionsPresent: emptyActions !== null,
      emptyButtons,
      statsPresent: stats !== null,
      statsTileCount: stats === null ? 0 : [...stats.children].length,
      gridClass: grid === null ? '' : (typeof grid.className === 'string' ? grid.className : ''),
      gridRect,
      detailRect,
      foldHeadPresent: foldHead !== null,
      overviewInGrid,
      gridChildren: grid === null ? 0 : [...grid.children].length,
      viewport: { innerWidth: window.innerWidth, docClientWidth: document.documentElement.clientWidth, docScrollWidth: document.documentElement.scrollWidth },
      host: { clientWidth: host.clientWidth, scrollWidth: host.scrollWidth, rect: rectOf(host) },
      root: { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth, rect: rectOf(root), overflowX: getComputedStyle(root).overflowX },
      content: { clientWidth: content.clientWidth, scrollWidth: content.scrollWidth, rect: rectOf(content) },
      overview: { rect: overviewRect, clientWidth: overview.clientWidth, scrollWidth: overview.scrollWidth, contentLeft, contentRight },
      actions: {
        rect: actionHost === null ? null : rectOf(actionHost), clientWidth: actionHost === null ? 0 : actionHost.clientWidth, scrollWidth: actionHost === null ? 0 : actionHost.scrollWidth,
        style: actionHost === null ? {} : styleOf(actionHost, ['display', 'flexWrap', 'justifyContent', 'alignItems', 'columnGap', 'rowGap', 'paddingLeft', 'paddingRight']),
        childCount: actionHost === null ? 0 : actionHost.children.length,
        containsNote: actions === null ? false : actions.contains(note),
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
      highlightFacts,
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
