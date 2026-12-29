# 更新记录

版本号与 `package.json` 的 `version` 保持一致，封版时打 `v<version>` 标签。

## 0.7.3 — 2026-12-29

**旧版 DSH 兼容性补强：修复 0.2.x 启动清理旧定时任务时静默失效的问题，并记录五个旧版本在隔离环境中的真实运行验证。**

### 修复

- 将旧定时任务清理抽到 `lib/schedule-compat.js`：兼容 0.2.x `catalog()` 返回数组并以 `delete({ sessionId, id })` 删除、0.3+/0.4 以 `edit({ id, action: 'delete' })` 删除，以及没有 `catalog()` 时 `list()` 返回数组或 `{ items }` 两种形状。单个任务删除失败只上报错误，不阻断启动，也不影响其余任务与旧版适配。
- 无数据库结构、配置项或已有数据变化；0.7.0 的数据目录迁移与 Windows 日历导出修复保持不变。

### 测试与文档

- 新增 `test/schedule-compat.mjs`，覆盖 0.2.x 的 `catalog() + delete()`、0.3+/0.4 的 `catalog() + edit()`、`list()` 两种返回形状、单项删除失败隔离、无方法时的安全空操作与 `catalog()` 失败上报（9 项契约检查）。
- `README.md` 更新为五个版本的隔离环境实测记录：0.2.0-rc.1、0.2.2-rc.5、0.2.3-alpha.4、0.3.0-rc.1、0.4.0-rc.1 的插件加载、存储/分类 API、数据目录迁移、手动条目写入及 Chrome 中的侧栏日报入口和设置页数据目录显示；并明确列出尚未逐项验证的真实模型生成、日历/推送与 0.2.x webServer 默认鉴权行为。
- 本机 `npm run test:ci` 采用 CI 语义（不启动无头 Chrome）时 **32/33 个脚本通过**；唯一失败是本机 macOS 沙箱中 Chrome crashpad 无权写入用户 Library 的 `test/tmeet-qr.mjs`（78/79，功能断言均通过），与本次改动无关。完整 Chrome 布局/热力图回归由可启动 Chrome 的环境或 GitHub Actions 运行。

## 0.7.2 — 2026-12-28

**数据目录迁移修复：解决 Windows 从 C 盘迁移到其他盘（如 `D:\test`）时因临时 SQLite sidecar 文件锁、目标残留旧日志、历史推送记录与错误信息缺失导致的失败和误判。**

### 修复

- **根因**：迁移的临时库与校验连接沿用默认 WAL 模式，会在 Windows 上生成并锁住临时 `-wal` / `-shm`，导致最终重命名或临时文件清理失败；目标目录只检查 `daily_report.db` 而不检查残留的 `-wal` / `-shm` / `-journal`，旧日志可能在下次打开时回放到新库上；旧推送记录里的 `targets[].error: null` 不符合记录 schema，使包含这类历史记录的数据库无法通过迁移校验；客户端对 `data-dir-migration-failed` / `data-dir-save-failed` 只显示固定文案，服务端返回的真实阶段与系统错误被吞掉。
- 迁移临时库与校验连接改为全程 SQLite `DELETE` journal（并校验 SQLite 确实采用了该模式），不进入 WAL、不产生临时 `-wal` / `-shm`；校验完成后只重命名单个数据库文件。
- 目标目录已有 `daily_report.db` 时拒绝迁移（409 `data-dir-target-exists`）；仅残留 `daily_report.db` 的 `-wal` / `-shm` / `-journal` 时同样拒绝（409 `data-dir-target-sidecars`），不覆盖也不清理这些文件；开始迁移时与每次重命名尝试前都复查冲突，避免旧日志回放到迁移后的数据上。
- 重命名对 `EBUSY` / `EPERM` / `EACCES` 做最多 6 次线性退避（80 + 160 + 240 + 320 + 400 ms，约 1.2 s）；其他错误立即失败。临时库清理与失败回滚对瞬时文件锁每个文件最多重试 4 次（40 + 80 + 120 ms），仍失败时返回残留文件及原始错误码/消息，不无限等待。
- 回滚只清理本次请求创建的目标数据库、附属文件与清理标记，并用 `dev:ino` 文件身份保护目标库：若目标库已被其他程序替换则不删除，报告 `rollback incomplete`；持续文件锁下安全保留旧库、旧目录与旧配置，响应与日志带头部错误、失败阶段及残留清单。
- 重命名后以真实 WAL 模式打开新库，再执行 `PRAGMA integrity_check` 与七张表逐行比对，通过后才写清理标记、保存配置并切换当前服务；打开、复核或保存配置任一步失败都会关闭新库、回滚本次创建的文件，旧库与旧配置保持生效，不会切换到未验证的新库或覆盖他人文件。
- 迁移失败响应新增 `stage`、`detail`、`cleanup`（`data-dir-save-failed` 同样带阶段与详情，服务端错误保留原始系统错误码与消息）；设置页在原有提示后追加本地化的失败阶段（如「重命名到目标数据库」「校验打开后的新数据库」「保存新数据目录配置」）和真实系统错误（如 `EPERM` 文案），旧后端不返回这些字段时仍兼容。
- 兼容历史推送记录里的 `targets[].error: null`：按空字符串解析，其他错误类型仍按原规则校验；包含这类旧记录的数据库可正常迁移与逐行校验。数据库域版本 6、七张表结构、备份格式均未变；默认数据库位置仍为用户主目录下的 `.dsh/storages`（Windows 通常为 `C:\Users\<用户名>\.dsh\storages\daily_report.db`），自定义目录仍可在「设置 → 导出」指定（如 `D:\test`）。
- 修复 Windows 盘符路径处理：展开、规范化与同目录判断采用 `win32` 路径语义，盘符路径大小写不敏感且 `/`、`\` 均可（`D:/test/` 与 `D:\test` 视为同一目录，再次保存直接 no-op，不迁移也不改配置）；拒绝 `D:`、`D:test` 这类盘符相对路径，界面与接口提示盘符后带斜杠（如 `D:\test`）。

### 测试

- `test/data-dir-062.mjs`：**395 项检查全部通过**。新增 Windows 语义故障注入（`rename` / `open` / `unlink` 的瞬时 `EBUSY` 重试成功；持续 `EPERM` / `EACCES` 保留旧库并回报阶段、系统错误与残留文件；文件身份保护与 `rollback incomplete`；瞬时与持续临时文件清理重试），以及 `DELETE` journal 临时库不产生临时 sidecar、目标主库或 `-wal` / `-shm` / `-journal` 任一残留均拒绝迁移、`targets[].error: null` 迁移兼容、`win32` 盘符路径与同目录比较、旧配置保留和同目标重试成功。
- `test/client.mjs` 新增失败阶段与系统错误展示、旧响应兼容断言；`test/locale.mjs` 同步校验中英文案。
- QA 全量 `npm run test:ci`：**31/32 个脚本通过**；唯一未通过的是 `test/tmeet-qr.mjs`，原因是本机 Chrome crashpad 环境限制，与本次数据目录迁移修复无关，不计为产品回归。

## 0.7.1 — 2026-12-28

**CI 修复补发：在 `daily_report` 工具的输出 schema 中补齐 `export-ics` 的交接字段，用户可见功能与 0.7.0 相同。**

### 修复

- `daily_report` 工具 `export-ics` 的输出 schema 漏声明了 `mode` 与 `opened` 两个字段。非 macOS 平台（Windows、Linux 等）的「同步日历」只导出 `.ics` 并尝试交给系统默认日历应用打开，实际返回的 `data` 含 `mode: "ics"` 与 `opened`（是否成功交给默认应用），超出 schema 声明范围，导致 `test/host.mjs` 在 Linux 模拟环境下输出校验失败、0.7.0 的 CI 门禁未通过。现已在 `index.js` 的工具输出 schema 中显式声明 `mode: { type: "string" }` 与 `opened: { type: "boolean" }`，与实现及文档一致；macOS 写入日历的 `mode`/`action` 行为不变。
- 无数据库结构、存储版本、配置项或用户数据迁移变化；已发布到 npm 的 0.7.0 不重发，以 0.7.1 补发。

### 测试

- `test/host.mjs` 新增 30 行回归断言：非 macOS `export-ics` 的真实输出包含 `mode`、`opened` 并通过输出 schema 校验；Linux 模拟 host 已 exit 0。

## 0.7.0 — 2026-12-28

### 数据目录

- 支持在「设置 → 导出」页更改日报 SQLite 数据目录。默认仍为用户主目录下的 `.dsh/storages/daily_report.db`，Windows 通常为 `C:\Users\<用户名>\.dsh\storages\daily_report.db`（默认在 C 盘，实际以用户主目录所在盘为准）。保存新目录时把现有七张表迁移到新目录的 `daily_report.db` 并校验，成功切换后旧目录里的 `daily_report.db`、`-wal`、`-shm` 于下一次插件启动时清理（旧目录里的其他文件不动）；目标目录已有 `daily_report.db` 时不覆盖，迁移失败或配置保存失败时保留原库。
- 数据目录优先级为 `DSH_DAILY_REPORT_DB` → 配置 `dataDir` → 默认目录。设置 `DSH_DAILY_REPORT_DB` 后路径以环境变量为准，界面里的数据目录只读并说明原因；配置无法保存或读取时界面同样只读并说明原因。

### 日历

- Windows 等非 macOS 平台的「同步日历」改为先导出 `.ics`，再尝试交给系统默认日历应用打开；默认应用打不开、没有关联程序或系统没有打开能力时仍视为导出成功，可手动双击 `.ics` 导入。仅 macOS 自动写入 Apple 日历，并在生成日报时自动同步；其他平台生成日报时不再尝试写系统日历。同步结果与 `daily_report` 工具的 `export-ics` 消息按「已交给默认应用打开」「未能自动打开、可手动双击导入」与 macOS 的「已写入 / 已更新日历」区分。

### 文档与维护

- 同步文档：`README.md`、`docs/BACKUP.md`、`docs/DETAIL.md` 补充 Windows 默认数据路径、自定义数据目录的迁移/清理与优先级、只读条件，以及 Windows 日历只导出 `.ics` 的行为说明。
- 重写 `README.md`：按核心能力、安装、快速上手、配置、数据与备份、环境要求与已知限制、开发与测试、文档导航重新组织；移除逐版本过程记录，修正设置页签名称与 DSH 兼容范围说明。
- 精简插件概述：更新 `package.json` 的 `description`、`locale/zh.json` 与 `locale/en.json` 的 `meta.description`，同步 `docs/market/index.json` 与 `.github/market-entry.yml` 的中英文描述。
- 新增 GitHub 维护规范：CI 工作流（Node 22 / 24）、tag 触发自动创建 GitHub Release、Issue 表单、PR 模板、`CONTRIBUTING.md` 与 `RELEASING.md`。
- 新增 `npm run check:release`（三处版本号与 tag 一致性校验）和 `npm run test:ci`（复用 `npm test` 清单并适配 CI 平台差异）。
- `reports/` 内部验证截图与日志不再纳入版本控制（`.gitignore` 忽略，本地文件保留）。
- 修正 `daily_report` 工具的 `date` 参数说明：`export-ics` 与 `build` 一样默认昨天，其余 action 默认今天（与实现和 README 对齐）。
- `check:release` 解析 CHANGELOG 时跳过 Markdown 围栏代码块内的 `##` 行，避免发布说明被截断；新增 `test/release-check.mjs` 回归用例并接入 `npm test`。
- 修复 Linux 上 `test/calendar.mjs`、`test/host.mjs`、`test/routing-050.mjs`、`test/report-edit.mjs`、`test/export-061.mjs` 因未模拟 macOS 平台而失败的问题：用测试专用 `test/support/platform.mjs` 只包住日历桩场景，并新增非 macOS 拒绝写入的断言；`lib/calendar.js` 的 macOS-only 行为未变。CI/Release 工作流升级到 `actions/checkout@v7` 与 `actions/setup-node@v7`，消除 Node.js 20 action 运行时弃用警告。

## 0.6.4 — 2026-12-28

**DeepSeek Harness 0.4.0-rc.1 兼容补发：扩展 peer 版本范围，用户可见功能与 0.6.3 相同。**

### 兼容

- `peerDependencies["@deepseek-ai/dsh-tools"]` 扩展为 `^0.2.0-rc.1 || ^0.3.0-0 || ^0.4.0-rc.1`，让 DSH 0.4.0-rc.1 的插件版本校验通过。旧范围会在加载时被判不兼容；0.6.3 已发布到 npm、不可覆盖，因此以 0.6.4 补发。没有数据库结构、存储版本或用户数据迁移变化。
- 在真实 DSH 0.4.0-rc.1 桌面应用中验证：日报面板、日期切换、导出菜单（Excel → 范围选择器 → 导出按钮）和 7 个设置页签均正常。

### 测试

- 全量 `npm test` exit 0、0 FAIL，逐脚本 ok 行合计 **4170**；`test/host.mjs` 的 **156** 项检查 0 FAIL（不打印逐条 ok，不计入 4170）；`test/locale.mjs` 的 **340** 个 key 中英对称。`test/client.mjs` 新增 `export-dir-missing`（400）/ `export-dir-failed` 前端回归断言（中英文案、编辑态保留、不误报成功），client **937 ok**。真实用户库测试前后 MD5 `bcf9a21a64cffe07811cbf4c81cb179a` 不变。

## 0.6.3 — 2026-12-24

**设置页面向非程序员优化轮：全页签去行话、导出文件夹默认态主视图、导出目录存在性校验。**

### 新增

- **设置页可用性审计与改造**（`client.js`，依据 `reports/settings-063-audit.md` 27 条问题）：「存储」页签更名「导出」并整体降级——WAL 展示删除、「各表行数」芯片改为「25 篇日报 / 10 条录入」式用户语言、数据库路径降为只读脚注并加「请不要手动修改」提示；导出文件夹改「默认态主视图」：默认时只显示「导出到：下载文件夹（默认）」+「打开文件夹」+「自定义路径…」链接，输入框隐藏，自定义态才露出路径编辑与「改回下载文件夹」；推送页 webhook 术语改「群机器人网址」并说明去哪获取；Git 目录页去 git 行话、探测徽章「正常 · 近 7 天 N 次提交」、后端 probe.reason 英文串前端映射（`repoReason` 查表）；腾讯会议页去 tmeet 裸词并补安装指引。
- **导出目录存在性校验**（`index.js`）：`POST export-dir` 非空路径保存前按 `exportDirOf` 同一解析（`~` 展开、相对路径按 home）校验目录存在且为目录，否则 400 `code=export-dir-missing` 且不落库；前端 `describeError` 接该 code（「这个文件夹不存在，请检查路径。」）并有不以 `/` `~` `X:\` 开头的预校验提醒（`exportDirLooksOff`）。
- **设置页徽章口径统一**：会议/定时/导出三个状态页签 count 为空时不渲染徽章节点；错误码映射扩充 7 条（invalid-export-dir / export-dir-missing / reveal-unavailable / db-not-created / not-logged-in / not-installed / no-url）；推送 URL 超 40 字符截断展示；「在访达中显示」等链接按钮补 ≥32px 点击区；tabcount/gcount/badge/catlock 低对比修复至 AA。

### 修复

- 读屏页签 aria-label「设置分区」→「设置页签」（`manageTabsLabel`，中英同步）。
- 分类页「同步日历的分类」补「一个都不选 = 全部同步」与「当前：全部同步」状态说明；仓库分类 chip 补「不选 = 按目录名自动判断」；定时页保存后反馈上次/下次生成时间。

### 测试

- 全量 `npm test` exit 0、0 FAIL、4160 ok；`test/host.mjs` 新增 export-dir 三态断言（缺失路径/是文件/真实目录，被拒不落库、恢复默认回基线）；`test/locale.mjs` 340 key 中英对称无缺失；真实用户库测试前后 MD5 `297952820c2ef9b2dafb7b73975cd343` 不变。

## 0.6.2 — 2026-12-24

**呈现层收尾轮：今日要点规则重写、导出默认落下载文件夹、设置新增「存储」页签、布局与阅读体验修复。**

### 新增

- **今日要点生成规则重写**（`lib/render.js`）：新增 `PHRASE_TABLE` 句式清洗表（先于 `TERM_TABLE` 应用），高价值提交输出清洗后的结果句本身，不再带「完成提交：」前缀与裸计数；P0 手写要点去尾句号、P1 完成待办改写为「待办「X」做完了」、P2 加 scope 计分与 concrete tie-break；当天提炼不出任何要点时不渲染「## 今日要点」节。要点上限由 3 提到 5（`MAX_HIGHLIGHTS`），超出部分在要点带尾部显示「另有 n 条，见明细」链接按钮，点击展开明细并滚动到明细卡（`client.js` `hl-more`）。`RENDER_VERSION` 11 → 12，存量报告自动重渲。
- **导出默认落下载文件夹**（`index.js`）：删除两处 sessionId 目录推导，`exportDir` 配置默认 `Downloads`，目录优先级为 设置存储行 → 静态配置 → Downloads；新增 `POST export-dir`（校验目录存在性）、`GET storage`（只报数据库路径与行数，不读内容）、`POST reveal`（Finder 定位白名单）。
- **设置新增「存储」页签**（`client.js`）：展示本地存储与导出说明、数据库位置、导出文件夹设置与「在访达中显示」入口；导出目录作为既有 `preferences` 表新行键 `exportDir` 落库，不新增表/字段/域版本（仍为 6），随 preferences 一起备份恢复（见 `docs/BACKUP.md`）。

### 修复

- **明细内联编辑错行**（`client.js`）：`parseMarkdown` 增加全文行偏移参数，`<details>` 内条目的行号改为全文行号，保存路径按全文行号原位重写并带 stale 校验，折叠内编辑不再串到别的行。
- **左栏「关键进展 / 完成」与右栏明细重叠**：完成节不再逐条列提交，只留手写要点与完成待办；逐条提交完整保留在明细折叠区（maxCommits 200，超出显示「另有 N 次提交（见数据库 reports 表）」）。
- **明细「＋ 记一条」重复**：新报告页签栏不再渲染第二个入口，入口只在折叠头，折叠/展开态全页各一个。
- **loadEntries 同日期并发竞态**：`entriesSeq` 请求序号守卫，快速切换日期时旧响应被拦截（`test/client.mjs` 两条乱序回归）。
- **空态与宽屏折叠**：空态块收进概览卡（唯一主按钮「生成 MM-DD」+ 至多一个昨天 ghost），空日不渲染统计格与操作行；宽屏折叠态 `is-folded` 收拢右列空白。
- **导出菜单**：`.dsh-dr-menu-range` 四类补 CSS，分组标签修正。
- **docx / ics 导出**：列表与内容格式修复（`test/docx-ics.mjs` 17 项断言全绿）。

### 测试

- 全量 `CHROME_PATH=真实Chrome npm test` exit 0、0 FAIL、4151 ok；layout 674 checks（新增 new-report 380×700 场景与要点带验收）；新增 `test/export-061.mjs` 导出管线独立测试 91 checks（文件名五格式、CSV 五列+BOM、xlsx sheet 结构、manualMarkdown 优先、ics、分类重命名重渲、500 边界、dir override），已加入 `package.json` 测试链。真实用户库测试前后 MD5 `84d174d9abd28ed2636838b9a8685301` 不变。

## 0.6.1 — 2026-12-24

**修复 0.6.0 真机走查发现的两个问题：「＋ 记一条」重复与左右两栏内容重叠。**

### 修复

- **明细展开时「＋ 记一条」不再出现两次。** 0.6.0 把「＋ 记一条」放进常驻明细折叠头（`detailFoldHead`，`client.js`）的同时，页签栏（`detailTabsBar`）里还留着旧位置的那一个，明细一展开两个按钮同屏。现在新报告的页签栏不再渲染第二个入口（`isNewReport ? null : …`），入口只在折叠头，折叠与展开两种状态下全页各只有一个；0.5.x 旧报告没有折叠头，页签栏仍是它们唯一的入口，行为不变。`test/client.mjs` 新增折叠态与展开态各一条「全页恰好一个 ＋ 记一条」断言防回归。
- **左栏「关键进展 / 完成」不再逐条列出提交。** 0.6.0 的完成节把每条 commit 原样列进左栏（`lib/render.js` doneItems 追加 commitLines），与右栏明细的完成块内容重叠，左栏不再是「总结」。现在完成节只保留手写要点与完成待办，提交改为一句「完成 N 次提交」汇总；逐条提交明细仍完整保留在右栏明细区的完成块里，一条不丢。「在做 / 待办」两节与明细区不受影响。`test/report.mjs` 同步：反引号计数 8 → 4（仅剩明细区两个完成的 hash），完成节断言改为期望汇总句并新增「不再逐条列出提交」断言；`test/client.mjs` 的 progressBand 断言同步。
- `RENDER_VERSION` 不变（仍为 10）：两栏内容都来自同一份 markdown 的重新解读，无结构变化，历史报告无需重渲染。

### 测试

- `CHROME_PATH=/nonexistent npm test` exit 0，逐条 **3101 条 ok、0 FAIL**（较 0.6.0 净增 3 条断言）。真实用户库 `~/.dsh/storages/daily_report.db` 测试前后 MD5 `3876560ecf56fb267a908b9c6c473835` 不变。

## 0.6.0 — 2026-12-23

**日报重排为「要点 → 关键进展 → 风险点 → 明细」；AI 整理只留接口，不实装。**

### 新增与改进

- **`RENDER_VERSION` 9 → 10，升级链自动重渲染。** 旧的 23 天历史日报（未被手工编辑过的）由既有 `refreshStaleReports` 机制按新版本重新渲染成新结构；`manualMarkdown` 报告仍然永不被覆盖，`touch:false` 不动 `updatedAt`。
- **今日要点（规则版，3–5 条结果句）。** 候选句按优先级拼装：手写 done 行（本来就是人话，最优先）→ 完成待办 → 高信号 commit（按 repo 聚合计数）→ 会议 summary 首句；数字一律取 snapshot.stats 原文，拼不出的不编造。当天完全没有记录时写「今日没有记录。」；有活动但拼不出结果句时写「今日暂无可提炼的结果句。」。
- **AI 整理接入点（第一期预留，不实装）。** `renderMarkdown(snapshot, { highlights: string[] })`：外部算好的要点句数组，传了（非空数组）就整体替换规则版「今日要点」，没传走规则版。硬约束写进代码注释：只基于当天 snapshot、不新增事实、不改数字。第一期不调用任何大模型。
- **关键进展三分：完成 / 在做 / 待办。** 复用现有 `### 完成/进行中/待开始` 数据跨分类扁平聚合（去重、沿用 maxCommits/maxNarrated/maxTodos 截断）；「在做」并入会话叙述与 in_progress 待办；空子节省略，三节全空则整节省略。
- **风险点规则块（无风险时整块省略）。** 规则：① sessions 带 errors 的会话（报错误数与命中的会话名，最多列 3 个）；② 待开始待办积压超过阈值 5 项；③ 会议读取失败（`meetingStatus.ok === false`）；④ 会议 summary 不可读（`summaryStatus === 'unavailable'`）。延续「没有数据就说没有，不凑数」原则。
- **明细收进折叠区。** 现有会话/文件/提交/会议明细与分类概览整体收进 `<details><summary>完整记录（…）</summary>…</details>`，maxCommits 等截断不变；分类聚合 categoryGroups 逻辑保留，三段是在它之上重排。

### 兼容与边界

- **docx 导出不折叠明细。** docx 解析器只认标题/段落/列表/表格/引用，`<details>` 会漏成普通文本，所以 `renderMarkdown` 新增 `options.format`：web/markdown 默认用 `<details>` 折叠，docx 传 `format: 'docx'` 时「明细」输出为普通 `##` 小节，不折叠。
- 函数签名不变（`renderMarkdown(snapshot, options = {})` 只增不改既有 options）；`manualMarkdown`、分类、推送范围、日历范围、导出格式均不受影响。

### 文档与测试

- `test/report.mjs`、`test/empty.mjs`、`test/tmeet-summary.mjs`、`test/routing-050.mjs`、`test/host.mjs`、`test/tmeet.mjs`、`test/schedule-054.mjs`、`test/categories.mjs` 断言更新到新结构；`test/inline-edit-053.mjs:1111` 顺带修复一处与本次无关的日期陈旧断言（写死的 `'12-15'` → 相对日期 `DAY_OLDER.slice(5)`，该断言在 12-17 写就时恰好等于 today-2，跨日后失效）。
- **客户端跟上四新节（client.js）。** `buildReportModel` 识别「今日要点 / 关键进展 / 风险点 / 明细」四节（`newSectionKind`），不再掉进「其他」页签；今日要点带替代旧「总结」摘要带，修掉有日报却误报「今天没有记录。」；`parseMarkdown` 把 `<details>/<summary>` 解析为默认折叠块（`aria-controls` 仅展开时输出），标签不再字面泄漏；风险点 danger 强调带、明细折叠计数、来源类别提示 chip（不可点）、占位句 `.dsh-dr-placeholder` 无圆点、三段统一铅笔（改一条转手工并 toast「已转为手工编辑，自动更新暂停。」）、「＋ 记一条」常驻折叠头、手工报告默认展开且「恢复自动生成」入口常显。旧版（0.5.x）报告按 `isNewReport = detail !== null` 走旧路径完整降级渲染。`test/client.mjs` 新增 34 条断言覆盖四新节渲染、`<details>` 折叠、误报修复与旧报告降级。
- **测试隔离。** 集成测试经 `plugin.apply` 启动真实插件时，`openStore` 的 auto 分支会打开真实用户 sqlite 库；9 个测试文件（`host` / `report-edit` / `routing-050` / `schedule-054` / `tmeet` / `tmeet-login` / `tmeet-logout` / `tmeet-summary` / `domain`）现于 import 插件前把 `DSH_DAILY_REPORT_DB` / `DSH_DAILY_REPORT_JSON` 指向各自临时目录、exit 恢复，`domain` 的 memoryHost 循环显式 `backend:'json'`，生产代码 `lib/domain.js` 未改。`test/layout.mjs`、`test/heat-054-browser.mjs` 驱动无头 Chrome 时改用 `mkdtempSync` 隔离临时 profile（同 `test/tmeet-qr.mjs`），不再触碰真实 Chrome profile（避免 macOS「Chrome Safe Storage」钥匙串弹窗）；`CHROME_PATH` 存在即按它解析（哨兵值则干净跳过），未设才回落系统浏览器。
- **占位文案。** 今日要点占位句由「今日没有可提炼的结果句（待确认）。」改为「今日暂无可提炼的结果句。」（`lib/render.js:465`），去掉悬空的「（待确认）」；「今日没有记录。」零活动占位不变。
- `package.json` 与 `docs/market/index.json` 升到 0.6.0（市场条目 `publishTimestamp` 使用发版时的当前 Unix 秒）。
- **测试结果：** `CHROME_PATH=/nonexistent npm test` exit 0，**27 个子测试脚本全部 exit 0**，逐条 **3098 条 ok、0 FAIL**。`client`（含其内 `layout`，无 Chrome 时 0 checks 跳过）、`routing-050 219/219`、`ui-050 40/40`、`heat-052 21/21`、`heat-054 122/122`、`report-edit 265/265`、`inline-edit-053 57/57`、`schedule-054 38/38`、`tmeet 128/128`、`tmeet-login 382/382`、`tmeet-logout 130/130`、`tmeet-qr 82/82`、`tmeet-summary 82/82` 等全绿；`host` / `collector` / `entries` / `domain` / `categories` / `meetings` / `build` / `empty` / `git` / `calendar` / `locale` / `ics` / `report` / `export-data` 输出集成结果或无编号 ok 行、exit 0。真实用户库 `~/.dsh/storages/daily_report.db` 测试前后 MD5 `de81bf3354ac7dfb185b5321382c4270`、size 757760 逐字节不变。

## 0.5.4 — 2026-12-17

**热力先看全年；到点生成的是「当天」。**

### 修复与改进

- **记录热力在窄栏也显示完整自然年。** 窄栏（<760px）不再画以今天为终点的滚动 27 周，而是与宽栏一样画**所选日期所在自然年**（标题「YYYY 年」，首帧未选好日期时用今年），统计范围都是 1 月 1 日至 `min(12 月 31 日, 今天)`。窄栏把同一自然年拆成上下两条带：**1–6 月在上、7–12 月在下，分界在 7 月 1 日所在周列**；两带各带星期轴与月份行，合计仍只有一个 roving tab stop。宽栏（≥760px）保持一整张年网格；两栏都从 1 月 1 日所在周的周一开始，普通年 53 列，闰年且 1 月 1 日为周日（2012、2040、2068、2096…）才用 54 列。年外空白占位不可点击、不计入统计也不进 Tab；未来日不可交互。
- **月份标签不再因同列而折叠。** 每带列顶的月份标签从本月 1 日所在周列开始，跨到下一个标签之前，宽度跟着跨度走；月份名因此完整可读。≤260px 时标签不隐藏，缩到 9.5px。
- **摘要的「已记录 / 最长连续」两栏统一。** 两栏都按所选自然年内已有日报的日期计算；今天之后、年外的格子不计入。连续天数按自然日跨月累计。已记录但当天会话和提交都为 0 的日期仍计入「已记录 N 天」和连续天数，保留灰底内环，提示/读屏写「已记录 · 当天没有活动」；没生成日报的过去日期仍可点击看空态。选择往年时副行仍写「今年已记录 N 天 · 最长连续 M 天」，这是已知文案口径，数字按所选年统计。
- **每日定时生成并推送「当天」的日报。** 到点触发时以本机本地时刻的 `localDateKey(Date.now())` 为准：例如 17 日 18:00 触发就生成并推送 2026-12-17，次日触发再生成次日；不再生成昨天。`nextOccurrence` 的计算不变；插件仍只在应用运行期间由 Host 进程内定时器触发，不依赖 agent 或模型。
- **启动 +20s 补偿只补今天。** 仅当定时已启用、当前本地时刻已到或已过今天的 `scheduleTime`、且今天还没有快照（`read(今天) === undefined`）时，才补 `build(今天)`；推送启用时再 `push(今天)`，`pushEnabled=false` 时只生成不推送。未到点、今天已有报告或定时关闭时不写不推；若本次启动的定时器恰好已经为今天启动构建，补偿不重复构建。不再补「昨天」，也不覆盖今天已有的报告。

### 兼容与边界

- 只改客户端热力的显示/统计和定时触发日期口径，不新增或修改存储表、字段或域版本（仍为 6），`RENDER_VERSION` 仍为 9，不改 `manualMarkdown`、分类、推送范围、日历范围、导出/备份/恢复格式；不改 `schedule` / `tmeet` 已存设置。热力只读已有日报列表与快照统计，不另存热力数据。
- **`daily_report` 工具的默认 `build` 日期仍是昨天**（`/daily` 的默认仍是昨天的日报，见 README 命令表）；只有每日定时 runner 与启动补偿改为生成/推送当天。这是两个不同入口的既定口径，不把它们混成同一个默认。
- 记录热力每格仍按当天会话数 + 提交数分五档（空 / 1–2 / 3–5 / 6–9 / 10+），不读轮次或文件数；图例在右下。窄栏脚注「色块越深，当天做的事越多」，宽栏脚注「每一天 = 日报里的会话与提交活跃度」。
- 0.5.4 没有新增或替换 `docs/preview-*.png`；现有预览图仍是旧界面样张，不展示全年两带热力、加宽月份标签或「自动生成当天的日报」文案。跨日与补偿逻辑由测试的模拟时间/状态覆盖，真实环境仍以本机系统时钟与定时器触发为准。

### 文档与测试

- `README.md`、`docs/DETAIL.md`、`docs/BACKUP.md` 与本文件更新到 0.5.4；`package.json` 与 `docs/market/index.json` 升到 0.5.4（市场条目 `publishTimestamp` 使用发版时的当前 Unix 秒）。`scripts.test` 现有 27 条，包含 `test/heat-054.mjs`、`test/schedule-054.mjs` 与既有的 `test/heat-052.mjs` 等；保留 `test/tmeet-summary.mjs` 与 `test/inline-edit-053.mjs`。
- **测试结果：** `npm test` exit 0，**27 个子测试脚本全部 exit 0**，逐条 **3927 条 ok、0 FAIL**（日志 4238 行）。`heat-054` 为 111 条 VM 检查加 141 条内嵌浏览器检查（共 252），`schedule-054 38/38`，`heat-052 21/21`；`client 801` 条加其内 `layout 780` 条 = 1581 条，`inline-edit-053 57/57`、`report-edit 265/265`、`routing-050 219/219`、`ui-050 40/40`。`host` 与 `locale` 只输出无编号的集成结果/一致性检查、exit 0，二者不计入 3927。

## 0.5.3 — 2026-12-17

**把「改一篇 Markdown」收敛成「在阅读页改这一条」。**

### 新增与改进

- **阅读页明细逐条原位编辑。** 自动生成的普通列表项、嵌套列表项、有序列表项与段落，右侧出现铅笔「编辑这一条」；当天的手动录入条目也直接出现在所属分类明细里，同样可以点铅笔。摘要保持只读，标题行标「只读」；整篇 Markdown 从主入口降为明细底部的可选入口。
- **改一条只动一条。** 自动生成条目保存时保留原行的前缀、缩进、列表符号、有序编号与原有 CRLF，只替换该条文本，其余正文保持原样；随后经既有 `POST /daily-report/api/report-edit` 写入 `manualMarkdown` 与最终 `markdown`，`snapshot` 与 `stats` 不变。手动录入条目原位改原文时保留 `id`、日期、类型、分类与 `createdAt`，只更新正文与 `updatedAt`；条目归类不改、数字不重算。
- **行内键盘与草稿。** 输入框内 `Enter` 保存、`Esc` 取消、`Shift+Enter` 换行，输入法组字中的 Enter 不提交；空内容拒绝并保留草稿。刷新重取数据但保留正在编辑的草稿；若这条自动生成明细对应的原文行已经变化，保存前提示「这一条的内容已经变了，请取消后重新编辑。」且不发请求。切日、切一级视图、打开高级编辑或删除当前条会丢弃未保存草稿。保存成功提示「已保存修改。」，焦点回到铅笔；失败保留输入并在行内说明。
- **高级编辑（Markdown）与恢复自动生成仍在。** 整篇编辑入口移到明细底部，仍可编辑当前已保存的 Markdown，保存后同样成为导出 Markdown / Word、推送、日历与 `.ics` 使用的 `manualMarkdown`；0.5.1 的校验、快捷键、遮罩 / Esc 关闭与保存期间不可关闭保持。手工正文标记仍在摘要行；「恢复自动生成」移到明细底部，先确认「确定恢复自动生成？当前手工正文会被自动生成的内容替换。」，确认后才重渲染并删除手工覆盖。之后的「重新生成」仍保留手工正文、只更新采集快照与统计。部分分类范围只输出同名 `## 分类` 段、丢弃摘要与其它段的防泄漏规则不变。

### 兼容与边界

- 只改阅读页的编辑交互与文案，不新增 HTTP 接口、存储表或字段：存储域版本仍为 6，`RENDER_VERSION` 仍为 9，`report-edit` 的 `{date, markdown}` / `{date, reset:true}`、`400 invalid-markdown`、`404 report-not-found` 契约不变；0.5.1 的 `manualMarkdown` 仍与报告一起保存和备份。
- 多行段落保存时合并为一行；引用、表格等非列表 / 非段落块保持只读，不显示铅笔。摘要是只读总览，只能改明细（或走高级编辑改整篇）。

### 文档与测试

- `README.md`、`docs/DETAIL.md`、`docs/BACKUP.md` 与本文件更新到 0.5.3；`package.json` 与 `docs/market/index.json` 升到 0.5.3，`scripts.test` 现有 25 条（含 `test/inline-edit-053.mjs`），`docs/market/index.json` 使用发版时的当前 Unix 秒。没有新增或替换 `docs/preview-*.png`：现有图仍是旧界面样张，不展示逐条铅笔、只读摘要标记或高级编辑入口。
- **测试结果：** `npm test` exit 0，**25 个子测试脚本全部 exit 0**，逐条 **3677 条 ok、0 FAIL**（日志 3965 行）。新增 `inline-edit-053 57/57`；`client 788` 条加其内 `layout 780` 条 = 1568 条（上一版为 725 + 780）。`host` 只输出集成结果、无逐条计数；`locale` 无编号 ok 行，exit 0 且中英文对称，二者不计入 3677。

## 0.5.2 — 2026-12-17

**把记录热力算回它真正显示的那段时间。**

### 修复

- **热力统计只算当前可见网格。** 窄栏（<760px）仍是以今天所在周为终点、周一开头的滚动 **27 周**，并覆盖跨年窗口；宽栏（≥760px）改为**所选日期所在自然年**，不再固定按“全年 53 周”的旧口径统计。宽栏只统计 1 月 1 日至 `min(12 月 31 日, 今天)`，窄栏只统计 27 周起点至今天；「已记录 N 天 · 最长连续 M 天」都只来自这段可见范围，连续天数按自然日并跨月、跨年累计，不再漏记或误算范围外的日报。
- **宽网格与年界对齐。** 宽网格从 1 月 1 日所在周的周一开始；普通年 53 列，只有闰年且 1 月 1 日为周日（2012、2040、2068、2096…）才使用 54 列，保证 12 月 31 日仍在网格内。为对齐而露出的上一年/下一年日期渲染为空白占位 `is-outyear`（`aria-hidden`、不可点击、不参与统计、不进入 Tab 顺序）；未来日 `is-future` 同样不可交互。宽栏标题和列范围跟随所选日期的年份，首帧还没有日期时使用今天年份；窄栏跨年时标题显示范围（如「近 27 周 · 2026–2027」）。
- **零活动但已记录的日子不再消失。** 当天有日报、但会话和提交都是 0 时，仍计入「已记录 N 天」和最长连续，但不填蓝：格子加 `is-recorded` 灰底内环，`title` / `aria-label` 明确写「已记录 · 当天没有活动」。没生成日报的日子仍不算已记录，也不冒充零活动。
- **月份标签与键盘路径。** 窗口首月一定有标签（宽网格含 1 月）；窄网格跨月时同一列只保留较早出现的月份标签，不再重复标次月 1 号。宽网格仍是一个 roving tab stop：优先当前所选日，否则今天，再否则第一个可用日；方向键左右跨周（±7 天）、上下换星期（±1 天），跳过未来日与年外占位。

### 兼容与边界

- 只修正客户端热力图的显示与统计口径，不写存储、不改日报 Markdown、导出、推送、日历或 `.ics` 的内容；只读已有日报列表，不另存统计，也不把没生成的日子算成零活动。
- 存储域版本仍为 6、`RENDER_VERSION` 仍为 9，备份格式、表与字段均不变；不清空或重写已有日报、录入、分类、目录、推送设置或备份数据，旧备份仍按原规则恢复。
- 热力活跃度仍只按当天快照的**会话数 + 提交数**分五档（空 / 1–2 / 3–5 / 6–9 / 10+），不读轮次或文件数；`已记录 N 天` 使用已有日报日期，不受活跃度为 0 影响。没有新增或替换预览图片，现有 `docs/preview-*.png` 仍是旧版界面样张，不展示 0.5.2 的热力修正。

### 文档与测试

- `README.md`、`docs/DETAIL.md`、`docs/BACKUP.md` 与本文件更新到 0.5.2：窄栏滚动 27 周与跨年标题、宽栏所选自然年与周一起始、53/54 列条件、年外占位、统计范围、零活动已记录日、月份标签与键盘规则；`package.json` 和 `docs/market/index.json` 升到 0.5.2，`scripts.test` 加入 `test/heat-052.mjs`。`docs/market/index.json` 的发布时间戳使用发版时的当前 Unix 秒。
- **测试结果：** `npm test` exit 0，**24 个子测试脚本全部 exit 0**，逐条 **3557 条 ok、0 FAIL**（日志 3843 行）。新增热力回归 `heat-052 74/74`；`client 725` 条加其内 `layout 780` 条 = 1505 条（上一版为 699 + 780）。`host` 只输出集成结果、无逐条计数；`locale` 无编号 ok 行，exit 0 且中英文对称，二者不计入 3557。

## 0.5.1 — 2026-12-17

**自动生成的日报也能直接改：整篇正文手工编辑，改完就是导出、推送和日历使用的最终版本。**

### 新增

- **看日报页可编辑全文。** 有日报时新增「编辑日报」入口，打开底部弹层，可直接修改当天已保存的 Markdown（会议、Git 提交、会话、待办、完成 / 进行中 / 待开始 / 在做各段均可改），带「已手工编辑」标记。编辑区最多 200000 字符，空 / 纯空白或非字符串由服务端拒绝；`Ctrl/⌘+Enter` 保存，`Esc` 或取消丢弃草稿，保存中不能关闭。保存成功提示「已保存修改。」并保留在阅读视图；失败保留草稿并给出可重试的错误。
- **手工正文成为最终版本。** 保存写入 `reports[date].manualMarkdown`（与 `markdown` 同值），覆盖自动生成的正文；后续导出 Markdown / Word、推送、日历与 `.ics` 都读取这个版本。字段或手工处理都只在全量范围下原样生效；按分类限定时只输出标题与所选分类显示名完全相同的 `##` 段，摘要 / 前言和其它分类丢弃，围栏代码块与注释中的 `##` 不算标题，没有匹配段也不会回退到自动内容。
- **重新生成不覆盖手工正文。** 再次生成日报会更新采集快照、统计等数据，但保留已有 `manualMarkdown`；只有在编辑弹层里点「恢复自动生成」并二次确认（「确定恢复自动生成？当前手工正文会被自动生成的内容替换。」）才重新渲染并删除手工正文。

### 兼容与边界

- **不升域版本或渲染器版本。** 仍是 schema 6、`RENDER_VERSION 9`，不新增表；`manualMarkdown` 是既有 `reports` 记录里的可选字段。旧报告没有这个字段时按自动生成处理，升级不回填。备份、恢复与离线导出都通过 `reports` 原样携带手工正文。
- **入口与 API。** 新增同源 `POST /daily-report/api/report-edit`：`{ date, markdown }` 保存，空 / 纯空白 / 非字符串 / 超过 200000 字符返回 400 `invalid-markdown`，当天没有日报返回 404 `report-not-found`；`{ date, reset: true }` 恢复自动生成。跨源返回 403，成功返回 200 `{ ok: true, report }`。
- **手动录入 / 分类变更的边界。** 带手工正文的日报不会被手动录入、分类改名或增删触发的重渲染覆盖；它们仍更新快照、统计和其它未手工编辑的日报。

### 文档与测试

- 更新 `README.md`、`docs/DETAIL.md`、`docs/BACKUP.md` 与本文件，补充全文编辑、`manualMarkdown`、分类范围输出和 `report-edit` 接口；`package.json` 与 `docs/market/index.json` 升到 0.5.1，`package.json` 的 `scripts.test` 加入 `test/report-edit.mjs`。离线预览图仍是旧版样张，不冒充 0.5.1 的编辑弹层截图。
- **测试结果：** `npm test` exit 0，23 个子测试脚本全部 exit 0，逐条 3457 条 ok、0 FAIL。新增 `test/report-edit.mjs` 265/265；`client` 699 条加其内 `layout 780` 条共 1479 条 ok，`routing-050 219/219`、`ui-050 40/40`；`tmeet 128/128`、`tmeet-login 382/382`、`tmeet-logout 130/130`、`tmeet-qr 82/82`、`tmeet-summary 82/82`、`meetings 167/167`、`domain 111/111`、`categories 102/102`、`collector 23/23`、`entries 4/4`、`build 17/17`、`empty 12/12`、`git 21/21`、`calendar 12/12`、`ics 24/24`、`report 98/98`、`export-data 59/59`；`host` 只输出集成结果、无逐条计数，`locale` 无编号 ok 行（used=265 zh=265 en=265 对称）且 exit 0，二者不计入 3457。

## 0.5.0 — 2026-12-17

**把日报从固定模板变成自己的：手写事项可修改，分类可以自己定，摘要、页签、推送和日历都跟着分类走。**

### 新增

- **分类标签可自定义。** 「设置 → 分类」列出当前全部分类并标注「内置 / 自定义」。内置 `work` / `study` / `research` 默认叫「工作 / 学习 / 个人研究」，可改名但不可删除；自定义分类可添加、改名，并在行内二次确认后删除，key 自动生成（`c-` 加 8 位小写字母数字）且不复用。名称去首尾空白并合并中间空白，需为 1–20 个字、单行、不含控制字符，重名按不区分大小写拒绝。被任意录入、仓库、推送目标或日历范围引用的分类返回 `category-in-use`，面板说明先把引用移走再删除。新分类追加在末尾，立即参与日报页签、每类一行的摘要、录入、Git 目录、推送和日历范围；内置分类改名后仍保留原蓝 / 琥珀 / 紫，自定义分类按创建顺序循环五色（青 / 玫红 / 绿 / 青蓝 / 粉）。新增、改名、删除会立即用当前分类标签与顺序重渲染全部已存日报（新增空分类补占位摘要行，删除后去掉该分类），不回填报告正文快照。
- **手动录入可编辑。** 「设置 → 手动录入」每条记录新增「编辑」：原地展开，原文（最多 500 字）、类型（完成 / 进行中 / 备注）和分类都可以改，取消还原；空或超 500 字在前端拒绝并保留草稿，服务端同样校验。编辑只更新内容与 `updatedAt`，`id`、日期、`createdAt`、完成状态保留；请求携带未知 id 或跨日期的 id 返回 404，不能借编辑把条目移到另一天。保存成功后提示「已保存修改。」，当天日报立即重渲染。
- **推送目标可按分类筛选。** 添加推送地址时新增「接收分类」多选，列表每一行也可直接切换；不选是「全部类别」，选了只发所选分类的日报（正文与摘要统计只算这些分类）。定向 Webhook 的 JSON 不含全天 `stats`，未限定范围的接收者仍收到完整日报和 `stats`。不选任何启用目标时的禁用原因和「去设置添加」入口不变。
- **日历可按分类限定范围。** 「设置 → 分类」底部新增「同步日历的分类」多选，不选表示全部类别；选了以后只把这些分类的条目写入 Calendar.app 和 `.ics`，手动同步、定时写入和 `.ics` 导出共用同一范围。偏好通过 `calendar-scope` 保存，不影响日报正文；日历事件描述改为在导出/同步时读取当时已保存的实时录入，补录或编辑后重新同步即可体现。

### 兼容与迁移

- **存储 schema 升到 6。** 新增 `preferences` 表（key → `{ value }`），保存 `categories`（`[{ key, label, builtin }]`）和 `calendarCategories`（分类 key 数组，空数组 = 全部）；`targets` 及 `repos` 的分类范围保存在各记录的 `categories` 数组，空数组对目录表示按路径猜、对推送目标表示全量。`compatibleVersions` 覆盖 1–5，旧存储缺 `preferences` 时回退三个默认分类与日历全量；旧录入缺少或已失效的分类回退到 `work` / 首个分类。读路径不改写旧记录。
- **`RENDER_VERSION` 升到 9。** 升级启动时只按当前分类重渲染旧 Markdown 与快照（不补写、不回填）；之后每次分类变更也都从已存数据重新渲染。会议归入 `work` 分类，旧的无分类章节归入首类，自定义分类不参与路径猜测。
- **接口。** `GET /daily-report/api/categories` 返回分类定义与日历范围；`POST /categories` 接受同源 JSON 的 `op`：`add { label }`、`rename { key, label }`、`remove { key }`、`calendar-scope { categories }`，错误统一带 `code`（400 的 `invalid-label` / `duplicate-label` / `unknown-category` / `invalid-categories` / `builtin-category` / `bad-request`，409 的 `category-in-use`，跨源 403）。`POST /entries` 带已有 `id` 即原地编辑；`POST /targets` 与 `/repos` 接受 `categories`（旧 `category` 参数兼容），响应统一返回按报告顺序的 `categories`。`daily_report` 工具没有新增 action，`categories` 参数现在同时适用于 `add-repo` 和 `add-target`，`add-entry` 的 `category` 接受任意当前分类 key。

### 边界

- 分类是用户可见标签，key 才是数据的稳定引用；改名不会搬动条目或改色，引用检查基于 key。自定义分类只能显式选用，不会被目录路径自动猜出。
- 推送按分类筛选作用于该目标收到的 Markdown 与 Webhook JSON（Markdown 里的统计按范围重算；非空的 Webhook 目标不携带全天 `stats`）；阅读界面与导出仍展示整份日报。日历范围只控制写入的条目，不改日报和导出。
- 分类删除不做级联：只要仍有录入、仓库、推送目标或日历范围引用就拒绝，避免静默丢失范围；删除前请先改走引用或清空范围。已被删除分类的历史自定义标签不再可恢复（key 不复用）。
- 分类改名、新分类、编辑录入与范围筛选均已由离线测试覆盖；截图仍以现有 0.4.x 白卡样张为准，未新增或伪造 0.5.0 截图。
- **测试结果：** `npm test` exit 0，22 个 node 子测试脚本全部 exit 0，整套 **3130 条 ok、0 FAIL**。新增 `test/categories.mjs` 102/102、`test/routing-050.mjs` 219/219、`test/ui-050.mjs` 32/32；`client 645/645` 且其内 layout 780 checks 全过；`collector 23/23`、`domain 111/111`、`meetings 167/167`、`tmeet 128/128`、`tmeet-login 382/382`、`tmeet-logout 130/130`、`tmeet-qr 82/82`、`tmeet-summary 82/82`、`report 98/98`、`export-data 59/59` 等；`host`、`locale` 无带编号 ok 行，均 exit 0。

### 文档与测试

- 更新 `README.md`、`docs/DETAIL.md`、`docs/BACKUP.md`、本文件，补充分类、编辑、按分类推送与日历范围、schema 6 与 `RENDER_VERSION 9`；`package.json` 与 `docs/market/index.json` 版本升到 0.5.0，`docs/market/index.json` 的 `publishTimestamp` 同步到当前真实时间。`package.json` 的 `scripts.test` 新增 `test/categories.mjs`、`test/routing-050.mjs`、`test/ui-050.mjs`。

## 0.4.5 — 2026-12-17

**把腾讯会议内容带回日报：生成日报时读取官方「元宝纪要」的摘要，放在每场会议下一行。**

### 新增

- **会议行下的内容纪要。** 对 `list-ended` 返回、按开始时间排序的前 `20` 场会议，逐场调用 `tmeet minutes get --meeting-id <id> --format json`。命令输出会在无关 JSON 信封之间定位真正的 minutes 结果，不会拿第一个 JSON 就定结论。摘要优先从最新一条可用纪要的 `overview` 中 `会议摘要：` 之后取正文；没有该标记、但含会议主题/发言人/参会人/会议时间等已知元信息头（后跟冒号）时，不把整段 `overview` 或这些前缀带进摘要，改用 `summary_points`；没有标记且无元信息头的干净正文才整段兜底。`overview` 取不到正文或按上条不可用时，用 `summary_points` 的前 `300` 码点兜底。摘要最多 `500` 码点，截断时末尾加 `…`。在 `### 腾讯会议` 每场会议的原行下新增一个缩进子项：有摘要时是 `  - 会议摘要：…`。
- **没有纪要也说清楚，不拖垮日报。** 腾讯会议未生成可用元宝纪要时写 `  - 暂无会议纪要（腾讯会议未生成元宝纪要）`；读取失败、超时或今日额度耗尽时写 `  - 会议纪要暂时读取失败，可稍后重新生成日报`。纪要读取使用独立预算：总 `20s`、单场 `6s`，超过总预算或遇到额度错误就停止读取剩余会议，其余场次记为 `unavailable`；额度错误只按独立错误码 `500246`（数字边界匹配，不匹配请求 ID / trace 等更长数字片段）或固定文案「使用次数已达今日上限」判定。原始错误不进入日报或界面；纪要阶段失败不会把已取得的会议列表或整份日报变成失败。
- **降级与刷新。** 每条会议新增 `summary`（字符串）和 `summaryStatus`（`ok` / `empty` / `unavailable`），写入报告快照的 `snapshot.meetings` 并随日报 Markdown 一并进入导出与推送。构建时，本次 `unavailable` 且同一会议上次已有可用旧摘要会保留旧摘要；本次新的 `ok` / `empty` 会覆盖旧值；整次 `list-ended` 失败仍沿用旧会议快照。`RENDER_VERSION` 升到 `8`：升级启动时只按新渲染器重排旧 Markdown，不会回填摘要，想给旧日报补纪要需要重新生成。

### 边界

- 摘要来自腾讯会议官方已生成的元宝纪要，不是插件用模型生成；插件不读取逐字稿、录制内容或 todos 原文，只把提取、截断后的摘要写入快照。会议上没有官方纪要或纪要尚未生成时只能显示「暂无」或读取失败。
- 真实 `tmeet minutes get` API 响应与真机时延尚未实测（0.4.5 当天元宝纪要额度耗尽）；`ok` / `empty` / `unavailable`、无关 JSON 信封的解析、带元信息头 `overview` 的降级、数字边界额度识别、额度提前停止、超时与旧摘要保留目前由离线夹具覆盖，不声称真机成功链已验证。

### 文档与测试

- 更新 `README.md`、`docs/TMEET.md`、`docs/DETAIL.md`、`docs/BACKUP.md` 的 0.4.5 会议摘要来源、呈现、边界、快照/备份说明与 `RENDER_VERSION 8`；本文件新增 0.4.5 条目，`package.json` 与 `docs/market/index.json` 版本升到 0.4.5。`docs/preview-tmeet*.png` 仍是 0.4.0 的会议读取成功态旧样张，不含 0.4.5 会议摘要；没有新增或替换假图。
- **测试结果：** `npm test` exit 0，19 个子测试脚本全部 exit 0，整套 **2683 条 ok、0 FAIL**；新增 `test/tmeet-summary.mjs` 82/82，`meetings 167/167`、`tmeet 128/128`、`tmeet-login 382/382`、`tmeet-logout 130/130`、`tmeet-qr 82/82`、`client 1368/1368`（含 `layout 780` 项）、`build 17/17`、`report 98/98`；`host`、`locale` 无编号断言、exit 0。

## 0.4.4 — 2026-12-17

**修复「本机已没有 `tmeet` 凭证时，点取消授权误报失败」。**

### 修复

- **根因。** 真机复现：当本机 `tmeet` 已没有本地凭证时，`tmeet auth logout` 以退出码 1 结束，stderr 为 `Error: user config is empty, please use 'tmeet auth login'`。旧 `executeLogout` 只把退出码 0 判为成功，Host 于是返回 HTTP 502 `{ ok: false, code: 'logout-failed' }`，面板弹出「取消授权没有成功，请稍后重试。」并停在原登录区。
- **取消授权的幂等语义。** `lib/tmeet-login.js` 仅在 `tmeet auth logout` **退出码为 1** 时，读取**本次** logout 已收集的 stdout 与 stderr（各最多 8 KiB），经 `stripAnsi` 后保守匹配 `/\buser config is empty\b|\bnot logged in\b/i`（忽略大小写）；两者同时满足才视为“本来没有可清的凭证”的幂等成功，退出码不是 1（包括退出码 2 即使输出相同文案）或退出码 1 但文案不匹配都不算成功。此时与正常取消授权一样：Host 把内存中的最近读取状态记为安全值 `not-logged-in`，登录会话回到 `idle`，响应 HTTP 200 `{ ok: true, login: { state: 'idle', ... } }`；面板提示「已清除本机授权凭证。」并回到未登录的「登录腾讯会议」。客户端无改动。
- **失败边界不变。** 其他情况——退出码不是 1（包括退出码 2 即使文案相同）、退出码 1 但文案不匹配（例如钥匙串被锁）、超时或未安装——仍分别返回 `logout-failed`、`timeout`、`not-installed`（HTTP 502），保留原登录区与失败 toast；原始 CLI stdout/stderr 不进入响应、页面、toast 或日志。幂等成功同样只改 Host 内存，不写 `daily_report` 存储，不改已有日报、会议快照、设置或备份。
- **回归。** `test/tmeet-logout.mjs` 与 `test/tmeet-login.mjs` 新增“已无凭证的 CLI 退出 1 仍按成功处理”“无关错误仍失败（含退出码 2 即使文案相同）”、非 0 输出不泄露、存储/报告不变、已无凭证的 UI 清除后回到登录且不重建日报等用例；Host 的 `already logged out CLI` 场景覆盖 200 idle、内存 `last` 安全值、store/report 不变与无 raw 文本。

### 文档与测试

- 更新 `README.md`、`docs/TMEET.md`、`docs/DETAIL.md`、`docs/BACKUP.md` 的取消授权语义、真实根因与存储/备份边界；新增本文件条目并同步 `package.json` 与 `docs/market/index.json` 为 0.4.4。`docs/preview-tmeet*.png` 仍是 0.4.0 的会议读取成功态旧样张，不代表 0.4.4 的取消授权界面，未新增假图。
- **测试结果：** `npm test` exit 0，18 个子测试脚本全部通过，整套 **2517 条 ok、0 FAIL**；其中 `tmeet 127/127`、`tmeet-login 382/382`、`tmeet-logout 130/130`、`tmeet-qr 82/82`（含 Apple Vision 独立解码 11 张），`client` 全过、`layout 780` 项保持。`test/tmeet-qr.mjs` 等既有分组不变。

## 0.4.3 — 2026-12-17

**腾讯会议授权改为在「设置 → 会议」卡内显示本地二维码，用手机扫码完成；不再自动打开浏览器或跳转。**

### 新增

- **本地二维码扫码授权。** 点「登录腾讯会议」后仍由本机 `tmeet auth login --no-browser` 取得临时授权链接；`pending` 尚未拿到链接时显示「正在获取授权链接…」。拿到 HTTPS 链接后，客户端用内联的 Nayuki QR 编码器在本机生成 SVG 二维码并直接画在会议卡里：静区 4 模块、白底黑块、176×176，`role="img"` 且可访问名为「腾讯会议授权二维码」，授权链接本身不作为页面文字显示。二维码下方依次显示「用手机扫一扫下面的二维码，在手机上完成授权。」与「二维码在本机生成，不上传、不写入磁盘或日志。」轮询或顶部刷新拿到新的授权链接会重绘二维码；二维码与链接不发起网络请求、不上传，也不写入磁盘、日志、日报或报告；授权链接只在当前进程内存。
- **手动打开与安全兜底。** 二维码下方保留「在右侧浏览器中打开授权页」与「取消登录」，只有用户点击前者时才调用 DSH 右侧内置 Browser 的 `openTab('browser', { params: { url } })`，不再自动打开标签或窗口。宿主没有可用 `openTab`、同步抛错或返回的 Promise 被拒绝时显示「无法在面板内打开授权页」，给出新窗口打开的安全外链「打开腾讯会议授权页面」（`target="_blank"`、`rel="noopener noreferrer"`），保留二维码、重试与取消。授权链接超出二维码容量时提示「二维码生成失败，请改用浏览器打开授权页。」，不画二维码，回退为同样的手动打开与安全外链。
- **登录会话清理。** 取消登录、授权成功、授权失败或超时、关闭「读取腾讯会议」、离开会议页签或卸载面板后停止轮询并清除二维码与临时授权链接；后台登录子进程在取消、超时、关闭开关或插件卸载时终止。`pending` 期间不显示「取消授权」，0.4.2 的「取消授权」只清本机 tmeet 凭证的语义不变。新增 `client.js` 中英文二维码等待文案、二维码 `aria-label` 与编码失败/手动打开失败的提示；插件仍不调用系统浏览器、系统 opener 或任何 `open`/`start`/`xdg-open` 命令。

### 修复

- **不再自动跳出授权页。** 授权链接不再由 Host 或客户端自动交给系统浏览器或右侧内置 Browser；是否打开浏览器完全由用户点击决定，手机扫码成为默认路径。二维码只在本机从内存中的 HTTPS 链接生成，不改变会议读取、日报生成、存储域版本或备份格式。

### 文档与测试

- 同步更新 `README.md`、`docs/TMEET.md`、`docs/DETAIL.md`、`docs/BACKUP.md`：新授权流程、对应“手动打开/二维码容量失败”状态、文案、可访问性与清理边界、Host/客户端合同和存储/备份说明；保留 0.4.2 的退出授权说明。`docs/preview-tmeet*.png` 仍是 0.4.0 的会议读取成功态旧样张，不冒充 0.4.3 的二维码界面，也没有新增假图。README 的「第三方许可」补充 Nayuki QR Code generator library 归属（Copyright (c) Project Nayuki，MIT License）；文案改为「二维码在本机生成，不上传、不写入磁盘或日志。」，不再承诺授权链接在扫码后仍只留在本机（手机扫码会使授权链接到达手机；链接本身仍只在当前进程内存，不落盘、日志、日报或备份）。
- **测试结果：** `npm test` exit 0，18 个子测试脚本全部通过，整套 **2477 条 ok、0 FAIL**。0.4.3 新增独立 `test/tmeet-qr.mjs`（已接入 `npm test`，紧跟在 `test/tmeet-logout.mjs` 之后）：`tmeet-qr 82/82`，其中用 Apple Vision 独立解码 11 张（矩阵 PNG 8 张 + Chrome 实际 SVG 3 张）；`tmeet 127/127`、`tmeet-login 363/363`、`tmeet-logout 109/109`，`client` 全过、`layout 780` 项保持。

## 0.4.2 — 2026-12-17

**腾讯会议授权改在 DSH 右侧内置 Browser 中完成，并支持取消本机授权（只清本机凭证）。**

### 新增

- **内置 Browser 登录。** 授权页不再由插件拉起系统浏览器。等待授权期间，客户端通过 `ctx.get('sidebarRight').openTab('browser', { params: { url } })` 把临时 HTTPS 授权链接交给 DSH Desktop 右侧的内置 Browser 标签，并提示「授权页已在右侧浏览器中打开，完成后回到这里即可。」每个登录尝试只自动打开一次，轮询刷新、重渲染、顶部刷新或切换设置页签后回来都不重复开标签，也不会重新开始轮询；还没拿到链接时显示「正在获取授权链接…」。若宿主没有 `sidebarRight` / `openTab`、调用同步抛错或 Promise 被拒绝，则显示「无法在面板内打开授权页」，给出在新窗口打开的原生外链「打开腾讯会议授权页面」，并可点「在右侧浏览器中打开授权页」重试；等待期间始终可「取消登录」。内嵌授权依赖 DSH Desktop 的右侧内置 Browser（Electron `<webview>`，不受页面 iframe 嵌入策略限制）；Web 环境的内置 Browser 使用 iframe，授权页拒绝嵌入时可能无法完成。插件无法感知 Browser 内部页面加载失败。
- **取消授权（只清本机凭证）。** 「设置 → 会议」的登录区在当前登录会话 `done` 或上次同步成功（`lastOk`）且不在等待授权时显示「取消授权」，下方常驻说明「会清除本机 tmeet 的登录凭证，不会撤销腾讯会议账号侧的授权。」点击后直接调用本机 `tmeet auth logout`（不弹二次确认，默认超时 15 秒，可用 `DSH_DAILY_REPORT_TMEET_LOGOUT_TIMEOUT_MS` 覆盖），不撤销腾讯会议账号侧授权，不删除已有日报、会议快照、设置或备份。请求在飞时按钮显示「正在取消授权…」并禁用登录、重试和取消类控件；成功 toast「已清除本机授权凭证。」，Host 内存中的最近读取状态变为未登录、登录区回到「登录腾讯会议」；失败 toast「取消授权没有成功，请稍后重试。」并保留原登录区与可用按钮。取消授权不会删除已写入日报的会议；即使重新生成，失败时仍保留上次成功采集的会议。
- **登录接口与 Host 合同。** `POST /daily-report/api/tmeet-login` 的 `action` 增加 `logout`：与 `start` / `cancel` 一样要求同源 JSON（415 / 403 / 400）；读取开关关闭时 `start` 400，`logout` 在途时 `start` 409 `logout-in-progress`，`logout` 成功回 200 + `idle` 登录快照，失败回 502 `{ ok:false, code:'not-installed'|'logout-failed'|'timeout' }`（不回传原始 CLI 输出）。`lib/tmeet-login.js` 的 `createTmeetLogin` 返回新增 `logout` / `isLoggingOut`；若登录仍在 `pending`，`logout` 先取消登录子进程与探测再执行 CLI；并发 logout 共享一次运行，成功后才回 `idle`。Host 已完全移除系统 opener 及其 helper，只返回临时授权链接；客户端仍每秒轮询登录状态，取消、超时、关闭开关或卸载时终止子进程并清空链接。登录会话与链接仍只在内存，不落库、不进备份。

### 文档与测试

- 更新 `test/tmeet-login.mjs`、`test/tmeet.mjs`、`test/client.mjs` 覆盖内置 Browser 打开成功/缺失/抛错/异步拒绝、每次尝试只自动打开一次、手动重试与外链兜底、`logout` 的 HTTP/CLI 合同、并发与取消，以及设置页「取消授权」可见性、忙碌、成功/失败与轮询清理；独立验收脚本 `test/tmeet-logout.mjs` 同时覆盖取消授权端到端检查，已接入 `npm test`（紧跟 `test/tmeet-login.mjs` 之后）。
- **测试结果：** `npm test` exit 0，17 个子测试脚本全部通过；分组结果为 `tmeet-logout 105/105`（Host 59 + UI 46）、`tmeet-login 363/363`、`tmeet 127/127`、`client 577 项` + `layout 780 项`、`locale 219/219`（整套没有总计数字）。
- `README.md`、`docs/TMEET.md`、`docs/DETAIL.md`、`docs/BACKUP.md` 同步内置 Browser 登录与兜底、取消授权的语义/文案/失败处理、接口和 Host 合同、存储与备份边界。0.4.2 的真实桌面内嵌授权与取消授权路径尚未在本机真机验证；已验证的是 0.4.1 的真机登录读取路径与 0.4.2 的离线模拟。各说明页仍保留 `docs/preview-tmeet*.png`（0.4.0 会议读取成功态），它们不是内嵌登录/取消授权截图。

## 0.4.1 — 2026-12-17

**腾讯会议在设置页内完成登录，不再要求先开终端。**

### 新增

- **面板内登录（设置 → 会议）。** 开关开启且最近一次读取的失败码是 `not-logged-in` 时，会议卡内出现「登录腾讯会议」。点击后插件启动本机 `tmeet auth login --no-browser`，并尝试用系统默认浏览器打开授权页；等待时先显示「正在获取授权链接…」，拿到链接后提示「已尝试打开浏览器授权页面。若没有弹出，请点下面的链接打开。」，同时给一个在新窗口打开的「打开腾讯会议授权页面」链接兜底。等待期间可点「取消登录」；登录成功后显示「已登录腾讯会议。重新生成日报后会把本次会议写入日报。」并提供「重新登录」，**不自动重算日报**，要重新生成才会把会议写进去。超时、拿不到授权链接、授权未完成、启动失败都有对应说明和「重新登录」重试，读取登录状态失败则显示说明和「重试」；`not-installed` 只提示先安装，不显示无效的登录按钮。
- **登录会话只在 Host 进程内存。** 新增 `lib/tmeet-login.js` 的 `createTmeetLogin`：后台每 2 秒查询一次 `tmeet auth status`，默认整次等待 5 分钟、等 URL 15 秒；取消、超时、关闭「读取腾讯会议」或卸载插件都会终止登录子进程并清空临时授权链接。登录状态不写 `daily_report` 存储域、不进离线备份，也不写日志；临时授权链接只在 `pending` 期间经接口返回并用于 `<a href>`，不落盘。重载插件或重启 DSH 后需要重新登录。关闭开关时登录区隐藏；开关保存失败仍 toast 并回滚。
- **登录接口与可访问性。** 新增 `GET /daily-report/api/tmeet-login` 读取当前登录状态，`POST /daily-report/api/tmeet-login` 接受 `{ action: "start" | "cancel" }`（要求 `application/json` 且同源；非法请求 415 / 403 / 400）。登录、取消与重试都是原生 `<button>`，授权链接是原生 `<a>`；打开授权页不抢焦点，Tab 可到达这些控件。关闭开关会取消进行中的登录并隐藏登录区，再次打开后若上次读取仍是未登录，登录按钮会回来。

### 文档与测试

- 新增 `test/tmeet-login.mjs`，覆盖启动/等待授权 URL/成功/取消/超时/关闭开关/卸载清理、授权链接不外泄与同源检查；补 `test/client.mjs` 登录区各状态、按钮文案与轮询交互，并更新 `test/tmeet.mjs` 的未登录文案断言。
- `README.md`、`docs/TMEET.md`、`docs/DETAIL.md`、`docs/BACKUP.md` 同步面板内登录步骤、状态与失败处理、接口/登录合同、存储与备份边界；明确仍只经本机 `tmeet` CLI 读取已结束会议，不检测腾讯会议桌面客户端里未结束的会，也不创建、加入或录制会议。2026-12-17 本机真机实测通过：设置 → 会议 → 登录腾讯会议 → 浏览器授权成功 → 面板显示已登录；重新生成当天日报后读到 1 场已结束会议并写入「腾讯会议」分组。取消与失败分支的真实浏览器路径仍以离线测试为准。

## 0.4.0 — 2026-12-17

**腾讯会议只读接入日报：默认开启，会议读取失败不拦日报生成。**

### 新增

- **腾讯会议自动入日报（可选）。** 设置页多出第五个页签「会议」（手动录入 / Git 目录 / 推送地址 / 会议 / 定时），页签计数显示「开 / 关」。开关「读取腾讯会议」默认开启，切换即 POST `tmeet` 保存；保存失败 toast 并保持原状，不重算已有日报，下次生成 / 重新生成才采集。卡底「连接状态」显示尚未同步、上次成功读取的会议数或失败原因，状态请求失败可在页内重试；完整前置条件、隐私边界和排查见新增的 [docs/TMEET.md](docs/TMEET.md)。
- **只读采集器 `lib/meetings.js`。** 导出 `collectMeetings({ subprocess, signal, date, executable?, timeoutMs? })`，只读调用本机 `tmeet meeting list-ended --start <ISO> --end <ISO> --page-size 30 --format json`，翻页最多 5 页、默认整次预算 15 秒。可执行文件按 `executable` 入参 → `TMEET_BIN` → `subprocess.resolveExecutable('tmeet')` → DSH 桌面安装路径回退；失败码 `not-installed` / `not-logged-in` / `timeout` / `bad-json` / `failed`。成功结果丢弃缺 `id` 或 `start` 的条目，空标题写「线上会议」，按 `id` 去重、本地只留当天 `[00:00, 次日 00:00)`，按开始时间升序，只保留 `{ id, subject, start, end, durationMinutes }`（不落库会议号、组织者、纪要或逐字稿）。
- **写进日报的格式。** `RENDER_VERSION` 升到 7：启用后「工作」分类开头加 `### 腾讯会议`，每行 `- HH:mm–HH:mm · 标题（时长）`（不足 1 分钟、N 分钟、H 小时、H 小时 M 分钟，缺失/非正时长写「时长未知」），每类最多 20 场，超出写「…… 另有 N 场会议」。工作摘要多出「N 场会议」，会议主题按规则进入最多三条重点；没有会议不影响旧输出。采集失败仍生成其余日报，失败不抹掉当天上一次成功采集的会议；关闭开关后不调用 tmeet、`snapshot.meetings` 写空数组、`meetingStatus` 为 null。

### 数据与接口

- 存储域升到 **version 5**（兼容 1–4），新增第六张表 `tmeet`：`{ enabled, updatedAt }`，没有记录时默认开启；`compatibleVersions` 仍覆盖 1–4。
- 报告快照在启用会议时新增 `snapshot.meetings` 与 `snapshot.meetingStatus`（`{ ok, code, error, at, count? }`）；`error` 是 build 写入的固定安全摘要，不保存原始 CLI 输出。设置页只有 `not-logged-in` / `not-installed` 单独本地化，其他失败显示「同步失败：安全摘要」（缺摘要时退回 code）。旧日报不重采，改开关或补录只重渲染已有快照。
- 新增 `GET /daily-report/api/tmeet` → `{ ok: true, tmeet: { enabled, last } }`（`last` 取存储快照中 `at` 最新的一次同步状态）；`POST /daily-report/api/tmeet` 只接受 `{ enabled: boolean }`，持久化并返回同结构，非法值回 400，不触发 build。
- 离线取数 `tools/export-report-data.mjs` 升级：`backup.json` 的 `domainVersion` 为 5，`data` 带 `tmeet`，`counts` 带 `tmeet`；旧存储没有该表时导出空表 `{}`、计数 0。面板内一键导出/恢复仍是后续方案，语义见 [docs/BACKUP.md](docs/BACKUP.md)。

### 测试与文档

- 新增 `test/meetings.mjs`（CLI 参数/分页/可执行查找/失败码/归一与去重）和 `test/tmeet.mjs`（Host 设置与开关持久化、API、接入 build 与失败隔离），并补入 `npm test`。`test/domain.mjs`、`test/build.mjs`、`test/report.mjs`、`test/client.mjs`、`test/locale.mjs`、`test/export-data.mjs` 补会议域迁移、渲染、设置页交互、中英文案一致性和域 5 备份夹具；`npm test` 全部通过。
- README、`docs/DETAIL.md`、`docs/BACKUP.md` 同步到六张表 / 域 5 / RENDER_VERSION 7 / 采集合同与设置页；新增 `docs/TMEET.md` 与会议页样张 `docs/preview-tmeet*.png`。成功响应的字段名与分页 token 目前按 schema 容错，尚未在已登录的真机上验证。

## 0.3.5 — 2026-12-17

**热力图能点开日期；新增删插件后也能用的离线取数命令。**

### 新增

- **记录热力每一格都可点。** 非未来的格子改成真正的按钮：点哪天就打开哪天的日报（空日也照常显示那天的空态），`.is-selected` 给所选日期与今天相同的外环。每个网格仍只有一个 roving tab stop；聚焦后用方向键在周列/星期之间移动，跳过未来的格子；`title` 末尾提示「· 点击查看这一天」，`aria-current="date"` 留给当前所选日期。未来日期仍然不可点。
- **离线取数工具 `tools/export-report-data.mjs`。** 不导入插件、不联网、不修改源文件，直接读 DSH 的 `~/.dsh/storages/daily_report.json`（`DSH_HOME` 改过时自动跟随；也支持 `--storage <文件>`）。卸掉插件后仍能把数据带走：

  ```bash
  node tools/export-report-data.mjs --out ~/Desktop/我的日报
  # 或 npm run export-data -- --out ~/Desktop/我的日报
  ```

  写出 `reports/<日期>.md`（每天原文）、`entries.csv`（UTF-8 BOM，Excel 可开）、`backup.json`（`dsh-daily-report-backup` v1 信封 + `data` 的稳定 JSON sha256）和中文 `README.txt`。默认**不导出推送地址**（webhook 里带密钥），顶层用 `omittedTargets` 记录跳过几条；确实要备份时加 `--include-secrets`，输出 README 会标红提醒。
- **测试。** 新增 `test/export-data.mjs`（稳定序列化/校验和、默认不泄漏 URL/token、`--include-secrets`、Markdown/CSV、缺文件/坏 JSON/错形状的中文报错），并接入 `npm test`；`package.json` 增加 `export-data` 脚本和 `tools/` 打包项。

### 文档

- `docs/BACKUP.md` 更新：备份信封默认整表省略 `targets`（而不是写脱敏占位行），增加 `omittedTargets`；补上 A0 离线取数命令；面板里的导出/恢复与自动快照仍按 v0.4 排期。

## 0.3.4 — 2026-12-16

修掉没有启用推送地址时，操作行提示把按钮挤出窄栏左边界的问题。

### 修复

- **提示行从操作行里移出来。** 旧版把「未配置启用的推送地址 / 去设置添加」当成操作行里的第五个 flex 项；0.3.3 让四项 `nowrap` 后，这个提示参与宽度计算，在 380px 等窄栏把按钮行撑出左边界。现在提示是操作行正下方的独立块：11.5px、行高 1.5、次级色、`margin-top: 2px`、`flex-wrap: wrap`、`gap: 2px 6px`；容器 >420px 时右对齐，≤420px 时左对齐。只有没有启用目标且数据加载完成时才渲染，有启用地址时不渲染；操作行本身的四项、CSS 和几何都没有改动。
- **新增真 Chrome 布局回归 `test/layout.mjs`。** 直接挂载真实 `client.js` 的预览页，在无头 Chrome 里量测 5 种 fixture 状态 × 2 种主题 × 7 个宽度（372/374/380/421/560/600/860）= 70 个样本，确认四个操作控件保持一行、无左右溢出，且提示行位于操作行下方。`npm test` 末尾自动调用；没有 Chrome 的环境明确跳过这一组。
- **教训：0.3.3 的预览只覆盖了「有启用目标」的数据。** 无启用目标分支根本没有被截图覆盖，于是提示行导致的溢出没在发布前暴露；以后动操作行要找真实浏览器量测，并覆盖无启用目标这种空数据分支。

## 0.3.3 — 2026-12-16

修掉操作行在真机窄栏下的溢出与换行，把「昨天」的入口交给日期导航。

### 修复

- **操作行固定四项，删掉 `⋯`。** 移除操作行的 `⋯` 按钮与 `moreMenu` / `moreItems`；有日报时依次是「重新生成」「导出」「同步日历」「推送」，没有日报时首项是「生成日报」，后三项仍占位但禁用。不再有第五个「更多」动作，也不再在操作行里出现「查看昨天 / 生成昨天」。
- **窄栏布局。** 容器 ≥421px 时四项 `nowrap`、整体靠右对齐；≤420px 时改为左对齐并允许折行兜底；≤350px 时再次收紧列间距（2px→0）和按钮内边距。真机 374px 下旧版 5 项（含 `⋯`）会因字体实际宽度溢出约 6px，这是这次修复的直接原因。
- **昨天仍可达。** 日期行 `‹` 向前一步到昨天（`›` 按自然日步进且不会越过今天）；日期下拉的选项带「今天 ·」「昨天 ·」前缀，如「昨天 · 12-15 周一 · 2 会话」；今天空态的次按钮仍按昨天是否已有日报显示「查看昨天 MM-DD」或「生成昨天 MM-DD」。
- **日期箭头更好点也更好读。** `‹`、`›` 的 `title` 和 `aria-label` 都带目标日期（「前一天 · MM-DD」 / 「后一天 · MM-DD」），点击热区不小于 32×32px。

## 0.3.2 — 2026-12-16

把「生成日报」从 ⋯ 菜单里请出来，变成看日报时始终可见的动作。

### 改进

- **常驻生成按钮。** 有日报时动作行第一位显示浅蓝描边的「重新生成」，没有日报时显示「生成日报」；都带刷新图标和完整日期提示（如「重新生成 12-15 的日报」）。点击直接生成当前显示日期的日报，忙碌时显示「正在生成……」并禁用。
- **更多菜单只保留今天的昨天捷径。** 「重新生成此日日报」不再藏在 ⋯ 里；过去日期不再渲染 ⋯。今天仍可通过 ⋯ 里的「查看昨天 / 生成昨天」切到昨天或补生昨天。
- 窄容器（≤420px）压缩动作间距，中文界面 380px 空闲时五个动作仍排在一行（英文文案较长时会换行）；看今天且昨天已有日报时，不再把 ⋯ 挤到单独一行。
- **读失败时不会误生成。** 日报读取失败（`bodyError` 属于当前日期）时，首位的生成按钮与其他依赖日报的动作一起禁用，只留错误卡的「重试」；避免把「读取失败」当成「没有日报」并覆盖已有内容。切换日期或手动刷新会收起之前打开的菜单，避免残留遮罩。

## 0.3.1 — 2026-12-16

修掉导出菜单错位，并把每天的定时设置搬进面板，让「何时生成」也能自己改。

### 修复

- **导出格式菜单回到触发器旁边。** 以前菜单挂在整行操作区上，`right: 0` 让它掉到最右侧、压在推送提示下面。现在放进「导出」分段控件自己的相对定位容器，贴齐下拉按钮右边缘；极窄宽度改左对齐，菜单不再超出面板。
- 导出主按钮与下拉箭头合成一枚分段按钮：去掉中间白缝，两个点击区连成 36px 高的整体。

### 新增：设置 → 定时

- 设置新增第四个页签「定时」，带当前时间（关闭时显示「关」）。可开关「自动生成日报」、选择运行时间（`HH:mm`），点「保存定时设置」生效；没改动时保存按钮禁用，不重复提交。
- 定时设置写入存储域的 `schedule` 表（域版本 4，兼容 1–3），不再只读 `config`。重载后以表里的值为准，`config` 里的 `scheduleEnabled` / `scheduleTime` 只作为首次启动的默认值。
- 保存后立即重排 Host 的定时器：先停旧定时器，再按新时间启动；关闭开关会停掉定时器，但保留上次的时间，重新打开即可继续用。
- Host 的 `/daily-report/api/schedule` 只接受 `{ enabled: boolean, time: "HH:mm" }`，格式不合法回 400 且不改动已存设置；启动补偿（开机 20 秒后补昨天）也遵循这个开关。

### 文档与验证

- 新增 `docs/BACKUP.md`：记录现在已经落库的位置与表，以及导出/导入备份、自动快照与恢复的实施方案。
- `test/client.mjs` 新增导出菜单归属与定时表单交互断言；`test/host.mjs` 新增 schedule 持久化、非法参数拒绝、再次修改断言。`npm test` 全绿。

## 0.3.0 — 2026-12-16

界面改为「一页纸 · 一个蓝」的卡片式日报，去掉上一版的整屏渐变 hero、彩色摘要卡和多重描边。

### 新界面

- 顶栏改为「看日报 / 设置」分段；旧「阅读 / 管理」两级入口合并，设置内含定时、手动录入、Git 目录、推送地址四张页签（定时为 0.3.1 新增）。
- 看日报顶部新增「记录热力」卡：按已有日报画出 27 周（窄栏）/ 全年 53 周（≥760px）的热力图，周一开头、今天描边、月份标签、五级蓝色图例，以及「已记录 N 天 · 最长连续 M 天」。
- 当天概览合并为一张白卡：大号日期、2×2 彩色统计格（会话蓝、轮次紫、文件青、提交琥珀）、导出主按钮与次级文字动作、无框摘要。
- 明细按「完成 / 进行中 / 待开始 / 在做 / 备注」放进浅灰圆角分组卡，带状态图标与条目数；类别页签改为下划线式，右侧新增「＋ 记一条」。
- 底部「记一条」sheet：通过现有手动录入 API 保存，支持类型（完成 / 进行中 / 备注）、类别 chips、500 字计数、Esc/遮罩/取消关闭与焦点归还；保存后切到对应页签并 toast。
- 浅色主题为浅银灰页 + 白色卡片；暗色主题同步适配。只有一个实底蓝色主按钮/屏；类别色只做圆点、下划线、小图标等识别线索。
- 设置三页内容与原有 API/业务逻辑全部保留（导出 md/docx、日历、推送、手动录入、Git 目录检查与多选、推送地址、错误重试、日期书签）。

### 验证

- `npm test` 全部通过；`test/client.mjs` 按新 UI 重写并新增 sheet 焦点、分组、热力模型、风格等断言。
- `test/preview` 新增 `?open=sheet` 与 `sheet-380` 样张；新增 190px 极窄宽度规则。

## 0.2.0 — 2026-12-16（封版）

这一版把日报面板从「一张长页面」重做成能日常用的阅读/管理两套视图，并把摘要和数字改到能放心看。

### 阅读与摘要

- 面板分成「阅读」和「管理」两套视图；阅读常驻：日期导航 → 日期抬头与四个数字 → 操作行 → 摘要 → 类别页签 → 当前类别内容。
- 摘要全文保留，不再截断到 24 字。类别名后用小字显示会话、提交、完成/进行中/待开始的数量，每条重点单独一行，以 ` ｜ ` 分隔。
- 摘要里的「进行中」只算手写进行中条目和 `in_progress` 待办；尚未开始的待办单列「待开始 N 项」，明细同步拆成 `### 进行中` 和 `### 待开始`。
- 今天还没有日报、而昨天已有日报时，空态提供「查看昨天」，直接切到昨天，不再默认重写昨天。
- 存量报告使用 `renderVersion` 就地升级（当前 6）；不重读会话、不改 `updatedAt`，但要刷新统计的旧报告需要手动「重新生成此日日报」。

### 数据口径

- 只有 `session/end-seed` 这类生命周期事件、没有用户发言、轮次或工具调用的会话不再计入；跨过零点继续工作的会话仍按工具调用计入开始的那一天。
- `apply_patch` 的 `*** Add File` / `*** Update File` / `*** Delete File` / `*** Move to` 路径按会话工作目录解析并去重，计入「文件」与改动文件列表。
- 同一天被多个会话改过的文件只计一次。

### 管理、导出与稳健性

- 管理视图收录手动录入、Git 目录（含检查与分类多选）、推送地址；删除前在当前行给出「取消 / 删除」确认，不弹系统确认框。
- 导出 Markdown / Word、同步日历、推送、定时设置、日期选择器、错误提示与重试均带状态反馈；加载失败不再显示成没有记录。
- 预览器支持 SVG 图标；新增 `test/collector.mjs`，4 人测试团队对阅读与日期操作、管理 CRUD、数据/迁移/后端边界、真实界面与可访问性做了回归。

### 封版前 4 人测试团队发现并修掉的问题

- 汇总数字：只有真正 `in_progress` 的待办才算「进行中」，未开始的单列「待开始」；状态最新的同名待办不再被旧副本覆盖。
- 采集口径：fork 会话不再重复计入继承的父会话事件；`/repo/./a.ts`、`/repo//a.ts`、尾斜杠、`sub/../` 等同一文件的不同写法合并计数；仓库根目录与其子目录不再重复列同一提交；没有 `cwd` 的旧待办归入工作。
- 读取失败：候选会话全部读取失败时保留上一份报告并报错，不再把失败写成 0；失败后的重试会重取录入、目录、推送地址与设置。
- 手动录入：超过 500 字明确拒绝（不再静默截断）；多行粘贴折成单行；保存/删除后用服务端返回的列表刷新；请求进行中输入框禁用，防止新输入被当成已保存内容清掉。
- 日期与 Git 检查：日期箭头和下拉都不允许翻到未来；「检查」显示的仓库计数与路径（含 `/private` 与符号链接）匹配真实返回；摘要、明细、录入与备注完整保留长文，不截断。
- 界面细节：正文长命令/长 URL 在窄栏内折行；日期选择器键盘焦点有清晰描边；说明文字改用达 AA 对比度的颜色；顶部「阅读/管理」与内层页签都有完整的 tab 语义与方向键切换。

### 已知取舍

- 摘要中的「重点」仍按时间顺序取前三条已完成项/提交/待办，不是按语义重要性排序；全文都能在明细里看到。

## 0.1.0 — 2026-11-30

- 首个版本：会话、git 提交、待办、手动录入的采集，Markdown/Word/ICS 导出，日历与 webhook 推送，日程自动生成。
