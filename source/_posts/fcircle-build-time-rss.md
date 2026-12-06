---
title: 朋友圈页面官方后端挂了，我改成构建期抓 RSS
cover: /img/cover-1.jpg
description: 主题自带的朋友圈页依赖一个已经解析到拦截页的官方后端。不跑 MongoDB、不做定时任务，改成 Hexo 构建期抓友链 RSS，再由 Pages Functions 伪造成原接口形状。附 SPA 站点返回 200 text/html 的识别陷阱。
keywords: 朋友圈, hexo-circle-of-friends, RSS 抓取, Cloudflare Pages Functions, 安知鱼主题, 友链
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - Cloudflare
  - 部署
abbrlink: 7d2b84e1
date: 2026-12-04 01:20:00
updated: 2026-12-04 02:55:00
top_group_index: 6
main_color: '#4a6fa5'
---

安知鱼主题有个「朋友圈」页，把友链站点最近的更新聚合到一条时间线里。它依赖 `hexo-circle-of-friends` 后端，官方演示地址是 `friends.anheyu.com`。

我装完主题，页面一直在转圈。

## 上游没了，配置也没用

控制台里一条红：

```text
GET https://friends.anheyu.com/all?rule=created&start=0&end=6  net::ERR_NAME_NOT_RESOLVED
```

`dig` 一下，`friends.anheyu.com` 已经指到 `a07e349c61257159.qaxwzws.com`（`183.146.28.73`），一个域名停放的拦截页，`curl` 直接 `000`。不是我配错。

更坑的是，主题的 `friends/index.*.js` 里 `baseURL` 写死为 `https://friends.anheyu.com/`。而 `_config.anzhiyu.yml` 那个看起来该生效的 `friends_vue.apiurl`，只给首页「随机一条友链动态」用 —— 朋友圈页根本不读它。改配置改不动。

自建官方那套后端要常驻机器 + Python + Rust 组件 + MongoDB + 定时爬虫，为了一页友链动态养一套数据库，不值。而「友链最近发了什么」RSS 里本来就有。所以改成：构建期抓 RSS 生成一份 JSON，运行时用 Pages Functions 把它伪装成原接口的形状。前端不用动。

## 抓 feed：`res.ok` 完全不可信

判断「feed 抓成功没有」，直觉写法：

```js
const res = await fetch(url);
if (!res.ok) return null;
const xml = await res.text();
```

这段是错的。两种常见情况都会骗过它。

一是域名停放：站点挂了但主机还在，返回 `200 text/html`，`res.ok` 是 `true`，拿到一整页 HTML，解析出 0 条。

二是 SPA 的 history fallback，更隐蔽。Vue/React 静态站常配 `/* → /index.html`，于是请求 `/atom.xml` 服务器**不返 404**，而是把首页 HTML 给你，200，`content-type: text/html`。代码以为「这个站有 atom.xml」，解析 0 条，继续试下一个路径 —— 每个路径都 200，每个都解析失败。一次抓取从 1 个请求膨胀到 7 个，8 秒超时叠满，构建时间翻倍。本站的 `pages.cloudflare.com` 就是这样。

所以校验要看内容，不看状态码：

```js
async function tryFetch(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctl.signal, redirect: 'follow' });
    if (!res.ok) return null;
    const text = await res.text();
    // feed 根节点一定在最前面，读 2KB 就够判断
    if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 2000))) return null;
    return text;
  } catch { return null; } finally { clearTimeout(timer); }
}
```

`content-type` 同样不可信，不少静态站把 `.xml` 配成 `text/html` 或 `application/octet-stream`，靠它过滤会误杀真 feed。

加源之前先跑这个体检，比猜快得多：

```bash
SITE=https://example.com
for p in /atom.xml /rss2.xml /feed /feed/ /index.xml /rss.xml /feed.xml /atom /rss; do
  curl -sL -o /dev/null -w "$p %{http_code} %{content_type}\n" "$SITE$p"
done
curl -sL "$SITE/" | grep -oiE '<link[^>]*(alternate|rss|atom)[^>]*>'
```

判读规则记住一句：`200 + text/html` 等于「没有这个文件」，不是抓取代码坏了。

过了一遍候选源，阮一峰、张鑫旭、云风、xaoxuu、张洪 Heo、二丫讲梵、美团技术、少数派都能用；coolshell 挂了、diygod 404、廖雪峰 302 到首页、rsshub 403。`docs.anheyu.com` 是纯 VitePress 文档站，12 个路径全 404 且首页没有 feed 声明；`pages.cloudflare.com` 全是 SPA 兜底。这两个写进 `exclude`，只排除朋友圈，友链页照常显示。

抓feed 时每站最多取 4 篇。原来是 6 篇，结果一屏 8 张卡全是少数派，像专题页；改成 4 之后首屏能出现 5 个来源。常见路径全落空时，再读首页 `<link rel="alternate">` 捞一次，能救回一部分「看着像没 RSS」的站。

## 解析：三处不对齐

RSS 和 Atom 结构不同：条目一个 `<item>` 一个 `<entry>`，链接一个在文本里一个在 `href` 属性里，日期一个 `<pubDate>` 一个 `<published>/<updated>`。解析器同时吃两种，按 `<feed>` 根标签判断走哪套。

**feed 经常没有日期。** 美团技术团队的 `rss.xml` 里 `<item>` 只有 `title / link / guid / description`，4 篇日期全空，排序直接掉到末尾。路径里带日期就反推：

```js
const tries = [
  /\/(20\d{2})\/(\d{1,2})\/(\d{1,2})(?:[/?#]|$)/,    // /2026/11/26/xxx
  /\/(20\d{2})-(\d{1,2})-(\d{1,2})(?:[-_/.]|$)/,      // /2026-11-26-xxx
  /[?&](?:date|d|day)=(\d{4})-?(\d{1,2})-?(\d{1,2})/,  // ?date=2026-11-26
  /\/(20\d{2})(\d{2})(\d{2})\//,                      // /20261126/
];
```

年份要校验（2000–2100），否则 `/1999/...` 也会被认。日期还是推不出来时，构建日志显式喊出来 —— 否则这种问题只能靠肉眼在页面上发现。

**站内头像不能拼域名。** 友链头像常写 `/img/links/xxx.png`，任何通用「相对转绝对」都会把它拼到友链域名上，必然 404、卡片一片灰。判断得分开：

```js
function resolveAsset(src, base) {
  if (!src) return '';
  if (src.startsWith('/') || /^(?:https?:)?\/\//i.test(src)) return src;
  return new URL(src, base).href;   // 文章链接仍要绝对化
}
```

**favicon 大量假 200。** 不想手填头像就得自动捞：`xaoxuu`、`zhheo` 的 `/favicon.ico` 直接 404，eryajf、美团返回 `text/html` 状态 200，sspai 的 CDN 域名 000。改成先抓首页找 `<link rel="icon">`（优先 apple-touch / 192 / 512，跳过 svg），再退到 `/favicon.ico`，且必须校验 `content-type` 是 `image/*`。8 个源全部解析成功，yaml 里一个 avatar 都不用写。

## 把 JSON 伪装成原接口

前端是压缩过的 Vue 产物，改不了，那就让后端形状对得上。原后端五个端点：`/all?rule=created&start=0&end=6`、`/randompost`、`/post?link=&num=`、`/friend`、`/version`。一个动态路由全接住：

```js
// functions/api/fcircle/[[path]].js
const data = await loadData(context, url.origin);  // 读 /api/fcircle-data.json
const action = url.pathname.replace(/^\/api\/fcircle\/?/, '') || 'all';

switch (action) {
  case 'all':       /* 按 rule 排序，slice(start, end+1) —— end 是闭区间 */ break;
  case 'randompost':/* 返回单条对象，带 rule:'feed' 和 createdAt */ break;
  case 'post':      /* 按 link 前缀过滤 */ break;
  case 'friend':    return json(data.friend_data);
  case 'version':   return json({ version: 'static-1.0' }, 200, 3600);
  default:          return json({ message: `unknown action: ${action}` }, 404, 0);
}
```

几个形状细节都是对着前端请求调出来的：`OPTIONS` 单独回 204 带 CORS 头，`/post` 匹配不到返回 `{message:'not found'}` 而不是 404。**数据文件缺失时返回空结构而不是 500** —— 前端拿到空数组只是显示「暂无动态」，拿到 500 会走 catch 分支白屏。

前端本地副本 `source/js/friends/index.js` 里只改一行：

```js
const az = "/api/fcircle/";
```

结尾斜杠不能少。`random_friends_post.js` 是 `apiurl + "randompost"` 字符串拼接，少了就是 `/api/fcirclerandompost`，404。而且 `_config.anzhiyu.yml` 的 `friends_vue.apiurl` 也得指到同一个地址 —— 它管首页那块随机动态，不管朋友圈页。

## 缓存三层，每层都得调

构建期 `.fcircle-cache.json` 缓存 30 分钟，本地反复 `hexo generate` 不重复抓十来个站（已 gitignore，CI 干净 checkout 一定重抓）。接口响应：

```js
'Cache-Control': 'public, max-age=0, s-maxage=300'
```

浏览器 `max-age=0` 是踩过才加的。最开始两个都写 300，改完数据刷新页面还是旧的，很容易被当成「没修好」，其实是浏览器缓存在骗人。边缘 `s-maxage=300` 扛流量，回源几乎不发生。

另外 `source/css/custom.css` 改动必须 `hexo clean` —— 它在 `<link>` 里是独立文件，但 `hexo generate` 不重编。

## 结果

写稿时（2026-12-05）这一页完全跑在静态链路上，11 个订阅源按域名去重后 9 个活跃站、35 条时间线，失败 0。2026-12-06 21:20 复核线上仍是 9 活跃站 / 35 条 / 失败 0 —— 这一组恰好没变，但它不是 token，下次会变。本地和线上实测：卡片正常、接口 200、JS 报错 0、骨架屏按时关闭。成本是构建时间多 3~5 秒，加上 392 行 generator 和 140 行 Function。没有数据库、没有常驻进程、没有定时任务 —— 别人更新博客，最多等下一次构建。

一句话教训：这类「抓别人站点」的功能，90% 的坑不在解析器，在于**你以为拿到的是 XML，其实是别人的首页 HTML**。状态码、content-type、favicon 的 200 全都会骗你，只有 body 开头那几个字节不会。
