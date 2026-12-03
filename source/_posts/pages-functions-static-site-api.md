---
title: 用 Pages Functions 给静态站加个 API：我在跑的两个，和一个别踩的部署坑
cover: /img/cover-2.jpg
description: "《这台机器》最后一条伏笔是「用 Cloudflare Workers 做点小工具」。做是做了，但没用 Workers，用的是 Pages Functions——它跟站点同一个项目、同一次部署，不需要单独管一套 Worker。这篇写清楚我实际在跑的两个 Functions：域名 301 中间件、朋友圈接口分发，以及 Direct Upload 项目里最容易踩的部署坑。"
keywords: Cloudflare Pages Functions, Workers, _middleware.js, 301, 静态站 API, Direct Upload, Pages Function 路由
categories:
  - 技术
tags:
  - Cloudflare
  - Pages Functions
  - 部署
  - API
abbrlink: 3f7c2db5
date: 2026-12-04 03:20:00
updated: 2026-12-04 03:20:00
main_color: '#f6821f'
---

《这台机器》文末最后一条是「试试用 Cloudflare Workers 做点小工具」。做了，但最后没用 Workers，用的是 **Pages Functions**——同一个 Pages 项目里的 `functions/` 目录，跟静态文件一起部署，不用单独建 Worker、不用单独配路由。

对一个 Hexo 静态站，Pages Functions 能干的事其实很聚焦：**在静态文件之外，加一层请求时的逻辑**。我在跑的有两个：

1. `functions/_middleware.js`：域名 301、no-transform、404 纠正、响应压缩；
2. `functions/api/fcircle/[[path]].js`：把构建期生成的 JSON 伪装成朋友圈后端接口。

这篇把两者的实现思路和那个最坑的部署问题写清楚。

## 一、Functions 不是 Worker，但写起来一样

Pages Functions 的文件路由规则：

```
functions/_middleware.js              → 所有请求都过
functions/api/fcircle/[[path]].js     → /api/fcircle/* 任意子路径
functions/api/hello.js                → /api/hello
```

每个文件导出 `onRequest(context)`，返回标准 `Response`。`context.next()` 继续走静态文件，`context.env.ASSETS.fetch()` 读项目里的静态资源。

跟我之前用 Workers 最大的区别是：**没有 `wrangler.toml`、没有单独部署、没有额外域名**。它属于这个项目，跟着每次 `wrangler pages deploy` 一起上传。

## 二、第一个 Function：_middleware.js 干的四件事

### 2.1 pages.dev → 自有域名 301

```js
const LEGACY_HOST = 'exia-blog.pages.dev';
const CANONICAL_ORIGIN = 'https://exia.dpdns.org';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.hostname !== LEGACY_HOST) {
    // 正常流量：继续往下走
    return await handleNormal(context, url);
  }
  const status = ['GET','HEAD'].includes(context.request.method) ? 301 : 308;
  return Response.redirect(CANONICAL_ORIGIN + url.pathname + url.search, status);
}
```

**必须精确匹配 host**。用 `endsWith('.pages.dev')` 会把预览部署（`<hash>.exia-blog.pages.dev`）也一起跳走，以后就没法看新版效果了。

为什么不用 `_redirects`？因为 Cloudflare Pages 的 `_redirects` **只支持路径匹配，不支持 domain-level 重定向**——写了域名会静默失效，部署成功、零警告。这件事我单独写过一篇。

还有个 Hexo 特有的坑：`_redirects` 这种 `_` 开头的文件 **Hexo 根本不会复制进 `public/`**，所以就算它支持域名跳转，在这站上也用不了。

### 2.2 合并文章后的旧链接

文章合并会留下失效的 abbrlink。我在 middleware 里加了一张精确匹配表：

```js
const MOVED_POSTS = {
  '/posts/e5a71b3c/': '/posts/9ac7ee97/',
  '/posts/e5a71b3c': '/posts/9ac7ee97/',
};
```

含尾斜杠和不含尾斜杠两个变体。实测两个都 301 到新文。

**只做精确匹配，不做前缀匹配**——避免误伤正常的 `/posts/*` 页面。

### 2.3 no-transform 和真 404

CF 会往 HTML 里注入 `static.cloudflareinsights.com/beacon.min.js`。国内这个域名会挂起，`DOMContentLoaded` 永不触发，主题的所有初始化全不执行。响应带 `no-transform` 时 CF 不改写响应体，注入就消失了。

另外 `/404` 和 `/404.html` 是真实存在的静态文件，Pages 会按 200 返回。软 404 会被搜索引擎正常收录，且 `max-age=0` 会进边缘缓存。middleware 把这两条路径的响应统一改成 **404 + no-store**。

### 2.4 压缩和剥条件头

`no-transform` 同时会禁掉 CF 的自动压缩，HTML 变成明文直传。middleware 自己对文本响应做 gzip：先看 body 魔数判断上游是否已压缩，避免压两次。

还有一个隐蔽问题：我们改写了 body 编码，源站的 `ETag` 就不代表最终字节了。带着条件请求头回源，静态服务会返回 304，CF 边缘继续用旧缓存的脏正文——表现是「改了代码，线上一直不生效」。所以 `fetchStatic()` 会先剥掉 `if-none-match` 和 `if-modified-since`。

## 三、第二个 Function：把静态 JSON 变成接口

朋友圈页用的是主题自带的 Vue 组件，它请求的是一套固定 API：

```
GET /api/fcircle/all?rule=created&start=&end=
GET /api/fcircle/randompost
GET /api/fcircle/post?num=&link=
GET /api/fcircle/friend
GET /api/fcircle/version
```

官方演示后端 `friends.anheyu.com` 已经解析到拦截页，自己跑一套 Rust + Python + MongoDB 对博客太重。所以：

- **构建期**：`scripts/generators/fcircle.js` 抓友链 RSS，生成 `/api/fcircle-data.json`；
- **运行时**：`functions/api/fcircle/[[path]].js` 把这份 JSON 按接口形状分发。

`[[path]]` 是 catch-all 路由，文件里的 `action` 就是从路径尾段取出来的：

```js
const action = url.pathname.replace(/^\/api\/fcircle\/?/, '').replace(/\/$/, '') || 'all';
switch (action) {
  case 'all': /* 按 created 或 updated 排序、分页 */ break;
  case 'randompost': /* 随机一条 */ break;
  // ...
}
```

### 3.1 缓存：浏览器不缓存，边缘缓存

```js
'Cache-Control': `public, max-age=0, s-maxage=300`
```

`max-age=0` 让浏览器每次刷新都回源校验——构建结果一更新，刷新就能拿到，不用等 5 分钟缓存过期。之前设成 `max-age=300` 时，改完数据刷新还是旧的，很容易被误判成「没修好」。

边缘 `s-maxage=300` 继续扛流量，实际回源几乎不发生。两个目标都满足。

### 3.2 数据缺失时返回空结构，不让前端白屏

```js
const data = (await loadData(context, origin)) || {
  statistical_data: { friends_num: 0, active_num: 0, error_num: 0, article_num: 0 },
  article_data: [], friend_data: [],
};
```

`context.env.ASSETS.fetch()` 读静态 JSON，失败时宁可给空结构——前端拿到空数组会渲染成「暂无动态」，拿到 500 会整个白屏。

### 3.3 CORS 和 OPTIONS

GET 响应带 `Access-Control-Allow-Origin: *`，并单独处理 `OPTIONS` 预检返回 204。友链页面跟接口同源，但保留 CORS 让其他站点也能调用。

## 四、那个最坑的部署问题

**Direct Upload 项目里，dashboard 拖拽上传不会编译 `functions/`。**

这个站是 `wrangler pages deploy` 直传的 Direct Upload 项目。如果你图省事在 Cloudflare dashboard 里把 `public/` 拖上去：

- 静态文件正常更新；
- `functions/` 目录被忽略；
- 域名 301 静默失效（pages.dev 不再跳自有域名）；
- `/api/fcircle/*` 全部 404。

**部署日志里不会出现任何警告。**

唯一可靠的部署命令：

```bash
npx wrangler pages deploy public \
  --project-name=exia-blog \
  --branch=main \
  --commit-dirty=true
```

输出里出现 `✨ Uploading Functions bundle` 才是 functions 真上传了的实证。没有这一行，就当它没部署。

还有两个连带限制：

- **Direct Upload 项目不能后接 Git 集成**，官方明确写了只能新建项目；
- **production branch 在面板里改不了**，要 `PATCH /accounts/{id}/pages/projects/{name}`。

## 五、什么时候该用 Functions，什么时候不该

| 需求 | 用 Functions？ |
|---|---|
| 域名 301、路径跳转 | ✅ 用了 |
| 给静态 JSON 套一层 API 形状 | ✅ 用了 |
| 响应头改写（no-transform、404 纠正） | ✅ 用了 |
| 评论、数据库、用户系统 | ❌ 交给 Waline / Vercel |
| 纯前端能算的（搜索、主色） | ❌ 别加运行时依赖 |

判断标准很简单：**这个逻辑必须「在请求时、在服务端」做吗？** 如果是，Functions 合适；如果只是「构建时能算好」，就写进 Hexo 的 generator；如果纯前端能算，就别放到服务端。

## 结论

《这台机器》最后那条伏笔填完了，形态从 Workers 变成了 Pages Functions——对静态站来说这是更合适的工具：同一个项目、同一次部署、零额外配置。

真要记住的只有一条：**Direct Upload 项目只能用 wrangler 部署，dashboard 拖拽会让所有 Functions 静默消失**。这一条值这篇文章的票价。
