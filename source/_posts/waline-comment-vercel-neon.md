---
title: 给博客接评论系统：Waline 3.8 跑在 Vercel + Neon 上，我踩过的四个坑
cover: /img/cover-2.jpg
description: "《这台机器》文末写过「给博客接一个评论系统」。填坑的时候才知道，静态站接评论真正要解决的不是前端挂哪个组件，而是评论存在哪、冷启动怎么熬、以及 pjax 切页后实例怎么销毁。这台站最后选了 Waline 3.8 + Vercel + Neon 免费层，月成本 0。"
keywords: Waline, Vercel, Neon, Hexo 评论, 安知鱼评论, 静态博客评论, serverURL, pjax
categories:
  - 站点
tags:
  - Hexo
  - 安知鱼
  - 部署
  - 前端
abbrlink: 2d41b8e6
date: 2026-12-04 02:40:00
updated: 2026-12-04 02:40:00
main_color: '#43a6c6'
---

《这台机器值得记录的几个配置》结尾列了三条「接下来想试的」，第一条就是**给博客接一个评论系统**。这条现在填上了，方案是 Waline 3.8，服务端在 Vercel，数据在 Neon Postgres 免费层。

先说结论：**静态站接评论，前端挂哪个组件是五分钟的事，真正要花时间的是另外四件——数据放哪、冷启动怎么熬、pjax 切页怎么销毁实例、以及国内怎么把客户端资源拉到本地。**

## 一、为什么不是 Giscus / Twikoo / Valine

选型时把四个都过了一遍：

| 方案 | 数据存哪 | 劝退点 |
|---|---|---|
| Giscus | GitHub Discussions | 评论必须登录 GitHub，普通读者留言门槛太高；且评论不属于自己的库 |
| Twikoo | MongoDB 云 / 自建 | 要养一个数据库，免费额度一变就得迁 |
| Valine | LeanCloud | 项目基本停更，国内绑定域名要备案 |
| **Waline** | **任何支持 Postgres/MySQL/MongoDB 的地方** | 服务端要自己部署一次（一次性成本） |

我支付得起「一次性部署」，不想付「长期养库」。Waline 自带管理后台、支持匿名昵称+邮箱、也支持 Markdown 和图片上传——对一个技术博客够了。

数据放 Neon 的免费层（0.5GB），Vercel 跑服务端函数，两家都有免费额度。**这两个选择决定了后面两个坑。**

## 二、坑 1：serverURL 不能直连 Vercel 域名——境内解析已被污染

最初按官方文档配的是直连（**下面这段现在不要照抄**）：

```yaml
# _config.anzhiyu.yml —— 2026-12-02 的写法
waline:
  serverURL: https://exia-waline.vercel.app
  pageview: true
  imageUploader: true
```

`serverURL` 指向 Vercel 项目域名，不是博客域名。前端只是个调 API 的壳，评论体、阅读量、管理端全在这台 Vercel 服务上。**这层判断没错，错的是让浏览器直接去连它。**

2026-12-13 全站巡检时实测四家 DNS 对这个域名的应答：

| DNS | 返回的 A 记录 | 归属 |
|---|---|---|
| 本地 10.10.10.248 | `31.13.94.41` | Facebook 段 |
| 223.5.5.5 | `31.13.96.194` | Facebook 段 |
| 119.29.29.29 | `174.36.228.136` | Twitter 段 |
| 8.8.8.8 | `31.13.94.10` | Facebook 段 |
| 1.1.1.1 | `128.242.240.253` | Twitter 段 |

IPv6 全部落在 `2a03:2880:…:face:b00c::/96`——`face:b00c` 是 Facebook 的标志性段。`*.vercel.app` 在国内被整体污染，浏览器直连一律失败。

这个故障的样子极隐蔽：不报错、不影响首屏，只有评论区静默空白。站点上线十天，直到这次巡检才发现。

正解是让**服务端**去连，浏览器只连自己的域名。Cloudflare 的出口在境外，不受这条污染影响：

```js
// functions/api/waline/[[path]].js
const UPSTREAM = 'https://exia-waline.vercel.app';
const rest = url.pathname.replace(/^\/api\/waline/, '') || '/';
const upstream = await fetch(UPSTREAM + rest + url.search, init);
```

`serverURL` 换成同域：

```yaml
waline:
  serverURL: https://exia.dpdns.org/api/waline
```

前端请求 `{serverURL}/api/comment` 就变成 `/api/waline/api/comment`，函数剥掉 `/api/waline` 前缀转给上游。同域还省掉两件事：CSP 不用再放行外部域名，也不产生跨域预检。

验证是 `curl 'https://exia.dpdns.org/api/waline/api/comment?path=%2F&page=1&pageSize=5'` 返回 `{"errno":0,...}`，响应头带 `Cache-Control: no-store` 和 `cf-cache-status: BYPASS`。

这带来一个必须提前想清楚的后果：**博客本身在 Cloudflare Pages，评论却在 Vercel**。两边是两套独立的可用性。我在架构文里专门算过账：Vercel 免费层带宽 100GB/月，评论服务请求量小，不会被打穿；主站放 Pages 才是对的。

## 三、坑 2：Neon 免费层会 scale to zero，第一个访客要等 3~4 秒

Neon 的 compute 在闲置后会缩容到 0。此时第一个请求要先唤醒数据库，Vercel 函数本身也可能被回收，两者叠加首请求 **3~4 秒**——对一个只读评论列表的场景，这已经足够让人以为「评论加载失败」。

解法是一个 7 分钟一次的保活 cron：

```yaml
# .github/workflows/keepalive.yml
on:
  schedule:
    - cron: '*/7 * * * *'
jobs:
  ping:
    steps:
      - run: |
          code=$(curl -sS -m 25 -o /tmp/r.json -w '%{http_code} %{time_total}' \
            "$WALINE/api/comment?path=/&type=count")
          case "$code" in 200*) exit 0 ;; esac
```

它同时做两件事：让 Vercel 函数保持温热，和唤醒 Neon 的 compute。脚本跑两次、间隔 5 秒，避免一次网络抖动就误报。

**注意**：GitHub Actions 的 schedule 在仓库闲置一段时间后会被延迟执行，所以保活不能当作 SLA，只能当作「大多数时候够用」。真要稳定就得付费层，这个账我算过——目前不值。

## 四、坑 3：pjax 切页后必须销毁旧实例

安知鱼开了 pjax（页面切换不刷新 DOM）。Waline 的实例绑定在 `#waline-wrap` 上，如果每次切页只初始化不销毁，就会出现：

- 同一篇文章的评论区挂了两份实例；
- 阅读量重复计数；
- 控制台报重复 DOM id。

主题的 waline 模板已经处理了这一点，关键是这段：

```js
const waline = Fn({
  el: '#waline-wrap',
  // 同域反代，不要写 https://exia-waline.vercel.app（境内解析被污染）
  serverURL: 'https://exia.dpdns.org/api/waline',
  pageview: true,
  dark: 'html[data-theme="dark"]',
  path: window.location.pathname,
  imageUploader: true,
})
anzhiyu.addGlobalFn('pjax', () => waline.destroy(), 'destroyWaline')
```

`addGlobalFn('pjax', ...)` 把销毁函数注册进全局，`pjax:send` 时统一执行。自己改主题的 Waline 模板时，**这段不能丢**。

还有个连带配置：`lazyload: false`。文档说 lazyload 为 true 时评论数会失效——它把评论组件延迟到滚动进视口才加载，而首页/文章头部的计数徽标要的是页面加载时就拿到的数字。两者不可兼得，我选了计数。

## 五、坑 4：客户端资源本地化，否则国内等 cbd

主题的 `asset` 配置里，Waline 三件套全部指向本地：

```yaml
asset:
  waline_js: /js/waline.js
  waline_css: /css/waline.css
  waline_meta_css: /css/waline-meta.css
```

客户端是 `@waline/client 3.8.0`（176KB 的 `waline.js`）。默认从 cdn.cbd.int 拉，国内经常卡在 DNS 或 TLS 握手，评论区就一直转圈。放本地之后跟站点其他 JS 一起走 CF 边缘，加 `?v=<hash>` 带一年 immutable 缓存（四个配套机制见架构文，这里不重复）。

## 六、中控台「最新评论」的空态

评论接上之后，中控台那个「最新评论」卡片在**没有评论时**会出问题：主题给 `.console-card-group` 设了 `min-height:580px`，而容器 `#console` 的 `max-height:70%` 实测只有 **564px**——卡片比容器高 16px，下面还拖着一大片空白。

处理方式是让 waline 模板在列表为空时给容器挂 `.is-empty`，再由 `custom.css` 收口：

```css
.console-card-group.is-empty { min-height: 564px; }
.console-card-group.is-empty .card-content { flex-shrink: 0; }
```

**别给 `.card-content` 加 `display:flex`**——会把小标题和主标题挤成横向并排，文字直接叠在一起。只给 `flex-shrink:0` 就够。

## 七、现在这套的实际账单

| 项 | 成本 |
|---|---|
| Vercel 服务端函数 | 免费层，请求量远低于额度 |
| Neon Postgres 0.5GB | 免费层 |
| 保活 cron（GitHub Actions） | 公开仓库免费 |
| 客户端 JS/CSS | 本地，随站点 CF 边缘，0 额外 |
| **合计** | **¥0 / 月** |

代价是：评论服务的可用性不由我控制，Vercel 或 Neon 任一家抽风，评论区就会挂，而博客正文不受影响。这是我能接受的隔离边界——**评论是锦上添花，不是内容本身**。

## 结论

《这台机器》那条伏笔到此填完。回头看，接入本身没难度，四个坑全在「静态站 + 第三方服务」这个组合里：

1. `serverURL` 指向服务端，不是博客域名；
2. 免费数据库会休眠，得有保活；
3. pjax 站点必须注册销毁钩子；
4. 客户端资源本地化，否则国内首屏被第三方 CDN 拖死。

如果你也在静态站上接评论，先想清楚第 2 和第 3 条——那两条不解决，评论区在演示环境跑得很好，上线就会变成了「点了没反应」的玄学问题。
