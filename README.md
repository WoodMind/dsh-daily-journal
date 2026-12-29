# dsh-daily-journal

把一天的工作痕迹——会话、文件改动、git 提交、待办、手动录入和已结束的腾讯会议——整理成一份按分类组织的日报，在 DeepSeek Harness 的右侧栏或整页里阅读、修改、导出、推送。

## 核心能力

### 工作痕迹采集与分类

- 采集会话日志、文件改动、git 提交与待办；统计数字全部来自这些记录，不调用大模型生成。
- 按所在目录归类：内置「工作 / 学习 / 个人研究」（`work` / `study` / `research`）可改名、不可删除；可在「设置 → 分类」添加自定义分类。一个目录可选多个分类，未选时按路径猜测。
- 可选读取本机 `tmeet` 的已结束会议，写入「工作」分类的会议小节；腾讯会议官方生成的元宝纪要摘要也一并带入（见下文限制）。

### 日报阅读与编辑

- 日报正文分四段：**今日要点 → 关键进展（完成 / 在做 / 待办）→ 风险点（无则省略）→ 明细**（折叠展示完整记录）。
- 记录热力按自然年展示，蓝越深表示当天的会话与提交越多；点任意一天查看当天日报。
- 明细里的条目可逐条原位编辑（铅笔按钮，`Enter` 保存、`Esc` 取消）；也可在明细底部「高级编辑（Markdown）」整篇修改（上限 200000 字符）。改过的正文成为手工版，导出、推送与日历都使用它；点「恢复自动生成」并确认可还原。
- 打开面板先落在「该看的那天」：今天有日报看今天，否则看昨天；都没有则显示今天空态。

### 导出、日历与推送

- **导出**：面板或 `daily_report` 工具可导出 Markdown / Word / CSV / Excel；默认落在 `~/Downloads`，可在「设置 → 导出」改为其它目录（旧目录中的文件不迁移、不删除）。
- **同步日历**：macOS 在 Calendar.app 创建全天事件（默认日历名 `DSH 日报`），同时在导出目录留一份 `.ics`；Windows 等其他平台只先导出 `.ics`，再尝试交给系统默认日历应用打开。默认应用打不开或没有关联程序时仍视为导出成功，可手动双击 `.ics` 导入日历；不会自动写入系统日历。
- **推送**：支持通用 Webhook、企业微信（WeCom）、飞书；可在「设置 → 推送地址」管理目标并限定接收分类，停用目标不推送。也可让智能体用 `daily_report` 的 `targets` / `add-target` / `remove-target` 管理。

### 定时与腾讯会议

- **定时**：默认每天 09:00（本机时间）在 DSH 运行期间由 Host 进程内定时器生成当天日报，`pushEnabled` 开启时自动推送。设置存于 `schedule` 表；DSH 未运行的时段不会补跑，启动后只补偿当天。
- **腾讯会议**：在「设置 → 会议」开启/关闭读取，可扫码登录或取消授权。只读本机 `tmeet` 已结束的会议，不检测未结束的会话，不创建或录音；是否出现在日报取决于会议是否在同一登录账号的已结束列表中。具体步骤与排查见 [docs/TMEET.md](docs/TMEET.md)。

## 安装

在 DeepSeek Harness 的**插件**页搜索 `dsh-daily-journal` 安装，或让智能体执行：

```
plugin_manager install_bundle target="dsh-daily-journal"
```

装完后右侧栏出现「日报」页签，左侧导航出现「日报」整页入口，两者是同一块面板。

## 快速上手

| 入口 | 怎么用 |
| --- | --- |
| 面板 | 右侧栏「日报」页签或左侧导航「日报」。顶栏在「看日报 / 设置」间切换；设置含手动录入、Git 目录、分类、推送地址、会议、定时、导出七个页签。 |
| 智能体工具 `daily_report` | `action` 可选：`build`、`read`、`list`、`export`、`export-ics`、`push`、`targets`、`add-target`、`remove-target`、`repos`、`add-repo`、`remove-repo`、`entries`、`add-entry`、`remove-entry`。`build` 与 `export-ics` 默认处理昨天，其余 action 默认今天。 |
| 斜杠命令 | `/daily [YYYY-MM-DD]` 生成并返回该日日报正文，默认昨天。 |
| 定时 | 在「设置 → 定时」开关自动生成并选择时间，保存后写入 `schedule` 表。 |

在面板里也可以直接「记一条」（完成 / 进行中 / 备注，最多 500 字）、手动生成、重新生成、导出、同步日历和推送。接口与行为细节见 [docs/DETAIL.md](docs/DETAIL.md)。

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `scheduleEnabled` | `true` | 仅首次启动的默认值；之后以「设置 → 定时」保存到 `schedule` 表的值为准 |
| `scheduleTime` | `'09:00'` | 仅首次启动的默认时间；之后同样以 `schedule` 表为准 |
| `exportDir` | `'Downloads'` | 首次使用的导出目录（相对家目录，支持 `~`）；在「设置 → 导出」保存过之后以 `preferences.exportDir` 为准 |
| `dataDir` | `''`（用户主目录下的 `.dsh/storages`） | 日报 SQLite 数据库所在目录，可在「设置 → 导出」更改；`DSH_DAILY_REPORT_DB` 设置后以环境变量为准 |
| `maxSessions` | `40` | 一次最多收集的会话数 |
| `excludeCwd` | `[]` | 不参与统计的工作目录 |
| `pushEnabled` | `true` | 生成日报后自动推送 |
| `calendarEnabled` | `true` | 生成日报后自动写入 Apple 日历；仅 macOS 生效，其他平台生成时不自动写日历（手动「同步日历」导出 `.ics`） |
| `calendarName` | `'DSH 日报'` | 写进哪个日历 |
| `pushTargets` | `[]` | 推送目标（`kind`: `webhook` / `wecom` / `feishu`）；仅首次启动的种子，之后以面板中管理的为准 |

## 数据与备份

- 所有数据都在本地 SQLite 数据库 `daily_report.db`，同目录还有 `-wal`、`-shm` 附属文件。默认目录是用户主目录下的 `.dsh/storages`：macOS / Linux 为 `~/.dsh/storages/daily_report.db`，Windows 通常为 `C:\Users\<用户名>\.dsh\storages\daily_report.db`（默认在 C 盘，实际以用户主目录所在盘为准）。
- 可在「设置 → 导出」页把数据目录改到其他位置（例如 Windows 的 `D:\test`）：保存时先检查目标目录，已有 `daily_report.db` 或残留 `-wal` / `-shm` / `-journal` 时拒绝覆盖并停止迁移。迁移先把现有数据写入并校验新库，再打开新库复核完整性与逐行数据；全部通过后才保存配置并切换。失败时保留旧目录、旧库和旧配置，界面显示失败阶段与系统错误。成功验证后，旧目录里的 `daily_report.db` 及其 `-wal`、`-shm` 在下次插件启动时清理（旧目录里的其他文件不动）。重命名、临时文件清理与失败回滚只对短暂文件锁做有限次重试；若仍被占用，界面会列出残留文件或提示回滚未完成。此时先关闭占用该目录的程序（如杀毒扫描、备份或 SQLite 浏览器），按提示只把本次迁移的临时文件或目标目录残留备份/移走后再重试，不要删除旧库。`DSH_DAILY_REPORT_DB` 设置后优先级最高：路径以它为准，界面里的数据目录只读并说明原因；配置无法保存或读取时界面也显示只读并给出原因。
- **不要只拷贝 `.db` 文件**：最新写入可能还在 `-wal` 中。请用 SQLite 在线备份，或先退出 DSH 再一并复制（下例为 macOS / Linux 默认路径，其他位置换成实际路径）：`sqlite3 ~/.dsh/storages/daily_report.db ".backup /path/daily_report-backup.db"`。
- 卸载或禁用插件不会删除数据库，重新安装后继续使用。旧版本的 `daily_report.json` 可用 `node tools/migrate-to-sqlite.mjs` 一次性迁入（成功后旧文件改名为 `daily_report.json.bak`）。
- 仓库自带**不导入插件、不联网、不改源文件**的离线取数命令，但只面向旧版 `daily_report.json`（0.6.0 起的 SQLite 库不在其范围内）：

  ```bash
  node tools/export-report-data.mjs --out ~/Desktop/我的日报
  # 或：npm run export-data -- --out ~/Desktop/我的日报
  ```

  输出 `reports/<日期>.md`、`entries.csv`、`backup.json`（含校验与手工正文）和 `README.txt`；默认**不导出推送地址**（内含 webhook 密钥），需要时加 `--include-secrets`，可加 `--storage <文件>` 指定另一份旧 JSON。
- 面板内的一键导出备份、导入恢复与自动快照尚未实装；备份格式与后续方案见 [docs/BACKUP.md](docs/BACKUP.md)。

## 环境要求与已知限制

- **DeepSeek Harness 兼容范围**：以 `package.json` 的 peer 范围为准——`@deepseek-ai/dsh-tools` 为 `^0.2.0-rc.1 || ^0.3.0-0 || ^0.4.0-rc.1`（另声明 `@deepseek-ai/cordis ^4.0.1`、`@deepseek-ai/schemastery >=3.18.4 <4`、`react ^18.2.0`，均为可选 peer）。DSH 会按该范围校验并可能拒载不满足的版本。当前已在隔离 HOME 下真实启动 **0.2.0-rc.1**、**0.2.2-rc.5**、**0.2.3-alpha.4**、**0.3.0-rc.1**、**0.4.0-rc.1**：插件加载，`/daily-report/api/storage` 与 `/categories` 返回 200，数据目录迁移、手动条目写入成功；并用 Chrome 实际打开侧栏日报入口、设置 → 导出页，确认数据目录和默认数据库路径显示正常（0.2.0-rc.1 还验证了已有日报时「记一条」弹窗可打开）。`daily_report` 工具注册在 0.2.0-rc.1、0.3.0-rc.1 已测；**0.4.0-rc.1** 桌面版实测插件加载、日报面板、日期切换、导出菜单与 7 个设置页签正常（见 [CHANGELOG.md](CHANGELOG.md) 的 0.6.4 条目）。前端 bundle 已对照上述五个版本核对接口，旧版缺少的布局/侧栏能力已有降级；0.2.x 的旧定时任务接口（`catalog()` + `delete()`）已适配并加回归测试。未逐项验证：用真实模型生成日报、日历/推送、0.2.x webServer 默认鉴权行为；其它版本按范围推断。
- **数据库**使用 Node 内置 `node:sqlite`，由 DSH 提供的 Node 运行时执行。
- **自动写日历**（写入 Apple 日历）只在 macOS 上生效；Windows 等其他平台点「同步日历」会导出 `.ics` 并尝试用默认应用打开，打不开也算导出成功，可手动双击导入。**读提交**需要 `git`，没有时提交栏为空；**腾讯会议**为可选能力，需要本机可用的 `tmeet` CLI。缺失或失败只影响对应部分，不影响日报其余内容。
- **腾讯会议边界**：只读同账号已结束会议，不创建、录音或取消会议；不读取 token，登录状态、临时授权链接与二维码只在当前 DSH 进程内存中，重载插件或重启 DSH 后需重新登录；「取消授权」只清本机 `tmeet` 凭证，不撤销账号侧授权，也不删除日报或设置。
- **尚未真机验证**：腾讯会议扫码授权流程由离线测试覆盖，尚未真机验证；会议纪要（`minutes get`）的真实响应与时延尚未实测（当时元宝纪要额度耗尽），相关边界由离线模拟覆盖。真机仅验证过同账号已结束会议的读取。
- 日报最多采集 20 场已结束会议的纪要，纪要阶段总预算 20 秒、单场 6 秒，摘要最多 500 码点；读取失败只降级会议部分。
- 仓库里的 `docs/preview-*.png` 均为 0.4.x 时期的历史样张，不代表 0.6.x 当前界面。

## 开发与测试

```bash
npm test                              # 全部 Node 测试（含 UI、导出、定时、腾讯会议、locale 等）
npm run export-data -- --out <目录>   # 离线导出旧版 JSON 数据
sh test/preview/shoot.sh [输出目录]   # 离线预览截图，默认写到 test/preview/shots/
```

- `npm test` 覆盖宿主装配、采集器、手动录入、存储、分类、腾讯会议、面板渲染、报告编辑、导出、定时、日历与 locale；其中 `test/client.mjs` 会自动运行 `test/layout.mjs` 的真实 Chrome 布局回归（无 Chrome 时跳过）。
- `test/preview/` 可脱离 DSH 离线预览面板，支持 `?mode=page|tab|narrow`、`?theme=dark`、`?pane=<设置页>` 等开关。
- 贡献流程见 [CONTRIBUTING.md](CONTRIBUTING.md)，发版流程见 [RELEASING.md](RELEASING.md)。

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [docs/DETAIL.md](docs/DETAIL.md) | 用法、数据、HTTP 接口与设计决定；含 0.4/0.5 时期的面板细节，最新行为以 CHANGELOG 为准 |
| [docs/TMEET.md](docs/TMEET.md) | 腾讯会议接入、扫码登录与取消授权、状态与失败排查、隐私边界 |
| [docs/BACKUP.md](docs/BACKUP.md) | 数据位置、备份格式与备份/恢复方案 |
| [CHANGELOG.md](CHANGELOG.md) | 逐版本变更记录（0.4–0.6 的细节都在这里） |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 贡献指南 |
| [RELEASING.md](RELEASING.md) | 发布流程 |

当前版本见 [package.json](package.json)（`0.7.2`）。

## 第三方许可

- **Nayuki QR Code generator library** — Copyright (c) Project Nayuki，[MIT License](https://opensource.org/license/mit)。客户端内联的二维码编码器来自该库：<https://www.nayuki.io/page/qr-code-generator-library>；完整许可声明保留在 `client.js` 中。

## License

MIT
