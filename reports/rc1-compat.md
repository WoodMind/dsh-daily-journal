# dsh-daily-journal 0.6.3 × DeepSeek Harness 0.4.0-rc.1 兼容性审计（task-27）

- 审计对象：`/Users/liyu/Desktop/插件/dsh-daily-journal`（0.6.3，工作区含一处未提交改动：`package.json` 的 `@deepseek-ai/dsh-tools` peer 范围由 `^0.2.0-rc.1 || ^0.3.0-0` 扩为 `^0.2.0-rc.1 || ^0.3.0-0 || ^0.4.0-rc.1`）
- 运行环境：DeepSeek Harness 桌面应用 `0.4.0-rc.1`（`CFBundleShortVersionString`），实现位于 `Contents/Resources/app.asar/dsh/`；`cordis_inspect` 实测 `Runtime.getVersion()` 返回 `"0.4.0-rc.1"`；`DSH_INSTALL_DIR = .../app.asar/dsh/node_modules/@deepseek-ai/dsh`（`@deepseek-ai/dsh@0.4.0-rc.1`），`DSH_PROFILE = desktop`。
- 方式：只读检查（Electron `ELECTRON_RUN_AS_NODE=1` 读取 asar 内文件；临时脚本位于 `/tmp/compat064/`，审计后已清理）；未改产品源码/`package.json`/测试。
- 结论：**当前（含未提交 peer 改动）在 0.4.0-rc.1 上可加载、可注册工具与路由，未发现破坏性 API 变更；必须项是该 peer 改动必须保留/提交/随发布版分发。另有 1 处低严重度死代码（`requestRejection`）与 1 条冷启动复核建议。**

## 0. 结论速览

| 审计项 | 结论 | 关键证据 |
|---|---|---|
| 1 加载情况 | 运行中宿主的工具注册表含 `daily_report`；配置树含 `daily-report` 条目；`daily_report.db` 被宿主打开 | `cordis_inspect` → `Tool.listTools`、`Config.listConfigs`；`lsof` |
| 2 manifest | `dsh.bundle.patch`、`dsh.client`（platform/inject/immediately）、`exports`、`main`、`client.js` 均被 0.4.0-rc.1 支持 | `dsh-package-manifest/src/types.ts`、`dsh-client-modules/src/index.ts:818-846`、`:202-212`、`:831-834` |
| 3 peer 版本 | **0.4.0-rc.1 会校验 `@deepseek-ai/dsh-*` peers（optional 不豁免）**；旧范围不满足被拒；当前范围满足通过 | `dsh-app-boot/lib/index.js:1428-1445`、`:1458-1475`；`semver.satisfies` 实测 |
| 4 API 兼容 | `schemastery`、`defineTool`、`tools.register`、`storageDomain`、`subprocess`、`commands`、`schedule`、`webServer.register` 全部兼容；仅 `connection.requestRejection` 已移除（插件调用是可选的，成为死代码） | 各节 |
| 5 运行时接口 | `index.js` 的 `apply`/`name`/`inject`/`Config`、工具/命令/路由注册与 0.4.0-rc.1 契约一致 | 各节 |

## 1. 加载情况（日志 + 运行态）

### 1.1 日志
- `~/Library/Logs/DeepSeek Harness/` 仅有 12-14、12-18 的旧崩溃日志（其中 `client.js` 的 `Identifier 'tmeetEnabled' has already been declared`、`Unexpected token ')'` 是旧版历史问题，非当前加载结果，当前 `node --check` 通过）。
- 插件管理器安装日志 `~/.dsh/profiles/desktop/.plugin-manager/operations/operation-pWOU7d/pnpm.log`（`ls -lt` 最新）11:38 记录：
  `Plugin dsh-daily-journal@0.6.3 is incompatible with dsh 0.4.0-rc.1: requirements {"@deepseek-ai/dsh-tools":"^0.2.0-rc.1 || ^0.3.0-0"} ... profile startup denies it`。
  该行是 **peer 范围编辑之前**（旧范围）的快照；同一日志另有 `@yumiku/dsh-commandcode-quota@1.4.1` 因 `engines.dsh >=0.2.0 <0.3.0` 不兼容，与本插件无关。
- 编辑后（当前工作区状态）直接调用 DSH 自身的 `evaluatePluginCompatibility` 得到"通过"（见 §3）。

### 1.2 运行态（cordis_inspect，host 平台）
- `Runtime.getVersion()` → `0.4.0-rc.1`。
- `Config.listConfigs` → 存在 `daily-report` 条目（`include:daily-report`，`name: dsh-daily-journal`），`status: schema`（配置符合插件 `Config` schema）。
- `Tool.listTools` → 含 `daily_report`（描述以 "Read or build the DSH daily report…" 开头，参数 action/date/dir/format/range/from/to 均来自插件 `index.js:1402` 的 `defineTool`），说明工具的 `defineTool` 与 `tools.register` 在 0.4.0-rc.1 上真实成功。
- `lsof ~/.dsh/storages/daily_report.db` → 由宿主进程 45268 打开（WAL 11:40 更新）。
- 说明：宿主进程 45254/45268 启动于 11:26:42，早于 profile `package.json` 写入（11:37–11:40）；`cordis.patch.yml` 11:57 被重写。插件在运行中的宿主里通过热重载完成装载（日报告工具已注册）。**待办（建议，非阻塞）**：提交 peer 改动后完整退出并冷启动一次桌面应用，确认冷启动路径在无豁免文件时一次通过。

## 2. manifest 对照（0.4.0-rc.1）

- `dsh.bundle.patch: "./cordis.patch.yml"`：文件存在，内容 `- insert: [{id: daily-report, name: 'dsh-daily-journal'}]`；`dsh-app-boot` 支持字符串或字符串数组（`bundlePatchFiles/bundlePatchPaths`）。✔
- `dsh.client`：`platform: "web"` 等值比较（`dsh-client-modules/src/index.ts:833`）；`dsh.client` 解析要求 `exports["./client"]` 为字符串或带 `default` 的一级条件对象（`:202-212`、`:834-837`），插件 `"./client": "./client.js"` ✔；`inject` 为字符串数组（仅声明依赖的包行，不影响 host 侧 Cordis 注入），5 个包在 0.4.0-rc.1 均存在且均声明 `dsh.client` 并导出 `./client`：`@deepseek-ai/dsh-client-ui-slots`、`dsh-client-ui-sidebar-right`、`dsh-client-locale`、`dsh-client-ui-sidebar`、`dsh-client-ui-layout`（均为 `0.4.0-rc.1`）；`immediately: true` 合法（布尔），`external` 缺省为 `[]`，`isolation` 缺省（无 `script` 隔离，不会触发 `cannot isolate stage-one row`）。✔
- 资源 id 取包的 `package.json.name`（`dsh-client-modules/src/index.ts:838-845`、`:1039`），与 `client.js:13` 的 `window.__ModuleLoader__.load({ id: 'dsh-daily-journal', factory(require){...} })` 一致；该 loader 调用形式就是 0.4.0-rc.1 内置客户端 bundle 与 `dsh-doc` 模板 `templates/decoration/client.js` 的写法。✔
- `client.js` 仅有一处 `require('react')`（`client.js:15`）；`react` 属模块表 baseline（内置 bundle 同样 `require('react')`），无需 `dsh.client.external`。✔
- `exports`：`.` → `./index.js`（ESM `type: module`，`exports.name/inject/Config/apply`）、`./client`、`./locale/*.json`、`./icon`（`icon.svg` 存在）、`./package.json`。DSH 资源解析回退 `optionalResourcePath(\`${specifier}/icon\`, ...)` 可命中 `./icon`，locale 走 `./locale/*.json`。✔
- 依赖自检：`package.json` 无 `engines.dsh`（因此 peer 校验生效，见 §3）；`peerDependenciesMeta` 全 optional 但 DSH 校验器不看 optional。

## 3. peerDependencies 与 0.4.0-rc.1 校验

校验实现（`dsh-app-boot/lib/index.js`，0.4.0-rc.1 实装）：
- `unmetRequirements`（约 `:1428-1445`）：若清单有 `engines.dsh` 则**只**用它判断，忽略 peers；否则遍历 `peerDependencies` 中名字为 `@deepseek-ai/dsh` 或以 `@deepseek-ai/dsh-` 开头的条目，要求其值为字符串，非空 range 须 `semver.satisfies(runtimeVersion, range, { includePrerelease: true })`；`workspace:^/~/*` 替换为 `runtimeVersion`。其余 peer（`@deepseek-ai/cordis`、`@deepseek-ai/schemastery`、`react`）**不校验**。`peerDependenciesMeta.optional` 不参与判断。
- `evaluatePluginCompatibility(manifest, exemptions, runtimeVersion)`（`:1458-1475`）：全部满足返回 `undefined`；否则返回 `{ name, version, runtimeVersion, requirements, exempted }`；`exempted` 仅当 profile `compatibility.json` 中精确 `name@version` 键的版本数组含该 runtimeVersion。`:3039-3040`、`:3591-3592` 对未豁免的不兼容插件给出 `pluginCompatibilityWarning` 并以 `incompatible-version` 拒载。
- 实测（Electron node 加载 asar 内 `semver`，以及 `dsh-app-boot` 真实导出函数；插件 `package.json` 未改）：
  - `satisfies('0.4.0-rc.1', "^0.2.0-rc.1 || ^0.3.0-0", {includePrerelease:true})` → `false`
  - `satisfies('0.4.0-rc.1', "^0.2.0-rc.1 || ^0.3.0-0 || ^0.4.0-rc.1", {includePrerelease:true})` → `true`
  - `evaluatePluginCompatibility(当前清单)` → `undefined`（通过）；对旧范围清单 → 拒绝，`requirements = {"@deepseek-ai/dsh-tools":"^0.2.0-rc.1 || ^0.3.0-0"}`，`exempted:false`。
  - profile 目录无 `compatibility.json`（`readProfileVersionExemptions` 走空豁免），即运行态没有靠豁免放行。
- 0.4.0-rc.1 实际内置版本：`@deepseek-ai/dsh-tools 0.4.0-rc.1`、`@deepseek-ai/cordis 4.3.0`、`@deepseek-ai/schemastery 3.21.0`；profile `node_modules/@deepseek-ai/schemastery` 亦为 `3.21.0`。
- **必须修复项（P0，改动已在工作区但未提交）**：保留 `package.json:47` 的 `@deepseek-ai/dsh-tools` 范围新增 `|| ^0.4.0-rc.1`，提交并随 0.6.3 源码发布；否则冷启动/新环境会按旧范围判定 `incompatible-version` 拒载。长期可选方案：改用 `engines.dsh`（但一旦声明就单独决定，需自行覆盖 0.2/0.3/0.4 全部支持范围）。

## 4. 插件使用的 DSH API 在 0.4.0-rc.1 中的现状

| API | 插件用法（位置） | 0.4.0-rc.1 实现 | 结论 |
|---|---|---|---|
| `@deepseek-ai/schemastery` | `index.js:15` `import z`；`index.js:82` `Config = z.object({...})` | 运行时/ profile 均 `3.21.0` | 兼容 |
| `defineTool`（`@deepseek-ai/dsh-tools`） | `index.js:16` import；`index.js:1402-...` 传 `name/description/parameters/output:{schema,render}/execute` | `dsh-tools/src/schema.ts:559+` 的 `defineTool` 必须有 `output.schema` 与 `output.render`（`schema.ts:582-591` 无条件编译/包装）；`index.js:1501` 起提供 `output.schema`，含 `render: (_args, value) => [{type:'text', text: value.message ?? ''}]`；`execute` 返回规范值 | 兼容。参数 schema 为 `{type:'string', required:true, enum, description}` 的 `ParameterSchemaSpec`；输出 schema 每个对象都显式 `additionalProperties:false`（编译器 `schema.ts:366-381` 要求显式布尔），数组 `items` 为对象值 schema。输出 schema 无 `required` 限制，运行时由 `dsh-tools/src/pipeline.ts:655` 用 `output.schema` 校验返回的规范值：逐项核对 `execute` 各 action 返回对象，键均在声明内——`targets`=redactTarget 的 9 个键、`repos`=repoRecord+`display` 的 8 个键、`entries`=entryRecord+`category` 的 8 个键、`reports` 行 5 键、`calendar` 仅 `{ok, action?, error?}`（`lib/calendar.js:110-153` 只返回这些键） |
| `tools.register` | `index.js:1398-1401` `ctx.inject(['tools'], c => c.effect(() => c.tools.register(defineTool(...))))` | `ToolsService extends Service`，`super(ctx,'tools')`（`dsh-tools/src/index.ts:107,138`），`register(tool)` 返回 disposer（`:162-176`） | 兼容（运行态已注册成功） |
| `ctx.storageDomain` | 仅 JSON 兜底：`lib/domain.js:434` `await ctx.storageDomain.open(dailyReportDomain)`，自建普通对象 `{name,version,compatibleVersions,tables:{...每个含 valueSchema:{parse}}}` | `dsh-storage-domain/0.4.0-rc.1`：`DomainFacility.open(spec)` 只用 `descriptorOf(spec)`（`{name,version,tables:Object.keys,hasGlobal,layout?,compatibleVersions?}`，`spec.ts:154-163`）并 duck-type 调用 `tableSpec.valueSchema.parse(raw)`；`DomainImpl.table(name)` → `KvTableImpl`，`KvTable`（`domain.ts:38-76`）：同步 `get/entries/keys/size`，异步 `put/delete`，`close()` | 兼容。插件对 store 的调用（`index.js:493` get、`:583` await put、`:808/:826` entries、`:973` size、`:984` await targets.put、`:1365` await store.table.put、`:2069/:2086` await put）与 KvTable 一致。主存储路径是插件自带 sqlite（`node:sqlite`，`lib/sqlite-store.js:178`，DB `~/.dsh/storages/daily_report.db`），不依赖 DSH storage。JSON 兜底本次未做运行验证（仅静态契约核对） |
| `ctx.subprocess` | `lib/git.js:29`、`lib/calendar.js:119`、`lib/meetings.js:251` 调 `resolveExecutable(cmd, undefined, signal)`；`lib/git.js:56`、`lib/calendar.js:124`、`lib/meetings.js:300`、`index.js:2024-2039` 调 `spawn({argv,cwd,stdio:{stdin:'ignore',stdout:{maxBytes},stderr:{maxBytes}},graceMs,signal})`，读 `handle.done`、`handle.collected.stdout.readFrom(0)?.text` | `dsh-subprocess/src/index.ts:124-126,140-144,160`：服务名 `'subprocess'`，`resolveExecutable(command, env?, signal?): Promise<string>`，`spawn(spec): SubprocessHandle`；`types.ts:22-181`：`SubprocessSpawnSpec{argv,cwd,env?,stdio,graceMs:number,signal?}`、`SubprocessStdio` 接受 `'ignore'|'pipe'|{maxBytes}` 对象、`SubprocessHandle{stdin?,stdout?,stderr?,collected:{stdout?,stderr?},done:Promise<{exitCode:number|null,signal}>}`、`SubprocessOutputReader.readFrom(fromByte)` | 兼容 |
| `ctx.commands` | `index.js:1766` `commands.register({name:'daily', description, input:{hint:'[YYYY-MM-DD]'}, async handler({rawInput}) → {kind:'success'|'error', text}})` | `dsh-commands/src/index.ts:61-78,285`：`CommandDefinition{name,description,input?:{hint(非空),attachments?},handler(invocation) → CommandResult}`；`types.ts:34-41`：`{kind:'success',text?} | {kind:'error',text}`；结果在 `normalizeResult` 校验 | 兼容 |
| `ctx.schedule` | `index.js:1853` `schedule.list({limit:200})` 后读 `page.items[].title/id`，命中旧标题 `DSH 日报` 后 `index.js:1857` `schedule.edit({id, action:'delete'})`；只在有历史任务时删除，不创建任务 | `dsh-schedule/src/index.ts:503-509,644-683`、`types.ts:466-489,504-525,559-577`：`list({active?,limit:1..500,offset?})` 返回 `{items:ScheduleCatalogEntry[],shown,total,limit,offset}`；`edit` 的 delete 分支 `{id, action:'delete', expectedUpdatedAt?}` 合法，返回 `{id, deleted:true}` | 兼容 |
| `ctx.webServer.register` | `index.js:1875-1879` 注册 `{kind:'prefix', path:'/daily-report/api', handler: async (req,res)=>{...}}`，未传 `auth`；handler 内先调 `webCtx.get('connection')?.requestRejection?.(req)` 判 403 | `dsh-host-webserver/src/index.ts:108-118,515`：`register(route)` 仍支持 `kind:'exact'|'prefix'`、`path`、`handler(req,res,peer?)`；`auth` 缺省 `'required'`（`:89-93,775-789`），由 `ctx.bail(this,'webserver/authorize',request,policy)` 决定（无 admission 则 503，policy required 且无 peer 也拒）。`dsh-host-authentication-token` / `-desktop` 在 0.4.0-rc.1 中提供鉴权 Provider | 路由注册兼容；**差异**：`connection.requestRejection` 自 0.2.2-rc.2 起移除（`upgrade-guide/v0.2.2-rc.2/connection-page-peer/guide.md:12`；0.4.0-rc.1 全量源码中仅文档提及），插件该调用得到 `undefined`，403 分支成为死代码。但 webServer 默认鉴权从"插件自防"变为宿主统一强制（更严格），GUI 同源请求正常通过（gui-064 实测面板/导出正常） |
| client 槽位与服务 | `client.js:7194-7200` `ctx.locale.register(NS,'zh',zh)`/`'en'`；`:7213` `slots.inject('sidebar.panellist', ()=> slots.register({name:'sidebar.panellist', id:KIND, order:30, locale:NS, label:()=>t('title')}, PanelIcon))`；`:7226` `slots.register({name:'main', key:KIND, locale:NS, inject:()=>({t, backToConversation, openAuthPage})}, Page)`；`:7242-` `ctx.inject(['sidebarRightTabs'], c=> c.get('sidebarRightTabs').register({id, kind, priority:'extension', keepMounted:true, title:()=>t('title'), guide:[{id, order:60, title, description}]}))`，随后 `slots.register` `'sidebar.right.pane.tab'`（`key:KIND, inject:(sessionId)=>({t,sessionId,openAuthPage})`）与 `'sidebar.right.pane.tab.title'`（`key:KIND, inject:()=>({t})`）；`:7161` `ctx.get('layout')?.selectPanel(null)`；`:7180-7192` `openAuthPage` 调 `ctx.get('sidebarRight')?.openTab('browser',{params:{url}})` | 0.4.0-rc.1：`dsh-client-locale/src/client/index.ts:403-404` 有 `register(ns, locale, dict)` 重载；官方插件同样用 `slots.inject('sidebar.panellist', ()=>slots.register({name:'sidebar.panellist', id, order, locale, label:()=>...}, Icon))`（如 `dsh-client-ui-schedule/src/client/index.ts:224`，`dsh-client-ui-plugin-manager/src/client/index.ts:241`）；`main` 槽注册样例见 `dsh-client-ui-schedule/src/client/index.ts:201`、`dsh-client-ui-plugin-manager/src/client/index.ts:185`（`key/locale/inject + Component`）；`TabDefinition` 字段 `id/kind/multiple?/keepMounted?/patterns?/priority?/canOpen?/title(address)/guide?`（`tab-registry.ts:29-118`），`priority:'extension'` 合法，guide 条目 `id/order/title:()=>string/description?:()=>string` 与插件一致；`layout.selectPanel(null)` 合法（`dsh-client-ui-layout/src/client/service.ts:31,77`）；`SidebarRightOpenTabOptions<K> = { params?: SidebarRightTabParamsFor<K> } & placement`（`service.ts:213-216`），`browser` kind 的 params 类型为 `{ url?: string }`（`dsh-client-ui-sidebar-browser/src/client/index.ts:32-37`），`openTab('browser',{params:{url}})` 参数合法 | 兼容。唯一签名变化：`openTab(...)` 返回 `void`（`service.ts:275,471`，旧版可能返回 boolean/Promise）；插件 `openAuthPage` 仅在 `result` 为 thenable 时走 Promise 分支，`undefined` 时直接 `return true`（`client.js:7182-7191`），调用方 `client.js:4503-4504` 把非异常/非 false 视为成功，行为正确 |
| `ctx.sessionQuery` | `lib/collector.js:223` `listSessions(signal)`；`:242` `readTitleSnapshots(ids, signal)` 取 `[{status:'fulfilled', value:{session,title}}]`；`:269` `readSession(id)` 读 `events`/`inheritedEventCount`；不使用 `inspectSession` | `dsh-session-query 0.4.0-rc.1` 方法签名与返回结构不变；`inspectSession` 的移除（v0.2.2-rc.5 指南）不影响插件 | 兼容 |

## 5. 运行时接口（`index.js` / `client.js`）

- `index.js` 顶层导出：`name = 'daily-report'`（`:50`）、`inject = ['tools','sessionQuery','storageDomain']`（`:53`）、`Config = z.object({...})`（`:82`，字段含 scheduleEnabled/scheduleTime/exportDir/maxDirs/...）；`export async function apply(ctx, config)`（`:251`）内 `ctx.effect` 注册清理、`ctx.inject(['tools'|'commands'|'schedule'|'webServer'], ...)` 延迟注册、`ctx.provide('dailyReport', service)`（`:1392`）；均符合 Cordis 4.x / DSH 0.4.0-rc.1 的插件契约，且已在运行态验证工具/配置加载。
- `client.js`：`window.__ModuleLoader__.load({ id, factory(require){ const React = require('react'); ... } })`，返回 `{ inject: ['slots','locale'], apply }`；无构建步骤、无 JSX，仅有 `react` 一个外部 require；语言包通过 `ctx.locale.register` 注册。
- 内部存储：插件用 `node:sqlite` 直连 `~/.dsh/storages/daily_report.db`（不经 DSH storage），与 0.4.0-rc.1 存储系统无冲突。

## 6. 需修复项（按严重度）

- **P0（功能阻断，已在工作区改好，必须保留并提交/发布）**：`dsh-daily-journal/package.json:47` 的 `@deepseek-ai/dsh-tools` peer 必须包含 `|| ^0.4.0-rc.1`。否则 DSH 0.4.0-rc.1 的 `evaluatePluginCompatibility` 判定不兼容（`incompatible-version`，启动拒绝/运行时不加载），且 `peerDependenciesMeta.optional: true` 不能豁免。修法：保留现有 diff；发布新版（0.6.4 或带该改动的 0.6.3 重新打包）并将其写入 CHANGELOG。
- **P3（低，无需修，可选清理）**：`index.js:1879-1883` 依赖已移除的 `connection.requestRejection`，成为死代码；当前由 `webServer.register` 的默认 `auth:'required'` 与宿主 Token Provider 统一强制鉴权（更严格）。可选修法：删除该 4 行及 `webCtx.get('connection')` 调用，或改为显式 `auth` 策略（不建议声明 `'anonymous'`）。
- **验证建议（非缺陷）**：提交 peer 改动后，完整退出并冷启动桌面应用一次，确认无 `compatibility.json` 豁免时冷启动日志无 `incompatible-version` 警告；gui-064 已在运行中的 0.4.0-rc.1 上实测面板与导出菜单正常。

## 7. 证据索引

- `dsh-app-boot/lib/index.js`（app.asar 内）：`:1428-1445` 需求采集；`:1458-1475` `evaluatePluginCompatibility`；`:3039-3040`、`:3591-3592` 拒载/警告；导出 `evaluatePluginCompatibility/getDshRuntimeVersion/pluginCompatibilityWarning/readProfileCompatibility/readProfileVersionExemptions`。
- `dsh-package-manifest/src/types.ts`：`DshPackageManifest{dsh?:{bundle?:{platforms?,patch:string|string[],listedByDefault?},client?:{platform, inject?:string[], immediately?:boolean, external?:string[]}, manifestVersion?}}`。
- `dsh-client-modules/src/index.ts`：`:202-216` client 导出解析；`:818-846` `resolveMeta`；`:831-834` platform 必须 `web`；`:841-843` inject/immediately 透传。
- `dsh-tools/src/schema.ts`：`:25-95` 值/参数 schema 规格，`:366-410` 编译校验（对象必须显式 `additionalProperties`），`:439-450` 两个编译入口，`:559-608` `defineTool`；`src/index.ts:107,138,162-176` `ToolsService`；`src/pipeline.ts:655` 输出值校验。
- `dsh-subprocess/src/index.ts:124-160`、`src/types.ts:22-181`。
- `dsh-storage-domain/src/domain.ts:38-76,232,312-350`、`src/spec.ts:154-163`、`src/index.ts:103`。
- `dsh-schedule/src/index.ts:503-509,644-683`、`src/types.ts:466-489,492-525,559-577`。
- `dsh-commands/src/index.ts:61-78,285`、`src/types.ts:20-41`。
- `dsh-host-webserver/src/index.ts:89-93,108-118,515,775-789`；`dsh/docs/upgrade-guide/v0.2.2-rc.2/connection-page-peer/guide.md:12`。
- `dsh-client-ui-sidebar-right/src/client/service.ts:205-216,275,471`、`tab-registry.ts:29-118`；`dsh-client-ui-sidebar-browser/src/client/index.ts:32-37`；`dsh-client-ui-layout/src/client/service.ts:31,77`；`dsh-client-locale/src/client/index.ts:390-404`。
- profile：`~/.dsh/profiles/desktop/package.json`（`dsh-daily-journal: link:/Users/liyu/Desktop/插件/dsh-daily-journal`，`dsh.profile.bundles` 含 `dsh-daily-journal`）、`cordis.patch.yml`、无 `compatibility.json`、`.plugin-manager/operations/operation-pWOU7d/pnpm.log`。
