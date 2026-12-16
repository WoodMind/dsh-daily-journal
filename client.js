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
      buildYesterdayHint: '生成昨天的日报',
      export: '导出',
      menuFormatMd: 'Markdown',
      menuFormatDocx: 'Word',
      push: '推送',
      refresh: '刷新',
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
      repos: 'Git 目录',
      reposEmpty: '还没有配置 git 目录。',
      reposHint: '填一个仓库目录,日报会读它的提交记录。目录下面的标签可以多选:点一下加进这一类,再点一下去掉;都不选就按路径自动判断。支持 ~。',
      pathPlaceholder: '/Users/you/code/project',
      addRepo: '添加目录',
      check: '检查',
      entries: '手动录入',
      entriesEmpty: '这一天还没有手动录入。',
      entriesHint: '把工具记不下来的事写进来：会议结论、手工发现的 bug、决定不做的事。',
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
      reportReadyShort: '已生成',
      dismiss: '关闭',
      updatedAt: '更新于',
      pushLine: '推送',
      pushOk: '成功',
      pushFailed: '失败',
      noPushTargets: '还没有推送地址。先在「推送地址」里加一个,再推送。',
      errNoReport: '这一天还没有日报,先生成再操作。',
      errForbidden: '请求被拒绝：面板没有拿到会话凭据。刷新页面再试。',
      errNotFound: '找不到这一天的日报。',
      errNetwork: '连不上本机服务。请确认 DSH 还在运行。',
      errCalendar: '日历写入失败。通常是 macOS 缺少自动化权限:系统设置 → 隐私与安全性 → 自动化。',
      errNoCalendar: '只有 macOS 能写入日历。',
      errEmptyText: '内容不能为空。',
      errTextTooLong: '一条录入最多 500 字，请拆成多条。',
      errGeneric: '操作失败',
      scheduleLine: '每天 {time} 自动生成昨天的日报',
      scheduleOff: '自动生成已关闭，日报要手动点「生成」。',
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
      read: '阅读',
      manage: '管理',
      other: '其他',
      prevDay: '前一天',
      nextDay: '后一天',
      entryTextLabel: '做了什么',
      kindLabel: '类型',
      cancel: '取消',
      repoPathLabel: '仓库目录',
      webhookLabel: 'Webhook 地址',
      targetKindLabel: '推送类型',
      kindWebhook: 'Webhook',
      kindWecom: '企业微信',
      kindFeishu: '飞书',
      confirmRemove: '删除这条？',
      entryDateLabel: '录入到',
      addEntryOpen: '＋ 添加录入',
      entriesLoading: '手动录入加载中……',
      addRepoOpen: '＋ 添加目录',
      available: '可用',
      addTargetOpen: '＋ 添加推送地址',
      dateTitle: '{m}月{d}日',
      todaySeal: '今',
      regenerate: '重新生成此日日报',
      buildYesterdayFor: '生成昨天 {date}',
      viewYesterdayFor: '查看昨天 {date}',
      viewYesterdayHint: '昨天已有日报，直接打开昨天的日报',
      moreActions: '更多操作',
      noEnabledTargets: '未配置启用的推送地址',
      goAddTarget: '去管理添加',
      retry: '重试',
      summaryLabel: '摘要',
      tabsLabel: '日报内容分类',
      noCategoryItems: '这一天没有{c}记录。',
      entriesPending: '已录入 {n} 条，生成时一并写入',
      viewSwitch: '视图切换',
      manageTabsLabel: '管理分区',
      errServer: '服务端出错了。',
    }
    const en = {
      title: 'Daily',
      guideTitle: 'Daily report',
      guideDesc: 'Fold a day of work into one readable report',
      buildYesterdayHint: "Build yesterday's report",
      export: 'Export',
      menuFormatMd: 'Markdown',
      menuFormatDocx: 'Word',
      push: 'Push',
      refresh: 'Refresh',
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
      reportReadyShort: 'ready',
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
      errTextTooLong: 'An entry can be at most 500 characters; split it into several entries.',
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
      read: 'Read',
      manage: 'Manage',
      other: 'Other',
      prevDay: 'Previous day',
      nextDay: 'Next day',
      entryTextLabel: 'What did you do?',
      kindLabel: 'Type',
      cancel: 'Cancel',
      repoPathLabel: 'Repository directory',
      webhookLabel: 'Webhook URL',
      targetKindLabel: 'Target type',
      kindWebhook: 'Webhook',
      kindWecom: 'WeCom',
      kindFeishu: 'Feishu',
      confirmRemove: 'Delete this?',
      entryDateLabel: 'Entries for',
      addEntryOpen: '+ Add entry',
      entriesLoading: 'Loading manual entries…',
      addRepoOpen: '+ Add directory',
      available: 'Available',
      addTargetOpen: '+ Add push target',
      dateTitle: '{m}/{d}',
      todaySeal: 'Now',
      regenerate: 'Regenerate this day’s report',
      buildYesterdayFor: 'Build yesterday ({date})',
      viewYesterdayFor: 'View yesterday ({date})',
      viewYesterdayHint: 'Yesterday’s report is ready — open it',
      moreActions: 'More actions',
      noEnabledTargets: 'No enabled push target',
      goAddTarget: 'Add in Manage',
      retry: 'Retry',
      summaryLabel: 'Summary',
      tabsLabel: 'Report sections',
      noCategoryItems: 'No {c} entries for this day.',
      entriesPending: '{n} manual entries will be included when built',
      viewSwitch: 'Switch view',
      manageTabsLabel: 'Manage sections',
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
      if (lower.includes('text is too long')) return t('errTextTooLong')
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
          const startsTable = current.startsWith('|') && isTableSeparator(lines[index + 1] ?? '')
          if (
            current.length === 0 ||
            /^#{1,3}\s+/.test(current) ||
            current.startsWith('> ') ||
            startsTable ||
            /^[-*]\s+/.test(current) ||
            /^\d+\.\s+/.test(current)
          ) {
            break
          }
          paragraph.push(current)
          index += 1
        }
        if (paragraph.length > 0) blocks.push({ kind: 'paragraph', text: paragraph.join(' ') })
        else {
          // A line the narrow vocabulary does not know (`#### ...`, `#tag`,
          // or a lone `|` cell without a separator) used to satisfy every
          // break condition above without any branch consuming it: the
          // paragraph stayed empty and the loop never advanced. Show such a
          // line as plain text instead of hanging the whole panel.
          blocks.push({ kind: 'paragraph', text: trimmed })
          index += 1
        }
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

    // ---------------------------------------------------------------- design ---

    const CLASS = { table: 'dsh-dr-table' }
    const CATEGORY_ORDER = ['work', 'study', 'research']
    const CATEGORY_COLORS = { work: '#3f8fd6', study: '#d49a2e', research: '#8a6fe8' }
    const CATEGORY_LOCALE = { work: 'categoryWork', study: 'categoryStudy', research: 'categoryResearch' }
    function categoryLabel(key, t) {
      if (key === 'work') return t('categoryWork')
      if (key === 'study') return t('categoryStudy')
      if (key === 'research') return t('categoryResearch')
      return key
    }
    const MONO = 'var(--dsw-font-mono, ui-monospace, "SF Mono", Menlo, monospace)'
    const HAIRLINE = '1px solid var(--dsw-alias-border-l1)'
    const GHOST_BORDER = '1px solid var(--dsw-alias-border-l2)'
    let instanceSeq = 0

    function addDays(date, delta) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ''))
      if (!m) return dateKey(Date.now() + delta * 86400000)
      return dateKey(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta).getTime())
    }

    function scrollToTop(id) {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
      const el = typeof id === 'string' ? document.getElementById(id) : null
      if (el && typeof el.scrollTo === 'function') el.scrollTo({ top: 0 })
    }

    // One small inline icon set: no font, no image, dark/light safe (currentColor).
    function Icon({ name, size = 16 }) {
      const common = {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
        focusable: 'false', style: { display: 'block', flex: 'none' },
      }
      if (name === 'more') {
        return h('svg', common, [
          h('circle', { key: 0, cx: 5, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }),
          h('circle', { key: 1, cx: 12, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }),
          h('circle', { key: 2, cx: 19, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }),
        ])
      }
      const paths = {
        left: ['M15 18l-6-6 6-6'],
        right: ['M9 18l6-6-6-6'],
        down: ['M6 9l6 6 6-6'],
        refresh: ['M20 11a8 8 0 1 0-2.4 5.8', 'M20 4v7h-7'],
        close: ['M6 6l12 12', 'M18 6L6 18'],
        check: ['M5 12.5l4.5 4.5L19 7.5'],
      }[name] ?? []
      return h('svg', common, paths.map((d, i) => h('path', { key: i, d })))
    }

    // ------------------------------------------------------------------ style ---
    // Everything is a token from the host theme, so the panel follows light/dark
    // and the accent colour without shipping its own palette.

    const PANEL_CSS = `
.dsh-dr-root { container-type: inline-size; }
.dsh-dr-root *, .dsh-dr-root *::before, .dsh-dr-root *::after { box-sizing: border-box; }
.dsh-dr-root button, .dsh-dr-root select, .dsh-dr-root input { font-family: inherit; }
.dsh-dr-root button { transition: background-color .12s ease-out, color .12s ease-out, border-color .12s ease-out, box-shadow .12s ease-out; }
.dsh-dr-root button:disabled { opacity: .45; cursor: default; }
.dsh-dr-root button:focus-visible, .dsh-dr-root select:focus-visible, .dsh-dr-root input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-dr-root select, .dsh-dr-root input { font-size: 12.5px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; height: 34px; padding: 0 10px; outline: none; }
.dsh-dr-root input { width: 100%; }
.dsh-dr-root select { padding-right: 24px; }
.dsh-dr-root select:hover:not(:disabled), .dsh-dr-root input:hover:not(:disabled) { border-color: var(--dsw-alias-border-l4); }
.dsh-dr-root select:focus-visible, .dsh-dr-root input:focus-visible { outline: none; border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 3px var(--dsw-alias-interactive-bg-hover); }
.dsh-dr-root input::placeholder { color: var(--dsw-alias-label-tertiary); }
.dsh-dr-root .dsh-dr-table { border-collapse: collapse; }
.dsh-dr-root .dsh-dr-ghost:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) !important; color: var(--dsw-alias-label-primary) !important; }
.dsh-dr-root .dsh-dr-icon:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) !important; color: var(--dsw-alias-label-primary) !important; }
.dsh-dr-root .dsh-dr-action:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) !important; color: var(--dsw-alias-label-primary) !important; }
.dsh-dr-root .dsh-dr-linkbtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) !important; color: var(--dsw-alias-label-primary) !important; }
.dsh-dr-root .dsh-dr-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) !important; color: var(--dsw-alias-state-error-primary) !important; }
.dsh-dr-root .dsh-dr-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill)) !important; }
.dsh-dr-root .dsh-dr-segbtn:hover:not(.is-on):not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) !important; color: var(--dsw-alias-label-primary) !important; }
.dsh-dr-root .dsh-dr-tab:hover:not(.is-on):not(:disabled) { color: var(--dsw-alias-label-primary) !important; }
.dsh-dr-root .dsh-dr-menuitem:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) !important; }
.dsh-dr-root .dsh-dr-chip:hover:not(:disabled) { border-color: var(--dsw-alias-border-l4) !important; }
.dsh-dr-root .dsh-dr-item:hover { background: var(--dsw-alias-bg-layer-1); }
.dsh-dr-root .dsh-dr-datein { background: transparent !important; border-color: transparent !important; padding-left: 8px !important; padding-right: 8px !important; height: 32px !important; font-family: ${MONO} !important; font-size: 12px !important; color: var(--dsw-alias-label-secondary) !important; text-overflow: ellipsis; }
.dsh-dr-root .dsh-dr-datein:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2) !important; }
.dsh-dr-root .dsh-dr-datein:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary) !important; outline-offset: 1px; }
.dsh-dr-root .dsh-dr-tabs::-webkit-scrollbar { display: none; }
.dsh-dr-root .dsh-dr-body::-webkit-scrollbar { width: 8px; }
.dsh-dr-root .dsh-dr-body::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 4px; }
.dsh-dr-root .dsh-dr-body::-webkit-scrollbar-track { background: transparent; }
.dsh-dr-prose > *:first-child { margin-top: 0 !important; }
.dsh-dr-prose ul { list-style: none; margin: 8px 0; padding: 0; }
.dsh-dr-prose ul > li { position: relative; padding-left: 18px; }
.dsh-dr-prose ul > li::before { content: ""; position: absolute; left: 0; top: .82em; width: 8px; height: 2px; border-radius: 1px; background: var(--dsw-alias-label-tertiary); }
.dsh-dr-prose ul ul { margin: 4px 0 0; }
.dsh-dr-prose strong { font-weight: 600; }
.dsh-dr-prose code { font-family: ${MONO}; overflow-wrap: anywhere; }
@keyframes dsh-dr-pulse { 0% { opacity: .55; } 50% { opacity: 1; } 100% { opacity: .55; } }
.dsh-dr-skel { height: 12px; border-radius: 6px; background: linear-gradient(90deg, var(--dsw-alias-bg-layer-1), var(--dsw-alias-border-l1), var(--dsw-alias-bg-layer-1)); background-size: 200% 100%; animation: dsh-dr-pulse 1.6s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .dsh-dr-root *, .dsh-dr-root *::before, .dsh-dr-root *::after { animation-duration: .001ms !important; animation-iteration-count: 1 !important; transition-duration: .001ms !important; }
}
@container (max-width: 480px) {
  .dsh-dr-root .dsh-dr-daytitle { font-size: 22px !important; }
  .dsh-dr-root .dsh-dr-content { padding-left: 16px !important; padding-right: 16px !important; }
  .dsh-dr-root .dsh-dr-top { padding-left: 16px !important; padding-right: 16px !important; }
  .dsh-dr-root .dsh-dr-brandsub { display: none !important; }
}
`

    const styles = {
      root: {
        display: 'flex', flexDirection: 'column', height: '100%', width: '100%', minHeight: 0,
        background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'var(--dsw-font-family)', fontSize: '13.5px', lineHeight: 1.6,
        overflow: 'hidden', position: 'relative',
      },
      top: {
        display: 'flex', alignItems: 'center', gap: '12px', flex: 'none', height: '48px',
        padding: '0 20px', borderBottom: HAIRLINE, background: 'var(--dsw-alias-bg-base)',
      },
      brand: { flex: '1 1 0', minWidth: 0, display: 'flex', alignItems: 'baseline', gap: '8px' },
      brandTitle: { fontSize: '14px', fontWeight: 600, lineHeight: 1.4, letterSpacing: '0.02em', whiteSpace: 'nowrap' },
      brandSub: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      topRight: { flex: '1 1 0', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '4px' },
      seg: {
        display: 'inline-flex', alignItems: 'center', gap: '2px', padding: '2px', flex: 'none',
        borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1)', border: HAIRLINE,
      },
      segBtn: {
        height: '32px', padding: '0 12px', border: '1px solid transparent', borderRadius: '6px',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary)', fontSize: '12.5px',
        lineHeight: 1, fontWeight: 500, whiteSpace: 'nowrap',
      },
      segBtnOn: {
        background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
        border: '1px solid var(--dsw-alias-border-l2)', fontWeight: 600,
      },
      iconBtn: {
        width: '32px', height: '32px', padding: 0, border: 'none', borderRadius: '8px',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
      },
      body: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden', outline: 'none' },
      content: { width: '100%', maxWidth: '720px', margin: '0 auto', padding: '14px 20px 36px' },
      dateNav: { display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '4px', minWidth: 0 },
      dateSelect: {
        flex: '1 1 auto', minWidth: 0, width: '100%', textOverflow: 'ellipsis',
      },
      ghost: {
        height: '32px', padding: '0 10px', border: '1px solid transparent', borderRadius: '8px',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary)', fontSize: '12.5px',
        lineHeight: 1, whiteSpace: 'nowrap', flex: 'none',
      },
      masthead: { paddingTop: '10px' },
      mastTop: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flexWrap: 'wrap' },
      dayTitle: {
        margin: 0, fontSize: '28px', fontWeight: 600, lineHeight: 1.15, letterSpacing: '-0.01em',
        fontVariantNumeric: 'tabular-nums', color: 'var(--dsw-alias-label-primary)', whiteSpace: 'nowrap',
      },
      seal: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px',
        minWidth: '22px', height: '22px', border: '1px solid #d9512f', borderRadius: '4px',
        color: 'color-mix(in srgb, #c2410c 68%, var(--dsw-alias-label-primary))', fontSize: '12px', fontWeight: 600, lineHeight: 1, flex: 'none',
      },
      mastMeta: {
        marginLeft: 'auto', display: 'flex', alignItems: 'baseline', gap: '6px', fontSize: '11.5px',
        color: 'var(--dsw-alias-label-secondary)', fontFamily: MONO, whiteSpace: 'nowrap',
      },
      mastSub: {
        marginTop: '6px', fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)',
        fontFamily: MONO, display: 'flex', flexWrap: 'wrap', gap: '2px 8px',
      },
      stats: {
        display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '8px',
        marginTop: '16px', paddingBottom: '16px', borderBottom: HAIRLINE,
      },
      stat: { display: 'flex', flexDirection: 'column', gap: '1px', minWidth: 0 },
      statValue: {
        fontSize: '20px', fontWeight: 600, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums',
        color: 'var(--dsw-alias-label-primary)',
      },
      statLabel: { fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 },
      rule: { height: '1px', background: 'var(--dsw-alias-border-l1)', marginTop: '16px' },
      actions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px', marginTop: '8px', position: 'relative' },
      action: {
        height: '32px', padding: '0 10px', border: 'none', borderRadius: '8px', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', fontSize: '12.5px', lineHeight: 1, fontWeight: 500,
        display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap',
      },
      actionPrimary: { color: 'var(--dsw-alias-label-primary)', fontWeight: 600 },
      actionDisabledNote: { fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)', marginLeft: '4px' },
      actionNote: { fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)', marginTop: '2px' },
      menu: {
        position: 'absolute', top: 'calc(100% + 4px)', right: 0, zIndex: 21, minWidth: '200px',
        padding: '4px', background: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-overlay))',
        border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '10px',
        boxShadow: '0 8px 24px rgba(0, 0, 0, .18)', display: 'flex', flexDirection: 'column', gap: '2px',
      },
      menuItem: {
        display: 'flex', alignItems: 'center', gap: '8px', width: '100%', height: '34px', padding: '0 10px',
        border: 'none', borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-label-primary)',
        fontSize: '12.5px', textAlign: 'left', whiteSpace: 'nowrap',
      },
      summarySection: { marginTop: '16px' },
      sectionTitle: { margin: '0 0 10px', fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)', letterSpacing: '0.02em', lineHeight: 1.5 },
      summaryList: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '10px' },
      summaryItem: { display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '13px', lineHeight: 1.65 },
      dot: { display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', alignSelf: 'start', marginTop: '0.62em' },
      summaryBody: { flex: '1 1 0', minWidth: 0 },
      summaryHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: '8px', rowGap: '1px' },
      summaryLabel: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)', whiteSpace: 'nowrap' },
      summaryMeta: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', lineHeight: 1.6 },
      summaryText: { color: 'var(--dsw-alias-label-primary)', minWidth: 0, overflowWrap: 'anywhere' },
      summaryPoints: { listStyle: 'none', margin: '2px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' },
      summaryPoint: { color: 'var(--dsw-alias-label-primary)', overflowWrap: 'anywhere' },
      tabs: { display: 'flex', alignItems: 'center', borderBottom: HAIRLINE, overflowX: 'auto', scrollbarWidth: 'none', marginTop: '18px' },
      tabBtn: {
        height: '36px', padding: '0 2px', margin: '0 18px 0 0', border: 'none', borderBottom: '2px solid transparent',
        borderRadius: 0, background: 'transparent', color: 'var(--dsw-alias-label-secondary)', fontSize: '13px',
        fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap', flex: 'none',
      },
      tabBtnOn: { color: 'var(--dsw-alias-label-primary)', fontWeight: 600, borderBottom: '2px solid var(--dsw-alias-label-primary)' },
      tabCount: { fontSize: '11px', fontFamily: MONO, fontWeight: 500, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1 },
      tabCountOn: { color: 'var(--dsw-alias-label-secondary)' },
      tabPanel: { paddingTop: '14px', minHeight: '80px' },
      prose: { fontSize: '13.5px', lineHeight: 1.7, color: 'var(--dsw-alias-label-primary)', wordBreak: 'break-word' },
      subhead: { margin: '16px 0 6px', fontSize: '13.5px', fontWeight: 600, lineHeight: 1.5, color: 'var(--dsw-alias-label-primary)' },
      otherSection: { marginTop: '4px' },
      otherTitle: { margin: '4px 0 8px', fontSize: '12.5px', fontWeight: 600, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' },
      paragraph: { margin: '8px 0' },
      list: { margin: '8px 0', padding: 0, listStyle: 'none' },
      listItem: { margin: '5px 0' },
      listItemNested: { marginTop: '4px' },
      ordered: { margin: '8px 0', paddingLeft: '22px' },
      quote: { margin: '12px 0', paddingLeft: '12px', borderLeft: '2px solid var(--dsw-alias-border-l3)', color: 'var(--dsw-alias-label-secondary)' },
      inlineCode: {
        fontFamily: MONO, fontSize: '0.92em', background: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1))',
        borderRadius: '4px', padding: '1px 4px', color: 'var(--dsw-alias-label-primary)',
      },
      tableWrap: { margin: '12px 0', overflowX: 'auto' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', lineHeight: 1.55 },
      th: { textAlign: 'left', padding: '7px 10px 7px 0', borderBottom: '1px solid var(--dsw-alias-border-l3)', color: 'var(--dsw-alias-label-secondary)', fontSize: '11.5px', fontWeight: 600, whiteSpace: 'nowrap' },
      td: { padding: '7px 10px 7px 0', borderBottom: HAIRLINE, verticalAlign: 'top', overflowWrap: 'anywhere' },
      trAlt: undefined,
      categoryEmpty: { margin: '14px 0', color: 'var(--dsw-alias-label-secondary)', fontSize: '13px' },
      footer: { marginTop: '28px', paddingTop: '12px', borderTop: HAIRLINE, display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11.5px', lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)', fontFamily: MONO },
      empty: { paddingTop: '26px' },
      emptyTitle: { margin: '0 0 6px', fontSize: '16px', fontWeight: 600, lineHeight: 1.5, color: 'var(--dsw-alias-label-primary)' },
      emptyText: { margin: '0 0 14px', fontSize: '12.5px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.7 },
      emptyEntries: { margin: '0 0 14px', fontSize: '12.5px', color: 'var(--dsw-alias-label-primary)', lineHeight: 1.6 },
      emptyActions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
      emptyNote: { margin: '16px 0 0', fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 },
      primary: {
        height: '36px', padding: '0 16px', border: 'none', borderRadius: '8px',
        background: 'var(--dsw-alias-button-primary-fill)', color: 'var(--dsw-alias-label-primary-inverted)',
        fontSize: '13px', fontWeight: 600, lineHeight: 1, whiteSpace: 'nowrap', flex: 'none',
      },
      loadingWrap: { padding: '26px 0 12px', display: 'flex', flexDirection: 'column', gap: '10px' },
      loadingText: { marginTop: '2px', fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 },
      errorBar: {
        display: 'flex', alignItems: 'flex-start', gap: '6px', padding: '10px 10px 10px 12px',
        marginBottom: '10px', borderRadius: '8px',
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent)',
        border: '1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 24%, transparent)',
        color: 'var(--dsw-alias-label-primary)', fontSize: '12.5px', lineHeight: 1.6,
      },
      errorBarInline: { marginTop: '14px', marginBottom: 0 },
      errorText: { flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere', alignSelf: 'center' },
      linkBtn: {
        height: '32px', padding: '0 8px', border: 'none', borderRadius: '6px', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', lineHeight: 1, whiteSpace: 'nowrap', flex: 'none',
      },
      linkBtnDanger: { color: 'var(--dsw-alias-state-error-primary)' },
      errorIconBtn: {
        width: '32px', height: '32px', padding: 0, border: 'none', borderRadius: '6px', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
      },
      toast: {
        position: 'absolute', left: '50%', bottom: '18px', transform: 'translateX(-50%)', zIndex: 30,
        maxWidth: 'calc(100% - 32px)', padding: '8px 14px', borderRadius: '8px',
        background: 'var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-2))', border: '1px solid var(--dsw-alias-border-l2)',
        boxShadow: '0 6px 20px rgba(0, 0, 0, .18)', color: 'var(--dsw-alias-label-primary)',
        fontSize: '12.5px', lineHeight: 1.55, overflowWrap: 'anywhere', textAlign: 'center',
      },
      // Manage panes
      manageTabs: { marginTop: 0 },
      pane: { paddingTop: '16px' },
      paneHead: { display: 'flex', alignItems: 'flex-start', gap: '10px', marginBottom: '8px' },
      paneHint: { margin: 0, flex: '1 1 auto', fontSize: '12px', lineHeight: 1.65, color: 'var(--dsw-alias-label-secondary)', maxWidth: '62ch' },
      paneDate: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', minWidth: 0 },
      paneDateLabel: { fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap', flex: 'none' },
      addWrap: { marginTop: '12px' },
      addToggle: {
        height: '36px', padding: '0 12px', border: GHOST_BORDER, borderRadius: '8px', background: 'transparent',
        color: 'var(--dsw-alias-label-primary)', fontSize: '12.5px', lineHeight: 1, fontWeight: 500, whiteSpace: 'nowrap',
      },
      form: {
        display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px', marginTop: '2px',
        border: GHOST_BORDER, borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-1)',
      },
      field: { display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 100%', minWidth: 0 },
      fieldLabel: { fontSize: '11px', lineHeight: 1.4, color: 'var(--dsw-alias-label-secondary)' },
      formRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '8px' },
      formField: { display: 'flex', flexDirection: 'column', gap: '4px', flex: '0 0 auto', minWidth: 0 },
      formActions: { display: 'flex', alignItems: 'center', gap: '4px', marginLeft: 'auto' },
      formSubmit: { height: '34px', padding: '0 16px' },
      item: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '8px 12px', padding: '14px 8px', margin: '0',
        borderBottom: HAIRLINE, borderRadius: '4px', transition: 'background-color .12s ease-out',
      },
      itemMain: { flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' },
      itemTitle: { fontSize: '13.5px', lineHeight: 1.6, color: 'var(--dsw-alias-label-primary)', overflowWrap: 'anywhere' },
      itemMeta: { fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 6px', minWidth: 0 },
      itemMetaLine: { fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, margin: 0 },
      itemSide: { flex: 'none', display: 'flex', alignItems: 'center', gap: '2px', paddingTop: '1px' },
      kindText: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11.5px', lineHeight: 1.5 },
      catLabel: { display: 'inline-flex', alignItems: 'center', gap: '5px' },
      badge: {
        display: 'inline-flex', alignItems: 'center', height: '22px', padding: '0 8px', border: GHOST_BORDER,
        borderRadius: '999px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap', lineHeight: 1,
      },
      badgeOk: { borderColor: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent)', color: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 60%, var(--dsw-alias-label-primary))' },
      badgeBad: { borderColor: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent)', color: 'var(--dsw-alias-state-error-primary)' },
      chips: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' },
      chip: {
        display: 'inline-flex', alignItems: 'center', gap: '5px', height: '32px', padding: '0 10px',
        border: GHOST_BORDER, borderRadius: '999px', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', fontSize: '11.5px', lineHeight: 1, whiteSpace: 'nowrap',
      },
      chipOn: (color) => ({
        borderColor: `color-mix(in srgb, ${color} 45%, transparent)`,
        background: `color-mix(in srgb, ${color} 12%, transparent)`,
        color: 'var(--dsw-alias-label-primary)', fontWeight: 600,
      }),
      confirm: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '6px', maxWidth: '240px' },
      confirmRow: { flexBasis: '100%', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '6px' },
      confirmText: { fontSize: '12px', color: 'var(--dsw-alias-label-primary)', whiteSpace: 'nowrap' },
      dangerSolid: {
        height: '32px', padding: '0 10px', border: 'none', borderRadius: '6px',
        background: 'var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-label-primary-inverted)',
        fontSize: '12px', fontWeight: 600, lineHeight: 1, whiteSpace: 'nowrap',
      },
      probeRow: { marginTop: '2px', display: 'flex' },
      emptyLine: { margin: '18px 0', fontSize: '12.5px', color: 'var(--dsw-alias-label-secondary)' },
      loadingLine: { margin: '14px 0', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
      // Full page
      page: {
        width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0,
        background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontFamily: 'var(--dsw-font-family)',
      },
      pageHeader: {
        display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 24px', borderBottom: HAIRLINE, flex: 'none',
      },
      pageHeading: { flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' },
      pageTitle: { fontSize: '15px', fontWeight: 600, lineHeight: 1.4 },
      pageSubtitle: { fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 },
      pageBody: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' },
    }

    function installPanelCss() {
      if (typeof document === 'undefined' || !document.head) return
      let tag = document.getElementById('dsh-daily-journal-panel')
      if (!tag) {
        tag = document.createElement('style')
        tag.id = 'dsh-daily-journal-panel'
        document.head.appendChild(tag)
      }
      if (tag.textContent !== PANEL_CSS) tag.textContent = PANEL_CSS
    }

    // --------------------------------------------------------------- markdown ---

    function renderBlock(block, key) {
      if (block.kind === 'heading') {
        return h('h3', { key, style: styles.subhead }, inline(block.text, key))
      }
      if (block.kind === 'list') {
        return h('ul', { key, style: styles.list }, block.items.map((item, i) => {
          if (item.children !== undefined && item.children.length > 0) {
            return h('li', { key: i, style: { ...styles.listItem, ...styles.listItemNested } }, [
              h('span', { key: 't' }, inline(item.text, `${key}-${i}`)),
              h('ul', { key: 'c' }, item.children.map((child, j) => h('li', { key: j, style: { ...styles.listItem, ...styles.listItemNested } }, inline(typeof child === 'string' ? child : (child?.text ?? ''), `${key}-${i}-${j}`)))),
            ])
          }
          return h('li', { key: i, style: styles.listItem }, inline(typeof item === 'string' ? item : item.text, `${key}-${i}`))
        }))
      }
      if (block.kind === 'ordered') {
        return h('ol', { key, style: styles.ordered }, block.items.map((item, i) => h('li', { key: i }, inline(typeof item === 'string' ? item : item.text, `${key}-${i}`))))
      }
      if (block.kind === 'quote') {
        return h('blockquote', { key, style: styles.quote }, inline(block.text, key))
      }
      if (block.kind === 'table') {
        return tableBlock(block, key)
      }
      return h('p', { key, style: styles.paragraph }, inline(block.text, key))
    }

    const SUMMARY_CATEGORY = { 工作: 'work', 学习: 'study', 个人研究: 'research', work: 'work', study: 'study', research: 'research' }

    function summaryItems(section) {
      const rows = []
      if (!section) return rows
      for (const block of section.blocks) {
        if (block.kind === 'list' || block.kind === 'ordered') {
          for (const item of block.items) {
            const text = typeof item === 'string' ? item : item.text
            rows.push(summaryRow(text))
          }
        } else if (block.kind === 'paragraph') {
          rows.push(summaryRow(block.text))
        }
      }
      return rows
    }

    function summaryRow(raw) {
      // Only the generated `**工作**：` prefix is markup here. Everything after
      // it is the person's own text (a commit subject, todo or handwritten
      // line) and may contain literal backticks or `**` — stripping those
      // blindly used to turn "a**b" into "ab" and "**x** ... **y**" into
      // garbage. Keep the body raw and let `inline()` parse real pairs.
      const source = String(raw ?? '')
      let m = /^\*\*(工作|学习|个人研究|work|study|research)\*\*\s*[:：]\s*(.*)$/i.exec(source)
      if (m === null) m = /^(工作|学习|个人研究|work|study|research)\s*[:：]\s*(.*)$/i.exec(source)
      const body = m ? m[2] : source
      const category = m ? (SUMMARY_CATEGORY[m[1]] ?? SUMMARY_CATEGORY[m[1].toLowerCase()] ?? '') : ''
      const cut = body.indexOf('重点：')
      if (cut < 0) {
        return { category, labelKey: category ? CATEGORY_LOCALE[category] : '', text: body, meta: '', points: [] }
      }
      // Counts never intentionally contain markup; unescape only the meta
      // part, never the highlights.
      const meta = body.slice(0, cut).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/[。.\s]+$/, '')
      const points = body.slice(cut + 3).split(' ｜ ').map((point) => point.trim()).filter((point) => point.length > 0)
      return { category, labelKey: category ? CATEGORY_LOCALE[category] : '', text: body, meta, points }
    }

    function categoryOfTitle(title) {
      if (title.startsWith('工作') || /^work\b/i.test(title)) return 'work'
      if (title.startsWith('学习') || /^study\b/i.test(title)) return 'study'
      if (title.startsWith('个人研究') || /^research\b/i.test(title)) return 'research'
      return ''
    }

    function buildReportModel(source, t) {
      const blocks = parseMarkdown(source)
      const sections = []
      let current = { title: '', blocks: [] }
      let seenTitle = false
      for (const block of blocks) {
        if (block.kind === 'heading' && block.level === 1) { seenTitle = true; continue }
        if (block.kind === 'heading' && block.level === 2) {
          if (current.title.length > 0 || current.blocks.length > 0) sections.push(current)
          current = { title: block.text, blocks: [] }
          continue
        }
        current.blocks.push(block)
      }
      if (current.title.length > 0 || current.blocks.length > 0) sections.push(current)

      let summary = null
      const groups = { work: [], study: [], research: [], other: [] }
      for (const section of sections) {
        const title = section.title.trim()
        if (title === '数据概览' || title === 'Overview') continue
        if (/^总结(?:$|\s|\b)/.test(title) || /^summary\b/i.test(title)) {
          summary = section
          continue
        }
        if (title.length === 0) {
          const rest = section.blocks.filter((b) => b.kind !== 'quote')
          if (rest.length > 0) groups.other.push({ title: '', blocks: rest })
          continue
        }
        const category = categoryOfTitle(title)
        if (category) groups[category].push(section)
        else groups.other.push(section)
      }

      const countSection = (section) => section.blocks.reduce((n, b) => {
        if (b.kind === 'list' || b.kind === 'ordered') return n + b.items.length
        // Headings are decoration; a table, paragraph or quote is content
        // even though it has no list items. Counting only bullets made a tab
        // whose only content was a table look empty and hid it entirely.
        if (b.kind === 'heading') return n
        return n + 1
      }, 0)
      const tabs = CATEGORY_ORDER.map((key) => {
        const list = groups[key]
        return { key, label: categoryLabel(key, t), sections: list, count: list.reduce((n, s) => n + countSection(s), 0) }
      })
      if (groups.other.length > 0) {
        tabs.push({ key: 'other', label: t('other'), sections: groups.other, count: groups.other.reduce((n, s) => n + countSection(s), 0) })
      }
      return { summary, tabs }
    }

    function renderTabSections(tab, prefix) {
      const out = []
      tab.sections.forEach((section, sIdx) => {
        const children = []
        if (tab.key === 'other' && section.title.length > 0) {
          children.push(h('h3', { key: 'h', style: styles.otherTitle }, inline(section.title, `${prefix}-${sIdx}-h`)))
        }
        section.blocks.forEach((block, bIdx) => children.push(renderBlock(block, `${prefix}-${sIdx}-${bIdx}`)))
        out.push(h('section', { key: `${prefix}-${sIdx}`, style: tab.key === 'other' ? styles.otherSection : undefined }, children))
      })
      return out
    }

    // ------------------------------------------------------------ category chips ---

    function CategoryChips(props) {
      const t = props.t
      const value = Array.isArray(props.value) ? props.value : []
      const on = (key) => value.includes(key)
      return h('div', { role: 'group', 'aria-label': t('categoryPick'), title: t('categoryHint'), style: styles.chips }, CATEGORY_ORDER.map((key) => {
        const active = on(key)
        return h('button', {
          key, type: 'button', className: 'dsh-dr-chip' + (active ? ' is-on' : ''),
          style: active ? { ...styles.chip, ...styles.chipOn(CATEGORY_COLORS[key]) } : styles.chip,
          'aria-pressed': active, disabled: props.busy === true,
          onClick: () => props.onToggle(key),
        }, [
          h('span', { key: 'd', style: { ...styles.dot, marginTop: 0, background: active ? CATEGORY_COLORS[key] : 'var(--dsw-alias-label-tertiary)' } }),
          h('span', { key: 'l' }, categoryLabel(key, t)),
        ])
      }))
    }

    // -------------------------------------------------------------------- panel ---

    function Panel(props) {
      const t = props.t
      const inPage = props.inPage === true
      const [uid] = useState(() => 'dr-' + (++instanceSeq))
      const scrollTop = () => scrollToTop(uid)
      const [reports, setReports] = useState([])
      const [date, setDate] = useState('')
      const [record, setRecord] = useState(undefined)
      const [loadedDate, setLoadedDate] = useState('')
      const [bodyError, setBodyError] = useState(null)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [toast, setToast] = useState('')
      const [loaded, setLoaded] = useState(false)
      const [format, setFormat] = useState('md')
      const [targets, setTargets] = useState([])
      const [repos, setRepos] = useState([])
      const [repoStatus, setRepoStatus] = useState({})
      const [entries, setEntries] = useState([])
      const [entriesFor, setEntriesFor] = useState('')
      const [settings, setSettings] = useState(undefined)
      const [view, setView] = useState('read')
      const [pane, setPane] = useState('entries')
      const [detailTab, setDetailTab] = useState('')
      const [menu, setMenu] = useState('')
      const [confirm, setConfirm] = useState('')
      const [formOpen, setFormOpen] = useState('')
      const [newUrl, setNewUrl] = useState('')
      const [newKind, setNewKind] = useState('webhook')
      const [newPath, setNewPath] = useState('')
      const [newText, setNewText] = useState('')
      const [newEntryKind, setNewEntryKind] = useState('done')
      const [newEntryCategory, setNewEntryCategory] = useState('work')
      const [dateSeq] = useState(() => ({ current: 0 }))
      const [viewRef] = useState(() => ({ current: '' }))
      const [entriesRef] = useState(() => ({ current: '' }))
      const [entriesSeq] = useState(() => ({ current: 0 }))
      const [fallbackRef] = useState(() => ({ current: '' }))
      const [timer] = useState(() => ({ id: null }))
      const [addLock] = useState(() => ({ active: false }))
      viewRef.current = date

      const notify = useCallback((message) => {
        if (typeof message !== 'string' || message.length === 0) return
        setToast(message)
        if (timer.id !== null) clearTimeout(timer.id)
        timer.id = setTimeout(() => { timer.id = null; setToast('') }, 5000)
      }, [timer])

      useEffect(() => () => {
        if (timer.id !== null) { clearTimeout(timer.id); timer.id = null }
      }, [timer])

      const act = useCallback(async (label, run) => {
        setBusy(label)
        setError('')
        try {
          const message = await run()
          if (typeof message === 'string' && message.length > 0) notify(message)
        } catch (cause) {
          setError(describeError(cause, t))
        } finally {
          setBusy((current) => (current === label ? '' : current))
        }
      }, [t, notify])

      const refreshList = useCallback(async () => {
        const result = await call('list')
        const rows = Array.isArray(result.reports) ? result.reports : []
        setReports(rows)
        setDate((current) => {
          if (!current) return preferredDate(rows)
          if (fallbackRef.current && current === fallbackRef.current) {
            fallbackRef.current = ''
            return preferredDate(rows)
          }
          return current
        })
        setLoaded(true)
      }, [])

      const loadReport = useCallback(async (day) => {
        const seq = ++dateSeq.current
        if (typeof day !== 'string' || day.length === 0) {
          setRecord(undefined)
          setLoadedDate('')
          setBodyError(null)
          return
        }
        setLoadedDate('')
        try {
          const result = await callOrNull(`get?date=${encodeURIComponent(day)}`)
          if (seq !== dateSeq.current) return
          setRecord(result?.report)
          setBodyError(null)
          setLoadedDate(day)
        } catch (cause) {
          if (seq !== dateSeq.current) return
          setRecord(undefined)
          setBodyError({ date: day, cause })
          setLoadedDate(day)
        }
      }, [dateSeq])

      const loadEntries = useCallback(async (day) => {
        // Number every request, not just remember its day. Flipping the date
        // A → B → A quick enough leaves two A requests in flight; without a
        // sequence number the older one could arrive last, replace the newer
        // list, or (if it failed) empty it and raise a stale error.
        const seq = ++entriesSeq.current
        entriesRef.current = day
        if (typeof day !== 'string' || day.length === 0) { setEntries([]); setEntriesFor(''); return }
        try {
          const result = await call(`entries?date=${encodeURIComponent(day)}`)
          if (seq !== entriesSeq.current) return
          setEntries(Array.isArray(result.entries) ? result.entries : [])
          setEntriesFor(day)
        } catch (cause) {
          if (seq !== entriesSeq.current) return
          setEntries([])
          setEntriesFor(day)
          throw cause
        }
      }, [entriesRef, entriesSeq])

      const loadTargets = useCallback(async () => {
        const result = await call('targets')
        setTargets(Array.isArray(result.targets) ? result.targets : [])
      }, [])
      const loadRepos = useCallback(async () => {
        const result = await call('repos')
        setRepos(Array.isArray(result.repos) ? result.repos : [])
      }, [])
      const loadSettings = useCallback(async () => {
        const result = await call('config')
        setSettings(result.config ?? {})
      }, [])

      useEffect(() => {
        void refreshList().catch((cause) => {
          setError(describeError(cause, t))
          const fallback = dateKey(Date.now())
          fallbackRef.current = fallback
          setDate((current) => current || fallback)
          setLoaded(true)
        })
      }, [refreshList])

      useEffect(() => {
        void loadTargets().catch(() => {})
        void loadRepos().catch(() => {})
        void loadSettings().catch(() => {})
      }, [loadTargets, loadRepos, loadSettings])

      useEffect(() => {
        setDetailTab('')
        if (date.length === 0) return
        void loadReport(date)
        void loadEntries(date).catch((cause) => setError(describeError(cause, t)))
      }, [date, loadReport, loadEntries])

      const today = dateKey(Date.now())
      const yesterday = dateKey(Date.now() - 86400000)
      const hasReport = record !== undefined && loadedDate === date
      const yesterdayReady = reports.some((row) => row.date === yesterday && (row.status ?? 'ready') === 'ready')
      const hasEnabledTarget = targets.some((target) => target.enabled === true)
      const scheduleLine = settings === undefined || settings.scheduleEnabled === undefined
        ? ''
        : settings.scheduleEnabled !== true
          ? t('scheduleOff')
          : !settings.scheduleTime ? t('scheduleUnknown') : fill(t('scheduleLine'), { time: settings.scheduleTime })
      const lastPush = hasReport && Array.isArray(record.pushes) && record.pushes.length > 0 ? record.pushes[record.pushes.length - 1] : null
      const pushLine = lastPush
        ? `${t('pushLine')}: ${lastPush.target} · ${lastPush.ok === false ? `${t('pushFailed')}${lastPush.error ? ` (${lastPush.error})` : ''}` : t('pushOk')}`
        : ''
      const model = useMemo(() => buildReportModel(hasReport ? record.markdown : '', t), [hasReport, record?.markdown, t])
      const summaryRows = model.summary ? summaryItems(model.summary) : []

      const options = useMemo(() => {
        const map = new Map()
        const add = (value, sessions) => {
          if (!value || typeof value !== 'string' || value > today) return
          if (!map.has(value)) map.set(value, sessions)
        }
        for (const row of reports) add(row.date, typeof row.stats?.sessions === 'number' ? row.stats.sessions : null)
        add(today, undefined)
        add(date, undefined)
        add(yesterday, undefined)
        add(addDays(today, -2), undefined)
        return [...map.entries()].map(([value, sessions]) => ({ value, sessions })).sort((a, b) => b.value.localeCompare(a.value))
      }, [reports, date, today, yesterday])

      const dayLabels = useMemo(() => {
        const map = {}
        for (const option of options) {
          const info = describeDay(option.value, t)
          const state = typeof option.sessions === 'number'
            ? `${option.sessions} ${t('statsSessions')}`
            : option.sessions === null
              ? t('reportReadyShort')
              : t('noReportShort')
          map[option.value] = `${shortDate(option.value)} ${info.weekday} · ${state}`
        }
        return map
      }, [options, t])

      const chooseDate = (next) => {
        if (typeof next !== 'string' || next.length === 0) { setMenu(''); return }
        if (next > today) { setMenu(''); return }
        fallbackRef.current = ''
        if (next === date) { setMenu(''); return }
        setMenu('')
        setConfirm('')
        setFormOpen('')
        setDate(next)
        scrollTop()
      }

      const switchView = (next) => {
        if (next === view) return
        setMenu('')
        setConfirm('')
        setFormOpen('')
        setView(next)
        scrollTop()
      }

      const switchPane = (next) => {
        if (next === pane) return
        setMenu('')
        setConfirm('')
        setFormOpen('')
        setPane(next)
        scrollTop()
      }

      const refreshNow = () => act('refresh', async () => {
        await refreshList()
        await loadReport(viewRef.current)
        if (entriesRef.current) await loadEntries(entriesRef.current)
        return t('refreshed')
      })

      const addTarget = () => act('addTarget', async () => {
        const url = newUrl.trim()
        if (!url) return ''
        await call('targets', { kind: newKind, url })
        setNewUrl('')
        setNewKind('webhook')
        setFormOpen('')
        await loadTargets()
        return t('saved')
      })
      const removeTarget = (id) => act('removeTarget', async () => {
        await call('targets', { op: 'remove', id })
        await loadTargets()
        setConfirm('')
        return t('removed')
      })
      const addRepo = () => act('addRepo', async () => {
        const path = newPath.trim()
        if (!path) return ''
        await call('repos', { path })
        setNewPath('')
        setFormOpen('')
        await loadRepos()
        return t('saved')
      })
      const removeRepo = (id) => act('removeRepo', async () => {
        await call('repos', { op: 'remove', id })
        await loadRepos()
        setConfirm('')
        return t('removed')
      })
      const toggleRepoCategory = (repo, key) => act('toggleRepo', async () => {
        const current = Array.isArray(repo.categories) ? repo.categories : []
        const categories = current.includes(key) ? current.filter((c) => c !== key) : [...current, key]
        await call('repos', { id: repo.id, path: repo.path, categories })
        await loadRepos()
        await loadReport(viewRef.current)
        return t('saved')
      })
      const checkRepos = () => act('check', async () => {
        const result = await call('repos', { op: 'check' })
        const map = {}
        for (const row of Array.isArray(result.status) ? result.status : []) map[row.path] = row
        setRepoStatus(map)
        return ''
      })
      const addEntry = () => {
        // Close the gap between click and disabled render: a held Enter or a
        // double tap must not post the same line twice.
        if (addLock.active) return Promise.resolve()
        addLock.active = true
        return act('addEntry', async () => {
          const text = newText.trim()
          if (!text || date.length === 0) return ''
          if (text.length > 500) throw new Error('entry text is too long (max 500 characters)')
          const day = date
          const result = await call('entries', { date: day, kind: newEntryKind, text, category: newEntryCategory })
          setNewText('')
          setFormOpen('')
          // The save response carries the authoritative list for this day.
          // Applying it directly means a later read failure cannot make the
          // saved line vanish from the screen and invite a duplicate entry.
          if (entriesRef.current === day && Array.isArray(result?.entries)) {
            setEntries(result.entries)
            setEntriesFor(day)
          }
          await Promise.all([loadReport(day), refreshList()])
          return t('saved')
        }).finally(() => { addLock.active = false })
      }
      const removeEntry = (id) => act('removeEntry', async () => {
        const day = date
        const result = await call('entries', { op: 'remove', date: day, id })
        setConfirm('')
        if (entriesRef.current === day && Array.isArray(result?.entries)) {
          setEntries(result.entries)
          setEntriesFor(day)
        }
        await Promise.all([loadReport(day), refreshList()])
        return t('removed')
      })

      const build = (day) => act('build', async () => {
        const target = typeof day === 'string' && day.length > 0 ? day : date
        if (!target) return ''
        const origin = viewRef.current || target
        const result = await call('build', { date: target })
        const fresh = result.report
        await refreshList()
        if (viewRef.current === origin) {
          if (target === origin) {
            if (fresh !== undefined) {
              setRecord(fresh)
              setLoadedDate(target)
              setBodyError(null)
            } else {
              await loadReport(target)
            }
            await loadEntries(target).catch(() => {})
          } else {
            setDate(target)
          }
        }
        const stats = fresh?.stats
        if (stats === undefined) return `${t('built')} ${target}`
        return `${t('built')} ${fresh.date ?? target} · ${stats.sessions ?? 0} ${t('statsSessions')} · ${stats.turns ?? 0} ${t('statsTurns')} · ${stats.filesChanged ?? 0} ${t('statsFiles')} · ${stats.commits ?? 0} ${t('statsCommits')}`
      })

      const exportIt = (chosen) => act('export', async () => {
        if (!date) return ''
        const result = await call('export', { date, sessionId: props.sessionId, format: chosen ?? format })
        return `${t('exportedTo')} ${result.file}`
      })
      const exportIcs = () => act('calendar', async () => {
        if (!date) return ''
        const result = await call('ics', { date, sessionId: props.sessionId })
        if (result.calendar && result.calendar.ok === false) {
          return `${t('icsFailed')}: ${result.calendar.error ?? '?'} · ${t('icsTo')} ${result.file}`
        }
        return `${t('icsTo')} ${result.file}`
      })
      const pushIt = () => act('push', async () => {
        if (targets.length === 0) return t('noPushTargets')
        if (!date) return ''
        const result = await call('push', { date })
        const rows = Array.isArray(result.results) ? result.results : []
        if (rows.length === 0) return t('pushed')
        return rows.map((row) => `${row.target}: ${row.ok ? t('pushOk') : (row.error ?? t('pushFailed'))}`).join(' · ')
      })

      const retryAll = async () => {
        setError('')
        try {
          const day = viewRef.current
          const tasks = [refreshList(), loadTargets(), loadRepos(), loadSettings()]
          if (day) {
            tasks.push(loadReport(day))
            tasks.push(loadEntries(day))
          }
          const settled = await Promise.allSettled(tasks)
          const failed = settled.find((result) => result.status === 'rejected')
          if (failed) throw failed.reason
        } catch (cause) {
          setError(describeError(cause, t))
        }
      }

      // ------------------------------------------------------------- pieces ---

      const renderDateNav = (style) => h('div', { style: { ...styles.dateNav, ...(style ?? {}) } }, [
        h('button', {
          key: 'prev', type: 'button', className: 'dsh-dr-icon', style: styles.iconBtn,
          'aria-label': t('prevDay'), title: t('prevDay'), disabled: busy !== '' || !date,
          onClick: () => chooseDate(addDays(date, -1)),
        }, h(Icon, { name: 'left', size: 16 })),
        h('select', {
          key: 'pick', className: 'dsh-dr-datein', style: styles.dateSelect, value: date || '', disabled: busy !== '' || options.length === 0,
          'aria-label': t('pickDate'), title: t('pickDate'),
          onChange: (event) => chooseDate(event.target.value),
        }, options.map((option) => h('option', { key: option.value, value: option.value }, dayLabels[option.value] ?? option.value))),
        h('button', {
          key: 'next', type: 'button', className: 'dsh-dr-icon', style: styles.iconBtn,
          'aria-label': t('nextDay'), title: t('nextDay'), disabled: busy !== '' || !date || date >= today,
          onClick: () => chooseDate(addDays(date, 1)),
        }, h(Icon, { name: 'right', size: 16 })),
        h('button', {
          key: 'today', type: 'button', className: 'dsh-dr-ghost', style: styles.ghost,
          disabled: busy !== '' || !date || date === today, onClick: () => chooseDate(today),
        }, t('today')),
      ])

      const renderEntryForm = () => h('form', {
        style: styles.form,
        onSubmit: (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); void addEntry() },
      }, [
        h('label', { key: 'text', style: styles.field }, [
          h('span', { key: 'l', style: styles.fieldLabel }, t('entryTextLabel')),
          h('input', { key: 'i', type: 'text', value: newText, placeholder: t('entryPlaceholder'), autoFocus: true, disabled: busy !== '', maxLength: 500, onChange: (event) => setNewText(event.target.value) }),
        ]),
        h('div', { key: 'row', style: styles.formRow }, [
          h('label', { key: 'kind', style: styles.formField }, [
            h('span', { key: 'l', style: styles.fieldLabel }, t('kindLabel')),
            h('select', { key: 's', value: newEntryKind, disabled: busy !== '', onChange: (event) => setNewEntryKind(event.target.value) }, [
              h('option', { key: 'done', value: 'done' }, t('kindDone')),
              h('option', { key: 'doing', value: 'doing' }, t('kindDoing')),
              h('option', { key: 'note', value: 'note' }, t('kindNote')),
            ]),
          ]),
          h('label', { key: 'cat', style: styles.formField }, [
            h('span', { key: 'l', style: styles.fieldLabel }, t('categoryPick')),
            h('select', { key: 's', value: newEntryCategory, disabled: busy !== '', onChange: (event) => setNewEntryCategory(event.target.value) }, CATEGORY_ORDER.map((key) => h('option', { key, value: key }, categoryLabel(key, t)))),
          ]),
          h('div', { key: 'actions', style: styles.formActions }, [
            h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost', style: styles.ghost, disabled: busy !== '', onClick: () => { setFormOpen(''); setNewText('') } }, t('cancel')),
            h('button', { key: 'send', type: 'submit', className: 'dsh-dr-primary', style: { ...styles.primary, ...styles.formSubmit }, disabled: busy !== '' || newText.trim().length === 0 }, busy === 'addEntry' ? t('workingSave') : t('addEntry')),
          ]),
        ]),
      ])

      const renderRepoForm = () => h('form', {
        style: styles.form,
        onSubmit: (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); void addRepo() },
      }, [
        h('label', { key: 'path', style: styles.field }, [
          h('span', { key: 'l', style: styles.fieldLabel }, t('repoPathLabel')),
          h('input', { key: 'i', type: 'text', value: newPath, placeholder: t('pathPlaceholder'), autoFocus: true, onChange: (event) => setNewPath(event.target.value) }),
        ]),
        h('div', { key: 'row', style: styles.formRow }, [
          h('div', { key: 'actions', style: styles.formActions }, [
            h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost', style: styles.ghost, disabled: busy !== '', onClick: () => { setFormOpen(''); setNewPath('') } }, t('cancel')),
            h('button', { key: 'send', type: 'submit', className: 'dsh-dr-primary', style: { ...styles.primary, ...styles.formSubmit }, disabled: busy !== '' || newPath.trim().length === 0 }, busy === 'addRepo' ? t('workingSave') : t('addRepo')),
          ]),
        ]),
      ])

      const renderTargetForm = () => h('form', {
        style: styles.form,
        onSubmit: (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); void addTarget() },
      }, [
        h('label', { key: 'url', style: styles.field }, [
          h('span', { key: 'l', style: styles.fieldLabel }, t('webhookLabel')),
          h('input', { key: 'i', type: 'text', value: newUrl, placeholder: t('urlPlaceholder'), autoFocus: true, onChange: (event) => setNewUrl(event.target.value) }),
        ]),
        h('div', { key: 'row', style: styles.formRow }, [
          h('label', { key: 'kind', style: styles.formField }, [
            h('span', { key: 'l', style: styles.fieldLabel }, t('targetKindLabel')),
            h('select', { key: 's', value: newKind, onChange: (event) => setNewKind(event.target.value) }, [
              h('option', { key: 'webhook', value: 'webhook' }, t('kindWebhook')),
              h('option', { key: 'wecom', value: 'wecom' }, t('kindWecom')),
              h('option', { key: 'feishu', value: 'feishu' }, t('kindFeishu')),
            ]),
          ]),
          h('div', { key: 'actions', style: styles.formActions }, [
            h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost', style: styles.ghost, disabled: busy !== '', onClick: () => { setFormOpen(''); setNewUrl('') } }, t('cancel')),
            h('button', { key: 'send', type: 'submit', className: 'dsh-dr-primary', style: { ...styles.primary, ...styles.formSubmit }, disabled: busy !== '' || newUrl.trim().length === 0 }, busy === 'addTarget' ? t('workingSave') : t('add')),
          ]),
        ]),
      ])

      const renderRemove = (key, onRemove, workingKey) => {
        if (confirm === key) {
          return h('div', { style: styles.confirm }, [
            h('span', { key: 't', style: styles.confirmText }, t('confirmRemove')),
            h('button', { key: 'c', type: 'button', className: 'dsh-dr-ghost', style: { ...styles.ghost, height: '32px', padding: '0 8px' }, disabled: busy !== '', autoFocus: true, onClick: () => setConfirm('') }, t('cancel')),
            h('button', { key: 'd', type: 'button', style: styles.dangerSolid, disabled: busy !== '', onClick: () => { void onRemove() } }, busy === workingKey ? t('workingRemove') : t('remove')),
          ])
        }
        return h('button', {
          type: 'button', className: 'dsh-dr-linkbtn dsh-dr-danger', style: { ...styles.linkBtn, ...styles.linkBtnDanger },
          disabled: busy !== '', onClick: () => setConfirm(key),
        }, t('remove'))
      }

      const renderEntriesPane = () => {
        const listReady = entriesFor === date
        const shown = listReady ? entries : []
        const kindText = (kind) => kind === 'done' ? t('kindDone') : kind === 'doing' ? t('kindDoing') : t('kindNote')
        return h('div', { style: styles.pane }, [
          h('div', { key: 'date', style: styles.paneDate }, [
            h('span', { key: 'l', style: styles.paneDateLabel }, t('entryDateLabel')),
            h('div', { key: 'nav', style: { flex: '1 1 auto', minWidth: 0 } }, renderDateNav({ marginBottom: 0 })),
          ]),
          h('div', { key: 'head', style: { ...styles.paneHead, marginTop: '8px' } }, [
            h('p', { key: 'hint', style: styles.paneHint }, t('entriesHint')),
          ]),
          h('div', { key: 'add', style: styles.addWrap },
            formOpen === 'entries'
              ? renderEntryForm()
              : h('button', { type: 'button', className: 'dsh-dr-ghost', style: styles.addToggle, disabled: busy !== '' || !date, onClick: () => setFormOpen('entries') }, t('addEntryOpen'))),
          h('div', { key: 'list', style: { marginTop: '6px' } }, !listReady
            ? h('p', { style: styles.loadingLine, role: 'status' }, t('entriesLoading'))
            : shown.length === 0
              ? h('p', { style: styles.emptyLine }, t('entriesEmpty'))
              : shown.map((entry) => {
                const removeKey = 'entry:' + entry.id
                const confirming = confirm === removeKey
                return h('div', { key: entry.id, className: 'dsh-dr-item', style: styles.item }, [
                h('div', { key: 'm', style: styles.itemMain }, [
                  h('div', { key: 't', style: styles.itemTitle }, entry.text),
                  h('div', { key: 'meta', style: styles.itemMeta }, [
                    h('span', { key: 'kind', style: styles.kindText }, kindText(entry.kind)),
                    entry.category && CATEGORY_COLORS[entry.category] ? h('span', { key: 'cat', style: styles.catLabel }, [
                      h('span', { key: 'd', style: { ...styles.dot, marginTop: 0, background: CATEGORY_COLORS[entry.category] } }),
                      h('span', { key: 'l' }, categoryText(entry.category, t)),
                    ]) : null,
                  ]),
                ]),
                confirming ? null : h('div', { key: 's', style: styles.itemSide }, renderRemove(removeKey, () => removeEntry(entry.id), 'removeEntry')),
                confirming ? h('div', { key: 'c', style: styles.confirmRow }, renderRemove(removeKey, () => removeEntry(entry.id), 'removeEntry')) : null,
              ])
              })),
        ])
      }

      const renderReposPane = () => h('div', { style: styles.pane }, [
        h('div', { key: 'head', style: styles.paneHead }, [
          h('p', { key: 'hint', style: styles.paneHint }, t('reposHint')),
          h('button', { key: 'check', type: 'button', className: 'dsh-dr-ghost', style: styles.ghost, disabled: busy !== '', onClick: () => { void checkRepos() } }, busy === 'check' ? t('checking') : t('check')),
        ]),
        h('div', { key: 'add', style: styles.addWrap },
          formOpen === 'repos'
            ? renderRepoForm()
            : h('button', { type: 'button', className: 'dsh-dr-ghost', style: styles.addToggle, disabled: busy !== '', onClick: () => setFormOpen('repos') }, t('addRepoOpen'))),
        h('div', { key: 'list', style: { marginTop: '6px' } }, repos.length === 0
          ? h('p', { style: styles.emptyLine }, t('reposEmpty'))
          : repos.map((repo) => {
            const probe = repoStatus[repo.path]
            const removeKey = 'repo:' + repo.id
            const confirming = confirm === removeKey
            return h('div', { key: repo.id, className: 'dsh-dr-item', style: styles.item }, [
              h('div', { key: 'm', style: styles.itemMain }, [
                h('div', { key: 't', style: styles.itemTitle }, repo.label || repo.path),
                h('div', { key: 'p', style: styles.itemMetaLine, title: repo.display || repo.path }, repo.display || repo.path),
                h(CategoryChips, { key: 'chips', t, value: repo.categories, busy: busy !== '', onToggle: (key) => { void toggleRepoCategory(repo, key) } }),
                probe ? h('div', { key: 'probe', style: styles.probeRow }, h('span', {
                  style: probe.ok ? { ...styles.badge, ...styles.badgeOk } : { ...styles.badge, ...styles.badgeBad },
                }, probe.ok ? `${t('available')}${typeof probe.count === 'number' ? ` · ${probe.count}` : ''}` : `${t('badLabel')} · ${probe.reason ?? ''}`)) : null,
              ]),
              confirming ? null : h('div', { key: 's', style: styles.itemSide }, renderRemove(removeKey, () => removeRepo(repo.id), 'removeRepo')),
              confirming ? h('div', { key: 'c', style: styles.confirmRow }, renderRemove(removeKey, () => removeRepo(repo.id), 'removeRepo')) : null,
            ])
          })),
      ])

      const renderTargetsPane = () => h('div', { style: styles.pane }, [
        h('div', { key: 'head', style: styles.paneHead }, [
          h('p', { key: 'hint', style: styles.paneHint }, t('targetsHint')),
        ]),
        h('div', { key: 'add', style: styles.addWrap },
          formOpen === 'targets'
            ? renderTargetForm()
            : h('button', { type: 'button', className: 'dsh-dr-ghost', style: styles.addToggle, disabled: busy !== '', onClick: () => setFormOpen('targets') }, t('addTargetOpen'))),
        h('div', { key: 'list', style: { marginTop: '6px' } }, targets.length === 0
          ? h('p', { style: styles.emptyLine }, t('targetsEmpty'))
          : targets.map((target) => {
            const removeKey = 'target:' + target.id
            const confirming = confirm === removeKey
            return h('div', { key: target.id, className: 'dsh-dr-item', style: styles.item }, [
            h('div', { key: 'm', style: styles.itemMain }, [
              h('div', { key: 't', style: styles.itemTitle }, target.label || target.kind),
              h('div', { key: 'p', style: styles.itemMetaLine, title: target.url }, `${target.kind} · ${target.url}`),
            ]),
            h('div', { key: 's', style: styles.itemSide }, [
              h('span', { key: 'b', style: target.enabled ? { ...styles.badge, ...styles.badgeOk } : styles.badge }, target.enabled ? t('enabled') : t('disabled')),
              confirming ? null : h('span', { key: 'r' }, renderRemove(removeKey, () => removeTarget(target.id), 'removeTarget')),
            ]),
            confirming ? h('div', { key: 'c', style: styles.confirmRow }, renderRemove(removeKey, () => removeTarget(target.id), 'removeTarget')) : null,
          ])
          })),
      ])

      const managePanes = [
        { key: 'entries', label: t('entries'), count: entries.length },
        { key: 'repos', label: t('repos'), count: repos.length },
        { key: 'targets', label: t('targets'), count: targets.length },
      ]
      const activePane = managePanes.find((item) => item.key === pane) ?? managePanes[0]

      const handleTabKey = (event, list, index, idPrefix, pick) => {
        const key = event?.key
        let next = index
        if (key === 'ArrowRight') next = (index + 1) % list.length
        else if (key === 'ArrowLeft') next = (index - 1 + list.length) % list.length
        else if (key === 'Home') next = 0
        else if (key === 'End') next = list.length - 1
        else return
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        if (next !== index) {
          pick(list[next].key)
          if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
            const el = document.getElementById(idPrefix + list[next].key)
            if (el && typeof el.focus === 'function') el.focus()
          }
        }
      }

      // ------------------------------------------------------------ read view ---

      const readView = () => {
        const info = date ? describeDay(date, t) : { weekday: '', relative: '' }
        const m = Number(date.slice(5, 7))
        const d = Number(date.slice(8, 10))
        const longDate = fill(t('dateTitle'), { m, d })
        const year = date.slice(0, 4)

        let mastSub = null
        if (hasReport) {
          const pieces = []
          const fromRaw = record.from ?? record.range?.from
          const toRaw = record.to ?? record.range?.to
          // The stored window is epoch milliseconds; hand-written fixtures may
          // pass wall-clock strings. Format the numbers so the header reads
          // 00:00 – 24:00 rather than a pair of timestamps.
          const from = typeof fromRaw === 'number' ? clockKey(fromRaw) : fromRaw
          const to = typeof toRaw === 'number' ? clockKey(toRaw) : toRaw
          if (from && to) pieces.push(`${from} – ${to === '00:00' ? '24:00' : to}`)
          const updatedRaw = record.updatedAt ?? record.updated_at
          if (updatedRaw != null) {
            const updated = clockKey(updatedRaw)
            if (!updated.includes('NaN')) pieces.push(`${t('updatedAt')} ${updated}`)
          }
          if (pieces.length > 0) mastSub = h('div', { key: 'sub', style: styles.mastSub }, pieces.map((piece, i) => h('span', { key: i }, piece)))
        }

        let statsEl = null
        if (hasReport) {
          const stats = record.stats ?? {}
          const cells = [
            ['statsSessions', stats.sessions],
            ['statsTurns', stats.turns],
            ['statsFiles', stats.filesChanged],
            ['statsCommits', stats.commits],
          ]
          statsEl = h('div', { key: 'stats', style: styles.stats }, cells.map(([key, value]) => h('div', { key, style: styles.stat }, [
            h('span', { key: 'v', style: styles.statValue }, String(value ?? 0)),
            h('span', { key: 'l', style: styles.statLabel }, t(key)),
          ])))
        } else {
          statsEl = h('div', { key: 'rule', style: styles.rule })
        }

        const masthead = h('header', { key: 'mast', style: styles.masthead }, [
          h('div', { key: 'top', style: styles.mastTop }, [
            h('h2', { key: 'title', style: styles.dayTitle, className: 'dsh-dr-daytitle' }, longDate),
            date === today ? h('span', { key: 'seal', style: styles.seal, 'aria-label': t('today') }, t('todaySeal')) : null,
            h('div', { key: 'meta', style: styles.mastMeta }, [
              h('span', { key: 'y' }, year), h('span', { key: 'd' }, '·'), h('span', { key: 'w' }, info.weekday),
            ]),
          ]),
          mastSub,
          statsEl,
        ])

        // actions (only with a report)
        let actionsEl = null
        if (hasReport) {
          const exportMenu = menu === 'export' ? h('div', { key: 'em', className: 'dsh-dr-menu', role: 'menu', 'aria-label': t('format'), style: styles.menu }, [
            ['md', 'menuFormatMd'], ['docx', 'menuFormatDocx'],
          ].map(([fmt, key]) => h('button', {
            key: fmt, type: 'button', role: 'menuitemradio', 'aria-checked': format === fmt,
            className: 'dsh-dr-menuitem', style: styles.menuItem,
            onClick: () => { setMenu(''); setFormat(fmt); void exportIt(fmt) },
          }, [
            h('span', { key: 'c', style: { width: '14px', display: 'inline-flex' } }, format === fmt ? h(Icon, { name: 'check', size: 14 }) : null),
            h('span', { key: 'l' }, key === 'menuFormatMd' ? t('menuFormatMd') : t('menuFormatDocx')),
          ]))) : null
          const moreItems = [
            { key: 'regen', label: t('regenerate'), onClick: () => { setMenu(''); void build(date) } },
          ]
          if (date === today) moreItems.push({ key: 'yday', label: fill(t('buildYesterdayFor'), { date: shortDate(yesterday) }), onClick: () => { setMenu(''); void build(yesterday) } })
          const moreMenu = menu === 'more' ? h('div', { key: 'mm', className: 'dsh-dr-menu', role: 'menu', 'aria-label': t('moreActions'), style: styles.menu }, moreItems.map((item) => h('button', {
            key: item.key, type: 'button', role: 'menuitem', className: 'dsh-dr-menuitem', style: styles.menuItem, onClick: item.onClick,
          }, item.label))) : null

          const exportDisabled = busy !== ''
          actionsEl = h('div', { key: 'actions', style: styles.actions }, [
            h('button', {
              key: 'export', type: 'button', className: 'dsh-dr-action dsh-dr-actionmain', style: styles.action,
              'aria-haspopup': 'menu', 'aria-expanded': menu === 'export', disabled: exportDisabled,
              onClick: () => setMenu(menu === 'export' ? '' : 'export'),
            }, [h('span', { key: 'l' }, busy === 'export' ? t('workingExport') : t('export')), h(Icon, { key: 'i', name: 'down', size: 12 })]),
            h('button', {
              key: 'ics', type: 'button', className: 'dsh-dr-action', style: styles.action, disabled: busy !== '', title: t('calendar'),
              onClick: () => { void exportIcs() },
            }, busy === 'calendar' ? t('workingCalendar') : t('exportIcs')),
            h('button', {
              key: 'push', type: 'button', className: 'dsh-dr-action', style: styles.action,
              disabled: busy !== '' || !hasEnabledTarget, title: !hasEnabledTarget ? t('noEnabledTargets') : undefined,
              onClick: () => { void pushIt() },
            }, busy === 'push' ? t('workingPush') : t('push')),
            h('button', {
              key: 'more', type: 'button', className: 'dsh-dr-icon', style: styles.iconBtn,
              'aria-label': t('moreActions'), title: t('moreActions'), 'aria-haspopup': 'menu', 'aria-expanded': menu === 'more',
              disabled: busy !== '', onClick: () => setMenu(menu === 'more' ? '' : 'more'),
            }, h(Icon, { name: 'more', size: 16 })),
            !hasEnabledTarget ? h('span', { key: 'hint', style: styles.actionDisabledNote }, t('noEnabledTargets')) : null,
            !hasEnabledTarget ? h('button', { key: 'go', type: 'button', className: 'dsh-dr-linkbtn', style: styles.linkBtn, disabled: busy !== '', onClick: () => { setPane('targets'); setView('manage'); scrollTop() } }, t('goAddTarget')) : null,
            exportMenu, moreMenu,
          ])
        }

        let bodyEl = null
        if (date.length === 0) {
          bodyEl = loaded ? null : h('div', { key: 'load', style: styles.loadingWrap, role: 'status', 'aria-busy': 'true' }, [
            h('div', { key: 'a', className: 'dsh-dr-skel', style: { width: '62%' } }),
            h('div', { key: 'b', className: 'dsh-dr-skel', style: { width: '88%' } }),
            h('div', { key: 'c', className: 'dsh-dr-skel', style: { width: '74%' } }),
            h('div', { key: 't', style: styles.loadingText }, t('loading')),
          ])
        } else if (loadedDate !== date) {
          bodyEl = h('div', { key: 'load', style: styles.loadingWrap, role: 'status', 'aria-busy': 'true' }, [
            h('div', { key: 'a', className: 'dsh-dr-skel', style: { width: '62%' } }),
            h('div', { key: 'b', className: 'dsh-dr-skel', style: { width: '88%' } }),
            h('div', { key: 'c', className: 'dsh-dr-skel', style: { width: '74%' } }),
            h('div', { key: 't', style: styles.loadingText }, t('loading')),
          ])
        } else if (bodyError && bodyError.date === date) {
          bodyEl = h('div', { key: 'err', role: 'alert', style: { ...styles.errorBar, ...styles.errorBarInline } }, [
            h('span', { key: 't', style: styles.errorText }, describeError(bodyError.cause, t)),
            h('button', { key: 'r', type: 'button', className: 'dsh-dr-linkbtn', style: styles.linkBtn, onClick: () => { void loadReport(date) } }, t('retry')),
          ])
        } else if (hasReport) {
          const detailTabs = model.tabs
          const activeTab = detailTabs.find((tab) => tab.key === detailTab) ?? detailTabs.find((tab) => tab.count > 0) ?? detailTabs[0]
          const summaryBlock = model.summary && summaryRows.length > 0 ? h('section', { key: 'summary', style: styles.summarySection }, [
            h('h3', { key: 'l', style: styles.sectionTitle }, t('summaryLabel')),
            h('ul', { key: 'l', style: styles.summaryList }, summaryRows.map((row, i) => h('li', { key: i, style: styles.summaryItem }, [
              h('span', { key: 'd', style: { ...styles.dot, background: row.category ? CATEGORY_COLORS[row.category] : 'var(--dsw-alias-label-tertiary)' } }),
              h('div', { key: 'b', style: styles.summaryBody }, [
                h('div', { key: 'h', style: styles.summaryHead }, [
                  h('span', { key: 'l', style: styles.summaryLabel }, row.labelKey ? categoryLabel(row.category, t) : ''),
                  row.meta.length > 0
                    ? h('span', { key: 'm', style: styles.summaryMeta }, row.meta)
                    : h('span', { key: 't', style: styles.summaryText }, inline(row.text, `sum-${i}`)),
                ]),
                row.points.length > 0
                  ? h('ul', { key: 'p', style: styles.summaryPoints }, row.points.map((point, j) => h('li', { key: j, style: styles.summaryPoint }, inline(point, `sum-${i}-${j}`))))
                  : null,
              ]),
            ]))),
          ]) : null
          const tablist = h('div', { key: 'tabs', role: 'tablist', 'aria-label': t('tabsLabel'), style: styles.tabs, className: 'dsh-dr-tabs' }, detailTabs.map((tab, index) => {
            const active = activeTab.key === tab.key
            return h('button', {
              key: tab.key, id: `${uid}-dt-${tab.key}`, type: 'button', role: 'tab', 'aria-selected': active, 'aria-controls': `${uid}-dp-${tab.key}`,
              tabIndex: active ? 0 : -1, className: 'dsh-dr-tab' + (active ? ' is-on' : ''),
              style: active ? { ...styles.tabBtn, ...styles.tabBtnOn } : styles.tabBtn,
              onClick: () => setDetailTab(tab.key),
              onKeyDown: (event) => handleTabKey(event, detailTabs, index, `${uid}-dt-`, setDetailTab),
            }, [
              h('span', { key: 'l' }, tab.label),
              h('span', { key: 'c', style: active ? { ...styles.tabCount, ...styles.tabCountOn } : styles.tabCount }, String(tab.count)),
            ])
          }))
          const tabPanel = h('div', {
            key: 'panel', role: 'tabpanel', id: `${uid}-dp-${activeTab.key}`, 'aria-labelledby': `${uid}-dt-${activeTab.key}`,
            className: 'dsh-dr-prose', style: { ...styles.tabPanel, ...styles.prose },
          }, activeTab.count === 0
            ? h('p', { key: 'none', style: styles.categoryEmpty }, fill(t('noCategoryItems'), { c: activeTab.label }))
            : renderTabSections(activeTab, `sec-${activeTab.key}`))
          bodyEl = h('div', { key: 'report', style: { paddingTop: '4px' } }, [
            summaryBlock,
            tablist,
            tabPanel,
          ])
        } else {
          const emptyNote = scheduleLine.length > 0 ? null : h('p', { key: 'note', style: styles.emptyNote }, t('emptyReport'))
          bodyEl = h('div', { key: 'empty', style: styles.empty }, [
            h('p', { key: 't', style: styles.emptyTitle }, t('noReportHint')),
            scheduleLine.length > 0 ? h('p', { key: 'sched', style: styles.emptyText }, scheduleLine) : null,
            entriesFor === date && entries.length > 0 ? h('p', { key: 'pend', style: styles.emptyEntries }, fill(t('entriesPending'), { n: entries.length })) : null,
            h('div', { key: 'actions', style: styles.emptyActions }, [
              h('button', {
                key: 'build', type: 'button', className: 'dsh-dr-primary', style: styles.primary, disabled: busy !== '' || !date,
                title: fill(t('buildForHint'), { date: shortDate(date) }),
                onClick: () => { void build() },
              }, busy === 'build' ? t('workingBuild') : fill(t('buildFor'), { date: shortDate(date) })),
              date === today
                ? (yesterdayReady
                  ? h('button', {
                      key: 'yday', type: 'button', className: 'dsh-dr-ghost', style: styles.ghost, disabled: busy !== '', title: t('viewYesterdayHint'),
                      onClick: () => chooseDate(yesterday),
                    }, fill(t('viewYesterdayFor'), { date: shortDate(yesterday) }))
                  : h('button', {
                      key: 'yday', type: 'button', className: 'dsh-dr-ghost', style: styles.ghost, disabled: busy !== '', title: t('buildYesterdayHint'),
                      onClick: () => { void build(yesterday) },
                    }, fill(t('buildYesterdayFor'), { date: shortDate(yesterday) })))
                : null,
            ]),
            emptyNote,
          ])
        }

        const footer = hasReport && (scheduleLine.length > 0 || pushLine.length > 0)
          ? h('footer', { key: 'footer', style: styles.footer }, [
            scheduleLine.length > 0 ? h('div', { key: 'sch' }, scheduleLine) : null,
            pushLine.length > 0 ? h('div', { key: 'push' }, pushLine) : null,
          ])
          : null

        return h('div', { key: 'read', style: { minWidth: 0 } }, [
          renderDateNav(),
          date ? masthead : null,
          actionsEl,
          busy === 'build' && hasReport ? h('div', { key: 'bn', style: styles.actionNote, role: 'status' }, t('workingBuild')) : null,
          bodyEl,
          footer,
        ])
      }

      // ---------------------------------------------------------- manage view ---

      const manageView = () => {
        const tablist = h('div', { key: 'mtabs', role: 'tablist', 'aria-label': t('manageTabsLabel'), style: { ...styles.tabs, ...styles.manageTabs }, className: 'dsh-dr-tabs' }, managePanes.map((item, index) => {
          const active = item.key === activePane.key
          return h('button', {
            key: item.key, id: `${uid}-mt-${item.key}`, type: 'button', role: 'tab', 'aria-selected': active, 'aria-controls': `${uid}-mp-${item.key}`,
            tabIndex: active ? 0 : -1, className: 'dsh-dr-tab' + (active ? ' is-on' : ''),
            style: active ? { ...styles.tabBtn, ...styles.tabBtnOn } : styles.tabBtn,
            onClick: () => switchPane(item.key),
            onKeyDown: (event) => handleTabKey(event, managePanes, index, `${uid}-mt-`, switchPane),
          }, [
            h('span', { key: 'l' }, item.label),
            h('span', { key: 'c', style: active ? { ...styles.tabCount, ...styles.tabCountOn } : styles.tabCount }, String(item.count)),
          ])
        }))
        const panel = h('div', { key: 'mp', role: 'tabpanel', id: `${uid}-mp-${activePane.key}`, 'aria-labelledby': `${uid}-mt-${activePane.key}` },
          activePane.key === 'entries' ? renderEntriesPane() : activePane.key === 'repos' ? renderReposPane() : renderTargetsPane())
        return h('div', { key: 'manage', style: { minWidth: 0 } }, [tablist, panel])
      }

      const viewItems = [{ key: 'read' }, { key: 'manage' }]
      const topbar = h('div', { key: 'top', style: styles.top, className: 'dsh-dr-top' }, [
        inPage ? h('div', { key: 'left', style: { flex: '1 1 0' } }) : h('div', { key: 'brand', style: styles.brand }, [
          h('span', { key: 't', style: styles.brandTitle }, t('title')),
          h('span', { key: 's', style: styles.brandSub, className: 'dsh-dr-brandsub' }, 'Daily'),
        ]),
        h('div', { key: 'seg', role: 'tablist', 'aria-label': t('viewSwitch'), style: styles.seg }, viewItems.map((item, index) => {
          const key = item.key
          const active = view === key
          return h('button', {
            key, id: `${uid}-view-${key}`, type: 'button', role: 'tab', 'aria-selected': active, 'aria-controls': `${uid}-viewpanel`,
            tabIndex: active ? 0 : -1, className: 'dsh-dr-segbtn' + (active ? ' is-on' : ''),
            style: active ? { ...styles.segBtn, ...styles.segBtnOn } : styles.segBtn,
            onClick: () => switchView(key),
            onKeyDown: (event) => handleTabKey(event, viewItems, index, `${uid}-view-`, switchView),
          }, key === 'read' ? t('read') : t('manage'))
        })),
        h('div', { key: 'right', style: styles.topRight }, h('button', {
          type: 'button', className: 'dsh-dr-icon', style: styles.iconBtn,
          'aria-label': busy === 'refresh' ? t('workingRefresh') : t('refresh'), title: busy === 'refresh' ? t('workingRefresh') : t('refresh'),
          disabled: busy !== '', onClick: () => { void refreshNow() },
        }, busy === 'refresh' ? h(Icon, { name: 'close', size: 15 }) : h(Icon, { name: 'refresh', size: 16 }))),
      ])

      const banner = error.length > 0 ? h('div', { key: 'banner', role: 'alert', style: styles.errorBar }, [
        h('span', { key: 't', style: styles.errorText }, error),
        h('button', { key: 'r', type: 'button', className: 'dsh-dr-linkbtn', style: styles.linkBtn, onClick: () => { void retryAll() } }, t('retry')),
        h('button', {
          key: 'x', type: 'button', className: 'dsh-dr-icon', style: styles.errorIconBtn,
          'aria-label': t('dismiss'), title: t('dismiss'), onClick: () => setError(''),
        }, h(Icon, { name: 'close', size: 14 })),
      ]) : null

      const onRootKeyDown = (event) => {
        if (event?.key !== 'Escape') return
        if (menu !== '') setMenu('')
        else if (confirm !== '') setConfirm('')
      }

      return h('div', { className: 'dsh-dr-root', style: styles.root, onKeyDown: onRootKeyDown }, [
        topbar,
        h('div', { key: 'body', id: uid, className: 'dsh-dr-body', style: styles.body, tabIndex: -1 }, [
          h('div', { key: 'content', id: `${uid}-viewpanel`, role: 'tabpanel', 'aria-labelledby': `${uid}-view-${view}`, className: 'dsh-dr-content', style: styles.content }, [
            banner,
            view === 'read' ? readView() : manageView(),
          ]),
        ]),
        menu !== '' ? h('div', { key: 'scrim', className: 'dsh-dr-scrim', 'aria-hidden': 'true', onClick: () => setMenu(''), style: { position: 'absolute', inset: 0, zIndex: 20 } }) : null,
        toast.length > 0 ? h('div', { key: 'toast', className: 'dsh-dr-toast', role: 'status', 'aria-live': 'polite', style: styles.toast }, toast) : null,
      ])
    }

    function Title(props) {
      return h('span', null, props.t('title'))
    }

    function Page(props) {
      return h('div', { className: 'dsh-dr-page', style: styles.page }, [
        h('header', { key: 'h', style: styles.pageHeader }, [
          h('div', { key: 't', style: styles.pageHeading }, [
            h('span', { key: 'a', style: styles.pageTitle }, props.t('guideTitle')),
            h('span', { key: 'b', style: styles.pageSubtitle }, props.t('guideDesc')),
          ]),
          h('button', { key: 'b', type: 'button', className: 'dsh-dr-ghost', style: styles.ghost, onClick: props.backToConversation }, props.t('back')),
        ]),
        h('div', { key: 'b', style: styles.pageBody }, h(Panel, { ...props, inPage: true })),
      ])
    }

    function PanelIcon(props) {
      const edge = typeof props.size === 'number' && props.size > 0 ? props.size : 16
      return h('svg', { width: edge, height: edge, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, [
        h('rect', { key: 'r', x: 4, y: 3, width: 16, height: 18, rx: 2.5 }),
        h('path', { key: 'a', d: 'M8 8h8' }),
        h('path', { key: 'b', d: 'M8 12h8' }),
        h('path', { key: 'c', d: 'M8 16h5' }),
      ])
    }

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
