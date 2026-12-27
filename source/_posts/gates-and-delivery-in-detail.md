---
title: '闸门和交付，具体到命令：11 道检查、1 次上传、1 次清缓存'
description: '「闸门全绿」到底绿了什么？把一次发布的真实执行序列摊开：源码级 1 道、产物级 10 道，每道扫多少个文件、多少条自检用例、断言什么，然后才是 wrangler pages deploy 和它之后的 workflow_run 清缓存。闸门保证产物自洽，交付保证线上等于产物，中间还隔着三件 CI 管不到的事。'
keywords: Hexo, CI 闸门, 交付, Cloudflare Pages, cache purge, 自检
categories:
  - 技术
tags:
  - Hexo
  - ci
  - Cloudflare
abbrlink: 41332246
date: 2026-12-28 00:10:00
main_color: '#2f5268'
---

"跑了闸门"这句话太笼统，笼统到出了事也没法复盘：到底是哪一道该拦没拦，还是闸门全对、交付那一步掉了链子。

把最近一次发布的完整执行序列摊开，从本地命令到 CI 工作流再到清缓存，具体到命令和数字。所有数字都是**发稿前那次完整运行**的实测，不是设计值；每加一篇，文章数、页面数和索引条数会相应 +1。

## 一、源码级：生成之前那 1 道

```bash
node tools/verify-post-links.mjs
```

它不依赖 `public/`，扫 `source/_posts/*.md` 的 front-matter 建 abbrlink 库，再查正文里所有 `/posts/<8位hex>/` 是否都在库里。剥掉代码块和行内代码，讨论判据时举的假链接不算真内链；`published: false` 的草稿不算有效目标。

实测输出：

```text
[post-links] 自检 7/7 通过
[post-links] 120 篇已发布文章内链全部有效（abbrlink 库 118 个）
```

120 对 118 的差额是 2 篇英文译稿——它们与中文原稿共用同一个 abbrlink。这道闸门放在 `npx hexo generate` 之前，是因为猜一个不存在的 hex 或留个占位符，在写稿当下就该发现，不必等构建完、CI 跑到最后一步才红；那次事故见《[写文章时留了两个假链接，产物闸门到 CI 才拦](https://hexnote.cv/posts/f2c6d80b/)》。

## 二、产物级：生成之后那 10 道

```bash
NODE_OPTIONS=--max-old-space-size=8192 node node_modules/hexo-cli/bin/hexo generate
for f in verify-asset-version.js verify-overview-stats.js verify-json-ld.js \
         verify-autolink.js verify-revisions.js verify-search-index.js \
         verify-bangumi-i18n.js verify-i18n-ui.js verify-dynamic-color.js \
         audit-links.mjs; do node "tools/$f"; done
```

CI 里环境变量 `NODE_OPTIONS` 不需要——`ubuntu-latest` 内存够，直接 `npx hexo generate`；本地加 8GB 堆上限是为了防 OOM。另外 CI 每次全新 checkout，`public/` 和 `db.json` 都不存在，所以 `hexo clean` 是空操作，直接省掉；本地不清就会串旧产物。

逐道实测：

| # | 闸门 | 扫什么 | 实测输出 | 自检用例 |
| --- | --- | --- | --- | --- |
| 1 | `verify-asset-version` | 400 个 HTML 里的 CSS/JS/图片/manifest 裸引用 | 无裸引用 | 9/9 |
| 2 | `verify-overview-stats` | 总纲页的构建期注入数字 | 120 篇 / 665 文件 / Hexo 8.1.2 / 主题 1.7.1 / Node 22 | 6/6 |
| 3 | `verify-json-ld` | 每篇文章的 BlogPosting + BreadcrumbList | 120 篇各 2 块，其余 280 页 0 块 | 12/12 |
| 4 | `verify-autolink` | 产物里的 `http://` 自动补链 | 0 条（AGESA 1.2.0.Ca 那种） | 扫描量断言 |
| 5 | `verify-revisions` | `revisions.yml` 字段、真实 SHA、文章「修订 N 次」 | 台账 11 条，10 篇一致 | 8/8 |
| 6 | `verify-search-index` | 两份 `search.xml` 条数与 content 截断 | 118 条 + 118 条，已截 260 字 | 9/9 |
| 7 | `verify-bangumi-i18n` | 英文番剧简介与首屏卡片、分页数据 | 423 条齐全 | 5/5 |
| 8 | `verify-i18n-ui` | 141 个英文页的可见中文 UI 与 GLOBAL_CONFIG | 无中文 UI（原稿内容除外） | 9/9 |
| 9 | `verify-dynamic-color` | 400 页主题色接线与种子来源 | 387 页有种子，首页指向 `/img/banner-v3.webp` | 8/8 |
| 10 | `audit-links` | 400 个页面的内部 href 与产物对应 | 全部有对应产物 | 6/6 |

九道带自检的闸门合计 **79 条正反例**。`tools/lib/gate.js` 里三件套的分工很死：

- `selftest(gate, cases)`：喂已知该命中的样本，命中才算判据活着；用例数组为空直接 `exit 1`（防止有人把用例删空让闸门重新变绿）。
- `scanAssert(gate, label, actual, expected)`：扫到的数量低于产物里数得出来的参照数就判死，参照数不用写死的常数。
- `seal(gate, ok, passMsg)`：只要本次进程里有一条自检失败过，就算业务判据 `ok` 为真也拒绝打印通过。

这三条是《[我给五道闸门加自检，第一次跑就红了](https://hexnote.cv/posts/2cf25e7a/)》之后补的。闸门最坏的形态不是报错，是**永远不报错**——扫了 0 个文件还打印"通过"，这个输出就没有信息量。

## 三、CI 怎么把上面两步接起来

`.github/workflows/deploy.yml` 的完整序列：

```yaml
concurrency:
  group: pages-deploy-${{ github.ref }}
  cancel-in-progress: true
```

1. `actions/checkout@v7` → `actions/setup-node@v7`（版本读 `.node-version`）
2. `actions/cache@v4` 缓存整个 `node_modules`，key 绑 `hashFiles('package-lock.json')`；命中时连 `npm ci` 的解压都省掉
3. `Verify source`：`node tools/verify-post-links.mjs`
4. `Build`：`npx hexo generate`
5. `Verify`：十道产物闸门串行，任一退出码非零即中止，**不会进 Publish**
6. `Publish`：`cloudflare/wrangler-action@v4`，`pages deploy public --project-name=exia-blog --branch=main`，权限只要 `contents: read` + `deployments: write`

`cancel-in-progress: true` 不是优化，是防覆盖：同分支连续 push 时，两次 Direct Upload 交错会把新旧两个 `public/` 混着上传到同一个项目里。

## 四、闸门管不到、交付必须补的三件事

`Publish` 成功只代表 `public/` 发出了去。下面三件都不在 `deploy.yml` 里，漏掉任何一件，用户看到的都不是刚刚那版产物。

### 1. 清缓存是独立工作流，不能塞进部署

`.github/workflows/cache-purge.yml` 由 `workflow_run` 触发：

```yaml
workflow_run:
  workflows: ['Deploy to Cloudflare Pages']
  types: [completed]
if: github.event_name == 'workflow_dispatch' || github.event.workflow_run.conclusion == 'success'
```

**顺序必须是先部署、再清。** 反过来清，边缘会把部署前的旧内容重新拉进去，按一年的 immutable 锁死。

**token 也必须分开。** 部署用的 `CLOUDFLARE_API_TOKEN` 实测没有 zone 权限（`check` 报错、purge 被跳过）；而一旦把它换成带 Cache Purge 的 token，Pages 部署权限又没了。所以 purge 用独立的 `CF_PURGE_TOKEN`（范围限 `hexnote.cv`，Cache Purge → Purge + Zone → Read）。工作流先跑 `node tools/cf-cache.mjs check` 探权限，失败把原始错误写进 `::error` annotation——运行日志要仓库权限才能下载，annotation 走 check-runs API 未认证也能读。清单来自 `tools/purge-targets.txt`，脚本按 30 个/批切分。

### 2. 旧资源要 410，且要等缓存先清掉

Direct Upload 不删旧 asset。删掉 `/js/pug.js` 或旧封面后，源站由 `functions/_middleware.js` 判 410 + `no-store`，但 middleware 跑在 zone 缓存之后：边缘 HIT 时整条函数根本不执行，旧副本继续返 200。

所以顺序是：**middleware 先部署 → 再 purge 对应前缀 → 410 才落地**。顺序反了会把旧副本重新锁回缓存，这事在《[删掉的页面还在返 200：加个 ?cb=1 就 404，问题在缓存键](https://hexnote.cv/posts/c289c0ac/)》里踩过四层。带 `?v=<hash>` 的引用能自动换键，裸路径做不到——见《[内容哈希四件套](https://hexnote.cv/posts/a3d7f2e1/)》。

### 3. 线上验真不在 CI 里

11 道闸门验的是 `public/`，不是 `hexnote.cv`。发布后自己跑这几条：

```bash
# 新文章页、sitemap、搜索索引是否收录
curl -s -o /dev/null -w '%{http_code}\n' https://hexnote.cv/posts/41332246/
curl -s https://hexnote.cv/sitemap.xml | grep -c '41332246'
curl -s https://hexnote.cv/search.xml | grep -c '41332246'

# 旧封面必须是 410，不能是 200
curl -s -o /dev/null -w '%{http_code}\n' https://hexnote.cv/img/cover-23.jpg

# HTML 边缘缓存头：public, max-age=0, no-transform, s-maxage=60
curl -sI https://hexnote.cv/ | grep -i 'cache-control\|cf-cache-status'
```

`no-cache` 会压过 `s-maxage` 导致 0 命中，`no-transform` 用来防 Cloudflare beacon 在国内把页面挂死；这两个头是《[_headers 写对了却没生效](https://hexnote.cv/posts/660efe18/)》那条线定下来的。

## 最后

把这次的链路压成一句话：

**源码 1 道挡占位符，产物 10 道挡"文件自洽"，`wrangler pages deploy` 把 `public/` 发出去，`workflow_run` 清掉固定 URL 的旧副本，最后用 curl 确认线上等于产物。**

闸门保证的是产物不自相矛盾，交付保证的是线上等于产物。这是两条独立链路，中间靠 `workflow_run`、独立 purge token 和三条 curl 接起来——缺哪一段，"闸门全绿"都只能说明本地那堆文件没打架。
