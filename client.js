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
    /** sessionStorage slot that carries a data-folder outcome across a plugin reload. */
    const DATA_DIR_NOTICE_KEY = 'dsh-daily-report.data-dir-notice'
    /** Backend migration stages → dictionary keys for the failure detail. */
    const DATA_DIR_STAGE_KEYS = Object.freeze({
      'open-temp': 'dbDataDirStageOpenTemp',
      write: 'dbDataDirStageWrite',
      'close-temp': 'dbDataDirStageCloseTemp',
      verify: 'dbDataDirStageVerify',
      'close-verify': 'dbDataDirStageCloseVerify',
      rename: 'dbDataDirStageRename',
      marker: 'dbDataDirStageMarker',
      'open-new': 'dbDataDirStageOpenNew',
      'verify-new': 'dbDataDirStageVerifyNew',
      'config-save': 'dbDataDirStageConfigSave',
    })

    const zh = {
      title: '日报',
      guideTitle: '日报',
      guideDesc: '把一天的工作痕迹汇总成可读的日报',
      export: '导出',
      menuFormatMd: 'Markdown',
      menuFormatDocx: 'Word',
      menuFormatCsv: 'CSV',
      menuFormatXlsx: 'Excel',
      menuRangeToday: '当天',
      menuRangeAll: '全部',
      menuRangeCustom: '自定义范围',
      menuRangeLabel: '范围',
      rangeFrom: '起',
      rangeTo: '止',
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
      targetsEmpty: '还没有添加推送地址。在群里加好机器人后，把它的网址粘贴到下面。',
      targetsHint: '把每天生成的日报自动发到企业微信群或飞书群。在群里添加「机器人」，把它给的 https:// 网址粘贴到下面即可。',
      remove: '删除',
      enabled: '已启用',
      disabled: '已停用',
      urlPlaceholder: '粘贴机器人给的 https:// 网址',
      saved: '已保存',
      removed: '已删除',
      back: '返回对话',
      repos: 'Git 目录',
      reposEmpty: '还没有添加项目文件夹。',
      reposHint: '添加你日常写代码的项目文件夹，日报会读里面的代码提交。每个项目可以挂几个标签（工作、学习……）；不挂标签时按文件夹路径自动判断归类。',
      pathPlaceholder: '项目文件夹路径，例如 /Users/你/code/项目',
      check: '检查',
      entries: '手动录入',
      entriesEmpty: '这一天还没有手动录入。',
      entriesHint: '把工具记不下来的事写进来：会议结论、手工发现的 bug、决定不做的事。',
      entryPlaceholder: '今天做了什么……',
      kindDone: '完成',
      kindDoing: '进行中',
      kindNote: '备注',
      categoryWork: '工作',
      categoryStudy: '学习',
      categoryResearch: '个人研究',
      categoryPick: '类别',
      categoryHint: '一个目录可以同时属于几类,它在日报里会出现几次。',
      exportIcs: '同步日历',
      icsTo: '日历已写入,文件在',
      icsFailed: '日历未写入',
      icsExportedOpened: '已导出并打开默认日历应用，文件在',
      icsExportedManual: '已导出 .ics 文件，可双击打开或手动导入日历应用，文件在',
      checking: '正在检查……',
      badLabel: '有问题',
      emptyReport: '导出、日历和推送都要先生成日报。',
      built: '已生成',
      statsSessions: '会话',
      statsTurns: '轮次',
      statsFiles: '文件',
      statsCommits: '提交',
      workingBuild: '正在生成……',
      workingExport: '正在导出……',
      workingCalendar: '正在导出日历……',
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
      errCalendar: '日历写入失败。在 macOS 上通常是缺少自动化权限:系统设置 → 隐私与安全性 → 自动化。',
      errNoCalendar: '无法直接写入系统日历。请使用导出的 .ics 文件：双击它，或在日历应用中手动导入。',
      errEmptyText: '内容不能为空。',
      errTextTooLong: '一条录入最多 500 字，请拆成多条。',
      errGeneric: '操作失败',
      scheduleLine: '每天 {time} 自动生成当天的日报',
      scheduleOff: '自动生成已关闭，日报要手动点「生成」。',
      scheduleUnknown: '自动生成时间未知。',
      buildFor: '生成 {date}',
      buildForHint: '生成 {date} 的日报',
      buildNow: '生成日报',
      rebuildNow: '重新生成',
      rebuildNowHint: '重新生成 {date} 的日报',
      errTooLarge: '提交的内容太大了。',
      errMethod: '这个操作不被支持。',
      errBadDate: '日期格式不对,应该是 YYYY-MM-DD。',
      errBadTime: '时间格式不对,应该是 HH:mm。',
      errBadKind: '类型不对。',
      errBadUrl: '网址不对。请粘贴完整的 https:// 开头网址。',
      errEmptyPath: '目录不能为空。',
      errPushTimeout: '推送超时了,对方没有在 10 秒内回应。',
      errPushRejected: '对方拒收了这份日报。',
      errNoSubprocess: '这个环境没有子进程权限,写不了日历。',
      errBadRecord: '日报数据有问题。',
      read: '看日报',
      manage: '设置',
      other: '其他',
      prevDayOn: '前一天 · {date}',
      nextDayOn: '后一天 · {date}',
      yesterdayShort: '昨天',
      entryTextLabel: '做了什么',
      cancel: '取消',
      repoPathLabel: '仓库目录',
      webhookLabel: '群机器人网址',
      targetKindLabel: '发到哪种群',
      kindWebhook: 'Webhook',
      kindWecom: '企业微信',
      kindFeishu: '飞书',
      confirmRemove: '删除这条？',
      entryDateLabel: '记到哪一天',
      addEntryOpen: '＋ 记一条',
      entriesLoading: '手动录入加载中……',
      addRepoOpen: '＋ 添加目录',
      addRepoSubmit: '添加目录',
      addTargetSubmit: '添加地址',
      addCategorySubmit: '添加分类',
      available: '正常',
      addTargetOpen: '＋ 添加地址',
      dateTitle: '{m}月{d}日',
      buildYesterdayFor: '生成昨天 {date}',
      viewYesterdayFor: '查看昨天 {date}',
      viewYesterdayHint: '昨天已有日报，直接打开昨天的日报',
      noEnabledTargets: '未配置启用的推送地址',
      goAddTarget: '去设置添加',
      retry: '重试',
      tabsLabel: '日报内容分类',
      noCategoryItems: '这一天没有{c}记录。',
      entriesPending: '已录入 {n} 条，生成时一并写入',
      viewSwitch: '视图切换',
      manageTabsLabel: '设置页签',
      settingsTitle: '设置',
      settingsSubtitle: '调整日报的生成时间、内容来源和推送方式。',
      tabSchedule: '定时',
      tabTmeet: '会议',
      tabStorage: '导出',
      storageTitle: '日报存在哪里、导出去哪',
      storageHint: '这里能看到日报文件存在本机哪里、导出的文件放到哪个文件夹。数据目录和导出文件夹也可以在这里更改，日报内容始终保存在本机。',
      dbBlockTitle: '已保存的内容（只读）',
      dbPathLabel: '数据文件位置（备份/求助时给客服看）',
      dbPathMissing: '你还没有生成过日报，所以暂时还没有保存的数据文件。生成第一份日报后这里会显示。',
      dbHint: '这部分不用你管：日报内容不会离开这台电脑，这里只显示位置和条数。',
      dbSizeLabel: '文件大小',
      dbRowsLabel: '本机已保存',
      dbCountReports: '日报',
      dbCountEntries: '录入条目',
      dbCountRepos: 'Git 目录',
      dbCountTargets: '推送地址',
      dbCountSchedule: '定时设置',
      dbCountTmeet: '会议',
      dbCountPreferences: '偏好设置',
      dbRefresh: '刷新',
      dbLoading: '正在读取存储信息…',
      dbError: '读取存储信息失败，请稍后重试。',
      dbOpenFinder: '在访达中显示',
      dbOpenFailed: '无法打开所在文件夹，请手动前往上面的路径。',
      dbCopyPath: '复制路径',
      dbCopied: '已复制',
      dbCopyFailed: '复制失败，请手动选择路径。',
      dbExportDirLabel: '导出文件夹',
      dbExportDirPlaceholder: '粘贴一个文件夹路径，例如 /Users/你/文档/日报',
      dbExportDirHint: '导出的 Markdown、CSV、Word、Excel 和日历文件会放到这里。',
      dbExportDirDefault: '导出到：下载文件夹（默认）',
      dbExportDirCustomize: '自定义路径…',
      dbExportDirWarn: '提醒：路径看起来不太像文件夹位置。确认无误再继续，保存前不会丢失已有文件。',
      dbExportDirSave: '保存文件夹',
      dbExportDirSaveDefault: '恢复默认',
      dbExportDirSaving: '保存中…',
      dbExportDirSaved: '导出文件夹已保存。',
      dbExportDirReset: '已恢复默认的下载文件夹。',
      dbExportDirInvalid: '请输入有效的文件夹路径（最多 1024 个字符）。',
      dbExportDirCurrent: '导出到：',
      dbExportDirMissing: '这个文件夹不存在，请检查路径。',
      dbExportDirReadOnly: '读取设置失败，暂时无法修改导出文件夹。',
      dbRevealDir: '打开文件夹',
      dbExportDirResetLink: '改回默认',
      dbExportDirEditLink: '修改路径',
      dbDataDirLabel: '数据目录',
      dbDataDirCurrent: '数据保存在：',
      dbDataDirDefaultTag: '默认位置',
      dbDataDirCustomTag: '自定义位置',
      dbDataDirHint: '日报数据（SQLite 数据库 daily_report.db）保存在这个目录。更改后会先把现有数据复制到新目录并校验，再切换过去；旧目录里的数据库文件会在下次启动 DSH 时清理。恢复默认会把数据迁回默认目录。',
      dbDataDirPlaceholder: '输入数据目录路径，默认是 {dir}',
      dbDataDirPlaceholderGeneric: '输入数据目录的完整路径，例如 /Users/你/文档/日报数据 或 D:\\日报数据',
      dbDataDirInvalid: '请输入有效的数据目录绝对路径（最多 1024 个字符；Windows 盘符后请带反斜杠，例如 D:\\test）。',
      dbDataDirEditLink: '更改目录',
      dbDataDirResetLink: '恢复默认',
      dbDataDirSave: '保存并迁移',
      dbDataDirSaving: '正在迁移…',
      dbDataDirEnvLocked: '数据目录由环境变量 DSH_DAILY_REPORT_DB 指定，界面里不能更改。要调整请修改这个环境变量后重启 DSH。',
      dbDataDirReadOnly: '暂时无法更改数据目录（存储信息未读取或当前环境不允许修改）。',
      dbDataDirFailed: '更改数据目录失败：{error}',
      dbDataDirMigrated: '数据已迁移到 {dir}。',
      dbDataDirSwitched: '数据目录已切换为 {dir}。',
      dbDataDirUnchanged: '数据目录没有变化：{dir}。',
      dbDataDirRestored: '已恢复默认数据目录：{dir}。',
      dbDataDirRestoredMigrated: '已恢复默认数据目录，数据已迁移到 {dir}。',
      dbDataDirConfirmSave: '将把日报数据迁移到 {dir}：先复制并校验新数据库，成功后再切换；旧目录里的数据库文件会在下次启动 DSH 时清理。',
      dbDataDirConfirmReset: '将把日报数据迁回默认目录 {dir}，同样先复制并校验再切换。',
      dbDataDirConfirmYes: '确认迁移',
      dbDataDirTargetExists: '目标目录里已经有 daily_report.db 文件。请换一个空目录，或先备份并移走那里的数据库。',
      dbDataDirTargetSidecars: '目标目录里残留了数据库日志文件（daily_report.db-wal / -shm / -journal）。为避免旧日志覆盖新数据，已停止迁移；请先备份并移走这些文件，或换一个空目录后重试。',
      dbDataDirUnavailable: '当前环境无法保存配置，数据目录不能在这里更改。',
      dbDataDirUnusable: '无法创建或写入这个数据目录，请检查路径和权限后重试。',
      dbDataDirMigrationFailed: '迁移数据失败，当前仍使用原来的数据目录。请检查目标目录的权限和剩余空间后重试。',
      dbDataDirMigrationDetail: '失败阶段：{stage}。系统错误：{detail}',
      dbDataDirStageOpenTemp: '创建临时数据库',
      dbDataDirStageWrite: '写入数据',
      dbDataDirStageCloseTemp: '关闭临时数据库',
      dbDataDirStageVerify: '校验新数据库',
      dbDataDirStageCloseVerify: '关闭校验连接',
      dbDataDirStageRename: '重命名到目标数据库',
      dbDataDirStageMarker: '写入清理标记',
      dbDataDirStageOpenNew: '打开新数据库',
      dbDataDirStageVerifyNew: '校验打开后的新数据库',
      dbDataDirStageConfigSave: '保存新数据目录配置',
      dbDataDirStageUnknown: '未知阶段',
      dbDataDirDetailUnknown: '未提供系统错误',
      dbDataDirSaveFailed: '新的数据目录设置没能保存。请检查配置后重试。',
      scheduleTitle: '每日定时',
      scheduleHint: '每天到点自动生成当天的日报，并推送给已启用的地址。按这台电脑的本地时间计算。',
      scheduleEnabledLabel: '自动生成日报',
      scheduleEnabledHint: '到点自动生成当天的日报，并把已启用的推送地址发出去。',
      scheduleDisabledHint: '已关闭：日报需要在「看日报」里手动生成。',
      scheduleTimeLabel: '每天几点生成',
      scheduleTimeHint: '按这台电脑的时间。',
      scheduleCurrent: '现在的设置',
      scheduleSave: '保存',
      scheduleSaved: '定时设置已保存。',
      tmeetTitle: '腾讯会议',
      tmeetHint: '仅读取登录账号下已结束的会议，生成日报时写入工作部分的『腾讯会议』。平时用微信小程序、客户端还是手机端开会均可，只要授权同一个腾讯会议账号。',
      tmeetEnabledLabel: '读取腾讯会议',
      tmeetEnabledHint: '开启后，生成日报时会自动读取已结束的会议；未登录时可点下方按钮登录腾讯会议。',
      tmeetDisabledHint: '已关闭：生成日报时不会读取腾讯会议。',
      tmeetStatusLabel: '读取状态',
      tmeetLoading: '正在读取腾讯会议状态…',
      tmeetLoadFailed: '读取腾讯会议状态失败：{error}',
      tmeetNotSynced: '还没读取过。下次生成日报时会自动检查。',
      tmeetOk: '连接正常',
      tmeetOkCount: '上次同步成功 · 读取 {count} 场',
      tmeetOkTime: '连接正常 · {time}',
      tmeetNotLoggedIn: '未登录腾讯会议，请先登录。',
      tmeetLoginRegion: '腾讯会议登录',
      tmeetLoginButton: '登录腾讯会议',
      tmeetLoginAgain: '重新登录',
      tmeetLoginRetry: '重新登录',
      tmeetLoginCancel: '取消登录',
      tmeetLoginPending: '用手机扫一扫下面的二维码，在手机上完成授权。',
      tmeetLoginQrNote: '二维码在本机生成，不上传、不写入磁盘或日志。',
      tmeetLoginQrLabel: '腾讯会议授权二维码',
      tmeetLoginQrFailed: '二维码生成失败，请改用浏览器打开授权页。',
      tmeetLoginOpenInline: '在右侧浏览器中打开授权页',
      tmeetLoginOpenFailed: '无法在面板内打开授权页',
      tmeetLogout: '取消授权',
      tmeetLogoutWorking: '正在取消授权…',
      tmeetLogoutHint: '会清除本机保存的腾讯会议登录凭证（tmeet），不会撤销腾讯会议账号侧的授权。',
      tmeetLogoutFailed: '取消授权没有成功，请稍后重试。',
      tmeetLogoutDone: '已清除本机授权凭证。',
      tmeetLoginWaiting: '正在获取授权链接…',
      tmeetLoginOpenLink: '打开腾讯会议授权页面',
      tmeetLoginDone: '已登录腾讯会议。重新生成日报后会把本次会议写入日报。',
      tmeetLoginTimeout: '登录等待超时，请重新登录。',
      tmeetLoginNoUrl: '没有获取到腾讯会议授权链接，请重新登录。',
      tmeetLoginNotInstalled: '电脑上还没装腾讯会议助手（tmeet），无法登录。请先安装 tmeet。',
      tmeetLoginSpawnFailed: '无法启动腾讯会议登录，请稍后重试。',
      tmeetLoginAuthFailed: '腾讯会议登录没有完成，请重新登录。',
      tmeetLoginDisabled: '请先开启「读取腾讯会议」再登录。',
      tmeetLoginFailed: '登录没有完成，请重新登录。',
      tmeetLoginLoadFailed: '读取腾讯会议登录状态失败，请稍后重试。',
      tmeetLoginStartFailed: '无法开始登录，请稍后重试。',
      tmeetLoginCancelFailed: '取消登录没有成功，请稍后重试。',
      tmeetLoginPollFailed: '暂时无法确认登录状态，正在重试…',
      tmeetNotInstalled: '电脑上还没装腾讯会议助手（tmeet），所以读不到会议。请先安装 tmeet 再回来。',
      tmeetFailed: '同步失败：{error}',
      tmeetAuthExpired: '登录已过期，请重新登录',
      tmeetUnknownError: '未知错误',
      tmeetSaved: '腾讯会议设置已保存。',
      tmeetSaveFailed: '保存失败：{error}',
      sheetTitle: '记一条',
      sheetSubtitle: '写进 {date} 的日报，保存后马上出现在明细里。',
      sheetKindLabel: '这一笔是',
      sheetCategoryLabel: '归到',
      sheetHint: '会记到「{category} · {kind}」',
      sheetSubmit: '记下来',
      entrySaved: '已记到「{category} · {kind}」',
      heatTitle: '记录热力',
      heatAria: '每天记录活跃度的日历热力图',
      heatSummary: '今年已记录 {n} 天 · 最长连续 {m} 天',
      heatYear: '{year} 年',
      heatPrevYear: '上一年',
      heatNextYear: '下一年',
      heatFootWide: '每一天 = 日报里的会话与提交活跃度',
      heatFootNarrow: '色块越深，当天做的事越多',
      heatLess: '少',
      heatMore: '多',
      heatNoRecord: '没有记录',
      heatRecorded: '已记录',
      heatNoActivity: '当天没有活动',
      heatFuture: '尚未到来',
      heatOpenHint: '点击查看这一天',
      heatWeekdays: ['一', '', '三', '', '五', '', ''],
      months: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
      summaryEmpty: '今天没有记录。',
      checkSummary: '{ok} 个项目正常 · 最近 7 天读到 {commits} 次代码提交',
      checkSummaryBad: '{ok} 个项目正常、{bad} 个有问题 · 最近 7 天读到 {commits} 次代码提交',
      repoProbeOk: '正常 · 近 7 天 {count} 次提交',
      repoReasonNotWorkTree: '这个文件夹不是 git 仓库（或不是仓库根目录）。',
      repoReasonGitUnavailable: '这台电脑上找不到 git 命令。',
      repoReasonNoSubprocess: '当前环境不允许运行检查。',
      repoReasonUnknown: '无法读取这个文件夹，请确认路径正确。',
      entryEdit: '编辑',
      entrySave: '保存',
      entryUpdated: '已保存修改。',
      categoriesTab: '分类',
      categoriesTitle: '分类',
      categoriesHint: '给「工作、学习、个人研究」换个名字，或添加自己的分类。分类会出现在日报、录入和推送里。',
      categoryNameLabel: '分类名称',
      categoryPlaceholder: '例如：阅读',
      categoryRenameLabel: '分类名称',
      categoryRename: '改名',
      categoryAddOpen: '＋ 添加分类',
      categoryBuiltinTag: '默认',
      categoryCustomTag: '我添加的',
      categoryBuiltinHint: '默认分类可以改名，但不能删除。',
      categoryBuiltinLocked: '默认分类',
      calendarScopeTitle: '同步日历的分类',
      calendarScopeHint: '不选＝全部同步；选了以后只把这些分类的条目写入日历。',
      targetCategoriesLabel: '接收分类',
      targetCategoriesHint: '不选则推送全部类别；选了以后只推送这些分类的条目。',
      targetAllCategories: '全部类别',
      listSeparator: '、',
      saveLabel: '保存',
      errCategoryDuplicate: '已经有同名分类了。',
      errCategoryInvalid: '分类设置未能保存，请刷新后再试。',
      errCategoryLabel: '分类名称需为 1–20 个字，且不能换行。',
      errCategoryBuiltin: '内置分类不能删除。',
      errCategoryInUse: '这个分类仍被条目、目录、推送目标或日历范围使用，先移走再删除。',
      errCategoryUnknown: '找不到这个分类，请刷新后再试。',
      errServer: '服务端出错了。',
      summaryTitle: '摘要',
      reportEditTitle: '编辑日报',
      reportEditLabel: '日报正文',
      reportEditSub: '直接修改整篇日报，腾讯会议、Git 提交、会话、待办和完成/进行中/待开始等分组都会按这里保存的正文显示。保存后导出、推送、同步日历都使用这一版。',
      reportEditHint: '重新生成会保留当前手工正文；要拿最新自动内容点恢复自动生成。',
      reportEditDirty: '有未保存的修改',
      reportEditEmpty: '日报正文不能为空。',
      reportManualBadge: '已手工编辑',
      reportReset: '恢复自动生成',
      reportResetConfirm: '确定恢复自动生成？当前手工正文会被自动生成的内容替换。',
      reportResetConfirmYes: '确认恢复',
      reportResetDone: '已恢复自动生成。',
      reportSaveFailed: '保存失败，请重试。',
      reportResetFailed: '恢复自动生成失败，请重试。',
      reportAdvancedEdit: '高级编辑（Markdown）',
      summaryReadonly: '只读',
      detailEditHint: '点每条后面的铅笔，可以直接改这一条。',
      itemEditAria: '编辑这一条',
      itemEditLabel: '这一条的内容',
      itemEditEmpty: '这一条不能为空。',
      itemEditStale: '这一条的内容已经变了，请取消后重新编辑。',
      // 0.6.0: the four new report sections, the folded detail card and the
      // source-hint chips. All wording; no new palette or type scale.
      highlightsTitle: '今日要点',
      risksTitle: '风险点',
      kindTodo: '待办',
      kindActive: '在做',
      detailFoldOpen: '收起明细',
      detailFoldClose: '展开明细',
      // 要点带是摘要不是清单：超过 HIGHLIGHT_BAND_CAP 条时，尾部用一条
      // 链接按钮指路明细（UI-060：另有 n 条，见明细）。
      moreInDetail: '另有 {n} 条，见明细',
      srcCommit: '提交',
      srcTodo: '待办',
      srcMeeting: '会议',
      mdManualToast: '已转为手工编辑，自动更新暂停。',
    }
    const en = {
      title: 'Daily',
      guideTitle: 'Daily report',
      guideDesc: 'Fold a day of work into one readable report',
      export: 'Export',
      menuFormatMd: 'Markdown',
      menuFormatDocx: 'Word',
      menuFormatCsv: 'CSV',
      menuFormatXlsx: 'Excel',
      menuRangeToday: 'Today',
      menuRangeAll: 'All',
      menuRangeCustom: 'Custom range',
      menuRangeLabel: 'Range',
      rangeFrom: 'From',
      rangeTo: 'To',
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
      targetsEmpty: 'No push address added yet. After adding a bot in your group, paste its URL below.',
      targetsHint: 'Deliver the daily report to your WeCom or Feishu group automatically. Add a “bot” in the group and paste the https:// URL it gives you below.',
      remove: 'Remove',
      enabled: 'Enabled',
      disabled: 'Disabled',
      urlPlaceholder: 'Paste the https:// URL your bot gives',
      saved: 'Saved',
      removed: 'Removed',
      back: 'Back to chat',
      repos: 'Git directories',
      reposEmpty: 'No project folder added yet.',
      reposHint: 'Add the project folders you code in; the report reads their commits. Each project can carry tags (Work, Study…); with none picked, the folder path decides the category.',
      pathPlaceholder: 'Project folder path, e.g. /Users/you/code/project',
      check: 'Check',
      entries: 'Manual entries',
      entriesEmpty: 'Nothing written for this day yet.',
      entriesHint: 'Write down what tools cannot record: decisions, hand-found bugs, things deliberately skipped.',
      entryPlaceholder: 'What did you get done today…',
      kindDone: 'Done',
      kindDoing: 'Doing',
      kindNote: 'Note',
      categoryWork: 'Work',
      categoryStudy: 'Study',
      categoryResearch: 'Research',
      categoryPick: 'Category',
      categoryHint: 'A directory may belong to several areas at once; its items then show up under each of them.',
      exportIcs: 'To Calendar',
      icsTo: 'Calendar updated, file at',
      icsFailed: 'Calendar not updated',
      icsExportedOpened: 'Calendar file exported and opened in the default calendar app, file at',
      icsExportedManual: 'Calendar file (.ics) exported — double-click it or import it manually into your calendar app, file at',
      checking: 'Checking…',
      badLabel: 'has issues',
      emptyReport: 'Export, Calendar and push all need a report first.',
      built: 'Built',
      statsSessions: 'sessions',
      statsTurns: 'turns',
      statsFiles: 'files',
      statsCommits: 'commits',
      workingBuild: 'Building…',
      workingExport: 'Exporting…',
      workingCalendar: 'Exporting calendar…',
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
      errCalendar: 'Calendar write failed. On macOS this usually means automation permission is missing: Settings → Privacy & Security → Automation.',
      errNoCalendar: 'The system calendar cannot be written directly. Use the exported .ics file instead: double-click it or import it manually into your calendar app.',
      errEmptyText: 'The text cannot be empty.',
      errTextTooLong: 'An entry can be at most 500 characters; split it into several entries.',
      errGeneric: 'Something went wrong',
      scheduleLine: 'Every day at {time} today’s report is built automatically',
      scheduleOff: 'Automatic builds are off — build the report by hand.',
      scheduleUnknown: 'Automatic build time is unknown.',
      buildFor: 'Build {date}',
      buildForHint: 'Build the report for {date}',
      buildNow: 'Build report',
      rebuildNow: 'Rebuild',
      rebuildNowHint: 'Rebuild the report for {date}',
      errTooLarge: 'That request was too large.',
      errMethod: 'That action is not supported here.',
      errBadDate: 'The date must look like YYYY-MM-DD.',
      errBadTime: 'The time must look like HH:mm.',
      errBadKind: 'That kind is not known.',
      errBadUrl: 'The URL is not right. Paste the full https:// URL your bot gives.',
      errEmptyPath: 'The directory cannot be empty.',
      errPushTimeout: 'The push timed out — no answer within 10 seconds.',
      errPushRejected: 'The target rejected the report.',
      errNoSubprocess: 'This environment has no subprocess access, so Calendar cannot be written.',
      errBadRecord: 'The stored report is malformed.',
      read: 'Report',
      manage: 'Settings',
      other: 'Other',
      prevDayOn: 'Previous day · {date}',
      nextDayOn: 'Next day · {date}',
      yesterdayShort: 'Yesterday',
      entryTextLabel: 'What did you do?',
      cancel: 'Cancel',
      repoPathLabel: 'Repository directory',
      webhookLabel: 'Group bot URL',
      targetKindLabel: 'Which kind of group',
      kindWebhook: 'Webhook',
      kindWecom: 'WeCom',
      kindFeishu: 'Feishu',
      confirmRemove: 'Delete this?',
      entryDateLabel: 'Record into this day',
      addEntryOpen: '+ New entry',
      entriesLoading: 'Loading manual entries…',
      addRepoOpen: '+ Add directory',
      addRepoSubmit: 'Add directory',
      addTargetSubmit: 'Add address',
      addCategorySubmit: 'Add category',
      available: 'Healthy',
      addTargetOpen: '+ Add address',
      dateTitle: '{m}/{d}',
      buildYesterdayFor: 'Build yesterday ({date})',
      viewYesterdayFor: 'View yesterday ({date})',
      viewYesterdayHint: 'Yesterday’s report is ready — open it',
      noEnabledTargets: 'No enabled push target',
      goAddTarget: 'Add in Settings',
      retry: 'Retry',
      tabsLabel: 'Report sections',
      noCategoryItems: 'No {c} entries for this day.',
      entriesPending: '{n} manual entries will be included when built',
      viewSwitch: 'Switch view',
      manageTabsLabel: 'Settings sections',
      settingsTitle: 'Settings',
      settingsSubtitle: 'Adjust when the report is built, where its content comes from, and how it is delivered.',
      tabSchedule: 'Schedule',
      tabTmeet: 'Meetings',
      tabStorage: 'Export',
      storageTitle: 'Where reports live and where exports go',
      storageHint: 'See where your report files live on this computer and which folder exported files go to. You can change the data folder and the export folder here; your report content always stays on this computer.',
      dbBlockTitle: 'Saved content (read-only)',
      dbPathLabel: 'Data file location (for backups or support)',
      dbPathMissing: 'You have not built a report yet, so there is no saved data file yet. It will appear here after the first report is built.',
      dbHint: 'Nothing to manage here: your report content never leaves this computer; only the location and item counts are shown.',
      dbSizeLabel: 'File size',
      dbRowsLabel: 'Saved on this computer',
      dbCountReports: 'Reports',
      dbCountEntries: 'Entries',
      dbCountRepos: 'Git directories',
      dbCountTargets: 'Push addresses',
      dbCountSchedule: 'Schedule settings',
      dbCountTmeet: 'Meetings',
      dbCountPreferences: 'Preferences',
      dbRefresh: 'Refresh',
      dbLoading: 'Reading storage information…',
      dbError: 'Could not read storage information. Please try again.',
      dbOpenFinder: 'Show in Finder',
      dbOpenFailed: 'Could not open the folder. Go to the path above manually.',
      dbCopyPath: 'Copy path',
      dbCopied: 'Copied',
      dbCopyFailed: 'Copy failed. Select the path and copy it manually.',
      dbExportDirLabel: 'Export folder',
      dbExportDirPlaceholder: 'Paste a folder path, e.g. /Users/you/Documents/daily',
      dbExportDirHint: 'Exported Markdown, CSV, Word, Excel and calendar files go here.',
      dbExportDirDefault: 'Export to: Downloads folder (default)',
      dbExportDirCustomize: 'Custom path…',
      dbExportDirWarn: 'Heads-up: this does not look like a folder path. Double-check it — nothing is lost before you save.',
      dbExportDirSave: 'Save folder',
      dbExportDirSaveDefault: 'Restore default',
      dbExportDirSaving: 'Saving…',
      dbExportDirSaved: 'Export folder saved.',
      dbExportDirReset: 'Restored the default Downloads folder.',
      dbExportDirInvalid: 'Enter a valid folder path (at most 1024 characters).',
      dbExportDirCurrent: 'Export to: ',
      dbExportDirMissing: 'This folder does not exist. Please check the path.',
      dbExportDirReadOnly: 'Settings could not be read, so the export folder cannot be changed yet.',
      dbRevealDir: 'Open folder',
      dbExportDirResetLink: 'Back to default',
      dbExportDirEditLink: 'Change path',
      dbDataDirLabel: 'Data folder',
      dbDataDirCurrent: 'Data is stored in: ',
      dbDataDirDefaultTag: 'default location',
      dbDataDirCustomTag: 'custom location',
      dbDataDirHint: 'Report data (the SQLite database daily_report.db) lives in this folder. When you change it, the existing data is first copied to the new folder and verified, then the app switches over; the old database file is cleaned up at the next DSH start. Restoring the default moves the data back to the default folder.',
      dbDataDirPlaceholder: 'Enter a data folder path; the default is {dir}',
      dbDataDirPlaceholderGeneric: 'Enter the full data folder path, e.g. /Users/you/Documents/daily-data or D:\\daily-data',
      dbDataDirInvalid: 'Enter a valid absolute data folder path (at most 1024 characters; after a Windows drive letter include a backslash, e.g. D:\\test).',
      dbDataDirEditLink: 'Change folder',
      dbDataDirResetLink: 'Restore default',
      dbDataDirSave: 'Save and move',
      dbDataDirSaving: 'Moving…',
      dbDataDirEnvLocked: 'The data folder is set by the DSH_DAILY_REPORT_DB environment variable and cannot be changed here. Change that variable and restart DSH.',
      dbDataDirReadOnly: 'The data folder cannot be changed right now (storage information is unavailable or changes are not allowed here).',
      dbDataDirFailed: 'Could not change the data folder: {error}',
      dbDataDirMigrated: 'Data moved to {dir}.',
      dbDataDirSwitched: 'Data folder changed to {dir}.',
      dbDataDirUnchanged: 'Data folder unchanged: {dir}.',
      dbDataDirRestored: 'Restored the default data folder: {dir}.',
      dbDataDirRestoredMigrated: 'Restored the default data folder and moved the data to {dir}.',
      dbDataDirConfirmSave: 'Report data will be moved to {dir}: the new database is copied and verified first, then the app switches over; the old database file is cleaned up at the next DSH start.',
      dbDataDirConfirmReset: 'Report data will be moved back to the default folder {dir}, again copied and verified before switching.',
      dbDataDirConfirmYes: 'Confirm move',
      dbDataDirTargetExists: 'The target folder already contains daily_report.db. Choose an empty folder, or back up and move that database first.',
      dbDataDirTargetSidecars: 'The target folder contains leftover database journal files (daily_report.db-wal / -shm / -journal). The move stopped so old journal data cannot overwrite the new copy; back up and move those files away, or choose an empty folder and try again.',
      dbDataDirUnavailable: 'Configuration cannot be saved in this environment, so the data folder cannot be changed here.',
      dbDataDirUnusable: 'The data folder cannot be created or written. Check the path and permissions and try again.',
      dbDataDirMigrationFailed: 'The data could not be moved; the current data folder is still in use. Check the target folder permissions and free space and try again.',
      dbDataDirMigrationDetail: 'Failed stage: {stage}. System error: {detail}',
      dbDataDirStageOpenTemp: 'open the temporary database',
      dbDataDirStageWrite: 'write the rows',
      dbDataDirStageCloseTemp: 'close the temporary database',
      dbDataDirStageVerify: 'verify the new database',
      dbDataDirStageCloseVerify: 'close the verification connection',
      dbDataDirStageRename: 'rename the database into the target folder',
      dbDataDirStageMarker: 'write the cleanup marker',
      dbDataDirStageOpenNew: 'open the new database',
      dbDataDirStageVerifyNew: 'verify the reopened target database',
      dbDataDirStageConfigSave: 'save the new data folder configuration',
      dbDataDirStageUnknown: 'unknown stage',
      dbDataDirDetailUnknown: 'no system error reported',
      dbDataDirSaveFailed: 'The new data folder setting could not be saved. Check the configuration and try again.',
      scheduleTitle: 'Daily schedule',
      scheduleHint: 'Build today’s report at the set time and deliver it to enabled push targets. Uses this computer’s local time.',
      scheduleEnabledLabel: 'Build the daily report automatically',
      scheduleEnabledHint: 'At the set time, build today’s report and send it to enabled push targets.',
      scheduleDisabledHint: 'Off — build the report by hand from the Daily report tab.',
      scheduleTimeLabel: 'Build at what time each day',
      scheduleTimeHint: 'Uses the clock on this computer.',
      scheduleCurrent: 'Current setting',
      scheduleSave: 'Save',
      scheduleSaved: 'Schedule saved.',
      tmeetTitle: 'Tencent Meeting',
      tmeetHint: 'Only finished meetings under the signed-in account are read, and they are written to the “Tencent Meeting” block in the Work section when the report is built. Meetings held in the WeChat mini program, desktop client, or mobile app all count, as long as you authorize the same Tencent Meeting account.',
      tmeetEnabledLabel: 'Read Tencent Meeting',
      tmeetEnabledHint: 'When on, finished meetings are read automatically while building the report. If you are signed out, sign in to Tencent Meeting from the button below.',
      tmeetDisabledHint: 'Off — meetings are not read when the report is built.',
      tmeetStatusLabel: 'Read status',
      tmeetLoading: 'Reading Tencent Meeting status…',
      tmeetLoadFailed: 'Could not read Tencent Meeting status: {error}',
      tmeetNotSynced: 'Not read yet. Checked automatically the next time the report is built.',
      tmeetOk: 'Connected',
      tmeetOkCount: 'Last sync succeeded · {count} meetings read',
      tmeetOkTime: 'Connected · {time}',
      tmeetNotLoggedIn: 'Not signed in to Tencent Meeting. Please sign in.',
      tmeetLoginRegion: 'Tencent Meeting sign-in',
      tmeetLoginButton: 'Sign in to Tencent Meeting',
      tmeetLoginAgain: 'Sign in again',
      tmeetLoginRetry: 'Sign in again',
      tmeetLoginCancel: 'Cancel sign-in',
      tmeetLoginPending: 'Scan the QR code below with your phone to finish signing in.',
      tmeetLoginQrNote: 'The QR code is generated on this device — nothing is uploaded, saved to disk, or logged.',
      tmeetLoginQrLabel: 'Tencent Meeting authorization QR code',
      tmeetLoginQrFailed: 'Could not generate a QR code. Open the authorization page in a browser instead.',
      tmeetLoginOpenInline: 'Open the authorization page in the right sidebar',
      tmeetLoginOpenFailed: 'Could not open the authorization page in the panel',
      tmeetLogout: 'Remove authorization',
      tmeetLogoutWorking: 'Removing authorization…',
      tmeetLogoutHint: 'Clears the Tencent Meeting sign-in credentials saved on this computer (tmeet). It does not revoke the authorization granted to your Tencent Meeting account.',
      tmeetLogoutFailed: 'Could not remove the authorization. Please try again.',
      tmeetLogoutDone: 'Cleared the local authorization credentials.',
      tmeetLoginWaiting: 'Fetching the authorization link…',
      tmeetLoginOpenLink: 'Open the Tencent Meeting authorization page',
      tmeetLoginDone: 'Signed in to Tencent Meeting. Rebuild the report to include this meeting.',
      tmeetLoginTimeout: 'Sign-in timed out. Please sign in again.',
      tmeetLoginNoUrl: 'No Tencent Meeting authorization link was received. Please sign in again.',
      tmeetLoginNotInstalled: 'Tencent Meeting helper (tmeet) is not installed, so sign-in is not possible. Install tmeet first.',
      tmeetLoginSpawnFailed: 'Could not start Tencent Meeting sign-in. Please try again.',
      tmeetLoginAuthFailed: 'Tencent Meeting sign-in did not complete. Please sign in again.',
      tmeetLoginDisabled: 'Turn on “Read Tencent Meeting” before signing in.',
      tmeetLoginFailed: 'Sign-in did not complete. Please sign in again.',
      tmeetLoginLoadFailed: 'Could not read Tencent Meeting sign-in status. Please try again.',
      tmeetLoginStartFailed: 'Could not start sign-in. Please try again.',
      tmeetLoginCancelFailed: 'Could not cancel sign-in. Please try again.',
      tmeetLoginPollFailed: 'Could not confirm the sign-in status yet — retrying…',
      tmeetNotInstalled: 'Tencent Meeting helper (tmeet) is not installed, so meetings cannot be read. Install tmeet first.',
      tmeetFailed: 'Sync failed: {error}',
      tmeetAuthExpired: 'your sign-in has expired — please sign in again',
      tmeetUnknownError: 'unknown error',
      tmeetSaved: 'Tencent Meeting settings saved.',
      tmeetSaveFailed: 'Could not save: {error}',
      sheetTitle: 'New entry',
      sheetSubtitle: 'Write it into the {date} report; it appears in the details as soon as you save.',
      sheetKindLabel: 'Kind',
      sheetCategoryLabel: 'Area',
      sheetHint: 'Will be saved as “{category} · {kind}”',
      sheetSubmit: 'Save entry',
      entrySaved: 'Saved to “{category} · {kind}”',
      heatTitle: 'Activity heatmap',
      heatAria: 'Calendar heatmap of daily activity',
      heatSummary: 'This year: {n} days recorded · best streak {m} days',
      heatYear: '{year}',
      heatPrevYear: 'Previous year',
      heatNextYear: 'Next year',
      heatFootWide: 'Each day = sessions and commits in its report',
      heatFootNarrow: 'Darker means more done that day',
      heatLess: 'Less',
      heatMore: 'More',
      heatNoRecord: 'No record',
      heatRecorded: 'Recorded',
      heatNoActivity: 'No activity that day',
      heatFuture: 'Upcoming',
      heatOpenHint: 'Open this day',
      heatWeekdays: ['Mon', '', 'Wed', '', 'Fri', '', ''],
      months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
      summaryEmpty: 'No record today.',
      checkSummary: '{ok} projects healthy · {commits} commits read in the last 7 days',
      checkSummaryBad: '{ok} healthy, {bad} with issues · {commits} commits in the last 7 days',
      repoProbeOk: 'Healthy · {count} commits in 7 days',
      repoReasonNotWorkTree: 'This folder is not a git repository (or not the repository root).',
      repoReasonGitUnavailable: 'The git command was not found on this computer.',
      repoReasonNoSubprocess: 'This environment does not allow running the check.',
      repoReasonUnknown: 'This folder could not be read. Please check the path.',
      entryEdit: 'Edit',
      entrySave: 'Save',
      entryUpdated: 'Changes saved.',
      categoriesTab: 'Categories',
      categoriesTitle: 'Categories',
      categoriesHint: 'Rename “Work, Study, Research”, or add categories of your own. Categories show up in reports, entries and pushes.',
      categoryNameLabel: 'Category name',
      categoryPlaceholder: 'e.g. Reading',
      categoryRenameLabel: 'Category name',
      categoryRename: 'Rename',
      categoryAddOpen: '+ Add category',
      categoryBuiltinTag: 'Default',
      categoryCustomTag: 'Added by me',
      categoryBuiltinHint: 'Default categories can be renamed but not deleted.',
      categoryBuiltinLocked: 'Default category',
      calendarScopeTitle: 'Categories in the calendar',
      calendarScopeHint: 'None selected = sync everything. With categories selected, only those entries are written to the calendar.',
      targetCategoriesLabel: 'Categories to send',
      targetCategoriesHint: 'With none selected every category is sent. Select categories to send only those entries.',
      targetAllCategories: 'All categories',
      listSeparator: ', ',
      saveLabel: 'Save',
      errCategoryDuplicate: 'A category with that name already exists.',
      errCategoryInvalid: 'The category change could not be saved. Refresh and try again.',
      errCategoryLabel: 'A category name must be 1–20 characters on one line.',
      errCategoryBuiltin: 'Built-in categories cannot be deleted.',
      errCategoryInUse: 'This category is still used by entries, directories, push targets or the calendar scope. Move those first.',
      errCategoryUnknown: 'That category no longer exists. Refresh and try again.',
      errServer: 'The server failed.',
      summaryTitle: 'Summary',
      reportEditTitle: 'Edit report',
      reportEditLabel: 'Report text',
      reportEditSub: 'Edit the whole report directly. Tencent Meeting, Git commits, sessions, todos and groups such as Done / Doing / To do all follow the text saved here. Export, push and calendar sync use this version after saving.',
      reportEditHint: 'Rebuilding keeps your hand-edited text. To pull in the latest generated content, choose Restore auto-generated.',
      reportEditDirty: 'Unsaved changes',
      reportEditEmpty: 'The report text cannot be empty.',
      reportManualBadge: 'Hand-edited',
      reportReset: 'Restore auto-generated',
      reportResetConfirm: 'Restore the auto-generated report? Your saved manual text will be replaced by generated content.',
      reportResetConfirmYes: 'Restore',
      reportResetDone: 'Restored the auto-generated report.',
      reportSaveFailed: 'Save failed. Try again.',
      reportResetFailed: 'Could not restore the auto-generated report. Try again.',
      reportAdvancedEdit: 'Advanced edit (Markdown)',
      summaryReadonly: 'Read-only',
      detailEditHint: 'Use the pencil beside an item to edit just that line.',
      itemEditAria: 'Edit this item',
      itemEditLabel: 'Item text',
      itemEditEmpty: 'This item cannot be empty.',
      itemEditStale: 'This item changed in the meantime. Cancel and edit it again.',
      highlightsTitle: "Today's highlights",
      risksTitle: 'Risks',
      kindTodo: 'To do',
      kindActive: 'Active',
      detailFoldOpen: 'Collapse details',
      detailFoldClose: 'Expand details',
      moreInDetail: '{n} more, see details',
      srcCommit: 'Commit',
      srcTodo: 'Todo',
      srcMeeting: 'Meeting',
      mdManualToast: 'Switched to manual editing. Auto-updates are paused.',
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

    /**
     * The error a failed API answer should surface as. The server's message is
     * kept for the generic fallbacks, while its stable `code` lets the panel
     * choose a translated sentence of its own.
     */
    function apiFailure(parsed, status) {
      const failure = new Error(parsed?.error ?? `HTTP ${status}`)
      if (typeof parsed?.code === 'string' && parsed.code.length > 0) failure.code = parsed.code
      if (typeof parsed?.stage === 'string' && parsed.stage.length > 0) failure.stage = parsed.stage
      if (typeof parsed?.detail === 'string' && parsed.detail.length > 0) failure.detail = parsed.detail
      return failure
    }

    /** One JSON request against this plugin's API. `signal` lets a poll stop an in-flight read. */
    async function call(method, body, signal) {
      const url = apiUrl(`daily-report/api/${method}`)
      const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(signal === undefined ? {} : { signal }),
      })
      const text = await response.text()
      let parsed
      try {
        parsed = text.length === 0 ? {} : JSON.parse(text)
      } catch {
        throw new Error(`unexpected response: ${text.slice(0, 120)}`)
      }
      if (!response.ok || parsed.ok === false) throw apiFailure(parsed, response.status)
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
      if (!response.ok || parsed.ok === false) throw apiFailure(parsed, response.status)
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
     * The stored collection window as `HH:mm – HH:mm`.
     *
     * Records written by the collector may carry epoch milliseconds (midnight
     * at the far edge means the whole day) or a ready-made clock string.
     */
    function rangeText(record) {
      if (!record || (record.from === undefined && record.to === undefined)) return ''
      const edge = (value, end) => {
        if (typeof value !== 'number' || !Number.isFinite(value)) return String(value ?? '')
        const clock = clockKey(value)
        return end && clock === '00:00' ? '24:00' : clock
      }
      return `${edge(record.from, false)} – ${edge(record.to, true)}`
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
      // The category API answers with a stable `code`; the server's own prose
      // is never shown for those, so both languages read the same.
      if (cause?.code === 'duplicate-label') return t('errCategoryDuplicate')
      if (cause?.code === 'invalid-label') return t('errCategoryLabel')
      if (cause?.code === 'builtin-category') return t('errCategoryBuiltin')
      if (cause?.code === 'category-in-use') return t('errCategoryInUse')
      if (cause?.code === 'unknown-category') return t('errCategoryUnknown')
      if (cause?.code === 'invalid-categories' || cause?.code === 'bad-request') return t('errCategoryInvalid')
      // Export folder + Finder reveal answer with stable codes; show a friendly
      // Chinese/English sentence instead of the backend's kebab-case code.
      if (cause?.code === 'invalid-export-dir') return t('dbExportDirInvalid')
      if (cause?.code === 'export-dir-missing') return t('dbExportDirMissing')
      if (cause?.code === 'reveal-unavailable') return t('dbOpenFailed')
      if (cause?.code === 'db-not-created') return t('dbPathMissing')
      // A folder path the host refused. The error is already the host's own
      // actionable sentence (apiFailure puts parsed.error in message), so show
      // it; only fall back when it is missing.
      if (cause?.code === 'export-dir-failed') return raw.length > 0 ? raw : t('dbExportDirInvalid')
      // Data folder refusals and failures carry stable codes; show the sentence
      // that tells the reader what to do instead of the host's English prose.
      if (cause?.code === 'invalid-data-dir') return t('dbDataDirInvalid')
      if (cause?.code === 'data-dir-env-override') return t('dbDataDirEnvLocked')
      if (cause?.code === 'data-dir-target-exists') return t('dbDataDirTargetExists')
      if (cause?.code === 'data-dir-target-sidecars') return t('dbDataDirTargetSidecars')
      if (cause?.code === 'data-dir-unavailable') return t('dbDataDirUnavailable')
      if (cause?.code === 'data-dir-unusable') return t('dbDataDirUnusable')
      if (cause?.code === 'data-dir-migration-failed') {
        // Keep the actionable translated guidance, but append the failing stage
        // and the real system error so a failure can be diagnosed. Both fields
        // are optional so an older backend still produces the plain sentence.
        const base = t('dbDataDirMigrationFailed')
        const stage = typeof cause?.stage === 'string' ? cause.stage.trim() : ''
        const detail = typeof cause?.detail === 'string' ? cause.detail.trim() : ''
        if (stage.length === 0 && detail.length === 0) return base
        const stageLabel = stage.length === 0
          ? t('dbDataDirStageUnknown')
          : (Object.prototype.hasOwnProperty.call(DATA_DIR_STAGE_KEYS, stage) ? t(DATA_DIR_STAGE_KEYS[stage]) : stage)
        const detailText = detail.length === 0 ? t('dbDataDirDetailUnknown') : detail
        return `${base} ${fill(t('dbDataDirMigrationDetail'), { stage: stageLabel, detail: detailText })}`
      }
      if (cause?.code === 'data-dir-save-failed') {
        const base = t('dbDataDirSaveFailed')
        const detail = typeof cause?.detail === 'string' ? cause.detail.trim() : ''
        if (detail.length === 0) return base
        const stage = typeof cause?.stage === 'string' && cause.stage.length > 0 ? cause.stage : 'config-save'
        const stageLabel = Object.prototype.hasOwnProperty.call(DATA_DIR_STAGE_KEYS, stage) ? t(DATA_DIR_STAGE_KEYS[stage]) : stage
        return `${base} ${fill(t('dbDataDirMigrationDetail'), { stage: stageLabel, detail })}`
      }
      // tmeet sync failures carry a stable `code`; map it instead of leaking the
      // raw server string, mirroring tmeetLoginFailureText.
      if (cause?.code === 'not-logged-in') return t('tmeetNotLoggedIn')
      if (cause?.code === 'not-installed') return t('tmeetNotInstalled')
      if (cause?.code === 'no-url') return t('tmeetLoginNoUrl')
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
      // tmeet sync failures carry a stable `code`; map it instead of leaking the
      // raw server string, mirroring tmeetLoginFailureText.
      if (cause?.code === 'not-logged-in') return t('tmeetNotLoggedIn')
      if (cause?.code === 'not-installed') return t('tmeetNotInstalled')
      if (cause?.code === 'no-url') return t('tmeetLoginNoUrl')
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

    // ---------------------------------------------------------------- design ---

    // ------------------------------------------------------- QR encoding ---
    //
    // Vendored compact copy of the Nayuki QR Code generator for TypeScript.
    // https://www.nayuki.io/page/qr-code-generator-library
    //
    // Copyright (c) Project Nayuki. (MIT License)
    //
    // Permission is hereby granted, free of charge, to any person obtaining a copy of
    // this software and associated documentation files (the "Software"), to deal in
    // the Software without restriction, including without limitation the rights to
    // use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
    // the Software, and to permit persons to whom the Software is furnished to do so,
    // subject to the following conditions:
    //
    // The above copyright notice and this permission notice shall be included in all
    // copies or substantial portions of the Software.
    //
    // THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    // IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
    // FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
    // COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
    // IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
    // CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
    // Only encoding is used: the authorization URL is turned into a matrix on
    // this machine, so no third-party QR renderer or network request is needed.

    const QR_QUIET_ZONE = 4

    function appendBits(val, len, bb) {
      if (len < 0 || len > 31 || val >>> len != 0) {
        throw new RangeError('Value out of range');
      }
      for (let i = len - 1; i >= 0; i--
      ) {
        bb.push(val >>> i & 1);
      }
    }

    function getBit(x, i) {
      return (x >>> i & 1) != 0;
    }

    function assert(cond) {
      if (!cond) {
        throw new Error('Assertion error');
      }
    }

    class Mode {

      static NUMERIC = new Mode(0x1, [10, 12, 14])
      static ALPHANUMERIC = new Mode(0x2, [9, 11, 13])
      static BYTE = new Mode(0x4, [8, 16, 16])
      static KANJI = new Mode(0x8, [8, 10, 12])
      static ECI = new Mode(0x7, [0, 0, 0])

      modeBits;

      numBitsCharCount;
      constructor(modeBits, numBitsCharCount) {
        this.modeBits = modeBits;
        this.numBitsCharCount = numBitsCharCount;
      }

      numCharCountBits(ver) {
        return this.numBitsCharCount[Math.floor((ver + 7) / 17)];
      }
    }

    class Ecc {

      static LOW = new Ecc(0, 1)
      static MEDIUM = new Ecc(1, 0)
      static QUARTILE = new Ecc(2, 3)
      static HIGH = new Ecc(3, 2)

      ordinal;

      formatBits;
      constructor(ordinal, formatBits) {
        this.ordinal = ordinal;
        this.formatBits = formatBits;
      }
    }

    class QrSegment {

      static makeBytes(data) {
        const bb = [];
        for (const b of data) {
          appendBits(b, 8, bb);
        }
        return new QrSegment(Mode.BYTE, data.length, bb);
      }

      static makeNumeric(digits) {
        if (!QrSegment.isNumeric(digits)) {
          throw new RangeError('String contains non-numeric characters');
        }
        const bb = [];
        for (let i = 0; i < digits.length;) {

          const n = Math.min(digits.length - i, 3);
          appendBits(parseInt(digits.substring(i, i + n), 10), n * 3 + 1, bb);
          i += n;
        }
        return new QrSegment(Mode.NUMERIC, digits.length, bb);
      }

      static makeAlphanumeric(text) {
        if (!QrSegment.isAlphanumeric(text)) {
          throw new RangeError('String contains unencodable characters in alphanumeric mode');
        }
        const bb = [];
        let i;
        for (i = 0; i + 2 <= text.length; i += 2) {

          let temp = QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)) * 45;
          temp += QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i + 1));
          appendBits(temp, 11, bb);
        }
        if (i < text.length) {

          appendBits(QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)), 6, bb);
        }
        return new QrSegment(Mode.ALPHANUMERIC, text.length, bb);
      }

      static makeSegments(text) {

        if (text == '') {
          return [];
        } else if (QrSegment.isNumeric(text)) {
          return [QrSegment.makeNumeric(text)];
        } else if (QrSegment.isAlphanumeric(text)) {
          return [QrSegment.makeAlphanumeric(text)];
        } else {
          return [QrSegment.makeBytes(QrSegment.toUtf8ByteArray(text))];
        }
      }

      static makeEci(assignVal) {
        const bb = [];
        if (assignVal < 0) {
          throw new RangeError('ECI assignment value out of range');
        } else if (assignVal < 1 << 7) {
          appendBits(assignVal, 8, bb);
        } else if (assignVal < 1 << 14) {
          appendBits(0b10, 2, bb);
          appendBits(assignVal, 14, bb);
        } else if (assignVal < 1000000) {
          appendBits(0b110, 3, bb);
          appendBits(assignVal, 21, bb);
        } else {
          throw new RangeError('ECI assignment value out of range');
        }
        return new QrSegment(Mode.ECI, 0, bb);
      }

      static isNumeric(text) {
        return QrSegment.NUMERIC_REGEX.test(text);
      }

      static isAlphanumeric(text) {
        return QrSegment.ALPHANUMERIC_REGEX.test(text);
      }

      mode;

      numChars;

      bitData;

      constructor(mode, numChars, bitData) {
        this.mode = mode;
        this.numChars = numChars;
        this.bitData = bitData;
        if (numChars < 0) {
          throw new RangeError('Invalid argument');
        }
        this.bitData = bitData.slice();
      }

      getData() {
        return this.bitData.slice();
      }

      static getTotalBits(segs, version) {
        let result = 0;
        for (const seg of segs) {
          const ccbits = seg.mode.numCharCountBits(version);
          if (seg.numChars >= 1 << ccbits) {
            return Infinity;
          }
          result += 4 + ccbits + seg.bitData.length;
        }
        return result;
      }

      static toUtf8ByteArray(input) {
        const str = encodeURI(input);
        const result = [];
        for (let i = 0; i < str.length; i++) {
          if (str.charAt(i) != '%') {
            result.push(str.charCodeAt(i));
          } else {
            result.push(parseInt(str.substring(i + 1, i + 3), 16));
            i += 2;
          }
        }
        return result;
      }

      static NUMERIC_REGEX = /^[0-9]*$/;

      static ALPHANUMERIC_REGEX = /^[A-Z0-9 $%*+.\/:-]*$/;

      static ALPHANUMERIC_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
    }

    class QrCode {

      static encodeText(text, ecl) {
        const segs = QrSegment.makeSegments(text);
        return QrCode.encodeSegments(segs, ecl);
      }

      static encodeBinary(data, ecl) {
        const seg = QrSegment.makeBytes(data);
        return QrCode.encodeSegments([seg], ecl);
      }

      static encodeSegments(segs, oriEcl, minVersion = 1, maxVersion = 40, mask = -1, boostEcl = true) {
        if (!(QrCode.MIN_VERSION <= minVersion && minVersion <= maxVersion && maxVersion <= QrCode.MAX_VERSION) || mask < -1 || mask > 7) {
          throw new RangeError('Invalid value');
        }

        let version;
        let dataUsedBits;
        for (version = minVersion;; version++) {
          const dataCapacityBits = QrCode.getNumDataCodewords(version, oriEcl) * 8;
          const usedBits = QrSegment.getTotalBits(segs, version);
          if (usedBits <= dataCapacityBits) {
            dataUsedBits = usedBits;
            break;
          }
          if (version >= maxVersion) {

            throw new RangeError('Data too long');
          }
        }
        let ecl = oriEcl;

        for (const newEcl of [Ecc.MEDIUM, Ecc.QUARTILE, Ecc.HIGH]) {

          if (boostEcl && dataUsedBits <= QrCode.getNumDataCodewords(version, newEcl) * 8) {
            ecl = newEcl;
          }
        }

        const bb = [];
        for (const seg of segs) {
          appendBits(seg.mode.modeBits, 4, bb);
          appendBits(seg.numChars, seg.mode.numCharCountBits(version), bb);
          for (const b of seg.getData()) {
            bb.push(b);
          }
        }
        assert(bb.length == dataUsedBits);

        const dataCapacityBits = QrCode.getNumDataCodewords(version, ecl) * 8;
        assert(bb.length <= dataCapacityBits);
        appendBits(0, Math.min(4, dataCapacityBits - bb.length), bb);
        appendBits(0, (8 - bb.length % 8) % 8, bb);
        assert(bb.length % 8 == 0);

        for (let padByte = 0xec; bb.length < dataCapacityBits; padByte ^= 0xec ^ 0x11) {
          appendBits(padByte, 8, bb);
        }

        const dataCodewords = [];
        while (dataCodewords.length * 8 < bb.length) {
          dataCodewords.push(0);
        }
        bb.forEach((b, i) => {
          dataCodewords[i >>> 3] |= b << 7 - (i & 7);
        });

        return new QrCode(version, ecl, dataCodewords, mask);
      }

      size;

      mask;

      modules = [];

      isFunction = [];

      version;

      errorCorrectionLevel;

      constructor(

      version,

      errorCorrectionLevel, dataCodewords, oriMsk) {
        let msk = oriMsk;
        this.version = version;
        this.errorCorrectionLevel = errorCorrectionLevel;

        if (version < QrCode.MIN_VERSION || version > QrCode.MAX_VERSION) {
          throw new RangeError('Version value out of range');
        }
        if (msk < -1 || msk > 7) {
          throw new RangeError('Mask value out of range');
        }
        this.size = version * 4 + 17;

        const row = [];
        for (let i = 0; i < this.size; i++) {
          row.push(false);
        }
        for (let i = 0; i < this.size; i++) {
          this.modules.push(row.slice());
          this.isFunction.push(row.slice());
        }

        this.drawFunctionPatterns();
        const allCodewords = this.addEccAndInterleave(dataCodewords);
        this.drawCodewords(allCodewords);

        if (msk == -1) {

          let minPenalty = 1000000000;
          for (let i = 0; i < 8; i++) {
            this.applyMask(i);
            this.drawFormatBits(i);
            const penalty = this.getPenaltyScore();
            if (penalty < minPenalty) {
              msk = i;
              minPenalty = penalty;
            }
            this.applyMask(i);
          }
        }
        assert(0 <= msk && msk <= 7);
        this.mask = msk;
        this.applyMask(msk);
        this.drawFormatBits(msk);

        this.isFunction = [];
      }

      getModule(x, y) {
        return 0 <= x && x < this.size && 0 <= y && y < this.size && this.modules[y][x];
      }

      getModules() {
        return this.modules;
      }

      drawFunctionPatterns() {

        for (let i = 0; i < this.size; i++) {
          this.setFunctionModule(6, i, i % 2 == 0);
          this.setFunctionModule(i, 6, i % 2 == 0);
        }

        this.drawFinderPattern(3, 3);
        this.drawFinderPattern(this.size - 4, 3);
        this.drawFinderPattern(3, this.size - 4);

        const alignPatPos = this.getAlignmentPatternPositions();
        const numAlign = alignPatPos.length;
        for (let i = 0; i < numAlign; i++) {
          for (let j = 0; j < numAlign; j++) {

            if (!(i == 0 && j == 0 || i == 0 && j == numAlign - 1 || i == numAlign - 1 && j == 0)) {
              this.drawAlignmentPattern(alignPatPos[i], alignPatPos[j]);
            }
          }
        }

        this.drawFormatBits(0);
        this.drawVersion();
      }

      drawFormatBits(mask) {

        const data = this.errorCorrectionLevel.formatBits << 3 | mask;
        let rem = data;
        for (let i = 0; i < 10; i++) {
          rem = rem << 1 ^ (rem >>> 9) * 0x537;
        }
        const bits = (data << 10 | rem) ^ 0x5412;
        assert(bits >>> 15 == 0);

        for (let i = 0; i <= 5; i++) {
          this.setFunctionModule(8, i, getBit(bits, i));
        }
        this.setFunctionModule(8, 7, getBit(bits, 6));
        this.setFunctionModule(8, 8, getBit(bits, 7));
        this.setFunctionModule(7, 8, getBit(bits, 8));
        for (let i = 9; i < 15; i++) {
          this.setFunctionModule(14 - i, 8, getBit(bits, i));
        }

        for (let i = 0; i < 8; i++) {
          this.setFunctionModule(this.size - 1 - i, 8, getBit(bits, i));
        }
        for (let i = 8; i < 15; i++) {
          this.setFunctionModule(8, this.size - 15 + i, getBit(bits, i));
        }
        this.setFunctionModule(8, this.size - 8, true);
      }

      drawVersion() {
        if (this.version < 7) {
          return;
        }

        let rem = this.version;
        for (let i = 0; i < 12; i++) {
          rem = rem << 1 ^ (rem >>> 11) * 0x1f25;
        }
        const bits = this.version << 12 | rem;
        assert(bits >>> 18 == 0);

        for (let i = 0; i < 18; i++) {
          const color = getBit(bits, i);
          const a = this.size - 11 + i % 3;
          const b = Math.floor(i / 3);
          this.setFunctionModule(a, b, color);
          this.setFunctionModule(b, a, color);
        }
      }

      drawFinderPattern(x, y) {
        for (let dy = -4; dy <= 4; dy++) {
          for (let dx = -4; dx <= 4; dx++) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            const xx = x + dx;
            const yy = y + dy;
            if (0 <= xx && xx < this.size && 0 <= yy && yy < this.size) {
              this.setFunctionModule(xx, yy, dist != 2 && dist != 4);
            }
          }
        }
      }

      drawAlignmentPattern(x, y) {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) this.setFunctionModule(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
        }
      }

      setFunctionModule(x, y, isDark) {
        this.modules[y][x] = isDark;
        this.isFunction[y][x] = true;
      }

      addEccAndInterleave(data) {
        const ver = this.version;
        const ecl = this.errorCorrectionLevel;
        if (data.length != QrCode.getNumDataCodewords(ver, ecl)) {
          throw new RangeError('Invalid argument');
        }

        const numBlocks = QrCode.NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
        const blockEccLen = QrCode.ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver];
        const rawCodewords = Math.floor(QrCode.getNumRawDataModules(ver) / 8);
        const numShortBlocks = numBlocks - rawCodewords % numBlocks;
        const shortBlockLen = Math.floor(rawCodewords / numBlocks);

        const blocks = [];
        const rsDiv = QrCode.reedSolomonComputeDivisor(blockEccLen);
        for (let i = 0, k = 0; i < numBlocks; i++) {
          const dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
          k += dat.length;
          const ecc = QrCode.reedSolomonComputeRemainder(dat, rsDiv);
          if (i < numShortBlocks) {
            dat.push(0);
          }
          blocks.push(dat.concat(ecc));
        }

        const result = [];
        for (let i = 0; i < blocks[0].length; i++) {
          blocks.forEach((block, j) => {

            if (i != shortBlockLen - blockEccLen || j >= numShortBlocks) {
              result.push(block[i]);
            }
          });
        }
        assert(result.length == rawCodewords);
        return result;
      }

      drawCodewords(data) {
        if (data.length != Math.floor(QrCode.getNumRawDataModules(this.version) / 8)) {
          throw new RangeError('Invalid argument');
        }
        let i = 0;

        for (let right = this.size - 1; right >= 1; right -= 2) {

          if (right == 6) {
            right = 5;
          }
          for (let vert = 0; vert < this.size; vert++) {

            for (let j = 0; j < 2; j++) {
              const x = right - j;
              const upward = (right + 1 & 2) == 0;
              const y = upward ? this.size - 1 - vert : vert;
              if (!this.isFunction[y][x] && i < data.length * 8) {
                this.modules[y][x] = getBit(data[i >>> 3], 7 - (i & 7));
                i++;
              }

            }
          }
        }
        assert(i == data.length * 8);
      }

      applyMask(mask) {
        if (mask < 0 || mask > 7) {
          throw new RangeError('Mask value out of range');
        }
        for (let y = 0; y < this.size; y++) {
          for (let x = 0; x < this.size; x++) {
            let invert;
            switch (mask) {
              case 0:
                invert = (x + y) % 2 == 0;
                break;
              case 1:
                invert = y % 2 == 0;
                break;
              case 2:
                invert = x % 3 == 0;
                break;
              case 3:
                invert = (x + y) % 3 == 0;
                break;
              case 4:
                invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 == 0;
                break;
              case 5:
                invert = x * y % 2 + x * y % 3 == 0;
                break;
              case 6:
                invert = (x * y % 2 + x * y % 3) % 2 == 0;
                break;
              case 7:
                invert = ((x + y) % 2 + x * y % 3) % 2 == 0;
                break;
              default:
                throw new Error('Unreachable');
            }
            if (!this.isFunction[y][x] && invert) {
              this.modules[y][x] = !this.modules[y][x];
            }
          }
        }
      }

      getPenaltyScore() {
        let result = 0;

        for (let y = 0; y < this.size; y++) {
          let runColor = false;
          let runX = 0;
          const runHistory = [0, 0, 0, 0, 0, 0, 0];
          for (let x = 0; x < this.size; x++) {
            if (this.modules[y][x] == runColor) {
              runX++;
              if (runX == 5) {
                result += QrCode.PENALTY_N1;
              } else if (runX > 5) {
                result++;
              }
            } else {
              this.finderPenaltyAddHistory(runX, runHistory);
              if (!runColor) {
                result += this.finderPenaltyCountPatterns(runHistory) * QrCode.PENALTY_N3;
              }
              runColor = this.modules[y][x];
              runX = 1;
            }
          }
          result += this.finderPenaltyTerminateAndCount(runColor, runX, runHistory) * QrCode.PENALTY_N3;
        }

        for (let x = 0; x < this.size; x++) {
          let runColor = false;
          let runY = 0;
          const runHistory = [0, 0, 0, 0, 0, 0, 0];
          for (let y = 0; y < this.size; y++) {
            if (this.modules[y][x] == runColor) {
              runY++;
              if (runY == 5) {
                result += QrCode.PENALTY_N1;
              } else if (runY > 5) {
                result++;
              }
            } else {
              this.finderPenaltyAddHistory(runY, runHistory);
              if (!runColor) {
                result += this.finderPenaltyCountPatterns(runHistory) * QrCode.PENALTY_N3;
              }
              runColor = this.modules[y][x];
              runY = 1;
            }
          }
          result += this.finderPenaltyTerminateAndCount(runColor, runY, runHistory) * QrCode.PENALTY_N3;
        }

        for (let y = 0; y < this.size - 1; y++) {
          for (let x = 0; x < this.size - 1; x++) {
            const color = this.modules[y][x];
            if (color == this.modules[y][x + 1] && color == this.modules[y + 1][x] && color == this.modules[y + 1][x + 1]) {
              result += QrCode.PENALTY_N2;
            }
          }
        }

        let dark = 0;
        for (const row of this.modules) {
          dark = row.reduce((sum, color) => sum + (color ? 1 : 0), dark);
        }
        const total = this.size * this.size;

        const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
        assert(0 <= k && k <= 9);
        result += k * QrCode.PENALTY_N4;
        assert(0 <= result && result <= 2568888);
        return result;
      }

      getAlignmentPatternPositions() {
        if (this.version == 1) {
          return [];
        } else {
          const numAlign = Math.floor(this.version / 7) + 2;
          const step = this.version == 32 ? 26 : Math.ceil((this.version * 4 + 4) / (numAlign * 2 - 2)) * 2;
          const result = [6];
          for (let pos = this.size - 7; result.length < numAlign; pos -= step) {
            result.splice(1, 0, pos);
          }
          return result;
        }
      }

      static getNumRawDataModules(ver) {
        if (ver < QrCode.MIN_VERSION || ver > QrCode.MAX_VERSION) {
          throw new RangeError('Version number out of range');
        }
        let result = (16 * ver + 128) * ver + 64;
        if (ver >= 2) {
          const numAlign = Math.floor(ver / 7) + 2;
          result -= (25 * numAlign - 10) * numAlign - 55;
          if (ver >= 7) {
            result -= 36;
          }
        }
        assert(208 <= result && result <= 29648);
        return result;
      }

      static getNumDataCodewords(ver, ecl) {
        return Math.floor(QrCode.getNumRawDataModules(ver) / 8) - QrCode.ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver] * QrCode.NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
      }

      static reedSolomonComputeDivisor(degree) {
        if (degree < 1 || degree > 255) {
          throw new RangeError('Degree out of range');
        }

        const result = [];
        for (let i = 0; i < degree - 1; i++) {
          result.push(0);
        }
        result.push(1);

        let root = 1;
        for (let i = 0; i < degree; i++) {

          for (let j = 0; j < result.length; j++) {
            result[j] = QrCode.reedSolomonMultiply(result[j], root);
            if (j + 1 < result.length) {
              result[j] ^= result[j + 1];
            }
          }
          root = QrCode.reedSolomonMultiply(root, 0x02);
        }
        return result;
      }

      static reedSolomonComputeRemainder(data, divisor) {
        const result = divisor.map(() => 0);
        for (const b of data) {

          const factor = b ^ result.shift();
          result.push(0);
          divisor.forEach((coef, i) => {
            result[i] ^= QrCode.reedSolomonMultiply(coef, factor);
          });
        }
        return result;
      }

      static reedSolomonMultiply(x, y) {
        if (x >>> 8 != 0 || y >>> 8 != 0) {
          throw new RangeError('Byte out of range');
        }

        let z = 0;
        for (let i = 7; i >= 0; i--) {
          z = z << 1 ^ (z >>> 7) * 0x11d;
          z ^= (y >>> i & 1) * x;
        }
        assert(z >>> 8 == 0);
        return z;
      }

      finderPenaltyCountPatterns(runHistory) {
        const n = runHistory[1];
        assert(n <= this.size * 3);
        const core = n > 0 && runHistory[2] == n && runHistory[3] == n * 3 && runHistory[4] == n && runHistory[5] == n;
        return (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0) + (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0);
      }

      finderPenaltyTerminateAndCount(currentRunColor, oriCurrentRunLength, runHistory) {
        let currentRunLength = oriCurrentRunLength;
        if (currentRunColor) {

          this.finderPenaltyAddHistory(currentRunLength, runHistory);
          currentRunLength = 0;
        }
        currentRunLength += this.size;
        this.finderPenaltyAddHistory(currentRunLength, runHistory);
        return this.finderPenaltyCountPatterns(runHistory);
      }

      finderPenaltyAddHistory(oriCurrentRunLength, runHistory) {
        let currentRunLength = oriCurrentRunLength;
        if (runHistory[0] == 0) {
          currentRunLength += this.size;
        }
        runHistory.pop();
        runHistory.unshift(currentRunLength);
      }

      static MIN_VERSION = 1;

      static MAX_VERSION = 40;

      static PENALTY_N1 = 3;
      static PENALTY_N2 = 3;
      static PENALTY_N3 = 40;
      static PENALTY_N4 = 10;
      static ECC_CODEWORDS_PER_BLOCK = [

      [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],

      [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],

      [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],

      [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
      ];
      static NUM_ERROR_CORRECTION_BLOCKS = [

      [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],

      [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],

      [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],

      [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
      ];
    }

    // A single non-reversible fingerprint of the encoded text, exposed on the
    // svg so callers can tell one matrix from another without printing the URL.
    function qrUrlHash(text) {
      let hash = 0x811c9dc5
      for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193) >>> 0
      }
      return ('0000000' + hash.toString(16)).slice(-8)
    }

    // Paint the URL as an inline SVG QR code (dark modules on white, 4-module
    // quiet zone included in the viewBox). Returns null when the URL does not
    // fit a QR code, so the pane can fall back to a plain link instead of
    // breaking. The matrix is generated locally, in this process only.
    function qrSvg(text, label) {
      let qr
      try { qr = QrCode.encodeText(String(text), Ecc.MEDIUM) } catch { return null }
      const size = qr.size
      const total = size + QR_QUIET_ZONE * 2
      const runs = []
      for (let y = 0; y < size; y++) {
        let x = 0
        while (x < size) {
          if (!qr.getModule(x, y)) { x += 1; continue }
          let run = 1
          while (x + run < size && qr.getModule(x + run, y)) run += 1
          runs.push('M' + (x + QR_QUIET_ZONE) + ' ' + (y + QR_QUIET_ZONE) + 'h' + run + 'v1h-' + run + 'z')
          x += run
        }
      }
      if (runs.length === 0) return null
      return h('svg', {
        key: 'qr', className: 'dsh-dr-qr dsh-dr-loginqr', xmlns: 'http://www.w3.org/2000/svg',
        viewBox: '0 0 ' + total + ' ' + total, width: 176, height: 176,
        role: 'img', 'aria-label': label, focusable: 'false',
        'data-tmeet-qr': '1', 'data-qr-url-hash': qrUrlHash(text), 'data-qr-modules': String(size),
      }, [
        h('rect', { key: 'bg', x: 0, y: 0, width: total, height: total, fill: '#ffffff' }),
        h('path', { key: 'mods', d: runs.join(''), fill: '#000000' }),
      ])
    }

    // The three built-ins always exist (they can be renamed, never removed);
    // user-defined categories follow and draw from a small accent palette.
    const DEFAULT_CATEGORIES = [
      { key: 'work', label: '工作', builtin: true },
      { key: 'study', label: '学习', builtin: true },
      { key: 'research', label: '个人研究', builtin: true },
    ]
    const CATEGORY_LOCALE = { work: 'categoryWork', study: 'categoryStudy', research: 'categoryResearch' }
    const KIND_ORDER = [['done', 'kindDone'], ['doing', 'kindDoing'], ['note', 'kindNote']]
    const MONO = 'var(--drj-mono, ui-monospace, "SF Mono", Menlo, monospace)'
    let instanceSeq = 0

    // ------------------------------------------------------ tmeet sign-in ---
    // The backend runs `tmeet auth login --no-browser` itself and exposes the
    // attempt over /tmeet-login. Only four plain fields cross the wire; every
    // human sentence is chosen here by `code`, so a raw server error string is
    // never put on screen. The one-time authorization URL is only ever placed
    // in the QR matrix or a fallback link's href — never in visible text.
    const TMEET_LOGIN_STATES = ['idle', 'pending', 'done', 'failed', 'timeout', 'cancelled']
    const TMEET_LOGIN_POLL_MS = 1000
    function normalizeTmeetLogin(info) {
      if (info === null || typeof info !== 'object') return null
      const state = typeof info.state === 'string' && TMEET_LOGIN_STATES.includes(info.state) ? info.state : ''
      if (state === '') return null
      const rawUrl = typeof info.url === 'string' ? info.url.trim() : ''
      const url = /^https:\/\//i.test(rawUrl) ? rawUrl : null
      const rawCode = typeof info.code === 'string' ? info.code.trim() : ''
      const code = rawCode.length > 0 ? rawCode : null
      return { state, url, code }
    }
    /** The safe sentence for a login failure: chosen by code, never server prose. */
    function tmeetLoginFailureText(login, t) {
      if (login.state === 'timeout') return t('tmeetLoginTimeout')
      if (login.code === 'not-installed') return t('tmeetLoginNotInstalled')
      if (login.code === 'spawn-failed') return t('tmeetLoginSpawnFailed')
      if (login.code === 'timeout') return t('tmeetLoginTimeout')
      if (login.code === 'no-url') return t('tmeetLoginNoUrl')
      if (login.code === 'disabled') return t('tmeetLoginDisabled')
      if (login.code === 'auth-failed') return t('tmeetLoginAuthFailed')
      return t('tmeetLoginFailed')
    }

    // ------------------------------------------------------ git probe ---
    // `probe.reason` from the backend is a stable kebab-case code (or a raw
    // message). Translate it here so a non-technical reader never sees
    // `not-a-work-tree` on screen; unknown reasons fall back to a safe sentence.
    const REPO_PROBE_REASON_KEYS = {
      'not-a-work-tree': 'repoReasonNotWorkTree',
      'git-unavailable': 'repoReasonGitUnavailable',
      'no-subprocess': 'repoReasonNoSubprocess',
      'no-subprocess-capability': 'repoReasonNoSubprocess',
      'subprocess-unavailable': 'repoReasonNoSubprocess',
    }
    /** Friendly sentence for a repo probe failure; never the raw backend string. */
    function repoProbeFailureText(reason, t) {
      const code = typeof reason === 'string' ? reason.trim().toLowerCase() : ''
      const key = REPO_PROBE_REASON_KEYS[code] ?? 'repoReasonUnknown'
      return t(key)
    }

    function categoryLabel(key, t) {
      if (key === 'work') return t('categoryWork')
      if (key === 'study') return t('categoryStudy')
      if (key === 'research') return t('categoryResearch')
      return key
    }

    /** Keep whatever the host sent that still looks like a category row. */
    function normaliseCategories(list) {
      const fallback = () => DEFAULT_CATEGORIES.map((cat) => ({ ...cat }))
      if (!Array.isArray(list)) return fallback()
      const rows = []
      const seen = new Set()
      for (const raw of list) {
        if (raw === null || typeof raw !== 'object') continue
        const key = typeof raw.key === 'string' ? raw.key.trim() : ''
        const label = typeof raw.label === 'string' ? raw.label.trim() : ''
        if (key.length === 0 || label.length === 0 || seen.has(key)) continue
        seen.add(key)
        rows.push({ key, label, builtin: raw.builtin === true })
      }
      return rows.length > 0 ? rows : fallback()
    }

    function categoryList(categories) {
      return Array.isArray(categories) && categories.length > 0 ? categories : DEFAULT_CATEGORIES
    }

    /**
     * The display name of one category. A built-in that still carries its
     * shipped label follows the UI language; anything renamed (or added) is
     * shown exactly as the person wrote it.
     */
    function categoryName(key, t, categories) {
      const list = categoryList(categories)
      const cat = list.find((item) => item.key === key)
      if (!cat) return key
      const shipped = DEFAULT_CATEGORIES.find((item) => item.key === key)
      if (shipped && cat.label === shipped.label && CATEGORY_LOCALE[key]) return t(CATEGORY_LOCALE[key])
      return cat.label
    }

    /**
     * One colour per category. The built-ins keep their long-standing tokens;
     * custom categories walk a five-colour palette in their own order so a
     * renamed built-in never changes colour.
     */
    function categoryTone(key, categories) {
      if (key === 'work' || key === 'study' || key === 'research') return `var(--drj-${key})`
      const list = categoryList(categories)
      const custom = list.filter((item) => item.key !== 'work' && item.key !== 'study' && item.key !== 'research')
      const index = custom.findIndex((item) => item.key === key)
      if (index < 0) return 'var(--drj-tertiary)'
      return `var(--drj-pal${(index % 5) + 1})`
    }

    function categoryColor(key, categories) {
      return categoryTone(key, categories)
    }

    function categoryInk(key, categories) {
      const tone = categoryTone(key, categories)
      if (tone === 'var(--drj-tertiary)') return tone
      return `${tone.slice(0, -1)}-ink)`
    }

    /**
     * Map a lower-cased label, key or shipped word back to its category key.
     * Reports spell categories as their *labels*, so a renamed category has to
     * stay readable in previously generated Markdown too.
     */
    function categoryLookup(categories, t) {
      const lookup = new Map()
      const add = (label, key) => {
        const lower = String(label ?? '').trim().toLowerCase()
        if (lower.length > 0 && !lookup.has(lower)) lookup.set(lower, key)
      }
      const list = categoryList(categories)
      for (const cat of list) add(cat.label, cat.key)
      for (const cat of DEFAULT_CATEGORIES) {
        add(cat.key, cat.key)
        if (CATEGORY_LOCALE[cat.key]) add(t(CATEGORY_LOCALE[cat.key]), cat.key)
      }
      return lookup
    }

    function categoryLabels(categories, t) {
      const labels = new Map()
      for (const cat of categoryList(categories)) labels.set(cat.key, categoryName(cat.key, t, categories))
      return labels
    }

    function kindLabel(key, t) {
      if (key === 'done') return t('kindDone')
      if (key === 'doing') return t('kindDoing')
      return t('kindNote')
    }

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

    /**
     * Bring an element into view without assuming a scrollable ancestor: the
     * reading pane scrolls on its own container in some layouts, so the DOM's
     * scrollIntoView (with a guard for environments that lack it, like the
     * test sandbox) is the honest primitive.
     */
    function scrollIntoViewSafely(id) {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
      const el = typeof id === 'string' ? document.getElementById(id) : null
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
    }

    /**
     * 要点带只画前 N 条：要点是摘要不是清单（UI-060）。模型里保留全量，
     * 渲染时截断，尾部给一条「另有 n 条，见明细」链接按钮，点击展开明细
     * 并滚动过去——全文可见不靠要点带扛。
     */
    const HIGHLIGHT_BAND_CAP = 5

    // One small inline icon set: no font, no image, currentColor only.
    function Icon({ name, size = 16 }) {
      const common = {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
        focusable: 'false', style: { display: 'block', flex: 'none' },
      }
      if (name === 'checkCircle') {
        return h('svg', common, [
          h('circle', { key: 0, cx: 12, cy: 12, r: 8.5 }),
          h('path', { key: 1, d: 'M8.2 12.3l2.6 2.6 5-5.2' }),
        ])
      }
      if (name === 'circle') return h('svg', common, [h('circle', { key: 0, cx: 12, cy: 12, r: 8.5 })])
      if (name === 'dashedCircle') {
        return h('svg', { ...common, strokeDasharray: '2.4 3' }, [h('circle', { key: 0, cx: 12, cy: 12, r: 8.5 })])
      }
      if (name === 'playCircle') {
        return h('svg', common, [
          h('circle', { key: 0, cx: 12, cy: 12, r: 8.5 }),
          h('path', { key: 1, d: 'M10.2 8.6l6 3.4-6 3.4z', fill: 'currentColor', stroke: 'none' }),
        ])
      }
      if (name === 'note') {
        return h('svg', common, [
          h('rect', { key: 0, x: 5.5, y: 3.5, width: 13, height: 17, rx: 2.5 }),
          h('path', { key: 1, d: 'M9 9h6M9 13h6M9 17h3.5' }),
        ])
      }
      if (name === 'calendar') {
        return h('svg', common, [
          h('path', { key: 0, d: 'M7 3v4M17 3v4' }),
          h('rect', { key: 1, x: 4, y: 5.5, width: 16, height: 15, rx: 2.8 }),
          h('path', { key: 2, d: 'M4 10.5h16' }),
        ])
      }
      if (name === 'dot') {
        return h('svg', { ...common, stroke: 'none' }, [h('circle', { key: 0, cx: 12, cy: 12, r: 4, fill: 'currentColor' })])
      }
      // 0.6.0: the risk band's warning triangle.
      if (name === 'alert') {
        return h('svg', common, [
          h('path', { key: 0, d: 'M12 3.5l9.5 16.5h-19z' }),
          h('path', { key: 1, d: 'M12 10v4.5' }),
          h('path', { key: 2, d: 'M12 17.5v.01' }),
        ])
      }
      const paths = {
        left: ['M15 18l-6-6 6-6'],
        right: ['M9 18l6-6-6-6'],
        down: ['M6 9l6 6 6-6'],
        refresh: ['M20 11a8 8 0 1 0-2.4 5.8', 'M20 4v7h-7'],
        close: ['M6 6l12 12', 'M18 6L6 18'],
        check: ['M5 12.5l4.5 4.5L19 7.5'],
        plus: ['M12 5v14', 'M5 12h14'],
        edit: ['M4 20h4l10.5-10.5-4-4L4 16v4z', 'M13.5 6.5l4 4'],
      }[name] ?? []
      return h('svg', common, paths.map((d, i) => h('path', { key: i, d })))
    }

    // --------------------------------------------------------------- markdown ---

    /** Render inline Markdown as React children. */
    function inline(text, keyPrefix) {
      const runs = inlineRuns(text)
      if (runs.length === 1 && runs[0].kind === 'text') return text
      return runs.map((run, index) => {
        const key = `${keyPrefix}-${index}`
        if (run.kind === 'code') return h('code', { key, className: 'dsh-dr-code' }, run.text)
        if (run.kind === 'bold') return h('strong', { key, className: 'dsh-dr-strong' }, run.text)
        return run.text
      })
    }

    function isTableSeparator(line) {
      return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(String(line ?? ''))
    }

    function splitRow(line) {
      let text = String(line ?? '').trim()
      if (text.startsWith('|')) text = text.slice(1)
      if (text.endsWith('|')) text = text.slice(0, -1)
      return text.split('|').map((cell) => cell.trim())
    }

    /**
     * 0.6.0: the generator folds the detail section into a `<details>` block.
     * Recognise it here so the tags never reach the screen as literal text:
     * the summary line becomes the fold label, the body is parsed with the
     * same narrow vocabulary (line numbers stay valid for in-place edits),
     * and a stray `<summary>`/`</details>` line is dropped instead of leaking.
     */
    function detailsTag(text) {
      const tag = String(text ?? '').trim().toLowerCase()
      if (tag === '<details>') return 'open'
      if (tag === '</details>') return 'close'
      return ''
    }

    function summaryTextOf(line) {
      const m = /^\s*<summary>([\s\S]*?)<\/summary>\s*$/.exec(String(line ?? ''))
      if (m !== null) return m[1].trim()
      const loose = /^\s*<summary>\s*(.*)$/.exec(String(line ?? ''))
      return loose !== null ? loose[1].trim() : ''
    }

    /** Parse the narrow Markdown vocabulary the report generator emits. */
    function parseMarkdown(source, lineOffset = 0) {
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
        // 0.6.0: a folded detail block. `<details>` starts it, the optional
        // `<summary>` line is its label, everything until `</details>` is
        // parsed recursively so an in-place edit still sees real line numbers.
        const detailsTagHere = detailsTag(trimmed)
        if (detailsTagHere === 'open') {
          index += 1
          let summary = ''
          if (index < lines.length && /^\s*<summary>/.test(lines[index])) {
            summary = summaryTextOf(lines[index])
            index += 1
          }
          // L-01: the body is parsed from its own zero, but every line number
          // it produces must address the FULL document. Add the absolute line
          // where the body starts (the line after the open tag + optional
          // summary) so saving an edit inside the fold rewrites the right
          // full-text line instead of shifting into another row.
          const bodyStart = index
          const body = []
          while (index < lines.length && detailsTag(lines[index]) !== 'close') {
            body.push(lines[index])
            index += 1
          }
          if (index < lines.length) index += 1 // consume `</details>`
          blocks.push({ kind: 'details', summary, blocks: parseMarkdown(body.join('\n'), lineOffset + bodyStart) })
          continue
        }
        // A stray close/summary line without a matching open is structure
        // noise, never content: drop it rather than show the tag.
        if (detailsTagHere === 'close' || /^\s*<\/?summary>\s*$/.test(trimmed)) {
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
        if (/^([-*_])(?:\s*\1){2,}$/.test(trimmed)) {
          // 0.5.3: a thematic break is structure, never an editable paragraph.
          blocks.push({ kind: 'hr' })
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
            // 0.5.3: keep the source line and its marker/indent so an in-place
            // edit can rewrite exactly this line without touching the rest.
            const marker = /^(\s*[-*]\s+)/.exec(current)
            if (nested && items.length > 0) {
              items[items.length - 1].children.push({ text, line: lineOffset + index, endLine: lineOffset + index, prefix: marker ? marker[1] : '  - ' })
            } else {
              items.push({ text, children: [], line: lineOffset + index, endLine: lineOffset + index, prefix: marker ? marker[1] : '- ' })
            }
            index += 1
          }
          blocks.push({ kind: 'list', items })
          continue
        }
        if (/^\d+\.\s+/.test(trimmed)) {
          const items = []
          while (index < lines.length && /^\d+\.\s+/.test(lines[index].trim())) {
            const current = lines[index]
            const marker = /^(\s*\d+\.\s+)/.exec(current)
            items.push({
              text: current.trim().replace(/^\d+\.\s+/, ''),
              line: lineOffset + index, endLine: lineOffset + index, prefix: marker ? marker[1] : '1. ',
            })
            index += 1
          }
          blocks.push({ kind: 'ordered', items })
          continue
        }
        // Paragraph: consecutive plain lines.
        const paragraphFrom = index
        const paragraph = []
        while (index < lines.length) {
          const current = lines[index].trim()
          const startsTable = current.startsWith('|') && isTableSeparator(lines[index + 1] ?? '')
          if (
            current.length === 0 ||
            /^#{1,3}\s+/.test(current) ||
            /^([-*_])(?:\s*\1){2,}$/.test(current) ||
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
        if (paragraph.length > 0) {
          blocks.push({ kind: 'paragraph', text: paragraph.join(' '), line: lineOffset + paragraphFrom, endLine: lineOffset + index - 1 })
        } else {
          // A line the narrow vocabulary does not know (`#### ...`, `#tag`,
          // or a lone `|` cell without a separator) used to satisfy every
          // break condition above without any branch consuming it: the
          // paragraph stayed empty and the loop never advanced. Show such a
          // line as plain text instead of hanging the whole panel.
          blocks.push({ kind: 'paragraph', text: trimmed, line: lineOffset + index, endLine: lineOffset + index })
          index += 1
        }
      }
      return blocks
    }

    /** Render one table block. */
    function tableBlock(block, key) {
      return h(
        'div',
        { key, className: 'dsh-dr-tablewrap' },
        h(
          'table',
          { className: 'dsh-dr-table' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              block.header.map((cell, column) => h('th', { key: column }, inline(cell, `${key}-h${column}`))),
            ),
          ),
          h(
            'tbody',
            null,
            block.rows.map((row, rowIndex) =>
              h(
                'tr',
                { key: rowIndex, className: rowIndex % 2 === 1 ? 'dsh-dr-tralt' : undefined },
                row.map((cell, column) => h('td', { key: column }, inline(cell, `${key}-r${rowIndex}c${column}`))),
              ),
            ),
          ),
        ),
      )
    }

    /**
     * Render one prose block. `ed` (0.5.3, optional) carries the per-item edit
     * affordances: `active` is the id of the item being edited, `editor(kind,
     * id)` the inline textarea node, and `button(kind, id, meta)` the pencil.
     * Without it the output is the read-only prose of old.
     */
    function renderBlock(block, key, ed, chipKey, chipLabel) {
      // Group headings are extracted by `tabGroups` and rendered as group
      // headers; a heading reaching this point is decoration only.
      if (block.kind === 'heading') return null
      if (block.kind === 'hr') return h('hr', { key, className: 'dsh-dr-hr' })
      const canEdit = ed !== undefined && ed !== null
      const active = canEdit ? ed.active : ''
      const isEditing = (id, meta) => (canEdit && typeof ed.isEditing === 'function' ? ed.isEditing(id, meta) === true : active === id)
      const pencil = (id, meta) => (canEdit && typeof meta.line === 'number' && meta.line >= 0 ? ed.button('md', id, meta) : null)
      // 0.6.0: an optional visual-only source chip (e.g. the 腾讯会议 group
      // tags its lines as meetings). It never blocks the pencil. `chipKey` is
      // the source key ('commit'/'todo'/'meeting'); `chipLabel` the localised
      // wording. An unknown key or empty wording renders no chip.
      const chip = () => (typeof chipKey === 'string' && chipKey.length > 0 && typeof chipLabel === 'string' && chipLabel.length > 0
        ? h('span', { key: 'chip', className: 'dsh-dr-srctag', 'data-src': chipKey }, chipLabel)
        : null)
      if (block.kind === 'list') {
        return h('ul', { key, className: 'dsh-dr-list' }, block.items.map((item, i) => {
          const text = typeof item === 'string' ? item : item.text
          const children = typeof item === 'string' ? [] : (item.children ?? [])
          const id = `${key}:${i}`
          const meta = {
            kind: 'md', id, text,
            line: typeof item === 'string' ? -1 : item.line,
            endLine: typeof item === 'string' ? -1 : (item.endLine ?? item.line),
            prefix: typeof item === 'string' ? '- ' : (item.prefix ?? '- '),
          }
          const childList = children.length === 0
            ? null
            : h('ul', { key: 'c', className: 'dsh-dr-list dsh-dr-list-child' }, children.map((child, j) => {
                const childText = typeof child === 'string' ? child : (child?.text ?? '')
                const childId = `${key}:${i}:c${j}`
                const childMeta = {
                  kind: 'md', id: childId, text: childText,
                  line: typeof child === 'string' ? -1 : child.line,
                  endLine: typeof child === 'string' ? -1 : (child.endLine ?? child.line),
                  prefix: typeof child === 'string' ? '  - ' : (child.prefix ?? '  - '),
                }
                return h('li', { key: j, className: 'dsh-dr-li' + (isEditing(childId, childMeta) ? ' is-editing' : '') },
                  isEditing(childId, childMeta)
                    ? ed.editor('md', childId)
                    : [h('span', { key: 't' }, inline(childText, `${key}-${i}-${j}`)), pencil(childId, childMeta)].filter((node) => node !== null))
              }))
          const body = isEditing(id, meta)
            ? [ed.editor('md', id), childList]
            : [h('span', { key: 't' }, inline(text, `${key}-${i}`)), chip(), pencil(id, meta), childList]
          return h('li', { key: i, className: 'dsh-dr-li' + (isEditing(id, meta) ? ' is-editing' : '') }, body.filter((node) => node !== null))
        }))
      }
      if (block.kind === 'ordered') {
        return h('ol', { key, className: 'dsh-dr-olist' }, block.items.map((item, i) => {
          const text = typeof item === 'string' ? item : item.text
          const id = `${key}:o${i}`
          const meta = {
            kind: 'md', id, text,
            line: typeof item === 'string' ? -1 : item.line,
            endLine: typeof item === 'string' ? -1 : (item.endLine ?? item.line),
            prefix: typeof item === 'string' ? '1. ' : (item.prefix ?? '1. '),
          }
          return h('li', { key: i }, isEditing(id, meta)
            ? ed.editor('md', id)
            : [h('span', { key: 't' }, inline(text, `${key}-${i}`)), pencil(id, meta)].filter((node) => node !== null))
        }))
      }
      if (block.kind === 'quote') return h('blockquote', { key, className: 'dsh-dr-quote' }, inline(block.text, key))
      if (block.kind === 'table') return tableBlock(block, key)
      const pid = `${key}:p`
      const pmeta = {
        kind: 'md', id: pid, text: block.text, prefix: '',
        line: typeof block.line === 'number' ? block.line : -1,
        endLine: typeof block.endLine === 'number' ? block.endLine : (typeof block.line === 'number' ? block.line : -1),
      }
      if (isEditing(pid, pmeta)) return h('div', { key, className: 'dsh-dr-para dsh-dr-paraedit' }, ed.editor('md', pid))
      const paragraphChildren = [inline(block.text, key)]
      if (canEdit) {
        const button = pencil(pid, pmeta)
        if (button !== null) paragraphChildren.push(button)
      }
      return h('p', { key, className: 'dsh-dr-para' }, paragraphChildren)
    }

    /**
     * 0.6.0: a one-line generated sentence that says there is nothing to
     * distil ("今日暂无可提炼的结果句。" / "今日没有记录。"). It is a status
     * sentence, not a bullet: rendered without the list dot and without a
     * pencil — editing a placeholder would be meaningless. The wording is the
     * host's; these two heuristics cover both placeholders the generator can
     * emit and stay defensive against any other variant.
     */
    function isPlaceholderSentence(text) {
      const s = String(text ?? '').trim()
      if (s.length === 0) return false
      if (/今日暂无可提炼的结果句/.test(s)) return true
      return /^今日没有/.test(s) && /(记录|结果句|要点)/.test(s)
    }

    /**
     * 0.6.0: a visual-only source hint chip for generated lines. Inferred
     * client-side from the line's prefix; when the source is not obvious no
     * chip is attached (a handwritten line gets nothing). Not clickable — the
     * evidence drawer behind it is a v0.7 feature.
     */
    function sourceTagOf(text) {
      const s = String(text ?? '').trim()
      if (/^完成提交[：:]/.test(s) || /^完成\s*\d+\s*次提交/.test(s) || /^提交\s+`/.test(s)) return 'commit'
      if (/^完成待办[：:]/.test(s)) return 'todo'
      // A meeting line inside the detail 腾讯会议 group: `- HH:mm–HH:mm · 主题（时长）`.
      if (/^\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*[·・]/.test(s)) return 'meeting'
      return ''
    }

    /** The tag wording for a source chip; unknown keys render nothing. */
    function sourceTagLabel(key, t) {
      if (key === 'commit') return t('srcCommit')
      if (key === 'todo') return t('srcTodo')
      if (key === 'meeting') return t('srcMeeting')
      return ''
    }

    /**
     * A progress bucket title for the band header. "在做" maps to tone
     * 'active' in groupTone, so the band title reads exactly like the
     * generator's sub-heading and the icon/tone logic stays shared.
     */
    function progressBucketTitle(tone, t) {
      if (tone === 'done') return t('kindDone')
      if (tone === 'todo') return t('kindTodo')
      return t('kindActive')
    }

    const SUMMARY_CATEGORY = { 工作: 'work', 学习: 'study', 个人研究: 'research', work: 'work', study: 'study', research: 'research' }

    function summaryItems(section, categories, t) {
      const rows = []
      if (!section) return rows
      const lookup = categoryLookup(categories, t)
      const labels = categoryLabels(categories, t)
      for (const block of section.blocks) {
        if (block.kind === 'list' || block.kind === 'ordered') {
          for (const item of block.items) {
            const text = typeof item === 'string' ? item : item.text
            rows.push(summaryRow(text, lookup, labels))
          }
        } else if (block.kind === 'paragraph') {
          rows.push(summaryRow(block.text, lookup, labels))
        }
      }
      return rows
    }

    function summaryRow(raw, lookup, labels) {
      // Only the generated `**Label**：` prefix is markup here. The label is
      // whatever the category is called *now*; a summary written before a
      // rename still recognises its old name through the fallback words.
      // Everything after the prefix is the person's own text (a commit
      // subject, todo or handwritten line) and may contain literal backticks
      // or `**` — keep the body raw and let `inline()` parse real pairs.
      const source = String(raw ?? '')
      const table = lookup instanceof Map ? lookup : new Map(Object.entries(SUMMARY_CATEGORY))
      const names = labels instanceof Map ? labels : null
      let m = /^\*\*([^*]+)\*\*\s*[:：]\s*(.*)$/.exec(source)
      if (m === null) m = /^([^:：]{1,40}?)\s*[:：]\s*(.*)$/.exec(source)
      const head = m ? String(m[1]).trim() : ''
      const key = m && table.has(head.toLowerCase()) ? table.get(head.toLowerCase()) : ''
      const body = key !== '' ? m[2] : source
      const labelKey = key !== '' && CATEGORY_LOCALE[key] ? CATEGORY_LOCALE[key] : ''
      const labelText = key !== '' ? (names ? (names.get(key) ?? key) : key) : ''
      const cut = body.indexOf('重点：')
      if (cut < 0) {
        return { category: key, labelKey, labelText, text: body, meta: '', points: [] }
      }
      // Counts never intentionally contain markup; unescape only the meta
      // part, never the highlights.
      const meta = body.slice(0, cut).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/[。.\s]+$/, '')
      const points = body.slice(cut + 3).split(' ｜ ').map((point) => point.trim()).filter((point) => point.length > 0)
      return { category: key, labelKey, labelText, text: body, meta, points }
    }

    function categoryOfTitle(title, lookup) {
      const text = String(title ?? '').trim()
      if (lookup instanceof Map && lookup.size > 0) {
        // Longest label first so "工作台" wins over "工作" inside a heading.
        let best = ''
        let found = ''
        for (const [label, key] of lookup) {
          if (label.length > best.length && text.toLowerCase().startsWith(label)) { best = label; found = key }
        }
        if (found !== '') return found
      }
      if (text.startsWith('工作') || /^work\b/i.test(text)) return 'work'
      if (text.startsWith('学习') || /^study\b/i.test(text)) return 'study'
      if (text.startsWith('个人研究') || /^research\b/i.test(text)) return 'research'
      return ''
    }

    function countBlocks(blocks) {
      return blocks.reduce((n, b) => {
        if (b.kind === 'heading' || b.kind === 'hr') return n
        if (b.kind === 'list' || b.kind === 'ordered') return n + b.items.length
        // A table, paragraph or quote is content even without list items.
        return n + 1
      }, 0)
    }

    /**
     * 0.6.0: the four new section titles. A section whose heading is one of
     * these never falls into the "other" tab: it is recognised here and
     * rendered by the overview bands / folded detail card instead.
     */
    function newSectionKind(title) {
      const s = String(title ?? '').trim()
      if (/^今日要点/.test(s)) return 'highlights'
      if (/^关键进展/.test(s)) return 'progress'
      if (/^风险点/.test(s)) return 'risks'
      if (/^明细/.test(s)) return 'detail'
      return ''
    }

    /** The `- text` bullets of a section as editable items (line + prefix). */
    function sectionItems(section) {
      const items = []
      if (!section) return items
      for (const block of section.blocks) {
        if (block.kind === 'list') {
          for (const item of block.items) {
            if (typeof item === 'string') { items.push({ text: item, line: -1, endLine: -1, prefix: '- ' }); continue }
            items.push({ text: item.text, line: item.line, endLine: item.endLine ?? item.line, prefix: item.prefix ?? '- ' })
          }
        } else if (block.kind === 'paragraph') {
          items.push({ text: block.text, line: block.line ?? -1, endLine: block.endLine ?? block.line ?? -1, prefix: '' })
        }
      }
      return items
    }

    /**
     * Split the 关键进展 section by its `###` sub-headings (完成 / 在做 / 待办;
     * empty buckets are skipped by the generator). Anything without a heading
     * stays a flat list so the band still shows something.
     */
    function progressBuckets(section) {
      const buckets = { done: [], doing: [], todo: [] }
      if (!section) return buckets
      let current = null
      for (const block of section.blocks) {
        if (block.kind === 'heading') {
          const tone = groupTone(block.text)
          current = tone === 'done' ? 'done' : (tone === 'todo' ? 'todo' : (tone === 'active' || tone === 'doing' ? 'doing' : null))
          continue
        }
        if (current === null) {
          // Headingless content: put it under 在做 so nothing silently vanishes.
          buckets.doing.push(...sectionItems({ blocks: [block] }))
          continue
        }
        buckets[current].push(...sectionItems({ blocks: [block] }))
      }
      return buckets
    }

    function buildReportModel(source, t, categories) {
      const blocks = parseMarkdown(source)
      const sections = []
      let current = { title: '', blocks: [] }
      for (const block of blocks) {
        if (block.kind === 'heading' && block.level === 1) continue
        if (block.kind === 'heading' && block.level === 2) {
          if (current.title.length > 0 || current.blocks.length > 0) sections.push(current)
          current = { title: block.text, blocks: [] }
          continue
        }
        current.blocks.push(block)
      }
      if (current.title.length > 0 || current.blocks.length > 0) sections.push(current)

      let summary = null
      // 0.6.0 recognised sections: today's highlights, the progress buckets,
      // the risk list and the folded detail section. Old reports leave these
      // empty and keep rendering through the old summary/tabs path.
      const recognised = { highlights: null, progress: null, risks: null, detail: null }
      const list = categoryList(categories)
      const lookup = categoryLookup(list, t)
      const groups = new Map()
      for (const cat of list) groups.set(cat.key, [])
      const other = []
      for (const section of sections) {
        const title = section.title.trim()
        if (title === '数据概览' || title === 'Overview') continue
        const kind = newSectionKind(title)
        if (kind !== '') {
          recognised[kind] = section
          continue
        }
        if (/^总结(?:$|\s|\b)/.test(title) || /^summary\b/i.test(title)) {
          summary = section
          continue
        }
        if (title.length === 0) {
          const rest = section.blocks.filter((b) => b.kind !== 'quote')
          if (rest.length > 0) other.push({ title: '', blocks: rest })
          continue
        }
        const category = categoryOfTitle(title, lookup)
        if (category !== '' && groups.has(category)) groups.get(category).push(section)
        else other.push(section)
      }

      const tabs = list.map((cat) => {
        const bucket = groups.get(cat.key) ?? []
        return { key: cat.key, label: categoryName(cat.key, t, list), sections: bucket, count: bucket.reduce((n, s) => n + countBlocks(s.blocks), 0) }
      })
      if (other.length > 0) {
        tabs.push({ key: 'other', label: t('other'), sections: other, count: other.reduce((n, s) => n + countBlocks(s.blocks), 0) })
      }

      // 0.6.0: when the report carries a 明细 section, the tabs are built from
      // its folded body instead of the old per-category sections: the level-2
      // headings inside the fold ARE the categories, and the per-category
      // buckets above stay empty. Anything the fold does not recognise stays
      // reachable through the "other" tab so no content can be lost.

      // The 明细 section carries the folded full record. Its `<details>` body
      // becomes the tab sections; without a fold (old manual text) the whole
      // section is the detail content so the card still shows the record.
      const detail = recognised.detail
      let detailFold = null
      let detailSections = []
      if (detail !== null) {
        const details = detail.blocks.filter((b) => b.kind === 'details')
        if (details.length > 0) {
          const merged = { title: '', blocks: [] }
          for (const block of details) {
            detailFold = block.summary || detailFold
            merged.blocks.push(...block.blocks)
          }
          // Anything outside the fold (a stray paragraph) stays visible too.
          for (const block of detail.blocks) if (block.kind !== 'details') merged.blocks.push(block)
          detailSections = mergeDetailSections(merged.blocks)
        } else {
          detailSections = detail.blocks.some((b) => b.kind === 'heading' && b.level === 2)
            ? splitDetailSections(detail.blocks)
            : [{ title: '', blocks: detail.blocks }]
        }
      }

      if (detail !== null && detailSections.length > 0) {
        const detailTabs = []
        const detailOther = []
        for (const section of detailSections) {
          const cat = categoryOfTitle(section.title, lookup)
          if (cat !== '') {
            let bucket = detailTabs.find((tab) => tab.key === cat)
            if (!bucket) {
              bucket = { key: cat, label: categoryName(cat, t, list), sections: [], count: 0 }
              detailTabs.push(bucket)
            }
            bucket.sections.push(section)
            bucket.count += countBlocks(section.blocks)
          } else if (section.blocks.length > 0) {
            detailOther.push(section)
          }
        }
        if (detailTabs.length > 0) {
          const rebuilt = list
            .filter((cat) => detailTabs.some((tab) => tab.key === cat.key))
            .map((cat) => detailTabs.find((tab) => tab.key === cat.key))
          if (detailOther.length > 0) rebuilt.push({ key: 'other', label: t('other'), sections: detailOther, count: detailOther.reduce((n, s) => n + countBlocks(s.blocks), 0) })
          return {
            summary,
            tabs: rebuilt,
            highlights: sectionItems(recognised.highlights),
            progress: progressBuckets(recognised.progress),
            risks: sectionItems(recognised.risks),
            detail,
            detailFold,
            detailSections,
          }
        }
      }

      return {
        summary,
        tabs,
        highlights: sectionItems(recognised.highlights),
        progress: progressBuckets(recognised.progress),
        risks: sectionItems(recognised.risks),
        detail,
        detailFold,
        detailSections,
      }
    }

    /**
     * Inside the fold, level-3 headings open a group and level-2 headings are
     * the category sections the detail tabs already render. Keep the flat
     * block list but mark where each `###` group starts so tabGroups can pick
     * it up unchanged.
     */
    function mergeDetailSections(blocks) {
      const sections = []
      let current = { title: '', blocks: [] }
      for (const block of blocks) {
        if (block.kind === 'heading' && block.level === 2) {
          if (current.title.length > 0 || current.blocks.length > 0) sections.push(current)
          current = { title: block.text, blocks: [] }
          continue
        }
        current.blocks.push(block)
      }
      if (current.title.length > 0 || current.blocks.length > 0) sections.push(current)
      return sections
    }

    function splitDetailSections(blocks) {
      return mergeDetailSections(blocks)
    }

    /**
     * Split one category tab into the `###` groups the report generator writes
     * (完成 / 进行中 / 待开始 / 在做 / 备注). Content before the first heading —
     * or inside a category with no `###` at all — stays as loose prose instead
     * of being forced into a group card.
     */
    function tabGroups(tab) {
      const groups = []
      const loose = []
      let current = null
      for (const section of tab.sections) {
        if (tab.key === 'other' && typeof section.title === 'string' && section.title.trim().length > 0) {
          current = { title: section.title.trim(), blocks: [] }
          groups.push(current)
        }
        for (const block of section.blocks) {
          if (block.kind === 'heading') {
            current = { title: block.text.trim(), blocks: [] }
            groups.push(current)
            continue
          }
          if (current === null) loose.push(block)
          else current.blocks.push(block)
        }
      }
      return { groups: groups.filter((group) => group.blocks.length > 0), loose }
    }

    function groupTone(title) {
      const s = String(title ?? '').trim().toLowerCase()
      if (/^(完成|done|completed)/.test(s)) return 'done'
      if (/^(进行中|doing|in progress)/.test(s)) return 'doing'
      if (/^(待开始|待办|todo|pending|to do)/.test(s)) return 'todo'
      if (/^(在做|active|working)/.test(s)) return 'active'
      if (/^(备注|note)/.test(s)) return 'note'
      return 'neutral'
    }

    const GROUP_ICON = { done: 'checkCircle', doing: 'circle', todo: 'dashedCircle', active: 'playCircle', note: 'note', neutral: 'dot' }

    // ---------------------------------------------------------------- heatmap ---

    function parseDayKey(key) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ''))
      if (!m) return null
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
      if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null
      return d
    }

    /** Monday of the week a day belongs to. */
    function mondayOf(key) {
      const d = parseDayKey(key) ?? new Date()
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
      return dateKey(d.getTime())
    }

    function heatActivity(row) {
      const stats = row?.stats ?? {}
      const num = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
      const sessions = num(stats.sessions)
      const commits = num(stats.commits)
      return { sessions, commits, score: sessions + commits }
    }

    function heatLevel(score) {
      if (score <= 0) return 0
      if (score <= 2) return 1
      if (score <= 5) return 2
      if (score <= 9) return 3
      return 4
    }

    /** Whole days between two local calendar dates, immune to DST shifts. */
    function heatDaysBetween(fromKey, toKey) {
      const from = parseDayKey(fromKey)
      const to = parseDayKey(toKey)
      if (!from || !to) return 0
      return Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86400000)
    }

    /**
     * Days inside one visible grid only. `start` and `end` are inclusive
     * calendar keys; a day with a report counts as recorded, and the longest
     * streak runs over those days across month and year boundaries.
     */
    function buildHeatModel(reports, start, end) {
      const rowsByDate = new Map()
      for (const row of Array.isArray(reports) ? reports : []) {
        if (row && typeof row.date === 'string' && parseDayKey(row.date) !== null && row.date >= start && row.date <= end) rowsByDate.set(row.date, row)
      }
      let recorded = 0
      let best = 0
      let run = 0
      let previous = ''
      for (const key of [...rowsByDate.keys()].sort()) {
        recorded += 1
        run = previous && addDays(previous, 1) === key ? run + 1 : 1
        if (run > best) best = run
        previous = key
      }
      return { rowsByDate, recorded, best }
    }

    /**
     * The grid: Monday-aligned columns around one natural year. 53 columns
     * hold an ordinary year; only a leap year that begins on a Sunday needs
     * one more so that 12-31 is not dropped from the grid. Days before 01-01
     * and after 12-31 are rendered as empty placeholders. `year` is the year
     * to display — the ‹ › switcher in the heat head may show a year other
     * than the selected day's. Days after `today` are capped, so a past year
     * ends at 12-31 while the current year ends at today.
     */
    function heatWideSpec(year, today) {
      const jan1 = `${year}-01-01`
      const dec31 = `${year}-12-31`
      const start = mondayOf(jan1)
      const lead = heatDaysBetween(start, jan1)
      const days = heatDaysBetween(jan1, `${Number(year) + 1}-01-01`)
      const weeks = Math.max(53, Math.ceil((lead + days) / 7))
      return { start, weeks, year, end: dec31 < today ? dec31 : today }
    }

    function heatCells(heat, spec, today) {
      const cells = []
      for (let i = 0; i < spec.weeks * 7; i += 1) {
        const key = addDays(spec.start, i)
        const future = key > today
        const outOfYear = spec.year.length > 0 && key.slice(0, 4) !== spec.year
        const row = future || outOfYear ? undefined : heat.rowsByDate.get(key)
        const activity = row ? heatActivity(row) : { sessions: 0, commits: 0, score: 0 }
        cells.push({
          key, future, outOfYear, row,
          level: heatLevel(activity.score),
          sessions: activity.sessions,
          commits: activity.commits,
        })
      }
      return cells
    }

    /**
     * Zero-based week column holding the first of July: the narrow layout
     * splits the natural year there into two stacked bands (Jan..Jun above,
     * Jul..Dec below) so every month stays readable in a small container.
     */
    function heatSplitColumn(spec) {
      const column = Math.floor(heatDaysBetween(spec.start, `${spec.year}-07-01`) / 7)
      return Math.max(1, Math.min(spec.weeks - 1, column))
    }

    /**
     * Month labels for one Monday-start week band of the natural year. A label
     * starts in the column that holds its month's first day and spans through
     * the columns up to the next label (or the end of the band), so its text
     * always has room and is never clipped to a single week column.
     * `fromCol`/`toCol` are zero-based column offsets into the whole grid.
     */
    function heatMonths(startKey, weeks, months, year, fromCol, toCol) {
      const first = Math.max(0, typeof fromCol === 'number' ? fromCol : 0)
      const last = Math.min(weeks, typeof toCol === 'number' ? toCol : weeks)
      const labels = []
      for (let col = first; col < last; col += 1) {
        for (let r = 0; r < 7; r += 1) {
          const key = addDays(startKey, col * 7 + r)
          if (year.length > 0 && key.slice(0, 4) !== year) continue
          const d = parseDayKey(key)
          if (!d || d.getDate() !== 1) continue
          labels.push({ col, text: months[d.getMonth()] ?? String(d.getMonth() + 1) })
        }
      }
      return labels.map((label, index) => ({
        col: label.col - first + 1,
        text: label.text,
        // The exclusive right edge, in the 1-based column space of the band.
        span: Math.max(1, (index + 1 < labels.length ? labels[index + 1].col : last) - label.col),
      }))
    }

    // ------------------------------------------------------------ category chips ---

    function CategoryChips(props) {
      const t = props.t
      const value = Array.isArray(props.value) ? props.value : []
      const list = categoryList(props.categories)
      return h('div', { role: 'group', 'aria-label': props.label ?? t('categoryPick'), title: props.title ?? t('categoryHint'), className: 'dsh-dr-chips' }, list.map((cat) => {
        const key = cat.key
        const active = value.includes(key)
        return h('button', {
          key, type: 'button', className: 'dsh-dr-chip' + (active ? ' is-on' : ''),
          'aria-pressed': active, disabled: props.busy === true,
          onClick: () => props.onToggle(key),
        }, [
          h('span', { key: 'd', className: 'dsh-dr-dot', style: { background: categoryColor(key, list) } }),
          h('span', { key: 'l' }, categoryName(key, t, list)),
        ])
      }))
    }

    // ------------------------------------------------------------------ style ---

    const PANEL_CSS = `
.dsh-dr-root, .dsh-dr-page {
  --drj-font: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif);
  --drj-mono: var(--dsw-font-mono, ui-monospace, "SF Mono", Menlo, Consolas, monospace);
  --drj-page: #f5f6f9;
  --drj-card: #ffffff;
  --drj-border: #e5e8ee;
  --drj-border-strong: #d5dae3;
  --drj-hairline: #eceef2;
  --drj-text: #0f1115;
  --drj-second: #667085;
  --drj-tertiary: #8a93a3;
  --drj-tile: #f3f5f8;
  --drj-tag: #f1f3f6;
  --drj-code-bg: #ffffff;
  --drj-primary: #2563eb;
  --drj-primary-hover: #1d4ed8;
  --drj-accent-ink: #2563eb;
  --drj-accent-border: rgba(37, 99, 235, .28);
  --drj-blue-soft: #eaf1ff;
  --drj-blue-soft-border: rgba(37, 99, 235, .22);
  --drj-work: #2563eb;
  --drj-work-ink: #1e46a3;
  --drj-study: #b45309;
  --drj-study-ink: #92400e;
  --drj-research: #7c3aed;
  --drj-research-ink: #5b2bb0;
  --drj-pal1: #0d9488;
  --drj-pal1-ink: #0f766e;
  --drj-pal2: #e11d48;
  --drj-pal2-ink: #be123c;
  --drj-pal3: #16a34a;
  --drj-pal3-ink: #15803d;
  --drj-pal4: #0891b2;
  --drj-pal4-ink: #0e7490;
  --drj-pal5: #db2777;
  --drj-pal5-ink: #be185d;
  --drj-stat1: #2563eb;
  --drj-stat2: #7c3aed;
  --drj-stat3: #0f766e;
  --drj-stat4: #b45309;
  --drj-danger: #b42318;
  --drj-danger-solid: #d92d20;
  --drj-danger-solid-hover: #b42318;
  --drj-danger-soft: #fef3f2;
  --drj-danger-border: #fecdca;
  --drj-ok-soft: #e6f4f1;
  --drj-ok-ink: #0f766e;
  --drj-off-soft: #eef0f3;
  --drj-off-ink: #667085;
  --drj-bad-soft: #fef3f2;
  --drj-bad-ink: #b42318;
  --drj-seg: #eceff3;
  --drj-seg-active: #ffffff;
  --drj-seg-border: #e2e6ec;
  --drj-hm0: #e9edf3;
  --drj-hm1: #c7d9fb;
  --drj-hm2: #8fb4f5;
  --drj-hm3: #4f86ee;
  --drj-hm4: #2563eb;
  --drj-hm-rec: #5f84c7;
  --drj-hm-rec0: #dbe6f8;
  --drj-hm-future: #eef1f6;
  --drj-shadow: 0 1px 2px rgba(16, 24, 40, .04), 0 8px 24px -18px rgba(16, 24, 40, .18);
  --drj-sheet-shadow: 0 -16px 48px rgba(15, 23, 42, .22);
  --drj-toast-bg: #0f172a;
  --drj-toast-ink: #ffffff;
  --drj-scrim: rgba(15, 23, 42, .42);
}
[data-ds-dark-theme] .dsh-dr-root, [data-ds-dark-theme] .dsh-dr-page,
body.dark .dsh-dr-root, body.dark .dsh-dr-page,
html.dark .dsh-dr-root, html.dark .dsh-dr-page,
[data-theme="dark"] .dsh-dr-root, [data-theme="dark"] .dsh-dr-page,
.dsh-dr-root[data-ds-dark-theme] {
  --drj-page: #15171a;
  --drj-card: #1d2024;
  --drj-border: rgba(255, 255, 255, .08);
  --drj-border-strong: rgba(255, 255, 255, .16);
  --drj-hairline: rgba(255, 255, 255, .07);
  --drj-text: #f2f4f7;
  --drj-second: #9aa3af;
  --drj-tertiary: #7c8594;
  --drj-tile: #252a30;
  --drj-tag: #2a2f36;
  --drj-code-bg: #2b3037;
  --drj-primary: #2563eb;
  --drj-primary-hover: #1d4ed8;
  --drj-accent-ink: #7aa7ff;
  --drj-accent-border: rgba(122, 167, 255, .35);
  --drj-blue-soft: rgba(59, 130, 246, .18);
  --drj-blue-soft-border: rgba(122, 167, 255, .28);
  --drj-work: #5b8df5;
  --drj-work-ink: #8ab0ff;
  --drj-study: #f59e0b;
  --drj-study-ink: #fbbf5a;
  --drj-research: #a78bfa;
  --drj-research-ink: #c4b0ff;
  --drj-pal1: #2dd4bf;
  --drj-pal1-ink: #5eead4;
  --drj-pal2: #fb7185;
  --drj-pal2-ink: #fda4af;
  --drj-pal3: #4ade80;
  --drj-pal3-ink: #86efac;
  --drj-pal4: #22d3ee;
  --drj-pal4-ink: #67e8f9;
  --drj-pal5: #f472b6;
  --drj-pal5-ink: #f9a8d4;
  --drj-stat1: #6ea2ff;
  --drj-stat2: #b095ff;
  --drj-stat3: #2dd4bf;
  --drj-stat4: #f5a524;
  --drj-danger: #fda29b;
  --drj-danger-solid: #e5484d;
  --drj-danger-solid-hover: #c93a3f;
  --drj-danger-soft: rgba(229, 72, 77, .12);
  --drj-danger-border: rgba(253, 162, 155, .25);
  --drj-ok-soft: rgba(45, 212, 191, .14);
  --drj-ok-ink: #5eead4;
  --drj-off-soft: #2a2f36;
  --drj-off-ink: #9aa3af;
  --drj-bad-soft: rgba(229, 72, 77, .14);
  --drj-bad-ink: #fda29b;
  --drj-seg: #101215;
  --drj-seg-active: #2a2e34;
  --drj-seg-border: rgba(255, 255, 255, .08);
  --drj-hm0: #262b32;
  --drj-hm1: #1f3a66;
  --drj-hm2: #2457b3;
  --drj-hm3: #3b82f6;
  --drj-hm4: #93c5fd;
  --drj-hm-rec: #7a9ac9;
  --drj-hm-rec0: #2e3b50;
  --drj-hm-future: #1b1e22;
  --drj-shadow: 0 1px 2px rgba(0, 0, 0, .25), 0 12px 30px -22px rgba(0, 0, 0, .6);
  --drj-sheet-shadow: 0 -16px 48px rgba(0, 0, 0, .5);
  --drj-toast-bg: #f4f5f6;
  --drj-toast-ink: #15171a;
  --drj-scrim: rgba(0, 0, 0, .55);
}

/* ------------------------------------------------------------------ shell --- */
.dsh-dr-root, .dsh-dr-root *, .dsh-dr-page, .dsh-dr-page * { box-sizing: border-box; }
.dsh-dr-root {
  container-type: inline-size;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--drj-page);
  color: var(--drj-text);
  font-family: var(--drj-font);
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  -webkit-font-smoothing: antialiased;
}
.dsh-dr-root button, .dsh-dr-page button { font-family: inherit; -webkit-tap-highlight-color: transparent; }
.dsh-dr-root button:focus-visible, .dsh-dr-root select:focus-visible, .dsh-dr-root input:focus-visible,
.dsh-dr-root textarea:focus-visible, .dsh-dr-page button:focus-visible, .dsh-dr-page select:focus-visible {
  outline: 2px solid var(--drj-primary);
  outline-offset: 2px;
}
.dsh-dr-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--drj-page);
  color: var(--drj-text);
  font-family: var(--drj-font);
  font-size: 13px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.dsh-dr-pageheader { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex: none; padding: 14px 24px 2px; }
.dsh-dr-pageheading { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dsh-dr-pagetitle { font-size: 15px; font-weight: 700; color: var(--drj-text); }
.dsh-dr-pagesubtitle { font-size: 12px; color: var(--drj-second); }
.dsh-dr-pagebody { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; min-width: 0; }
.dsh-dr-pagebody > .dsh-dr-root { flex: 1 1 auto; }
.dsh-dr-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; scrollbar-width: thin; scrollbar-color: var(--drj-border-strong) transparent; }
.dsh-dr-body::-webkit-scrollbar { width: 8px; }
.dsh-dr-body::-webkit-scrollbar-thumb { background: var(--drj-border-strong); border-radius: 8px; }

/* ------------------------------------------------------------------ topbar --- */
.dsh-dr-top {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  column-gap: 8px;
  flex: none;
  padding: 11px 16px 10px;
  min-width: 0;
}
.dsh-dr-brand { grid-column: 1; display: flex; align-items: center; gap: 8px; min-width: 0; }
.dsh-dr-brandmark {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 26px; height: 26px; border-radius: 8px;
  background: #2563eb; color: #ffffff; font-size: 13px; font-weight: 700; line-height: 1;
}
.dsh-dr-brandtitle { font-size: 15px; font-weight: 700; letter-spacing: .01em; color: var(--drj-text); white-space: nowrap; }
.dsh-dr-seg { grid-column: 2; display: inline-flex; align-items: center; gap: 2px; padding: 3px; border-radius: 11px; background: var(--drj-seg); }
.dsh-dr-segbtn {
  appearance: none; border: 1px solid transparent; background: transparent; cursor: pointer;
  padding: 5px 14px; border-radius: 8px; font-size: 13px; font-weight: 500; line-height: 1.45;
  color: var(--drj-second); white-space: nowrap;
}
.dsh-dr-segbtn.is-on {
  background: var(--drj-seg-active); color: var(--drj-text); font-weight: 600;
  box-shadow: 0 1px 2px rgba(16, 24, 40, .10), 0 0 0 1px var(--drj-seg-border);
}
.dsh-dr-segbtn:disabled { opacity: .5; cursor: default; }
.dsh-dr-topright { grid-column: 3; display: flex; justify-content: flex-end; align-items: center; min-width: 0; }
.dsh-dr-iconbtn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; padding: 0; flex: none; border: 0; border-radius: 9px;
  background: transparent; color: var(--drj-second); cursor: pointer;
}
.dsh-dr-iconbtn:hover:not(:disabled) { background: var(--drj-tile); color: var(--drj-text); }
.dsh-dr-iconbtn:disabled { opacity: .4; cursor: default; }

/* ----------------------------------------------------------------- content --- */
.dsh-dr-content { width: 100%; max-width: 860px; margin: 0 auto; padding: 6px 16px 36px; min-width: 0; }
.dsh-dr-card {
  background: var(--drj-card);
  border: 1px solid var(--drj-border);
  border-radius: 16px;
  box-shadow: var(--drj-shadow);
  min-width: 0;
}
.dsh-dr-banner {
  display: flex; align-items: center; gap: 8px; margin-bottom: 10px;
  padding: 9px 10px 9px 12px; border-radius: 12px;
  background: var(--drj-danger-soft); border: 1px solid var(--drj-danger-border); color: var(--drj-bad-ink);
  font-size: 12.5px;
}
.dsh-dr-bannertext { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.dsh-dr-linkbtn {
  appearance: none; border: 0; background: transparent; padding: 2px 2px; cursor: pointer;
  color: var(--drj-accent-ink); font-size: 12.5px; font-weight: 500; white-space: nowrap; border-radius: 6px;
}
.dsh-dr-linkbtn:hover:not(:disabled) { text-decoration: underline; }
.dsh-dr-linkbtn:disabled { opacity: .45; cursor: default; }
.dsh-dr-danger { color: var(--drj-danger); font-size: 12.5px; }
.dsh-dr-primary {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  min-height: 38px; padding: 0 15px; border: 1px solid transparent; border-radius: 10px;
  background: var(--drj-primary); color: #ffffff; cursor: pointer;
  font-size: 13px; font-weight: 600; line-height: 1.2; white-space: nowrap;
  box-shadow: 0 1px 2px rgba(37, 99, 235, .28);
}
.dsh-dr-primary:hover:not(:disabled) { background: var(--drj-primary-hover); }
.dsh-dr-primary:disabled { opacity: .5; cursor: default; box-shadow: none; }
.dsh-dr-ghost, .dsh-dr-btn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  min-height: 34px; padding: 0 12px; border: 1px solid var(--drj-border); border-radius: 10px;
  background: var(--drj-card); color: var(--drj-text); cursor: pointer;
  font-size: 12.5px; font-weight: 500; line-height: 1.2; white-space: nowrap;
}
.dsh-dr-ghost:hover:not(:disabled), .dsh-dr-btn:hover:not(:disabled) { border-color: var(--drj-border-strong); background: var(--drj-tile); }
.dsh-dr-ghost:disabled, .dsh-dr-btn:disabled { opacity: .45; cursor: default; }
.dsh-dr-pillbtn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  min-height: 32px; padding: 0 13px; flex: none; border: 1px solid var(--drj-border); border-radius: 12px;
  background: var(--drj-card); color: var(--drj-text); cursor: pointer;
  font-size: 12.5px; font-weight: 600; line-height: 1.2; white-space: nowrap;
}
.dsh-dr-pillbtn:hover:not(:disabled) { border-color: var(--drj-border-strong); background: var(--drj-tile); }
.dsh-dr-pillbtn:disabled { opacity: .45; cursor: default; }
.dsh-dr-addbtn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  min-height: 32px; padding: 0 12px; flex: none; border: 1px solid var(--drj-accent-border); border-radius: 999px;
  background: var(--drj-card); color: var(--drj-accent-ink); cursor: pointer;
  font-size: 12px; font-weight: 600; line-height: 1.2; white-space: nowrap;
}
.dsh-dr-addbtn:hover:not(:disabled) { background: var(--drj-blue-soft); }
.dsh-dr-addbtn:disabled { opacity: .45; cursor: default; }
.dsh-dr-buildbtn { min-height: 36px; padding: 0 12px; border-radius: 10px; gap: 5px; font-size: 12.5px; }
.dsh-dr-buildbtn:hover:not(:disabled) { background: var(--drj-blue-soft); }
.dsh-dr-buildbtn:disabled { opacity: .45; cursor: default; }
/* .dsh-dr-addbtn carries a 9px bottom margin for the list/tabs "+" buttons;
   the build button shares that class but sits centred in the action row. */
.dsh-dr-actions .dsh-dr-buildbtn { margin-bottom: 0; }
.dsh-dr-danger-solid {
  appearance: none; display: inline-flex; align-items: center; justify-content: center;
  min-height: 32px; padding: 0 12px; border: 1px solid transparent; border-radius: 9px;
  background: var(--drj-danger-solid); color: #ffffff; cursor: pointer;
  font-size: 12.5px; font-weight: 600; white-space: nowrap;
}
.dsh-dr-danger-solid:hover:not(:disabled) { background: var(--drj-danger-solid-hover); }
.dsh-dr-danger-solid:disabled { opacity: .5; cursor: default; }

/* ------------------------------------------------------------------- heat --- */
.dsh-dr-heatcard { padding: 15px 16px 14px; }
.dsh-dr-heathead { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.dsh-dr-heattitle { display: inline-flex; align-items: center; gap: 7px; margin: 0; font-size: 14px; font-weight: 600; color: var(--drj-text); }
.dsh-dr-heattitle svg { color: var(--drj-second); }
.dsh-dr-heatyearswitch { display: inline-flex; align-items: center; gap: 2px; }
.dsh-dr-heatyearbtn { width: 24px; height: 24px; border-radius: 7px; }
.dsh-dr-heatyearbtn svg { display: block; }
.dsh-dr-heatmeta { font-size: 11.5px; color: var(--drj-second); white-space: nowrap; }
.dsh-dr-heatsum { margin: 5px 0 10px; font-size: 12.5px; color: var(--drj-second); }
.dsh-dr-heatsum b { color: var(--drj-text); font-weight: 600; }
.dsh-dr-heat-narrow { display: block; }
.dsh-dr-heat-wide { display: none; }
.dsh-dr-only-wide { display: none; }
.dsh-dr-only-narrow { display: inline; }
.dsh-dr-heatbands { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.dsh-dr-heatband { display: flex; flex-direction: column; min-width: 0; }
.dsh-dr-heatmonths { display: grid; column-gap: 2px; height: 17px; margin-left: 23px; }
.dsh-dr-heatmonth { font-size: 10.5px; line-height: 17px; color: var(--drj-second); white-space: nowrap; }
.dsh-dr-heatbody { display: flex; align-items: stretch; gap: 4px; }
.dsh-dr-heatdays { display: grid; grid-template-rows: repeat(7, 1fr); gap: 2px; width: 18px; flex: none; padding: 0; }
.dsh-dr-heatday { display: flex; align-items: center; justify-content: flex-end; padding-right: 3px; font-size: 9.5px; color: var(--drj-tertiary); white-space: nowrap; }
.dsh-dr-heatgrid { display: grid; grid-auto-flow: column; grid-template-rows: repeat(7, auto); gap: 2px; flex: 1 1 auto; min-width: 0; }
.dsh-dr-hm { display: block; width: 100%; aspect-ratio: 1 / 1; padding: 0; border: 0; border-radius: 2.5px; background: var(--drj-hm0); font: inherit; color: inherit; appearance: none; }
.dsh-dr-hm:is(button) { cursor: pointer; }
.dsh-dr-hm:is(button):hover { filter: brightness(1.12); }
.dsh-dr-hm[data-level="1"] { background: var(--drj-hm1); }
.dsh-dr-hm[data-level="2"] { background: var(--drj-hm2); }
.dsh-dr-hm[data-level="3"] { background: var(--drj-hm3); }
.dsh-dr-hm[data-level="4"] { background: var(--drj-hm4); }
.dsh-dr-hm.is-future { background: transparent; box-shadow: inset 0 0 0 1px var(--drj-hm-future); cursor: default; }
.dsh-dr-hm.is-outyear { background: transparent; box-shadow: none; cursor: default; }
.dsh-dr-hm:disabled { cursor: default; }
.dsh-dr-hm.is-recorded { background-color: var(--drj-hm-rec0); box-shadow: inset 0 0 0 1.5px var(--drj-hm-rec); }
.dsh-dr-hm.is-today { box-shadow: 0 0 0 1.5px var(--drj-card), 0 0 0 3px var(--drj-primary); }
.dsh-dr-hm.is-selected { box-shadow: 0 0 0 1.5px var(--drj-card), 0 0 0 3px var(--drj-primary); }
.dsh-dr-hm.is-recorded.is-today, .dsh-dr-hm.is-recorded.is-selected { box-shadow: inset 0 0 0 1.5px var(--drj-hm-rec), 0 0 0 1.5px var(--drj-card), 0 0 0 3px var(--drj-primary); }
.dsh-dr-heatfoot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 9px; font-size: 11px; color: var(--drj-second); }
.dsh-dr-heatfootnote { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-dr-heatlegend { display: inline-flex; align-items: center; gap: 3px; flex: none; font-size: 10.5px; color: var(--drj-second); }
.dsh-dr-heatlegend span { margin: 0 2px; }
.dsh-dr-heatkey { display: inline-block; width: 9px; height: 9px; border-radius: 2px; background: var(--drj-hm0); }
.dsh-dr-heatkey[data-level="1"] { background: var(--drj-hm1); }
.dsh-dr-heatkey[data-level="2"] { background: var(--drj-hm2); }
.dsh-dr-heatkey[data-level="3"] { background: var(--drj-hm3); }
.dsh-dr-heatkey[data-level="4"] { background: var(--drj-hm4); }

/* ------------------------------------------------------------------ read --- */
.dsh-dr-read { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.dsh-dr-readgrid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-items: start; min-width: 0; }
.dsh-dr-overview { padding: 15px 16px 17px; }
.dsh-dr-daymeta { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 4px; font-size: 11.5px; color: var(--drj-second); }
.dsh-dr-datehead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; }
.dsh-dr-datelead { display: flex; align-items: center; gap: 2px; min-width: 0; }
.dsh-dr-daytitle { margin: 0 2px; font-size: 28px; font-weight: 700; line-height: 1.2; letter-spacing: -.02em; color: var(--drj-text); white-space: nowrap; }
.dsh-dr-weekday { font-size: 13px; color: var(--drj-second); white-space: nowrap; }
.dsh-dr-datelead .dsh-dr-iconbtn { width: 32px; height: 32px; }
.dsh-dr-datetools { display: flex; align-items: center; gap: 4px; flex: none; }
.dsh-dr-todaybtn {
  appearance: none; border: 0; background: transparent; cursor: pointer; padding: 4px 6px; border-radius: 8px;
  font-size: 12.5px; font-weight: 500; color: var(--drj-text); white-space: nowrap;
}
.dsh-dr-todaybtn:hover:not(:disabled) { background: var(--drj-tile); }
.dsh-dr-todaybtn:disabled { opacity: .35; cursor: default; }
.dsh-dr-dateselect {
  position: relative; display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; flex: none; border-radius: 8px; color: var(--drj-second); cursor: pointer;
}
.dsh-dr-dateselect:hover { background: var(--drj-tile); color: var(--drj-text); }
.dsh-dr-dateselect:focus-within { outline: 2px solid var(--drj-primary); outline-offset: 2px; }
.dsh-dr-datein { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.dsh-dr-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
.dsh-dr-stat { display: flex; flex-direction: column; gap: 1px; padding: 9px 11px 8px; border-radius: 11px; background: var(--drj-tile); min-width: 0; }
.dsh-dr-statv { font-size: 21px; font-weight: 700; line-height: 1.25; letter-spacing: -.01em; }
.dsh-dr-statl { font-size: 11.5px; color: var(--drj-second); }
.dsh-dr-stat-blue .dsh-dr-statv { color: var(--drj-stat1); }
.dsh-dr-stat-purple .dsh-dr-statv { color: var(--drj-stat2); }
.dsh-dr-stat-teal .dsh-dr-statv { color: var(--drj-stat3); }
.dsh-dr-stat-amber .dsh-dr-statv { color: var(--drj-stat4); }
.dsh-dr-actions { position: relative; display: flex; flex-wrap: nowrap; align-items: center; justify-content: flex-end; gap: 2px 4px; margin-top: 12px; }
.dsh-dr-exportbtn { min-height: 36px; padding: 0 14px; margin-right: 2px; }
.dsh-dr-action {
  appearance: none; border: 0; background: transparent; cursor: pointer; min-height: 32px; padding: 0 8px;
  border-radius: 9px; color: var(--drj-text); font-size: 12.5px; font-weight: 500; white-space: nowrap;
}
.dsh-dr-action:hover:not(:disabled) { background: var(--drj-tile); }
.dsh-dr-action:disabled { opacity: .4; cursor: default; }
.dsh-dr-actionmain { font-weight: 600; }
.dsh-dr-actionnote { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 2px 6px; margin-top: 2px; font-size: 11.5px; line-height: 1.5; color: var(--drj-secondary, var(--drj-second)); }
.dsh-dr-menu {
  position: absolute; right: 0; top: calc(100% + 4px); z-index: 30; min-width: 148px; padding: 5px;
  border-radius: 12px; background: var(--drj-card); border: 1px solid var(--drj-border);
  box-shadow: 0 10px 30px -8px rgba(16, 24, 40, .25); display: flex; flex-direction: column; gap: 1px;
}
.dsh-dr-menuitem {
  appearance: none; display: flex; align-items: center; gap: 6px; width: 100%; text-align: left;
  padding: 7px 9px; border: 0; border-radius: 8px; background: transparent; color: var(--drj-text);
  font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.dsh-dr-menuitem:hover, .dsh-dr-menuitem[aria-checked="true"] { background: var(--drj-tile); }
.dsh-dr-menuitem:disabled { opacity: .45; cursor: default; }
/* 0.6.2: the export menu's range group (today / all / custom + date inputs).
   Matches the menu's card background, radius and spacing; the date inputs are
   flex items so the two boxes and the dash stay on one row and never overflow
   the 132px narrow menu. */
.dsh-dr-menu-range {
  display: flex; flex-direction: column; gap: 1px; margin-top: 4px; padding-top: 4px;
  border-top: 1px solid var(--drj-hairline); min-width: 0;
}
.dsh-dr-menu-range-label {
  padding: 3px 9px 2px; font-size: 11px; font-weight: 600; letter-spacing: .02em;
  color: var(--drj-tertiary); white-space: nowrap;
}
.dsh-dr-menu-range-inputs {
  display: flex; align-items: center; gap: 4px; padding: 2px 6px 4px; min-width: 0;
}
.dsh-dr-menu-range-inputs input[type="date"] {
  appearance: none; flex: 1 1 0; min-width: 0; max-width: 100%;
  padding: 4px 5px; border: 1px solid var(--drj-border); border-radius: 7px;
  background: var(--drj-card); color: var(--drj-text);
  font-family: inherit; font-size: 11.5px; line-height: 1.4;
}
.dsh-dr-menu-range-inputs input[type="date"]:focus-visible { outline: 2px solid var(--drj-accent, var(--drj-primary)); outline-offset: 1px; }
.dsh-dr-menu-range-dash { flex: none; color: var(--drj-tertiary); font-size: 12px; line-height: 1; }
/* The confirm that finishes a table-format export. It reads as the primary
   action but stays inside the menu's width, so it never forces the 132px
   narrow menu to scroll sideways. */
.dsh-dr-menuexport {
  margin-top: 4px; min-height: 30px; justify-content: center; border-radius: 8px;
  background: var(--drj-primary); color: #ffffff; font-weight: 600;
}
.dsh-dr-menuexport:hover:not(:disabled) { background: var(--drj-primary-hover); }
.dsh-dr-scrim { position: absolute; inset: 0; z-index: 20; background: transparent; }
.dsh-dr-summarysection { margin-top: 13px; padding-top: 12px; border-top: 1px solid var(--drj-hairline); }
.dsh-dr-summarylist { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.dsh-dr-summaryrow { display: flex; align-items: flex-start; gap: 7px; min-width: 0; font-size: 12.5px; line-height: 1.55; }
.dsh-dr-summarydot { flex: none; width: 6px; height: 6px; margin-top: 6px; border-radius: 50%; }
.dsh-dr-summarybody { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 auto; }
.dsh-dr-summaryhead { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 6px; min-width: 0; }
.dsh-dr-summarylabel { font-weight: 600; white-space: nowrap; }
.dsh-dr-summarymeta { color: var(--drj-second); font-size: 11.5px; overflow-wrap: anywhere; }
.dsh-dr-summarytext { color: var(--drj-text); overflow-wrap: anywhere; }
.dsh-dr-summarytext.is-empty { color: var(--drj-second); }
.dsh-dr-summarypoints { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
.dsh-dr-summarypoint { position: relative; padding-left: 10px; color: var(--drj-text); overflow-wrap: anywhere; }
.dsh-dr-summarypoint::before { content: ""; position: absolute; left: 1px; top: .68em; width: 3px; height: 3px; border-radius: 50%; background: var(--drj-tertiary); }

/* ------------------------------------------------- 0.6.0 overview bands --- */
/* Only new class names; every colour reuses an existing token so the dark
 * theme follows for free. The bands sit between the action row and the meta
 * line of the overview card, in the same visual weight as the old summary. */
.dsh-dr-band { margin-top: 13px; padding-top: 12px; border-top: 1px solid var(--drj-hairline); }
.dsh-dr-bandbar { display: flex; align-items: center; gap: 6px; }
.dsh-dr-bandtitle { font-size: 12px; font-weight: 600; color: var(--drj-second); }
.dsh-dr-hllist { display: flex; flex-direction: column; gap: 6px; margin: 7px 0 0; padding: 0; list-style: none; }
.dsh-dr-hlli { position: relative; display: flex; align-items: baseline; gap: 7px; min-width: 0; font-size: 13px; line-height: 1.6; color: var(--drj-text); }
.dsh-dr-hlli > .dsh-dr-itemeditbtn { flex: none; margin-left: auto; }
.dsh-dr-hldot { flex: none; width: 5px; height: 5px; margin-top: .62em; border-radius: 50%; background: var(--drj-tertiary); }
.dsh-dr-hltext { min-width: 0; overflow-wrap: anywhere; }
/* A generated "nothing to distil" sentence: no dot, no pencil, quieter ink. */
.dsh-dr-placeholder { font-size: 12.5px; color: var(--drj-second); }
.dsh-dr-placeholder .dsh-dr-hltext { color: var(--drj-second); }
/* 「另有 n 条，见明细」: the band's overflow link. Right-aligned under the
   last row so it reads as a pointer, not as a sixth bullet. */
.dsh-dr-hlmore { display: flex; justify-content: flex-end; margin-top: 2px; }
.dsh-dr-hlmorebtn { font-size: 12px; }
/* 关键进展 buckets reuse the detail groups' tile + tone colours. */
.dsh-dr-progband { display: flex; flex-direction: column; gap: 8px; }
.dsh-dr-progband .dsh-dr-group { padding: 9px 12px 10px; }
.dsh-dr-progband .dsh-dr-hllist { margin-top: 6px; }
.dsh-dr-progband .dsh-dr-li { font-size: 12.5px; }
/* 风险点: the danger token family, no new colours. */
.dsh-dr-riskband { background: var(--drj-danger-soft); border: 1px solid var(--drj-danger-border); border-radius: 12px; padding: 10px 12px 11px; }
.dsh-dr-riskband .dsh-dr-bandtitle { color: var(--drj-bad-ink); }
.dsh-dr-riskband .dsh-dr-gicon { color: var(--drj-bad-ink); }
.dsh-dr-riskband .dsh-dr-hlli { color: var(--drj-text); }
.dsh-dr-riskband .dsh-dr-hldot { background: var(--drj-bad-ink); }
/* Source hint chips: visual-only (the evidence drawer is v0.7), shaped like
 * the manual badge so they read as metadata, not as buttons. */
.dsh-dr-srctag {
  flex: none; display: inline-flex; align-items: center; min-height: 18px; padding: 0 7px; border-radius: 999px;
  background: var(--drj-tile); color: var(--drj-second); font-size: 11px; font-weight: 500; white-space: nowrap;
  border: 1px solid var(--drj-hairline);
}
.dsh-dr-riskband .dsh-dr-srctag { background: var(--drj-card); }
/* 明细 fold head: always present on new reports, never folded away. */
.dsh-dr-detailhead { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-bottom: 10px; min-width: 0; }
.dsh-dr-detailfold {
  appearance: none; display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0;
  background: transparent; color: var(--drj-primary); font-size: 12.5px; font-weight: 600; cursor: pointer;
}
.dsh-dr-detailfold:hover { color: var(--drj-accent-ink); }
.dsh-dr-detailfold:disabled { opacity: .45; cursor: default; }
.dsh-dr-foldsum { font-size: 12.5px; color: var(--drj-second); min-width: 0; overflow-wrap: anywhere; }
.dsh-dr-detailhead .dsh-dr-addbtn { margin-bottom: 0; margin-left: auto; }

/* ----------------------------------------------------------------- detail --- */
.dsh-dr-detail { padding: 12px 16px 16px; }
.dsh-dr-tabsbar { display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--drj-hairline); margin-bottom: 12px; min-width: 0; }
.dsh-dr-tabs { display: flex; align-items: stretch; gap: 18px; flex: 1 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: none; border-bottom: 1px solid var(--drj-hairline); }
.dsh-dr-tabs::-webkit-scrollbar { display: none; }
.dsh-dr-tab {
  appearance: none; flex: none; display: inline-flex; align-items: baseline; gap: 4px; white-space: nowrap;
  padding: 3px 0 10px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; border-radius: 0;
  background: transparent; color: var(--drj-second); font-size: 12.5px; font-weight: 500; cursor: pointer;
}
.dsh-dr-tab:hover:not(:disabled) { color: var(--drj-text); }
.dsh-dr-tab:disabled { opacity: .45; cursor: default; }
.dsh-dr-tab.is-on { color: var(--drj-text); font-weight: 600; }
/* Category tabs pick their colour per row (inline accent = the category's
 * token), so a renamed or user-defined category underlines itself. Only the
 * neutral "other" bucket keeps a fixed rule here. */
.dsh-dr-tab.is-on[data-cat="other"] { border-bottom-color: var(--drj-second); }
.dsh-dr-tabcount { font-size: 11px; font-weight: 600; color: var(--drj-second); }
.dsh-dr-tab.is-on[data-cat="other"] .dsh-dr-tabcount { color: var(--drj-second); }
.dsh-dr-detail .dsh-dr-tabs { border-bottom: 0; margin-bottom: -1px; }
.dsh-dr-detail .dsh-dr-tabsbar { border-bottom: 1px solid var(--drj-hairline); }
.dsh-dr-addbtn { margin-bottom: 9px; }
.dsh-dr-settings .dsh-dr-addbtn { margin-bottom: 0; }
.dsh-dr-groups { display: flex; flex-direction: column; gap: 8px; }
.dsh-dr-group { padding: 10px 12px 11px; border-radius: 12px; background: var(--drj-tile); min-width: 0; }
.dsh-dr-grouphead { display: flex; align-items: center; gap: 6px; }
.dsh-dr-gicon { display: inline-flex; align-items: center; justify-content: center; width: 19px; height: 19px; border-radius: 50%; flex: none; }
.dsh-dr-tone-done .dsh-dr-gicon { background: var(--drj-ok-soft); color: var(--drj-ok-ink); }
.dsh-dr-tone-doing .dsh-dr-gicon { background: var(--drj-blue-soft); color: var(--drj-accent-ink); }
.dsh-dr-tone-todo .dsh-dr-gicon { background: transparent; color: var(--drj-tertiary); }
.dsh-dr-tone-active .dsh-dr-gicon { background: var(--drj-blue-soft); color: var(--drj-research); }
.dsh-dr-tone-note .dsh-dr-gicon { background: var(--drj-tag); color: var(--drj-second); }
.dsh-dr-tone-neutral .dsh-dr-gicon { color: var(--drj-second); }
.dsh-dr-gtitle { font-size: 13px; font-weight: 600; color: var(--drj-text); }
.dsh-dr-gcount { display: inline-flex; align-items: center; justify-content: center; min-width: 17px; height: 17px; padding: 0 5px; border-radius: 999px; background: var(--drj-tile); color: var(--drj-second); font-size: 10.5px; font-weight: 600; line-height: 1; }
.dsh-dr-tone-done .dsh-dr-gcount { background: var(--drj-ok-soft); color: var(--drj-ok-ink); }
.dsh-dr-tone-doing .dsh-dr-gcount, .dsh-dr-tone-active .dsh-dr-gcount { background: var(--drj-blue-soft); color: var(--drj-accent-ink); }
.dsh-dr-gbody { margin-top: 5px; }
.dsh-dr-cat-work .dsh-dr-summarylabel { color: var(--drj-work-ink); }
.dsh-dr-cat-study .dsh-dr-summarylabel { color: var(--drj-study-ink); }
.dsh-dr-cat-research .dsh-dr-summarylabel { color: var(--drj-research-ink); }
.dsh-dr-catempty { margin: 4px 0 2px; padding: 22px 8px; text-align: center; font-size: 12.5px; color: var(--drj-second); }
.dsh-dr-loose { margin-bottom: 8px; }

/* ------------------------------------------------------------------ prose --- */
.dsh-dr-prose { min-width: 0; overflow-wrap: anywhere; word-break: break-word; }
.dsh-dr-prose > :first-child { margin-top: 0; }
.dsh-dr-prose > :last-child { margin-bottom: 0; }
.dsh-dr-para { margin: 0 0 7px; font-size: 13px; line-height: 1.6; color: var(--drj-text); }
.dsh-dr-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.dsh-dr-list .dsh-dr-list { margin-top: 4px; padding-left: 2px; }
.dsh-dr-li { position: relative; padding-left: 14px; font-size: 13px; line-height: 1.6; color: var(--drj-text); }
.dsh-dr-li::before { content: ""; position: absolute; left: 3px; top: .68em; width: 4px; height: 4px; border-radius: 50%; background: var(--drj-tertiary); }
.dsh-dr-li > .dsh-dr-list-child > .dsh-dr-li::before { width: 3px; height: 3px; background: var(--drj-border-strong); }
.dsh-dr-olist { margin: 0 0 7px; padding-left: 19px; display: flex; flex-direction: column; gap: 3px; font-size: 13px; line-height: 1.6; color: var(--drj-text); }
.dsh-dr-olist li::marker { color: var(--drj-second); }
.dsh-dr-quote { margin: 0 0 7px; padding: 6px 10px; border-left: 2px solid var(--drj-border-strong); border-radius: 0 8px 8px 0; color: var(--drj-second); font-size: 12.5px; }
.dsh-dr-strong { font-weight: 600; color: var(--drj-text); }
.dsh-dr-code { font-family: var(--drj-mono); font-size: 11.5px; padding: 1px 5px; border-radius: 5px; background: var(--drj-code-bg); color: var(--drj-text); border: 1px solid var(--drj-hairline); white-space: nowrap; }
.dsh-dr-tablewrap { margin: 0 0 8px; max-width: 100%; overflow-x: auto; border-radius: 10px; border: 1px solid var(--drj-border); }
.dsh-dr-table { width: 100%; border-collapse: collapse; font-size: 12px; line-height: 1.5; }
.dsh-dr-table th { text-align: left; font-weight: 600; color: var(--drj-text); padding: 6px 9px; background: var(--drj-card); border-bottom: 1px solid var(--drj-border); white-space: nowrap; }
.dsh-dr-table td { padding: 5px 9px; color: var(--drj-text); border-bottom: 1px solid var(--drj-hairline); vertical-align: top; overflow-wrap: anywhere; }
.dsh-dr-table tr:last-child td { border-bottom: 0; }
.dsh-dr-tralt td { background: color-mix(in srgb, var(--drj-card) 55%, transparent); }

/* ------------------------------------------------------------- empty/loading --- */
.dsh-dr-loadcard { padding: 18px 16px 20px; }
.dsh-dr-loading { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
.dsh-dr-loadingtext { font-size: 12px; color: var(--drj-second); }
.dsh-dr-skel { height: 11px; border-radius: 6px; background: linear-gradient(90deg, var(--drj-tile) 25%, var(--drj-hairline) 37%, var(--drj-tile) 63%); background-size: 400% 100%; animation: dsh-dr-pulse 1.4s ease infinite; }
@keyframes dsh-dr-pulse { 0% { background-position: 100% 50%; } 100% { background-position: 0 50%; } }
.dsh-dr-inlineerror { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 12px; padding: 9px 11px; border-radius: 10px; background: var(--drj-danger-soft); border: 1px solid var(--drj-danger-border); color: var(--drj-bad-ink); font-size: 12.5px; }
.dsh-dr-inlinerrtext { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
.dsh-dr-empty { margin-top: 12px; }
.dsh-dr-emptytitle { margin: 0 0 5px; font-size: 14px; font-weight: 600; color: var(--drj-text); }
.dsh-dr-emptytext { margin: 0 0 3px; font-size: 12.5px; color: var(--drj-second); }
.dsh-dr-emptyactions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 11px; }
.dsh-dr-emptynote { margin: 9px 0 0; font-size: 11.5px; color: var(--drj-second); }
/* L-02: the empty block now lives inside the overview card (there is no
   separate empty card). One hairline separates it from the date head; the
   action row keeps its own top gap. */
.dsh-dr-overview-empty .dsh-dr-empty { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--drj-hairline); }
.dsh-dr-overview-empty .dsh-dr-emptyactions { margin-top: 12px; }
.dsh-dr-overview-empty .dsh-dr-emptytext { max-width: 56ch; }
.dsh-dr-footer { display: flex; flex-direction: column; gap: 2px; padding: 13px 2px 0; font-size: 11.5px; color: var(--drj-second); }

/* ---------------------------------------------------------------- settings --- */
.dsh-dr-settings { width: 100%; max-width: 680px; margin: 0 auto; min-width: 0; }
.dsh-dr-settingshead { margin-bottom: 12px; }
.dsh-dr-settingstitle { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -.01em; line-height: 1.3; color: var(--drj-text); }
.dsh-dr-settingssub { margin: 6px 0 0; font-size: 12.5px; color: var(--drj-second); line-height: 1.6; }
.dsh-dr-settings .dsh-dr-tabs { border-bottom: 1px solid var(--drj-hairline); gap: 16px; margin-bottom: 14px; }
.dsh-dr-settings .dsh-dr-tab { font-size: 13px; padding-bottom: 10px; }
.dsh-dr-pane { padding: 16px 16px 14px; }
.dsh-dr-panehead { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.dsh-dr-paneheadtext { min-width: 0; flex: 1 1 auto; }
.dsh-dr-panetitle { margin: 0; font-size: 15px; font-weight: 600; color: var(--drj-text); }
.dsh-dr-panehint { margin: 5px 0 0; font-size: 12px; line-height: 1.65; color: var(--drj-second); }
.dsh-dr-addrow { display: flex; align-items: center; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.dsh-dr-inputwrap { flex: 1 1 130px; min-width: 0; display: flex; }
.dsh-dr-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.dsh-dr-input {
  width: 100%; min-width: 0; height: 38px; padding: 0 11px; border: 1px solid var(--drj-border);
  border-radius: 11px; background: var(--drj-card); color: var(--drj-text); font-family: inherit; font-size: 12.5px;
}
.dsh-dr-input::placeholder { color: var(--drj-tertiary); }
.dsh-dr-input:focus { border-color: var(--drj-primary); outline: none; box-shadow: 0 0 0 3px var(--drj-blue-soft); }
.dsh-dr-select {
  height: 38px; padding: 0 8px; border: 1px solid var(--drj-border); border-radius: 10px; background: var(--drj-card);
  color: var(--drj-text); font-family: inherit; font-size: 12px; max-width: 100%;
}
.dsh-dr-kindrow { display: flex; align-items: center; gap: 6px; flex: none; }
.dsh-dr-kindrowlabel { font-size: 11.5px; color: var(--drj-second); white-space: nowrap; }
.dsh-dr-checkresult { display: flex; align-items: center; gap: 6px; margin: 10px 0 0; font-size: 12px; color: var(--drj-second); flex-wrap: wrap; }
.dsh-dr-checkdot { width: 6px; height: 6px; border-radius: 50%; background: var(--drj-ok-ink); flex: none; }
.dsh-dr-checkresult.is-bad .dsh-dr-checkdot { background: var(--drj-bad-ink); }
.dsh-dr-listwrap { margin-top: 4px; }
.dsh-dr-item { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 4px 10px; padding: 11px 0; border-bottom: 1px solid var(--drj-hairline); min-width: 0; }
.dsh-dr-item:last-child { border-bottom: 0; padding-bottom: 2px; }
.dsh-dr-itemmain { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
.dsh-dr-itemtitle { font-size: 13px; font-weight: 600; line-height: 1.55; color: var(--drj-text); overflow-wrap: anywhere; }
.dsh-dr-itemmeta { font-size: 11.5px; color: var(--drj-second); overflow-wrap: anywhere; max-width: 100%; }
.dsh-dr-itemside { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex: 0 0 auto; flex-wrap: wrap; padding-top: 1px; }
.dsh-dr-itemmeta .dsh-dr-tag, .dsh-dr-entrymeta { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-top: 1px; }
.dsh-dr-tag { display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border-radius: 6px; background: var(--drj-tile); color: var(--drj-second); font-size: 10.5px; font-weight: 500; white-space: nowrap; }
.dsh-dr-entrymeta .dsh-dr-tag:last-child { background: var(--drj-blue-soft); color: var(--drj-accent-ink); }
.dsh-dr-badge { display: inline-flex; align-items: center; padding: 1px 9px; border-radius: 999px; font-size: 10.5px; font-weight: 600; white-space: nowrap; background: var(--drj-tile); color: var(--drj-second); }
.dsh-dr-badge.is-ok { background: var(--drj-ok-soft); color: var(--drj-ok-ink); }
.dsh-dr-badge.is-bad { background: var(--drj-bad-soft); color: var(--drj-bad-ink); }
.dsh-dr-probe { margin-top: 2px; }
.dsh-dr-confirmrow { flex: 1 0 100%; display: flex; min-width: 0; }
.dsh-dr-confirm { flex: 1 0 100%; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding-top: 8px; border-top: 1px dashed var(--drj-border); }
.dsh-dr-confirmtext { flex: 1 1 auto; font-size: 12px; color: var(--drj-second); }
.dsh-dr-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 3px; }
.dsh-dr-chip {
  appearance: none; display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px;
  border: 1px solid var(--drj-border); background: var(--drj-card); color: var(--drj-second);
  font-size: 11px; font-weight: 500; line-height: 1.5; cursor: pointer; white-space: nowrap;
}
.dsh-dr-chip.is-on { background: var(--drj-blue-soft); border-color: var(--drj-blue-soft-border); color: var(--drj-accent-ink); font-weight: 600; }
.dsh-dr-chip:disabled { opacity: .5; cursor: default; }
.dsh-dr-dot { display: inline-block; width: 5px; height: 5px; border-radius: 50%; flex: none; }
.dsh-dr-emptyline { margin: 12px 0 2px; padding: 12px 0 4px; font-size: 12.5px; color: var(--drj-second); }
.dsh-dr-loadingline { margin: 12px 0 2px; font-size: 12px; color: var(--drj-second); }
.dsh-dr-dateband { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; margin-top: 11px; padding: 5px 8px 5px 12px; border-radius: 11px; background: var(--drj-tile); min-width: 0; }
.dsh-dr-datebandlabel { font-size: 12px; color: var(--drj-second); margin-right: 4px; white-space: nowrap; }
.dsh-dr-datebandcur { font-size: 13px; font-weight: 600; color: var(--drj-text); white-space: nowrap; padding: 0 2px; }
.dsh-dr-datebandsp { flex: 1 1 auto; min-width: 2px; }
.dsh-dr-dateband .dsh-dr-todaybtn { padding: 3px 5px; }
.dsh-dr-dateband .dsh-dr-iconbtn { width: 32px; height: 32px; }

/* ------------------------------------------------------------------ sheet --- */
.dsh-dr-sheetlayer { position: absolute; inset: 0; z-index: 40; display: flex; justify-content: center; align-items: flex-end; }
.dsh-dr-sheetscrim { position: absolute; inset: 0; background: var(--drj-scrim); }
.dsh-dr-sheet {
  position: relative; z-index: 1; display: flex; flex-direction: column; gap: 0;
  width: 100%; max-width: 560px; max-height: 94%; overflow-y: auto;
  padding: 8px 18px 16px; border-radius: 20px 20px 0 0;
  background: var(--drj-card); color: var(--drj-text); box-shadow: var(--drj-sheet-shadow);
  border-top: 1px solid var(--drj-border);
}
.dsh-dr-grip { width: 32px; height: 4px; margin: 0 auto 8px; border-radius: 999px; background: var(--drj-border-strong); flex: none; }
.dsh-dr-sheettitle { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.35; color: var(--drj-text); }
.dsh-dr-sheetsub { margin: 5px 0 0; font-size: 12px; line-height: 1.6; color: var(--drj-second); }
.dsh-dr-sheeterror { margin: 8px 0 0; padding: 7px 10px; border-radius: 9px; background: var(--drj-danger-soft); color: var(--drj-bad-ink); font-size: 12px; overflow-wrap: anywhere; }
.dsh-dr-sheetfield { display: flex; flex-direction: column; gap: 5px; margin-top: 12px; min-width: 0; }
.dsh-dr-fieldlabel { font-size: 12px; font-weight: 500; color: var(--drj-second); }
.dsh-dr-kindseg { display: flex; align-items: center; gap: 2px; padding: 3px; border-radius: 11px; background: var(--drj-seg); }
.dsh-dr-kindbtn {
  appearance: none; flex: 1 1 0; min-width: 0; padding: 6px 4px; border: 1px solid transparent; border-radius: 8px;
  background: transparent; color: var(--drj-second); font-size: 12.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.dsh-dr-kindbtn.is-on { background: var(--drj-seg-active); color: var(--drj-text); font-weight: 600; box-shadow: 0 1px 2px rgba(16, 24, 40, .10), 0 0 0 1px var(--drj-seg-border); }
.dsh-dr-kindbtn:disabled { opacity: .5; cursor: default; }
.dsh-dr-picks { display: flex; flex-wrap: wrap; gap: 6px; }
.dsh-dr-pick {
  appearance: none; display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px;
  border: 1px solid var(--drj-border); background: var(--drj-card); color: var(--drj-text);
  font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.dsh-dr-pick.is-on { background: var(--drj-blue-soft); border-color: var(--drj-blue-soft-border); color: var(--drj-accent-ink); font-weight: 600; }
.dsh-dr-pick:disabled { opacity: .5; cursor: default; }
.dsh-dr-sheetfield .dsh-dr-textarea {
  width: 100%; min-height: 86px; resize: vertical; padding: 9px 11px; border: 1px solid var(--drj-border);
  border-radius: 11px; background: var(--drj-card); color: var(--drj-text); font-family: inherit; font-size: 13px; line-height: 1.6;
}
.dsh-dr-textarea::placeholder { color: var(--drj-tertiary); }
.dsh-dr-textarea:focus { border-color: var(--drj-primary); outline: none; box-shadow: 0 0 0 3px var(--drj-blue-soft); }
.dsh-dr-sheetmeta { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-top: 5px; }
.dsh-dr-sheethint { font-size: 11.5px; color: var(--drj-second); min-width: 0; overflow-wrap: anywhere; }
.dsh-dr-sheetcount { font-size: 11px; color: var(--drj-tertiary); flex: none; font-variant-numeric: tabular-nums; }
.dsh-dr-sheetactions { display: flex; justify-content: flex-end; align-items: center; gap: 8px; margin-top: 13px; }
.dsh-dr-sheetactions .dsh-dr-primary { min-height: 36px; padding: 0 16px; }
.dsh-dr-sheetactions .dsh-dr-btn { min-height: 36px; }

/* -------------------------------------------------------- report editing --- */
.dsh-dr-summarybar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; margin-bottom: 8px; min-width: 0; }
.dsh-dr-summarybartitle { font-size: 12px; font-weight: 600; color: var(--drj-second); letter-spacing: .02em; }
.dsh-dr-manualtag { display: inline-flex; align-items: center; min-height: 20px; padding: 0 7px; border-radius: 999px; background: var(--drj-tile); color: var(--drj-second); font-size: 11px; font-weight: 500; white-space: nowrap; }
.dsh-dr-editreportbtn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  min-height: 32px; padding: 0 12px; margin-left: auto; flex: none;
  border: 1px solid var(--drj-accent-border); border-radius: 999px; background: var(--drj-card);
  color: var(--drj-accent-ink); cursor: pointer; font-size: 12px; font-weight: 600; line-height: 1.2; white-space: nowrap;
}
.dsh-dr-editreportbtn:hover:not(:disabled) { background: var(--drj-blue-soft); }
.dsh-dr-editreportbtn:disabled { opacity: .45; cursor: default; }
.dsh-dr-reportsheet { max-width: 620px; }
.dsh-dr-sheet .dsh-dr-reporttext { width: 100%; min-height: 300px; height: 46vh; max-height: 58vh; resize: vertical; font-family: var(--drj-mono, ui-monospace, "SF Mono", Menlo, monospace); font-size: 13px; line-height: 1.7; overflow: auto; }
.dsh-dr-reportactions { flex-wrap: wrap; }
.dsh-dr-reportactions .dsh-dr-ghost { min-height: 36px; }
.dsh-dr-reportreset { margin-right: auto; }
.dsh-dr-resetconfirm { display: flex; flex-direction: column; gap: 8px; margin-top: 13px; padding: 10px 11px; border-radius: 11px; background: var(--drj-tile); min-width: 0; }
.dsh-dr-resetconfirmtext { margin: 0; font-size: 12px; line-height: 1.6; color: var(--drj-text); overflow-wrap: anywhere; }
.dsh-dr-resetconfirmbtns { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }

/* ---------------------------------------------- per-item editing (0.5.3) --- */
.dsh-dr-readonlytag { display: inline-flex; align-items: center; min-height: 18px; padding: 0 6px; border-radius: 999px; background: var(--drj-tile); color: var(--drj-tertiary); font-size: 10.5px; font-weight: 500; white-space: nowrap; }
.dsh-dr-itemeditbtn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 32px; height: 32px; margin: -6px 0 -6px 2px; padding: 0; vertical-align: middle;
  border: 0; border-radius: 7px; background: transparent; color: var(--drj-tertiary); cursor: pointer;
}
.dsh-dr-itemeditbtn:hover:not(:disabled) { color: var(--drj-primary); background: var(--drj-blue-soft); }
.dsh-dr-itemeditbtn:disabled { opacity: .35; cursor: default; }
.dsh-dr-li.is-editing::before { top: 12px; }
.dsh-dr-inlineeditor { display: flex; flex-direction: column; gap: 6px; min-width: 0; margin: 3px 0 4px; }
.dsh-dr-li .dsh-dr-inlineeditor, .dsh-dr-olist .dsh-dr-inlineeditor { flex: 1 1 auto; }
.dsh-dr-inlineeditor .dsh-dr-inlineinput { width: 100%; min-height: 54px; resize: vertical; padding: 7px 9px; border: 1px solid var(--drj-border); border-radius: 9px; background: var(--drj-card); color: var(--drj-text); font-family: inherit; font-size: 13px; line-height: 1.6; }
.dsh-dr-inlineeditor .dsh-dr-sheeterror { margin: 0; }
.dsh-dr-itemeditrow { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.dsh-dr-itemeditaction { min-height: 30px; padding: 0 12px; border-radius: 9px; font-size: 12.5px; }
.dsh-dr-paraedit { display: flex; flex-direction: column; min-width: 0; }
.dsh-dr-paraedit .dsh-dr-inlineeditor { flex: 1 1 auto; }
.dsh-dr-hr { border: 0; border-top: 1px solid var(--drj-hairline); margin: 9px 0; }
.dsh-dr-detailfoot { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--drj-hairline); min-width: 0; }
.dsh-dr-detailfoot .dsh-dr-linkbtn { font-size: 12px; }
.dsh-dr-advancedit { display: inline-flex; align-items: center; gap: 4px; }
.dsh-dr-detailhint { flex: 1 1 100%; min-width: 0; font-size: 11.5px; line-height: 1.55; color: var(--drj-tertiary); overflow-wrap: anywhere; }
.dsh-dr-detailreset { flex: 1 1 100%; margin-top: 0; padding: 8px 10px; min-width: 0; }
.dsh-dr-detailreset .dsh-dr-sheeterror { margin: 0; }

/* ------------------------------------------------------------------ toast --- */
.dsh-dr-toast {
  position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 50;
  max-width: calc(100% - 32px); padding: 9px 14px; border-radius: 11px;
  background: var(--drj-toast-bg); color: var(--drj-toast-ink);
  font-size: 12.5px; font-weight: 500; line-height: 1.45; text-align: center;
  box-shadow: 0 10px 28px -8px rgba(15, 23, 42, .45); pointer-events: none;
}

/* -------------------------------------------------------------- responsive --- */
/* ------------------------------------------------------ configurable categories --- */
/* One label row: name + badge on the left, rename / remove on the right. The
 * inline rename form takes the whole row so a long name never squashes the
 * buttons. */
.dsh-dr-catrow { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding: 11px 0; border-bottom: 1px solid var(--drj-hairline); min-width: 0; }
.dsh-dr-catrow:last-child { border-bottom: 0; padding-bottom: 2px; }
.dsh-dr-catmain { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
.dsh-dr-catname { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; font-size: 13px; font-weight: 600; color: var(--drj-text); overflow-wrap: anywhere; }
.dsh-dr-catrow .dsh-dr-dot { width: 7px; height: 7px; }
.dsh-dr-catactions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex: 0 0 auto; flex-wrap: wrap; padding-top: 1px; }
.dsh-dr-catlock { font-size: 11.5px; color: var(--drj-second); white-space: nowrap; }
.dsh-dr-catedit { flex: 1 0 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.dsh-dr-catedit .dsh-dr-input { flex: 1 1 160px; min-width: 100px; height: 32px; }
.dsh-dr-addhint { font-size: 11.5px; line-height: 1.6; color: var(--drj-second); }
.dsh-dr-range { font-size: 11.5px; line-height: 1.6; color: var(--drj-second); overflow-wrap: anywhere; }
.dsh-dr-catblock { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--drj-hairline); min-width: 0; }
.dsh-dr-catsubtitle { margin: 0; font-size: 13px; font-weight: 600; color: var(--drj-text); }
.dsh-dr-catsubhint { margin: 4px 0 7px; font-size: 12px; line-height: 1.6; color: var(--drj-second); }

/* Inline entry editor: sits where the entry's row was, so nothing jumps. */
.dsh-dr-itemediting { padding-top: 9px; }
.dsh-dr-editform { flex: 1 0 100%; min-width: 0; display: flex; flex-direction: column; gap: 7px; padding: 10px 11px; border-radius: 11px; background: var(--drj-tile); }
.dsh-dr-editform .dsh-dr-textarea { width: 100%; min-height: 64px; resize: vertical; padding: 8px 10px; border: 1px solid var(--drj-border); border-radius: 10px; background: var(--drj-card); color: var(--drj-text); font-family: inherit; font-size: 13px; line-height: 1.6; }
.dsh-dr-editform .dsh-dr-textarea:focus { border-color: var(--drj-primary); outline: none; box-shadow: 0 0 0 3px var(--drj-blue-soft); }
.dsh-dr-editfields { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 12px; margin-top: 2px; min-width: 0; }
.dsh-dr-editfield { display: flex; flex-direction: column; gap: 3px; flex: 1 1 120px; min-width: 0; }
.dsh-dr-editfield .dsh-dr-select { width: 100%; height: 34px; font-size: 12.5px; }
.dsh-dr-editform .dsh-dr-formactions { margin-top: 2px; }
.dsh-dr-editform .dsh-dr-sheeterror { margin: 0; }

@container (min-width: 760px) {
  .dsh-dr-top { padding: 12px 24px 12px; }
  .dsh-dr-content { padding: 8px 24px 40px; }
  .dsh-dr-heatcard { padding: 16px 20px 15px; }
  .dsh-dr-heat-narrow { display: none; }
  .dsh-dr-heat-wide { display: block; }
  .dsh-dr-only-wide { display: inline; }
  .dsh-dr-only-narrow { display: none; }
  .dsh-dr-heatmonths { margin-left: 25px; }
  .dsh-dr-heatdays { width: 20px; }
  .dsh-dr-readgrid { grid-template-columns: 340px minmax(0, 1fr); gap: 16px; }
  .dsh-dr-readgrid.is-single { grid-template-columns: minmax(0, 1fr); }
  /* L-03: a folded report keeps only the thin fold head, so the grid also
     goes single-column — the overview takes the full width and the second
     column no longer leaves a ~400px blank strip. */
  .dsh-dr-readgrid.is-folded { grid-template-columns: minmax(0, 1fr); }
  .dsh-dr-readgrid.is-folded .dsh-dr-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .dsh-dr-read { gap: 16px; }
  .dsh-dr-overview { padding: 17px 18px 18px; }
  .dsh-dr-detail { padding: 14px 18px 18px; }
  .dsh-dr-heatgrid { gap: 3px; }
  .dsh-dr-heatmonths { column-gap: 3px; }
}
@container (max-width: 420px) {
  /* Five settings tabs at 380px: tighten the run so the last one never hides. */
  .dsh-dr-settings .dsh-dr-tabs { gap: 10px; }
  .dsh-dr-settings .dsh-dr-tab { font-size: 12.5px; }
  /* Seven settings tabs no longer fit at 300–420px: let them wrap, and keep
     the settings pane itself scrollable both ways as a fallback so no control
     is clipped (L-04). */
  .dsh-dr-settings { overflow-x: auto; overflow-y: auto; scrollbar-width: thin; overscroll-behavior: contain; }
  .dsh-dr-settings .dsh-dr-tabs { flex-wrap: wrap; row-gap: 2px; overflow-x: visible; }
  .dsh-dr-actions { flex-wrap: wrap; justify-content: flex-start; column-gap: 2px; row-gap: 2px; }
  .dsh-dr-actionnote { justify-content: flex-start; }
  .dsh-dr-buildbtn { padding: 0 9px; }
  .dsh-dr-action { padding: 0 7px; }
}
@container (max-width: 350px) {
  .dsh-dr-actions { column-gap: 0; }
  .dsh-dr-action { padding: 0 6px; }
}
@container (max-width: 330px) {
  .dsh-dr-content { padding-left: 11px; padding-right: 11px; }
  .dsh-dr-top { padding-left: 11px; padding-right: 11px; }
  .dsh-dr-overview { padding: 13px 12px 14px; }
  .dsh-dr-detail { padding: 11px 12px 14px; }
  .dsh-dr-heatcard { padding: 13px 12px 12px; }
  .dsh-dr-daytitle { font-size: 24px; }
  .dsh-dr-tabs { gap: 14px; }
  .dsh-dr-heatfootnote { display: none; }
}
@container (max-width: 290px) {
  .dsh-dr-brand { display: none; }
  .dsh-dr-exportwrap .dsh-dr-menu { left: 0; right: auto; min-width: 132px; }
  .dsh-dr-menu-range-inputs { padding: 2px 4px 4px; gap: 3px; }
  .dsh-dr-menu-range-inputs input[type="date"] { padding: 4px 3px; font-size: 11px; }
  .dsh-dr-segbtn { padding: 5px 10px; font-size: 12.5px; }
  .dsh-dr-overview { padding: 12px 10px 13px; }
  .dsh-dr-detail { padding: 10px 10px 13px; }
  .dsh-dr-heatcard { padding: 12px 10px 11px; }
  .dsh-dr-pane { padding: 13px 11px 11px; }
  .dsh-dr-settingstitle { font-size: 21px; }
  .dsh-dr-daytitle { font-size: 22px; }
  .dsh-dr-stats { gap: 6px; }
  .dsh-dr-stat { padding: 7px 9px 6px; }
  .dsh-dr-tabs { gap: 12px; }
  .dsh-dr-tab { font-size: 12px; }
  .dsh-dr-addbtn { padding: 0 9px; }
  .dsh-dr-heatdays { width: 15px; }
  .dsh-dr-heatmonths { margin-left: 19px; }
  .dsh-dr-group { padding: 9px 10px 10px; }
  .dsh-dr-panehead { display: flex; flex-wrap: wrap; align-items: flex-start; }
  .dsh-dr-paneheadtext { display: block; flex: 1 1 auto; }
  .dsh-dr-paneactions { margin-left: auto; }
  .dsh-dr-panehint { margin-top: 5px; }
}
@container (max-width: 260px) {
  .dsh-dr-heatmonth { font-size: 9.5px; }
  .dsh-dr-heatmeta { font-size: 10.5px; }
  .dsh-dr-heattitle { font-size: 12.5px; }
  .dsh-dr-daytitle { font-size: 19px; margin: 0; }
  .dsh-dr-datelead { gap: 0; }
  .dsh-dr-weekday { font-size: 11px; }
  .dsh-dr-todaybtn { padding: 4px 3px; font-size: 12px; }
  .dsh-dr-tabsbar { flex-wrap: wrap; }
  .dsh-dr-tabsbar .dsh-dr-tabs { flex-basis: 100%; }
  .dsh-dr-tabsbar .dsh-dr-addbtn { margin-left: auto; }
  .dsh-dr-detail .dsh-dr-tabsbar { border-bottom: 0; }
  .dsh-dr-detail .dsh-dr-tabs { border-bottom: 1px solid var(--drj-hairline); }
  .dsh-dr-tab { padding-left: 4px; padding-right: 4px; }
  .dsh-dr-addbtn { padding: 0 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-dr-root *, .dsh-dr-page * { animation-duration: .001ms !important; transition-duration: .001ms !important; }
}

/* ------------------------------------------------------------- finishing --- */
/* title on the left, the capsule action on the right, hint under both */
.dsh-dr-panehead { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 10px; row-gap: 3px; }
.dsh-dr-paneheadtext { display: contents; }
.dsh-dr-panetitle { grid-column: 1; grid-row: 1; }
.dsh-dr-paneactions { grid-column: 2; grid-row: 1; justify-self: end; margin-left: 0; }
.dsh-dr-panehint { grid-column: 1 / -1; grid-row: 2; margin-top: 0; }
.dsh-dr-paneactions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 6px; flex: none; margin-left: auto; max-width: 100%; }
.dsh-dr-exportwrap { position: relative; display: inline-flex; align-items: stretch; }
.dsh-dr-exportwrap .dsh-dr-exportbtn { border-radius: 10px 0 0 10px; padding-right: 10px; margin-right: 0; }
.dsh-dr-exportwrap .dsh-dr-menu { right: 0; top: calc(100% + 6px); }
.dsh-dr-exportcaret {
  appearance: none; display: inline-flex; align-items: center; justify-content: center;
  width: 26px; min-height: 36px; padding: 0; border: 1px solid transparent; border-left: 1px solid rgba(255, 255, 255, .28);
  border-radius: 0 10px 10px 0; background: var(--drj-primary); color: #ffffff; cursor: pointer;
}
.dsh-dr-exportcaret:hover:not(:disabled) { background: var(--drj-primary-hover); }
.dsh-dr-exportcaret:disabled { opacity: .5; cursor: default; }
.dsh-dr-detailbody, .dsh-dr-addform { min-width: 0; }
.dsh-dr-addrow .dsh-dr-primary, .dsh-dr-addrow .dsh-dr-ghost { min-height: 38px; }
.dsh-dr-formactions { display: flex; justify-content: flex-end; align-items: center; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.dsh-dr-datelead .dsh-dr-daytitle { min-width: 0; }
.dsh-dr-menuitem[aria-checked="true"] { font-weight: 600; color: var(--drj-accent-ink); }
/* 0.6.2: the native date picker icon sits on the card background in dark mode
   and keeps the two range boxes the same width as their text. */
.dsh-dr-menu-range-inputs input[type="date"]::-webkit-calendar-picker-indicator { opacity: .65; }
html.dark .dsh-dr-menu-range-inputs input[type="date"]::-webkit-calendar-picker-indicator,
[data-ds-dark-theme] .dsh-dr-menu-range-inputs input[type="date"]::-webkit-calendar-picker-indicator { filter: invert(.85); opacity: .8; }
.dsh-dr-loadcard .dsh-dr-empty { margin-top: 0; }
.dsh-dr-updated { margin: 10px 0 0; font-size: 11.5px; color: var(--drj-tertiary); line-height: 1.5; letter-spacing: .01em; }
.dsh-dr-pane .dsh-dr-loadingline { margin-top: 14px; }
.dsh-dr-schedform { margin-top: 14px; display: flex; flex-direction: column; gap: 12px; }
.dsh-dr-switchrow { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 14px; border-radius: 12px; background: var(--drj-tile); }
.dsh-dr-switchtext { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.dsh-dr-switchlabel { font-size: 13px; font-weight: 600; color: var(--drj-text); }
.dsh-dr-switchhint { font-size: 11.5px; line-height: 1.6; color: var(--drj-second); }
.dsh-dr-switch {
  appearance: none; flex: none; width: 44px; height: 26px; padding: 3px; border: 0; border-radius: 999px;
  background: var(--drj-border-strong, #cfd3db); cursor: pointer; display: inline-flex; align-items: center;
  transition: background-color .15s ease;
}
.dsh-dr-switch.is-on { background: var(--drj-primary); }
.dsh-dr-switch:disabled { opacity: .5; cursor: default; }
.dsh-dr-switchknob { display: block; width: 20px; height: 20px; border-radius: 50%; background: #ffffff; box-shadow: 0 1px 2px rgba(16, 24, 40, .2); transition: transform .15s ease; }
.dsh-dr-switch.is-on .dsh-dr-switchknob { transform: translateX(18px); }
.dsh-dr-timerow { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; }
.dsh-dr-timelabel { font-size: 12.5px; font-weight: 600; color: var(--drj-text); }
.dsh-dr-timeinput {
  height: 38px; padding: 0 10px; border: 1px solid var(--drj-border); border-radius: 10px; background: var(--drj-card);
  color: var(--drj-text); font-family: inherit; font-size: 13px; font-weight: 600; letter-spacing: .02em;
}
.dsh-dr-timeinput:focus { border-color: var(--drj-primary); outline: none; box-shadow: 0 0 0 3px var(--drj-blue-soft); }
.dsh-dr-timeinput:disabled { opacity: .5; }
.dsh-dr-timehint { font-size: 11.5px; color: var(--drj-second); }
.dsh-dr-schedstatus { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; padding-top: 11px; border-top: 1px solid var(--drj-hairline); font-size: 12px; line-height: 1.6; }
.dsh-dr-schedstatuslabel { color: var(--drj-second); flex: none; }
.dsh-dr-schedstatusvalue { color: var(--drj-text); font-weight: 500; }
.dsh-dr-schedstatusvalue.is-off { color: var(--drj-second); }
.dsh-dr-schedstatusvalue.is-ok { color: var(--drj-ok-ink); }
.dsh-dr-schedstatusvalue.is-bad { color: var(--drj-bad-ink); }
.dsh-dr-tmeetstatus .dsh-dr-schedstatusvalue { flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
/* Tencent Meeting sign-in: a quiet tile under the status, with one prominent
   outline button. The authorization URL appears only in the link's href. */
.dsh-dr-login { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 11px 12px; border: 1px solid var(--drj-hairline); border-radius: 12px; background: var(--drj-tile); font-size: 12.5px; line-height: 1.6; }
.dsh-dr-loginstatus { margin: 0; color: var(--drj-text); font-weight: 500; overflow-wrap: anywhere; }
.dsh-dr-loginstatus.is-bad { color: var(--drj-bad-ink); }
.dsh-dr-loginerror { margin: 0; color: var(--drj-bad-ink); font-size: 12px; overflow-wrap: anywhere; }
.dsh-dr-loginactions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.dsh-dr-loginlink { color: var(--drj-accent-ink); font-size: 12.5px; font-weight: 500; text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; border-radius: 4px; }
.dsh-dr-loginlink:hover { color: var(--drj-primary-hover); }
.dsh-dr-loginlink:focus-visible { outline: 2px solid var(--drj-primary); outline-offset: 2px; }
.dsh-dr-loginbtn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 34px; padding: 0 14px; border: 1px solid var(--drj-accent-border); border-radius: 10px; background: var(--drj-blue-soft); color: var(--drj-accent-ink); cursor: pointer; font-size: 12.5px; font-weight: 600; line-height: 1.2; white-space: nowrap; }
.dsh-dr-loginbtn:hover:not(:disabled) { border-color: var(--drj-accent-ink); background: var(--drj-blue-soft-border); }
.dsh-dr-loginbtn:disabled { opacity: .45; cursor: default; }
.dsh-dr-login .dsh-dr-linkbtn { min-height: 32px; padding-left: 6px; padding-right: 6px; }
.dsh-dr-loginhint { margin: 0; font-size: 11.5px; line-height: 1.6; color: var(--drj-second); }
.dsh-dr-qr { display: block; width: 176px; height: 176px; max-width: 100%; margin: 2px 0 0; border-radius: 10px; background: #ffffff; box-shadow: 0 0 0 1px var(--drj-hairline); shape-rendering: crispEdges; image-rendering: pixelated; flex: none; }
.dsh-dr-schedactions { display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 8px; }
.dsh-dr-storage { display: flex; flex-direction: column; gap: 14px; }
.dsh-dr-storageblock { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 12px 14px; border: 1px solid var(--drj-hairline); border-radius: 12px; background: var(--drj-tile); }
.dsh-dr-storageblocktitle { margin: 0; font-size: 13px; font-weight: 600; color: var(--drj-text); }
.dsh-dr-storagefield { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.dsh-dr-storagefield .dsh-dr-input { flex: 1 1 220px; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
.dsh-dr-storagelabel { flex: none; min-width: 76px; margin: 0; font-size: 12px; font-weight: 500; color: var(--drj-second); }
.dsh-dr-storagevalue { flex: 1 1 200px; min-width: 0; margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.6; color: var(--drj-text); overflow-wrap: anywhere; user-select: text; }
.dsh-dr-storagevalue.is-muted { font-family: inherit; font-size: 11.5px; color: var(--drj-second); }
.dsh-dr-storagechips { display: flex; flex-wrap: wrap; gap: 6px 8px; margin: 0; padding: 0; list-style: none; }
.dsh-dr-storagechip { display: inline-flex; align-items: baseline; gap: 5px; padding: 4px 9px; border: 1px solid var(--drj-hairline); border-radius: 999px; background: var(--drj-card); font-size: 11.5px; color: var(--drj-second); }
.dsh-dr-storagechip b { font-weight: 600; color: var(--drj-text); }
.dsh-dr-storagefoot { margin: 0; font-size: 11.5px; line-height: 1.6; color: var(--drj-second); overflow-wrap: anywhere; }
.dsh-dr-storageactions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
/* Link-style buttons inside the storage/export blocks get a comfortable touch
   target (≥32px tall) without the border of a ghost button. */
.dsh-dr-storageactions .dsh-dr-linkbtn { display: inline-flex; align-items: center; min-height: 32px; padding: 0 6px; }
.dsh-dr-storageerror { margin: 0; color: var(--drj-bad-ink); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.dsh-dr-storagenotice { margin: 0; color: var(--drj-second); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.dsh-dr-storagewarn { margin: 0; color: var(--drj-warn-ink, #9a6700); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
@media (min-width: 760px) { .dsh-dr-settings .dsh-dr-tabs { font-size: 13.5px; } }
`

    // ------------------------------------------------------------------ panel ---

    // Each label is spelled out so the locale audit can see every key is used.
    const BUSY_LABEL = {
      build: (t) => t('workingBuild'),
      export: (t) => t('workingExport'),
      ics: (t) => t('workingCalendar'),
      push: (t) => t('workingPush'),
      refresh: (t) => t('workingRefresh'),
      addEntry: (t) => t('workingSave'),
      addTarget: (t) => t('workingSave'),
      addRepo: (t) => t('workingSave'),
      toggleRepo: (t) => t('workingSave'),
      removeEntry: (t) => t('workingRemove'),
      removeRepo: (t) => t('workingRemove'),
      removeTarget: (t) => t('workingRemove'),
      check: (t) => t('checking'),
      schedule: (t) => t('workingSave'),
    }

    const SHEET_KIND = { done: 'done', doing: 'doing', note: 'note' }

    function focusEl(id) {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
      const el = document.getElementById(id)
      if (el && typeof el.focus === 'function') {
        try { el.focus() } catch { /* focus is a nicety */ }
      }
    }

    function nextFrame(run) {
      if (typeof requestAnimationFrame === 'function') { requestAnimationFrame(run); return }
      if (typeof setTimeout === 'function') setTimeout(run, 0)
    }

    function Panel(props) {
      const t = props.t
      const inPage = props.inPage === true
      // Soft-probed in `apply`: opens the host-issued authorization page in
      // DSH's own right-side browser tab, never in the system browser.
      const openAuthPage = typeof props.openAuthPage === 'function' ? props.openAuthPage : null
      const [uid] = useState(() => `drj-${++instanceSeq}`)

      const [date, setDate] = useState('')
      const [record, setRecord] = useState(undefined)
      const [loadedDate, setLoadedDate] = useState('')
      const [bodyError, setBodyError] = useState(null)
      const [busy, setBusy] = useState('')
      const [buildingDay, setBuildingDay] = useState('')
      const [error, setError] = useState('')
      const [toast, setToast] = useState('')
      const [loaded, setLoaded] = useState(false)
      const [reports, setReports] = useState([])
      // '' = follow the selected day's year; otherwise the grid shows that
      // explicit year while the selected day stays where it was.
      const [heatYear, setHeatYear] = useState('')
      const [format, setFormat] = useState('md')
      const [exportRange, setExportRange] = useState({ kind: 'today', from: '', to: '' })
      const [targets, setTargets] = useState([])
      const [repos, setRepos] = useState([])
      const [repoStatus, setRepoStatus] = useState({})
      const [entries, setEntries] = useState([])
      const [entriesFor, setEntriesFor] = useState('')
      const [entriesPending, setEntriesPending] = useState(false)
      const [entriesError, setEntriesError] = useState('')
      const [settings, setSettings] = useState(undefined)
      // 0.6.x storage pane: the storage report (data folder, database metadata),
      // the export folder draft and their independent busy/error/notice lines.
      // Loading is lazy: only when the storage pane is opened, so other panes
      // never pay for it.
      const [storage, setStorage] = useState(undefined)
      const [storageError, setStorageError] = useState('')
      const [storageLoading, setStorageLoading] = useState(false)
      const [exportDirDraft, setExportDirDraft] = useState('')
      // Whether the custom-path input is revealed. The export folder defaults to
      // a "main view" (Downloads + Open folder + a discreet "Custom path…" link);
      // the input only shows when the reader opts into a custom path.
      const [exportDirEditing, setExportDirEditing] = useState(false)
      const [exportDirBusy, setExportDirBusy] = useState(false)
      const [exportDirWarn, setExportDirWarn] = useState('')
      const [exportDirError, setExportDirError] = useState('')
      const [exportDirNotice, setExportDirNotice] = useState('')
      const [storageNotice, setStorageNotice] = useState('')
      const [dataDirDraft, setDataDirDraft] = useState('')
      // Whether the data-folder path input is revealed, plus its own busy,
      // error and notice lines. Saving may reload the plugin, so the outcome is
      // also parked in sessionStorage until the storage pane is shown again.
      const [dataDirEditing, setDataDirEditing] = useState(false)
      const [dataDirBusy, setDataDirBusy] = useState(false)
      const [dataDirError, setDataDirError] = useState('')
      const [dataDirNotice, setDataDirNotice] = useState('')
      // '' | 'save' | 'reset': a data move waits for an explicit confirmation.
      const [dataDirConfirm, setDataDirConfirm] = useState('')
      const [schedEnabled, setSchedEnabled] = useState(true)
      const [schedTime, setSchedTime] = useState('09:00')
      const [tmeet, setTmeet] = useState(undefined)
      const [tmeetError, setTmeetError] = useState('')
      const [tmeetLoading, setTmeetLoading] = useState(true)
      // In-Settings Tencent Meeting sign-in: the attempt read from the host,
      // any safe request failure of our own, and which POST is in flight.
      const [tmeetLogin, setTmeetLogin] = useState(undefined)
      const [tmeetLoginError, setTmeetLoginError] = useState('')
      const [tmeetLoginBusy, setTmeetLoginBusy] = useState('')
      // Clearing credentials is its own request: never shares the start/cancel
      // busy slot, and remembers the auth url it could not open inline.
      const [tmeetLogoutBusy, setTmeetLogoutBusy] = useState(false)
      // Sign-in is QR-first: nothing opens a browser on its own. The counter
      // only guards a late promise from an earlier explicit "open in browser"
      // press so its answer cannot repaint the notice of a newer press.
      const [tmeetOpen] = useState(() => ({ seq: 0, url: null }))
      const [tmeetLoginOpenFailed, setTmeetLoginOpenFailed] = useState(false)
      const [view, setView] = useState('read')
      const [pane, setPane] = useState('entries')
      const [detailTab, setDetailTab] = useState('')
      // 0.6.0: the 明细 section folds by default. `null` means "not decided
      // yet"; the effect settles it from the loaded report (a hand-edited
      // report stays open so the person never loses sight of their text).
      const [detailOpen, setDetailOpen] = useState(null)
      const [menu, setMenu] = useState('')
      const [confirm, setConfirm] = useState('')
      const [formOpen, setFormOpen] = useState('')
      const [newUrl, setNewUrl] = useState('')
      const [newKind, setNewKind] = useState('webhook')
      const [newPath, setNewPath] = useState('')
      const [sheetOpen, setSheetOpen] = useState(false)
      const [sheetKind, setSheetKind] = useState('done')
      const [sheetCategory, setSheetCategory] = useState('work')
      const [sheetText, setSheetText] = useState('')
      const [sheetError, setSheetError] = useState('')
      const [sheetBusy, setSheetBusy] = useState(false)
      const [dateSeq] = useState(() => ({ current: 0 }))
      const [entriesSeq] = useState(() => ({ current: 0 }))
      const [viewRef] = useState(() => ({ current: '' }))
      const [entriesRef] = useState(() => ({ current: '' }))
      const [fallbackRef] = useState(() => ({ current: '' }))
      const [timer] = useState(() => ({ id: null }))
      const [addLock] = useState(() => ({ active: false }))
      const [dataDirLock] = useState(() => ({ active: false }))
      const [dataDirTimer] = useState(() => ({ id: null }))
      const [sheetFrom] = useState(() => ({ current: '' }))
      // Full-report editing (0.5.1): a sheet of its own so the existing quick-add
      // sheet stays exactly as it was.
      const [reportEditOpen, setReportEditOpen] = useState(false)
      const [reportDraft, setReportDraft] = useState('')
      const [reportEditBusy, setReportEditBusy] = useState(false)
      const [reportEditError, setReportEditError] = useState('')
      const [reportResetConfirm, setReportResetConfirm] = useState(false)
      // 0.5.3 per-item in-place editing: one item at a time (a generated line
      // or a handwritten entry), plus a lightweight reset confirmation at the
      // bottom of the detail card.
      const [itemEdit, setItemEdit] = useState(null)
      const [itemDraft, setItemDraft] = useState('')
      const [itemError, setItemError] = useState('')
      const [itemBusy, setItemBusy] = useState(false)
      const [footerResetConfirm, setFooterResetConfirm] = useState(false)
      const [footerResetBusy, setFooterResetBusy] = useState(false)
      const [footerResetError, setFooterResetError] = useState('')
      // Category configuration owns every tab, chip and summary label. The
      // built-ins are shown until the first answer so the panel never opens
      // without its three long-standing buckets.
      const [categories, setCategories] = useState(() => DEFAULT_CATEGORIES.map((cat) => ({ ...cat })))
      const [calendarCategories, setCalendarCategories] = useState([])
      const [catBusy, setCatBusy] = useState('')
      const [categoryError, setCategoryError] = useState('')
      const [catFormOpen, setCatFormOpen] = useState(false)
      const [newCatLabel, setNewCatLabel] = useState('')
      const [renamingKey, setRenamingKey] = useState('')
      const [renamingLabel, setRenamingLabel] = useState('')
      // Inline entry editing: one entry at a time, edited in its own row.
      const [editId, setEditId] = useState('')
      const [editText, setEditText] = useState('')
      const [editKind, setEditKind] = useState('done')
      const [editCategory, setEditCategory] = useState('work')
      const [editError, setEditError] = useState('')
      const [editBusy, setEditBusy] = useState(false)
      const [newTargetCategories, setNewTargetCategories] = useState([])
      const [categoriesSeq] = useState(() => ({ current: 0 }))
      viewRef.current = date
      const categoryKeySet = new Set(categories.map((cat) => cat.key))
      const calendarScope = Array.isArray(calendarCategories) ? calendarCategories : []

      const notify = useCallback((message) => {
        if (typeof message !== 'string' || message.length === 0) return
        setToast(message)
        if (timer.id !== null) clearTimeout(timer.id)
        timer.id = setTimeout(() => { timer.id = null; setToast('') }, 5000)
      }, [timer])

      useEffect(() => () => {
        if (timer.id !== null) { clearTimeout(timer.id); timer.id = null }
        if (dataDirTimer.id !== null) { clearTimeout(dataDirTimer.id); dataDirTimer.id = null }
      }, [timer, dataDirTimer])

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
        const seq = ++entriesSeq.current
        entriesRef.current = day
        if (typeof day !== 'string' || day.length === 0) {
          setEntries([]); setEntriesFor(''); setEntriesPending(false); setEntriesError('')
          return
        }
        setEditId('')
        setEditError('')
        setEntriesPending(true)
        setEntriesError('')
        try {
          const result = await call(`entries?date=${encodeURIComponent(day)}`)
          if (seq !== entriesSeq.current) return
          setEntries(Array.isArray(result.entries) ? result.entries : [])
          setEntriesFor(day)
          setEntriesPending(false)
        } catch (cause) {
          if (seq !== entriesSeq.current) return
          setEntries([])
          setEntriesFor(day)
          setEntriesPending(false)
          setEntriesError(describeError(cause, t))
          throw cause
        }
      }, [entriesRef, entriesSeq, t])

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
        const cfg = result.config ?? {}
        setSettings(cfg)
        setExportDirDraft(typeof cfg.exportDir === 'string' ? cfg.exportDir : '')
        setExportDirEditing(false)
        setSchedEnabled(cfg.scheduleEnabled !== false)
        setSchedTime(typeof cfg.scheduleTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(cfg.scheduleTime) ? cfg.scheduleTime : '09:00')
      }, [])

      // ------------------------------------------------------- storage pane ---
      // The host answers with the database location, its size, per-table row
      // counts and the effective export folder. Only plain metadata is read;
      // the pane never lists records themselves.
      // `quiet` is for the post-migration refresh: the plugin may be reloading,
      // so a failed probe is retried silently instead of showing an error while
      // the service is briefly away. Resolves to whether the read succeeded.
      const loadStorage = useCallback(async (options) => {
        const quiet = options !== null && typeof options === 'object' && options.quiet === true
        setStorageLoading(true)
        try {
          const result = await call('storage')
          const info = result?.storage
          if (info === null || typeof info !== 'object' || info.counts === null || typeof info.counts !== 'object') throw new Error('unexpected response')
          setStorage(info)
          setStorageError('')
          return true
        } catch {
          if (!quiet) setStorageError(t('dbError'))
          return false
        } finally {
          setStorageLoading(false)
        }
      }, [t])

      // A light front-end pre-check: warn (never block) when the typed value
      // does not look like a folder path. The backend accepts relative paths and
      // "~", so this is a nudge, not a gate.
      const exportDirLooksOff = (value) => {
        const trimmed = value.trim()
        if (trimmed.length === 0) return false
        return !(trimmed.startsWith('/') || trimmed.startsWith('~') || /^[A-Za-z]:[\\/]/.test(trimmed))
      }
      const saveExportDir = useCallback(async () => {
        if (exportDirBusy) return
        const dir = exportDirDraft.trim()
        if (dir.length > 1024 || dir.includes('\0')) {
          setExportDirError(t('dbExportDirInvalid'))
          setExportDirNotice('')
          setExportDirWarn('')
          return
        }
        setExportDirBusy(true)
        setExportDirError('')
        setExportDirNotice('')
        setExportDirWarn(exportDirLooksOff(dir) ? t('dbExportDirWarn') : '')
        try {
          const result = await call('export-dir', { dir })
          const cfg = result?.config ?? {}
          setSettings(cfg)
          setExportDirDraft(typeof cfg.exportDir === 'string' ? cfg.exportDir : '')
          setExportDirNotice(dir.length === 0 ? t('dbExportDirReset') : t('dbExportDirSaved'))
          setExportDirEditing(false)
          void loadStorage()
        } catch (cause) {
          setExportDirError(describeError(cause, t))
          // Keep the editor open with the typed value so the reader can fix it.
          setExportDirEditing(true)
        } finally {
          setExportDirBusy(false)
        }
      }, [exportDirBusy, exportDirDraft, t, loadStorage])

      // "Back to default": save an empty export folder, which the backend
      // resolves to the system Downloads folder.
      const resetExportDir = useCallback(async () => {
        if (exportDirBusy) return
        setExportDirBusy(true)
        setExportDirError('')
        setExportDirNotice('')
        setExportDirWarn('')
        try {
          const result = await call('export-dir', { dir: '' })
          const cfg = result?.config ?? {}
          setSettings(cfg)
          setExportDirDraft('')
          setExportDirEditing(false)
          setExportDirNotice(t('dbExportDirReset'))
          void loadStorage()
        } catch (cause) {
          setExportDirError(describeError(cause, t))
        } finally {
          setExportDirBusy(false)
        }
      }, [exportDirBusy, t, loadStorage])

      // ---------------------------------------------- data folder (0.7.0) ---
      // The SQLite data folder. Saving asks the host to build a fresh database
      // in the target folder, verify it and switch over; the host then saves the
      // setting and may reload the plugin. A synchronous lock guards the two
      // buttons so a double click posts only once.
      const dataDirOutcome = (result, wasReset, fallbackTo) => {
        const reported = typeof result?.to === 'string' && result.to.length > 0
          ? result.to
          : (typeof result?.dataDir === 'string' && result.dataDir.length > 0 ? result.dataDir : '')
        const to = reported.length > 0 ? reported : fallbackTo
        const from = typeof result?.from === 'string' ? result.from : ''
        const moved = result?.migrated === true
        let message
        if (wasReset) {
          message = moved ? fill(t('dbDataDirRestoredMigrated'), { dir: to }) : fill(t('dbDataDirRestored'), { dir: to })
        } else if (moved) {
          message = fill(t('dbDataDirMigrated'), { dir: to })
        } else if (from !== '' && to !== '' && from !== to) {
          message = fill(t('dbDataDirSwitched'), { dir: to })
        } else {
          message = fill(t('dbDataDirUnchanged'), { dir: to })
        }
        return { to, message }
      }

      // Keep the outcome for the storage pane if saving the setting reloads the
      // plugin: sessionStorage survives that, the component state does not.
      const rememberDataDirNotice = (message) => {
        try {
          const store = typeof window !== 'undefined' && window !== null ? window.sessionStorage : undefined
          if (store !== null && store !== undefined && typeof store.setItem === 'function') {
            store.setItem(DATA_DIR_NOTICE_KEY, message)
          }
        } catch {
          // No sessionStorage here: the notice still shows in the current pane.
        }
      }

      // Refresh everything the store answers from after the folder changed. The
      // save can reload the plugin, so the storage probe retries quietly and the
      // other readers run only once the service answers again.
      const scheduleDataDirRefresh = (delay, attempt = 0) => {
        if (dataDirTimer.id !== null) clearTimeout(dataDirTimer.id)
        dataDirTimer.id = setTimeout(() => {
          dataDirTimer.id = null
          void (async () => {
            const ok = await loadStorage({ quiet: true })
            if (!ok) {
              if (attempt < 6) scheduleDataDirRefresh(700, attempt + 1)
              else setStorageError(t('dbError'))
              return
            }
            void refreshList().catch(() => {})
            void loadTargets().catch(() => {})
            void loadRepos().catch(() => {})
            // Settings only, without touching an export-folder editor that may
            // still be open with a draft of its own.
            void call('config').then((result) => { setSettings(result?.config ?? {}) }).catch(() => {})
            void loadTmeet()
            void loadCategories()
            if (date) {
              void loadReport(date)
              void loadEntries(date).catch(() => {})
            }
          })()
        }, delay)
      }

      const applyDataDirSuccess = (result, wasReset, fallbackTo) => {
        const outcome = dataDirOutcome(result, wasReset, fallbackTo)
        setDataDirNotice(outcome.message)
        setDataDirError('')
        setDataDirEditing(false)
        setDataDirDraft('')
        rememberDataDirNotice(outcome.message)
        // Paint the new location right away; a reload can arrive before the
        // refresh below gets an answer.
        setStorage((prev) => {
          if (prev === null || typeof prev !== 'object') return prev
          const next = { ...prev }
          if (outcome.to !== '') next.dataDir = outcome.to
          if (typeof result?.dbPath === 'string' && result.dbPath.length > 0) next.dbPath = result.dbPath
          if (wasReset) {
            next.dataDirIsDefault = true
            next.dataDirCustom = false
          } else {
            next.dataDirIsDefault = false
            next.dataDirCustom = true
          }
          return next
        })
        scheduleDataDirRefresh(350)
      }

      // The buttons first ask for confirmation; only "Confirm move" posts.
      const requestSaveDataDir = () => {
        if (dataDirLock.active) return
        const dir = dataDirDraft.trim()
        if (dir.length === 0 || dir.length > 1024 || dir.includes('\0')) {
          setDataDirError(t('dbDataDirInvalid'))
          setDataDirNotice('')
          return
        }
        setDataDirError('')
        setDataDirNotice('')
        setDataDirConfirm('save')
      }

      const requestResetDataDir = () => {
        if (dataDirLock.active) return
        setDataDirError('')
        setDataDirNotice('')
        setDataDirConfirm('reset')
      }

      const saveDataDir = async () => {
        if (dataDirLock.active) return
        const dir = dataDirDraft.trim()
        if (dir.length === 0 || dir.length > 1024 || dir.includes('\0')) {
          setDataDirConfirm('')
          setDataDirError(t('dbDataDirInvalid'))
          setDataDirNotice('')
          return
        }
        dataDirLock.active = true
        setDataDirBusy(true)
        setDataDirError('')
        setDataDirNotice('')
        try {
          const result = await call('data-dir', { dir })
          setDataDirConfirm('')
          applyDataDirSuccess(result, false, dir)
        } catch (cause) {
          setDataDirConfirm('')
          setDataDirError(fill(t('dbDataDirFailed'), { error: describeError(cause, t) }))
          // Keep the editor open with the typed value so the reader can fix it.
          setDataDirEditing(true)
        } finally {
          dataDirLock.active = false
          setDataDirBusy(false)
        }
      }

      // "Restore default" sends an empty dir, which the backend resolves to the
      // default data folder and migrates the data there.
      const resetDataDir = async () => {
        if (dataDirLock.active) return
        const fallback = storage !== null && typeof storage === 'object' && typeof storage.defaultDataDir === 'string'
          ? storage.defaultDataDir
          : ''
        dataDirLock.active = true
        setDataDirBusy(true)
        setDataDirError('')
        setDataDirNotice('')
        setDataDirConfirm('')
        try {
          const result = await call('data-dir', { dir: '' })
          applyDataDirSuccess(result, true, fallback)
        } catch (cause) {
          setDataDirError(fill(t('dbDataDirFailed'), { error: describeError(cause, t) }))
        } finally {
          dataDirLock.active = false
          setDataDirBusy(false)
        }
      }

      // Ask the host to reveal a server-computed location (the database file or
      // the export folder). No path ever comes from the client here.
      const revealStorage = useCallback(async (target) => {
        if (target === 'db') setStorageNotice('')
        else setExportDirError('')
        try {
          await call('reveal', { target })
        } catch {
          if (target === 'db') setStorageNotice(t('dbOpenFailed'))
          else setExportDirError(t('dbOpenFailed'))
        }
      }, [t])

      const copyStoragePath = useCallback(async (text) => {
        try {
          if (typeof navigator === 'undefined' || navigator.clipboard === undefined || typeof navigator.clipboard.writeText !== 'function') throw new Error('no clipboard')
          await navigator.clipboard.writeText(text)
          setStorageNotice(t('dbCopied'))
        } catch {
          // Older WebViews without the async clipboard API: select a temporary
          // textarea and ask the browser to copy the selection.
          try {
            const element = document.createElement('textarea')
            element.value = text
            element.setAttribute('readonly', '')
            element.style.position = 'fixed'
            element.style.opacity = '0'
            document.body.appendChild(element)
            element.select()
            const copied = typeof document.execCommand === 'function' && document.execCommand('copy')
            document.body.removeChild(element)
            if (!copied) throw new Error('copy failed')
            setStorageNotice(t('dbCopied'))
          } catch {
            setStorageNotice(t('dbCopyFailed'))
          }
        }
      }, [t])

      // Categories are configuration, like push targets: read once on mount
      // and again whenever the reader refreshes. A failed read keeps whatever
      // is already on screen (the built-ins on a cold start) instead of
      // turning the whole panel into an error page.
      const loadCategories = useCallback(async () => {
        const seq = ++categoriesSeq.current
        try {
          const result = await call('categories')
          if (seq !== categoriesSeq.current) return
          setCategories(normaliseCategories(result?.categories))
          setCalendarCategories(Array.isArray(result?.calendarCategories) ? result.calendarCategories.filter((key) => typeof key === 'string') : [])
        } catch {
          // keep the current list
        }
      }, [categoriesSeq])

      // Tencent Meeting is a setting of its own: the pane reads and writes it
      // through the same `tmeet` endpoint, independent of the report date.
      const loadTmeet = useCallback(async () => {
        setTmeetLoading(true)
        try {
          const result = await call('tmeet')
          const info = result?.tmeet
          if (info === null || typeof info !== 'object') throw new Error('unexpected response')
          setTmeet({ enabled: info.enabled === true, last: info.last && typeof info.last === 'object' ? info.last : null })
          setTmeetError('')
        } catch (cause) {
          setTmeetError(describeError(cause, t))
        } finally {
          setTmeetLoading(false)
        }
      }, [t])

      // Sign-in goes through its own endpoint: GET reads the attempt, POST
      // {action} starts or cancels it. The host owns the CLI; the panel only
      // mirrors the four plain fields and turns `code` into safe words.
      const loadTmeetLogin = useCallback(async () => {
        try {
          const result = await call('tmeet-login')
          const login = normalizeTmeetLogin(result?.login)
          if (login === null) throw new Error('unexpected response')
          setTmeetLogin(login)
          setTmeetLoginError('')
        } catch {
          setTmeetLoginError(t('tmeetLoginLoadFailed'))
        }
      }, [t])

      const startTmeetLogin = async () => {
        if (busy !== '' || tmeetLoginBusy !== '' || tmeetLogoutBusy) return
        setTmeetLoginBusy('start')
        setTmeetLoginError('')
        try {
          const result = await call('tmeet-login', { action: 'start' })
          const login = normalizeTmeetLogin(result?.login)
          if (login === null) throw new Error('unexpected response')
          setTmeetLogin(login)
        } catch {
          setTmeetLoginError(t('tmeetLoginStartFailed'))
        } finally {
          setTmeetLoginBusy((current) => (current === 'start' ? '' : current))
        }
      }

      const cancelTmeetLogin = async () => {
        if (tmeetLoginBusy !== '' || tmeetLogoutBusy) return
        setTmeetLoginBusy('cancel')
        setTmeetLoginError('')
        try {
          const result = await call('tmeet-login', { action: 'cancel' })
          const login = normalizeTmeetLogin(result?.login)
          if (login === null) throw new Error('unexpected response')
          setTmeetLogin(login)
        } catch {
          setTmeetLoginError(t('tmeetLoginCancelFailed'))
        } finally {
          setTmeetLoginBusy((current) => (current === 'cancel' ? '' : current))
        }
      }

      // Clear the local tmeet credentials. The host answers with an idle
      // snapshot; the last sync becomes "not logged in" and is re-read so the
      // status row and the settings tab agree with the host again.
      const logoutTmeetLogin = async () => {
        if (!tmeetEnabled) return
        if (busy !== '' || tmeetLoginBusy !== '' || tmeetLogoutBusy) return
        setTmeetLogoutBusy(true)
        setTmeetLoginError('')
        try {
          const result = await call('tmeet-login', { action: 'logout' })
          const login = normalizeTmeetLogin(result?.login)
          if (login === null) throw new Error('unexpected response')
          setTmeetLogin(login)
          setTmeetLoginOpenFailed(false)
          // Re-read the whole tmeet state: the host has already marked the
          // last sync `not-logged-in`, so the status row and the tab badge
          // agree with it before we announce the fixed result.
          await loadTmeet()
          notify(t('tmeetLogoutDone'))
        } catch {
          notify(t('tmeetLogoutFailed'))
        } finally {
          setTmeetLogoutBusy(false)
        }
      }

      useEffect(() => {
        void refreshList().catch((cause) => {
          setError(describeError(cause, t))
          const fallback = dateKey(Date.now())
          fallbackRef.current = fallback
          setDate((current) => current || fallback)
          setLoaded(true)
        })
      }, [refreshList, t])

      useEffect(() => {
        void loadTargets().catch(() => {})
        void loadRepos().catch(() => {})
        void loadSettings().catch(() => {})
        void loadTmeet()
        void loadTmeetLogin()
        void loadCategories()
      }, [loadTargets, loadRepos, loadSettings, loadTmeet, loadTmeetLogin, loadCategories])

      // The storage pane reads its metadata only while it is on screen; every
      // visit refreshes it so file size and row counts stay current. A data
      // folder change that reloaded the plugin left its outcome in
      // sessionStorage, shown once when the pane comes back.
      useEffect(() => {
        if (view !== 'manage' || pane !== 'storage') return undefined
        try {
          const store = typeof window !== 'undefined' && window !== null ? window.sessionStorage : undefined
          if (store !== null && store !== undefined && typeof store.getItem === 'function') {
            const pending = store.getItem(DATA_DIR_NOTICE_KEY)
            if (typeof pending === 'string' && pending.length > 0) {
              if (typeof store.removeItem === 'function') store.removeItem(DATA_DIR_NOTICE_KEY)
              setDataDirNotice(pending)
            }
          }
        } catch {
          // Without sessionStorage the result notice simply is not carried over.
        }
        void loadStorage()
        return undefined
      }, [view, pane, loadStorage])

      useEffect(() => {
        setDetailTab('')
        // A new day re-seats the 明细 fold to that report's default.
        setDetailOpen(null)
        setEditId('')
        setEditError('')
        if (date.length === 0) return
        void loadReport(date)
        void loadEntries(date).catch((cause) => setError(describeError(cause, t)))
      }, [date, loadReport, loadEntries, t])

      // 0.5.3: a half-written item belongs to the day and tab it was opened on.
      // Leaving either discards the draft (already-saved text is untouched).
      useEffect(() => {
        setItemEdit(null)
        setItemDraft('')
        setItemError('')
        setFooterResetConfirm(false)
        setFooterResetError('')
      }, [date, detailTab, view])

      // Poll only while an attempt is pending, with the meeting pane on screen
      // and meeting reading switched on: leaving the pane or turning the switch
      // off tears the timer down and aborts any in-flight read. Every tick
      // schedules the next one only after it has finished.
      const tmeetLoginState = tmeetLogin === undefined ? 'idle' : tmeetLogin.state
      const tmeetLoginUrl = tmeetLogin !== undefined && typeof tmeetLogin.url === 'string' && /^https:\/\//i.test(tmeetLogin.url) ? tmeetLogin.url : null
      const tmeetPaneVisible = view === 'manage' && pane === 'tmeet'
      const tmeetEnabled = tmeet !== undefined && tmeet.enabled === true
      useEffect(() => {
        if (tmeetLoginState !== 'pending' || !tmeetEnabled || !tmeetPaneVisible) return undefined
        let cancelled = false
        let handle = null
        let controller = null
        const tick = async () => {
          handle = null
          let next = null
          controller = typeof AbortController === 'function' ? new AbortController() : null
          try {
            const result = await call('tmeet-login', undefined, controller === null ? undefined : controller.signal)
            next = normalizeTmeetLogin(result?.login)
            if (!cancelled && next !== null) {
              setTmeetLogin(next)
              setTmeetLoginError('')
            }
          } catch {
            if (!cancelled && (controller === null || !controller.signal.aborted)) setTmeetLoginError(t('tmeetLoginPollFailed'))
          }
          if (cancelled) return
          // Only a tick that still saw `pending` re-arms the timer; done, failed,
          // timeout and cancelled all end the chain on their own.
          if (next === null || next.state === 'pending') handle = setTimeout(tick, TMEET_LOGIN_POLL_MS)
        }
        handle = setTimeout(tick, TMEET_LOGIN_POLL_MS)
        return () => {
          cancelled = true
          if (handle !== null) clearTimeout(handle)
          if (controller !== null) { try { controller.abort() } catch {} }
        }
      }, [tmeetLoginState, tmeetEnabled, tmeetPaneVisible, t])

      // The secondary path: hand the https authorization url to the host's
      // sidebar browser, only when the user asks for it. The helper may answer
      // synchronously or return a promise: a throw and a rejection both mean
      // "show the manual link fallback", and neither may escape as an
      // unhandled rejection or interrupt the poll.
      const openTmeetAuth = () => {
        const url = tmeetLoginUrl
        if (url === null) return
        const seq = tmeetOpen.seq + 1
        tmeetOpen.seq = seq
        tmeetOpen.url = url
        setTmeetLoginOpenFailed(false)
        const settle = (opened) => {
          if (tmeetOpen.seq !== seq || tmeetOpen.url !== url) return
          setTmeetLoginOpenFailed(opened !== true)
        }
        let outcome = false
        if (openAuthPage !== null) {
          try { outcome = openAuthPage(url) } catch { outcome = false }
        }
        if (outcome !== null && typeof outcome === 'object' && typeof outcome.then === 'function') {
          try {
            outcome.then((opened) => settle(opened === true), () => settle(false))
          } catch {
            settle(false)
          }
          return
        }
        settle(outcome === true)
      }

      // A new attempt, or a refreshed authorization URL, starts the pending
      // block clean: any fallback notice of a previous press is dropped and a
      // late answer from that press can no longer repaint the block.
      useEffect(() => {
        tmeetOpen.seq += 1
        tmeetOpen.url = null
        setTmeetLoginOpenFailed(false)
      }, [tmeetLoginState, tmeetLoginUrl, tmeetOpen])

      const today = dateKey(Date.now())
      const yesterday = dateKey(Date.now() - 86400000)
      const hasReport = record !== undefined && loadedDate === date
      const yesterdayReady = reports.some((row) => row.date === yesterday && (row.status ?? 'ready') === 'ready')
      const hasEnabledTarget = targets.some((target) => target.enabled === true)
      const scheduleLine = settings === undefined
        ? ''
        : settings.scheduleEnabled === false
          ? t('scheduleOff')
          : !settings.scheduleTime ? t('scheduleUnknown') : fill(t('scheduleLine'), { time: settings.scheduleTime })
      const schedTimeValid = /^([01]\d|2[0-3]):[0-5]\d$/.test(schedTime)
      const savedSchedEnabled = settings ? settings.scheduleEnabled !== false : true
      const savedSchedTime = settings && typeof settings.scheduleTime === 'string' ? settings.scheduleTime : '09:00'
      const scheduleDirty = settings !== undefined && (schedEnabled !== savedSchedEnabled || (schedEnabled && schedTime !== savedSchedTime))
      const scheduleCanSave = settings !== undefined && schedTimeValid && scheduleDirty && busy === ''
      const lastPush = hasReport && Array.isArray(record.pushes) && record.pushes.length > 0 ? record.pushes[record.pushes.length - 1] : null
      const pushLine = lastPush
        ? `${t('pushLine')}: ${lastPush.target} · ${lastPush.ok === false ? `${t('pushFailed')}${lastPush.error ? ` (${lastPush.error})` : ''}` : t('pushOk')}`
        : ''
      const model = useMemo(() => buildReportModel(hasReport ? record.markdown : '', t, categories), [hasReport, record?.markdown, t, categories])
      const summaryRows = model.summary ? summaryItems(model.summary, categories, t) : []

      // 0.6.0: whether the report uses the new four-section shape. A report
      // that recognises 明细 is new; an old one (summary + category tabs)
      // keeps its exact old rendering — no fold head, tabs always visible.
      const isNewReport = model.detail !== null
      // The fold is user-controlled while it stays open; when the report
      // changes underneath (day switch, rebuild, reset) it re-seats to the
      // default: hand-edited reports open, generated ones fold. Old reports
      // never fold at all.
      const detailOpenNow = detailOpen === null ? Boolean(record?.manualMarkdown) : detailOpen
      const detailIsFolded = isNewReport && !detailOpenNow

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
          const prefix = option.value === today
            ? `${t('today')} · `
            : option.value === yesterday
              ? `${t('yesterdayShort')} · `
              : ''
          map[option.value] = `${prefix}${shortDate(option.value)} ${info.weekday} · ${state}`
        }
        return map
      }, [options, t, today, yesterday])

      const reportLoading = loaded && date.length > 0 && loadedDate !== date && !(bodyError && bodyError.date === date)

      // ------------------------------------------------------------ writing ---

      const chooseDate = (next) => {
        // While an item save is in flight (or its reset question is open) the
        // day must not move: its answer belongs to the day it was sent for.
        if (itemBusy || footerResetBusy) { setMenu(''); return }
        if (typeof next !== 'string' || next.length === 0) { setMenu(''); return }
        if (next > today) { setMenu(''); return }
        fallbackRef.current = ''
        if (next === date) { setMenu(''); return }
        setMenu('')
        setConfirm('')
        setFormOpen('')
        setEditId('')
        setEditError('')
        setItemEdit(null)
        setItemDraft('')
        setItemError('')
        setFooterResetConfirm(false)
        setFooterResetError('')
        // Keep the heat grid on the selected day's year unless the user has
        // parked it on another year with the ‹ › switcher.
        setHeatYear(next.slice(0, 4))
        setDate(next)
        scrollToTop(`${uid}-body`)
      }

      const switchView = (next) => {
        if (itemBusy || footerResetBusy) return
        if (next === view) return
        setMenu('')
        setConfirm('')
        setFormOpen('')
        setItemEdit(null)
        setItemDraft('')
        setItemError('')
        setFooterResetConfirm(false)
        setFooterResetError('')
        setView(next)
        scrollToTop(`${uid}-body`)
      }

      const switchPane = (next) => {
        if (next === pane) return
        setMenu('')
        setConfirm('')
        setFormOpen('')
        setPane(next)
        scrollToTop(`${uid}-body`)
      }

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
          focusEl(idPrefix + list[next].key)
        }
      }

      const refreshNow = () => act('refresh', async () => {
        setMenu('')
        await refreshList()
        await loadReport(viewRef.current)
        if (entriesRef.current) await loadEntries(entriesRef.current)
        await loadTmeet()
        await loadTmeetLogin()
        await loadCategories()
        return t('refreshed')
      })

      const saveSchedule = () => act('schedule', async () => {
        if (!schedTimeValid) throw new Error('the time must look like HH:mm')
        const result = await call('schedule', { enabled: schedEnabled, time: schedTime })
        const cfg = result.config ?? {}
        setSettings(cfg)
        setSchedEnabled(cfg.scheduleEnabled !== false)
        setSchedTime(typeof cfg.scheduleTime === 'string' ? cfg.scheduleTime : schedTime)
        return t('scheduleSaved')
      })

      // The switch saves itself: POST first, then mirror what the server says
      // it stored. A failure only toasts and leaves the shown state untouched.
      const saveTmeet = async (next) => {
        if (busy !== '' || typeof next !== 'boolean') return
        setBusy('tmeet')
        try {
          const result = await call('tmeet', { enabled: next })
          const info = result?.tmeet
          if (info === null || typeof info !== 'object') throw new Error('unexpected response')
          setTmeet({ enabled: info.enabled === true, last: info.last && typeof info.last === 'object' ? info.last : null })
          setTmeetError('')
          notify(t('tmeetSaved'))
        } catch (cause) {
          notify(fill(t('tmeetSaveFailed'), { error: describeError(cause, t) }))
        } finally {
          setBusy((current) => (current === 'tmeet' ? '' : current))
        }
      }

      const retryAll = () => {
        setError('')
        const tasks = [refreshList(), loadTargets(), loadRepos(), loadSettings(), loadTmeet(), loadTmeetLogin(), loadCategories()]
        if (date) { tasks.push(loadReport(date), loadEntries(date)) }
        return Promise.allSettled(tasks).then((results) => {
          const failed = results.find((result) => result.status === 'rejected')
          if (failed) setError(describeError(failed.reason, t))
        })
      }

      const retryReport = () => { void loadReport(date) }
      const retryEntries = () => { void loadEntries(date).catch((cause) => setError(describeError(cause, t))) }

      const build = (day) => {
        const target = typeof day === 'string' && day.length > 0 ? day : date
        setBuildingDay(target)
        const job = act('build', async () => {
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
        if (fresh === undefined) return fill(t('built'), { date: target })
        const stats = fresh.stats ?? {}
        return [t('built'), target, `${stats.sessions ?? 0} ${t('statsSessions')}`, `${stats.turns ?? 0} ${t('statsTurns')}`, `${stats.filesChanged ?? 0} ${t('statsFiles')}`, `${stats.commits ?? 0} ${t('statsCommits')}`].join(' · ')
        })
        return job.finally(() => setBuildingDay(''))
      }

      const exportIt = (chosen) => act('export', async () => {
        const chosenFormat = chosen ?? format
        const body = { date, sessionId: props.sessionId, format: chosenFormat }
        // The table formats carry an export range; Markdown and Word stay the
        // single selected day, so they never send a range.
        if (chosenFormat === 'csv' || chosenFormat === 'xlsx') {
          if (exportRange.kind === 'range' && exportRange.from && exportRange.to) {
            body.range = 'range'
            body.from = exportRange.from
            body.to = exportRange.to
          } else if (exportRange.kind === 'all') {
            body.range = 'all'
          }
        }
        const result = await call('export', body)
        return `${t('exportedTo')} ${result.file}`
      })

      const exportIcs = () => act('ics', async () => {
        const result = await call('ics', { date, sessionId: props.sessionId })
        // Windows (and other hosts without Apple Calendar) export the .ics and
        // hand it to the default calendar app when they can. `opened` only says
        // whether that hand-off worked; either way the calendar file was
        // exported, so this is never a "calendar not written" failure.
        if (result.calendar?.mode === 'ics') {
          const lead = result.calendar.opened === true ? t('icsExportedOpened') : t('icsExportedManual')
          return `${lead} ${result.file}`
        }
        if (result.calendar?.ok === false) {
          return `${t('icsFailed')}: ${result.calendar.error ?? '?'} · ${t('icsTo')} ${result.file}`
        }
        return `${t('icsTo')} ${result.file}`
      })

      const pushIt = () => act('push', async () => {
        if (targets.length === 0) return t('noPushTargets')
        const result = await call('push', { date })
        const rows = Array.isArray(result.results) ? result.results : []
        if (rows.length === 0) return t('pushed')
        return rows.map((row) => `${row.target}: ${row.ok === false ? (row.error ?? t('pushFailed')) : (row.ok === true ? t('pushOk') : '?')}`).join(' · ')
      })

      const addTarget = () => act('addTarget', async () => {
        const url = newUrl.trim()
        if (!url) return ''
        await call('targets', { kind: newKind, url, categories: newTargetCategories })
        setNewUrl('')
        setNewKind('webhook')
        setNewTargetCategories([])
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
      // ------------------------------------------------- category configuration ---

      const applyCategoriesResult = (result) => {
        setCategories(normaliseCategories(result?.categories))
        setCalendarCategories(Array.isArray(result?.calendarCategories) ? result.calendarCategories.filter((key) => typeof key === 'string') : [])
      }

      const addCategory = async () => {
        if (catBusy !== '' || busy !== '') return
        const label = newCatLabel.trim()
        if (label.length === 0) { setCategoryError(t('errCategoryLabel')); return }
        setCatBusy('add')
        setCategoryError('')
        try {
          const result = await call('categories', { op: 'add', label })
          applyCategoriesResult(result)
          setNewCatLabel('')
          setCatFormOpen(false)
          notify(t('saved'))
          void loadReport(viewRef.current)
        } catch (cause) {
          setCategoryError(describeError(cause, t))
        } finally {
          setCatBusy('')
        }
      }

      const startRenameCategory = (cat) => {
        if (catBusy !== '' || busy !== '') return
        setConfirm('')
        setCategoryError('')
        setRenamingKey(cat.key)
        setRenamingLabel(cat.label)
        nextFrame(() => focusEl(`${uid}-cat-rename-${cat.key}`))
      }

      const cancelRenameCategory = () => {
        if (catBusy !== '') return
        setRenamingKey('')
        setCategoryError('')
      }

      const saveRenameCategory = async (key) => {
        if (catBusy !== '' || busy !== '') return
        const label = renamingLabel.trim()
        if (label.length === 0) { setCategoryError(t('errCategoryLabel')); return }
        setCatBusy('rename')
        setCategoryError('')
        try {
          const result = await call('categories', { op: 'rename', key, label })
          applyCategoriesResult(result)
          setRenamingKey('')
          notify(t('saved'))
          void loadReport(viewRef.current)
        } catch (cause) {
          setCategoryError(describeError(cause, t))
        } finally {
          setCatBusy('')
        }
      }

      // Removing reuses the inline confirm every other list already has. The
      // server refuses a category still in use; its code maps to one sentence.
      const removeCategory = (key) => act('removeCategory', async () => {
        const result = await call('categories', { op: 'remove', key })
        applyCategoriesResult(result)
        setConfirm('')
        if (detailTab === key) setDetailTab('')
        await loadTargets().catch(() => {})
        await loadRepos().catch(() => {})
        void loadReport(viewRef.current)
        return t('removed')
      })

      const toggleCalendarCategory = async (key) => {
        if (catBusy !== '' || busy !== '') return
        const next = calendarScope.includes(key) ? calendarScope.filter((item) => item !== key) : [...calendarScope, key]
        setCatBusy('scope')
        setCategoryError('')
        try {
          const result = await call('categories', { op: 'calendar-scope', categories: next })
          applyCategoriesResult(result)
          notify(t('saved'))
        } catch (cause) {
          setCategoryError(describeError(cause, t))
        } finally {
          setCatBusy('')
        }
      }

      // ------------------------------------------------------- inline editing ---

      const startEditEntry = (entry) => {
        if (busy !== '' || editBusy) return
        setConfirm('')
        setEditId(entry.id)
        setEditText(typeof entry.text === 'string' ? entry.text : '')
        setEditKind(SHEET_KIND[entry.kind] ? entry.kind : 'done')
        setEditCategory(categoryKeySet.has(entry.category) ? entry.category : 'work')
        setEditError('')
        nextFrame(() => focusEl(`${uid}-edit-text`))
      }

      const cancelEditEntry = () => {
        if (editBusy) return
        const key = editId
        setEditId('')
        setEditError('')
        nextFrame(() => focusEl(`${uid}-edit-${key}`))
      }

      const saveEditEntry = async () => {
        if (editBusy || addLock.active) return
        const text = editText.trim()
        if (text.length === 0) { setEditError(t('errEmptyText')); return }
        if (text.length > 500) { setEditError(t('errTextTooLong')); return }
        const day = date
        const id = editId
        if (!day || !id) return
        const kind = SHEET_KIND[editKind] ? editKind : 'done'
        const category = categoryKeySet.has(editCategory) ? editCategory : 'work'
        addLock.active = true
        setEditBusy(true)
        setEditError('')
        try {
          const result = await call('entries', { date: day, id, kind, text, category })
          if (entriesRef.current === day && Array.isArray(result?.entries)) {
            setEntries(result.entries)
            setEntriesFor(day)
          }
          setEditId('')
          setDetailTab(category)
          // 0.6.0: a saved entry reveals where it landed — the fold opens on
          // the tab that just received the item.
          setDetailOpen(true)
          notify(fill(t('entryUpdated'), { category: categoryName(category, t, categories), kind: kindLabel(kind, t) }))
          try {
            await Promise.all([loadReport(day), refreshList()])
          } catch (cause) {
            setError(describeError(cause, t))
          }
        } catch (cause) {
          setEditError(describeError(cause, t))
        } finally {
          addLock.active = false
          setEditBusy(false)
        }
      }

      const toggleTargetCategory = (target, key) => act('toggleTarget', async () => {
        const current = Array.isArray(target.categories) ? target.categories : []
        const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
        const result = await call('targets', { id: target.id, categories: next })
        if (Array.isArray(result?.targets)) setTargets(result.targets)
        else await loadTargets()
        await loadReport(viewRef.current)
        return t('saved')
      })

      const removeEntry = (id) => act('removeEntry', async () => {
        const day = date
        const result = await call('entries', { op: 'remove', date: day, id })
        setConfirm('')
        setEditId('')
        setEditError('')
        if (entriesRef.current === day && Array.isArray(result?.entries)) {
          setEntries(result.entries)
          setEntriesFor(day)
        }
        await Promise.all([loadReport(day), refreshList()])
        return t('removed')
      })

      // ---------------------------------------------------------------- sheet ---

      const openSheet = (from) => {
        if (busy !== '' || !date) return
        const category = categoryKeySet.has(detailTab) ? detailTab : 'work'
        sheetFrom.current = from
        setSheetKind('done')
        setSheetCategory(category)
        setSheetText('')
        setSheetError('')
        setConfirm('')
        setMenu('')
        if (itemEdit !== null) clearItemEdit()
        setFooterResetConfirm(false)
        setFooterResetError('')
        setSheetOpen(true)
        nextFrame(() => focusEl(`${uid}-sheet-text`))
      }

      // 0.6.2: the focus target follows the button that opened the sheet.
      // `sheetFrom.current` already holds the real button kind — 'fold' for the
      // fold-head ＋ 记一条 (new reports), 'read' for the tabs-bar one (old
      // reports), 'manage' for the settings pane — so `${uid}-add-${from}` is
      // exactly right, except that the fold head's id is `${uid}-fold-add`, not
      // `${uid}-add-fold`. The old code hard-coded 'read' for the fold head, so
      // a new report looked for `${uid}-add-read`, which no longer renders, and
      // focus silently vanished on close/save.
      const sheetReturnId = () => {
        const from = sheetFrom.current
        if (from === 'fold') return `${uid}-fold-add`
        // 'read' is the tabs-bar entry, which only old (0.5.x) reports render;
        // a new report's tabs bar has no add button, so fall back to the fold
        // head rather than chase an id that is not in the DOM.
        if (from === 'read') return isNewReport ? `${uid}-fold-add` : `${uid}-add-read`
        return `${uid}-add-${from}`
      }

      const closeSheet = () => {
        if (sheetBusy) return
        setSheetOpen(false)
        setSheetError('')
        const back = sheetReturnId()
        nextFrame(() => focusEl(back))
      }

      const submitSheet = async () => {
        if (addLock.active || sheetBusy) return
        if (itemEdit !== null) clearItemEdit()
        const text = sheetText.trim()
        if (text.length === 0) { setSheetError(t('errEmptyText')); return }
        if (text.length > 500) { setSheetError(t('errTextTooLong')); return }
        if (!date) return
        addLock.active = true
        setSheetBusy(true)
        setSheetError('')
        const day = date
        const kind = SHEET_KIND[sheetKind] ? sheetKind : 'done'
        const category = categoryKeySet.has(sheetCategory) ? sheetCategory : 'work'
        try {
          const result = await call('entries', { date: day, kind, text, category })
          // The save response carries the authoritative list for this day.
          if (entriesRef.current === day && Array.isArray(result?.entries)) {
            setEntries(result.entries)
            setEntriesFor(day)
          }
          setDetailTab(category)
          // 0.6.0: same reveal for the "＋ 记一条" sheet save.
          setDetailOpen(true)
          notify(fill(t('entrySaved'), { category: categoryName(category, t, categories), kind: kindLabel(kind, t) }))
          setSheetOpen(false)
          setSheetText('')
          nextFrame(() => focusEl(sheetReturnId()))
          try {
            await Promise.all([loadReport(day), refreshList()])
          } catch (cause) {
            setError(describeError(cause, t))
          }
        } catch (cause) {
          setSheetError(describeError(cause, t))
        } finally {
          addLock.active = false
          setSheetBusy(false)
        }
      }

      // ---------------------------------------------------------- report edit ---

      const openReportEdit = () => {
        if (busy !== '' || reportLoading || !date || record === undefined) return
        setSheetOpen(false)
        setSheetError('')
        setReportEditError('')
        setReportResetConfirm(false)
        setReportDraft(String(record.markdown ?? ''))
        setConfirm('')
        setMenu('')
        setItemEdit(null)
        setItemDraft('')
        setItemError('')
        setFooterResetConfirm(false)
        setFooterResetError('')
        setReportEditOpen(true)
        nextFrame(() => focusEl(`${uid}-reportedit-text`))
      }

      const closeReportEdit = () => {
        if (reportEditBusy) return
        setReportEditOpen(false)
        setReportEditError('')
        setReportResetConfirm(false)
        nextFrame(() => focusEl(`${uid}-report-edit`))
      }

      const saveReportEdit = async () => {
        if (addLock.active || reportEditBusy) return
        const text = reportDraft
        if (text.trim().length === 0) { setReportEditError(t('reportEditEmpty')); return }
        if (!date) return
        const day = date
        addLock.active = true
        setReportEditBusy(true)
        setReportEditError('')
        try {
          const result = await call('report-edit', { date: day, markdown: text })
          // The save response is the new report authority: swap it in at once
          // instead of waiting for another GET (which a later rebuild could race).
          if (viewRef.current === day && result?.report && typeof result.report === 'object') setRecord(result.report)
          setReportEditOpen(false)
          setReportDraft('')
          setReportResetConfirm(false)
          notify(t('entryUpdated'))
          nextFrame(() => focusEl(`${uid}-report-edit`))
        } catch (cause) {
          setReportEditError(t('reportSaveFailed'))
        } finally {
          addLock.active = false
          setReportEditBusy(false)
        }
      }

      const resetReportEdit = async () => {
        if (addLock.active || reportEditBusy) return
        if (!date) return
        const day = date
        addLock.active = true
        setReportEditBusy(true)
        setReportEditError('')
        try {
          const result = await call('report-edit', { date: day, reset: true })
          if (viewRef.current === day && result?.report && typeof result.report === 'object') setRecord(result.report)
          setReportEditOpen(false)
          setReportDraft('')
          setReportResetConfirm(false)
          notify(t('reportResetDone'))
          nextFrame(() => focusEl(`${uid}-report-edit`))
        } catch (cause) {
          setReportEditError(t('reportResetFailed'))
          // Still in the confirm state: keep keyboard users on the retry button.
          nextFrame(() => focusEl(`${uid}-reportedit-reset-confirm`))
        } finally {
          addLock.active = false
          setReportEditBusy(false)
        }
      }

      // --------------------------------------------------------- item edits ---

      const itemEditReturnId = (edit) => {
        if (!edit) return ''
        if (edit.kind === 'md') return `${uid}-itemedit-${edit.id}`
        return `${uid}-entryedit-${edit.entryId}`
      }

      const clearItemEdit = () => {
        setItemEdit(null)
        setItemDraft('')
        setItemError('')
      }

      const startItemEdit = (meta) => {
        if (busy !== '' || reportLoading || itemBusy || footerResetBusy) return
        if (meta === null || meta === undefined || meta.line < 0) return
        setReportEditOpen(false)
        setConfirm('')
        setMenu('')
        setFooterResetConfirm(false)
        setFooterResetError('')
        // Keep the exact source lines this item pointed at when it opened; a
        // save refuses to rewrite them if the report has changed since.
        const rawLines = typeof record?.markdown === 'string' ? record.markdown.split('\n') : []
        const raw = meta.kind === 'md' && typeof meta.line === 'number' && typeof meta.endLine === 'number'
          ? rawLines.slice(meta.line, meta.endLine + 1).join('\n')
          : ''
        setItemEdit({ ...meta, raw })
        setItemDraft(String(meta.text ?? ''))
        setItemError('')
        nextFrame(() => focusEl(`${uid}-itemedit-input`))
      }

      const cancelItemEdit = () => {
        if (itemBusy) return
        const edit = itemEdit
        clearItemEdit()
        if (edit !== null) nextFrame(() => focusEl(itemEditReturnId(edit)))
      }

      const onItemEditKeyDown = (event) => {
        const key = event?.key
        if (key === 'Escape') {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          if (!itemBusy) cancelItemEdit()
          return
        }
        if (key !== 'Enter' || event?.shiftKey === true) return
        // Never commit while an IME is composing (Chinese input needs Enter
        // to accept a candidate, not to save).
        if (event?.isComposing === true || event?.nativeEvent?.isComposing === true) return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        void saveItemEdit()
      }

      const saveItemEdit = async () => {
        if (addLock.active || itemBusy || reportEditBusy || footerResetBusy || busy !== '' || reportLoading) return
        const edit = itemEdit
        if (!edit || !date) return
        const day = date
        const clean = String(itemDraft ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
        if (clean.length === 0) {
          setItemError(t('itemEditEmpty'))
          nextFrame(() => focusEl(`${uid}-itemedit-input`))
          return
        }
        setItemError('')
        if (edit.kind === 'md') {
          const source = String(record?.markdown ?? '')
          const lines = source.split('\n')
          if (edit.line < 0 || edit.line >= lines.length || edit.endLine < edit.line || edit.endLine >= lines.length) {
            setItemError(t('reportSaveFailed'))
            nextFrame(() => focusEl(`${uid}-itemedit-input`))
            return
          }
          // The report may have moved on since the pencil was clicked (a new
          // entry, a rebuild, another tab's save): never rewrite a shifted line.
          if (typeof edit.raw === 'string' && lines.slice(edit.line, edit.endLine + 1).join('\n') !== edit.raw) {
            setItemError(t('itemEditStale'))
            nextFrame(() => focusEl(`${uid}-itemedit-input`))
            return
          }
          // Rewrite only this item's source lines: keep every other byte, and
          // keep the CR of a CRLF source on the replaced line.
          const cr = lines[edit.endLine].endsWith('\r') ? '\r' : ''
          const replacement = String(edit.prefix ?? '') + clean + cr
          const nextMarkdown = lines.slice(0, edit.line).concat([replacement], lines.slice(edit.endLine + 1)).join('\n')
          addLock.active = true
          setItemBusy(true)
          try {
            const result = await call('report-edit', { date: day, markdown: nextMarkdown })
            // The day may have changed while the request was in flight: never
            // apply an old day's answer to the page that is showing now.
            if (viewRef.current !== day) return
            if (result?.report && typeof result.report === 'object') setRecord(result.report)
            clearItemEdit()
            // 0.6.0: a line-level markdown save turns the whole report manual;
            // say so, because the next auto-rebuild will not overwrite it.
            notify(t('mdManualToast'))
            nextFrame(() => focusEl(itemEditReturnId(edit)))
          } catch (cause) {
            if (viewRef.current !== day) return
            setItemError(t('reportSaveFailed'))
            nextFrame(() => focusEl(`${uid}-itemedit-input`))
          } finally {
            addLock.active = false
            setItemBusy(false)
          }
          return
        }
        // A handwritten entry keeps its id, kind and category; only the text
        // changes, so it stays where the person put it.
        addLock.active = true
        setItemBusy(true)
        try {
          const result = await call('entries', {
            date: day, id: edit.entryId, kind: edit.entryKind, text: clean, category: edit.entryCategory,
          })
          if (viewRef.current !== day) return
          if (entriesRef.current === day && Array.isArray(result?.entries)) {
            setEntries(result.entries)
            setEntriesFor(day)
          } else {
            try { await loadEntries(day) } catch { /* the inline error below covers the save */ }
            if (viewRef.current !== day) return
          }
          clearItemEdit()
          await loadReport(day)
          if (viewRef.current !== day) return
          notify(t('entryUpdated'))
          nextFrame(() => focusEl(itemEditReturnId(edit)))
        } catch (cause) {
          if (viewRef.current !== day) return
          setItemError(describeError(cause, t))
          nextFrame(() => focusEl(`${uid}-itemedit-input`))
        } finally {
          addLock.active = false
          setItemBusy(false)
        }
      }

      // "恢复自动生成" at the bottom of the detail card: a small in-place
      // confirmation instead of opening the whole-report editor.
      const askFooterReset = () => {
        if (busy !== '' || reportLoading || itemBusy || reportEditBusy || footerResetBusy) return
        if (!record?.manualMarkdown) return
        setConfirm('')
        setMenu('')
        setFooterResetError('')
        if (itemEdit !== null) clearItemEdit()
        setFooterResetConfirm(true)
        nextFrame(() => focusEl(`${uid}-detail-reset-cancel`))
      }

      const cancelFooterReset = () => {
        if (footerResetBusy) return
        setFooterResetConfirm(false)
        setFooterResetError('')
        nextFrame(() => focusEl(`${uid}-detail-reset`))
      }

      const confirmFooterReset = async () => {
        if (addLock.active || footerResetBusy || !date) return
        if (!record?.manualMarkdown) { setFooterResetConfirm(false); return }
        const day = date
        addLock.active = true
        setFooterResetBusy(true)
        setFooterResetError('')
        try {
          const result = await call('report-edit', { date: day, reset: true })
          if (viewRef.current === day && result?.report && typeof result.report === 'object') setRecord(result.report)
          setFooterResetConfirm(false)
          notify(t('reportResetDone'))
          nextFrame(() => focusEl(`${uid}-report-edit`))
        } catch (cause) {
          setFooterResetError(t('reportResetFailed'))
          nextFrame(() => focusEl(`${uid}-detail-reset-confirm`))
        } finally {
          addLock.active = false
          setFooterResetBusy(false)
        }
      }

      // ------------------------------------------------------------ read view ---

      const info = date ? describeDay(date, t) : { weekday: '', relative: '' }
      const monthNumber = Number(date.slice(5, 7))
      const dayNumber = Number(date.slice(8, 10))
      const longDate = date ? fill(t('dateTitle'), { m: monthNumber, d: dayNumber }) : '…'
      const year = date.slice(0, 4)

      const topbar = h('header', { key: 'top', className: 'dsh-dr-top' }, [
        inPage
          ? h('span', { key: 'brand', className: 'dsh-dr-brand', 'aria-hidden': 'true' })
          : h('div', { key: 'brand', className: 'dsh-dr-brand' }, [
              h('span', { key: 'mark', className: 'dsh-dr-brandmark', 'aria-hidden': 'true' }, '日'),
              h('span', { key: 'title', className: 'dsh-dr-brandtitle' }, t('title')),
            ]),
        h('div', { key: 'seg', className: 'dsh-dr-seg', role: 'tablist', 'aria-label': t('viewSwitch') }, ['read', 'manage'].map((key, index) => {
          const active = view === key
          const label = key === 'read' ? t('read') : t('manage')
          return h('button', {
            key, id: `${uid}-view-${key}`, type: 'button', role: 'tab',
            className: 'dsh-dr-segbtn' + (active ? ' is-on' : ''),
            'aria-selected': active, 'aria-controls': `${uid}-viewpanel`, tabIndex: active ? 0 : -1,
            disabled: itemBusy || footerResetBusy,
            onClick: () => switchView(key),
            onKeyDown: (event) => handleTabKey(event, [{ key: 'read' }, { key: 'manage' }], index, `${uid}-view-`, switchView),
          }, label)
        })),
        h('div', { key: 'right', className: 'dsh-dr-topright' }, h('button', {
          type: 'button', className: 'dsh-dr-iconbtn', id: `${uid}-refresh`,
          'aria-label': busy === 'refresh' ? t('workingRefresh') : t('refresh'),
          title: busy === 'refresh' ? t('workingRefresh') : t('refresh'),
          disabled: busy !== '' || !loaded, onClick: () => { void refreshNow() },
        }, h(Icon, { name: 'refresh', size: 17 }))),
      ])

      const banner = error.length > 0 ? h('div', { key: 'banner', className: 'dsh-dr-banner', role: 'alert' }, [
        h('span', { key: 't', className: 'dsh-dr-bannertext' }, error),
        h('button', { key: 'r', type: 'button', className: 'dsh-dr-linkbtn', onClick: () => { void retryAll() } }, t('retry')),
        h('button', {
          key: 'x', type: 'button', className: 'dsh-dr-iconbtn', 'aria-label': t('dismiss'), title: t('dismiss'),
          onClick: () => setError(''),
        }, h(Icon, { name: 'close', size: 14 })),
      ]) : null

      const busyNote = busy !== ''
        ? h('div', { key: 'busy', className: 'dsh-dr-loadingline', role: 'status' }, BUSY_LABEL[busy] ? BUSY_LABEL[busy](t) : t('loading'))
        : null

      const renderHeatBlock = (variant) => {
        const narrow = variant === 'narrow'
        // Before bootstrap the selected date is still empty: the grid then
        // follows today's natural year. An explicit heatYear (the ‹ › switcher
        // in the heat head) overrides it; otherwise the grid shows the whole
        // natural year of the selected day - Jan 1 through Dec 31.
        const wideDay = parseDayKey(date) === null ? today : date
        const shownYear = heatYear || wideDay.slice(0, 4)
        const spec = heatWideSpec(shownYear, today)
        const heat = buildHeatModel(reports, `${spec.year}-01-01`, spec.end)
        const cells = heatCells(heat, spec, today)
        const months = t('months')
        const summaryText = fill(t('heatSummary'), { n: heat.recorded, m: heat.best })
        // Year range for the ‹ › switcher: from the earliest year that has a
        // report to this year. With no reports at all, the default of today's
        // year is the only reachable year (both buttons disabled).
        const heatYears = useMemo(() => {
          const current = Number(today.slice(0, 4))
          let earliest = current
          for (const row of reports) {
            const y = parseDayKey(row?.date) === null ? null : Number(String(row.date).slice(0, 4))
            if (y !== null && y < earliest) earliest = y
          }
          return { earliest, current }
        }, [reports, today])
        // A roving tab stop keeps the dense grid to one key stop; the other
        // days stay one click or one arrow key away. The selected day wins,
        // then today if it is open, then the first open day of the year.
        const hasSelected = cells.some((item) => item.key === date && !item.outOfYear)
        const hasToday = cells.some((item) => item.key === today && !item.outOfYear && !item.future)
        const firstOpen = cells.find((item) => !item.outOfYear && !item.future)
        const tabStopKey = hasSelected ? date : hasToday ? today : firstOpen ? firstOpen.key : ''
        const columns = (count) => ({ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` })
        const monthRow = (key, labels, count, band) => h('div', {
          key, className: 'dsh-dr-heatmonths', 'aria-hidden': 'true',
          'data-heat-band': band === undefined ? undefined : String(band),
          style: columns(count),
        }, labels.map((month) => h('span', {
          key: `${month.col}-${month.text}`, className: 'dsh-dr-heatmonth',
          'data-heat-month': String(month.col), 'data-heat-span': String(month.span),
          style: { gridColumn: `${month.col} / span ${month.span}` },
        }, month.text)))
        const weekdays = () => h('div', { key: 'days', className: 'dsh-dr-heatdays', 'aria-hidden': 'true' },
          t('heatWeekdays').map((label, i) => h('span', { key: i, className: 'dsh-dr-heatday' }, label)))
        const cellNode = (cell, index) => {
          // The spill of the calendar outside its natural year is a blank
          // placeholder: nothing to read, click or tab to.
          if (cell.outOfYear) {
            return h('span', {
              key: cell.key, className: 'dsh-dr-hm is-outyear',
              'data-date': cell.key, 'aria-hidden': 'true',
            })
          }
          const tip = cell.future
            ? `${cell.key} · ${t('heatFuture')}`
            : cell.row
              ? cell.level === 0
                ? `${cell.key} · ${t('heatRecorded')} · ${t('heatNoActivity')}`
                : `${cell.key} · ${t('statsSessions')} ${cell.sessions} · ${t('statsCommits')} ${cell.commits}`
              : `${cell.key} · ${t('heatNoRecord')}`
          if (cell.future) {
            return h('span', {
              key: cell.key, className: 'dsh-dr-hm is-future',
              'data-level': String(cell.level), 'data-date': cell.key, title: tip, 'aria-label': tip,
            })
          }
          const idleRecorded = cell.row !== undefined && cell.level === 0
          return h('button', {
            key: cell.key, type: 'button', id: `${uid}-heat-${variant}-${cell.key}`,
            className: 'dsh-dr-hm' + (cell.key === today ? ' is-today' : '') + (cell.key === date ? ' is-selected' : '') + (idleRecorded ? ' is-recorded' : ''),
            'data-level': String(cell.level), 'data-date': cell.key, title: `${tip} · ${t('heatOpenHint')}`, 'aria-label': tip,
            tabIndex: cell.key === tabStopKey ? 0 : -1,
            'aria-current': cell.key === date ? 'date' : undefined,
            disabled: itemBusy || footerResetBusy,
            onClick: () => chooseDate(cell.key),
            onKeyDown: (event) => {
              const key = event?.key
              const step = key === 'ArrowLeft' ? -7 : key === 'ArrowRight' ? 7 : key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0
              if (step === 0) return
              const target = index + step
              if (target < 0 || target >= cells.length) return
              if ((key === 'ArrowUp' || key === 'ArrowDown') && Math.floor(target / 7) !== Math.floor(index / 7)) return
              if (cells[target].future || cells[target].outOfYear) return
              if (event && typeof event.preventDefault === 'function') event.preventDefault()
              focusEl(`${uid}-heat-${variant}-${cells[target].key}`)
            },
          })
        }
        const gridOf = (key, fromCol, toCol, band) => h('div', {
          key, className: 'dsh-dr-heatgrid', role: 'group', 'aria-label': summaryText,
          'data-heat-band': band === undefined ? undefined : String(band),
          'data-heat-weeks': String(toCol - fromCol),
          style: columns(toCol - fromCol),
        }, cells.slice(fromCol * 7, toCol * 7).map((cell, offset) => cellNode(cell, fromCol * 7 + offset)))
        let body
        if (narrow) {
          const split = heatSplitColumn(spec)
          const bands = [
            { band: 1, from: 0, to: split },
            { band: 2, from: split, to: spec.weeks },
          ].filter((band) => band.to > band.from)
          body = h('div', { key: 'bands', className: 'dsh-dr-heatbands', 'data-heat-bands': String(bands.length) },
            bands.map((band) => {
              const count = band.to - band.from
              return h('div', {
                key: `band-${band.band}`, className: 'dsh-dr-heatband', 'data-heat-band': String(band.band),
                'data-heat-weeks': String(count),
                'data-heat-from-col': String(band.from + 1), 'data-heat-to-col': String(band.to),
              }, [
                monthRow('months', heatMonths(spec.start, spec.weeks, months, spec.year, band.from, band.to), count, band.band),
                h('div', { key: 'body', className: 'dsh-dr-heatbody' }, [
                  weekdays(),
                  gridOf('grid', band.from, band.to, band.band),
                ]),
              ])
            }))
        } else {
          body = [
            monthRow('months', heatMonths(spec.start, spec.weeks, months, spec.year, 0, spec.weeks), spec.weeks, undefined),
            h('div', { key: 'body', className: 'dsh-dr-heatbody' }, [
              weekdays(),
              gridOf('grid', 0, spec.weeks, undefined),
            ]),
          ]
        }
        return h('div', { key: variant, className: `dsh-dr-heat-${variant}`, 'data-heat-layout': narrow ? 'bands' : 'year' }, [
          h('div', { key: 'head', className: 'dsh-dr-heathead' }, [
            h('h2', { key: 'title', className: 'dsh-dr-heattitle' }, [h(Icon, { key: 'i', name: 'calendar', size: 14 }), t('heatTitle')]),
            h('span', { key: 'yearswitch', className: 'dsh-dr-heatyearswitch' }, [
              h('button', {
                key: 'py', type: 'button', className: 'dsh-dr-iconbtn dsh-dr-heatyearbtn',
                'aria-label': t('heatPrevYear'), title: t('heatPrevYear'),
                disabled: Number(spec.year) <= heatYears.earliest,
                onClick: () => setHeatYear(String(Number(spec.year) - 1)),
              }, h(Icon, { name: 'left', size: 15 })),
              h('span', { key: 'meta', className: 'dsh-dr-heatmeta' }, fill(t('heatYear'), { year: spec.year })),
              h('button', {
                key: 'ny', type: 'button', className: 'dsh-dr-iconbtn dsh-dr-heatyearbtn',
                'aria-label': t('heatNextYear'), title: t('heatNextYear'),
                disabled: Number(spec.year) >= heatYears.current,
                onClick: () => setHeatYear(String(Number(spec.year) + 1)),
              }, h(Icon, { name: 'right', size: 15 })),
            ]),
          ]),
          h('p', { key: 'sum', className: 'dsh-dr-heatsum' }, summaryText),
          body,
          h('div', { key: 'foot', className: 'dsh-dr-heatfoot' }, [
            h('span', { key: 'note', className: 'dsh-dr-heatfootnote' }, [variant === 'narrow' ? t('heatFootNarrow') : t('heatFootWide')]),
            h('span', { key: 'legend', className: 'dsh-dr-heatlegend', 'aria-hidden': 'true' }, [
              t('heatLess'),
              [0, 1, 2, 3, 4].map((level) => h('span', { key: level, className: 'dsh-dr-heatkey', 'data-level': String(level) })),
              t('heatMore'),
            ]),
          ]),
        ])
      }

      const heatCard = h('section', { key: 'heat', className: 'dsh-dr-card dsh-dr-heatcard', 'aria-label': t('heatAria') }, [
        loaded
          ? null
          : h('p', { key: 'pending', className: 'dsh-dr-loadingline', role: 'status' }, t('loading')),
        renderHeatBlock('narrow'),
        renderHeatBlock('wide'),
      ])

      const stats = hasReport && record?.stats ? record.stats : {}
      const statValue = (key) => (hasReport ? (typeof stats[key] === 'number' ? String(stats[key]) : '0') : '—')
      const statsEl = h('div', { key: 'stats', className: 'dsh-dr-stats' }, [
        ['sessions', 'statsSessions', 'blue'],
        ['turns', 'statsTurns', 'purple'],
        ['filesChanged', 'statsFiles', 'teal'],
        ['commits', 'statsCommits', 'amber'],
      ].map(([key, labelKey, tone]) => h('div', { key, className: `dsh-dr-stat dsh-dr-stat-${tone}` }, [
        h('span', { key: 'v', className: 'dsh-dr-statv' }, statValue(key)),
        h('span', { key: 'l', className: 'dsh-dr-statl' }, t(labelKey)),
      ])))

      const actionsDisabled = busy !== '' || reportLoading || (bodyError !== null && bodyError.date === date)
      // The table formats (CSV/Excel) carry a range, so picking one only arms
      // the format and keeps the menu open: the range picker and the 导出
      // confirm appear right there, and nothing is exported until the user
      // confirms. Markdown and Word need no range, so they still export on
      // click and close the menu.
      const rangeFormat = format === 'csv' || format === 'xlsx'
      const rangeRow = (label, active, onClick) => h('button', {
        key: label, type: 'button', role: 'menuitemradio', 'aria-checked': active, className: 'dsh-dr-menuitem',
        disabled: actionsDisabled || !hasReport, onClick,
      }, label)
      const rangeControls = rangeFormat ? h('div', { key: 'rng', className: 'dsh-dr-menu-range' }, [
        h('span', { key: 'lab', className: 'dsh-dr-menu-range-label' }, t('menuRangeLabel')),
        rangeRow(t('menuRangeToday'), exportRange.kind === 'today', () => setExportRange({ kind: 'today', from: '', to: '' })),
        rangeRow(t('menuRangeAll'), exportRange.kind === 'all', () => setExportRange({ kind: 'all', from: '', to: '' })),
        rangeRow(t('menuRangeCustom'), exportRange.kind === 'range', () => setExportRange({ kind: 'range', from: exportRange.from || date, to: exportRange.to || date })),
        exportRange.kind === 'range' ? h('span', { key: 'inputs', className: 'dsh-dr-menu-range-inputs' }, [
          h('input', { key: 'from', type: 'date', value: exportRange.from, max: date, 'aria-label': t('rangeFrom'), onChange: (e) => setExportRange({ ...exportRange, from: e.target.value }) }),
          h('span', { key: 'dash', className: 'dsh-dr-menu-range-dash' }, '–'),
          h('input', { key: 'to', type: 'date', value: exportRange.to, max: date, 'aria-label': t('rangeTo'), onChange: (e) => setExportRange({ ...exportRange, to: e.target.value }) }),
        ]) : null,
      ]) : null
      // The confirm that finishes a table-format export: it fires with the
      // format and range chosen above, then closes the menu.
      const rangeConfirm = rangeFormat ? h('button', {
        key: 'confirm', type: 'button', role: 'menuitem', className: 'dsh-dr-menuitem dsh-dr-menuexport',
        disabled: actionsDisabled || !hasReport,
        onClick: () => { setMenu(''); void exportIt() },
      }, t('export')) : null
      const exportMenu = menu === 'export' ? h('div', { key: 'fmt', className: 'dsh-dr-menu', role: 'menu', 'aria-label': t('format') }, [
        ['md', t('menuFormatMd')],
        ['docx', t('menuFormatDocx')],
        ['csv', t('menuFormatCsv')],
        ['xlsx', t('menuFormatXlsx')],
      ].map(([value, label]) => h('button', {
        key: value, type: 'button', role: 'menuitemradio', 'aria-checked': format === value, className: 'dsh-dr-menuitem',
        disabled: actionsDisabled || !hasReport,
        onClick: () => {
          setFormat(value)
          // CSV/Excel arm the format and stay open for the range + confirm;
          // Markdown/Word export straight away and close the menu.
          if (value === 'csv' || value === 'xlsx') return
          setMenu('')
          void exportIt(value)
        },
      }, label)).concat([rangeControls, rangeConfirm].filter(Boolean))) : null

      const actionsEl = h('div', { key: 'actions', className: 'dsh-dr-actions' }, [
        h('button', {
          key: 'build', id: `${uid}-build`, type: 'button', className: 'dsh-dr-addbtn dsh-dr-buildbtn',
          disabled: actionsDisabled || !date,
          title: hasReport
            ? fill(t('rebuildNowHint'), { date: shortDate(date) })
            : fill(t('buildForHint'), { date: shortDate(date) }),
          onClick: () => { setMenu(''); void build(date) },
        }, [
          h(Icon, { key: 'i', name: 'refresh', size: 13 }),
          busy === 'build' && buildingDay === date ? t('workingBuild') : (hasReport ? t('rebuildNow') : t('buildNow')),
        ]),
        h('div', { key: 'exp', className: 'dsh-dr-exportwrap' }, [
          h('button', {
            key: 'main', type: 'button', className: 'dsh-dr-primary dsh-dr-exportbtn',
            disabled: actionsDisabled || !hasReport, title: hasReport ? undefined : t('errNoReport'),
            onClick: () => { setMenu(''); void exportIt() },
          }, busy === 'export' ? t('workingExport') : t('export')),
          h('button', {
            key: 'caret', type: 'button', className: 'dsh-dr-exportcaret', 'aria-label': t('format'), 'aria-haspopup': 'menu',
            'aria-expanded': menu === 'export', disabled: actionsDisabled || !hasReport,
            onClick: () => setMenu(menu === 'export' ? '' : 'export'),
          }, h(Icon, { name: 'down', size: 13 })),
          exportMenu,
        ]),
        h('button', {
          key: 'ics', type: 'button', className: 'dsh-dr-action', disabled: actionsDisabled || !hasReport,
          onClick: () => { setMenu(''); void exportIcs() },
        }, busy === 'ics' ? t('workingCalendar') : t('exportIcs')),
        h('button', {
          key: 'push', type: 'button', className: 'dsh-dr-action',
          disabled: actionsDisabled || !hasReport || !hasEnabledTarget,
          title: !hasEnabledTarget ? t('noEnabledTargets') : (hasReport ? undefined : t('errNoReport')),
          onClick: () => { setMenu(''); void pushIt() },
        }, busy === 'push' ? t('workingPush') : t('push')),
      ])

      // The "no enabled push target" hint is a block of its own *below* the
      // action row, not a child of it: as a flex item with flex-basis 100% it
      // became a fifth item that shoved the buttons off the left edge of the
      // nowrap row. It keeps the same content and the same condition.
      const actionNote = !hasEnabledTarget && loaded ? h('div', { key: 'note', className: 'dsh-dr-actionnote' }, [
        h('span', { key: 't' }, t('noEnabledTargets')),
        h('button', { key: 'go', type: 'button', className: 'dsh-dr-linkbtn', disabled: busy !== '', onClick: () => { setPane('targets'); switchView('manage') } }, t('goAddTarget')),
      ]) : null

      // 0.5.3: the summary is a read-only digest. Editing happens item by item
      // in the detail list below; the whole-report Markdown editor is only a
      // small optional link at the bottom of that card.
      // 0.6.0: new reports show the highlights band instead of the summary
      // band (the generator no longer emits 总结); old reports keep the old
      // band byte-for-byte, read-only and pencil-free, as historical data.
      const summaryEl = hasReport && !isNewReport
        ? h('div', { key: 'summary', className: 'dsh-dr-summarysection', 'data-report-edit': 'summary-readonly', 'data-summary-readonly': 'true' }, [
            h('div', { key: 'bar', className: 'dsh-dr-summarybar' }, [
              h('span', { key: 'label', className: 'dsh-dr-summarybartitle' }, t('summaryTitle')),
              h('span', { key: 'ro', className: 'dsh-dr-readonlytag', 'data-report-edit': 'readonly-tag' }, t('summaryReadonly')),
              record?.manualMarkdown ? h('span', { key: 'manual', className: 'dsh-dr-manualtag', 'data-report-edit': 'manual' }, t('reportManualBadge')) : null,
            ]),
            summaryRows.length === 0
              ? h('p', { key: 'empty', className: 'dsh-dr-catempty', style: { padding: '8px 0 0', textAlign: 'left' } }, t('summaryEmpty'))
              : h('ul', { key: 'list', className: 'dsh-dr-summarylist' }, summaryRows.map((row, i) => {
                const color = categoryColor(row.category, categories)
                const labelText = row.category ? (row.labelText || categoryName(row.category, t, categories)) : ''
                const isEmpty = row.points.length === 0 && row.meta.length === 0
                return h('li', { key: i, className: 'dsh-dr-summaryrow' + (row.category ? ` dsh-dr-cat-${row.category}` : '') }, [
                  h('span', { key: 'dot', className: 'dsh-dr-summarydot', style: { background: color } }),
                  h('div', { key: 'body', className: 'dsh-dr-summarybody' }, [
                    h('div', { key: 'head', className: 'dsh-dr-summaryhead' }, [
                      labelText ? h('span', { key: 'l', className: 'dsh-dr-summarylabel', style: row.category ? { color: categoryInk(row.category, categories) } : undefined }, labelText) : null,
                      row.meta.length > 0
                        ? h('span', { key: 'm', className: 'dsh-dr-summarymeta' }, row.meta)
                        : h('span', { key: 't', className: 'dsh-dr-summarytext' + (isEmpty ? ' is-empty' : '') }, inline(row.text, `sum-${i}`)),
                    ]),
                    row.points.length > 0
                      ? h('ul', { key: 'p', className: 'dsh-dr-summarypoints' }, row.points.map((point, j) => h('li', { key: j, className: 'dsh-dr-summarypoint' }, inline(point, `sum-${i}-${j}`))))
                      : null,
                  ]),
                ])
              }))
          ])
        : null

      // Per-item in-place editor (0.5.3): a textarea + error + save/cancel
      // that replaces just the one item being edited.
      const itemEditDisabled = itemBusy || busy !== '' || reportLoading || reportEditBusy || footerResetBusy
      const itemEditor = (kind, id) => h('div', {
        key: 'editor', className: 'dsh-dr-inlineeditor', 'data-report-edit-item': 'editor',
        'data-item-kind': kind === 'entry' ? 'manual' : 'md', 'data-item-key': id,
      }, [
        h('textarea', {
          key: 'input', id: `${uid}-itemedit-input`, className: 'dsh-dr-textarea dsh-dr-inlineinput',
          'data-report-edit-item': 'input', 'aria-label': t('itemEditLabel'), value: itemDraft, rows: 2,
          disabled: itemBusy || busy !== '' || reportLoading,
          onChange: (event) => {
            setItemDraft(String(event?.target?.value ?? ''))
            setItemError('')
          },
          onKeyDown: onItemEditKeyDown,
        }),
        itemError.length > 0
          ? h('p', { key: 'err', className: 'dsh-dr-sheeterror', 'data-report-edit-item': 'error', role: 'alert', 'aria-live': 'assertive' }, itemError)
          : null,
        h('div', { key: 'actions', className: 'dsh-dr-itemeditrow' }, [
          h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost dsh-dr-itemeditaction', 'data-report-edit-item': 'cancel', disabled: itemBusy || busy !== '' || reportLoading, onClick: cancelItemEdit }, t('cancel')),
          h('button', { key: 'save', type: 'button', className: 'dsh-dr-primary dsh-dr-itemeditaction', 'data-report-edit-item': 'save', disabled: itemBusy || busy !== '' || reportLoading, onClick: () => { void saveItemEdit() } }, itemBusy ? t('workingSave') : t('saveLabel')),
        ]),
      ])
      const itemButton = (kind, id, meta) => {
        // A screen reader hears which item this pencil edits, not just "edit".
        const snippet = String(meta?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 18)
        const editName = snippet.length > 0 ? `${t('itemEditAria')}：${snippet}` : t('itemEditAria')
        return h('button', {
          key: 'edit', id: kind === 'entry' ? `${uid}-entryedit-${id}` : `${uid}-itemedit-${id}`, type: 'button',
          className: 'dsh-dr-itemeditbtn', 'data-report-edit-item': 'edit',
          'data-item-kind': kind === 'entry' ? 'manual' : 'md', 'data-item-key': String(id),
          'aria-label': editName, title: editName, disabled: itemEditDisabled,
          onClick: () => startItemEdit(meta),
        }, h(Icon, { name: 'edit', size: 12 }))
      }
      // The editor follows the item it was opened on, even if a refresh moved
      // it to another position. The old line numbers stay in `itemEdit`, so a
      // save after such a move is still refused as stale (raw guard).
      const mdEdit = {
        active: itemEdit !== null && itemEdit.kind === 'md' ? itemEdit.id : '',
        editor: itemEditor,
        button: itemButton,
        isEditing: (id, meta) => {
          if (itemEdit === null || itemEdit.kind !== 'md') return false
          if (meta && typeof itemEdit.raw === 'string' && typeof meta.line === 'number' && meta.line >= 0) {
            const current = String(record?.markdown ?? '').split('\n')
            if (current.slice(meta.line, meta.endLine + 1).join('\n') === itemEdit.raw) return true
            if (current.join('\n').includes(itemEdit.raw)) return false
          }
          if (itemEdit.id === id) return true
          return false
        },
      }

      // ------------------------------------------------- 0.6.0 overview bands ---

      // One bullet row of a band: dot + text + optional source chip + pencil.
      // A placeholder sentence (the generated "nothing to distil" line) loses
      // its dot and its pencil; an unknown source gets no chip at all.
      const bandItemRow = (item, i, keyBase, chipKey) => {
        const text = String(item?.text ?? '')
        const isPlaceholder = isPlaceholderSentence(text)
        const meta = {
          kind: 'md', id: `${keyBase}:${i}`, text,
          line: typeof item?.line === 'number' ? item.line : -1,
          endLine: typeof item?.endLine === 'number' ? item.endLine : (typeof item?.line === 'number' ? item.line : -1),
          prefix: item?.prefix ?? '- ',
        }
        if (isPlaceholder) {
          return h('li', { key: i, className: 'dsh-dr-hlli dsh-dr-placeholder' }, h('span', { key: 't', className: 'dsh-dr-hltext' }, inline(text, `${keyBase}-${i}`)))
        }
        // An explicit chipKey wins; otherwise the line's own prefix decides
        // (完成待办：→ 待办, 提交 `hash` → 提交, a meeting line → 会议).
        const src = chipKey !== '' ? chipKey : sourceTagOf(text)
        const chip = src !== '' ? sourceTagLabel(src, t) : ''
        return h('li', { key: i, className: 'dsh-dr-hlli' + (mdEdit.isEditing(meta.id, meta) ? ' is-editing' : '') },
          mdEdit.isEditing(meta.id, meta)
            ? [mdEdit.editor('md', meta.id)]
            : [
                h('span', { key: 'dot', className: 'dsh-dr-hldot', 'aria-hidden': 'true' }),
                h('span', { key: 't', className: 'dsh-dr-hltext' }, inline(text, `${keyBase}-${i}`)),
                chip.length > 0 ? h('span', { key: 'chip', className: 'dsh-dr-srctag', 'data-src': src }, chip) : null,
                meta.line >= 0 ? mdEdit.button('md', meta.id, meta) : null,
              ].filter((node) => node !== null))
      }

      // 今日要点：the results-first band that replaced the old summary band.
      // The band is a summary, not a checklist (UI-060): at most
      // HIGHLIGHT_BAND_CAP rows, and when the day produced more than that a
      // trailing link button opens the 明细 and scrolls to it. Full text stays
      // reachable — the band never hides anything, it only refuses to list it.
      const shownHighlights = model.highlights.slice(0, HIGHLIGHT_BAND_CAP)
      const overflowCount = model.highlights.length - shownHighlights.length
      const highlightsBand = hasReport && isNewReport
        ? h('section', { key: 'highlights', className: 'dsh-dr-band dsh-dr-hlband', 'data-report-section': 'highlights' }, [
            h('div', { key: 'bar', className: 'dsh-dr-bandbar' }, [
              h('span', { key: 'title', className: 'dsh-dr-bandtitle' }, t('highlightsTitle')),
            ]),
            model.highlights.length === 0
              ? h('p', { key: 'empty', className: 'dsh-dr-catempty', style: { padding: '6px 0 0', textAlign: 'left' } }, t('summaryEmpty'))
              : [
                  h('ul', { key: 'list', className: 'dsh-dr-hllist' }, shownHighlights.map((item, i) => bandItemRow(item, i, `hl-${i}`, ''))),
                  overflowCount > 0
                    ? h('div', { key: 'more', className: 'dsh-dr-hlmore' }, [
                        h('button', {
                          key: 'btn', id: `${uid}-hl-more`, type: 'button', className: 'dsh-dr-linkbtn dsh-dr-hlmorebtn',
                          'data-report-more': 'detail', disabled: busy !== '' || reportLoading,
                          onClick: () => {
                            setDetailOpen(true)
                            // The fold head is in the DOM even while folded, so
                            // the scroll target exists in both states; next frame
                            // lets React mount the expanded panel first.
                            nextFrame(() => scrollIntoViewSafely(`${uid}-detailcard`))
                          },
                        }, fill(t('moreInDetail'), { n: overflowCount })),
                      ])
                    : null,
                ].filter((node) => node !== null),
          ])
        : null

      // 关键进展：done / doing / todo, sharing the detail groups' tone colours.
      // Empty buckets are simply not drawn (the generator skips them too).
      const progressBand = hasReport && isNewReport && (model.progress.done.length > 0 || model.progress.doing.length > 0 || model.progress.todo.length > 0)
        ? h('section', { key: 'progress', className: 'dsh-dr-band dsh-dr-progband', 'data-report-section': 'progress' }, [
            ...[['done', 'kindDone'], ['doing', 'kindActive'], ['todo', 'kindTodo']].map(([bucket, labelKey]) => {
              const items = model.progress[bucket]
              if (items.length === 0) return null
              const tone = bucket === 'done' ? 'done' : (bucket === 'doing' ? 'active' : 'todo')
              return h('div', { key: bucket, className: `dsh-dr-group dsh-dr-tone-${tone}`, 'data-bucket': bucket }, [
                h('div', { key: 'head', className: 'dsh-dr-grouphead' }, [
                  h('span', { key: 'icon', className: 'dsh-dr-gicon' }, h(Icon, { name: GROUP_ICON[tone] ?? 'dot', size: 12 })),
                  h('span', { key: 'title', className: 'dsh-dr-gtitle' }, t(labelKey)),
                  h('span', { key: 'count', className: 'dsh-dr-gcount' }, String(items.length)),
                ]),
                h('ul', { key: 'body', className: 'dsh-dr-hllist dsh-dr-gbody' }, items.map((item, i) => bandItemRow(item, i, `${bucket}-${i}`, ''))),
              ])
            }).filter((node) => node !== null),
          ])
        : null

      // 风险点：only when the generator emitted the section; danger colours,
      // no new palette entries.
      const riskBand = hasReport && isNewReport && model.risks.length > 0
        ? h('section', { key: 'risks', className: 'dsh-dr-band dsh-dr-riskband', 'data-report-section': 'risks' }, [
            h('div', { key: 'bar', className: 'dsh-dr-bandbar' }, [
              h('span', { key: 'icon', className: 'dsh-dr-gicon' }, h(Icon, { name: 'alert', size: 12 })),
              h('span', { key: 'title', className: 'dsh-dr-bandtitle' }, t('risksTitle')),
            ]),
            h('ul', { key: 'list', className: 'dsh-dr-hllist' }, model.risks.map((item, i) => bandItemRow(item, i, `risk-${i}`, ''))),
          ])
        : null

      const metaBits = hasReport
        ? [rangeText(record), typeof record.updatedAt === 'number' ? `${t('updatedAt')} ${clockKey(record.updatedAt)}` : ''].filter((bit) => bit.length > 0)
        : []
      const overviewMeta = metaBits.length > 0
        ? h('p', { key: 'meta', className: 'dsh-dr-updated' }, metaBits.join(' · '))
        : null

      const dateSelect = h('label', { key: 'pick', className: 'dsh-dr-dateselect', title: t('pickDate') }, [
        h(Icon, { key: 'i', name: 'calendar', size: 15 }),
        h('select', {
          key: 's', className: 'dsh-dr-datein', 'aria-label': t('pickDate'), value: date,
          disabled: busy !== '' || itemBusy || reportLoading || options.length === 0, onChange: (event) => chooseDate(event.target.value),
        }, options.map((option) => h('option', { key: option.value, value: option.value }, dayLabels[option.value]))),
      ])

      // 0.6.x L-02: on an empty day the date card keeps only its date head, a
      // hairline and the empty block — no stats, no action row, no push note.
      // The block carries the single primary 生成 action (and at most one ghost
      // for yesterday), so the page never shows four empty stat boxes nor two
      // generate buttons side by side. The block lives inside the overview card
      // (there is no separate empty card any more); the card gets
      // .dsh-dr-overview-empty so the CSS can draw the hairline separator.
      // A failed load is NOT an empty day: it keeps the old action row (all
      // buttons disabled) so the retry affordance and the disabled state are
      // still there.
      const reportFailed = bodyError !== null && bodyError.date === date
      const emptyInner = loaded && date.length > 0 && loadedDate === date && !hasReport && !reportFailed
        ? h('div', { key: 'empty', className: 'dsh-dr-empty' }, [
            h('h3', { key: 'title', className: 'dsh-dr-emptytitle' }, t('noReportHint')),
            h('p', { key: 'note', className: 'dsh-dr-emptytext' }, scheduleLine.length > 0 ? scheduleLine : t('emptyReport')),
            entriesFor === date && entries.length > 0
              ? h('p', { key: 'pend', className: 'dsh-dr-emptytext' }, fill(t('entriesPending'), { n: entries.length }))
              : null,
            h('div', { key: 'actions', className: 'dsh-dr-emptyactions' }, [
              h('button', {
                key: 'build', type: 'button', className: 'dsh-dr-primary', disabled: busy !== '' || !date,
                title: fill(t('buildForHint'), { date: shortDate(date) }),
                onClick: () => { void build(date) },
              }, fill(t('buildFor'), { date: shortDate(date) })),
              date === today
                ? (yesterdayReady
                    ? h('button', {
                        key: 'yd', type: 'button', className: 'dsh-dr-ghost', disabled: busy !== '', title: t('viewYesterdayHint'),
                        onClick: () => chooseDate(yesterday),
                      }, fill(t('viewYesterdayFor'), { date: shortDate(yesterday) }))
                    : h('button', {
                        key: 'yd', type: 'button', className: 'dsh-dr-ghost', disabled: busy !== '',
                        onClick: () => { void build(yesterday) },
                      }, fill(t('buildYesterdayFor'), { date: shortDate(yesterday) })))
                : null,
            ]),
          ])
        : null

      const overviewCard = h('section', { key: 'overview', className: 'dsh-dr-card dsh-dr-overview' + (emptyInner ? ' dsh-dr-overview-empty' : '') }, [
        h('div', { key: 'head', className: 'dsh-dr-datehead' }, [
          h('div', { key: 'lead', className: 'dsh-dr-datelead' }, [
            h('button', {
              key: 'prev', type: 'button', className: 'dsh-dr-iconbtn',
              'aria-label': fill(t('prevDayOn'), { date: shortDate(addDays(date, -1)) }),
              title: fill(t('prevDayOn'), { date: shortDate(addDays(date, -1)) }),
              disabled: busy !== '' || itemBusy || !date, onClick: () => chooseDate(addDays(date, -1)),
            }, h(Icon, { name: 'left', size: 17 })),
            h('h1', { key: 'title', className: 'dsh-dr-daytitle' }, longDate),
            h('span', { key: 'wd', className: 'dsh-dr-weekday' }, info.weekday),
            h('button', {
              key: 'next', type: 'button', className: 'dsh-dr-iconbtn',
              'aria-label': fill(t('nextDayOn'), { date: shortDate(addDays(date, 1)) }),
              title: fill(t('nextDayOn'), { date: shortDate(addDays(date, 1)) }),
              disabled: busy !== '' || itemBusy || !date || date >= today, onClick: () => chooseDate(addDays(date, 1)),
            }, h(Icon, { name: 'right', size: 17 })),
          ]),
          h('div', { key: 'tools', className: 'dsh-dr-datetools' }, [
            dateSelect,
            h('button', {
              key: 'today', type: 'button', className: 'dsh-dr-todaybtn', disabled: busy !== '' || itemBusy || !date || date === today,
              onClick: () => chooseDate(today),
            }, t('today')),
          ]),
        ]),
        // L-02: an empty day draws no stats and no action row — the empty
        // block below is the only thing with a button. A failed load keeps the
        // old (disabled) action row.
        hasReport || reportFailed ? statsEl : null,
        hasReport || reportFailed ? actionsEl : null,
        hasReport || reportFailed ? actionNote : null,
        highlightsBand,
        progressBand,
        riskBand,
        summaryEl,
        overviewMeta,
        emptyInner,
      ])

      // ---------------------------------------------------------- detail card ---

      const visibleEntries = entriesFor === date ? entries.filter((entry) => entry && typeof entry === 'object') : []
      const entryTabs = model.tabs.map((tab) => ({
        ...tab,
        count: tab.count + (categoryKeySet.has(tab.key) ? visibleEntries.filter((entry) => entry.category === tab.key).length : 0),
      }))
      const activeTab = entryTabs.find((tab) => tab.key === detailTab) ?? entryTabs.find((tab) => tab.count > 0) ?? entryTabs[0]

      const detailGroups = (tab) => {
        const base = tabGroups(tab)
        const list = base.groups.map((group) => ({ ...group, manual: [] }))
        if (categoryKeySet.has(tab.key) && visibleEntries.length > 0) {
          for (const [kind] of KIND_ORDER) {
            const mine = visibleEntries.filter((entry) => entry.kind === kind && entry.category === tab.key)
            if (mine.length === 0) continue
            const title = kindLabel(kind, t)
            const tone = groupTone(title)
            let group = list.find((item) => groupTone(item.title) === tone)
            if (!group) {
              group = { title, blocks: [], manual: [] }
              list.push(group)
            }
            group.manual.push(...mine)
          }
        }
        return { groups: list, loose: base.loose }
      }

      let detailBody = null
      if (reportLoading || (!loaded && date.length === 0)) {
        detailBody = h('div', { key: 'loading', className: 'dsh-dr-loading', role: 'status', 'aria-busy': 'true' }, [
          h('span', { key: 't', className: 'dsh-dr-loadingtext' }, t('loading')),
          h('div', { key: 'a', className: 'dsh-dr-skel', style: { width: '62%' } }),
          h('div', { key: 'b', className: 'dsh-dr-skel', style: { width: '88%' } }),
          h('div', { key: 'c', className: 'dsh-dr-skel', style: { width: '74%' } }),
        ])
      } else if (hasReport && activeTab) {
        const built = detailGroups(activeTab)
        const hasContent = built.groups.length > 0 || built.loose.length > 0
        detailBody = h('div', { key: 'detail', className: 'dsh-dr-detailbody' }, [
          built.loose.length > 0
            ? h('div', { key: 'loose', className: 'dsh-dr-prose dsh-dr-loose' }, built.loose.map((block, i) => renderBlock(block, `loose-${i}`, mdEdit)))
            : null,
          built.groups.length > 0
            ? h('div', { key: 'groups', className: 'dsh-dr-groups' }, built.groups.map((group, i) => {
                const tone = groupTone(group.title)
                const count = countBlocks(group.blocks) + group.manual.length
                return h('section', { key: i, className: `dsh-dr-group dsh-dr-tone-${tone}` }, [
                  h('div', { key: 'head', className: 'dsh-dr-grouphead' }, [
                    h('span', { key: 'icon', className: 'dsh-dr-gicon' }, h(Icon, { name: GROUP_ICON[tone] ?? 'dot', size: 12 })),
                    h('span', { key: 'title', className: 'dsh-dr-gtitle' }, group.title),
                    h('span', { key: 'count', className: 'dsh-dr-gcount' }, String(count)),
                  ]),
                  h('div', { key: 'body', className: 'dsh-dr-gbody dsh-dr-prose' }, [
                    ...group.blocks.map((block, j) => renderBlock(block, `g${i}-${j}`, mdEdit,
                      // 0.6.0: the 腾讯会议 group tags its lines as meetings.
                      group.title === '腾讯会议' ? 'meeting' : '',
                      group.title === '腾讯会议' ? t('srcMeeting') : '')),
                    group.manual.length > 0
                      ? h('ul', { key: 'manual', className: 'dsh-dr-list' }, group.manual.map((entry, j) => {
                          const eid = `entry:${entry.id}`
                          const activeEntry = itemEdit !== null && itemEdit.kind === 'entry' && itemEdit.entryId === entry.id
                          const meta = {
                            kind: 'entry', id: eid, entryId: entry.id, entryKind: entry.kind,
                            entryCategory: entry.category, text: entry.text, line: 0, endLine: 0, prefix: '',
                          }
                          return h('li', { key: entry.id ?? j, className: 'dsh-dr-li' + (activeEntry ? ' is-editing' : '') },
                            activeEntry
                              ? itemEditor('entry', eid)
                              : [h('span', { key: 't' }, inline(entry.text, `manual-${i}-${j}`)), itemButton('entry', entry.id, meta)].filter((node) => node !== null))
                        }))
                      : null,
                  ]),
                ])
              }))
            : null,
          !hasContent
            ? h('p', { key: 'empty', className: 'dsh-dr-catempty' }, fill(t('noCategoryItems'), { c: activeTab.label }))
            : null,
          entriesPending && entriesFor !== date
            ? h('p', { key: 'pending', className: 'dsh-dr-loadingline', role: 'status' }, t('entriesLoading'))
            : null,
          entriesError.length > 0
            ? h('div', { key: 'eerr', className: 'dsh-dr-inlineerror', role: 'alert' }, [
                h('span', { key: 't', className: 'dsh-dr-inlinerrtext' }, entriesError),
                h('button', { key: 'r', type: 'button', className: 'dsh-dr-linkbtn', onClick: retryEntries }, t('retry')),
              ])
            : null,
        ])
      }

      // 0.5.3: the optional whole-report Markdown editor (and the reset entry
      // once the text is hand-edited) lives at the bottom of the detail card,
      // out of the summary's way. Resetting asks in place, never by opening
      // the editor.
      const detailFoot = hasReport && activeTab
        ? h('div', { key: 'detailfoot', className: 'dsh-dr-detailfoot' }, [
            footerResetConfirm
              ? h('div', { key: 'resetq', className: 'dsh-dr-resetconfirm dsh-dr-detailreset' }, [
                  h('p', { key: 'q', className: 'dsh-dr-resetconfirmtext', 'data-report-edit': 'reset-question' }, t('reportResetConfirm')),
                  footerResetError.length > 0
                    ? h('p', { key: 'e', className: 'dsh-dr-sheeterror', 'data-report-edit': 'reset-error', role: 'alert', 'aria-live': 'assertive' }, footerResetError)
                    : null,
                  h('div', { key: 'b', className: 'dsh-dr-resetconfirmbtns' }, [
                    h('button', { key: 'no', id: `${uid}-detail-reset-cancel`, type: 'button', className: 'dsh-dr-ghost', 'data-report-edit': 'reset-cancel', disabled: footerResetBusy, onClick: cancelFooterReset }, t('cancel')),
                    h('button', { key: 'yes', id: `${uid}-detail-reset-confirm`, type: 'button', className: 'dsh-dr-danger-solid', 'data-report-edit': 'reset-confirm', disabled: footerResetBusy, onClick: () => { void confirmFooterReset() } }, footerResetBusy ? t('workingSave') : t('reportResetConfirmYes')),
                  ]),
                ])
              : [
                  h('button', {
                    key: 'adv', id: `${uid}-report-edit`, type: 'button', className: 'dsh-dr-linkbtn dsh-dr-advancedit',
                    'data-report-edit': 'open', 'aria-haspopup': 'dialog', 'aria-controls': `${uid}-reportedit`,
                    disabled: busy !== '' || reportLoading || itemBusy || reportEditBusy,
                    onClick: openReportEdit,
                  }, [h(Icon, { key: 'i', name: 'edit', size: 12 }), t('reportAdvancedEdit')]),
                  record?.manualMarkdown
                    ? h('button', {
                        key: 'reset', id: `${uid}-detail-reset`, type: 'button', className: 'dsh-dr-linkbtn dsh-dr-detailresetbtn',
                        'data-report-edit': 'reset-open', disabled: busy !== '' || reportLoading || itemBusy || reportEditBusy || footerResetBusy,
                        onClick: askFooterReset,
                      }, t('reportReset'))
                    : null,
                  h('span', { key: 'hint', className: 'dsh-dr-detailhint' }, t('detailEditHint')),
                ].filter((node) => node !== null),
          ])
        : null

      // 0.6.0: the 明细 fold head lives in the card and never folds away:
      // "＋ 记一条", the manual badge and the restore entry stay reachable
      // even while the record itself is collapsed. The fold button is always
      // rendered; its `aria-controls` only points at the panel while the
      // panel exists, so it never references a missing id.
      const detailFoldHead = hasReport && isNewReport
        ? h('div', { key: 'foldhead', className: 'dsh-dr-detailhead', 'data-report-foldhead': 'true' }, [
            h('button', {
              key: 'fold', id: `${uid}-detail-fold`, type: 'button', className: 'dsh-dr-detailfold',
              'aria-expanded': !detailIsFolded, 'aria-controls': detailIsFolded ? undefined : `${uid}-dp-${activeTab.key}`,
              disabled: busy !== '' || reportLoading,
              onClick: () => { setDetailOpen(detailIsFolded) },
            }, [
              h(Icon, { key: 'i', name: detailIsFolded ? 'right' : 'down', size: 13 }),
              h('span', { key: 'l' }, detailIsFolded ? t('detailFoldClose') : t('detailFoldOpen')),
            ]),
            h('span', { key: 'sum', className: 'dsh-dr-foldsum' }, model.detailFold ?? ''),
            record?.manualMarkdown
              ? h('span', { key: 'badge', className: 'dsh-dr-manualtag', 'data-report-edit': 'manual' }, t('reportManualBadge'))
              : null,
            record?.manualMarkdown
              ? h('button', {
                  key: 'reset', id: `${uid}-fold-reset`, type: 'button', className: 'dsh-dr-linkbtn dsh-dr-detailresetbtn',
                  'data-report-edit': 'reset-open', disabled: busy !== '' || reportLoading || itemBusy || reportEditBusy || footerResetBusy,
                  onClick: askFooterReset,
                }, t('reportReset'))
              : null,
            h('button', {
              key: 'add', id: `${uid}-fold-add`, type: 'button', className: 'dsh-dr-addbtn',
              disabled: busy !== '' || !date, onClick: () => openSheet('fold'),
            }, t('addEntryOpen')),
          ])
        : null

      const detailTabsBar = hasReport && activeTab
        ? h('div', { key: 'bar', className: 'dsh-dr-tabsbar' }, [
            h('div', { key: 'tabs', className: 'dsh-dr-tabs', role: 'tablist', 'aria-label': t('tabsLabel') }, entryTabs.map((tab, index) => {
              const active = tab.key === activeTab.key
              // The underline carries the category's own colour, so built-ins,
              // renamed categories and user-defined ones all read correctly.
              const accent = active && categoryKeySet.has(tab.key) ? categoryColor(tab.key, categories) : ''
              const accentInk = active && categoryKeySet.has(tab.key) ? categoryInk(tab.key, categories) : ''
              return h('button', {
                key: tab.key, id: `${uid}-dt-${tab.key}`, type: 'button', role: 'tab', 'data-cat': tab.key,
                className: 'dsh-dr-tab' + (active ? ' is-on' : ''), 'aria-selected': active,
                style: accent.length > 0 ? { borderBottomColor: accent } : undefined,
                'aria-controls': `${uid}-dp-${tab.key}`, tabIndex: active ? 0 : -1,
                onClick: () => setDetailTab(tab.key),
                onKeyDown: (event) => handleTabKey(event, entryTabs, index, `${uid}-dt-`, setDetailTab),
              }, [
                h('span', { key: 'l' }, tab.label),
                h('span', { key: 'c', className: 'dsh-dr-tabcount', style: accentInk.length > 0 ? { color: accentInk } : undefined }, String(tab.count)),
              ])
            })),
            // 0.6.1: new reports keep their ＋ 记一条 in the always-present fold
            // head (detailFoldHead, `${uid}-fold-add`), so the tabs bar must not
            // render a second one — that duplicate was the 0.6.0 walk-through
            // bug. Old (0.5.x) reports have no fold head, so the tabs bar stays
            // their only add-entry button.
            isNewReport
              ? null
              : h('button', {
                  key: 'add', id: `${uid}-add-read`, type: 'button', className: 'dsh-dr-addbtn',
                  disabled: busy !== '' || !date, onClick: () => openSheet('read'),
                }, t('addEntryOpen')),
          ])
        : null

      // A folded new report keeps only the fold head: the tabs, panel and
      // footer are out of the DOM, so no tab focus or panel landmark leaks
      // while collapsed. Old reports keep the old full card untouched.
      const detailCard = hasReport && activeTab ? h('section', { key: 'detail', id: `${uid}-detailcard`, className: 'dsh-dr-card dsh-dr-detail' },
        detailIsFolded
          ? [detailFoldHead]
          : [
              detailFoldHead,
              detailTabsBar,
              h('div', { key: 'panel', id: `${uid}-dp-${activeTab.key}`, role: 'tabpanel', 'aria-labelledby': `${uid}-dt-${activeTab.key}` }, detailBody),
              detailFoot,
            ]) : null

      const loadingCard = (!hasReport && (reportLoading || (!loaded && date.length === 0)))
        ? h('section', { key: 'loading', className: 'dsh-dr-card dsh-dr-loadcard' }, h('div', { className: 'dsh-dr-loading', role: 'status', 'aria-busy': 'true' }, [
            h('span', { key: 't', className: 'dsh-dr-loadingtext' }, t('loading')),
            h('div', { key: 'a', className: 'dsh-dr-skel', style: { width: '62%' } }),
            h('div', { key: 'b', className: 'dsh-dr-skel', style: { width: '88%' } }),
            h('div', { key: 'c', className: 'dsh-dr-skel', style: { width: '74%' } }),
          ]))
        : null

      const reportErrorCard = bodyError && bodyError.date === date
        ? h('section', { key: 'err', className: 'dsh-dr-card dsh-dr-loadcard' }, h('div', { className: 'dsh-dr-inlineerror', role: 'alert', style: { marginTop: 0 } }, [
            h('span', { key: 't', className: 'dsh-dr-inlinerrtext' }, describeError(bodyError.cause, t)),
            h('button', { key: 'r', type: 'button', className: 'dsh-dr-linkbtn dsh-dr-retry', onClick: retryReport }, t('retry')),
          ]))
        : null

      // L-02: the empty block moved into the overview card (emptyInner), so
      // there is no separate empty card any more — one card, one hairline.
      const footerLines = hasReport && (scheduleLine.length > 0 || pushLine.length > 0)
        ? h('footer', { key: 'footer', className: 'dsh-dr-footer' }, [
            scheduleLine.length > 0 ? h('div', { key: 'sch' }, scheduleLine) : null,
            pushLine.length > 0 ? h('div', { key: 'push' }, pushLine) : null,
          ])
        : null

      // L-03: with no detail card the grid is single-column; when a report is
      // folded the detail card is a thin fold head only, so the grid also goes
      // single-column and the overview takes the full width instead of leaving
      // a ~400px×700px blank second column. Expanding restores 340px+1fr.
      const readView = h('div', { key: 'read', className: 'dsh-dr-read' }, [
        heatCard,
        h('div', { key: 'grid', className: 'dsh-dr-readgrid' + (!detailCard ? ' is-single' : (detailIsFolded ? ' is-folded' : '')) }, [overviewCard, detailCard].filter(Boolean)),
        loadingCard,
        reportErrorCard,
        footerLines,
      ])

      // ---------------------------------------------------------- settings view ---

      const tmeetStatus = () => {
        const last = tmeet?.last ?? null
        // A finished sign-in replaces the stale "not signed in" failure (or any
        // other failure from before the login) with the green hint. A healthy
        // last sync keeps its own wording.
        const lastOk = last !== null && typeof last === 'object' && last.ok === true && last.code !== 'not-logged-in'
        if (tmeetLoginState === 'done' && !lastOk) return { tone: 'ok', text: t('tmeetLoginDone') }
        if (last === null || typeof last !== 'object') return { tone: 'off', text: t('tmeetNotSynced') }
        if (last.ok === true) {
          if (typeof last.count === 'number') return { tone: 'ok', text: fill(t('tmeetOkCount'), { count: last.count }) }
          if (typeof last.at === 'number') return { tone: 'ok', text: fill(t('tmeetOkTime'), { time: clockKey(last.at) }) }
          return { tone: 'ok', text: t('tmeetOk') }
        }
        if (last.code === 'not-logged-in') return { tone: 'bad', text: t('tmeetNotLoggedIn') }
        if (last.code === 'not-installed') return { tone: 'bad', text: t('tmeetNotInstalled') }
        // For a known failure code show a friendly sentence; only a truly unknown
        // error falls back to the raw server string.
        if (last.code === 'auth-expired') return { tone: 'bad', text: fill(t('tmeetFailed'), { error: t('tmeetAuthExpired') }) }
        const reason = typeof last.error === 'string' && last.error.trim().length > 0
          ? last.error.trim()
          : (typeof last.code === 'string' && last.code.length > 0 ? last.code : t('tmeetUnknownError'))
        return { tone: 'bad', text: fill(t('tmeetFailed'), { error: reason }) }
      }
      const tmeetState = tmeetStatus()
      const managePanes = [
        { key: 'entries', label: t('entries'), count: entries.length },
        { key: 'repos', label: t('repos'), count: repos.length },
        { key: 'categories', label: t('categoriesTab'), count: categories.length },
        { key: 'targets', label: t('targets'), count: targets.length },
        // The tab badge is only an item count. Status (on/off) and the scheduled
        // time already have a dedicated status line inside each pane, so the
        // meeting/schedule/export tabs carry no badge at all.
        { key: 'tmeet', label: t('tabTmeet'), count: '' },
        { key: 'schedule', label: t('tabSchedule'), count: '' },
        { key: 'storage', label: t('tabStorage'), count: '' },
      ]
      const activePane = managePanes.find((item) => item.key === pane) ?? managePanes[0]

      const paneHead = (title, hint, actions) => h('div', { key: 'head', className: 'dsh-dr-panehead' }, [
        h('div', { key: 'text', className: 'dsh-dr-paneheadtext' }, [
          h('h3', { key: 'title', className: 'dsh-dr-panetitle' }, title),
          h('p', { key: 'hint', className: 'dsh-dr-panehint' }, hint),
        ]),
        h('div', { key: 'actions', className: 'dsh-dr-paneactions' }, actions),
      ])

      // The storage pane: database metadata (path, size, row counts), the data
      // folder setting (0.7.0: view, change with an explicit move confirmation,
      // restore default, or a locked explanation under an env override) plus the
      // export folder setting. All values come from GET storage / config; no
      // table contents or secrets are requested or shown.
      const formatBytes = (value) => {
        const n = typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
        if (n === null) return '—'
        if (n < 1024) return `${n} B`
        if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
        return `${(n / (1024 * 1024)).toFixed(1)} MB`
      }
      const countOf = (counts, key) => {
        const n = counts !== null && typeof counts === 'object' ? counts[key] : undefined
        return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? String(n) : '—'
      }
      const storagePane = (() => {
        const info = storage !== undefined && storage !== null && typeof storage === 'object' ? storage : null
        const dbPath = info !== null && typeof info.dbPath === 'string' ? info.dbPath : ''
        const dbExists = info !== null && info.exists === true
        const counts = info !== null && info.counts !== null && typeof info.counts === 'object' ? info.counts : null
        const exportDir = info !== null && typeof info.exportDir === 'string'
          ? info.exportDir
          : (settings !== undefined && typeof settings.exportDir === 'string' ? settings.exportDir : '')
        const exportIsDefault = info !== null && info.exportDirIsDefault === true
        const canEditExportDir = settings !== undefined
        // ---- data folder (0.7.0) ----
        const dataDir = info !== null && typeof info.dataDir === 'string' && info.dataDir.length > 0
          ? info.dataDir
          : (dbPath !== '' ? dbPath.replace(/[\\/][^\\/]*$/, '') : '')
        const defaultDataDir = info !== null && typeof info.defaultDataDir === 'string' ? info.defaultDataDir : ''
        const dataDirIsDefault = info !== null && info.dataDirIsDefault === true
        // Only a true dataDirCustom marks a custom folder: under an env override
        // the backend reports both flags false, and that is neither tag.
        const dataDirIsCustom = info !== null && (info.dataDirCustom === true
          || (typeof info.dataDirCustom === 'string' && info.dataDirCustom.trim().length > 0))
        const dataDirTag = dataDirIsDefault ? t('dbDataDirDefaultTag') : (dataDirIsCustom ? t('dbDataDirCustomTag') : '')
        const canEditDataDir = info !== null && info.dataDirEditable === true
        const envLocked = info !== null && (info.envOverride === true
          || (typeof info.envOverride === 'string' && info.envOverride.trim().length > 0))
        // The data-folder controls exist only when the host reports the
        // 0.7.0 storage fields (GET storage: dataDir, dataDirEditable, ...).
        // A host that only sends the old metadata keeps the old pane as-is.
        const hasDataDirSettings = info !== null && typeof info.dataDir === 'string'
        const dataDirControls = []
        if (!hasDataDirSettings) {
          // nothing to show: the pane keeps its pre-0.7.0 shape
        } else {
          if (dataDir !== '') {
            dataDirControls.push(h('div', { key: 'dd-current', className: 'dsh-dr-storagefield' }, [
              h('span', { key: 'l', className: 'dsh-dr-storagelabel' }, t('dbDataDirCurrent')),
              h('p', { key: 'v', className: 'dsh-dr-storagevalue' }, dataDirTag !== '' ? `${dataDir} · ${dataDirTag}` : dataDir),
            ]))
          }
          if (!dataDirEditing) {
            if (canEditDataDir) {
              dataDirControls.push(h('div', { key: 'dd-actions', className: 'dsh-dr-storageactions' }, [
                h('button', {
                  key: 'edit', type: 'button', className: 'dsh-dr-linkbtn', disabled: dataDirBusy,
                  onClick: () => {
                    setDataDirDraft(dataDir)
                    setDataDirError('')
                    setDataDirNotice('')
                    setDataDirConfirm('')
                    setDataDirEditing(true)
                  },
                }, t('dbDataDirEditLink')),
                !dataDirIsDefault ? h('button', {
                  key: 'reset', type: 'button', className: 'dsh-dr-linkbtn', disabled: dataDirBusy,
                  onClick: () => { requestResetDataDir() },
                }, t('dbDataDirResetLink')) : null,
              ]))
            }
          } else {
            dataDirControls.push(h('div', { key: 'dd-field', className: 'dsh-dr-storagefield' }, [
              h('label', { key: 'l', htmlFor: `${uid}-data-dir`, className: 'dsh-dr-storagelabel' }, t('dbDataDirLabel')),
              h('input', {
                key: 'i', id: `${uid}-data-dir`, type: 'text', className: 'dsh-dr-input', value: dataDirDraft,
                placeholder: defaultDataDir !== '' ? fill(t('dbDataDirPlaceholder'), { dir: defaultDataDir }) : t('dbDataDirPlaceholderGeneric'),
                disabled: dataDirBusy || !canEditDataDir, spellCheck: false, 'aria-label': t('dbDataDirLabel'),
                onChange: (event) => {
                  setDataDirDraft(String(event.target.value ?? ''))
                  setDataDirError('')
                  setDataDirNotice('')
                  setDataDirConfirm('')
                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') {
                    if (typeof event.preventDefault === 'function') event.preventDefault()
                    requestSaveDataDir()
                  } else if (event.key === 'Escape') {
                    if (typeof event.preventDefault === 'function') event.preventDefault()
                    if (dataDirBusy) return
                    setDataDirDraft(dataDir)
                    setDataDirError('')
                    setDataDirNotice('')
                    setDataDirConfirm('')
                    setDataDirEditing(false)
                  }
                },
              }),
              h('div', { key: 'btns', className: 'dsh-dr-storageactions' }, [
                h('button', {
                  key: 'save', type: 'button', className: 'dsh-dr-primary', disabled: dataDirBusy || !canEditDataDir,
                  onClick: () => { requestSaveDataDir() },
                }, dataDirBusy ? t('dbDataDirSaving') : t('dbDataDirSave')),
                !dataDirIsDefault ? h('button', {
                  key: 'reset', type: 'button', className: 'dsh-dr-ghost', disabled: dataDirBusy,
                  onClick: () => { requestResetDataDir() },
                }, t('dbDataDirResetLink')) : null,
                h('button', {
                  key: 'cancel', type: 'button', className: 'dsh-dr-ghost', disabled: dataDirBusy,
                  onClick: () => {
                    setDataDirDraft(dataDir)
                    setDataDirError('')
                    setDataDirNotice('')
                    setDataDirConfirm('')
                    setDataDirEditing(false)
                  },
                }, t('cancel')),
              ]),
            ]))
          }
          // The move waits here for an explicit yes: the copy-and-verify steps
          // and the cleanup of the old file are spelled out before anything is
          // sent to the host.
          if (dataDirConfirm !== '') {
            const target = dataDirConfirm === 'reset'
              ? (defaultDataDir !== '' ? defaultDataDir : dataDir)
              : dataDirDraft.trim()
            dataDirControls.push(h('div', {
              key: 'dd-confirm', className: 'dsh-dr-confirm', role: 'group', 'aria-label': t('dbDataDirLabel'),
            }, [
              h('span', { key: 't', className: 'dsh-dr-confirmtext' }, dataDirConfirm === 'reset'
                ? fill(t('dbDataDirConfirmReset'), { dir: target })
                : fill(t('dbDataDirConfirmSave'), { dir: target })),
              h('button', {
                key: 'yes', type: 'button', className: 'dsh-dr-primary', disabled: dataDirBusy,
                onClick: () => { void (dataDirConfirm === 'reset' ? resetDataDir() : saveDataDir()) },
              }, dataDirBusy ? t('dbDataDirSaving') : t('dbDataDirConfirmYes')),
              h('button', {
                key: 'no', type: 'button', className: 'dsh-dr-ghost', disabled: dataDirBusy,
                onClick: () => { setDataDirConfirm('') },
              }, t('cancel')),
            ]))
          }
          if (!canEditDataDir) {
            dataDirControls.push(h('p', { key: 'dd-locked', className: 'dsh-dr-storagefoot' }, envLocked ? t('dbDataDirEnvLocked') : t('dbDataDirReadOnly')))
          }
        }
        if (dataDirError !== '') dataDirControls.push(h('p', { key: 'dd-error', className: 'dsh-dr-storageerror', role: 'alert' }, dataDirError))
        if (dataDirNotice !== '') dataDirControls.push(h('p', { key: 'dd-notice', className: 'dsh-dr-storagenotice', role: 'status' }, dataDirNotice))
        const countRows = [
          ['reports', t('dbCountReports')],
          ['entries', t('dbCountEntries')],
          ['repos', t('dbCountRepos')],
          ['targets', t('dbCountTargets')],
          ['schedule', t('dbCountSchedule')],
          ['tmeet', t('dbCountTmeet')],
          ['preferences', t('dbCountPreferences')],
        ]
        return h('section', {
          key: 'storage', id: `${uid}-mp-storage`, role: 'tabpanel', 'aria-labelledby': `${uid}-mt-storage`,
          className: 'dsh-dr-card dsh-dr-pane dsh-dr-schedpane',
        }, [
          paneHead(t('storageTitle'), t('storageHint'), null),
          h('div', { key: 'body', className: 'dsh-dr-storage' }, [
            h('div', { key: 'db', className: 'dsh-dr-storageblock' }, [
              h('h4', { key: 'title', className: 'dsh-dr-storageblocktitle' }, t('dbBlockTitle')),
              info === null && storageLoading ? h('p', { key: 'loading', className: 'dsh-dr-storagefoot' }, t('dbLoading')) : null,
              storageError !== '' ? h('p', { key: 'error', className: 'dsh-dr-storageerror', role: 'alert' }, storageError) : null,
              dbPath !== '' ? h('div', { key: 'pathrow', className: 'dsh-dr-storagefield' }, [
                h('span', { key: 'l', className: 'dsh-dr-storagelabel' }, t('dbPathLabel')),
                h('p', { key: 'v', className: 'dsh-dr-storagevalue' }, dbPath),
              ]) : null,
              info !== null && info.exists === false ? h('p', { key: 'missing', className: 'dsh-dr-storagefoot' }, t('dbPathMissing')) : null,
              dbExists ? h('div', { key: 'sizerow', className: 'dsh-dr-storagefield' }, [
                h('span', { key: 'l', className: 'dsh-dr-storagelabel' }, t('dbSizeLabel')),
                h('p', { key: 'v', className: 'dsh-dr-storagevalue' }, formatBytes(info.sizeBytes)),
              ]) : null,
              dbExists ? h('ul', { key: 'counts', className: 'dsh-dr-storagechips', 'aria-label': t('dbRowsLabel') }, countRows.map(([key, label]) => h('li', { key, className: 'dsh-dr-storagechip' }, [
                h('span', { key: 'l' }, label),
                h('b', { key: 'v' }, countOf(counts, key)),
              ]))) : null,
              h('div', { key: 'actions', className: 'dsh-dr-storageactions' }, [
                h('button', {
                  key: 'refresh', type: 'button', className: 'dsh-dr-ghost', disabled: storageLoading,
                  onClick: () => { setStorageNotice(''); void loadStorage() },
                }, storageLoading ? t('dbLoading') : t('dbRefresh')),
                dbPath !== '' ? h('button', {
                  key: 'copy', type: 'button', className: 'dsh-dr-ghost',
                  onClick: () => { void copyStoragePath(dbPath) },
                }, t('dbCopyPath')) : null,
                dbExists ? h('button', {
                  key: 'reveal', type: 'button', className: 'dsh-dr-linkbtn',
                  onClick: () => { void revealStorage('db') },
                }, t('dbOpenFinder')) : null,
              ]),
              storageNotice !== '' ? h('p', { key: 'notice', className: 'dsh-dr-storagenotice', role: 'status' }, storageNotice) : null,
              h('p', { key: 'hint', className: 'dsh-dr-storagefoot' }, t('dbHint')),
            ]),
            hasDataDirSettings ? h('div', { key: 'datadir', className: 'dsh-dr-storageblock' }, [
              h('h4', { key: 'title', className: 'dsh-dr-storageblocktitle' }, t('dbDataDirLabel')),
              ...dataDirControls,
              h('p', { key: 'hint', className: 'dsh-dr-storagefoot' }, t('dbDataDirHint')),
            ]) : null,
            h('div', { key: 'exportdir', className: 'dsh-dr-storageblock' }, [
              h('h4', { key: 'title', className: 'dsh-dr-storageblocktitle' }, t('dbExportDirLabel')),
              // Main view: the current destination as one friendly line plus
              // "Open folder". The text input only appears when the reader opts
              // into a custom path (default state hides it entirely).
              !exportDirEditing ? h('p', { key: 'current', className: 'dsh-dr-storagefoot' }, [
                exportIsDefault ? t('dbExportDirDefault') : t('dbExportDirCurrent'),
                h('span', { key: 'v', className: 'dsh-dr-storagevalue' }, exportDir.length > 0 ? exportDir : '—'),
              ]) : null,
              !exportDirEditing ? h('div', { key: 'actions', className: 'dsh-dr-storageactions' }, [
                h('button', {
                  key: 'reveal', type: 'button', className: 'dsh-dr-ghost', disabled: !canEditExportDir,
                  onClick: () => { void revealStorage('exportDir') },
                }, t('dbRevealDir')),
                canEditExportDir ? h('button', {
                  key: 'customize', type: 'button', className: 'dsh-dr-linkbtn',
                  onClick: () => {
                    setExportDirDraft(exportIsDefault ? '' : exportDir)
                    setExportDirError('')
                    setExportDirNotice('')
                    setExportDirEditing(true)
                  },
                }, exportIsDefault ? t('dbExportDirCustomize') : t('dbExportDirEditLink')) : null,
                !exportIsDefault && canEditExportDir ? h('button', {
                  key: 'reset', type: 'button', className: 'dsh-dr-linkbtn', disabled: exportDirBusy,
                  onClick: () => { void resetExportDir() },
                }, t('dbExportDirResetLink')) : null,
              ]) : null,
              exportDirEditing ? h('div', { key: 'field', className: 'dsh-dr-storagefield' }, [
                h('label', { key: 'l', htmlFor: `${uid}-export-dir`, className: 'dsh-dr-storagelabel' }, t('dbExportDirLabel')),
                h('input', {
                  key: 'i', id: `${uid}-export-dir`, type: 'text', className: 'dsh-dr-input', value: exportDirDraft,
                  placeholder: t('dbExportDirPlaceholder'), disabled: exportDirBusy || !canEditExportDir, spellCheck: false,
                  'aria-label': t('dbExportDirLabel'),
                  onChange: (event) => {
                    setExportDirDraft(String(event.target.value ?? ''))
                    setExportDirError('')
                    setExportDirNotice('')
                  },
                }),
                h('div', { key: 'btns', className: 'dsh-dr-storageactions' }, [
                  h('button', {
                    key: 'save', type: 'button', className: 'dsh-dr-primary', disabled: exportDirBusy || !canEditExportDir,
                    onClick: () => { void saveExportDir() },
                  }, exportDirBusy ? t('dbExportDirSaving') : (exportDirDraft.trim().length === 0 ? t('dbExportDirSaveDefault') : t('dbExportDirSave'))),
                  canEditExportDir ? h('button', {
                    key: 'cancel', type: 'button', className: 'dsh-dr-ghost', disabled: exportDirBusy,
                    onClick: () => {
                      setExportDirDraft(exportIsDefault ? '' : exportDir)
                      setExportDirError('')
                      setExportDirNotice('')
                      setExportDirEditing(false)
                    },
                  }, t('cancel')) : null,
                ]),
              ]) : null,
              h('p', { key: 'hint', className: 'dsh-dr-storagefoot' }, t('dbExportDirHint')),
              !canEditExportDir ? h('p', { key: 'readonly', className: 'dsh-dr-storagefoot' }, t('dbExportDirReadOnly')) : null,
              exportDirWarn !== '' ? h('p', { key: 'warn', className: 'dsh-dr-storagewarn', role: 'status' }, exportDirWarn) : null,
              exportDirError !== '' ? h('p', { key: 'error', className: 'dsh-dr-storageerror', role: 'alert' }, exportDirError) : null,
              exportDirNotice !== '' ? h('p', { key: 'notice', className: 'dsh-dr-storagenotice', role: 'status' }, exportDirNotice) : null,
            ]),
          ]),
        ])
      })()

      const renderRemove = (key, onRemove, workingKey) => {
        if (confirm === key) {
          return h('div', { key: 'confirm-' + key, className: 'dsh-dr-confirm' }, [
            h('span', { key: 't', className: 'dsh-dr-confirmtext' }, t('confirmRemove')),
            h('button', { key: 'c', type: 'button', className: 'dsh-dr-ghost', disabled: busy !== '', onClick: () => setConfirm('') }, t('cancel')),
            h('button', { key: 'd', type: 'button', className: 'dsh-dr-danger-solid', disabled: busy !== '', onClick: () => { void onRemove() } }, busy === workingKey ? t('workingRemove') : t('remove')),
          ])
        }
        return h('button', {
          key: 'remove-' + key, type: 'button', className: 'dsh-dr-linkbtn dsh-dr-danger', disabled: busy !== '',
          onClick: () => setConfirm(key),
        }, t('remove'))
      }

      const renderEntriesList = () => {
        if (entriesPending || (entriesFor !== date && date)) {
          return h('p', { key: 'loading', className: 'dsh-dr-loadingline', role: 'status' }, t('entriesLoading'))
        }
        if (entriesError.length > 0) {
          return h('div', { key: 'err', className: 'dsh-dr-inlineerror', role: 'alert' }, [
            h('span', { key: 't', className: 'dsh-dr-inlinerrtext' }, entriesError),
            h('button', { key: 'r', type: 'button', className: 'dsh-dr-linkbtn', onClick: retryEntries }, t('retry')),
          ])
        }
        if (entries.length === 0) return h('p', { key: 'empty', className: 'dsh-dr-emptyline' }, t('entriesEmpty'))
        return entries.map((entry) => {
          const removeKey = 'entry:' + entry.id
          const confirming = confirm === removeKey
          const editing = editId === entry.id
          if (editing) {
            return h('div', { key: entry.id, className: 'dsh-dr-item dsh-dr-itemediting' }, [
              h('form', {
                key: 'edit', className: 'dsh-dr-editform', 'aria-label': t('entryEdit'),
                onSubmit: (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); void saveEditEntry() },
              }, [
                h('label', { key: 'lb', className: 'dsh-dr-fieldlabel', htmlFor: `${uid}-edit-text` }, t('entryTextLabel')),
                h('textarea', {
                  key: 'ta', id: `${uid}-edit-text`, className: 'dsh-dr-textarea', value: editText, rows: 3, maxLength: 500,
                  placeholder: t('entryPlaceholder'), disabled: editBusy,
                  onChange: (event) => { setEditText(String(event?.target?.value ?? '')); setEditError('') },
                  onKeyDown: (event) => {
                    if (event?.key === 'Enter' && (event.metaKey === true || event.ctrlKey === true)) {
                      if (typeof event.preventDefault === 'function') event.preventDefault()
                      void saveEditEntry()
                    }
                  },
                }),
                h('div', { key: 'fields', className: 'dsh-dr-editfields' }, [
                  h('label', { key: 'kind', className: 'dsh-dr-editfield' }, [
                    h('span', { key: 'l', className: 'dsh-dr-fieldlabel' }, t('sheetKindLabel')),
                    h('select', {
                      key: 's', className: 'dsh-dr-select', value: editKind, disabled: editBusy, 'aria-label': t('sheetKindLabel'),
                      onChange: (event) => { setEditKind(String(event?.target?.value ?? 'done')); setEditError('') },
                    }, KIND_ORDER.map(([kind, labelKey]) => h('option', { key: kind, value: kind }, t(labelKey)))),
                  ]),
                  h('label', { key: 'cat', className: 'dsh-dr-editfield' }, [
                    h('span', { key: 'l', className: 'dsh-dr-fieldlabel' }, t('sheetCategoryLabel')),
                    h('select', {
                      key: 's', className: 'dsh-dr-select', value: editCategory, disabled: editBusy, 'aria-label': t('sheetCategoryLabel'),
                      onChange: (event) => { setEditCategory(String(event?.target?.value ?? '')); setEditError('') },
                    }, categories.map((cat) => h('option', { key: cat.key, value: cat.key }, categoryName(cat.key, t, categories)))),
                  ]),
                ]),
                editError.length > 0 ? h('p', { key: 'err', className: 'dsh-dr-sheeterror', role: 'alert' }, editError) : null,
                h('div', { key: 'actions', className: 'dsh-dr-formactions' }, [
                  h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost', disabled: editBusy, onClick: cancelEditEntry }, t('cancel')),
                  h('button', { key: 'save', type: 'submit', className: 'dsh-dr-primary', disabled: editBusy || editText.trim().length === 0 }, editBusy ? t('workingSave') : t('entrySave')),
                ]),
              ]),
            ])
          }
          return h('div', { key: entry.id, className: 'dsh-dr-item' }, [
            h('div', { key: 'm', className: 'dsh-dr-itemmain' }, [
              h('div', { key: 't', className: 'dsh-dr-itemtitle' }, entry.text),
              h('div', { key: 'meta', className: 'dsh-dr-entrymeta' }, [
                h('span', { key: 'kind', className: 'dsh-dr-tag' }, kindLabel(entry.kind, t)),
                entry.category && categoryKeySet.has(entry.category)
                  ? h('span', { key: 'cat', className: 'dsh-dr-tag' }, [
                      h('span', { key: 'd', className: 'dsh-dr-dot', style: { background: categoryColor(entry.category, categories) } }),
                      h('span', { key: 'l' }, categoryName(entry.category, t, categories)),
                    ])
                  : null,
              ]),
            ]),
            confirming ? null : h('div', { key: 's', className: 'dsh-dr-itemside' }, [
              h('button', {
                key: 'edit', id: `${uid}-edit-${entry.id}`, type: 'button', className: 'dsh-dr-linkbtn',
                disabled: busy !== '' || editBusy, onClick: () => startEditEntry(entry),
              }, t('entryEdit')),
              renderRemove(removeKey, () => removeEntry(entry.id), 'removeEntry'),
            ]),
            confirming ? h('div', { key: 'c', className: 'dsh-dr-confirmrow' }, renderRemove(removeKey, () => removeEntry(entry.id), 'removeEntry')) : null,
          ])
        })
      }

      const entriesPane = h('section', { key: 'entries', id: `${uid}-mp-entries`, role: 'tabpanel', 'aria-labelledby': `${uid}-mt-entries`, className: 'dsh-dr-card dsh-dr-pane' }, [
        paneHead(t('entries'), t('entriesHint'), h('button', {
          key: 'add', id: `${uid}-add-manage`, type: 'button', className: 'dsh-dr-addbtn', disabled: busy !== '' || !date,
          onClick: () => openSheet('manage'),
        }, t('addEntryOpen'))),
        h('div', { key: 'date', className: 'dsh-dr-dateband' }, [
          h('span', { key: 'l', className: 'dsh-dr-datebandlabel' }, t('entryDateLabel')),
          h('button', {
            key: 'prev', type: 'button', className: 'dsh-dr-iconbtn',
            'aria-label': fill(t('prevDayOn'), { date: shortDate(addDays(date, -1)) }),
            title: fill(t('prevDayOn'), { date: shortDate(addDays(date, -1)) }),
            disabled: busy !== '' || !date, onClick: () => chooseDate(addDays(date, -1)),
          }, h(Icon, { name: 'left', size: 16 })),
          h('span', { key: 'cur', className: 'dsh-dr-datebandcur' }, date ? `${longDate} ${info.weekday}` : '…'),
          h('button', {
            key: 'next', type: 'button', className: 'dsh-dr-iconbtn',
            'aria-label': fill(t('nextDayOn'), { date: shortDate(addDays(date, 1)) }),
            title: fill(t('nextDayOn'), { date: shortDate(addDays(date, 1)) }),
            disabled: busy !== '' || !date || date >= today, onClick: () => chooseDate(addDays(date, 1)),
          }, h(Icon, { name: 'right', size: 16 })),
          h('span', { key: 'sp', className: 'dsh-dr-datebandsp' }),
          h('button', {
            key: 'today', type: 'button', className: 'dsh-dr-todaybtn', disabled: busy !== '' || !date || date === today,
            onClick: () => chooseDate(today),
          }, t('today')),
        ]),
        h('div', { key: 'list', className: 'dsh-dr-listwrap' }, renderEntriesList()),
      ])

      const repoFormOpen = formOpen === 'repos'
      const targetFormOpen = formOpen === 'targets'

      const repoForm = repoFormOpen ? h('form', {
        key: 'repoform', className: 'dsh-dr-addform',
        onSubmit: (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); void addRepo() },
      }, [
        h('div', { key: 'row', className: 'dsh-dr-addrow' }, [
          h('label', { key: 'wrap', className: 'dsh-dr-inputwrap' }, [
            h('span', { key: 'l', className: 'dsh-dr-sr' }, t('repoPathLabel')),
            h('input', {
              key: 'i', type: 'text', className: 'dsh-dr-input', value: newPath, placeholder: t('pathPlaceholder'), autoFocus: true,
              disabled: busy !== '', onChange: (event) => setNewPath(event.target.value),
            }),
          ]),
          h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost', disabled: busy !== '', onClick: () => { setFormOpen(''); setNewPath('') } }, t('cancel')),
          h('button', { key: 'send', type: 'submit', className: 'dsh-dr-primary', disabled: busy !== '' || newPath.trim().length === 0 }, busy === 'addRepo' ? t('workingSave') : t('addRepoSubmit')),
        ]),
      ]) : null

      const targetForm = targetFormOpen ? h('form', {
        key: 'targetform', className: 'dsh-dr-addform',
        onSubmit: (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); void addTarget() },
      }, [
        h('div', { key: 'row', className: 'dsh-dr-addrow' }, [
          h('label', { key: 'wrap', className: 'dsh-dr-inputwrap' }, [
            h('span', { key: 'l', className: 'dsh-dr-sr' }, t('webhookLabel')),
            h('input', {
              key: 'i', type: 'text', className: 'dsh-dr-input', value: newUrl, placeholder: t('urlPlaceholder'), autoFocus: true,
              disabled: busy !== '', onChange: (event) => setNewUrl(event.target.value),
            }),
          ]),
          h('label', { key: 'kind', className: 'dsh-dr-kindrow' }, [
            h('span', { key: 'l', className: 'dsh-dr-kindrowlabel' }, t('targetKindLabel')),
            h('select', {
              key: 's', className: 'dsh-dr-select', value: newKind, disabled: busy !== '',
              onChange: (event) => setNewKind(event.target.value),
            }, [
              h('option', { key: 'webhook', value: 'webhook' }, t('kindWebhook')),
              h('option', { key: 'wecom', value: 'wecom' }, t('kindWecom')),
              h('option', { key: 'feishu', value: 'feishu' }, t('kindFeishu')),
            ]),
          ]),
        ]),
        h('div', { key: 'cats', className: 'dsh-dr-sheetfield' }, [
          h('span', { key: 'l', className: 'dsh-dr-fieldlabel' }, t('targetCategoriesLabel')),
          h(CategoryChips, {
            key: 'chips', t, categories, value: newTargetCategories, busy: busy !== '',
            label: t('targetCategoriesLabel'), title: t('targetCategoriesHint'),
            onToggle: (key) => setNewTargetCategories((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key])),
          }),
          h('span', { key: 'h', className: 'dsh-dr-addhint' }, t('targetCategoriesHint')),
        ]),
        h('div', { key: 'actions', className: 'dsh-dr-formactions' }, [
          h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost', disabled: busy !== '', onClick: () => { setFormOpen(''); setNewUrl(''); setNewTargetCategories([]) } }, t('cancel')),
          h('button', { key: 'send', type: 'submit', className: 'dsh-dr-primary', disabled: busy !== '' || newUrl.trim().length === 0 }, busy === 'addTarget' ? t('workingSave') : t('addTargetSubmit')),
        ]),
      ]) : null

      const repoProbeCounts = repos.reduce((acc, repo) => {
        const probe = repoStatus[repo.path]
        if (probe) { acc.total += 1; if (probe.ok) acc.ok += 1 }
        return acc
      }, { total: 0, ok: 0 })
      const probeCommits = Object.keys(repoStatus).reduce((sum, key) => sum + (typeof repoStatus[key]?.count === 'number' ? repoStatus[key].count : 0), 0)
      const checkSummary = repoProbeCounts.total === 0
        ? ''
        : repoProbeCounts.ok === repoProbeCounts.total
          ? fill(t('checkSummary'), { ok: repoProbeCounts.ok, commits: probeCommits })
          : fill(t('checkSummaryBad'), { ok: repoProbeCounts.ok, bad: repoProbeCounts.total - repoProbeCounts.ok, commits: probeCommits })

      const reposPane = h('section', { key: 'repos', id: `${uid}-mp-repos`, role: 'tabpanel', 'aria-labelledby': `${uid}-mt-repos`, className: 'dsh-dr-card dsh-dr-pane' }, [
        paneHead(t('repos'), t('reposHint'), [
          h('button', { key: 'check', type: 'button', className: 'dsh-dr-ghost', disabled: busy !== '', onClick: () => { void checkRepos() } }, busy === 'check' ? t('checking') : t('check')),
          repoFormOpen ? null : h('button', {
            key: 'add', type: 'button', className: 'dsh-dr-addbtn', disabled: busy !== '', onClick: () => setFormOpen('repos'),
          }, t('addRepoOpen')),
        ]),
        repoForm,
        checkSummary.length > 0
          ? h('p', { key: 'check', className: 'dsh-dr-checkresult' + (repoProbeCounts.ok === repoProbeCounts.total ? '' : ' is-bad') }, [
              h('span', { key: 'd', className: 'dsh-dr-checkdot' }),
              h('span', { key: 't' }, checkSummary),
            ])
          : null,
        h('div', { key: 'list', className: 'dsh-dr-listwrap' }, repos.length === 0
          ? h('p', { key: 'empty', className: 'dsh-dr-emptyline' }, t('reposEmpty'))
          : repos.map((repo) => {
              const probe = repoStatus[repo.path]
              const removeKey = 'repo:' + repo.id
              const confirming = confirm === removeKey
              return h('div', { key: repo.id, className: 'dsh-dr-item' }, [
                h('div', { key: 'm', className: 'dsh-dr-itemmain' }, [
                  h('div', { key: 't', className: 'dsh-dr-itemtitle' }, repo.label || repo.path),
                  h('div', { key: 'p', className: 'dsh-dr-itemmeta', title: repo.display || repo.path }, repo.display || repo.path),
                  h(CategoryChips, { key: 'chips', t, categories, value: repo.categories, busy: busy !== '', onToggle: (key) => { void toggleRepoCategory(repo, key) } }),
                  probe ? h('div', { key: 'probe', className: 'dsh-dr-probe' }, h('span', {
                    className: 'dsh-dr-badge ' + (probe.ok ? 'is-ok' : 'is-bad'),
                  }, probe.ok ? (typeof probe.count === 'number' ? fill(t('repoProbeOk'), { count: probe.count }) : t('available')) : `${t('badLabel')} · ${repoProbeFailureText(probe.reason, t)}`)) : null,
                ]),
                confirming ? null : h('div', { key: 's', className: 'dsh-dr-itemside' }, renderRemove(removeKey, () => removeRepo(repo.id), 'removeRepo')),
                confirming ? h('div', { key: 'c', className: 'dsh-dr-confirmrow' }, renderRemove(removeKey, () => removeRepo(repo.id), 'removeRepo')) : null,
              ])
            })),
      ])

      const targetsPane = h('section', { key: 'targets', id: `${uid}-mp-targets`, role: 'tabpanel', 'aria-labelledby': `${uid}-mt-targets`, className: 'dsh-dr-card dsh-dr-pane' }, [
        paneHead(t('targets'), t('targetsHint'), targetFormOpen ? null : h('button', {
          key: 'add', type: 'button', className: 'dsh-dr-addbtn', disabled: busy !== '', onClick: () => setFormOpen('targets'),
        }, t('addTargetOpen'))),
        targetForm,
        h('div', { key: 'list', className: 'dsh-dr-listwrap' }, targets.length === 0
          ? h('p', { key: 'empty', className: 'dsh-dr-emptyline' }, t('targetsEmpty'))
          : targets.map((target) => {
              const removeKey = 'target:' + target.id
              const confirming = confirm === removeKey
              const selected = (Array.isArray(target.categories) ? target.categories : []).filter((key) => categoryKeySet.has(key))
              const rangeText = selected.length === 0 ? t('targetAllCategories') : selected.map((key) => categoryName(key, t, categories)).join(t('listSeparator'))
              return h('div', { key: target.id, className: 'dsh-dr-item' }, [
                h('div', { key: 'm', className: 'dsh-dr-itemmain' }, [
                  h('div', { key: 't', className: 'dsh-dr-itemtitle' }, target.label || target.kind),
                  h('div', { key: 'p', className: 'dsh-dr-itemmeta', title: target.url }, `${t(target.kind === 'feishu' ? 'kindFeishu' : target.kind === 'wecom' ? 'kindWecom' : 'kindWebhook')} · ${target.url.length > 40 ? target.url.slice(0, 40) + '…' : target.url}`),
                  h('div', { key: 'range', className: 'dsh-dr-range' }, rangeText),
                  h(CategoryChips, {
                    key: 'chips', t, categories, value: Array.isArray(target.categories) ? target.categories : [], busy: busy !== '',
                    label: t('targetCategoriesLabel'), title: t('targetCategoriesHint'),
                    onToggle: (key) => { void toggleTargetCategory(target, key) },
                  }),
                ]),
                h('div', { key: 's', className: 'dsh-dr-itemside' }, [
                  h('span', { key: 'b', className: 'dsh-dr-badge' + (target.enabled ? ' is-ok' : '') }, target.enabled ? t('enabled') : t('disabled')),
                  confirming ? null : renderRemove(removeKey, () => removeTarget(target.id), 'removeTarget'),
                ]),
                confirming ? h('div', { key: 'c', className: 'dsh-dr-confirmrow' }, renderRemove(removeKey, () => removeTarget(target.id), 'removeTarget')) : null,
              ])
            })),
      ])

      const schedulePane = h('section', { key: 'schedule', id: `${uid}-mp-schedule`, role: 'tabpanel', 'aria-labelledby': `${uid}-mt-schedule`, className: 'dsh-dr-card dsh-dr-pane dsh-dr-schedpane' }, [
        paneHead(t('scheduleTitle'), t('scheduleHint'), null),
        h('div', { key: 'form', className: 'dsh-dr-schedform' }, [
          h('div', { key: 'switchrow', className: 'dsh-dr-switchrow' }, [
            h('div', { key: 'text', className: 'dsh-dr-switchtext' }, [
              h('span', { key: 'l', className: 'dsh-dr-switchlabel' }, t('scheduleEnabledLabel')),
              h('span', { key: 'h', className: 'dsh-dr-switchhint' }, schedEnabled ? t('scheduleEnabledHint') : t('scheduleDisabledHint')),
            ]),
            h('button', {
              key: 'toggle', type: 'button', role: 'switch', 'aria-checked': schedEnabled, 'aria-label': t('scheduleEnabledLabel'),
              className: 'dsh-dr-switch' + (schedEnabled ? ' is-on' : ''), disabled: busy !== '' || settings === undefined,
              onClick: () => setSchedEnabled((current) => !current),
            }, h('span', { key: 'knob', className: 'dsh-dr-switchknob' })),
          ]),
          h('div', { key: 'timerow', className: 'dsh-dr-timerow' }, [
            h('label', { key: 'l', htmlFor: `${uid}-sched-time`, className: 'dsh-dr-timelabel' }, t('scheduleTimeLabel')),
            h('input', {
              key: 't', id: `${uid}-sched-time`, type: 'time', className: 'dsh-dr-timeinput', value: schedTime, step: 60,
              disabled: busy !== '' || settings === undefined || !schedEnabled,
              onChange: (event) => setSchedTime(String(event.target.value ?? '').slice(0, 5)),
            }),
            h('span', { key: 'h', className: 'dsh-dr-timehint' }, t('scheduleTimeHint')),
          ]),
          h('div', { key: 'current', className: 'dsh-dr-schedstatus' }, [
            h('span', { key: 'l', className: 'dsh-dr-schedstatuslabel' }, t('scheduleCurrent')),
            h('span', { key: 'v', className: 'dsh-dr-schedstatusvalue' + (savedSchedEnabled ? '' : ' is-off') }, scheduleLine || t('scheduleUnknown')),
          ]),
          h('div', { key: 'actions', className: 'dsh-dr-schedactions' }, [
            h('button', {
              key: 'save', type: 'button', className: 'dsh-dr-primary', disabled: !scheduleCanSave || busy !== '',
              onClick: () => { void saveSchedule() },
            }, busy === 'schedule' ? t('workingSave') : t('scheduleSave')),
          ]),
        ]),
      ])

      // The sign-in area sits under the connection status. It only exists while
      // the meeting reading switch is on: with the switch off the host refuses
      // `start` and cancels any attempt, so nothing about sign-in is offered.
      const tmeetLoginBlock = (() => {
        if (!tmeetEnabled) return null
        const state = tmeetLoginState
        const last = tmeet?.last && typeof tmeet.last === 'object' ? tmeet.last : null
        const notLogged = last !== null && last.code === 'not-logged-in'
        const lastOk = last !== null && last.ok === true && last.code !== 'not-logged-in'
        const active = state === 'pending' || state === 'done' || state === 'failed' || state === 'timeout'
        const resting = state === 'idle' || state === 'cancelled'
        const show = active || (resting && (notLogged || lastOk))
        if (!show) return null
        const url = tmeetLoginUrl
        // The host-side authorization can be cleared whenever the last sync
        // proves a working login — even on a resting/failed attempt row.
        const canLogout = state !== 'pending' && (state === 'done' || lastOk)
        const children = []
        const actions = []
        if (tmeetLoginError.length > 0) children.push(h('p', { key: 'lerr', className: 'dsh-dr-loginerror' }, tmeetLoginError))
        const startButton = (key, label, className, disabled) => h('button', {
          key, type: 'button', className, disabled: disabled || tmeetLogoutBusy, onClick: () => { void startTmeetLogin() },
        }, label)
        const logoutButton = () => h('button', {
          key: 'logout', type: 'button', className: 'dsh-dr-linkbtn dsh-dr-loginlogout',
          disabled: tmeetLogoutBusy || tmeetLoginBusy !== '' || busy !== '',
          onClick: () => { void logoutTmeetLogin() },
        }, tmeetLogoutBusy ? t('tmeetLogoutWorking') : t('tmeetLogout'))
        const pushLogout = () => { if (canLogout) actions.push(logoutButton()) }

        if (state === 'pending') {
          if (url !== null) {
            // QR-first: the https authorization url becomes a local SVG matrix,
            // redrawn whenever the host hands a refreshed url.
            const qr = qrSvg(url, t('tmeetLoginQrLabel'))
            if (qr !== null) {
              children.push(qr)
              children.push(h('p', { key: 'msg', className: 'dsh-dr-loginstatus' }, t('tmeetLoginPending')))
              children.push(h('p', { key: 'qrnote', className: 'dsh-dr-loginhint' }, t('tmeetLoginQrNote')))
            } else {
              // Too much data for a QR code: say so and keep the plain link below.
              children.push(h('p', { key: 'msg', className: 'dsh-dr-loginstatus' }, t('tmeetLoginQrFailed')))
            }
            if (tmeetLoginOpenFailed) {
              children.push(h('p', { key: 'openfail', className: 'dsh-dr-loginerror' }, t('tmeetLoginOpenFailed')))
            }
            if (tmeetLoginOpenFailed || qr === null) {
              // The safe manual fallback: the https link only the user can click.
              children.push(h('a', { key: 'url', className: 'dsh-dr-loginlink', href: url, target: '_blank', rel: 'noopener noreferrer' }, t('tmeetLoginOpenLink')))
            }
            actions.push(h('button', {
              key: 'open', type: 'button', className: 'dsh-dr-linkbtn dsh-dr-loginopen', disabled: tmeetLoginBusy !== '',
              onClick: () => { openTmeetAuth() },
            }, t('tmeetLoginOpenInline')))
          } else {
            children.push(h('p', { key: 'msg', className: 'dsh-dr-loginstatus' }, t('tmeetLoginWaiting')))
          }
          actions.push(h('button', {
            key: 'cancel', type: 'button', className: 'dsh-dr-linkbtn dsh-dr-logincancel', disabled: tmeetLoginBusy !== '',
            onClick: () => { void cancelTmeetLogin() },
          }, t('tmeetLoginCancel')))
        } else if (state === 'done') {
          actions.push(startButton('again', t('tmeetLoginAgain'), 'dsh-dr-linkbtn dsh-dr-loginagain', tmeetLoginBusy !== ''))
          pushLogout()
        } else if (state === 'failed' || state === 'timeout') {
          children.push(h('p', { key: 'msg', className: 'dsh-dr-loginstatus is-bad' }, tmeetLoginFailureText(tmeetLogin ?? { state, code: null }, t)))
          actions.push(startButton('retry', t('tmeetLoginRetry'), 'dsh-dr-loginbtn dsh-dr-loginretry', tmeetLoginBusy !== '' || busy !== ''))
          pushLogout()
        } else if (notLogged) {
          actions.push(startButton('login', t('tmeetLoginButton'), 'dsh-dr-loginbtn', tmeetLoginBusy !== '' || busy !== ''))
        } else if (lastOk) {
          // Resting on a healthy login: offer re-authorization and clearing it.
          actions.push(startButton('again', t('tmeetLoginAgain'), 'dsh-dr-linkbtn dsh-dr-loginagain', tmeetLoginBusy !== ''))
          pushLogout()
        }
        if (actions.length > 0) children.push(h('div', { key: 'actions', className: 'dsh-dr-loginactions' }, actions))
        if (canLogout) children.push(h('p', { key: 'hint', className: 'dsh-dr-loginhint' }, t('tmeetLogoutHint')))
        if (children.length === 0) return null

        return h('div', {
          key: 'login', className: 'dsh-dr-login', role: 'group', 'aria-label': t('tmeetLoginRegion'),
          'data-login-state': state, 'aria-live': 'polite',
        }, children)
      })()

      const tmeetPane = h('section', { key: 'tmeet', id: `${uid}-mp-tmeet`, role: 'tabpanel', 'aria-labelledby': `${uid}-mt-tmeet`, className: 'dsh-dr-card dsh-dr-pane dsh-dr-tmeetpane' }, [
        paneHead(t('tmeetTitle'), t('tmeetHint'), null),
        h('div', { key: 'body', className: 'dsh-dr-schedform' }, [
          tmeetError.length > 0
            ? h('div', { key: 'err', className: 'dsh-dr-inlineerror', role: 'alert', style: { marginTop: 0 } }, [
                h('span', { key: 't', className: 'dsh-dr-inlinerrtext' }, fill(t('tmeetLoadFailed'), { error: tmeetError })),
                h('button', { key: 'r', type: 'button', className: 'dsh-dr-linkbtn', disabled: tmeetLoading, onClick: () => { void loadTmeet(); void loadTmeetLogin() } }, t('retry')),
              ])
            : null,
          tmeet === undefined
            ? (tmeetError.length > 0 ? null : h('p', { key: 'loading', className: 'dsh-dr-loadingline', role: 'status' }, t('tmeetLoading')))
            : [
                h('div', { key: 'switchrow', className: 'dsh-dr-switchrow' }, [
                  h('div', { key: 'text', className: 'dsh-dr-switchtext' }, [
                    h('span', { key: 'l', className: 'dsh-dr-switchlabel' }, t('tmeetEnabledLabel')),
                    h('span', { key: 'h', className: 'dsh-dr-switchhint' }, tmeetEnabled ? t('tmeetEnabledHint') : t('tmeetDisabledHint')),
                  ]),
                  h('button', {
                    key: 'toggle', type: 'button', role: 'switch', 'aria-checked': tmeetEnabled, 'aria-label': t('tmeetEnabledLabel'),
                    className: 'dsh-dr-switch' + (tmeetEnabled ? ' is-on' : ''), disabled: busy !== '' || tmeetLoading,
                    onClick: () => { void saveTmeet(!tmeetEnabled) },
                  }, h('span', { key: 'knob', className: 'dsh-dr-switchknob' })),
                ]),
                h('div', { key: 'status', className: 'dsh-dr-schedstatus dsh-dr-tmeetstatus' }, [
                  h('span', { key: 'l', className: 'dsh-dr-schedstatuslabel' }, t('tmeetStatusLabel')),
                  h('span', { key: 'v', className: 'dsh-dr-schedstatusvalue' + (tmeetState.tone === 'ok' ? ' is-ok' : tmeetState.tone === 'bad' ? ' is-bad' : ' is-off') }, tmeetState.text),
                ]),
                tmeetLoginBlock,
              ],
        ]),
      ])

      // ------------------------------------------------------ category settings ---
      // One row per category: in-place rename, an add form, the same inline
      // confirm as every other list for removal (custom ones only), then the
      // calendar scope chips.
      const categoriesPane = h('section', { key: 'categories', id: `${uid}-mp-categories`, role: 'tabpanel', 'aria-labelledby': `${uid}-mt-categories`, className: 'dsh-dr-card dsh-dr-pane dsh-dr-catpane' }, [
        paneHead(t('categoriesTitle'), t('categoriesHint'), catFormOpen ? null : h('button', {
          key: 'add', type: 'button', className: 'dsh-dr-addbtn', disabled: catBusy !== '' || busy !== '',
          onClick: () => { setCatFormOpen(true); setNewCatLabel(''); setRenamingKey(''); setCategoryError('') },
        }, t('categoryAddOpen'))),
        catFormOpen ? h('form', {
          key: 'addform', className: 'dsh-dr-addform',
          onSubmit: (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); void addCategory() },
        }, [
          h('div', { key: 'row', className: 'dsh-dr-addrow' }, [
            h('label', { key: 'wrap', className: 'dsh-dr-inputwrap' }, [
              h('span', { key: 'l', className: 'dsh-dr-sr' }, t('categoryNameLabel')),
              h('input', {
                key: 'i', type: 'text', className: 'dsh-dr-input', value: newCatLabel, placeholder: t('categoryPlaceholder'), maxLength: 20, autoFocus: true,
                'aria-label': t('categoryNameLabel'), disabled: catBusy !== '',
                onChange: (event) => { setNewCatLabel(String(event?.target?.value ?? '')); setCategoryError('') },
              }),
            ]),
            h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost', disabled: catBusy !== '', onClick: () => { setCatFormOpen(false); setNewCatLabel(''); setCategoryError('') } }, t('cancel')),
            h('button', { key: 'send', type: 'submit', className: 'dsh-dr-primary', disabled: catBusy !== '' || newCatLabel.trim().length === 0 }, catBusy === 'add' ? t('workingSave') : t('addCategorySubmit')),
          ]),
        ]) : null,
        categoryError.length > 0 ? h('div', { key: 'cerr', className: 'dsh-dr-inlineerror', role: 'alert', style: { marginTop: 8 } }, [
          h('span', { key: 't', className: 'dsh-dr-inlinerrtext' }, categoryError),
        ]) : null,
        h('div', { key: 'list', className: 'dsh-dr-listwrap' }, h('div', { key: 'catlist', className: 'dsh-dr-catlist' }, categories.map((cat) => {
          const key = cat.key
          const builtin = cat.builtin === true
          const removeKey = 'category:' + key
          const confirming = confirm === removeKey
          const renaming = renamingKey === key
          return h('div', { key, className: 'dsh-dr-catrow' }, renaming
            ? h('form', {
                key: 'rename', className: 'dsh-dr-catedit',
                onSubmit: (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); void saveRenameCategory(key) },
              }, [
                h('span', { key: 'dot', className: 'dsh-dr-dot', style: { background: categoryColor(key, categories) }, 'aria-hidden': 'true' }),
                h('input', {
                  key: 'i', id: `${uid}-cat-rename-${key}`, type: 'text', className: 'dsh-dr-input', value: renamingLabel, maxLength: 20, autoFocus: true,
                  'aria-label': t('categoryRenameLabel'), disabled: catBusy !== '',
                  onChange: (event) => { setRenamingLabel(String(event?.target?.value ?? '')); setCategoryError('') },
                }),
                h('button', { key: 'c', type: 'button', className: 'dsh-dr-ghost', disabled: catBusy !== '', onClick: cancelRenameCategory }, t('cancel')),
                h('button', { key: 's', type: 'submit', className: 'dsh-dr-primary', disabled: catBusy !== '' || renamingLabel.trim().length === 0 }, catBusy === 'rename' ? t('workingSave') : t('saveLabel')),
              ])
            : [
                h('div', { key: 'main', className: 'dsh-dr-catmain' }, h('div', { key: 'name', className: 'dsh-dr-catname' }, [
                  h('span', { key: 'dot', className: 'dsh-dr-dot', style: { background: categoryColor(key, categories) }, 'aria-hidden': 'true' }),
                  h('span', { key: 't' }, categoryName(key, t, categories)),
                  h('span', { key: 'tag', className: 'dsh-dr-tag', title: builtin ? t('categoryBuiltinHint') : undefined }, builtin ? t('categoryBuiltinTag') : t('categoryCustomTag')),
                ])),
                confirming ? null : h('div', { key: 'side', className: 'dsh-dr-catactions' }, [
                  h('button', { key: 'r', id: `${uid}-cat-renamebtn-${key}`, type: 'button', className: 'dsh-dr-linkbtn', disabled: busy !== '' || catBusy !== '', onClick: () => startRenameCategory(cat) }, t('categoryRename')),
                  builtin
                    ? h('span', { key: 'lock', className: 'dsh-dr-catlock', title: t('categoryBuiltinHint') }, t('categoryBuiltinLocked'))
                    : renderRemove(removeKey, () => removeCategory(key), 'removeCategory'),
                ]),
                confirming ? h('div', { key: 'c', className: 'dsh-dr-confirmrow' }, renderRemove(removeKey, () => removeCategory(key), 'removeCategory')) : null,
              ])
        }))),
        h('div', { key: 'scope', className: 'dsh-dr-catblock' }, [
          h('h4', { key: 't', className: 'dsh-dr-catsubtitle' }, t('calendarScopeTitle')),
          h('p', { key: 'h', className: 'dsh-dr-catsubhint' }, t('calendarScopeHint')),
          h(CategoryChips, {
            key: 'chips', t, categories, value: calendarScope, busy: catBusy !== '' || busy !== '',
            label: t('calendarScopeTitle'), title: t('calendarScopeHint'),
            onToggle: (key) => { void toggleCalendarCategory(key) },
          }),
        ]),
      ])

      const manageView = h('div', { key: 'manage', className: 'dsh-dr-settings' }, [
        h('div', { key: 'head', className: 'dsh-dr-settingshead' }, [
          h('h1', { key: 'title', className: 'dsh-dr-settingstitle' }, t('settingsTitle')),
          h('p', { key: 'sub', className: 'dsh-dr-settingssub' }, t('settingsSubtitle')),
        ]),
        h('div', { key: 'tabs', className: 'dsh-dr-tabs', role: 'tablist', 'aria-label': t('manageTabsLabel') }, managePanes.map((item, index) => {
          const active = item.key === activePane.key
          return h('button', {
            key: item.key, id: `${uid}-mt-${item.key}`, type: 'button', role: 'tab', 'data-cat': item.key,
            className: 'dsh-dr-tab' + (active ? ' is-on' : ''), 'aria-selected': active,
            'aria-controls': `${uid}-mp-${item.key}`, tabIndex: active ? 0 : -1,
            onClick: () => switchPane(item.key),
            onKeyDown: (event) => handleTabKey(event, managePanes, index, `${uid}-mt-`, switchPane),
          }, [
            h('span', { key: 'l' }, item.label),
            item.count !== '' && item.count !== undefined && item.count !== null
              ? h('span', { key: 'c', className: 'dsh-dr-tabcount' }, String(item.count))
              : null,
          ])
        })),
        activePane.key === 'entries' ? entriesPane : activePane.key === 'repos' ? reposPane : activePane.key === 'categories' ? categoriesPane : activePane.key === 'targets' ? targetsPane : activePane.key === 'tmeet' ? tmeetPane : activePane.key === 'storage' ? storagePane : schedulePane,
      ])

      // ----------------------------------------------------------- sheet + root ---

      const sheetLayer = sheetOpen ? h('div', { key: 'sheetlayer', className: 'dsh-dr-sheetlayer' }, [
        h('div', { key: 'scrim', className: 'dsh-dr-sheetscrim', 'aria-hidden': 'true', onClick: closeSheet }),
        h('div', {
          key: 'sheet', className: 'dsh-dr-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-sheet-title`,
        }, [
          h('div', { key: 'grip', className: 'dsh-dr-grip', 'aria-hidden': 'true' }),
          h('h2', { key: 'title', id: `${uid}-sheet-title`, className: 'dsh-dr-sheettitle' }, t('sheetTitle')),
          h('p', { key: 'sub', className: 'dsh-dr-sheetsub' }, fill(t('sheetSubtitle'), { date: `${longDate} ${info.weekday}` })),
          h('div', { key: 'kind', className: 'dsh-dr-sheetfield' }, [
            h('span', { key: 'l', className: 'dsh-dr-fieldlabel' }, t('sheetKindLabel')),
            h('div', { key: 'seg', className: 'dsh-dr-kindseg', role: 'group', 'aria-label': t('sheetKindLabel') }, KIND_ORDER.map(([kind, labelKey]) => h('button', {
              key: kind, type: 'button', className: 'dsh-dr-kindbtn' + (sheetKind === kind ? ' is-on' : ''), 'aria-pressed': sheetKind === kind,
              disabled: sheetBusy, onClick: () => { setSheetKind(kind); setSheetError('') },
            }, t(labelKey)))),
          ]),
          h('div', { key: 'cat', className: 'dsh-dr-sheetfield' }, [
            h('span', { key: 'l', className: 'dsh-dr-fieldlabel' }, t('sheetCategoryLabel')),
            h('div', { key: 'picks', className: 'dsh-dr-picks', role: 'group', 'aria-label': t('sheetCategoryLabel') }, categories.map((cat) => {
              const key = cat.key
              return h('button', {
                key, type: 'button', className: 'dsh-dr-pick' + (sheetCategory === key ? ' is-on' : ''), 'aria-pressed': sheetCategory === key,
                disabled: sheetBusy, onClick: () => { setSheetCategory(key); setSheetError('') },
              }, [
                h('span', { key: 'd', className: 'dsh-dr-dot', style: { background: categoryColor(key, categories) } }),
                h('span', { key: 'l' }, categoryName(key, t, categories)),
              ])
            })),
          ]),
          h('div', { key: 'text', className: 'dsh-dr-sheetfield' }, [
            h('label', { key: 'l', className: 'dsh-dr-fieldlabel', htmlFor: `${uid}-sheet-text` }, t('entryTextLabel')),
            h('textarea', {
              key: 'ta', id: `${uid}-sheet-text`, className: 'dsh-dr-textarea', value: sheetText, rows: 4, maxLength: 500,
              placeholder: t('entryPlaceholder'), disabled: sheetBusy,
              onChange: (event) => { setSheetText(String(event?.target?.value ?? '')); setSheetError('') },
              onKeyDown: (event) => {
                if (event?.key === 'Enter' && (event.metaKey === true || event.ctrlKey === true)) {
                  if (typeof event.preventDefault === 'function') event.preventDefault()
                  void submitSheet()
                }
              },
            }),
          ]),
          h('div', { key: 'meta', className: 'dsh-dr-sheetmeta' }, [
            h('span', { key: 'hint', className: 'dsh-dr-sheethint' }, fill(t('sheetHint'), { category: categoryName(categoryKeySet.has(sheetCategory) ? sheetCategory : 'work', t, categories), kind: kindLabel(SHEET_KIND[sheetKind] ? sheetKind : 'done', t) })),
            h('span', { key: 'count', className: 'dsh-dr-sheetcount' }, `${sheetText.length}/500`),
          ]),
          sheetError.length > 0 ? h('p', { key: 'err', className: 'dsh-dr-sheeterror', role: 'alert' }, sheetError) : null,
          h('div', { key: 'actions', className: 'dsh-dr-sheetactions' }, [
            h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost', disabled: sheetBusy, onClick: closeSheet }, t('cancel')),
            h('button', {
              key: 'save', type: 'button', className: 'dsh-dr-primary', disabled: sheetBusy || sheetText.trim().length === 0,
              onClick: () => { void submitSheet() },
            }, sheetBusy ? t('workingSave') : t('sheetSubmit')),
          ]),
        ]),
      ]) : null

      // The reset button and the confirm buttons replace each other, so focus has
      // to follow: otherwise it falls to <body>, outside the dialog's Tab trap.
      const enterReportResetConfirm = () => {
        if (reportEditBusy) return
        setReportEditError('')
        setReportResetConfirm(true)
        nextFrame(() => focusEl(`${uid}-reportedit-reset-cancel`))
      }

      const cancelReportResetConfirm = () => {
        if (reportEditBusy) return
        setReportResetConfirm(false)
        nextFrame(() => focusEl(`${uid}-reportedit-reset`))
      }

      const reportEditDirty = reportEditOpen && record !== undefined && reportDraft !== String(record.markdown ?? '')

      const onReportDialogKeyDown = (event) => {
        if (event?.key !== 'Tab') return
        if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
        const root = document.getElementById(`${uid}-reportedit`)
        if (!root || typeof root.querySelectorAll !== 'function') return
        const nodes = Array.prototype.filter.call(
          root.querySelectorAll('button, textarea, input, select, a[href]'),
          (node) => node.disabled !== true && node.getAttribute?.('tabindex') !== '-1',
        )
        if (nodes.length === 0) return
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        const active = document.activeElement
        if (event.shiftKey === true && (active === first || active === root)) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          last.focus()
        } else if (event.shiftKey !== true && active === last) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          first.focus()
        }
      }

      const reportEditLayer = reportEditOpen ? h('div', { key: 'reportsheetlayer', className: 'dsh-dr-sheetlayer' }, [
        h('div', { key: 'scrim', className: 'dsh-dr-sheetscrim', 'aria-hidden': 'true', onClick: closeReportEdit }),
        h('div', {
          key: 'sheet', id: `${uid}-reportedit`, className: 'dsh-dr-sheet dsh-dr-reportsheet',
          role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-reportedit-title`, 'aria-describedby': `${uid}-reportedit-sub`,
          'data-report-edit': 'dialog', 'data-report-edit-dirty': reportEditDirty ? 'true' : 'false', onKeyDown: onReportDialogKeyDown,
        }, [
          h('div', { key: 'grip', className: 'dsh-dr-grip', 'aria-hidden': 'true' }),
          h('h2', { key: 'title', id: `${uid}-reportedit-title`, className: 'dsh-dr-sheettitle' }, t('reportEditTitle')),
          h('p', { key: 'sub', id: `${uid}-reportedit-sub`, className: 'dsh-dr-sheetsub' }, t('reportEditSub')),
          h('div', { key: 'text', className: 'dsh-dr-sheetfield' }, [
            h('label', { key: 'l', className: 'dsh-dr-fieldlabel', htmlFor: `${uid}-reportedit-text` }, t('reportEditLabel')),
            h('textarea', {
              key: 'ta', id: `${uid}-reportedit-text`, className: 'dsh-dr-textarea dsh-dr-reporttext', 'data-report-edit': 'input',
              value: reportDraft, rows: 14, spellCheck: false, disabled: reportEditBusy,
              onChange: (event) => {
                setReportDraft(String(event?.target?.value ?? ''))
                setReportEditError('')
                if (reportResetConfirm) setReportResetConfirm(false)
              },
              onKeyDown: (event) => {
                if (event?.key === 'Enter' && (event.metaKey === true || event.ctrlKey === true)) {
                  if (typeof event.preventDefault === 'function') event.preventDefault()
                  void saveReportEdit()
                }
              },
            }),
            h('p', { key: 'hint', id: `${uid}-reportedit-hint`, className: 'dsh-dr-sheethint' }, t('reportEditHint')),
            h('span', { key: 'state', className: 'dsh-dr-sheetcount', 'aria-live': 'polite' }, reportEditBusy ? t('workingSave') : (reportEditDirty ? t('reportEditDirty') : '')),
          ]),
          reportEditError.length > 0 ? h('p', { key: 'err', className: 'dsh-dr-sheeterror', 'data-report-edit': 'error', role: 'alert' }, reportEditError) : null,
          reportResetConfirm
            ? h('div', { key: 'resetconfirm', className: 'dsh-dr-resetconfirm' }, [
                h('p', { key: 'q', className: 'dsh-dr-resetconfirmtext', 'data-report-edit': 'reset-question' }, t('reportResetConfirm')),
                h('div', { key: 'b', className: 'dsh-dr-resetconfirmbtns' }, [
                  h('button', { key: 'no', id: `${uid}-reportedit-reset-cancel`, type: 'button', className: 'dsh-dr-ghost', 'data-report-edit': 'reset-cancel', disabled: reportEditBusy, onClick: cancelReportResetConfirm }, t('cancel')),
                  h('button', { key: 'yes', id: `${uid}-reportedit-reset-confirm`, type: 'button', className: 'dsh-dr-danger-solid', 'data-report-edit': 'reset-confirm', disabled: reportEditBusy, onClick: () => { void resetReportEdit() } }, reportEditBusy ? t('workingSave') : t('reportResetConfirmYes')),
                ]),
              ])
            : h('div', { key: 'actions', className: 'dsh-dr-sheetactions dsh-dr-reportactions' }, [
                record?.manualMarkdown
                  ? h('button', { key: 'reset', id: `${uid}-reportedit-reset`, type: 'button', className: 'dsh-dr-ghost dsh-dr-reportreset', 'data-report-edit': 'reset', disabled: reportEditBusy, onClick: enterReportResetConfirm }, t('reportReset'))
                  : null,
                h('button', { key: 'cancel', type: 'button', className: 'dsh-dr-ghost', 'data-report-edit': 'cancel', disabled: reportEditBusy, onClick: closeReportEdit }, t('cancel')),
                h('button', { key: 'save', type: 'button', className: 'dsh-dr-primary', 'data-report-edit': 'save', disabled: reportEditBusy, onClick: () => { void saveReportEdit() } }, reportEditBusy ? t('workingSave') : t('saveLabel')),
              ]),
        ]),
      ]) : null

      const onRootKeyDown = (event) => {
        if (event?.key !== 'Escape') return
        if (sheetOpen) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          closeSheet()
          return
        }
        if (reportEditOpen) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          if (!reportEditBusy) {
            // Esc in the reset confirmation only cancels the question: the dialog
            // and the draft stay, and focus returns to the button that asked.
            if (reportResetConfirm) cancelReportResetConfirm()
            else closeReportEdit()
          }
          return
        }
        if (itemEdit !== null) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          if (!itemBusy) cancelItemEdit()
          return
        }
        if (footerResetConfirm) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          if (!footerResetBusy) cancelFooterReset()
          return
        }
        if (menu !== '') setMenu('')
        else if (confirm !== '') setConfirm('')
      }

      return h('div', { className: 'dsh-dr-root', onKeyDown: onRootKeyDown }, [
        topbar,
        h('div', { key: 'body', id: `${uid}-body`, className: 'dsh-dr-body', tabIndex: -1 }, [
          h('div', {
            key: 'content', id: `${uid}-viewpanel`, role: 'tabpanel', 'aria-labelledby': `${uid}-view-${view}`,
            className: 'dsh-dr-content',
          }, [
            banner,
            busyNote,
            view === 'read' ? readView : manageView,
          ]),
        ]),
        menu !== '' ? h('div', { key: 'scrim', className: 'dsh-dr-scrim', 'aria-hidden': 'true', onClick: () => setMenu('') }) : null,
        toast.length > 0 ? h('div', { key: 'toast', className: 'dsh-dr-toast', role: 'status', 'aria-live': 'polite' }, toast) : null,
        sheetLayer,
        reportEditLayer,
      ])
    }

    function installPanelCss() {
      if (typeof document === 'undefined' || !document.head) return
      let tag = typeof document.getElementById === 'function' ? document.getElementById('dsh-daily-journal-panel') : null
      if (!tag) {
        tag = document.createElement('style')
        tag.id = 'dsh-daily-journal-panel'
        document.head.appendChild(tag)
      }
      if (tag.textContent !== PANEL_CSS) tag.textContent = PANEL_CSS
    }

    function Title(props) {
      return h('span', null, props.t('title'))
    }

    function Page(props) {
      return h('div', { className: 'dsh-dr-page' }, [
        h('header', { key: 'h', className: 'dsh-dr-pageheader' }, [
          h('div', { key: 't', className: 'dsh-dr-pageheading' }, [
            h('span', { key: 'a', className: 'dsh-dr-pagetitle' }, props.t('guideTitle')),
            h('span', { key: 'b', className: 'dsh-dr-pagesubtitle' }, props.t('guideDesc')),
          ]),
          h('button', { key: 'b', type: 'button', className: 'dsh-dr-ghost', onClick: props.backToConversation }, props.t('back')),
        ]),
        h('div', { key: 'b', className: 'dsh-dr-pagebody' }, h(Panel, { ...props, inPage: true })),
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

      /**
       * Open the host-issued https authorization page in DSH's own right-hand
       * sidebar browser tab. `sidebarRight` is not part of this bundle's
       * required services, so a host without it simply gets `false`.
       * Returns a boolean, or a Promise<boolean> when `openTab` is async — a
       * throw and a rejected promise both mean "use the manual fallback" and
       * must never become an unhandled rejection.
       */
      const openAuthPage = (url) => {
        try {
          const sidebar = ctx.get('sidebarRight')
          if (sidebar && typeof sidebar.openTab === 'function') {
            const result = sidebar.openTab('browser', { params: { url } })
            if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
              return Promise.resolve(result).then(() => true, () => false)
            }
            return true
          }
        } catch {
          // No sidebar browser: the panel offers the manual link instead.
        }
        return false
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
            inject: () => ({ t, backToConversation, openAuthPage }),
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
                  inject: (sessionId) => ({ t, sessionId, openAuthPage }),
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
