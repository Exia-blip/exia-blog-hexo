---
title: 零成本博客架构：Hexo + GitHub + Cloudflare Pages
cover: /img/cover-2.jpg
description: 一台博客的完整链路拆解：源码、构建、分发、评论、数据五层，每层为什么这么选、免费额度在哪、边界在哪。总成本 0 元，附带可以直接照抄的缓存分层和 CI 闸门。
keywords: 博客架构, Hexo, Cloudflare Pages, 免费部署, 静态站点, CI/CD, Waline
categories:
  - 技术
tags:
  - Hexo
  - Cloudflare
  - 架构
abbrlink: c94f0a62
date: 2026-12-04 01:30:00
updated: 2026-12-04 01:30:00
top_group_index: 5
main_color: '#2f6b78'
---

这套站一分钱不花：没有服务器、没有对象存储、没有数据库实例、没有 CDN 账单。但它不是「随便找个免费托管传上去」——真正让它跑得像个正经站点的是几处结构上的取舍。

这篇把整条链路拆开讲清楚，方便直接照抄。

## 全景

```text
源码（Markdown + 主题）
  ↓ git push
GitHub 仓库 ──→ GitHub Actions（构建）
                    ↓ npx hexo generate
                 public/（纯静态产物 + _headers + functions/）
                    ↓ wrangler pages deploy
              Cloudflare Pages（全球边缘）
                    ↓
     ┌──────────────┼──────────────┐
   静态页面        评论接口        定时任务
  （边缘缓存）   Waline on Vercel    Actions cron
                    ↓
              Neon Postgres（免费层）
```

五层，每一层都可以单独替换。

| 层 | 选型 | 免费额度 | 为什么不是别的 |
|---|---|---|---|
| 源码 | GitHub 私有/公开仓库 | 无限私有库 | 顺手当备份和版本历史 |
| 构建 | GitHub Actions | 公开库无限，私有 2000 min/月 | 一次构建 90 秒，2000 分钟够跑一千多次 |
| 分发 | Cloudflare Pages | 无限请求、无限带宽、500 次构建/月 | 带宽不计量是核心优势 |
| 评论 | Waline（Vercel + Neon） | Vercel 免费层 + Neon 0.5GB | 自带管理后台，不需要自己写 |
| 定时 | Actions `schedule` | 含在上面 | 追番数据、评论保活都靠它 |

## 为什么不选别的托管

**GitHub Pages**：可以，但只有 `github.io` 一个域名，自定义域要走 CNAME，且没有边缘函数 —— 后面想加个中间件做重定向就没地方放。另外它对大文件仓库不太友好，`public/` 里几百 MB 图片会拖慢 clone。

**Vercel**：构建和函数都很好用，但免费层的**带宽**是按量计费的（100GB/月），一个被转载的图片页就可能打穿。评论服务放 Vercel 没问题（请求量小），主站不放。

**Netlify**：免费层带宽 100GB/月，同样的问题。

**Cloudflare Pages**：静态请求和带宽都不计量，超了也不扣钱，只限制每月 500 次构建。对一个博客来说这个额度等于无限。

> 这里有个反直觉的结论：**图片不该本地化到 Pages**。我做过 A/B：把几个第三方库（字体、图标、播放器）从 CDN 换成本地托管，FCP 从 1700ms 涨到 2216ms —— 因为 Pages 的边缘节点在国内的连通性不如某些国内 CDN。静态站「能本地化就本地化」这条经验，在跨境场景下是反的。

## 构建期做，还是运行期做

这是整套架构里最重要的一条分界线。

**能搬到构建期的，一律搬到构建期。** 静态产物的边际成本是 0，运行时的每一次请求都要考虑冷启动、超时、限流、费用。

这套站上三个「本该是运行时」的东西，全都挪到了构建期：

| 功能 | 常规做法 | 这里的做法 |
|---|---|---|
| 朋友圈（友链更新） | 后端定时爬 + 数据库 | `hexo generate` 时抓 RSS，产出 JSON |
| 追番列表 | 页面加载时调 B 站 API | 每周一次 Actions 抓取，提交快照 |
| 站点统计 | 第三方 JS 实时上报 | 保留第三方，但只做展示，不影响内容 |

追番那个尤其典型：B 站接口有风控，页面每次加载都请求，轻则慢重则封。改成每周抓一次、结果提交进仓库，只有数据变了才触发部署 —— 页面变成纯静态，加载 0 延迟。

```yaml
# .github/workflows/bangumi.yml（节选）
- name: Fetch bangumi data
  run: npx hexo bangumi -u

- name: Commit and deploy if changed
  run: |
    if [ -z "$(git status --porcelain -- source/_data/bangumis.json)" ]; then
      echo "追番数据无变化，跳过提交"
      exit 0
    fi
    git add source/_data/bangumis.json
    git commit -m "chore(bangumi): 自动更新追番数据"
    git push
    gh workflow run deploy.yml --ref main
```

注意最后一行：`GITHUB_TOKEN` 触发的 push **不会**连带触发其他 workflow（防递归），所以必须显式调一次部署。这个坑不写出来，别人抄过去会发现「数据更新了但站点没变」。

## 缓存分三层

静态站最容易犯的错是「所有东西一个 Cache-Control」。这里按内容变化频率分三层：

| 资源 | 头 | 理由 |
|---|---|---|
| HTML | `no-cache, no-transform, s-maxage=60` | 内容天天变；`s-maxage=60` 让边缘扛住突发，`no-transform` 防 Cloudflare 往页面注脚本 |
| CSS / JS | `public, max-age=31536000, immutable` | 引用带 `?v=<内容哈希>`，内容变了 URL 就变 |
| 图片 / 字体 | `public, max-age=31536000, immutable` | 同上，但**换图必须换文件名** |

CSS/JS 的一年版缓存能成立，前提是构建时给引用打上内容哈希：

```text
<link rel="stylesheet" href="/css/index.css?v=8f3a1c2d">
```

这个改写必须在 `hexo.on('exit')` 里做，不能挂在 `after_generate` —— 那个阶段路由文件还在异步落盘，你改完会被后续写入覆盖，日志报成功、产物没变。

配套还有两件事，缺一不可：

1. `_headers` 里给 `/css/*`、`/js/*` 写一年 immutable
2. CI 里加一道闸门，检查所有 HTML 里的 CSS/JS 引用都带了 `?v=`：

```yaml
- name: Verify asset versioning
  run: node tools/verify-asset-version.js
```

漏一个引用，用户就会在一年里看不到新样式，而且刷新、清缓存、换网络都没用 —— 这种 bug 排查成本极高，不如在构建时直接拦下来。

**图片是例外**：它们也走一年缓存，但没有哈希，所以**改图必须换文件名**。我页脚的状态徽标、相册照片都遵守这条，同路径覆盖等于没改。

## 三条硬边界

这些是平台限制，不是配置问题，撞上了只能换方案：

**1. `_redirects` 不支持域级重定向。** 想把 `xxx.pages.dev` 301 到自有域名，只能写 Pages Functions 中间件（或账号级的 Bulk Redirects）。写了带 host 的规则不会报错，只是永远不匹配。详见《pages.dev 跳自有域名，为什么 _redirects 不管用》。

**2. Direct Upload 和 Git 集成不能同时用。** 这是官方明写的：一个 Pages 项目要么走 Git 集成（push 触发构建），要么走 Direct Upload（本地 `wrangler pages deploy`），二选一。我选 Direct Upload + 自己的 Actions，因为要控制构建环境和插入校验步骤；代价是仓库里的 CI 和本地直传会打架 —— 直传之后如果 CI 用旧 commit 又部署一次，产物会被静默回滚。判断线上异常时，先确认「生产部署对应哪个 commit」，再怀疑配置。

**3. Cloudflare 的 ToS 明确禁止优选 IP。** 2.2.1(b) 那条。网上大量「Cloudflare 优选 IP 提速」的教程，实测对国内家宽提升有限，而且违反条款。正经做法是把国内访问重的资源放国内 CDN。

## 成本

| 项 | 用量 | 费用 |
|---|---|---|
| GitHub 仓库 + Actions | 每天几次构建 | ¥0 |
| Cloudflare Pages | 无限请求/带宽 | ¥0 |
| 域名 | `*.dpdns.org` 二级域 | ¥0 |
| Waline（Vercel + Neon） | 日请求几百 | ¥0 |
| 图片存储 | 仓库内 3.4MB | ¥0 |

唯一的隐性成本是**构建时间**：抓 RSS 多 3~5 秒（有缓存时是 0），全量 generate 不到 1 秒，CI 端到端 1 分半。这个量级完全不需要优化。

## 照抄清单

1. `hexo init` + 装主题，`_config.yml` 的 `url` 必须写最终域名（canonical / sitemap 全靠它）
2. 固定链接用 `posts/:abbrlink/`，标题改了 URL 不变 —— CDN 缓存和友链都不会断
3. 仓库根目录放 `.node-version`，CI 和本地版本对齐
4. GitHub 建仓库，Pages 项目选 Direct Upload（或 Git 集成，见上面第 2 条边界）
5. 写 `_headers`：HTML 一层、assets 一层、图片一层
6. 加 `?v=<哈希>` 改写 + CI 校验闸门
7. 评论用 Waline，`serverURL` 填自己的 Vercel 域名，加一个 7 分钟一次的保活 cron（防 Neon 冷启动）
8. 想跳域名就写 `functions/_middleware.js`，精确匹配 host
9. 任何「页面加载时要请求外部 API」的功能，先想能不能搬到构建期
10. 上线后第一件事：`curl -I` 检查三层缓存头是否按预期返回

## 小结

零成本的不是「白嫖」，是**把运行时要花的钱和时间，换成构建时的一次性开销**。

一旦接受这个前提，很多设计就自然了：数据抓取挪到构建期、接口用静态 JSON 伪装、缓存靠内容哈希而不是失效通知、CI 里加校验而不是上线后排查。

从搭起来到现在，宕机 0 次（评论服务冷启动不算），账单 0 元。
