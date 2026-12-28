# 参与贡献

欢迎提交 issue、文档修正和代码贡献。参与本项目即表示你同意：提交的内容可以被项目以 [package.json](package.json) 中声明的许可证发布；请只提交你有权提交的代码与文本。

- **问题反馈 / 功能建议**：通过仓库的 [Issues](https://github.com/WoodMind/dsh-daily-journal/issues) 表单提交（Bug 报告、功能建议）。
- **安全漏洞**：不要公开开 issue，见下文[隐私与安全](#隐私与安全)。
- **发布流程**：见 [RELEASING.md](RELEASING.md)，普通贡献者不需要打 tag 或发布 npm。

## 环境要求

| 项目 | 要求 | 说明 |
| --- | --- | --- |
| Node.js | **22.13 及以上**，推荐 24 LTS | `lib/sqlite-store.js` 使用内置 `node:sqlite`（`DatabaseSync`）。该模块 22.5 引入、22.13 / 23.4 起无需 `--experimental-sqlite`；更低版本需要 flag，插件在 DSH 中无法直接加载。CI 在 Node 24 与 22 两档上运行。 |
| npm | 随 Node 自带即可 | 仓库**没有 lockfile**，请用 `--no-package-lock`，不要提交 `package-lock.json`。 |
| git | 2.x | |
| Google Chrome | 可选 | 仅 `test/layout.mjs`、`test/heat-054-browser.mjs` 的像素布局回归需要；不存在时自动跳过。 |
| macOS | 可选 | 仅 `test/tmeet-qr.mjs` 需要 macOS 的 `/Applications/Google Chrome.app` 与 `/usr/bin/swift`（Apple Vision 解码二维码）。 |

## 获取代码与准备依赖

```bash
git clone https://github.com/WoodMind/dsh-daily-journal.git
cd dsh-daily-journal
npm install --no-package-lock --no-audit --no-fund
```

`package.json` 没有 `dependencies`，4 个 `peerDependencies`（`@deepseek-ai/cordis`、`@deepseek-ai/dsh-tools`、`@deepseek-ai/schemastery`、`react`）全部是 `optional`，所以上面这一步通常什么也不装，也不会产生 lockfile。

插件运行时由 DeepSeek Harness 提供这些 peer。但测试里有 9 个脚本（`test/host.mjs`、`routing-050.mjs`、`report-edit.mjs`、`schedule-054.mjs`、`export-061.mjs`、`tmeet.mjs`、`tmeet-login.mjs`、`tmeet-logout.mjs`、`tmeet-summary.mjs`）会加载真实的 `index.js`，并把 `~/.dsh/profiles/desktop/node_modules/@deepseek-ai/schemastery` 链接到临时目录，因此 **`@deepseek-ai/schemastery` 必须能被找到**（`@deepseek-ai/dsh-tools` 由测试自带的桩替代）：

- **本机已装 DSH 桌面版**：`~/.dsh/profiles/desktop/node_modules/@deepseek-ai/schemastery` 已存在，无需额外操作。
- **干净机器 / 没有 DSH 的环境**：从 npm 安装它，并放到测试查找的位置（`.github/workflows/ci.yml` 做的就是这件事；请保持在本条命令中安装，`npm install` 不加参数时会清掉 package.json 之外的包）：

  ```bash
  npm install --no-save --no-package-lock --no-audit --no-fund @deepseek-ai/schemastery@3.21.0
  mkdir -p "$HOME/.dsh/profiles/desktop/node_modules/@deepseek-ai"
  ln -sfn "$PWD/node_modules/@deepseek-ai/schemastery" \
    "$HOME/.dsh/profiles/desktop/node_modules/@deepseek-ai/schemastery"
  ```

## 本地开发

- 把本目录作为 DSH 插件链接/加载后调试；用户数据在 `~/.dsh/storages/daily_report.db`（SQLite，旁边可能有 `-wal`/`-shm`）。改动前先备份该目录（见 `docs/BACKUP.md`）。
- **测试与开发脚本不要指向真实数据库**。自动化测试一律用临时目录，并通过 `DSH_DAILY_REPORT_DB` / `DSH_DAILY_REPORT_JSON` 隔离；手工试验也请把这两个变量指到副本上。
- 业务代码在 `index.js`（服务端入口）、`client.js`（右侧栏客户端）、`lib/`（存储、领域、导出、日历、腾讯会议适配等）；文案在 `locale/`；文档在 `docs/`；测试在 `test/`；脚本在 `tools/`。
- 不要手工编辑 `test/preview/` 下的只读夹具来「让测试通过」；预期输出变了要说明原因。

## 测试

```bash
npm test        # 全量：按 package.json scripts.test 的 30 个脚本依次执行
npm run test:ci # CI 安全入口：同一份清单，按平台跳过 macOS 专属脚本
npm run check:release  # 发布元数据一致性（见 RELEASING.md）
```

- 没有测试框架：每个 `test/*.mjs` 自带断言，逐条打印 ok/FAIL，失败时进程以非零码退出。全量跑一遍需要几分钟。
- `npm run test:ci`（`tools/run-ci-tests.mjs`）直接读取 `package.json` 的 `scripts.test` 链，没有第二份清单；每个脚本独立进程、默认 15 分钟超时（`CI_TEST_TIMEOUT_MS` 可调），汇总 `passed / failed / skipped`。GitHub Actions 的 `.github/workflows/ci.yml` 运行的就是它。

### 平台与外部依赖

| 脚本 | 依赖 | 缺少依赖时的行为 |
| --- | --- | --- |
| `test/client.mjs` → `test/layout.mjs`、`test/heat-054.mjs` → `test/heat-054-browser.mjs` | 无头 Chrome。按 `CHROME_PATH` 或系统常见路径查找 | 打印 `layout: headless Chrome not found; set CHROME_PATH ...` / `skip ... no Chrome` 后以 0 退出。CI 设置 `CHROME_PATH=/nonexistent/chrome-for-ci` 让流水线结果确定，本地不设该变量即可跑像素回归。 |
| `test/tmeet-qr.mjs` | **仅 macOS**：`/Applications/Google Chrome.app`、`/usr/bin/swift`（Apple Vision） | 没有跳过逻辑，在 Linux/Windows 会失败。`npm run test:ci` 在非 macOS 上跳过它并在汇总中注明；在 macOS 上照常运行。 |
| `test/tmeet.mjs`、`tmeet-login.mjs`、`tmeet-logout.mjs`、`tmeet-summary.mjs` | 自带 `tmeet` 桩可执行文件 | 不调用真实 `tmeet`，不需要登录、网络或腾讯会议账号，各平台都跑。 |
| `test/calendar.mjs`、`routing-050.mjs`、`host.mjs`、`report-edit.mjs`、`schedule-054.mjs`、`export-061.mjs` 等 | 假 `osascript` / `git` / `open` 桩；日历场景用 `test/support/platform.mjs` 显式模拟 macOS | 不调用系统日历、真实 git 远端或浏览器，不需要 macOS，也不访问网络。日历适配器在非 macOS 上拒绝写入的契约另有断言覆盖。 |
| 其余脚本 | 仅 Node 内置模块 | 任何平台可跑。 |

`npm test` 在 Linux/Windows 上会因 `tmeet-qr.mjs` 失败，这不是回归；这些平台请用 `npm run test:ci`。在 macOS 上两者等价。

### 数据隔离与临时 HOME

测试把数据库、导出目录等都指向 `mkdtemp(tmpdir())` 下的临时目录，**不会读写 `~/.dsh/storages/daily_report.db`**；`test/host.mjs` 会在 `$HOME` 下临时创建 `Docs061/` 并在结束时删除。想更保险（或复现 CI 环境）可以用临时 HOME：

```bash
# 前提：已按上一节装好 $PWD/node_modules/@deepseek-ai/schemastery
CI_HOME=$(mktemp -d)
mkdir -p "$CI_HOME/.dsh/profiles/desktop/node_modules/@deepseek-ai"
ln -sfn "$PWD/node_modules/@deepseek-ai/schemastery" \
  "$CI_HOME/.dsh/profiles/desktop/node_modules/@deepseek-ai/schemastery"
HOME="$CI_HOME" CHROME_PATH=/nonexistent/chrome-for-ci npm run test:ci
rm -rf "$CI_HOME"
```

`os.homedir()` 遵循 `HOME`，真实 `~/.dsh` 全程只读（或完全不被打开）。

### 新增或修改测试

1. 在 `test/` 新增 `xxx.mjs`：只用 Node 内置模块，自建断言与 ok/FAIL 输出，失败时 `process.exitCode = 1`；需要外部工具时优先用桩，或像 Chrome 那样在脚本内「没有就明确跳过」。
2. 把它加入 `package.json` 的 `scripts.test` 链（形如 `node test/xxx.mjs`，用 `&&` 连接）。`test:ci` 自动跟随，不需要改 runner。
3. 只有整个脚本都无法在某平台运行时，才在 `tools/run-ci-tests.mjs` 的 `PLATFORM_SKIPS` 里登记脚本、允许的平台与原因；不要用跳过掩盖普通断言失败。
4. 修 bug 先写能复现问题的断言；用户可见的文案改动要同步 `locale/` 的中英文（`test/locale.mjs` 会检查键一致）。
5. 需要验证 macOS-only 适配器（如 `lib/calendar.js` 的 AppleScript 参数）时，用 `test/support/platform.mjs` 的 `simulatePlatform('darwin')` **只包住替换了外部进程桩的场景**，并在结束时恢复；同时保留一条非 macOS 下拒绝调用的断言，避免把平台守卫本身从测试里抹掉。

## 提交与分支约定

- `main` 始终可运行、可发布。所有改动通过 PR 合入 `main`；维护者的小型文档修正可以直接提交。
- 分支命名：`fix/<主题>`、`feat/<主题>`、`docs/<主题>`、`test/<主题>`、`ci/<主题>`、`chore/<主题>`，如 `fix/export-missing-dir`。
- 提交信息遵循 **Conventional Commits**：`<type>(<scope>): <摘要>`（scope 可选）。
  - 常用 type：`feat`（新功能）、`fix`（缺陷修复）、`docs`（文档）、`test`（测试）、`refactor`（不改变行为的重构）、`ci` / `build`（流水线与构建）、`chore`（杂项与发布）。
  - 例：`feat(panel): 定时生成失败时显示原因`、`fix(export): 导出目录不存在时自动创建`、`docs: 补充发布流程`、`chore(release): v0.7.0`。
  - 破坏性变更用 `!`（`feat(api)!: ...`）并在正文 footer 写 `BREAKING CHANGE: 说明`。
  - 普通提交**不要**把版本号写进摘要——版本号由发布提交和 tag 负责。历史里 `fix: 0.6.4 — ...` 一类带版本号的提交是当时的发布方式，保持原样即可，不再效仿。
- 一个提交只做一件事；不提交生成物、个人配置或临时文件。

## PR 要求

1. 说明改动目的、关联 issue（`Closes #123`）、影响范围（是否涉及数据迁移、存储版本、推送、导出或权限）；发布相关 PR 注明目标版本号。
2. 按 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md) 填写；**只勾选你实际执行过的验证**，贴出命令和真实输出。CI 通过是合入前提。
3. 行为变更必须有测试；用户可见的变更更新 `CHANGELOG.md`——未发版时写进顶部的 `## 未发布` 段，**不要**在功能 PR 里改 `package.json` 版本、改已有版本标题或改 `docs/market/index.json`，这些属于发布提交（见 [RELEASING.md](RELEASING.md)）。
4. 文档与行为保持一致：用户怎么用看 `README.md`，细节在 `docs/`，设置页文案在 `locale/`（中英文同步）。
5. 不移动、不删除、不复用已发布的版本号和 tag；已发布版本有缺陷就发新的补丁版本。
6. 建议用 squash merge 或保持线性历史，合入的提交标题仍需符合 Conventional Commits。

## 文档与测试要求

- **测试**：新逻辑有覆盖；修复有回归断言；测试要可重复、不依赖网络、真实账号、真实数据库或个人机器的绝对路径。能跳过但打印原因的用例（Chrome）保留在 `npm test` 里；平台专属脚本在 `test:ci` 里单列。
- **文档**：功能说明改 `README.md` 或 `docs/` 对应页面；配置项变更同时更新设置页说明与 `locale/`；新增/删除 npm script、CI 步骤或发布步骤时同步更新 `README.md`（若有提及）与本文档。
- **留档**：`reports/` 是维护者本地的验证截图与日志目录，已列入 `.gitignore`，不随仓库分发，也不要在 PR 中提交；`docs/market/index.json` 只在发布提交里改。

## 隐私与安全

- **绝不提交**：Token、API Key、Cookie、webhook 完整地址（含 key）、腾讯会议登录二维码/授权链接、`.env`、证书与私钥、个人日报正文与导出文件、`daily_report.db` / `daily_report.db-wal` / `daily_report.db-shm` 数据库、未脱敏的截图（姓名、公司、会议主题、聊天记录）。
- Issue、PR、日志示例里用占位符：`https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=***`、`<你的姓名>`；截图打码后再上传。
- 测试、示例数据一律使用虚构内容与临时目录；不要把测试指向真实 `~/.dsh/storages`。
- 如果不慎把密钥推到了远端：先**吊销并轮换**该密钥/机器人，再联系维护者清理历史；仅删除提交不能挽回已泄露的凭据。
- **报告安全漏洞**：不要公开开 issue。请通过仓库 **Security** 页签的 *Report a vulnerability*（私密漏洞报告）联系维护者；若该入口不可用，开一个不含任何细节的 issue，只请维护者提供私下联系方式。

## 发布

只有维护者执行，完整步骤、检查清单、自动 GitHub Release 工作流与回滚/补发规则见 [RELEASING.md](RELEASING.md)。
