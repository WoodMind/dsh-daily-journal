# 设置页非程序员可用性审计（task-24 / s063-audit）

- 审计对象：`dsh-daily-journal` 设置页（view === 'manage'）全部 7 个页签
- 审计视角：非程序员用户（会打字、会用访达，但不懂 git / webhook / sqlite / WAL / 绝对路径）
- 只读审计：未修改任何源码；本文件是唯一产出
- 行号均指当前工作区 `client.js`（7155 行）；后端引用另注 `index.js`

## 0. 结论速览

| 优先级 | 数量 | 含义 |
|---|---|---|
| P0 | 5 | 非程序员必然卡住或产生恐慌，先改 |
| P1 | 11 | 明显理解成本或可操作错误，本轮一起改 |
| P2 | 11 | 打磨项，顺手改 |

用户原话反馈「设置页是不是有问题？用户不一定是程序员，UI 也要优化改一改」的根因判断：**问题不在布局，在语言**。7 个页签的布局、380px 换行、暗色、对比度都合格（CSS 3358–3830 已处理），但页面上充满「WAL」「各表行数」「webhook」「~/Downloads 或绝对路径」「tmeet」这类只给程序员看的词，且「存储」页签把数据库路径、文件大小、表行数原样端给用户。改法以 i18n 文案重写为主，全部可在 client.js 内完成，不动后端。

---

## 1. P0 问题（5 条）

### P0-1 「存储」页签暴露数据库路径、文件大小、WAL、表行数，且没有任何说明用途

- 定位：`client.js:6129-6224`（storagePane）、`client.js:6163-6170`（size/WAL/行数芯片）、`client.js:6186`（dbHint）
- 现状：页签里显示
  - `数据库文件` + 完整路径 `/Users/liyu/.dsh/storages/daily_report.db`（monospace，可复制）
  - `文件大小 123.4 KB · WAL 8.0 KB`（client.js:6165，WAL 是 SQLite 预写日志，普通用户完全看不懂）
  - 7 个「各表行数」芯片：日报/录入/仓库/推送/定时/会议/偏好（client.js:6139-6147）
  - 三个按钮：刷新 / 复制路径 / 在访达中显示
  - 脚注「只显示位置与行数，不显示日报内容或推送密钥」（client.js:175）
- 问题：对非程序员这是纯技术信息，且引发两个真问题——①「WAL」是吓人的行话；②「复制路径 / 在访达中显示」暗示用户应该去动这个文件，一旦被误删就是丢数据，没有任何「不要动它」的提示。
- 改法（纯文案+结构，client.js 内）：
  - 页签名 `tabStorage` 从「存储」改为「导出」：zh `tabStorage: '导出'`；en `tabStorage: 'Export'`（client.js:169 / 506）。
  - 页内标题 `storageTitle`：zh「日报存在哪里、导出去哪」；en `Where your reports live, and where exports go`（client.js:170 / 507）。
  - `storageHint`（client.js:171）重写：
    - zh：`你记的内容、日报和设置都保存在这台电脑上，不会上传。下面只有一项需要你设置：导出文件放到哪个文件夹。`
    - en：`Everything you record, every report and your settings stay on this computer — nothing is uploaded. The only thing here to set is which folder exported files go to.`
  - 数据库块整体降级为只读小字（结构改动最小方案：保留现有 DOM，仅换文案，把「块」从主角变成脚注）：
    - `dbBlockTitle`：zh「已保存的内容（只读）」；en `What's saved (read-only)`（client.js:172 / 509）
    - `dbHint`：zh「这部分不用你管，也请不要手动修改这个文件。它只是告诉你：东西都在本机，没丢。」；en `You don't need to touch this — and please don't edit the file by hand. It only confirms everything is saved on this computer.`（client.js:175 / 512）
    - 删除 WAL 展示：client.js:6165 中 `+ (typeof info.walBytes === 'number' && info.walBytes > 0 ? ...)` 整段去掉（或保留 `dbWalLabel` key 但不再渲染）。
    - 「各表行数」芯片（client.js:6139-6147、6167-6170）从「表行数」改成用户语言的句子式列表，key 改为：
      - `dbRowsLabel`：zh「本机已保存」；en `Saved on this computer`（client.js:178 / 515）
      - `dbCountReports`：zh「{n} 篇日报」；en `{n} reports`（client.js:179 / 516）——渲染处 client.js:6167-6170 把 `label` 放前、`b` 放后改为 `fill(t(labelKey), { n: count })` 单段文本，或保留芯片但把 `<b>{n}</b>` 与标签顺序对调成「{n} 篇日报」。最省事：保留现有 `label + b` 结构，仅改 key 文案为名词（日报/录入条目/仓库/推送地址/会议/定时/偏好），并在 `dbRowsLabel` 里说清「已存」。
      - `dbCountEntries`：zh「录入条目」；en `Entries`；`dbCountRepos`：zh「仓库」→「Git 目录」；`dbCountTargets`：zh「推送」→「推送地址」；`dbCountSchedule`：zh「定时」→「定时设置」；`dbCountTmeet`：zh「会议」→「会议」；`dbCountPreferences`：zh「偏好」→「偏好设置」（client.js:180-185 / 517-522）。
    - 路径行保留（备份/求助时有用），但 `dbPathLabel`：zh「数据文件位置（备份/求助时给客服看）」；en `Data file location (for backup or support)`（client.js:173 / 510）。
  - `dbRefresh`（client.js:186 / 523）保留「刷新」即可；`dbCopyPath` 保留。
- 后端依赖：无。`GET storage` 返回的 `walBytes` 字段前端不再用即可，后端不用改。

### P0-2 「导出文件夹」要求手输 `~/Downloads` 或绝对路径——非程序员现实里做不到

- 定位：`client.js:6188-6221`（导出文件夹块）、`client.js:6196-6205`（input + placeholder）、`client.js:194-206`（zh 文案）、`client.js:531-543`（en 文案）
- 现状：一个文本框 placeholder「~/Downloads 或绝对路径」，旁边「保存文件夹」按钮；脚注「导出的 Markdown、CSV、Word、Excel 和日历文件会放到这里。留空并保存可恢复默认的下载文件夹。」
- 问题：非程序员不知道什么是绝对路径，也不知道 `~` 是什么；输入错误路径后端照单全收（`index.js:1942-1968` 只校验长度和 `\0`，不校验目录存在），导出时才发现文件"不见了"。
- 改法（不改后端 API，UI 层做到最好）：
  - 保留文本输入作为「自定义路径」入口，但把默认态做成主视图：
    - 新增/复用两态：当 `exportIsDefault === true`（已有字段，client.js:6137）时，主显示是「导出到：下载文件夹（默认）」+ 一个「打开文件夹」按钮（复用 `revealStorage('exportDir')`，client.js:6216-6219 已有）+ 一个低调的「自定义路径…」链接按钮；点击后才露出 input。
    - 当用户保存过自定义路径时，主显示是当前路径 + 「打开文件夹」+「改回默认」+「修改路径」。
  - 具体文案（zh / en）：
    - `dbExportDirLabel`：zh「导出文件放到哪」；en `Where exported files go`（client.js:194 / 531）
    - `dbExportDirDefault`：zh「导出到：下载文件夹（系统默认）」；en `Downloads folder (system default)`（client.js:197 / 534）
    - 新 key `dbExportDirCustomize`：zh「自定义路径…」；en `Custom path…`
    - `dbExportDirPlaceholder`：zh「粘贴一个文件夹路径，例如 /Users/你/文档/日报」；en `Paste a folder path, e.g. /Users/you/Documents/reports`（client.js:195 / 532）
    - `dbExportDirHint`：zh「不确定就留默认。导出的文件（Markdown、Word、Excel、CSV、日历）都会出现在这个文件夹里。保存后可点「打开文件夹」确认。」；en `When unsure, keep the default. Exported files (Markdown, Word, Excel, CSV, calendar) appear in this folder. After saving, use "Open folder" to verify.`（client.js:196 / 533）
    - `dbExportDirSave`：zh「用这个文件夹」；en `Use this folder`（client.js:198 / 535）
    - `dbExportDirSaveDefault`：zh「改回下载文件夹」；en `Back to Downloads`（client.js:199 / 536）
    - `dbRevealDir`：zh「打开文件夹」；en `Open folder`（client.js:206 / 543）
  - 前端预校验（client.js:4118-4141 `saveExportDir` 内加，纯前端）：保存前若输入含空格/中文字符之外的怪异字符或明显不像路径（不以 `/` 或 `~` 开头），给出警告文案但不阻止（后端接受相对路径并相对 home 解析，`index.js:143-147`）：
    - 新 key `dbExportDirWarn`：zh「提醒：路径看起来不太像文件夹位置，保存前请确认。留空则用默认下载文件夹。」；en `Heads-up: this doesn't look like a folder path. Double-check before saving; leave it empty to use the default Downloads folder.`
  - 说明：浏览器/WebView 无法弹原生文件夹选择器（`showOpenDialog` 是 Electron/宿主能力，面板 webview 没有注入），所以「浏览…」按钮做不了；这是后端/宿主能力边界，见 §9。
- 后端依赖：无（现有 `POST export-dir` 存字符串即可）。

### P0-3 「推送地址」页签的 webhook/URL 术语与占位符

- 定位：`client.js:6457-6487`（targetsPane）、`client.js:6371-6408`（targetForm）、`client.js:48-50`（targets/targetsEmpty/targetsHint）、`client.js:141-145`（webhookLabel/kind*）、`client.js:385-387`（en）
- 现状：
  - 页签名「推送地址」，hint「填一个 webhook 地址,每天生成后自动推送。」（client.js:50）
  - 表单 label「Webhook 地址」+ 下拉「推送类型：Webhook / 企业微信 / 飞书」+ placeholder「https://…」（client.js:141-145、55）
  - 错误「推送地址不对,必须是 http 或 https 的完整网址。」（client.js:126）
- 问题：「webhook」对非程序员是天书。其实用户要做的只是「把日报发到企业微信群/飞书群」，而企业微信/飞书群机器人地址就是用户在建群机器人时复制的那串 URL。
- 改法（纯文案）：
  - `targetsHint`：zh「把每天生成的日报自动发到企业微信群或飞书群。在群里添加「机器人」，复制它给的网址粘贴到这里即可。」；en `Send the daily report to a WeCom or Feishu group automatically. Add a group robot there, copy the URL it gives you, and paste it here.`（client.js:50 / 387）
  - `targetsEmpty`：zh「还没有推送地址。按上面提示添加一个群机器人即可。」；en `No push target yet. Add a group robot as described above.`（client.js:49 / 386）
  - `webhookLabel`：zh「群机器人网址」；en `Group robot URL`（client.js:141 / 478）
  - `targetKindLabel`：zh「发到哪种群」；en `Group type`（client.js:142 / 479）
  - `urlPlaceholder`：zh「粘贴机器人给的 https:// 网址」；en `Paste the https:// URL from your robot`（client.js:55 / 392）
  - `errBadUrl`：zh「网址不对。请粘贴完整的 https:// 开头网址（群机器人复制出来的那种）。」；en `That URL isn't right. Paste the full https:// URL your group robot gave you.`（client.js:126 / 463）
  - 保留 `kindWebhook`「Webhook（自定义）」/ `kindWecom`「企业微信」/ `kindFeishu`「飞书」（client.js:143-145），webhook 选项加「自定义」后缀即可。
- 后端依赖：无。

### P0-4 「Git 目录」页签的 git/仓库/提交行话与路径要求

- 定位：`client.js:6422-6455`（reposPane）、`client.js:59-62`（repos/reposEmpty/reposHint/pathPlaceholder）、`client.js:293-294`（checkSummary）
- 现状：页签「Git 目录」，hint「填一个仓库目录,日报会读它的提交记录。目录下面的标签可以多选:点一下加进这一类,再点一下去掉;都不选就按路径自动判断。支持 ~。」；placeholder「/Users/you/code/project」；检查结果「{ok} 个目录可用 · 最近 7 天读到 {commits} 条提交」
- 问题：非程序员不懂 git、仓库、提交、`~`；「都不选就按路径自动判断」是开发者心智模型。placeholder 直接示范绝对路径，但没告诉用户去哪找这个路径。
- 改法（纯文案为主）：
  - `reposHint`：zh「添加你写代码用的项目文件夹，日报会自动统计里面的改动和提交。不确定路径？在访达里找到项目文件夹，按住 option 拖到此处即可显示路径。（懂 git 的人也知道：支持 ~ 与相对路径。）」——若嫌长可拆两行。en 对应：`Add the project folders where you write code; the report counts changes and commits inside them. Not sure of the path? Find the folder in Finder and drag it here (hold option) to reveal the path.`（client.js:61 / 398）
  - `pathPlaceholder`：zh「项目文件夹路径，例如 /Users/你/code/项目」；en `Project folder path, e.g. /Users/you/code/project`（client.js:62 / 399）
  - `reposEmpty`：zh「还没有添加项目文件夹。」；en `No project folders yet.`（client.js:60 / 397）
  - `checkSummary`/`checkSummaryBad`：zh「{ok} 个文件夹正常 · 最近 7 天读到 {commits} 次代码提交」；en `{ok} folders OK · {commits} commits in the last 7 days`（client.js:293-294 / 630-631）
  - `badLabel`：zh「不可用」→「有问题」（client.js:80 / 417）；`available`：zh「可用」→「正常」（client.js:151 / 488）。
  - 探测失败原因（client.js:6449 直接渲染后端 `probe.reason`，如 `not-a-work-tree`/`git-unavailable`/`no-subprocess`）：在 client.js 加一个本地映射函数（参考 `tmeetLoginFailureText` client.js:1818 的做法），把 reason 翻成句子，新 key：
    - `repoReasonNotWorkTree`：zh「这个文件夹不是 git 仓库（或不是仓库根目录）。」；en `This folder isn't a git repository (or not the repository root).`
    - `repoReasonGitUnavailable`：zh「这台电脑上找不到 git 命令。」；en `The git command was not found on this computer.`
    - `repoReasonNoSubprocess`：zh「当前环境不允许运行检查。」；en `Checking is not allowed in this environment.`
    - `repoReasonUnknown`：zh「无法读取这个文件夹，请确认路径正确。」；en `Couldn't read this folder — please check the path.`
  - 渲染处 client.js:6449 改为 `fill(t(reasonKey), ...)`，未知 reason 兜底 `repoReasonUnknown`，不再直出后端英文串。
- 后端依赖：无（reason 字符串已返回，只是前端没翻译）。

### P0-5 「腾讯会议」登录文案出现裸词 tmeet，且「未找到 tmeet」没有下一步

- 定位：`client.js:6528-6608`（tmeetLoginBlock）、`client.js:218-267`（zh tmeet 文案）、`client.js:555-604`（en）、`client.js:1818-1827`（tmeetLoginFailureText）
- 现状：
  - `tmeetNotInstalled`：「未找到 tmeet，请先安装或配置。」（client.js:263）
  - `tmeetLoginNotInstalled`：「未找到 tmeet，无法登录腾讯会议。请先安装后再试。」（client.js:254）
  - `tmeetLogoutHint`：「会清除本机 tmeet 的登录凭证…」（client.js:246）
  - 状态行 `tmeetStatusLabel: '连接状态'`（client.js:225）
- 问题：「tmeet」是内部 CLI 名，普通用户不知道这是什么、去哪装、怎么装。「未找到 tmeet，请先安装或配置」没有给任何安装指引，等于死路。
- 改法（纯文案；安装指引如需链接见 §9）：
  - `tmeetNotInstalled`：zh「电脑上还没装腾讯会议助手（tmeet），所以读不到会议。请先安装 tmeet 再回来。」；en `The Tencent Meeting helper (tmeet) isn't installed on this computer, so meetings can't be read. Install tmeet first, then come back.`（client.js:263 / 600）
  - `tmeetLoginNotInstalled`：同上口径，zh「还没装腾讯会议助手（tmeet），无法登录。请先安装 tmeet。」；en（client.js:254 / 591）
  - `tmeetLogoutHint`：zh「会清除本机保存的腾讯会议登录凭证（tmeet），不会撤销腾讯会议账号侧的授权。」；en（client.js:246 / 583）
  - `tmeetStatusLabel`：zh「连接状态」→「读取状态」（client.js:225 / 562）
  - `tmeetHint`（client.js:219）已经较友好，保留；仅把「『腾讯会议』」书名号统一为「」。
  - 若 lead 愿意加后端/文档：在安装失败文案后附一句「安装方法见插件文档 docs/TMEET.md」或给一个本地文档链接按钮（见 §9-B5）。
- 后端依赖：无。

---

## 2. P1 问题（11 条）

### P1-1 页签计数徽章语义混乱：同一个位置有时是数字、有时是「开/关」、有时是时间、有时空

- 定位：`client.js:6093-6104`（managePanes 的 count）、`client.js:6732`（渲染 `String(item.count)`）、`client.js:3372`（.dsh-dr-tabcount）
- 现状：录入/仓库/分类/推送显示条数；会议显示「开/关」；定时显示「关」或时间「09:00」；存储显示空字符串但徽章节点仍渲染（空 span）。
- 问题：用户看到「定时 09:00」「会议 开」会困惑这是计数还是状态；「存储」后面跟一个空气泡。
- 改法（client.js:6093-6104 + 6732）：
  - 计数徽章只用于「条目数量」语义：entries/repos/categories/targets 保留数字。
  - 会议/定时改为状态点或干脆不显示徽章：把 `count` 为 `''` 或状态词时不渲染 `<span class="dsh-dr-tabcount">`（client.js:6732 加条件 `item.count !== '' ? ... : null`）。
  - 若保留会议「开/关」、定时「关/09:00」，则把它们从徽章挪到 `title`/`aria-label` 或页签下方状态行；最稳妥是隐藏（页签内已有状态行，client.js:6512-6515、6633-6636）。
  - 新 key（可选，用于 title 提示）：`tabCountAria`：zh「{n} 项」；en `{n} items`。
- 后端依赖：无。

### P1-2 「录入」页签的日期带与「录入到」标签

- 定位：`client.js:6322-6349`（entriesPane）、`client.js:6327-6347`（dateband）、`client.js:147`（entryDateLabel）
- 现状：页签「手动录入」，hint 较友好；日期带标签「录入到」+ 前一天/后一天箭头 + 「今天」。
- 问题：「录入到」偏系统口吻；箭头按钮只有图标，title 有日期但非程序员可能注意不到。整体可接受，微调。
- 改法：
  - `entryDateLabel`：zh「录入到」→「记到哪一天」；en `Entries for`（已是，client.js:484）保持（client.js:147）。
  - `addEntryOpen`：zh「＋ 记一条」已很好，保留（client.js:148）。
  - 箭头按钮 title 已有日期（client.js:6331-6332），保留。
- 后端依赖：无。

### P1-3 「分类」页签的「内置/自定义」标签与「不可删除」锁

- 定位：`client.js:6646-6715`（categoriesPane）、`client.js:298-322`（zh）、`client.js:635-659`（en）
- 现状：每行有「内置」「自定义」tag；内置行显示「不可删除」；改名/添加表单；底部「同步日历的分类」。
- 问题：「内置」对普通用户是开发词；「不可删除」像报错。hint 里「分类会用在页签、摘要、录入、目录和推送范围里」信息过载。
- 改法：
  - `categoryBuiltinTag`：zh「内置」→「默认」（client.js:306 / 643）；`categoryCustomTag`：zh「自定义」→「我添加的」（client.js:307 / 644）
  - `categoryBuiltinHint`：zh「默认分类可以改名，但不能删除。」；en `Default categories can be renamed but not deleted.`（client.js:308 / 645）
  - `categoryBuiltinLocked`：zh「不可删除」→「默认分类」（client.js:309 / 646），或保留「不可删除」但加 title。
  - `categoriesHint`：zh「给「工作、学习、个人研究」换个名字，或添加自己的分类。分类会出现在日报、录入和推送里。」；en `Rename Work, Study and Research, or add your own. Categories appear in the report, entries and push.`（client.js:300 / 637）
  - `calendarScopeHint`（client.js:311 / 648）：zh「不选则同步全部；选了只把所选分类写进日历。」保留，微调为更短。
- 后端依赖：无。

### P1-4 「定时」页签的「运行时间」「当前生效」术语

- 定位：`client.js:6489-6523`（schedulePane）、`client.js:207-217`（zh）、`client.js:544-554`（en）
- 现状：标题「每日定时」；开关「自动生成日报」；时间 label「运行时间」；hint「按这台电脑的本地时间。」；「当前生效」+ 值；按钮「保存定时设置」。
- 问题：「运行时间」「当前生效」偏系统日志口吻。
- 改法：
  - `scheduleTimeLabel`：zh「运行时间」→「每天几点生成」；en `Run at`（client.js:212 / 549）
  - `scheduleTimeHint`：zh「按这台电脑的时间。」；en `Local time on this computer.`（client.js:213 / 550）
  - `scheduleCurrent`：zh「当前生效」→「现在的设置」；en `Current setting`（client.js:214 / 551）
  - `scheduleSave`：zh「保存定时设置」→「保存」（client.js:215 / 552），或「保存设置」。
  - `scheduleDisabledHint`（client.js:211 / 548）已清楚，保留。
- 后端依赖：无。

### P1-5 「设置」总标题副标题罗列功能，像 changelog

- 定位：`client.js:6717-6721`（manageView head）、`client.js:165-166`（zh settingsTitle/settingsSubtitle）、`client.js:502-503`（en）
- 现状：标题「设置」，副标题「管理每日定时、手动录入、读取的 Git 目录、推送地址和腾讯会议。」
- 问题：副标题把 5 个功能名词堆给用户，增加认知负担；用户只想知道「我要改什么来这里」。
- 改法：
  - `settingsSubtitle`：zh「调整日报的生成时间、内容来源和推送方式。」；en `Adjust when the report is built, what goes into it, and where it's sent.`（client.js:166 / 503）
- 后端依赖：无。

### P1-6 错误提示直出后端英文/代码串（export-dir、repos probe、tmeet）

- 定位：`client.js:879-921`（describeError）、`client.js:6449`（probe.reason）、`client.js:6615`（tmeetLoadFailed fill error）
- 现状：`describeError` 对分类错误有 code 映射，但对 `invalid-export-dir`、`reveal-unavailable`、`db-not-created` 等 code 没有分支，落到 `return raw`（后端英文 error 串）。repos 探测失败直接显示 `not-a-work-tree` 等。tmeetLoadFailed 把后端 error 塞进「读取腾讯会议状态失败：{error}」。
- 问题：非程序员看到英文句子或 kebab-case code 会懵。
- 改法（client.js:879-921 加分支；纯前端）：
  - `invalid-export-dir` → 新 key `dbExportDirInvalid`（已存在，client.js:203 / 540，复用即可）：在 describeError 加 `if (cause?.code === 'invalid-export-dir') return t('dbExportDirInvalid')`。
  - `reveal-unavailable` → 新 key `dbOpenFailed`（已存在 client.js:190 / 527，复用）。
  - `db-not-created` → 复用 `dbPathMissing`（client.js:174 / 511）。
  - repos reason 映射见 P0-4。
  - tmeet 状态错误：`tmeetFailed`（client.js:264）保留，但 `{error}` 部分优先用 code 映射（参考 tmeetLoginFailureText client.js:1818），未知才回退原文。
- 后端依赖：无（code 已由后端给出，`index.js:1953/1958/1986` 等）。

### P1-7 「推送地址」列表项把完整 URL 原样展示

- 定位：`client.js:6472`（`${kind} · ${target.url}`）
- 现状：列表行显示「企业微信 · https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx…」
- 问题：URL 里可能含 token（webhook key），整串平铺在 380px 面板里既难看又是敏感信息半暴露；用户也不需要看全串。
- 改法（client.js:6472，纯前端）：
  - 显示截断：取 URL 的 origin + 路径前若干字符，或仅显示「企业微信群机器人」+ 一个「查看网址」切换。最简：`target.url.length > 40 ? target.url.slice(0, 40) + '…' : target.url`，title 属性放全串（已有 title）。
  - 新 key `targetUrlMasked`：zh「（网址已隐藏，点按查看）」可选。
  - 注：后端 `listTargets` 是否已脱敏需 e-ui 实装时确认（本审计只读，未见脱敏；`index.js:1716` 推送预览里拼了全 URL）。若后端未脱敏，前端截断只是视觉缓解，真脱敏需后端（§9-B3）。
- 后端依赖：视觉缓解无；彻底脱敏需后端（低优先）。

### P1-8 「仓库」探测徽章把数字直接拼在「可用」后

- 定位：`client.js:6447-6449`
- 现状：`可用 · 12`（count 是最近 7 天提交数）。
- 问题：裸数字「12」无单位，用户不知道是提交、文件还是天数。
- 改法：`fill(t('repoProbeOk'), { count })`，新 key `repoProbeOk`：zh「正常 · 近 7 天 {count} 次提交」；en `OK · {count} commits in 7 days`（client.js:6449）。
- 后端依赖：无。

### P1-9 表单按钮「添加」过于笼统

- 定位：`client.js:6367`（repoForm 提交按钮 `t('add')`）、`client.js:6406`（targetForm）、`client.js:6665`（categoryForm）
- 现状：三处添加表单的提交按钮都是「添加」。
- 问题：在 380px 窄栏里，「添加」不说明添加什么；虽在表单内，但用户扫一眼可能不确定。
- 改法：按表单语境改按钮文案（新 key）：
  - repo：`addRepoSubmit`：zh「添加目录」；en `Add folder`（client.js:6367）
  - target：`addTargetSubmit`：zh「添加地址」；en `Add address`（client.js:6406）
  - category：`addCategorySubmit`：zh「添加分类」；en `Add category`（client.js:6665）
  - 或复用现有 `addRepoOpen`/`addTargetOpen`/`categoryAddOpen` 去掉「＋」。
- 后端依赖：无。

### P1-10 「会议」页签状态行「尚未同步」让用户以为坏了

- 定位：`client.js:6080-6090`（tmeetStatus）、`client.js:228`（tmeetNotSynced）、`client.js:6633-6636`（status 行）
- 现状：`tmeetNotSynced: '尚未同步，下次生成日报时自动检测。'`，显示在「读取状态」行，tone 为 `is-off`。
- 问题：「尚未同步」听起来像故障；其实只是还没到生成时间。
- 改法：
  - `tmeetNotSynced`：zh「还没读取过。下次生成日报时会自动检查。」；en `Not read yet — it'll be checked automatically the next time the report is built.`（client.js:228 / 565）
  - 可选：把该行 tone 从 `is-off`（灰）改为中性，避免红色/灰色暗示异常（client.js:6635）。
- 后端依赖：无。

### P1-11 「存储」页「数据库文件尚未创建」文案时机

- 定位：`client.js:6162`（dbPathMissing）、`client.js:174`（zh）
- 现状：`dbPathMissing: '数据库文件尚未创建：生成第一份日报后会出现在这里。'`
- 问题：措辞 OK，但「数据库文件」又是行话；且新用户第一天打开设置就会看到这行，容易以为出错。
- 改法：
  - `dbPathMissing`：zh「你还没有生成过日报，所以暂时还没有保存的数据文件。生成第一份日报后这里会显示。」；en `You haven't built a report yet, so there's no data file yet. It'll appear here after the first report.`（client.js:174 / 511）
- 后端依赖：无。

---

## 3. P2 问题（11 条）

### P2-1 页签 aria-label「设置分区」

- 定位：`client.js:164`（zh manageTabsLabel）、`client.js:501`（en）、`client.js:6722`（aria-label）
- 现状：tablist 的 aria-label 是「设置分区」。
- 改法：zh「设置页签」；en `Settings tabs`（client.js:164 / 501）。仅影响读屏。
- 后端依赖：无。

### P2-2 「看日报」「设置」视图切换名

- 定位：`client.js:132-133`（read/manage）
- 现状：「看日报」「设置」。
- 改法：已足够直白，保留。仅记录为已检查。

### P2-3 「推送」按钮与「推送地址」页签重名感

- 定位：`client.js:39`（push）、`client.js:48`（targets）
- 现状：阅读视图有「推送」按钮，设置页签叫「推送地址」。
- 改法：保留（按钮是动作、页签是配置，语义不同）；记录为已检查，无需改。

### P2-4 「录入」空态文案

- 定位：`client.js:65`（entriesEmpty）、`client.js:6250`
- 现状：「这一天还没有手动录入。」
- 改法：已友好，保留。可选加一句引导「点右上角『＋ 记一条』开始」，但 addEntryOpen 按钮已在页头，重复。记录为已检查。

### P2-5 「分类」占位符「例如：阅读」

- 定位：`client.js:302`（categoryPlaceholder）
- 现状：「例如：阅读」。
- 改法：已具体，保留。

### P2-6 「定时」开关 hint 较长

- 定位：`client.js:210`（scheduleEnabledHint）
- 现状：「到点自动生成当天的日报，并把已启用的推送地址发出去。」
- 改法：可缩短为「到点自动生成日报并推送。」（client.js:210 / 547）。可选。

### P2-7 「会议」hint 长句

- 定位：`client.js:219`（tmeetHint）
- 现状：长句解释读取范围与授权账号。
- 改法：信息有用但偏长；可拆成两行或精简。保留信息，仅排版。可选。

### P2-8 「存储」芯片 11.5px 小字 + 暗色对比

- 定位：`client.js:3821`（.dsh-dr-storagechip font-size 11.5px; color var(--drj-second)）
- 现状：芯片文字 11.5px、次要色。
- 改法：若 P0-1 把芯片改成句子式，注意保持 ≥11.5px 与对比度；暗色下 `--drj-second` 对比已达标（现有体系），无需改色。记录约束。

### P2-9 文本框 monospace 字体用于路径输入

- 定位：`client.js:3816`（.dsh-dr-storagefield .dsh-dr-input 用 ui-monospace）
- 现状：导出文件夹输入框用等宽字体。
- 改法：路径用等宽合理，保留。记录为已检查。

### P2-10 「刷新」按钮在存储页与全局重名

- 定位：`client.js:6175`（dbRefresh）
- 现状：存储页内「刷新」。
- 改法：保留「刷新」；若 P0-1 降级数据库块，可考虑把刷新按钮一并弱化（小字链接按钮 `dsh-dr-linkbtn`）。可选。

### P2-11 删除确认文案「删除这条？」

- 定位：`client.js:146`（confirmRemove）、`client.js:6226-6238`（renderRemove）
- 现状：行内确认「删除这条？」+ 取消/删除。
- 改法：按对象细化更安心：新 key `confirmRemoveEntry`「删除这条记录？」/`confirmRemoveRepo`「删除这个目录？」/`confirmRemoveTarget`「删除这个推送地址？」/`confirmRemoveCategory`「删除这个分类？」。renderRemove（client.js:6226）已接收 key，可加可选参数传确认文案。P2，可选。

---

## 4. 页签结构评估（任务点 4）

- 7 个页签（录入/仓库/分类/推送/会议/定时/存储→导出）在 380px 下靠 CSS 换行处理（client.js:3663-3670），功能上不算过载，但**对非程序员偏多**。
- 不建议本轮合并页签（结构改动大、测试断言多，见 §6），但建议：
  1. 重命名「存储」→「导出」（P0-1），让页签名对准用户目的。
  2. 修掉计数徽章混乱（P1-1），徽章只留数字或全隐藏。
  3. 若未来要减页签，候选是把「分类」并入「录入」（都是内容组织），但那是 IA 改动，超出本审计范围。
- 计数徽章（tabcount，client.js:3372）本身样式没问题，问题在语义（P1-1）。

## 5. 导出文件夹：不改后端能做什么（任务点 3 专项）

后端契约：`POST export-dir { dir: string }`（index.js:1942-1968），空串恢复默认（删 preferences 行），`~` 与相对路径由 `exportDirOf` 相对 home 解析（index.js:143-147），`GET storage` 返回 `exportDir` + `exportDirIsDefault`（index.js:1922-1938）。

不改后端、纯 client.js 能做到的上限：
1. **默认态主视图**：`exportIsDefault` 时显示「导出到：下载文件夹（默认）」+「打开文件夹」（复用 `revealStorage('exportDir')`）+「自定义路径…」链接；隐藏 input。已保存自定义时显示当前路径 +「打开文件夹」+「改回默认」+「修改」。
2. **前端预校验**：保存前对不像路径的输入给警告（P0-2 的 `dbExportDirWarn`），但不阻止（后端接受）。
3. **更友好的 placeholder/示例**：给中文示例路径而非 `~/Downloads`。
4. **打开文件夹按钮**：已有（client.js:6216-6219），文案改「打开文件夹」。

做不到的（需后端/宿主，见 §9）：
- 原生「浏览…」文件夹选择器：面板 webview 无 `showOpenDialog`；需宿主注入或后端起本地 dialog（macOS 可用 osascript `choose folder`，但那是后端改动 + 权限提示）。
- 保存前校验目录真实存在：后端不校验，前端也无法在 webview 里 stat 任意路径。

结论：默认态主视图 + 打开文件夹 + 预校验警告，是**不改后端的最优解**，能覆盖 90% 非程序员场景（他们多半直接用默认下载文件夹）。

## 6. 测试与实装注意（给 e-ui，task-25）

- `test/client.mjs:4342-4363` 已有存储页断言：`tabOf(rows, '存储')`、显示真实 db 路径、芯片、操作按钮。改页签名「存储」→「导出」、改文案、去 WAL、改芯片结构后，这些断言要同步改（task-25 写作用域含 test/client.mjs）。
- `test/client.mjs:4347` 断言「存储是第七个页签，在定时之后」——页签顺序若不变则只改名字匹配。
- 计数徽章若隐藏（P1-1），`tabCount(rows, '存储') === ''`（client.mjs:4351）等断言要更新。
- 所有新 i18n key 必须**同时**加进 client.js 的 `zh`（:24-360）和 `en`（:361-693）两个对象；`t()` 兜底 `dict[key] ?? zh[key] ?? key`（client.js:6984-6992），漏 en 会回退中文。
- locale/zh.json、locale/en.json 只含 meta（title/description/detail），不含 UI 文案，**不要**往那里加。
- 不要动 `index.js`、`lib/`、`package.json` 版本号（task-25 约束）。
- 380px 布局：新文案尽量短；长 hint 用现有 `dsh-dr-panehint`（client.js:3453，12px/1.65）已能换行。
- 暗色：只用现有 `--drj-*` token，勿引入新颜色。
- a11y：新按钮保持 ≥32px 点击区（现有 `dsh-dr-linkbtn` 在 login 区有 min-height 32px，client.js:3808；普通 linkbtn 无 min-height，若新增链接按钮注意加 padding）。

## 7. 建议实装顺序（给 lead）

1. P0-1 存储→导出降级 + 去 WAL + 芯片文案（影响最大、纯文案/小结构）。
2. P0-2 导出文件夹默认态主视图 + 打开文件夹 + 预校验（非程序员最高频操作）。
3. P0-3/P0-4 推送与仓库术语重写（两个最高行话密度页签）。
4. P0-5 tmeet 裸词清理。
5. P1 批量（徽章、错误映射、按钮文案）。
6. P2 可选打磨。

## 8. 已检查、无需改的项（避免 e-ui 误改）

- 日期带箭头 title 已含日期（client.js:6331-6340）。
- 录入空态、分类占位符、删除确认结构均已友好。
- 暗色/对比度/380px 换行 CSS 已处理（client.js:3358-3830、3663-3670）。
- 视图切换「看日报/设置」命名直白。
- 路径输入等宽字体合理。

## 9. 需要改后端/宿主才能做的建议（单独列出，附值不值判断）

- **B1 原生文件夹选择器（「浏览…」按钮）**：需宿主注入 dialog 能力或后端 osascript `choose folder`。对非程序员体验提升明显，但涉及权限弹窗与新宿主 API。**值不值**：中等——默认态主视图已覆盖多数场景，可延后；若用户群常要自定义路径则值得。
- **B2 保存前校验目录存在**：后端 `POST export-dir` 增加 `existsSync` 校验并返回明确错误。改动小（index.js:1942-1968 加几行）。**值不值**：值，低成本高收益，防止用户存错路径后导出"消失"。
- **B3 推送 URL 脱敏**：`listTargets`/推送预览不再回全 URL（index.js:1716 等）。涉及安全。**值不值**：值但低优先，前端截断已缓解视觉问题。
- **B4 存储 API 去掉 walBytes**：前端已不渲染，后端可顺手删字段（index.js:1918）。**值不值**：可选，纯清理。
- **B5 tmeet 安装指引链接**：安装失败文案附 docs/TMEET.md 本地链接或 URL。需后端提供文档路径或前端硬编码。**值不值**：值，解决 P0-5 的"死路"问题；最低成本是文案里写「安装方法见插件文档」。

---
*审计完成于 2026-12-24。只读，未改任何源码。产出文件：reports/settings-063-audit.md。*
