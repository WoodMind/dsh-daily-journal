# 发布流程（RELEASING）

本文档约束**今后**的发布；历史版本与 tag 保持原样，不追溯修改（见[历史与现状](#历史与现状只读不改)）。只有维护者执行发布；普通 PR 不改版本号、`docs/market/index.json` 和已有 CHANGELOG 标题。

## 版本号规则（SemVer）

版本号形如 `MAJOR.MINOR.PATCH`（npm 版本不带 `v`，tag 带 `v`）：

- **PATCH**（`0.6.4` → `0.6.5`）：只含向后兼容的缺陷修复、兼容性补发、文案/导出模板修正。
- **MINOR**（`0.6.x` → `0.7.0`）：向后兼容的新功能或用户可感知的行为改进。`0.y.z` 阶段公共契约尚未完全冻结，MINOR 版本里可以出现有说明的调整，但涉及数据格式、存储版本、设置项迁移的不兼容变化必须在 MINOR 标题和正文里明确写出（而在 `1.0.0` 之后此类变化走 MAJOR）。
- **MAJOR**（`1.0.0` 起）：不兼容的公共行为、存储格式或 DSH 契约变更。
- 修 bug 不发纯 文档/测试 版本。需要预发布时使用 `X.Y.Z-rc.N`（tag 为 `vX.Y.Z-rc.N`），正式发布仍用 `X.Y.Z`。
- **同一个版本号只能用一次**：已发布的版本号（无论 npm 上是否被标记弃用）绝不复用，已推送的 tag 绝不移动。内容需要修正时发新的 PATCH。

## 版本号三处同步

版本号有三个事实源，发布提交里必须同时改成 `X.Y.Z` 并保持一致：

| 位置 | 改成什么 | 检查点 |
| --- | --- | --- |
| `package.json` 的 `"version"` | `"X.Y.Z"`（不带 `v`） | SemVer 格式 |
| `CHANGELOG.md` | 顶部新增 `## X.Y.Z — YYYY-MM-DD`（em dash `—` 两边各一个空格），把 `## 未发布` 下的条目归入；不能留旧的 `## 未发布` 在它上面成为「最新版本」 | 最新版本标题 == `package.json` version，该版本段正文非空 |
| `docs/market/index.json` | 在 `plugins[name="dsh-daily-journal"].versions` 中加入 `{ "version": "X.Y.Z", "publishTimestamp": <Unix 秒>, "source": { "type": "npm" } }` | `versions` 里包含 `X.Y.Z` |

要点：

- **`未发布` 段**：`CHANGELOG.md` 顶部可以保留 `## 未发布` 用于收集后续改动，`npm run check:release` 会跳过它并取它下面第一个版本标题作为「最新版本」。发布时把 `## 未发布` 改写成 `## X.Y.Z — YYYY-MM-DD`（或在其下方建立正式标题并删除空的未发布段），确保最新**版本**标题就是新版本。
- **`docs/market/index.json` 必须在打 tag 之前就包含新版本**：`npm run check:release -- --tag` 和 tag 触发的 Release 工作流都会在被打 tag 的那个提交上检查它。历史版本 0.6.4 的条目是在打 tag 之后的文档提交里才写入的，所以旧 tag 不满足新门禁属于预期，不要去重建旧 tag 或补建旧 Release。
- `versions` 只保留当前已发布版本或保留若干历史条目都可以（现状是发布后裁剪为只留最新）；检查只要求包含新版本。
- **`publishTimestamp`**：npm 发布时间只有发布后才能确定。发布提交先写一个预估时间（例如当前时间 +5 分钟）保证三处同步；`npm publish` 之后按真实时间用一次后续文档提交修正（历史先例：`docs: set the 0.5.4 publish time in the plugin index`）。这个修正提交不移动 tag。
- 版本同步提交的范式：`chore(release): vX.Y.Z` 或带版本号的发布标题 `fix: X.Y.Z — 摘要` / `feat: X.Y.Z — 摘要`；正文写变更与升级注意。纯文档修正用 `docs: ...`。

## 发布前检查清单

在要发布的 `main` 提交上依次确认：

```bash
git status --short                     # 必须为空；临时文件不进仓库
git pull --ff-only origin main
npm run check:release                  # 三处一致（未打 tag 时不加 --tag）
npm run test:ci                        # CI 安全入口；macOS 本机可另跑 npm test（含 Chrome 像素回归）
npm pack --dry-run                     # 核对将发布的文件：files 白名单，不含测试/临时文件/密钥
npm whoami                             # npm 登录有效；未登录先 npm login
node --version                         # 本机验证用 Node 22.x/24.x
```

- 依赖 `main` 上 `.github/workflows/ci.yml` 全绿（PR 与 push 都会跑）。
- 检查 `git diff origin/main...HEAD` 只含本次发布内容；`CHANGELOG.md` 的日期是发布当天。
- 确认 `npm publish --dry-run` 输出的包名、版本、文件清单正确（不会真的发布）。
- 发布提交推到 `main` 之前可以以 PR 形式让人复核；历史做法是维护者直接提交到 `main`，两种都可以。

## 打 annotated tag 并推送

```bash
git tag -a vX.Y.Z -m "vX.Y.Z — 一句话发布摘要"
git push origin main
git push origin vX.Y.Z
```

- **必须用 `git tag -a` 创建附注标签**。不要用轻量标签（`git tag vX.Y.Z` 不带 `-a`）；`npm run check:release -- --tag` 和 Release 工作流都会拒绝轻量标签。并同时推 `main` 与这一个 tag，避免推 `--tags` 带上未发布的本地 tag。
- 推送 tag 会触发 `.github/workflows/release.yml`，由 CI 校验并自动创建 GitHub Release（见下节）。
- tag 指向的提交就是三处同步已经就位的那个提交；打 tag 之后**不要**再 amend/rebase 该提交。

## 创建 GitHub Release

### 自动（推荐）：tag 触发的 `Release` 工作流

`.github/workflows/release.yml` 在推送 `v*.*.*` 标签时运行：

1. `node tools/check-release.mjs --tag`：要求 `GITHUB_REF_NAME`（被推的 tag）== `v` + `package.json` version；`package.json` version == `CHANGELOG.md` 最新版本标题；`docs/market/index.json` 含该版本；tag 是 annotated（`git cat-file -t` 为 `tag`）。**任何不一致都会让任务失败，不创建 Release**（tag 本身不受影响）。
2. `node tools/check-release.mjs --notes`：打印 `CHANGELOG.md` 中该版本段的正文（不含标题行、不含 `## 未发布`），写到 `$RUNNER_TEMP/release-notes.md`。
3. `gh release view` 不存在则 `gh release create "$tag" --title "$tag" --notes-file ... --verify-tag`；已存在则直接跳过并成功返回（可安全重跑）。

工作流只使用 GitHub 官方 `actions/checkout`、`actions/setup-node` 和内置 `GITHUB_TOKEN`（`permissions: contents: write`），不需要配置任何 secrets，**不会**执行 `npm publish`。tag 提交里必须已经包含这个工作流文件（即先合并 `.github/workflows/release.yml` 并正常发布下一个版本）。

观察结果：

```bash
gh run list --workflow release.yml --limit 5
gh run watch                          # 或在 GitHub 的 Actions 页面看 "Release" 运行
gh release view vX.Y.Z                # 应看到标题 vX.Y.Z 与来自 CHANGELOG 的说明
```

### 手动（工作流未运行或不可用时）

```bash
node tools/check-release.mjs --tag
node tools/check-release.mjs --notes > /tmp/dsh-daily-journal-vX.Y.Z-notes.md
gh release create vX.Y.Z --title vX.Y.Z --verify-tag \
  --notes-file /tmp/dsh-daily-journal-vX.Y.Z-notes.md
rm -f /tmp/dsh-daily-journal-vX.Y.Z-notes.md
```

（需要已安装并登录 `gh`：`gh auth status`。手动创建前同样必须先通过 `--tag` 检查。）

## npm publish

```bash
npm pack --dry-run          # 再次确认清单
npm publish                 # 无 scope 的公开包；会自动要求 2FA/OTP（若账号开启）
```

- 包名 `dsh-daily-journal`，无 scope，默认 public。`publishConfig` 没有特殊设置；登录凭证只留在本机 `~/.npmrc` 或 npm 的 keychain，绝不写进仓库。
- **npm 不允许同版本重新发布**，`npm publish` 前确认 `npm view dsh-daily-journal@X.Y.Z version` 返回 404（`E404` 表示该版本号未被占用；若已存在，停止并排查是否重复发布）。
- 发布顺序：先推 `main` 与 annotated tag（触发 Release 工作流并确认成功），再 `npm publish`；如果 npm 发布因登录/OTP 失败，修好凭证后重试同一版本即可（此时 GitHub Release 已存在不冲突）。也可先 `npm publish` 再推 tag，但两步都要完成，且 tag 必须指向包含三处同步的提交。

## 发布后核验

```bash
# npm：版本、tarball 与发布时间真实可见
npm view dsh-daily-journal version
npm view dsh-daily-journal@X.Y.Z version dist.tarball dist.integrity
npm view dsh-daily-journal time --json

# git：远端 tag 存在、是 annotated、指向预期提交
git fetch --tags origin
git cat-file -t vX.Y.Z                         # 输出 tag（不是 commit）
git rev-list -n 1 vX.Y.Z                       # 应为发布提交
git ls-remote --tags origin vX.Y.Z             # 有 vX.Y.Z^{} 这一行

# GitHub Release 与一致性
gh release view vX.Y.Z
npm run check:release -- --tag
```

- 核对 `npm view dsh-daily-journal time --json` 里 `"X.Y.Z"` 的 ISO 时间，换算成 Unix 秒：

  ```bash
  node -e "console.log(Math.floor(Date.parse(process.argv[1]) / 1000))" "2026-12-28T06:22:36.000Z"
  ```

  与 `docs/market/index.json` 中的 `publishTimestamp` 不一致时，用后续提交修正并 push `main`：

  ```bash
  # 只改 docs/market/index.json 的 publishTimestamp
  git commit -m "docs: set the X.Y.Z publish time in the plugin index"
  git push origin main
  npm run check:release
  ```

- 确认 GitHub Release 说明就是该版本段原文（`node tools/check-release.mjs --notes`）。
- 在 DSH 里从市场/新版本号实际安装一次（或 `npm pack dsh-daily-journal@X.Y.Z` 解包核对文件清单），确认插件面板与设置页正常。

## 回滚、撤回与补发

原则：**已发布的内容不可变，修正靠新版本表达。**

- **npm 版本有缺陷**：不要 `npm unpublish`、不要试图重发同版本号；修复后按 SemVer 发新的 PATCH（紧急修复）并在 `CHANGELOG.md` 写明「X.Y.Z 的补发/修复」。用户升级到新版本即可；必要时先温和提示：
  `npm deprecate dsh-daily-journal@X.Y.Z "原因与建议升级到的版本"`（只是给该版本打弃用提示，不删除包）。
- **yanked / 撤回的版本**：不重发、不复用该版本号。已标弃用的版本保持存在，下一个版本号继续递增。**0.6.4 就是先例**：0.6.3 已发布到 npm 且不可覆盖，因此没有重发 0.6.3，而是发布 0.6.4 扩展 peer 范围（见 `CHANGELOG.md` 的 0.6.4 段）。
- **GitHub Release 说明有误**：只编辑 Release 文本，不移除重建 tag：

  ```bash
  node tools/check-release.mjs --notes > /tmp/dsh-daily-journal-vX.Y.Z-notes.md
  gh release edit vX.Y.Z --notes-file /tmp/dsh-daily-journal-vX.Y.Z-notes.md
  rm -f /tmp/dsh-daily-journal-vX.Y.Z-notes.md
  ```

  已发布 tag 不移动、不删除；`git push --force --tags` 一律禁止。
- **`release.yml` 校验失败、没有创建 Release**：看失败日志定位缺哪一项（版本不一致 / 轻量 tag / 市场索引缺条目 / tag 名不对）。此时 **npm 尚未发布、Release 尚未存在**，唯一允许修正 tag 的情形：在 `main` 修正并合入后，删除这个从未发布的远端 tag 再重新打 annotated tag：

  ```bash
  git push origin :refs/tags/vX.Y.Z     # 仅限：从未发布 npm、从未创建 Release
  # 在修正后的提交上重新 git tag -a vX.Y.Z -m "..." ；git push origin vX.Y.Z
  ```

  一旦 npm 上已有该版本或 GitHub Release 已存在，tag 与版本号都不可再动，只能发下一个补丁版本。
- **`main` 上出现坏提交**：用 `git revert <sha>` 产生新提交回滚，不 force-push `main`；已发布版本的行为回滚走新 PATCH。
- **补发流程**：按上文完整走一遍新版本（三处同步 → 检查 → tag → Release → npm publish → 核验），在 `CHANGELOG.md` 里引用被替代的版本和原因。

## 历史与现状（只读不改）

以下事实来自仓库历史，供对照，**不要修改或补建**：

- 共有 22 个 tag（`v0.2.0` … `v0.6.4`），**没有任何 GitHub Release**。
- **0.6.2 从未单独打 tag**：`git tag -l v0.6.2` 为空，`CHANGELOG.md` 里有 `## 0.6.2 — 2026-12-24` 段（呈现层收尾，仅内部变更），但当时跳过了 tag；不要事后补打。
- **`v0.6.3` 是 annotated tag，指向提交 `33c5a8f`**（`git rev-list -n 1 v0.6.3`，tagger 时间 2026-12-24 18:07:18 +0800），而不是之后的文档提交。
- **标签类型混杂**：`v0.3.1`、`v0.3.2`、`v0.3.3`、`v0.3.4`、`v0.3.5`、`v0.4.0`、`v0.4.1`、`v0.4.2`、`v0.4.4` 共 9 个是轻量标签；其余 13 个（`v0.2.0`、`v0.3.0`、`v0.4.3`、`v0.4.5`、`v0.5.0`–`v0.5.4`、`v0.6.0`、`v0.6.1`、`v0.6.3`、`v0.6.4`）是附注标签。新规范（一律 annotated + 推送后自动创建 Release）只约束今后的 tag。
- `v0.6.4` 指向 `26d96ce`；`docs/market/index.json` 的 0.6.4 条目与 `publishTimestamp` 是在之后的文档提交 `b1425a0` 写入的。历史发布中 `publishTimestamp` 也存在先估算、发布后修正的做法（0.5.4）。
- 这些历史 tag 用新门禁检查可能不通过（缺市场索引版本、轻量标签等），属于已知情况；不重打、不移动、不删除。
