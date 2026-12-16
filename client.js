/**
 * The right-sidebar face of the daily report.
 *
 * Two-part registration, exactly as the right Sidebar expects it: a tab TYPE
 * on `sidebarRightTabs`, then the keyed body slot on `sidebar.right.pane.tab`.
 * Both wait for the services through `ctx.inject` — the seat declares the slot
 * BEFORE it provides the registry, so registering from a declaration callback
 * would read the service as missing and never retry.
 *
 * No build step: React comes from the module table and elements are built with
 * `createElement`, so this file is shipped as written.
 */
window.__ModuleLoader__.load({
  id: 'dsh-daily-journal',
  factory(require) {
    const React = require('react')
    const { createElement: h, useCallback, useEffect, useMemo, useState } = React

    /** The tab kind this plugin owns. */
    const KIND = 'daily-report'
    /** Locale namespace for this plugin's copy. */
    const NS = 'daily-report'

    const zh = {
      title: '日报',
      guideTitle: '日报',
      guideDesc: '把一天的工作痕迹汇总成可读的日报',
      build: '生成',
      buildYesterday: '昨天',
      buildYesterdayHint: '生成昨天的日报',
      export: '导出',
      push: '推送',
      refresh: '刷新',
      empty: '还没有任何日报。',
      loading: '加载中……',
      pickDate: '选择日期',
      today: '今天',
      weekdays: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
      pushed: '推送结果',
      exportedTo: '已导出到',
      format: '格式',
      targets: '推送地址',
      targetsEmpty: '还没有配置推送地址。',
      targetsHint: '填一个 webhook 地址,每天生成后自动推送。',
      add: '添加',
      remove: '删除',
      enabled: '启用',
      disabled: '停用',
      urlPlaceholder: 'https://…',
      saved: '已保存',
      removed: '已删除',
      back: '返回对话',
      actions: '操作',
      deliver: '投递',
      repos: 'Git 目录',
      reposEmpty: '还没有配置 git 目录。',
      reposHint: '填一个仓库目录,日报会读它的提交记录。目录下面的标签可以多选:点一下加进这一类,再点一下去掉;都不选就按路径自动判断。支持 ~。',
      pathPlaceholder: '/Users/you/code/project',
      addRepo: '添加目录',
      check: '检查',
      entries: '手动录入',
      entriesEmpty: '这一天还没有手动录入。',
      entriesHint: '把工具记不下来的事写进来:会议结论、手工发现的 bug、决定不做的事。',
      entryPlaceholder: '今天做了什么……',
      addEntry: '录入',
      kindDone: '完成',
      kindDoing: '进行中',
      kindNote: '备注',
      categoryWork: '工作',
      categoryStudy: '学习',
      categoryResearch: '个人研究',
      categoryPick: '类别',
      categoryHint: '一个目录可以同时属于几类,它在日报里会出现几次。',
      calendar: '写入日历并导出 .ics',
      exportIcs: '同步日历',
      icsTo: '日历已写入,文件在',
      icsFailed: '日历未写入',
      checking: '正在检查……',
      badLabel: '不可用',
      emptyReport: '导出、日历和推送都要先生成日报。',
      built: '已生成',
      statsSessions: '会话',
      statsTurns: '轮次',
      statsFiles: '文件',
      statsCommits: '提交',
      workingBuild: '正在生成……',
      workingExport: '正在导出……',
      workingCalendar: '正在同步日历……',
      workingPush: '正在推送……',
      workingSave: '正在保存……',
      workingRemove: '正在删除……',
      workingRefresh: '正在刷新……',
      refreshed: '已刷新',
      noReportHint: '这一天还没有日报',
      noReportShort: '未生成',
      dismiss: '关闭',
      updatedAt: '更新于',
      pushLine: '推送',
      pushOk: '成功',
      pushFailed: '失败',
      noPushTargets: '还没有推送地址。先在「推送地址」里加一个,再推送。',
      errNoReport: '这一天还没有日报,先生成再操作。',
      errForbidden: '请求被拒绝:面板没有拿到会话凭据。刷新页面再试。',
      errNotFound: '找不到这一天的日报。',
      errNetwork: '连不上本机服务。请确认 DSH 还在运行。',
      errCalendar: '日历写入失败。通常是 macOS 缺少自动化权限:系统设置 → 隐私与安全性 → 自动化。',
      errNoCalendar: '只有 macOS 能写入日历。',
      errEmptyText: '内容不能为空。',
      errGeneric: '操作失败',
      scheduleLine: '每天 {time} 自动生成昨天的日报',
      scheduleOff: '自动生成已关闭,日报要手动点「生成」。',
      scheduleUnknown: '自动生成时间未知。',
      buildFor: '生成 {date}',
      buildForHint: '生成 {date} 的日报',
      errTooLarge: '提交的内容太大了。',
      errMethod: '这个操作不被支持。',
      errBadDate: '日期格式不对,应该是 YYYY-MM-DD。',
      errBadTime: '时间格式不对,应该是 HH:mm。',
      errBadKind: '类型不对。',
      errBadUrl: '推送地址不对,必须是 http 或 https 的完整网址。',
      errEmptyPath: '目录不能为空。',
      errPushTimeout: '推送超时了,对方没有在 10 秒内回应。',
      errPushRejected: '对方拒收了这份日报。',
      errNoSubprocess: '这个环境没有子进程权限,写不了日历。',
      errBadRecord: '日报数据有问题。',
      errServer: '服务端出错了。',
    }
    const en = {
      title: 'Daily',
      guideTitle: 'Daily report',
      guideDesc: 'Fold a day of work into one readable report',
      build: 'Build',
      buildYesterday: 'Yesterday',
      buildYesterdayHint: "Build yesterday's report",
      export: 'Export',
      push: 'Push',
      refresh: 'Refresh',
      empty: 'No reports yet.',
      loading: 'Loading…',
      pickDate: 'Pick a date',
      today: 'Today',
      weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      pushed: 'Push result',
      exportedTo: 'Exported to',
      format: 'Format',
      targets: 'Push targets',
      targetsEmpty: 'No push target configured yet.',
      targetsHint: 'Add a webhook address and every daily report is delivered to it.',
      add: 'Add',
      remove: 'Remove',
      enabled: 'Enabled',
      disabled: 'Off',
      urlPlaceholder: 'https://…',
      saved: 'Saved',
      removed: 'Removed',
      back: 'Back to chat',
      actions: 'Actions',
      deliver: 'Deliver',
      repos: 'Git directories',
      reposEmpty: 'No git directory yet.',
      reposHint: 'Add a repository directory; the report reads its commits. Pick as many tags as you like under a directory — click again to remove one. With none picked, the path decides. "~" is allowed.',
      pathPlaceholder: '/Users/you/code/project',
      addRepo: 'Add directory',
      check: 'Check',
      entries: 'Manual entries',
      entriesEmpty: 'Nothing written for this day yet.',
      entriesHint: 'Write down what tools cannot record: decisions, hand-found bugs, things deliberately skipped.',
      entryPlaceholder: 'What did you get done today…',
      addEntry: 'Add',
      kindDone: 'Done',
      kindDoing: 'Doing',
      kindNote: 'Note',
      categoryWork: 'Work',
      categoryStudy: 'Study',
      categoryResearch: 'Research',
      categoryPick: 'Category',
      categoryHint: 'A directory may belong to several areas at once; its items then show up under each of them.',
      calendar: 'Write to Calendar and export .ics',
      exportIcs: 'To Calendar',
      icsTo: 'Calendar updated, file at',
      icsFailed: 'Calendar not updated',
      checking: 'Checking…',
      badLabel: 'unavailable',
      emptyReport: 'Export, Calendar and push all need a report first.',
      built: 'Built',
      statsSessions: 'sessions',
      statsTurns: 'turns',
      statsFiles: 'files',
      statsCommits: 'commits',
      workingBuild: 'Building…',
      workingExport: 'Exporting…',
      workingCalendar: 'Updating Calendar…',
      workingPush: 'Pushing…',
      workingSave: 'Saving…',
      workingRemove: 'Removing…',
      workingRefresh: 'Refreshing…',
      refreshed: 'Refreshed',
      noReportHint: 'No report for this day yet',
      noReportShort: 'not built',
      dismiss: 'Dismiss',
      updatedAt: 'updated',
      pushLine: 'Push',
      pushOk: 'ok',
      pushFailed: 'failed',
      noPushTargets: 'No push target yet. Add one under Push targets first.',
      errNoReport: 'No report for this day yet. Build it before this action.',
      errForbidden: 'The request was rejected: the panel has no session credentials. Reload and try again.',
      errNotFound: 'No report found for that day.',
      errNetwork: 'Could not reach the local service. Check that DSH is still running.',
      errCalendar: 'Calendar write failed. Usually macOS automation permission is missing: Settings → Privacy & Security → Automation.',
      errNoCalendar: 'Only macOS can be written to Calendar.',
      errEmptyText: 'The text cannot be empty.',
      errGeneric: 'Something went wrong',
      scheduleLine: 'Every day at {time} yesterday’s report is built automatically',
      scheduleOff: 'Automatic builds are off — build the report by hand.',
      scheduleUnknown: 'Automatic build time is unknown.',
      buildFor: 'Build {date}',
      buildForHint: 'Build the report for {date}',
      errTooLarge: 'That request was too large.',
      errMethod: 'That action is not supported here.',
      errBadDate: 'The date must look like YYYY-MM-DD.',
      errBadTime: 'The time must look like HH:mm.',
      errBadKind: 'That kind is not known.',
      errBadUrl: 'The push address must be a full http or https URL.',
      errEmptyPath: 'The directory cannot be empty.',
      errPushTimeout: 'The push timed out — no answer within 10 seconds.',
      errPushRejected: 'The target rejected the report.',
      errNoSubprocess: 'This environment has no subprocess access, so Calendar cannot be written.',
      errBadRecord: 'The stored report is malformed.',
      errServer: 'The server failed.',
    }

    /**
     * Resolve a plugin host route against the PAGE base.
     *
     * A leading slash would pin the request to the origin root and escape a
     * reverse-proxy prefix; the desktop shell also forwards same-origin page
     * paths to the Host, so this is the one base that works in both worlds.
     * The transport's `streamBaseUrl` is a different origin and the Host routes
     * send no CORS headers, so HTTP must never use it.
     */
    function apiUrl(path) {
      const base = new URL(document.baseURI)
      base.search = ''
      base.hash = ''
      if (!base.pathname.endsWith('/')) base.pathname += '/'
      return new URL(String(path).replace(/^\/+/, ''), base).href
    }

    /** One JSON request against this plugin's API. */
    async function call(method, body) {
      const url = apiUrl(`daily-report/api/${method}`)
      const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await response.text()
      let parsed
      try {
        parsed = text.length === 0 ? {} : JSON.parse(text)
      } catch {
        throw new Error(`unexpected response: ${text.slice(0, 120)}`)
      }
      if (!response.ok || parsed.ok === false) throw new Error(parsed.error ?? `HTTP ${response.status}`)
      return parsed
    }

    /**
     * One JSON request whose 404 means "nothing there", not "something broke".
     *
     * A day without a report yet is the normal state of a daily report panel in
     * the morning, so a missing record must read as an empty day. Letting the
     * 404 through `call` would paint `not found` in the error banner and make a
     * healthy panel look broken.
     */
    async function callOrNull(method) {
      const url = apiUrl(`daily-report/api/${method}`)
      const response = await fetch(url, { method: 'GET' })
      if (response.status === 404) return null
      const text = await response.text()
      let parsed
      try {
        parsed = text.length === 0 ? {} : JSON.parse(text)
      } catch {
        throw new Error(`unexpected response: ${text.slice(0, 120)}`)
      }
      if (!response.ok || parsed.ok === false) throw new Error(parsed.error ?? `HTTP ${response.status}`)
      return parsed
    }

    /** Local `YYYY-MM-DD`. */
    function dateKey(time) {
      const date = new Date(time)
      const pad = (value) => String(value).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    }

    /** Local `HH:mm`. */
    function clockKey(time) {
      const date = new Date(time)
      const pad = (value) => String(value).padStart(2, '0')
      return `${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    /**
     * How a date should read next to the report.
     *
     * A bare `2026-11-30` makes the reader work out which day of the week that
     * was, and "is this today?" is the first thing anyone asks of a daily
     * report — so the weekday and a relative marker come along with it.
     * @param {string} date - `YYYY-MM-DD`.
     * @param {Function} t - locale lookup.
     * @returns {{ weekday: string, relative: string }}
     */
    function describeDay(date, t) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ''))
      if (match === null) return { weekday: '', relative: '' }
      const at = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      const names = t('weekdays')
      const weekday = Array.isArray(names) ? (names[at.getDay()] ?? '') : ''
      const relative = date === dateKey(Date.now()) ? t('today') : ''
      return { weekday, relative }
    }

    /**
     * The day the panel should open on.
     *
     * Today is the day a daily report is about, but opening on today when
     * today has no report shows an empty panel to someone who just wants to
     * read yesterday's. So: today if it has a report, yesterday if it has
     * one, and today otherwise — an empty today is the one case where the
     * panel should ask to be filled.
     * @param {Array<object>} reports - the stored report metadata.
     * @returns {string} a `YYYY-MM-DD` key.
     */
    function preferredDate(reports) {
      const today = dateKey(Date.now())
      const yesterday = dateKey(Date.now() - 86400000)
      const known = new Set((Array.isArray(reports) ? reports : []).map((row) => row?.date))
      if (known.has(today)) return today
      if (known.has(yesterday)) return yesterday
      return today
    }

    /**
     * The short form of a date, for places where the year is obvious.
     *
     * The toolbar sits next to a date picker that already spells the year
     * out, so a button reading "生成 12-01" says which day it will build
     * without repeating what the picker says.
     * @param {string} date - `YYYY-MM-DD`.
     * @returns {string} `MM-DD`, or the input unchanged when it does not fit.
     */
    function shortDate(date) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ''))
      if (match === null) return String(date ?? '')
      return `${match[2]}-${match[3]}`
    }

    /**
     * Put the values into a copy template.
     *
     * The dictionaries are shared with the host's locale registry, so they
     * stay plain strings with `{name}` holes rather than functions; the panel
     * fills them in at the point of use.
     * @param {string} template - the copy, e.g. `每天 {time} 自动生成昨天的日报`.
     * @param {object} values - the values, keyed by hole name.
     * @returns {string} the filled copy.
     */
    function fill(template, values) {
      return String(template ?? '').replace(/\{(\w+)\}/g, (whole, name) =>
        values?.[name] === undefined ? whole : String(values[name]),
      )
    }

    /**
     * Turn a failure into something a reader can act on.
     *
     * The server speaks in short English keys (`forbidden`, `not found`,
     * `no report for 2026-12-01`), and a raw key in the error banner tells the
     * reader nothing about what to do next. Known keys become a sentence with
     * a way forward; anything else is passed through unchanged, because an
     * unknown message is more useful raw than replaced by a guess.
     * @param {unknown} cause - the thrown value.
     * @param {Function} t - locale lookup.
     * @returns {string} a message for the reader.
     */
    function describeError(cause, t) {
      const raw = String(cause?.message ?? cause ?? '').trim()
      const lower = raw.toLowerCase()
      if (lower.length === 0) return t('errGeneric')
      if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
        return t('errNetwork')
      }
      if (lower.includes('forbidden') || lower.includes('unauthorized')) return t('errForbidden')
      if (lower.startsWith('no report for')) return t('errNoReport')
      if (lower.includes('not found')) return t('errNotFound')
      if (lower.includes('calendar is only available on macos')) return t('errNoCalendar')
      if (lower.includes('not permitted') || lower.includes('-1743') || lower.includes('osascript')) {
        return t('errCalendar')
      }
      if (lower.includes('text is empty')) return t('errEmptyText')
      if (lower.includes('request body too large')) return t('errTooLarge')
      if (lower.includes('method not allowed') || lower.startsWith('unknown method')) return t('errMethod')
      if (lower.includes('the subprocess capability is not available')) return t('errNoSubprocess')
      if (lower.includes('target rejected the report')) return t('errPushRejected')
      if (lower.includes('push timed out')) return t('errPushTimeout')
      if (lower.includes('push url') || lower.includes('target url')) return t('errBadUrl')
      if (lower.includes('repository path is empty')) return t('errEmptyPath')
      if (lower.includes('must be hh:mm') || lower.includes('is not a clock time')) return t('errBadTime')
      if (lower.includes('must be yyyy-mm-dd') || lower.includes('is not a real calendar date')) {
        return t('errBadDate')
      }
      if (lower.includes('unknown entry kind') || lower.includes('unknown push kind')) return t('errBadKind')
      if (lower.startsWith('daily-report record:')) return t('errBadRecord')
      // A bare status line means the server answered without a reason, which
      // is a server-side failure rather than anything the reader did wrong.
      if (lower.startsWith('http ')) return t('errServer')
      return raw
    }

    /** The display name of a stored category; '' when the record has none. */
    const CATEGORY_KEYS = { work: 'categoryWork', study: 'categoryStudy', research: 'categoryResearch' }
    function categoryText(value, t) {
      const key = CATEGORY_KEYS[value]
      return key === undefined ? '' : t(key)
    }

    // ------------------------------------------------------------- markdown ---
    //
    // The report body is generated Markdown with a known, narrow vocabulary:
    // `#`/`##`/`###` headings, `- ` bullets (one level of nesting), `1. `
    // numbers, `|` tables, `> ` quotes and inline `code`/`**bold**`. A generic
    // Markdown library would be far more code than this, and the panel does not
    // want arbitrary HTML: the body is rendered as React elements, so nothing
    // from a session log can become markup.

    /** Split one line of inline Markdown into text/code/bold runs. */
    function inlineRuns(text) {
      const runs = []
      const pattern = /`([^`]+)`|\*\*([^*]+)\*\*/g
      let last = 0
      let match
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) runs.push({ kind: 'text', text: text.slice(last, match.index) })
        if (match[1] !== undefined) runs.push({ kind: 'code', text: match[1] })
        else runs.push({ kind: 'bold', text: match[2] })
        last = match.index + match[0].length
      }
      if (last < text.length) runs.push({ kind: 'text', text: text.slice(last) })
      return runs
    }

    /** Render inline Markdown as React children. */
    function inline(text, keyPrefix) {
      const runs = inlineRuns(text)
      if (runs.length === 1 && runs[0].kind === 'text') return text
      return runs.map((run, index) => {
        const key = `${keyPrefix}-${index}`
        if (run.kind === 'code') return h('code', { key, style: styles.inlineCode }, run.text)
        if (run.kind === 'bold') return h('strong', { key, style: styles.strong }, run.text)
        return run.text
      })
    }

    /** Whether a table line is the `| --- | --- |` separator. */
    function isTableSeparator(line) {
      return /^\s*\|?[\s:-]*-[\s:|-]*\|?\s*$/.test(line) && line.includes('-')
    }

    /** Split a table row into trimmed cells. */
    function splitRow(line) {
      const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
      return trimmed.split('|').map((cell) => cell.trim())
    }

    /**
     * Parse the report Markdown into a flat block list.
     * @param {string} source - the Markdown body.
     * @returns {Array<object>} blocks in document order.
     */
    function parseMarkdown(source) {
      const lines = String(source ?? '').split(/\r?\n/)
      const blocks = []
      let index = 0
      while (index < lines.length) {
        const line = lines[index]
        const trimmed = line.trim()
        if (trimmed.length === 0) {
          index += 1
          continue
        }
        // Table: a `|` line whose successor is the separator.
        if (trimmed.startsWith('|') && isTableSeparator(lines[index + 1] ?? '')) {
          const header = splitRow(trimmed)
          index += 2
          const rows = []
          while (index < lines.length && lines[index].trim().startsWith('|')) {
            rows.push(splitRow(lines[index].trim()))
            index += 1
          }
          blocks.push({ kind: 'table', header, rows })
          continue
        }
        const heading = /^(#{1,3})\s+(.*)$/.exec(trimmed)
        if (heading !== null) {
          blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] })
          index += 1
          continue
        }
        if (trimmed.startsWith('> ')) {
          const quoted = []
          while (index < lines.length && lines[index].trim().startsWith('> ')) {
            quoted.push(lines[index].trim().slice(2))
            index += 1
          }
          blocks.push({ kind: 'quote', text: quoted.join(' ') })
          continue
        }
        if (/^[-*]\s+/.test(trimmed)) {
          const items = []
          while (index < lines.length) {
            const current = lines[index]
            const currentTrimmed = current.trim()
            if (!/^[-*]\s+/.test(currentTrimmed)) break
            // A deeper indent is a child of the previous item.
            const nested = /^\s{2,}[-*]\s+/.test(current)
            const text = currentTrimmed.replace(/^[-*]\s+/, '')
            if (nested && items.length > 0) items[items.length - 1].children.push(text)
            else items.push({ text, children: [] })
            index += 1
          }
          blocks.push({ kind: 'list', items })
          continue
        }
        if (/^\d+\.\s+/.test(trimmed)) {
          const items = []
          while (index < lines.length && /^\d+\.\s+/.test(lines[index].trim())) {
            items.push(lines[index].trim().replace(/^\d+\.\s+/, ''))
            index += 1
          }
          blocks.push({ kind: 'ordered', items })
          continue
        }
        // Paragraph: consecutive plain lines.
        const paragraph = []
        while (index < lines.length) {
          const current = lines[index].trim()
          if (
            current.length === 0 ||
            current.startsWith('#') ||
            current.startsWith('> ') ||
            current.startsWith('|') ||
            /^[-*]\s+/.test(current) ||
            /^\d+\.\s+/.test(current)
          ) {
            break
          }
          paragraph.push(current)
          index += 1
        }
        if (paragraph.length > 0) blocks.push({ kind: 'paragraph', text: paragraph.join(' ') })
      }
      return blocks
    }

    /** Render one table block. */
    function tableBlock(block, key) {
      return h(
        'div',
        { key, style: styles.tableWrap },
        h(
          'table',
          { className: CLASS.table, style: styles.table },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              block.header.map((cell, column) => h('th', { key: column, style: styles.th }, inline(cell, `${key}-h${column}`))),
            ),
          ),
          h(
            'tbody',
            null,
            block.rows.map((row, rowIndex) =>
              h(
                'tr',
                { key: rowIndex, style: rowIndex % 2 === 1 ? styles.trAlt : undefined },
                row.map((cell, column) => h('td', { key: column, style: styles.td }, inline(cell, `${key}-r${rowIndex}c${column}`))),
              ),
            ),
          ),
        ),
      )
    }

    /** Render one list block. */
    function listBlock(block, key) {
      return h(
        'ul',
        { key, style: styles.ul },
        block.items.map((item, index) =>
          h(
            'li',
            { key: index, style: styles.li },
            inline(item.text, `${key}-i${index}`),
            item.children.length === 0
              ? null
              : h(
                  'ul',
                  { style: { ...styles.ul, marginTop: '2px', marginBottom: 0 } },
                  item.children.map((child, childIndex) =>
                    h('li', { key: childIndex, style: { ...styles.li, ...styles.liChild } }, inline(child, `${key}-i${index}c${childIndex}`)),
                  ),
                ),
          ),
        ),
      )
    }

    /** Render one block. */
    function renderBlock(block, key) {
      if (block.kind === 'heading') {
        const style = block.level === 1 ? styles.h1 : block.level === 2 ? styles.h2 : styles.h3
        return h('div', { key, style }, inline(block.text, key))
      }
      if (block.kind === 'table') return tableBlock(block, key)
      if (block.kind === 'list') return listBlock(block, key)
      if (block.kind === 'ordered') {
        return h(
          'ol',
          { key, style: styles.ol },
          block.items.map((item, index) => h('li', { key: index, style: styles.li }, inline(item, `${key}-${index}`))),
        )
      }
      if (block.kind === 'quote') return h('div', { key, style: styles.quote }, inline(block.text, key))
      return h('p', { key, style: styles.p }, inline(block.text, key))
    }

    /**
     * Render the whole report.
     *
     * A `##` heading starts a card and every block up to the next `##` belongs
     * to it: the report is a set of independent sections (done, doing, files,
     * errors, sessions, stats), and boxing each one is what makes a long day
     * scannable instead of a wall of lines.
     * @param {string} source - the Markdown body.
     * @returns {Array<*>} React children.
     */
    function renderReport(source) {
      const blocks = parseMarkdown(source)
      const sections = []
      let current = { title: '', blocks: [] }
      for (const block of blocks) {
        if (block.kind === 'heading' && block.level === 2) {
          if (current.title.length > 0 || current.blocks.length > 0) sections.push(current)
          current = { title: block.text, blocks: [] }
          continue
        }
        if (block.kind === 'heading' && block.level === 1) {
          // The report title is the page header's job, not a card.
          continue
        }
        current.blocks.push(block)
      }
      if (current.title.length > 0 || current.blocks.length > 0) sections.push(current)
      // The stats strip already shows these four numbers; the same lines again
      // as a card is noise.
      const visible = sections.filter((section) => section.title !== '数据概览')
      return visible.map((section, index) => {
        // Anything before the first `##` (the time window line) has no title to
        // hang a card on, so it renders as plain text instead of an empty box.
        // The untitled leading section is the window line (`00:00 – 24:00 ·
        // 2 个会话`). The day banner above the report states the same thing in
        // a form that also names the weekday, so it is dropped here.
        const kept = section.title.length === 0 ? section.blocks.filter((block) => block.kind !== 'quote') : section.blocks
        if (kept.length === 0 && section.title.length === 0) return null
        const blocks = kept.map((block, blockIndex) => renderBlock(block, `s${index}b${blockIndex}`))
        if (section.title.length === 0) return h('div', { key: `s${index}`, style: styles.cardless }, ...blocks)
        const tone = toneOf(section.title, index)
        return h(
          'section',
          {
            key: `s${index}`,
            style: {
              ...styles.card,
              // A wash of the section's own colour in the top third: enough to
              // tell two cards apart in peripheral vision, not enough to read as
              // a banner.
              backgroundImage: `linear-gradient(180deg, ${tintOf(tone, 7)} 0%, ${tintOf(tone, 0)} 46%)`,
            },
          },
          h(
            'div',
            { className: CLASS.cardTitle, style: styles.cardTitle },
            h('span', { key: 'dot', style: { ...styles.cardDot, background: tone } }),
            h('span', { key: 'text', style: { color: inkOf(tone) } }, section.title),
          ),
          blocks,
        )
      })
    }

    // ---------------------------------------------------------------- design ---
    //
    // One spacing scale and one radius scale, used everywhere. A panel that
    // mixes 6px and 8px gaps reads as accidental even when every individual
    // value is reasonable, so nothing below picks its own numbers.
    //
    // The resting look lives inline, next to the markup it belongs to. What
    // inline styles cannot say — hover, focus, the scrollbar — lives in one
    // injected stylesheet keyed by the class names below.
    const SPACE = { xs: '4px', sm: '8px', md: '12px', lg: '16px', xl: '24px' }
    const RADIUS = { sm: '6px', md: '9px', lg: '12px', pill: '999px' }

    /**
     * The colours each section is allowed to use.
     *
     * A card with a title only is a box with a label in it; a colour that means
     * the same thing every time ("green is what got finished") is what lets the
     * reader find that card without reading. Hues are mixed with
     * `label-primary` — near black in a light theme, near white in a dark one —
     * so one recipe stays readable on both instead of asking which theme is on.
     */
    const TONE = {
      brand: 'var(--dsw-alias-brand-primary)',
      green: '#0e9f6e',
      amber: '#d97706',
      sky: '#0284c7',
      violet: '#7c3aed',
      red: 'var(--dsw-alias-state-error-primary)',
    }
    const tintOf = (colour, percent) => `color-mix(in srgb, ${colour} ${percent}%, transparent)`
    const inkOf = (colour) => `color-mix(in srgb, ${colour} 74%, var(--dsw-alias-label-primary))`
    /** Colour is spent by meaning first, and by position only when it is left over. */
    const SECTION_TONES = [
      ['总结', 'brand'],
      ['工作', 'sky'],
      ['学习', 'amber'],
      ['个人研究', 'violet'],
      ['今日完成', 'green'],
      ['完成', 'green'],
      ['进行中', 'amber'],
      ['在做', 'sky'],
      ['改动文件', 'violet'],
      ['遇到的错误', 'red'],
      ['会话明细', 'brand'],
      ['备注', 'brand'],
    ]
    function toneOf(title, index) {
      const hit = SECTION_TONES.find((entry) => title.startsWith(entry[0]))
      const name = hit === undefined ? ['brand', 'sky', 'violet', 'green'][index % 4] : hit[1]
      return TONE[name]
    }

    /** The handful of hooks the injected stylesheet hangs on. */
    const CLASS = {
      root: 'dsh-dr-root',
      body: 'dsh-dr-body',
      primary: 'dsh-dr-primary',
      cardTitle: 'dsh-dr-card-title',
      item: 'dsh-dr-item',
      table: 'dsh-dr-table',
    }
    const STYLE_ID = 'dsh-daily-journal-panel'

    /**
     * The interactive states, and only those.
     *
     * `!important` is required because the resting colours are inline, and an
     * inline declaration outranks every class rule — so a hover rule has to
     * shout to be heard. The reduced-motion block is not decoration: this panel
     * sits beside a text editor someone reads in all day.
     */
    const PANEL_CSS = `
.dsh-dr-root button {
  transition: background .14s ease, color .14s ease, border-color .14s ease, box-shadow .14s ease;
}
.dsh-dr-root button:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover) !important;
  color: var(--dsw-alias-label-primary);
}
.dsh-dr-root button:active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-interactive-bg-hover)) !important;
}
.dsh-dr-root button:disabled { opacity: .42; cursor: default; }
.dsh-dr-root button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-dr-root .dsh-dr-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill)) !important;
  color: var(--dsw-alias-label-primary-inverted, #fff);
}
.dsh-dr-root select:hover:not(:disabled),
.dsh-dr-root input:hover:not(:disabled) { border-color: var(--dsw-alias-border-l3); }
.dsh-dr-root select:focus-visible,
.dsh-dr-root input:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
  box-shadow: 0 0 0 3px var(--dsw-alias-interactive-bg-hover);
}
.dsh-dr-root input::placeholder { color: var(--dsw-alias-label-tertiary); }
.dsh-dr-root .dsh-dr-item:hover {
  background: var(--dsw-alias-interactive-bg-hover) !important;
  border-color: var(--dsw-alias-border-l2) !important;
}
.dsh-dr-root .dsh-dr-table tbody tr:hover td { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-dr-root .dsh-dr-table tbody tr:last-child td { border-bottom: 0; }
.dsh-dr-body { scrollbar-width: thin; scrollbar-color: var(--dsw-alias-border-l3) transparent; }
.dsh-dr-body::-webkit-scrollbar { width: 9px; height: 9px; }
.dsh-dr-body::-webkit-scrollbar-track { background: transparent; }
.dsh-dr-body::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 999px;
  background: var(--dsw-alias-border-l3);
  background-clip: content-box;
}
.dsh-dr-body::-webkit-scrollbar-thumb:hover {
  background: var(--dsw-alias-border-l4);
  background-clip: content-box;
}
@media (prefers-reduced-motion: reduce) {
  .dsh-dr-root button { transition: none; }
}
`

    /**
     * Put that stylesheet in the page once.
     *
     * Guarded for the places the panel runs without a real document: the `vm`
     * test harness hands over only `document.baseURI`, and a Host that renders
     * to a string has no head to append to.
     *
     * An existing sheet is rewritten rather than skipped: a hot-reloaded bundle
     * re-runs `apply` with new rules, and leaving the old text in place would
     * silently keep the previous look.
     */
    function installPanelCss() {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return
      const existing = typeof document.getElementById === 'function' ? document.getElementById(STYLE_ID) : null
      const element = existing ?? document.createElement('style')
      element.id = STYLE_ID
      element.textContent = PANEL_CSS
      if (existing !== null) return
      const host = document.head ?? document.documentElement
      if (host !== undefined && host !== null) host.appendChild(element)
    }

    const styles = {
      // -- shell ---------------------------------------------------------
      root: {
        display: 'flex',
        flexDirection: 'column',
        flex: '1 1 auto',
        width: '100%',
        height: '100%',
        minHeight: 0,
        minWidth: 0,
        fontFamily: 'var(--dsw-font-family)',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-base)',
        WebkitFontSmoothing: 'antialiased',
      },

      // -- toolbar -------------------------------------------------------
      // The actions are grouped by what they act on (this day / the report /
      // delivery), not laid out as one flat row: seven identical buttons in a
      // line make the reader parse all seven before acting.
      header: {
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: `${SPACE.md} ${SPACE.lg} ${SPACE.sm}`,
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-base)',
      },
      headerRow: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
      },
      headerSpacer: { flex: '1 1 auto' },
      group: {
        display: 'flex',
        alignItems: 'center',
        gap: '2px',
        padding: '3px',
        borderRadius: RADIUS.md,
        background: 'var(--dsw-alias-bg-layer-1)',
        boxShadow: 'inset 0 0 0 1px var(--dsw-alias-border-l1)',
      },
      select: {
        height: '26px',
        borderRadius: RADIUS.sm,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 'var(--dsw-font-xxs-12)',
        padding: '0 5px',
        cursor: 'pointer',
      },
      // The life-area pills under one directory. They wrap instead of
      // scrolling: three short words always fit a 380px sidebar on one line.
      chips: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '4px',
        marginTop: '4px',
      },
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        height: '21px',
        padding: '0 8px',
        borderRadius: RADIUS.pill,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: 'var(--dsw-font-xxxs-11)',
        lineHeight: 1,
        cursor: 'pointer',
      },
      // The day picker is the one control every action below depends on, and
      // its labels carry the day's size ("2 会话 · 24 文件"). It gets a line of
      // its own: sharing that line with the buttons clipped the label at 380px.
      dateSelect: {
        flex: '1 1 100%',
        height: '30px',
        padding: '0 8px',
        fontWeight: 500,
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      button: {
        height: '26px',
        padding: `0 ${SPACE.sm}`,
        borderRadius: RADIUS.sm,
        border: '1px solid transparent',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 'var(--dsw-font-xxs-12)',
        fontWeight: 500,
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      },
      primary: {
        border: '1px solid var(--dsw-alias-button-primary-fill)',
        // A top-lit gradient and a real shadow: the one button that does the
        // work should sit above the surface, not be painted on it.
        background: 'var(--dsw-alias-button-primary-fill)',
        backgroundImage:
          'linear-gradient(180deg, color-mix(in srgb, #fff 18%, transparent) 0%, transparent 58%)',
        // Not `#fff`: the theme's primary fill is near-white in dark mode, so a
        // hard-coded white label would disappear exactly where it matters most.
        color: 'var(--dsw-alias-label-primary-inverted, #fff)',
        fontWeight: 600,
        boxShadow: '0 1px 2px rgba(15,17,21,.18), 0 6px 14px -8px rgba(15,17,21,.45)',
      },
      ghost: {
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-secondary)',
      },
      toggleOn: {
        // Open says so in colour as well as in the caret: the three expanders
        // sit next to three action buttons and have to be told apart at a
        // glance, not by reading their labels.
        background: tintOf(TONE.brand, 10),
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 600,
        boxShadow: `inset 0 0 0 1px ${tintOf(TONE.brand, 24)}`,
      },
      // The three expanders sit furthest from the content they open, so they
      // need to look like disclosures rather than like labels: a pill, a count
      // badge, and a caret that points at the panel they will unfold.
      toggle: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        padding: '0 8px',
        borderRadius: RADIUS.pill,
      },
      count: {
        minWidth: '16px',
        height: '16px',
        padding: '0 4px',
        borderRadius: RADIUS.pill,
        background: 'var(--dsw-alias-bg-layer-1)',
        boxShadow: 'inset 0 0 0 1px var(--dsw-alias-border-l1)',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: '10px',
        lineHeight: '16px',
        textAlign: 'center',
        fontVariantNumeric: 'tabular-nums',
      },
      countOn: {
        background: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-label-primary-inverted, #fff)',
        boxShadow: 'none',
      },
      caret: { fontSize: '9px', lineHeight: 1, opacity: 0.6 },

      // -- body ----------------------------------------------------------
      body: {
        flex: '1 1 auto',
        minHeight: 0,
        overflow: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        padding: `${SPACE.lg} ${SPACE.lg} ${SPACE.xl}`,
        // A hair of tone under the cards: without it white cards on white page
        // read as one flat sheet, and the shadows have nothing to sit on.
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      // An empty day is the panel's first impression every morning, so it gets
      // a frame and the date's own number instead of one grey sentence.
      hint: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '7px',
        padding: `26px ${SPACE.lg} 24px`,
        borderRadius: RADIUS.lg,
        // Not dashed and not grey: an empty day is the panel's first impression
        // most mornings, and a dashed placeholder reads as "broken".
        border: `1px solid ${tintOf(TONE.brand, 16)}`,
        background: 'var(--dsw-alias-bg-layer-2)',
        boxShadow: '0 1px 2px rgba(15,17,21,.05), 0 10px 24px -18px rgba(15,17,21,.35)',
        backgroundImage: `linear-gradient(180deg, ${tintOf(TONE.brand, 4)} 0%, transparent 68%)`,
        textAlign: 'center',
      },
      emptyDay: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        // `12-14`, not `14`: a bare day number in a panel that can sit on any
        // month is a riddle.
        width: '58px',
        height: '48px',
        marginBottom: SPACE.xs,
        borderRadius: RADIUS.md,
        border: `1px solid ${tintOf(TONE.brand, 26)}`,
        background: `linear-gradient(180deg, ${tintOf(TONE.brand, 12)} 0%, ${tintOf(TONE.brand, 3)} 100%)`,
        fontSize: '15px',
        fontWeight: 700,
        fontVariantNumeric: 'tabular-nums',
        letterSpacing: '-.02em',
        color: inkOf(TONE.brand),
      },
      emptyText: {
        fontSize: '12.5px',
        color: 'var(--dsw-alias-label-primary)',
        lineHeight: 1.6,
      },
      emptySub: {
        fontSize: 'var(--dsw-font-xxxs-11)',
        color: 'var(--dsw-alias-label-tertiary)',
      },

      // -- day banner ----------------------------------------------------
      // The report's own `# 日报 · <date>` heading is dropped when the Markdown
      // is parsed (it would be a second title under the page heading), so the
      // day has to be stated here or the reader cannot tell which day they are
      // looking at. It is a banner rather than a line of text because it is the
      // one piece of context that has to survive scrolling.
      dayBar: {
        display: 'flex',
        alignItems: 'center',
        gap: SPACE.sm,
        flexWrap: 'wrap',
        padding: `13px ${SPACE.lg}`,
        borderRadius: RADIUS.lg,
        // The day is what the whole report is about, so it is the one block
        // painted in the brand colour instead of a tint of it: on a page of
        // white cards, a solid band is what the eye lands on first. It flips
        // with the theme for free — the brand fill is near black in light mode
        // and near white in dark — so the inverted label stays readable.
        background: 'var(--dsw-alias-brand-primary)',
        backgroundImage:
          'linear-gradient(120deg, color-mix(in srgb, #fff 12%, transparent) 0%, transparent 46%)',
        border: '1px solid transparent',
        color: 'var(--dsw-alias-label-primary-inverted, #fff)',
        boxShadow: '0 2px 4px rgba(15,17,21,.12), 0 12px 26px -16px rgba(15,17,21,.55)',
      },
      dayValue: {
        fontSize: '18px',
        fontWeight: 700,
        letterSpacing: '-.03em',
        fontVariantNumeric: 'tabular-nums',
      },
      dayMeta: {
        fontSize: 'var(--dsw-font-xxxs-11)',
        color: 'color-mix(in srgb, var(--dsw-alias-label-primary-inverted, #fff) 72%, transparent)',
      },
      dayToday: {
        fontSize: 'var(--dsw-font-xxxs-11)',
        fontWeight: 700,
        letterSpacing: '.02em',
        padding: '2px 8px',
        borderRadius: RADIUS.pill,
        color: 'var(--dsw-alias-label-primary-inverted, #fff)',
        background: 'color-mix(in srgb, var(--dsw-alias-label-primary-inverted, #fff) 20%, transparent)',
      },

      // -- stats ---------------------------------------------------------
      stats: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(76px, 1fr))',
        gap: SPACE.sm,
      },
      stat: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '1px',
        padding: `10px ${SPACE.sm} 8px`,
        borderRadius: RADIUS.lg,
        // The tint and the frame come from the caller, one colour per number.
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1)',
        boxShadow: '0 1px 2px rgba(15,17,21,.05)',
      },
      statValue: {
        fontSize: '20px',
        fontWeight: 700,
        lineHeight: 1.2,
        letterSpacing: '-.03em',
        fontVariantNumeric: 'tabular-nums',
      },
      statLabel: {
        fontSize: 'var(--dsw-font-xxxs-11)',
        color: 'var(--dsw-alias-label-secondary)',
      },

      // -- section cards -------------------------------------------------
      card: {
        display: 'flex',
        flexDirection: 'column',
        gap: '9px',
        padding: `13px ${SPACE.lg} 15px`,
        borderRadius: RADIUS.lg,
        // White on the tinted body: a card that is the same colour as the page
        // is a heading with a border drawn round it.
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1)',
        boxShadow: '0 1px 2px rgba(15,17,21,.05), 0 10px 24px -18px rgba(15,17,21,.35)',
      },
      cardTitle: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        fontSize: '13px',
        fontWeight: 600,
        letterSpacing: '.01em',
        color: 'var(--dsw-alias-label-primary)',
      },
      cardDot: {
        width: '7px',
        height: '7px',
        flex: '0 0 auto',
        borderRadius: '50%',
      },
      cardless: { padding: `0 ${SPACE.xs}`, color: 'var(--dsw-alias-label-tertiary)' },

      // -- markdown ------------------------------------------------------
      md: { fontSize: '12.5px', lineHeight: 1.8, color: 'var(--dsw-alias-label-primary)' },
      p: { margin: `0 0 ${SPACE.sm}`, lineHeight: 1.8 },
      h1: { margin: `${SPACE.md} 0 ${SPACE.sm}`, fontSize: 'var(--dsw-font-m-14, 14px)', fontWeight: 600, letterSpacing: '-.01em' },
      h2: { margin: `${SPACE.md} 0 ${SPACE.sm}`, fontSize: 'var(--dsw-font-xxs-12)', fontWeight: 600 },
      h3: { margin: `${SPACE.sm} 0 ${SPACE.xs}`, fontSize: 'var(--dsw-font-xxs-12)', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
      ul: { margin: `0 0 ${SPACE.sm}`, paddingLeft: '18px' },
      ol: { margin: `0 0 ${SPACE.sm}`, paddingLeft: '18px' },
      li: { margin: '3px 0', lineHeight: 1.75 },
      liChild: { margin: '3px 0', paddingLeft: SPACE.md, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary)' },
      quote: {
        margin: `0 0 ${SPACE.sm}`,
        padding: `${SPACE.xs} ${SPACE.md}`,
        borderLeft: '3px solid var(--dsw-alias-border-l3)',
        borderRadius: `0 ${RADIUS.sm} ${RADIUS.sm} 0`,
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
      },
      inlineCode: {
        padding: '1px 5px',
        borderRadius: '5px',
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1)',
        fontFamily: 'var(--dsw-font-mono)',
        fontSize: '0.94em',
        color: 'var(--dsw-alias-label-primary)',
      },
      strong: { fontWeight: 600 },

      // -- tables --------------------------------------------------------
      tableWrap: {
        overflowX: 'auto',
        margin: `0 0 ${SPACE.sm}`,
        borderRadius: RADIUS.sm,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-base)',
      },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 'var(--dsw-font-xxs-12)' },
      th: {
        textAlign: 'left',
        padding: `6px ${SPACE.sm}`,
        borderBottom: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
        fontWeight: 600,
        whiteSpace: 'nowrap',
      },
      td: {
        padding: `6px ${SPACE.sm}`,
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        verticalAlign: 'top',
      },
      trAlt: { background: 'var(--dsw-alias-bg-layer-1)' },

      // -- management panels ---------------------------------------------
      panel: {
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: `14px ${SPACE.lg} 16px`,
        borderRadius: RADIUS.lg,
        // Same surface as a report card: the three management panes are part of
        // the same page, not a different kind of thing.
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1)',
        boxShadow: '0 1px 2px rgba(15,17,21,.05), 0 10px 24px -18px rgba(15,17,21,.35)',
      },
      panelTitle: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        fontSize: '13px',
        fontWeight: 600,
      },
      panelHint: {
        fontSize: 'var(--dsw-font-xxxs-11)',
        color: 'var(--dsw-alias-label-tertiary)',
        lineHeight: 1.6,
      },
      item: {
        display: 'flex',
        alignItems: 'center',
        gap: SPACE.sm,
        padding: `${SPACE.sm} 10px`,
        borderRadius: RADIUS.md,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        transition: 'background .14s ease, border-color .14s ease',
      },
      itemMain: { flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' },
      itemTitle: {
        fontSize: 'var(--dsw-font-xxs-12)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      itemMeta: {
        fontSize: 'var(--dsw-font-xxxs-11)',
        color: 'var(--dsw-alias-label-tertiary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      badge: {
        flex: '0 0 auto',
        padding: '1px 7px',
        borderRadius: RADIUS.pill,
        border: '1px solid var(--dsw-alias-border-l1)',
        fontSize: 'var(--dsw-font-xxxs-11)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      badgeOk: {
        color: 'var(--dsw-alias-state-success-primary)',
        borderColor: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 32%, transparent)',
      },
      badgeBad: {
        color: 'var(--dsw-alias-state-error-primary)',
        borderColor: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 32%, transparent)',
      },
      smallButton: {
        flex: '0 0 auto',
        height: '24px',
        padding: `0 ${SPACE.sm}`,
        borderRadius: RADIUS.sm,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: 'var(--dsw-font-xxxs-11)',
        cursor: 'pointer',
      },

      // -- notices -------------------------------------------------------
      // These sit outside the scrolling body, so they carry their own horizontal
      // margin to line up with the body's padding.
      error: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: SPACE.sm,
        margin: `${SPACE.sm} ${SPACE.lg} 0`,
        padding: `9px 10px`,
        borderRadius: RADIUS.md,
        fontSize: 'var(--dsw-font-xxs-12)',
        lineHeight: 1.6,
        color: 'var(--dsw-alias-state-error-primary)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent)',
        border: '1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 34%, transparent)',
        borderLeft: '3px solid var(--dsw-alias-state-error-primary)',
      },
      errorText: { flex: '1 1 auto', lineHeight: 1.55, wordBreak: 'break-word' },
      status: {
        display: 'flex',
        alignItems: 'center',
        gap: SPACE.sm,
        margin: `${SPACE.sm} ${SPACE.lg} 0`,
        padding: `6px 10px`,
        borderRadius: RADIUS.md,
        fontSize: 'var(--dsw-font-xxxs-11)',
        color: 'var(--dsw-alias-label-secondary)',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l1)',
      },

      // -- forms ---------------------------------------------------------
      // A narrow sidebar gives an input about 120px next to a select and two
      // buttons, which is too little to type a path into. The input therefore
      // gets a row of its own and the controls sit under it, right-aligned.
      form: { display: 'flex', flexDirection: 'column', gap: '6px' },
      formInput: {
        width: '100%',
        boxSizing: 'border-box',
        height: '30px',
        borderRadius: RADIUS.md,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 'var(--dsw-font-xxs-12)',
        padding: `0 10px`,
      },
      formActions: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: SPACE.xs },

      // -- hints ---------------------------------------------------------
      notice: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: SPACE.sm,
        flexWrap: 'wrap',
        padding: `6px 10px`,
        borderRadius: RADIUS.md,
        fontSize: 'var(--dsw-font-xxxs-11)',
        color: 'var(--dsw-alias-label-secondary)',
        background: tintOf(TONE.brand, 5),
        border: `1px solid ${tintOf(TONE.brand, 10)}`,
        // The accent has to come after `border` — the shorthand would otherwise
        // reset the left edge — and it is a whole step darker than the frame,
        // because a rule the same weight as the border is invisible.
        borderLeft: `3px solid ${tintOf(TONE.brand, 45)}`,
      },
      noticeText: { flex: '1 1 auto', minWidth: 0, lineHeight: 1.55 },

      // -- full page -----------------------------------------------------
      page: {
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'var(--dsw-font-family)',
      },
      pageHeader: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: SPACE.md,
        padding: `14px ${SPACE.lg}`,
        // A full page states its own title above the panel's toolbar, so the
        // two headers must not read as one undifferentiated block.
        borderBottom: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-base)',
      },
      pageHeading: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
      pageTitle: {
        fontSize: 'var(--dsw-font-l-16, 16px)',
        fontWeight: 600,
        letterSpacing: '-.02em',
      },
      pageSubtitle: {
        fontSize: 'var(--dsw-font-xxxs-11)',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      pageBody: { flex: '1 1 auto', minHeight: 0, display: 'flex' },
    }

    /**
     * One row of a management list: a title, a quiet second line, and actions.
     *
     * Shared by the push targets, the git directories and the hand-written
     * entries so the three panels cannot drift apart visually.
     */
    function ItemRow(props) {
      const main = [
        h('div', { key: 'title', style: styles.itemTitle, title: props.title }, props.title),
        props.meta === undefined || props.meta.length === 0
          ? null
          : h('div', { key: 'meta', style: styles.itemMeta, title: props.meta }, props.meta),
      ]
      if (props.chips !== undefined && props.chips !== null) main.push(props.chips)
      const children = [h('div', { key: 'main', style: styles.itemMain }, main)]
      if (props.badge !== undefined && String(props.badge).length > 0) {
        const tone = props.badgeOk === true ? styles.badgeOk : props.badgeOk === false ? styles.badgeBad : undefined
        children.push(h('span', { key: 'badge', style: { ...styles.badge, ...(tone ?? {}) } }, String(props.badge)))
      }
      if (typeof props.onRemove === 'function') {
        children.push(
          h(
            'button',
            { key: 'remove', type: 'button', style: styles.smallButton, disabled: props.busy, onClick: () => props.onRemove() },
            props.removeLabel,
          ),
        )
      }
      return h('div', { key: props.key, className: CLASS.item, style: styles.item }, children)
    }

    /** Each life area wears the same colour in the report and on its chips. */
    const CATEGORY_TONES = { work: TONE.sky, study: TONE.amber, research: TONE.violet }

    /**
     * Three toggleable pills for one directory's life areas.
     *
     * None lit means "guess from the path". Several may be lit at once: a side
     * project can be both study and personal research, and a day that touched
     * it then lists it under both headings.
     */
    function CategoryChips(props) {
      const t = props.t
      const chosen = Array.isArray(props.value) ? props.value : []
      return h(
        'div',
        { key: 'chips', role: 'group', title: t('categoryHint'), style: styles.chips },
        ...Object.entries(CATEGORY_KEYS).map(([key, labelKey]) => {
          const on = chosen.includes(key)
          const tone = CATEGORY_TONES[key] ?? TONE.brand
          const style = on
            ? {
                ...styles.chip,
                color: inkOf(tone),
                background: tintOf(tone, 14),
                borderColor: tintOf(tone, 46),
                boxShadow: `inset 0 0 0 1px ${tintOf(tone, 22)}`,
              }
            : styles.chip
          return h(
            'button',
            {
              key,
              type: 'button',
              disabled: props.disabled === true,
              'aria-pressed': on,
              style,
              onClick: () => props.onToggle?.(key),
            },
            t(labelKey),
          )
        }),
      )
    }

    /** A titled panel with a hint line, wrapping one management list. */
    function PanelSection(props) {
      const tone = props.tone ?? TONE.brand
      return h(
        'section',
        { style: styles.panel },
        h(
          'div',
          { key: 'title', style: styles.panelTitle },
          h('span', { key: 'dot', style: { ...styles.cardDot, background: tone } }),
          h('span', { key: 'text', style: { color: inkOf(tone) } }, props.title),
        ),
        props.hint === undefined ? null : h('div', { key: 'hint', style: styles.panelHint }, props.hint),
        props.children,
      )
    }

    /** The four headline numbers, in a grid that reflows on a narrow panel. */
    function Stats(props) {
      const t = props.t
      const stats = props.stats ?? {}
      const cells = [
        { key: 'sessions', value: stats.sessions, label: t('statsSessions'), tone: TONE.sky },
        { key: 'turns', value: stats.turns, label: t('statsTurns'), tone: TONE.violet },
        { key: 'files', value: stats.filesChanged, label: t('statsFiles'), tone: TONE.amber },
        { key: 'commits', value: stats.commits, label: t('statsCommits'), tone: TONE.green },
      ]
      return h(
        'div',
        { style: styles.stats },
        cells.map((cell) =>
          h(
            'div',
            {
              key: cell.key,
              style: {
                ...styles.stat,
                background: `linear-gradient(180deg, ${tintOf(cell.tone, 14)} 0%, ${tintOf(cell.tone, 3)} 100%)`,
                borderColor: tintOf(cell.tone, 28),
              },
            },
            h(
              'span',
              { key: 'v', style: { ...styles.statValue, color: inkOf(cell.tone) } },
              String(Number.isFinite(cell.value) ? cell.value : 0),
            ),
            h('span', { key: 'l', style: styles.statLabel }, cell.label),
          ),
        ),
      )
    }
    /**
     * The panel body.
     *
     * Three concerns live here and are kept visually separate: the day being
     * read (date picker and the report itself), the tools that act on it
     * (build, export, push), and the three lists that feed it (git directories,
     * hand-written entries, push targets). Only the first is always on screen;
     * the lists open on demand, because a report is read far more often than
     * the plumbing is adjusted.
     */
    function Panel(props) {
      const t = props.t
      const [reports, setReports] = useState([])
      const [date, setDate] = useState('')
      const [record, setRecord] = useState(undefined)
      /** The day the loaded record belongs to; '' while nothing is loaded. */
      const [loadedDate, setLoadedDate] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [status, setStatus] = useState('')
      const [loaded, setLoaded] = useState(false)
      const [format, setFormat] = useState('md')
      const [targets, setTargets] = useState([])
      const [repos, setRepos] = useState([])
      const [repoStatus, setRepoStatus] = useState({})
      const [entries, setEntries] = useState([])
      const [pane, setPane] = useState('')
      const [newUrl, setNewUrl] = useState('')
      const [newKind, setNewKind] = useState('webhook')
      const [newPath, setNewPath] = useState('')
      const [newText, setNewText] = useState('')
      const [newEntryKind, setNewEntryKind] = useState('done')
      const [newEntryCategory, setNewEntryCategory] = useState('work')
      /** The host-side settings, so the panel can say when a report is due. */
      const [settings, setSettings] = useState(undefined)

      /** Run one mutating action with shared busy/error handling. */
      const act = useCallback(
        async (label, run) => {
          setBusy(true)
          setError('')
          setStatus(label)
          try {
            const message = await run()
            setStatus(typeof message === 'string' ? message : '')
          } catch (cause) {
            setError(describeError(cause, t))
            setStatus('')
          } finally {
            setBusy(false)
          }
        },
        [t],
      )

      const refresh = useCallback(async () => {
        const result = await call('list')
        const rows = Array.isArray(result.reports) ? result.reports : []
        setReports(rows)
        // Open on the day worth reading: today when it has a report, else
        // yesterday when it has one, else today (an empty today is the one
        // case where the panel should ask to be filled). Landing on the newest
        // stored report instead would silently show yesterday while the
        // reader believes they asked for today.
        setDate((current) => current || preferredDate(rows))
        setLoaded(true)
      }, [])

      const loadTargets = useCallback(async () => {
        const result = await call('targets')
        setTargets(Array.isArray(result.targets) ? result.targets : [])
      }, [])

      const loadRepos = useCallback(async () => {
        const result = await call('repos')
        setRepos(Array.isArray(result.repos) ? result.repos : [])
      }, [])

      /**
       * Read the host-side settings.
       *
       * A panel that never says when the next report is due makes an empty
       * day look like a bug: the reader cannot tell "not built yet" from
       * "will never be built". The endpoint may be missing on an older host,
       * which is not worth an error banner — the panel just stays quiet.
       */
      const loadSettings = useCallback(async () => {
        const result = await call('config')
        setSettings(result.config ?? {})
      }, [])

      const loadEntries = useCallback(async (day) => {
        if (typeof day !== 'string' || day.length === 0) {
          setEntries([])
          return
        }
        const result = await call(`entries?date=${encodeURIComponent(day)}`)
        setEntries(Array.isArray(result.entries) ? result.entries : [])
      }, [])

      const load = useCallback(async (day) => {
        if (typeof day !== 'string' || day.length === 0) {
          setRecord(undefined)
          setLoadedDate('')
          return
        }
        const result = await callOrNull(`get?date=${encodeURIComponent(day)}`)
        setRecord(result?.report)
        setLoadedDate(day)
      }, [])

      useEffect(() => {
        void refresh().catch((cause) => {
          setError(describeError(cause, t))
          // Stop pretending to load: the banner already says what went wrong,
          // and a card that reads 「加载中」 forever looks like a hung panel.
          setLoaded(true)
        })
      }, [refresh])

      useEffect(() => {
        void loadTargets().catch(() => {
          // A missing endpoint is not worth an error banner.
        })
        void loadRepos().catch(() => {})
        void loadSettings().catch(() => {})
      }, [loadRepos, loadSettings, loadTargets])

      useEffect(() => {
        void load(date).catch((cause) => setError(describeError(cause, t)))
        void loadEntries(date).catch(() => {})
      }, [date, load, loadEntries])

      /**
       * Rebuild one day and show the result.
       *
       * The freshly built record is put on screen directly. Relying on the
       * `date` effect to reload it would leave the panel showing the previous
       * build whenever the selected date did not change — which is exactly the
       * common case of pressing "生成" twice.
       */
      const build = (day) =>
        act(t('workingBuild'), async () => {
          const target = typeof day === 'string' && day.length > 0 ? day : date
          if (target.length === 0) return ''
          const result = await call('build', { date: target })
          if (result.report !== undefined) setRecord(result.report)
          await refresh()
          if (typeof result.report?.date === 'string') setDate(result.report.date)
          await loadEntries(target)
          // A build that silently returns to the idle state is indistinguishable
          // from a build that did nothing, so it always reports what it found.
          const stats = result.report?.stats
          if (stats === undefined) return `${t('built')} ${target}`
          return `${t('built')} ${result.report.date ?? target} · ${stats.sessions} ${t('statsSessions')} · ${stats.turns} ${t('statsTurns')} · ${stats.filesChanged} ${t('statsFiles')} · ${stats.commits} ${t('statsCommits')}`
        })

      const exportIt = () =>
        act(t('workingExport'), async () => {
          if (date.length === 0) return ''
          const result = await call('export', { date, sessionId: props.sessionId, format })
          return `${t('exportedTo')} ${result.file}`
        })

      const exportIcs = () =>
        act(t('workingCalendar'), async () => {
          if (date.length === 0) return ''
          const result = await call('ics', { date, sessionId: props.sessionId })
          // The file is written either way, so say which half failed rather
          // than one blanket "done": the usual cause is a missing automation
          // permission, and the message names it.
          if (result.calendar !== undefined && result.calendar.ok === false) {
            return `${t('icsFailed')}:${result.calendar.error ?? '?'} · ${t('icsTo')} ${result.file}`
          }
          return `${t('icsTo')} ${result.file}`
        })

      const pushIt = () =>
        act(t('workingPush'), async () => {
          if (date.length === 0) return ''
          if (targets.length === 0) return t('noPushTargets')
          const result = await call('push', { date })
          const rows = Array.isArray(result.results) ? result.results : []
          if (rows.length === 0) return t('pushed')
          return rows.map((row) => `${row.target}: ${row.ok ? 'ok' : row.error}`).join(' · ')
        })

      const addTarget = () =>
        act(t('workingSave'), async () => {
          if (newUrl.trim().length === 0) return ''
          await call('targets', { kind: newKind, url: newUrl.trim() })
          setNewUrl('')
          await loadTargets()
          return t('saved')
        })

      const removeTarget = (id) =>
        act(t('workingRemove'), async () => {
          await call('targets', { op: 'remove', id })
          await loadTargets()
          return t('removed')
        })

      const addRepo = () =>
        act(t('workingSave'), async () => {
          if (newPath.trim().length === 0) return ''
          await call('repos', { path: newPath.trim() })
          setNewPath('')
          await loadRepos()
          return t('saved')
        })

      const removeRepo = (id) =>
        act(t('workingRemove'), async () => {
          await call('repos', { op: 'remove', id })
          await loadRepos()
          return t('removed')
        })

      /**
       * Change which life areas one directory belongs to. A directory may be in
       * several at once. The server re-renders every stored report it appears
       * in, so the panel reloads the day it is showing instead of leaving the
       * old wording on screen.
       */
      const setRepoCategories = (repo, categories) =>
        act(t('workingSave'), async () => {
          await call('repos', { id: repo.id, path: repo.path, categories })
          await Promise.all([loadRepos(), load(date)])
          return t('saved')
        })

      /** Flip one life area on or off for a directory, leaving the others as they are. */
      const toggleRepoCategory = (repo, key) => {
        const current = Array.isArray(repo.categories) ? repo.categories : []
        const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
        return setRepoCategories(repo, next)
      }

      const checkRepos = () =>
        act(t('checking'), async () => {
          const result = await call('repos', { op: 'check' })
          const map = {}
          for (const row of Array.isArray(result.status) ? result.status : []) map[row.path] = row
          setRepoStatus(map)
          return ''
        })

      const addEntry = () =>
        act(t('workingSave'), async () => {
          if (newText.trim().length === 0 || date.length === 0) return ''
          await call('entries', { date, kind: newEntryKind, text: newText.trim(), category: newEntryCategory })
          setNewText('')
          await Promise.all([loadEntries(date), load(date), refresh()])
          return t('saved')
        })

      const removeEntry = (id) =>
        act(t('workingRemove'), async () => {
          await call('entries', { op: 'remove', date, id })
          await Promise.all([loadEntries(date), load(date), refresh()])
          return t('removed')
        })

      const options = useMemo(() => {
        const seen = new Set(reports.map((row) => row.date))
        const today = dateKey(Date.now())
        if (!seen.has(today)) seen.add(today)
        return [...seen].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
      }, [reports])

      /**
       * What the date picker shows for each day.
       *
       * A bare list of dates makes the reader open every one of them to find
       * out which days are worth reading. Each option therefore carries what
       * the day holds — how many sessions and files went into it — and the
       * days without a report say so, so an empty day is visible before it is
       * clicked rather than after.
       */
      const dayLabels = useMemo(() => {
        const byDate = new Map()
        for (const row of reports) byDate.set(row.date, row)
        const labels = new Map()
        for (const day of options) {
          const row = byDate.get(day)
          if (row === undefined) {
            labels.set(day, `${day} · ${t('noReportShort')}`)
            continue
          }
          const sessions = row.stats?.sessions ?? 0
          const files = row.stats?.filesChanged ?? 0
          const size = `${sessions} ${t('statsSessions')}`
          const touched = files > 0 ? ` · ${files} ${t('statsFiles')}` : ''
          labels.set(day, `${day} · ${size}${touched}`)
        }
        return labels
      }, [options, reports, t])

      const disabled = busy
      const noDate = date.length === 0

      /**
       * Whether the selected day has a report to act on.
       *
       * Export, Calendar and push all need a stored report; the server
       * answers "no report for <date>" and the buttons look like they failed.
       * Disabling them up front — with the reason in the tooltip — turns a
       * confusing error into an obvious next step.
       */
      const hasReport = record !== undefined && loadedDate === date
      const noReport = !noDate && !hasReport

      // What the day banner says. The time range comes from the record itself
      // when it exists (it is the window the report actually covers) and is
      // omitted while there is nothing to read.
      const bannerDay = record?.date ?? date
      const dayInfo = describeDay(bannerDay, t)
      const dayBanner = {
        date: bannerDay,
        weekday: dayInfo.weekday,
        relative: dayInfo.relative,
        range:
          Number.isFinite(record?.from) && Number.isFinite(record?.to)
            ? `${clockKey(record.from)} – ${clockKey(record.to) === '00:00' ? '24:00' : clockKey(record.to)}`
            : '',
        // When the stored report was last written. A daily report that was
        // rebuilt five minutes ago is a different document from one built
        // yesterday morning, and the reader cannot tell them apart otherwise.
        updated:
          Number.isFinite(record?.updatedAt) && record.updatedAt > 0 ? `${t('updatedAt')} ${clockKey(record.updatedAt)}` : '',
      }

      /**
       * How the last delivery went.
       *
       * Push happens in the background on a schedule, so the panel is often
       * the only place where the outcome is visible. The newest push is
       * reported with the target it went to and whether it landed.
       */
      const pushLine = (() => {
        const pushes = Array.isArray(record?.pushes) ? record.pushes : []
        if (pushes.length === 0) return ''
        const last = pushes[pushes.length - 1]
        const outcome = last?.ok === false ? t('pushFailed') : t('pushOk')
        const reason = last?.ok === false && last.error ? ` (${last.error})` : ''
        return `${t('pushLine')}: ${last?.target ?? '?'} · ${outcome}${reason}`
      })()

      /**
       * When the next report is due.
       *
       * The schedule lives in the host's configuration, so the panel has to
       * ask for it. Saying it out loud turns "the report is missing" from a
       * mystery into "it comes at nine tomorrow" — and when the schedule is
       * switched off, it says that too, because a missing report then has an
       * obvious cause.
       */
      const scheduleLine = (() => {
        if (settings === undefined) return ''
        // An endpoint that answered without the schedule is not evidence that
        // the schedule is off, so the panel stays quiet instead of saying
        // something it does not know.
        if (settings.scheduleEnabled === undefined) return ''
        if (settings.scheduleEnabled !== true) return t('scheduleOff')
        const time = typeof settings.scheduleTime === 'string' ? settings.scheduleTime : ''
        if (time.length === 0) return t('scheduleUnknown')
        return fill(t('scheduleLine'), { time })
      })()

      /**
       * One toolbar group: a tinted pill of buttons that act on the same thing.
       *
       * The label is a tooltip rather than visible text. Three spelled-out group
       * labels cost about 120px of width, and at the width of the right sidebar
       * that was the difference between one toolbar row and four.
       */
      const group = (key, label, children) => h('div', { key, style: styles.group, title: label }, ...children)

      const toggle = (key, paneId, label, count) => {
        const open = pane === paneId
        return h(
          'button',
          {
            key,
            type: 'button',
            style: { ...styles.button, ...styles.toggle, ...(open ? styles.toggleOn : {}) },
            disabled,
            'aria-expanded': open,
            onClick: () => setPane((current) => (current === paneId ? '' : paneId)),
          },
          h('span', { key: 'label' }, label),
          count === undefined
            ? null
            : h('span', { key: 'count', style: { ...styles.count, ...(open ? styles.countOn : {}) } }, String(count)),
          h('span', { key: 'caret', style: styles.caret }, open ? '▴' : '▾'),
        )
      }

      const header = h(
        'div',
        { key: 'header', style: styles.header },
        h(
          'div',
          { key: 'row0', style: styles.headerRow },
          h(
            'select',
            {
              key: 'date',
              style: { ...styles.select, ...styles.dateSelect },
              value: date,
              disabled,
              onChange: (event) => setDate(event.target.value),
              title: t('pickDate'),
            },
            options.length === 0
              ? h('option', { value: '' }, t('empty'))
              : options.map((value) => h('option', { key: value, value }, dayLabels.get(value) ?? value)),
          ),
        ),
        h(
          'div',
          { key: 'row1', style: styles.headerRow },
          group('day', t('actions'), [
            h(
              'button',
              {
                key: 'build',
                type: 'button',
                className: CLASS.primary,
                style: { ...styles.button, ...styles.primary },
                disabled: disabled || noDate,
                // The button builds the day the picker is on, so it says so.
                // "生成" alone reads like "generate today's report", which is
                // a different day from the one the picker is showing.
                title: noDate ? t('build') : fill(t('buildForHint'), { date }),
                onClick: () => void build(),
              },
              noDate ? t('build') : fill(t('buildFor'), { date: shortDate(date) }),
            ),
            h(
              'button',
              {
                key: 'buildY',
                type: 'button',
                style: styles.button,
                disabled,
                title: t('buildYesterdayHint'),
                onClick: () => void build(dateKey(Date.now() - 86400000)),
              },
              t('buildYesterday'),
            ),
          ]),
          h('div', { key: 'spacer', style: styles.headerSpacer }),
          group('refresh', t('refresh'), [
            h(
              'button',
              {
                key: 'refresh',
                type: 'button',
                style: styles.button,
                disabled,
                title: t('workingRefresh'),
                onClick: () =>
                  void act(t('workingRefresh'), async () => {
                    await refresh()
                    return t('refreshed')
                  }),
              },
              t('refresh'),
            ),
          ]),
          group('export', t('format'), [
            h(
              'select',
              {
                key: 'format',
                style: styles.select,
                value: format,
                disabled,
                onChange: (event) => setFormat(event.target.value),
                title: t('format'),
              },
              h('option', { value: 'md' }, 'Markdown'),
              h('option', { value: 'docx' }, 'Word'),
            ),
            h(
              'button',
              { key: 'export', type: 'button', style: styles.button, disabled: disabled || noDate || noReport, title: noReport ? t('noReportHint') : t('export'), onClick: () => void exportIt() },
              t('export'),
            ),
            h(
              'button',
              {
                key: 'ics',
                type: 'button',
                style: styles.button,
                disabled: disabled || noDate || noReport,
                title: noReport ? t('noReportHint') : t('calendar'),
                onClick: () => void exportIcs(),
              },
              t('exportIcs'),
            ),
          ]),
          group('deliver', t('deliver'), [
            h(
              'button',
              { key: 'push', type: 'button', style: styles.button, disabled: disabled || noDate || noReport, title: noReport ? t('noReportHint') : t('push'), onClick: () => void pushIt() },
              t('push'),
            ),
          ]),
        ),
        h(
          'div',
          { key: 'row2', style: styles.headerRow },
          toggle('entries', 'entries', t('entries'), entries.length),
          toggle('repos', 'repos', t('repos'), repos.length),
          toggle('targets', 'targets', t('targets'), targets.length),
        ),
      )

      const children = [header]
      if (error.length > 0) {
        children.push(
          h(
            'div',
            { key: 'err', style: styles.error },
            h('span', { key: 'text', style: styles.errorText }, error),
            h(
              'button',
              {
                key: 'dismiss',
                type: 'button',
                style: styles.smallButton,
                title: t('dismiss'),
                onClick: () => setError(''),
              },
              '✕',
            ),
          ),
        )
      }
      if (status.length > 0) children.push(h('div', { key: 'status', style: styles.status }, status))

      const body = []

      if (pane === 'entries') {
        body.push(
          h(
            PanelSection,
            { key: 'entries', tone: TONE.green, title: t('entries'), hint: entries.length === 0 ? t('entriesEmpty') : t('entriesHint') },
            h(
              'div',
              { key: 'add', style: styles.form },
              h('input', {
                key: 'text',
                style: styles.formInput,
                value: newText,
                disabled: disabled || noDate,
                placeholder: t('entryPlaceholder'),
                onChange: (event) => setNewText(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') void addEntry()
                },
              }),
              h(
                'div',
                { key: 'actions', style: styles.formActions },
                h(
                  'select',
                  {
                    key: 'kind',
                    style: styles.select,
                    value: newEntryKind,
                    disabled,
                    onChange: (event) => setNewEntryKind(event.target.value),
                  },
                  h('option', { value: 'done' }, t('kindDone')),
                  h('option', { value: 'doing' }, t('kindDoing')),
                  h('option', { value: 'note' }, t('kindNote')),
                ),
                h(
                  'select',
                  {
                    key: 'category',
                    style: styles.select,
                    value: newEntryCategory,
                    disabled,
                    title: t('categoryPick'),
                    onChange: (event) => setNewEntryCategory(event.target.value),
                  },
                  h('option', { value: 'work' }, t('categoryWork')),
                  h('option', { value: 'study' }, t('categoryStudy')),
                  h('option', { value: 'research' }, t('categoryResearch')),
                ),
                h(
                  'button',
                  { key: 'add', type: 'button', style: styles.button, disabled: disabled || noDate, onClick: () => void addEntry() },
                  t('addEntry'),
                ),
              ),
            ),
            ...entries.map((entry) =>
              h(ItemRow, {
                key: entry.id,
                title: entry.text,
                meta: `${entry.date} · ${categoryText(entry.category, t)}`,
                badge: t(`kind${entry.kind[0].toUpperCase()}${entry.kind.slice(1)}`),
                onRemove: () => void removeEntry(entry.id),
                removeLabel: t('remove'),
                busy: disabled,
              }),
            ),
          ),
        )
      }

      if (pane === 'repos') {
        body.push(
          h(
            PanelSection,
            { key: 'repos', tone: TONE.sky, title: t('repos'), hint: repos.length === 0 ? t('reposEmpty') : t('reposHint') },
            h(
              'div',
              { key: 'add', style: styles.form },
              h('input', {
                key: 'path',
                style: styles.formInput,
                value: newPath,
                disabled,
                placeholder: t('pathPlaceholder'),
                onChange: (event) => setNewPath(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') void addRepo()
                },
              }),
              h(
                'div',
                { key: 'actions', style: styles.formActions },
                h('button', { key: 'add', type: 'button', style: styles.button, disabled, onClick: () => void addRepo() }, t('addRepo')),
                h(
                  'button',
                  { key: 'check', type: 'button', style: styles.button, disabled, onClick: () => void checkRepos() },
                  t('check'),
                ),
              ),
            ),
            ...repos.map((repo) => {
              const probe = repoStatus[repo.path]
              const badge = probe === undefined ? undefined : probe.ok ? `${probe.count}` : t('badLabel')
              return h(ItemRow, {
                key: repo.id,
                title: repo.label.length > 0 ? repo.label : repo.path,
                meta: probe === undefined ? repo.display : `${repo.display}${probe.ok ? '' : ` · ${probe.reason}`}`,
                chips: h(CategoryChips, {
                  key: 'chips',
                  t,
                  value: Array.isArray(repo.categories) ? repo.categories : [],
                  disabled,
                  onToggle: (key) => void toggleRepoCategory(repo, key),
                }),
                badge,
                badgeOk: probe === undefined ? undefined : probe.ok,
                onRemove: () => void removeRepo(repo.id),
                removeLabel: t('remove'),
                busy: disabled,
              })
            }),
          ),
        )
      }

      if (pane === 'targets') {
        body.push(
          h(
            PanelSection,
            { key: 'targets', tone: TONE.violet, title: t('targets'), hint: targets.length === 0 ? t('targetsEmpty') : t('targetsHint') },
            h(
              'div',
              { key: 'add', style: styles.form },
              h('input', {
                key: 'url',
                style: styles.formInput,
                value: newUrl,
                disabled,
                placeholder: t('urlPlaceholder'),
                onChange: (event) => setNewUrl(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') void addTarget()
                },
              }),
              h(
                'div',
                { key: 'actions', style: styles.formActions },
                h(
                  'select',
                  {
                    key: 'kind',
                    style: styles.select,
                    value: newKind,
                    disabled,
                    onChange: (event) => setNewKind(event.target.value),
                  },
                  h('option', { value: 'webhook' }, 'Webhook'),
                  h('option', { value: 'wecom' }, '企业微信'),
                  h('option', { value: 'feishu' }, '飞书'),
                ),
                h('button', { key: 'add', type: 'button', style: styles.button, disabled, onClick: () => void addTarget() }, t('add')),
              ),
            ),
            ...targets.map((target) =>
              h(ItemRow, {
                key: target.id,
                title: target.label,
                meta: `${target.kind} · ${target.url}`,
                badge: target.enabled ? t('enabled') : t('disabled'),
                badgeOk: target.enabled,
                onRemove: () => void removeTarget(target.id),
                removeLabel: t('remove'),
                busy: disabled,
              }),
            ),
          ),
        )
      }

      if (record === undefined) {
        body.push(
          h(
            'div',
            { key: 'empty', style: styles.hint },
            // A big day number turns "there is nothing here" into "this is the
            // day you are looking at, and it is empty" — the picker above is
            // far away and easy to misread as today's date.
            // No date means the list itself never arrived — the error banner is
            // the story then, and a blank chip would only add a third voice.
            loaded && dayBanner.date.length > 0
              ? h('div', { key: 'day', style: styles.emptyDay }, dayBanner.date.slice(5))
              : null,
            h('div', { key: 'text', style: styles.emptyText }, loaded ? t('emptyReport') : t('loading')),
            loaded && dayBanner.date.length > 0
              ? h(
                  'div',
                  { key: 'sub', style: styles.emptySub },
                  dayBanner.weekday.length === 0 ? dayBanner.date : `${dayBanner.date} · ${dayBanner.weekday}`,
                )
              : null,
          ),
        )
        // An empty day is exactly where "when does it come?" is asked, so the
        // schedule sits right under the empty notice.
        if (scheduleLine.length > 0) {
          body.push(
            h(
              'div',
              { key: 'schedule', style: styles.notice },
              h('span', { key: 'text', style: styles.noticeText }, scheduleLine),
            ),
          )
        }
      } else {
        // The day is stated above the numbers, not left to the toolbar's date
        // picker: a report is a document about one specific day, and a document
        // that does not say which day it is about is not readable on its own.
        body.push(
          h(
            'div',
            { key: 'day', style: styles.dayBar },
            h('span', { key: 'v', style: styles.dayValue }, dayBanner.date),
            dayBanner.weekday.length === 0
              ? null
              : h('span', { key: 'w', style: styles.dayMeta }, dayBanner.weekday),
            dayBanner.relative.length === 0
              ? null
              : h('span', { key: 'r', style: styles.dayToday }, dayBanner.relative),
            h('span', { key: 'spacer', style: styles.headerSpacer }),
            dayBanner.range.length === 0
              ? null
              : h('span', { key: 'g', style: styles.dayMeta }, dayBanner.range),
            dayBanner.updated.length === 0
              ? null
              : h('span', { key: 'u', style: styles.dayMeta }, dayBanner.updated),
          ),
        )
        body.push(h(Stats, { key: 'stats', stats: record.stats, t }))
        if (scheduleLine.length > 0) {
          body.push(
            h(
              'div',
              { key: 'schedule', style: styles.notice },
              h('span', { key: 'text', style: styles.noticeText }, scheduleLine),
            ),
          )
        }
        if (pushLine.length > 0) {
          body.push(
            h(
              'div',
              { key: 'push', style: styles.notice },
              h('span', { key: 'text', style: styles.noticeText }, pushLine),
            ),
          )
        }
        body.push(h('div', { key: 'report', style: styles.md }, renderReport(record.markdown)))
      }

      children.push(h('div', { key: 'body', className: CLASS.body, style: styles.body }, body))
      return h('div', { key: 'root', className: CLASS.root, style: styles.root }, children)
    }

    /**
     * The tab title in the right sidebar.
     *
     * Kept to one short word so it does not squeeze the neighbouring tabs.
     */
    function Title(props) {
      return h('span', null, props.t('title'))
    }

    /**
     * The full-page view opened from the left sidebar.
     *
     * The panel was designed for a narrow sidebar, so it is handed the same
     * props here and simply gets more room. The header carries a title and a
     * way back to the conversation, because selecting a panel replaces the
     * conversation area and there is otherwise no obvious exit.
     */
    function Page(props) {
      const t = props.t
      const back = typeof props.backToConversation === 'function' ? props.backToConversation : undefined
      return h(
        'div',
        { key: 'page', style: styles.page },
        h(
          'div',
          { key: 'header', style: styles.pageHeader },
          h(
            'div',
            { key: 'heading', style: styles.pageHeading },
            h('div', { key: 'title', style: styles.pageTitle }, t('title')),
            h('div', { key: 'subtitle', style: styles.pageSubtitle }, t('guideDesc')),
          ),
          back === undefined
            ? undefined
            : h('button', { key: 'back', type: 'button', style: styles.ghost, onClick: () => back() }, t('back')),
        ),
        h('div', { key: 'body', style: styles.pageBody }, h(Panel, { t, sessionId: props.sessionId })),
      )
    }

    /**
     * The left-sidebar nav glyph.
     *
     * `sidebar.panellist` renders this inside a `currentColor`-themed glyph cell
     * at `size` pixels, so the drawing is a plain inline SVG that inherits the
     * row's colour — a calendar page with the day's mark on it.
     */
    function PanelIcon(props) {
      const edge = typeof props.size === 'number' && props.size > 0 ? props.size : 16
      return h(
        'svg',
        {
          width: edge,
          height: edge,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('rect', { x: 2.2, y: 3.2, width: 11.6, height: 10.6, rx: 1.8 }),
        h('path', { d: 'M2.2 6.4h11.6M5.6 1.9v2.6M10.4 1.9v2.6' }),
        h('path', { d: 'M5.4 9.3h1.6M9 9.3h1.6M5.4 11.7h1.6M9 11.7h1.6' }),
      )
    }

    /** Cordis client plugin body. */
    function apply(ctx) {
      // The states inline styles cannot express — hover, focus, the scrollbar —
      // live in one stylesheet. Injected once per page, not once per panel: the
      // panel can be mounted twice (tab and page) and both share it.
      installPanelCss()

      /** `t()` over this plugin's dictionaries. */
      const t = (key) => {
        try {
          const active = ctx.locale?.active
          const dict = active === 'en' ? en : zh
          return dict[key] ?? zh[key] ?? key
        } catch {
          return zh[key] ?? key
        }
      }

      /**
       * Hand the centre column back to the Conversation.
       *
       * `layout` is a soft probe: it is not in this bundle's `inject` list, so
       * `ctx.get` may return undefined on a host that does not serve it. An
       * absent `selectPanel` simply leaves the page without a back button.
       */
      const backToConversation = () => {
        try {
          const layout = ctx.get('layout')
          if (layout !== undefined && typeof layout.selectPanel === 'function') layout.selectPanel(null)
        } catch {
          // A missing layout service is not worth taking the page down for.
        }
      }

      ctx.effect(() => {
        const offZh = ctx.locale.register(NS, 'zh', zh)
        const offEn = ctx.locale.register(NS, 'en', en)
        return () => {
          offZh()
          offEn()
        }
      }, 'daily-report: dictionaries')

      // ---------------------------------------------------------------------
      // Left sidebar: a nav row plus the full-page view it opens.
      //
      // `sidebar.panellist` builds its row from the registration's METADATA
      // (`label`), and the same `id` addresses the page in the root-scoped
      // `main` keyed slot — selecting a row whose `main` entry is missing
      // throws and leaves the current panel in place, so the two must land
      // together. Registering them inside `slots.inject` keeps the rows
      // exactly as long as this plugin and rolls them back on unload.
      // ---------------------------------------------------------------------
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: KIND,
            order: 30,
            locale: NS,
            label: () => t('title'),
          },
          PanelIcon,
        ),
      )

      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: KIND,
            locale: NS,
            inject: () => ({ t, backToConversation }),
          },
          Page,
        ),
      )

      // Wait for the tab REGISTRY, not the slot declaration: the seat declares
      // `sidebar.right.pane.tab` before it provides `sidebarRightTabs`, and a
      // declaration-triggered registration would read the service as missing
      // and never retry.
      ctx.inject(['sidebarRightTabs'], (injected) => {
        const tabs = injected.get('sidebarRightTabs')
        if (tabs === undefined) return

        const disposers = []
        try {
          disposers.push(
            tabs.register({
              id: KIND,
              kind: KIND,
              priority: 'extension',
              keepMounted: true,
              title: () => t('title'),
              guide: [
                {
                  id: KIND,
                  order: 60,
                  title: () => t('guideTitle'),
                  description: () => t('guideDesc'),
                },
              ],
            }),
          )
          disposers.push(
            ctx.slots.inject('sidebar.right.pane.tab', () =>
              ctx.slots.register(
                {
                  name: 'sidebar.right.pane.tab',
                  key: KIND,
                  inject: (sessionId) => ({ t, sessionId }),
                },
                Panel,
              ),
            ),
          )
          disposers.push(
            ctx.slots.inject('sidebar.right.pane.tab.title', () =>
              ctx.slots.register(
                {
                  name: 'sidebar.right.pane.tab.title',
                  key: KIND,
                  inject: () => ({ t }),
                },
                Title,
              ),
            ),
          )
        } catch (error) {
          for (const dispose of disposers.reverse()) {
            try {
              dispose()
            } catch {
              // A half-registered seat is still better than a thrown one.
            }
          }
          console.warn('daily-report: could not register the sidebar tab', error)
          return
        }

        return () => {
          for (const dispose of disposers.reverse()) {
            try {
              dispose()
            } catch {
              // Disposal must not throw out of a fiber teardown.
            }
          }
        }
      })
    }

    return { inject: ['slots', 'locale'], apply }
  },
})
