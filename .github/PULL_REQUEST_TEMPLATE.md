## 改动说明

<!-- 这个 PR 解决什么问题、怎么解决？关联 issue 用 "Closes #123"。发布相关请说明版本号。 -->

## 改动类型

- [ ] 修复缺陷（`fix`）
- [ ] 新功能（`feat`）
- [ ] 文档（`docs`）
- [ ] 重构 / 测试 / 构建 / CI（`refactor` / `test` / `build` / `ci`）
- [ ] 发布相关（`chore(release)`：版本号、CHANGELOG、市场索引、tag）

## 验证

<!-- 贴出你实际执行过的命令和真实结果；没跑过的不要勾。 -->

- [ ] `npm test` 全量通过（无 Chrome 时布局/热力图像素回归会打印 skip；非 macOS 可改用 `npm run test:ci`，它会跳过 macOS 专属的 `test/tmeet-qr.mjs`）
- [ ] `npm run test:ci`（CI 安全入口，与 `.github/workflows/ci.yml` 相同）通过
- [ ] `npm run check:release` 通过（改动版本号、CHANGELOG 或 `docs/market/index.json` 时必须）
- [ ] 手工验证（写明步骤与结果）：

```text
（粘贴关键输出，例如 "[ci] 28 passed, 0 failed, 1 skipped" 或 "all client assertions passed"）
```

## 检查清单

- [ ] 行为变更或 bug 修复已补测试（`test/`）；修 bug 先补能复现问题的回归断言
- [ ] 用户可见的变更已写入 `CHANGELOG.md`：未发版时放在 `## 未发布` 下，不要提前改已有版本的标题
- [ ] 文档（`README.md`、`docs/`、设置页文案、`locale/` 中英文）与行为一致
- [ ] 没有提交 `node_modules/`、个人数据库（`daily_report.db*`）、导出文件、真实 webhook 地址、Token、Cookie、授权链接或未脱敏的日报内容
- [ ] 没有提交个人机器的绝对路径、证书、私钥或 `.env`
- [ ] 提交信息符合 Conventional Commits（见 [CONTRIBUTING.md](CONTRIBUTING.md)）
- [ ] 没有移动、删除或复用已发布的版本号与 tag（见 [RELEASING.md](RELEASING.md)）；如需修正已发布版本，发新的补丁版本
- [ ] 没有改动 `test/preview/` 下只读 fixture 的预期（除非本次就是有意更新预期，并在说明中写明）
