# Changelog

记录仓库文档与工程配置的实质性变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，日期按 `Asia/Shanghai`。

---

## [2026-12-28] — 首页按钮修复、英文追番同步与交付新文

对应提交（时间按 `Asia/Shanghai`，括号为 GitHub Actions 显示的 UTC）：`d7c496d`（12-28 00:22 / 12-27 16:22Z）、`0ac5c79`（12-29 00:38 / 12-28 16:38Z）、`e7605b2`（12-29 00:44 / 12-28 16:44Z）、`d0b7d3b`（12-29 00:49 / 12-28 16:49Z）、`2fef461`（12-29 00:53 / 12-28 16:53Z）。

### Changed

- `themes/anzhiyu/layout/includes/top/top.pug`：删掉首页「更多推荐」上的 `onclick`（原行为是拦掉父级跳转、淡出今日推荐卡），点击改为冒泡到 `a#todayCard` 真进总纲页 `/posts/a7c3e91b/`；`_config.yml` i18n 映射同步把「更多推荐」改为「查看总纲」。
- `source/en/bangumis.json`：同步中文源 `source/_data/bangumis.json` 新增条目，修复 CI `verify-bangumi-i18n` 持续失败。
- `README.md` 版本更新表刷新最近 3 条；`d0b7d3b` 同步 README 版本表与 CHANGELOG 至 12-28 现状，并修正旧版「`CHANGELOG.md:19`」过时行号说法。

### Added

- 新文 `source/_posts/gates-and-delivery-in-detail.md`（abbrlink `41332246`）：把 11 道闸门、CI 六步与闸门管不到的交付三件写成可执行命令与实测数字。

### Verification

- 11 道闸门全绿；无头 Chrome 实点按钮验证跳转总纲页与中英文文案；线上关键 URL、旧资源 410、反代与旧域 301 全部正常。
- 首页守卫本地 `--check`：边缘与源站均 16 条文章链接、一致。`Cache Purge #52339929533` 的 `Verify home freshness` 曾失败；`d0b7d3b` 触发的 `Deploy #52340691793` 与 `Cache Purge #130`（`52340901757`）全部成功，`Verify home freshness` 通过，CI 红已消。

## [2026-12-27] — DEPLOY.md 下游同步与旧内容处置规则

对应提交：`6a8e07b`（`docs: 同步 DEPLOY.md 6 行旧版残留；新增旧内容处置规则`）。

### Changed

- `DEPLOY.md` 6 行旧版残留同步到现行状态：`21` / `78` / `91` 行的闸门数改为 11 道（1 源码 + 10 产物），`81` 行封面改为 `cover-32..40` 并补 `GONE_COVER` 410 说明，`145` / `146` 行验收命令换成 `cover-32` / `cover-32.og.jpg`。
- `README.md` 文档索引补 `OLD_CONTENT_POLICY.md`，版本更新说明刷新最近 3 条。

### Added

- 新增 `OLD_CONTENT_POLICY.md`：把本次旧内容处置规则固化为可执行文档——唯一判据「照着做会不会做错」、按对象分流矩阵（文档 / 文章 / URL / 静态资源）、三条禁止做法、下游同步 SOP、取证命令与本次执行记录。

### Verification

- 旧版特征词复扫 `*.md`：除 `CHANGELOG.md`、`OLD_CONTENT_POLICY.md`、`DEPLOY.md`、`README.md` 中说明旧域 301、对账与扫描规则的有意引用外，0 命中。

## [2026-12-26] — 新增 CHANGELOG 与版本更新说明

对应提交：`4ae2580`（`docs: 新增 CHANGELOG 记录 README 重写，补文档索引`）及本次提交；新增 `CHANGELOG.md`，README 文档索引同步。

- README 增加「版本更新说明」章节：以日期 + commit 标识版本（不打 semver tag），列出最近三条更新并链接到本文件。

## [2026-12-26] — README 全量重写

对应提交：`0464fdd`（`docs: 重写 README，同步当前站点、架构、闸门与 CI 现状`）；改动文件：`README.md`（103 增 / 180 删，153 行）。

### 背景

旧版 README 停留在换域与功能接入之前，多处与线上真实状态冲突：站点仍写 `exia-blog.pages.dev`、评论与统计标注「未接」、封面编号 `cover-23..31`、闸门写 7 道、功能开关表大半失效，且「已知取舍」小节重复出现两次。

### Changed

- **项目概览**：正式域统一为 `https://hexnote.cv`，标明 Hexo 8.1.2 + 安知鱼 1.7.1（vendor）、Direct Upload、Node 22、旧域由 `functions/_middleware.js` 301。
- **快速开始**：补齐 `npm ci` / `server` / `clean` / `build`、crc32 abbrlink 查重、英文稿 `lang: en`、站内链接校验、图片换名规则、`cover-32..40` 自动映射与最短闸门链。
- **目录结构**：覆盖 `scripts/events/` 7 个 exit 后处理、`scripts/generators|filters|helpers|lib`、`functions/_middleware.js`、`functions/api/` 四组同域反代、`tools/` 与 7 条工作流。
- **部署与 CI**：1 道源码闸门 + 10 道产物闸门；列出 7 条工作流用途与 3 个 Secrets 的权限分工（部署 token 无 zone 权限、purge token 独立）。
- **主题 vendor 与升级**：更新为当前主题内 5 处实改清单，替代旧版「改过两处」的说法。
- **文档索引**：汇总 `DEPLOY.md`、`CACHE_PURGE_TOKEN.md`、`REPORTS_KV_CHANGELOG.md`、`source/_data/revisions.yml`。

### Added

- **关键机制**章节：多语言（`{cache:false}`、`Query.sort()` 返回新 Query）、AOS + 动态主题色（`mainTone.enable` 必须为 `true`）、immutable 缓存与「先部署 middleware 再 purge」、Waline/Vercount 同域反代、探针固定顺序造成的冷启动偏差。
- 说明 Direct Upload 不清理旧资产、下架文章须同步 `UNPUBLISHED_PATHS`，以及 Direct Upload 与 Git 集成不能原地互改。

### Removed

- 过时的功能开关大表（含「需要补凭据才能开」「看过后没开的」）与 `AI 摘要 local 模式` 说明，实际配置以 `_config.anzhiyu.yml` 为准。
- 重复的「已知取舍」小节、「上线后要改的地方」模板提示、完整的 Git 集成迁移步骤（保留一句约束说明）。

### Verification

- README 内 5 个文档链接与 12 处路径引用逐条核对，无失效链接（仅保留 `<name>_en.yml` 占位与已删除的 `source/js/pug.js` 文字说明）。
- 提交 `0464fdd` 已推送到 `main`；本次仅文档变更，不触及构建产物与线上资源。

## [2026-12-25] — 探针冷启动偏差分析发布

对应提交：`0a890d8`；新增文章 `source/_posts/probe-order-cold-start-bias.md`（abbrlink `af9c8933`，封面 `cover-32`）。

- 用 12 月 197 行探针数据证明 `comment` 慢约九倍来自固定 `comment → article → site` 串行顺序下的 Vercel 冷启动，而非端点差异；11 道闸门全绿，探针脚本本身未改。
