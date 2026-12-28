# 日报数据落库与备份方案

状态：v0.3.1 已实现前两节所述落库；v0.3.5 已提供不依赖插件的离线取数命令（见 4-A0）；v0.4.0 新增腾讯会议开关表 `tmeet` 并纳入离线备份；v0.4.1 的面板登录会话只在当前 Host 进程内存，不写入任何表，也不纳入备份；v0.4.2 的「取消授权」也只清除本机 tmeet 凭证并更新内存状态，不改存储或备份；v0.4.3 的本地二维码与手动打开兜底只改客户端授权呈现，同样不写存储或备份；0.4.4 修复本机无凭证时取消授权误报失败，幂等成功同样只更新 Host 内存状态，不改存储或备份；0.4.5 的会议摘要是既有 `snapshot.meetings` 内的可选字段，不新增表或域版本，随 `reports` 一起备份。0.5.0 升到域版本 6，新增 `preferences` 表保存分类定义与日历分类范围；录入可编辑、推送与日历可按分类收窄；离线导出已包含 `preferences`。0.5.1 不新增表或域版本，手工编辑的日报正文作为既有 `reports` 记录内的可选 `manualMarkdown` 一起备份。0.5.2 只修复记录热力的展示与统计口径，不新增/修改表或域版本（仍为 6），不改备份格式与恢复逻辑，不清空或重写已有日报、录入、分类、目录、推送设置；旧备份仍按原规则恢复。0.5.3 把阅读页改成明细逐条原位编辑，改一条仍经现有 `report-edit` 写入同一 `manualMarkdown`（手动录入条目改原文仍走既有 `entries` 更新），不新增表、字段或域版本（仍为 6），备份格式与恢复逻辑不变；含手工正文的日报继续随 `reports` 一起备份。0.5.4 只修记录热力的窄栏显示/统计与每日定时、启动补偿的日期口径（生成并推送触发当日，启动补偿只补当天）；不新增/修改表、字段或域版本（仍为 6），不改 `schedule`/`tmeet` 的存储语义，也不改备份格式、恢复逻辑或导出内容。0.6.0 起落盘文件换成 SQLite（`~/.dsh/storages/daily_report.db`，域版本与七张表不变，见第 1 节），备份格式与恢复逻辑不变。0.6.1 只改阅读页两栏的呈现与完成节的提交汇总，不新增/修改表或域版本（仍为 6），不改备份格式与恢复逻辑。0.6.2 新增「设置 → 导出」页签：只读展示数据库位置与各表行数，并可保存导出文件夹；导出目录作为既有 `preferences` 表的新行键 `exportDir` 落库，不新增表、字段或域版本（仍为 6），随 `preferences` 一起备份与恢复；没有该行时回退静态配置（默认 `Downloads`），旧备份仍按原规则恢复。0.7.x：数据目录可在「设置 → 导出」更改，迁移语义、环境变量优先级与只读条件见第 1 节与第 7 节；0.7.2 起迁移的临时库与校验连接使用 SQLite `DELETE` journal（不进入 WAL），目标目录已有 `daily_report.db` 或残留 `-wal` / `-shm` / `-journal` 时拒绝覆盖；迁移失败保留旧库与旧配置。不新增表、字段或域版本，备份格式不变。面板内的一键「导出 / 导入 / 自动快照」仍是待实装方案，按本文档排期。

## 1. 现在已经落在哪里

日报的数据从一开始就不是只放在对话日志或内存里。插件通过 `ctx.storageDomain` 的
`daily_report` 域读写。0.6.0 起落盘为 SQLite（Node 内置 `node:sqlite` 的 DatabaseSync，WAL 模式，同目录有 `-wal` / `-shm`）；旧版 `daily_report.json` 在运行 `node tools/migrate-to-sqlite.mjs` 迁移后改名 `daily_report.json.bak` 旁置，不属于当前库。当前（域版本 6）共七张表：

数据库默认在用户主目录下的 `.dsh/storages`：macOS / Linux 为 `~/.dsh/storages/daily_report.db`，Windows 通常为 `C:\Users\<用户名>\.dsh\storages\daily_report.db`（默认在 C 盘，实际以用户主目录所在盘为准）。可在「设置 → 导出」指定其他目录（例如 Windows 的 `D:\test`）：保存时先把现有七张表写入新目录里的临时 SQLite 文件并逐行校验；临时库与校验连接使用 `DELETE` journal，不进入 WAL，不产生临时 `-wal` / `-shm`。目标目录已有 `daily_report.db`，或残留 `daily_report.db-wal` / `-shm` / `-journal` 时拒绝覆盖并停止迁移，避免旧日志回放到新数据上。校验通过后才会重命名并打开新库，再次做 `integrity_check` 与逐表逐行比对；全部通过后才写入清理标记、保存配置并切换服务。迁移、打开校验或保存配置任一步失败，都保留旧目录、旧库与旧配置；失败响应与界面会显示本地化阶段名和系统错误。重命名、临时库清理与失败回滚对短暂的 `EBUSY` / `EPERM` / `EACCES` 文件锁做有界重试（重命名最多 6 次，清理/回滚每个文件最多 4 次）；若持续占用导致仍有残留，会在错误中列出残留文件或报告 `rollback incomplete`（回滚未完成），不会删除被其他程序替换的目标文件。此时先关闭占用该目录的程序，把提示的临时文件或目标目录残留备份/移走后再重试，旧库不要删除。成功切换后，旧目录里的 `daily_report.db` 及其 `-wal`、`-shm` 会在下一次插件启动时清理（旧目录里的其他文件不动）；清理未完成则保留标记，下次启动再试。`DSH_DAILY_REPORT_DB` 优先级最高：设置后数据库路径以它为准，界面中的数据目录只读并说明原因；配置无法保存或读取时同样只读并显示原因。数据目录本身是插件配置，不是表数据，不随备份文件迁移。

| 表 | 键 | 内容 | 什么时候写 |
| --- | --- | --- | --- |
| `reports` | `YYYY-MM-DD` | 当天快照、渲染好的 Markdown、推送结果；0.5.1 起手工编辑过的日报另有 `manualMarkdown`（最终正文副本） | 生成 / 重新生成日报；0.5.1 起在「看日报 → 编辑日报」保存或恢复自动生成时也写；0.5.3 起在明细逐条原位编辑保存、或经底部「高级编辑（Markdown）」保存 / 恢复自动生成时也写 |
| `entries` | `YYYY-MM-DD#id` | 手动录入：日期、类型、正文、类别、创建/更新时间；0.5.0 可改正文、类型、分类（日期不变） | 记一条、设置里增删改 |
| `repos` | 记录 id | Git 目录、显示名、当前分类 key 列表（空 = 按路径猜） | 设置 → Git 目录 |
| `targets` | 记录 id | 推送地址、类型、令牌、启用状态、接收分类列表（空 = 全部类别） | 设置 → 推送地址 |
| `schedule` | `schedule` | 每日定时的开关、时间、更新时间 | 设置 → 定时（0.3.1 新增） |
| `tmeet` | `tmeet` | 腾讯会议接入开关：`{ enabled, updatedAt }`，没有记录时按开启 | 设置 → 会议（0.4.0 新增；面板登录状态、0.4.2 的取消授权、0.4.3 的二维码与临时授权链接、0.4.4 的取消授权幂等结果都不进此表，只在当前进程内存） |
| `preferences` | `categories` / `calendarCategories` / `exportDir` | 0.5.0 新增。`categories` 为分类定义 `[{ key, label, builtin }]`；`calendarCategories` 为同步到日历的分类 key 数组（空 = 全部）；`exportDir` 为 0.6.2 新增的导出文件夹（`{ value }`，留空保存即删除该行、恢复默认）。没有这一表时回退内置三类与全部日历；没有 `exportDir` 行时回退静态配置（默认 `Downloads`） | 设置 → 分类（改名 / 新增 / 删除 / 日历范围）；设置 → 导出（导出文件夹） |

所以「记录要落库」这件事在数据层已经成立，面板重启、刷新、重载插件都不会丢掉手写条目和设置。
手写条目与日报数字分开存：录入、编辑、删除只重新渲染报告文字，不重算会话、提交等数字；这些也随 `reports` 一起持久化。0.5.0 的分类定义也只存在 `preferences`，不在配置里放第二份；自定义分类 key 稳定，被旧录入、仓库、目标或日历范围引用时禁止删除；内置三类 key 固定、可改名不可删。分类改名或增删时服务端重渲染未手工编辑的已存日报；只改日历范围是偏好保存，不重渲染日报。重渲染不重采集、不回填旧会议摘要、不改采集数字。编辑录入原地更新同一 `id`，保留 `createdAt` 并写 `updatedAt`；空/超 500 字拒绝。0.5.1 的手工正文 `manualMarkdown` 是编辑后的权威正文，与 `reports` 记录一起备份、恢复，不会丢；旧报告没有这个字段时按自动生成处理。0.5.3 的逐条原位编辑与高级编辑都只经既有 `report-edit` 更新这份 `manualMarkdown`（单条手动录入改原文走 `entries` 更新，不自动生成 `manualMarkdown`）；手动保存一条明细不新增备份字段。

## 2. 备份要解决什么

「落库」只防忘，不防误删、换机或改坏数据。备份要能做到：

- 一条命令 / 一次点击导出一份能带走的数据；
- 换电脑或重装后能把日报、手写记录、目录、推送地址、定时设置和腾讯会议开关一起恢复；
- 恢复前先验证文件完整、版本兼容并预览会恢复多少条；
- 恢复前自动留一份当前数据，导错了可以回去；
- 备份文件按敏感文件对待，默认不把 Webhook 密钥写进随手分享的文件；
- 不引入第二份事实源，避免 JSON 存储和 SQLite 双写对不上。

**结论：继续用 DSH 的存储域作唯一数据库，在它之上做「可导出的版本化快照」，而不是另起 SQLite。**
DSH 的 storage 已经是落盘存储；另起数据库需要同步两套数据、处理双写失败和迁移，收益只有查询方便，
而日报的数据量（一天一条报告 + 几十条录入）远没到需要索引查询的规模。

## 3. 备份文件格式（v1）

文件名建议：`dsh-daily-report-backup-YYYY-MM-DD-HHmm.json`。

```json
{
  "format": "dsh-daily-report-backup",
  "formatVersion": 1,
  "pluginVersion": "0.5.4",
  "createdAt": "2026-12-17T02:30:00.000Z",
  "domainVersion": 6,
  "containsSecrets": false,
  "data": {
    "reports": {},
    "entries": {},
    "repos": {},
    "schedule": {},
    "tmeet": { "tmeet": { "enabled": true, "updatedAt": 1765800000000 } },
    "preferences": { "categories": { "value": [{ "key": "work", "label": "工作", "builtin": true }] }, "calendarCategories": { "value": ["work"] } }
  },
  "counts": { "reports": 17, "entries": 8, "repos": 8, "targets": 0, "schedule": 1, "tmeet": 1, "preferences": 2 },
  "omittedTargets": 2,
  "checksum": "sha256:<对 data 的稳定 JSON 求 sha256>"
}
```

- 顶层字段可增，但读取时必须校验 `format`、`formatVersion`；不认识的新版本直接拒绝，不猜。
- `data` 用各表原始 key/value 的浅拷贝（domain 的 export 形态），不再加工；恢复时逐表 `put` 回同一个域。
- 默认 `containsSecrets: false`：**整个 `targets` 表不写入 `backup.json`**，`counts.targets` 为 0，顶层 `omittedTargets` 记录跳过了多少条推送地址（该字段可缺省，表示 0）。用户明确加 `--include-secrets` / 勾选「包含推送地址」时才把 `targets` 原样放进 `data`，置 `containsSecrets: true`，并在导出界面和文件名旁写明。恢复时 `data.targets` 不存在就保留当前推送地址不动。
- 0.5.0 起 `data` 和 `counts` 都包含 `preferences`（分类定义 + 日历范围通常共 1–2 行；旧存储没有该表时导出 `data.preferences: {}`、`counts.preferences: 0`）。**缺少 `data.preferences` 的旧备份恢复时保留当前分类定义和日历范围不动**，不把缺表当成空分类。0.5.0 起 `targets`、`repos` 的 `categories` 保存当前分类 key；恢复后分类定义缺失或 key 不再存在时显示名回退 key，引用检查仍按原 key 进行。
- 0.5.1 的 `manualMarkdown` 不是新表或新计数项，而是每条 `reports` 记录里的可选字符串字段，随 `data.reports` 原样导出、恢复；恢复后已有手工正文立即成为该日最终正文（导出、推送、日历同用），不会用自动渲染覆盖。旧备份里的报告没有该字段时按自动生成处理；备份工具也不需要认识这个字段。
- 0.5.2 不改备份格式、域版本、表或字段，也不改恢复算法；仅备份信封的示例 `pluginVersion` 随版本号变为 `0.5.2`。恢复 0.5.1 或更早的合法备份仍按各表规则合并（缺少的表保留当前数据），不会因为版本号变化清空现有数据；0.5.2 导出的备份也没有新增表/字段。
- 0.5.3 同样不改备份格式、域版本（6）、表或字段，也不改恢复算法；备份信封示例 `pluginVersion` 随版本号变为 `0.5.3`。0.5.3 的逐条编辑与高级编辑仍是同一 `reports[date].manualMarkdown` 可选字符串；恢复后手工正文继续优先用于导出、推送与日历，重新生成保留手工正文，直到恢复自动生成。旧备份（没有 `manualMarkdown`）仍按自动生成处理。
- 0.5.4 同样不改备份格式、域版本（6）、表或字段，也不改恢复算法；备份信封示例 `pluginVersion` 随版本号变为 `0.5.4`。热力只读既有日报日期与快照统计，不另存热力数据；定时与启动补偿的「当天」口径只影响生成/推送触发哪一天，不改 `schedule` 存储行、不补写历史报告，也不改变备份的导出/恢复内容。旧备份仍按各表规则原样恢复。
- 0.4.0 起 `data` 和 `counts` 都包含 `tmeet`（开关表的行数，通常为 1；旧存储没有该表时导出 `data.tmeet: {}`、`counts.tmeet: 0`）。**缺少 `data.tmeet` 的旧备份（如 v0.3.5 导出的 `domainVersion: 4` 备份）恢复时保留当前 `tmeet` 设置不动**，与缺少 `data.targets` 一样是「不覆盖」，不能把缺表理解成关闭会议。备份里不另存会议网页全文或原始 minutes JSON；0.4.5 起已写入的会议摘要子项在 `reports` 的 Markdown 原文里，`reports` 的 `snapshot.meetings` 也原样携带可选的 `summary`（最终 ≤500 码点）与 `summaryStatus`（`ok` / `empty` / `unavailable`）。旧备份里的会议条目没有这两个字段仍可恢复并原样显示，不会因升级被补写摘要。0.4.1 的面板登录会话和临时授权链接不在任何表里：不导出、不恢复、不写日志；恢复备份不会改写当前 Host 进程内的登录状态。0.4.2 的「取消授权」同样不改写任何表：它只运行本机 `tmeet auth logout` 清除 tmeet 本机凭证，并把 Host 内存中的最近读取状态记为未登录，不影响备份文件、日报快照或定时与推送设置；恢复备份也不会恢复本机登录凭证。0.4.3 的二维码矩阵、临时授权链接与二维码编码失败/手动打开失败状态只在当前客户端/ Host 进程内存：不写入 `daily_report` 任何表、不进入日报、导出或备份，恢复备份也不会还原或清除当前二维码。0.4.4 的取消授权幂等成功同样只改 Host 内存中的最近读取状态，不写任何表，也不影响备份、日报快照或设置。
- `checksum` 覆盖 `data`（不含 checksum 自身）；导入时重算对比，文件被截断或手改立即报错。
- 导出时间用 UTC ISO；文件本身是 UTF-8，不因系统地区变化。

## 4. 三条备份路径

### A0. 离线取数命令（v0.3.5 已可用；仅面向 0.6.0 之前的旧版 `daily_report.json`）

仓库自带 `tools/export-report-data.mjs`，不导入插件、不联网、不修改源文件；它直接解析 DSH 已落盘的存储文件，所以禁用或卸载插件后仍可运行：

```bash
node tools/export-report-data.mjs --out ~/Desktop/我的日报
node tools/export-report-data.mjs --storage /path/to/daily_report.json --out <目录>
node tools/export-report-data.mjs --out <目录> --include-secrets
```

- 默认读 `$DSH_HOME/storages/daily_report.json`，没有设置 `DSH_HOME` 时读 `~/.dsh/storages/daily_report.json`。它不读 SQLite 库；当前库请直接用 `sqlite3` 指向实际数据库文件查询，或用 SQLite 在线 backup（如 `.backup /path/daily_report-backup.db`）备份。默认路径是 `~/.dsh/storages/daily_report.db`（Windows 通常为 `C:\Users\<用户名>\.dsh\storages\daily_report.db`）；在「设置 → 导出」改过数据目录时用新目录下的 `daily_report.db`，设置了 `DSH_DAILY_REPORT_DB` 时用环境变量指向的文件。
- 产出 `reports/<日期>.md`（每天的原文，含已写入的会议块与 0.4.5 的会议摘要子项）、`entries.csv`（UTF-8 BOM；表头 `日期,类型,类别,内容,创建时间`，类别列用 `preferences.categories` 的当前显示名，已删除的自定义 key 回退显示 key）、`backup.json`（本文档的 v1 信封，0.5.0 起 `domainVersion` 为 6，`data` 带 `data.tmeet` 与 `data.preferences`，`counts` 带 `tmeet` 与 `preferences`）和中文 `README.txt`。这也是设置页「备份与恢复」将来要用的同一份格式。
- 默认 `containsSecrets: false`，不写 `targets` 表；加 `--include-secrets` 才带上，属于敏感文件。
- 写文件前不修改任何表；缺文件、非 JSON、缺少 `tables` 都给出中文错误并以非零退出。
- 测试见 `test/export-data.mjs`。

### A. 手动导出（待实装，后续排期）

「设置 → 备份与恢复」新增页签：一张概览卡列出当前有多少天日报、多少条手写记录、多少目录 / 推送地址 /
定时设置，两个按钮：

1. **导出备份** — 收集七张表 → 生成上面格式 → 通过浏览器下载到本机；不联网、不经第三方。
2. **导出备份（含推送地址）** — 同上但包含 Webhook 密钥；按钮旁常驻红字提醒，导出成功后 toast 提示把文件放安全位置。

后端新增 `GET /daily-report/api/backup?secrets=0|1`，返回 JSON 文本与 `Content-Disposition` 文件名。
所有取数走同一个存储域，导出前不修改任何表。

### B. 导入与恢复

「备份与恢复」页签里的 **从备份恢复**：

1. 选文件 → 客户端读文本 POST 给 Host，不在浏览器里直接写存储；限制 10 MB。
2. Host 校验 JSON、`format`、`formatVersion`、`domainVersion`（1–6 接受，走现有迁移）、`checksum`、各表形状。v0.3.5 及更早的备份没有 `tmeet` 表、0.4.5 及更早的备份没有 `preferences` 表：它们是合法的旧备份，不拒收，恢复时缺表保留当前设置。
3. 先返回 dry-run 结果：`将恢复 17 天日报 / 8 条录入 / 8 个目录 / …；当前 17 / 8 / 8；没有冲突的键：…`，
   以及「本文件不含推送地址，恢复后现有推送地址保持不变」这样的说明。
4. 用户点「确认恢复」后，Host 先把当前七张表导出一份 `pre-restore` 内存快照并落同目录自动备份；
   再按备份覆盖 `reports`、`entries`、`repos`、`schedule`；`targets` 仅在 `containsSecrets` 或带有目标时覆盖，
   否则保留现有；`tmeet` 仅在备份带 `data.tmeet` 时覆盖，旧备份缺这张表就保留当前会议开关，不重置为默认开启或关闭；`preferences` 仅在备份带 `data.preferences` 时覆盖，旧备份缺这张表就保留当前分类与日历范围。
   写入后重排定时器、清空 / 重取面板状态。任何一步失败就回滚到 pre-restore。
5. 恢复成功后 toast 显示条数，并请求一次 `list` 刷新界面。

**冲突策略（v1）**：整套替换（restore），不做逐条合并。理由：恢复的目标是回到备份那一刻，
合并会产生「备份里的 A + 现在的 B」这种谁也说不清的中间态；需要保留当前某条内容就先把当前数据也导出一份。
逐条合并留到以后，要单独设计 key 冲突规则。

### C. 自动本地快照（与 B 同批或稍后）

- 触发：每天第一次启动 / 第一次成功生成日报前；导入恢复前强制一次（pre-restore）。
- 位置：`~/.dsh/storages/daily-report-backups/`（与主文件同目录层级，不跟着 DSH 主数据被覆盖）。
- 命名：`daily-report-YYYY-MM-DD.json`（同一天只写一份，原子写：临时文件 + rename）。
- 保留：最近 14 份日报快照 + 最近 4 份周快照；超出滚动删除，不动主存储。
- 失败只记 warning，不阻塞日报生成；下次再试。用户可在「备份与恢复」里看到最近快照时间与目录。

## 5. 接口与文件改动清单（实装时）

| 位置 | 改动 |
| --- | --- |
| `index.js` | 新增 `backupCollect(includeSecrets)` / `backupValidate(file)` / `backupRestore(file)`；HTTP 路由 `GET backup`、`POST backup/preview`、`POST backup/restore` |
| `client.js` | 设置新增「备份与恢复」页签：概览 + 导出（含 / 不含密钥）+ 恢复文件选择 + dry-run 确认 + 快照列表 |
| `lib/backup.js` | 格式 / checksum / 校验 / 圆形的稳定序列化与轮转逻辑，纯函数以便单测 |
| `test/backup.mjs`（新） | 往返：导出→清空→恢复后逐表相等；截断文件/错 checksum/未知版本/错 domain 拒绝；无密钥备份不动现有 targets；dry-run 计数正确 |
| `test/client.mjs` | 设置页签、按钮、确认流与 toast |
| `README.md` / `docs/DETAIL.md` | 新页签、文件格式、恢复语义与隐私说明 |

## 6. 实施顺序与验收

1. **下一阶段-a 导出**：`lib/backup.js` + GET backup + 设置里「导出备份」。验收：导出文件可在另一台机器解析，checksum 通过；
   不含密钥模式不出现任何 token/URL；大小 10 MB 上限。
2. **下一阶段-b 恢复**：dry-run + 原子替换 + pre-restore 快照。验收：导出→改数据→恢复→数据逐表一致；中途抛错回滚；
   关闭定时恢复后仍是关闭；旧 `domainVersion` 1–5 的备份可恢复，缺 `tmeet` 的 v0.3.5 备份保留当前会议开关，缺 `preferences` 的旧备份保留当前分类与日历范围。
3. **下一阶段-c 自动快照**：启动前/生成前/恢复前触发 + 保留策略。验收：写入原子、轮转数量正确、失败不阻塞主流程。
4. **可选后续版本**：备份目录直接指向网盘（`backupDir` 配置），与手动导出同一格式；加一个「立即快照」按钮。

不在本方案内：云端同步、多端冲突合并、加密备份（如以后要做，建议用户侧对导出文件加密并自行保存口令，插件不存口令）。

## 7. 运维提醒

- 主数据与备份都含隐私：日报有会话标题、路径、提交摘要与手写内容；不要提交进 git 或公开分享。
- 只要当前的 `daily_report.db`（默认在 `~/.dsh/storages/`，Windows 通常为 `C:\Users\<用户名>\.dsh\storages\`；或「设置 → 导出」里指定的目录、`DSH_DAILY_REPORT_DB` 指向的文件；迁移前的旧 `daily_report.json` 同理）还在，卸载 / 重装插件不会删数据；备份文件解决的是误删与换机。在「设置 → 导出」改数据目录时，先把现有数据完整迁移到新目录并校验，成功切换后旧目录里的 `daily_report.db`、`-wal`、`-shm` 才于下次插件启动时清理（旧目录里的其他文件不动）；这不是卸载清理。目标目录已有 `daily_report.db`，或残留 `-wal` / `-shm` / `-journal` 时拒绝迁移，不会覆盖。迁移或保存配置失败时保留旧目录、旧库与旧配置，界面显示本地化失败阶段与真实系统错误。重命名、临时库清理与回滚对瞬时文件锁做有界重试；仍失败时不要删除旧库，先关闭占用该目录的程序，把提示的临时文件或目标残留备份/移走后重试；即使回滚未完成（`rollback incomplete`），旧库仍可用。SQLite 运行中不要只复制 `.db`，请用在线 backup 或停掉 DSH 后连同 `-wal` / `-shm` 一起备份；备份前先确认自己用的是当前生效的数据库路径（界面数据目录只读时按界面显示或环境变量确认）。
- 恢复前一定先保留当前数据；本方案在 Host 侧强制 pre-restore 快照，不依赖用户记得点。
