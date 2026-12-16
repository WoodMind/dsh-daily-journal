# dsh-daily-journal

把一天的工作痕迹——会话、文件改动、git 提交、待办——汇成一份能读的日报，放在 DeepSeek Harness 的右侧栏里。

![侧栏](docs/preview-sidebar.png)

## 它做什么

打开面板就是「该看的那天」的日报：今天有就看今天，今天还没生成就看昨天。

- **总结** — 永远三行：工作、学习、个人研究各做了多少，带最多三条重点
- **按去处分三栏** — `工作` / `学习` / `个人研究`，每栏下面「完成 / 进行中 / 在做 / 备注」按需出现
- **完成** — 你写下的、你提交的、你勾掉的待办；一个很忙的会话不算成果
- **在做** — 每个会话一行，取它的第一句提问

会话、提交、待办带路径，按它所在的目录归类；一个目录可以同时属于几类（「Git 目录」面板里每行下面的标签点一下开关，可多选），它的会话和提交会在每个选中的类别里各出现一次。三类都没选时按路径猜（`work` → 工作，`study`/`learn` → 学习，其余 → 个人研究）。手写的每一行自己选类别。

数字全部来自会话日志和 git，不靠模型编。

## 安装

在 DSH 的**插件**页搜索 `dsh-daily-journal` 安装，或者让智能体装：

```
plugin_manager install_bundle target="dsh-daily-journal"
```

装完在右侧栏会出现「日报」页签，也可以在「更多」里打开整页视图。

## 四种用法

| 用法 | 怎么用 |
| --- | --- |
| 侧栏页签 | 点右侧栏的「日报」图标 |
| 智能体工具 | 让智能体调 `daily_report`：`build` `read` `list` `export` `export-ics` `push` `targets` `add-target` `remove-target` `repos` `add-repo` `remove-repo` `entries` `add-entry` `remove-entry`；目录的类别用 `categories`（数组，可多选），手写条目的类别用 `category`（`work` / `study` / `research`） |
| 命令 | `/daily`，默认生成昨天的 |
| 定时 | 每天到点自动生成昨天的日报并推送 |

## 面板上能做的事

- **生成** — 按钮上写着自己要生成哪一天（`生成 12-14`），不会偷偷换成今天
- **导出** — Markdown 或 Word，写到你指定的目录
- **同步日历** — 在 Calendar.app 里建一条全天事件（默认日历名 `DSH 日报`），同时落一份 `.ics`
- **推送** — 群机器人 webhook，支持通用 webhook、企业微信、飞书
- **手动录入** — 会议结论、手工发现的 bug、决定不做的事，先进日报再算；每条可选属于工作 / 学习 / 个人研究
- **Git 目录** — 指定从哪些目录读提交，可以逐个探测是不是 git 仓库；每个目录下面三枚标签（工作 / 学习 / 个人研究）点一下开关，可以同时选几类；三类都不选就按路径猜
- **推送地址** — 多个目标，每个可单独启用/停用

没生成日报的日子，导出、日历、推送三个按钮是灰的，鼠标放上去会说「没有日报,先生成」。

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `scheduleEnabled` | `true` | 每天自动生成 |
| `scheduleTime` | `'09:00'` | 自动生成的时间 |
| `exportDir` | `'daily-reports'` | 导出目录，相对于家目录 |
| `maxSessions` | `40` | 一次最多收集多少会话 |
| `excludeCwd` | `[]` | 不参与统计的工作目录 |
| `pushEnabled` | `true` | 生成后自动推送 |
| `calendarEnabled` | `true` | 生成后写日历 |
| `calendarName` | `'DSH 日报'` | 写进哪个日历 |
| `pushTargets` | `[]` | 推送目标（面板里也能加） |

## 数据存在哪

- 日报本体：DSH 的 storage（`storageDomain` 的 `daily_report` 表），一天一条
- 导出的 Markdown/Word/`.ics`：`~/daily-reports/`（或你配的目录）
- 日历事件：Calendar.app 里你指定的那个日历

## 环境要求

- DeepSeek Harness 0.3.x
- 写日历需要 macOS（用 `osascript` 驱动 Calendar.app）
- 读提交需要 `git`；没有也能用，只是提交栏是空的

## 开发

```bash
npm test    # 九组：宿主装配、面板渲染、构建、空态、git、日历、文案表、ics、分类与总结
```

`test/preview/` 是预览工具：`sh test/preview/shoot.sh` 出一组截图，`?theme=dark` 看暗色。所有抓取、日历、错误映射的行为都固化在 `test/*.mjs` 的断言里。

设计上的取舍写在 [docs/DETAIL.md](docs/DETAIL.md)。

## License

MIT
