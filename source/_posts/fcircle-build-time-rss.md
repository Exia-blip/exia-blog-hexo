---
title: 朋友圈页面官方后端挂了，我改成构建期抓 RSS
cover: /img/cover-1.jpg
description: 主题自带的朋友圈页依赖一个已经挂掉的官方后端。不跑 MongoDB、不做定时任务，改成 Hexo 构建期抓友链 RSS，再由 Pages Functions 伪造成原接口形状。附 SPA 站点返回 200 text/html 的识别陷阱。
keywords: 朋友圈, hexo-circle-of-friends, RSS 抓取, Cloudflare Pages Functions, 安知鱼主题, 友链
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - RSS
  - Cloudflare
abbrlink: 7d2b84e1
date: 2026-12-04 01:20:00
updated: 2026-12-04 01:20:00
top_group_index: 6
main_color: '#4a6fa5'
---

安知鱼主题有个「朋友圈」页：把友链站点最近的更新聚合到一页时间线里。它依赖 `hexo-circle-of-friends` 这套后端，官方给的演示地址是 `friends.anheyu.com`。

我装完主题，页面一直在转圈。

## 现象与定位

打开 `/fcircle/`，骨架在、数据没有，控制台一片红：

```text
GET https://friends.anheyu.com/all?rule=created&start=0&end=6  net::ERR_NAME_NOT_RESOLVED
```

`dig` 一下，`friends.anheyu.com` 已经不解析到原主机了，直接指到某个域名停放的拦截页。上游挂了，不是我配错。

再看主题的 `friends/index.*.js`（压缩过的 Vue 产物），`baseURL` 是硬编码的：

```js
const az = "https://friends.anheyu.com";
```

而 `_config.anzhiyu.yml` 里那个看起来该生效的配置项：

```yaml
friends_vue:
  apiurl: /api/fcircle/   # 注意结尾斜杠
```

只给首页那块「随机一条友链动态」的组件用（`apiurl + "randompost"` 字符串拼接），**朋友圈页本身不读它**。所以改配置改不动这个页面 —— 这是文档和源码不一致的典型地方。

## 三条路，选了最轻的一条

| 方案 | 需要什么 | 代价 |
|---|---|---|
| 用官方后端 | 等它活过来 | 未定 |
| 自建 hexo-circle-of-friends | 一台常驻机器 + Python + Rust 组件 + MongoDB + 定时爬虫 | 最重，且要处理一堆依赖 |
| 构建期抓 RSS | 一个 Hexo script + 一个 Pages Function | 零运行时、零数据库 |

博客本身是纯静态的，为了一页友链更新去养一个数据库，性价比太低。而「友链最近发了什么」这件事，RSS 里本来就有 —— 只要在 `hexo generate` 的时候抓一次，产物就是一份 JSON，剩下的交给边缘节点分发。

整条链路变成：

```text
构建时：友链 RSS → 解析 → 合并排序 → public/api/fcircle-data.json
运行时：/api/fcircle/all → Functions 读 JSON → 伪装成原接口形状 → 前端无感
```

## 第一步：构建期抓 RSS

注册一个 generator，`hexo generate` 时跑。核心是「探测 feed 地址 → 解析 → 归一化」：

```js
// scripts/generators/fcircle.js（节选）
const FEED_PATHS = ['atom.xml', 'rss2.xml', 'feed', 'index.xml', 'rss.xml', 'feed.xml', 'atom'];

async function grabSite(site) {
  // 有显式 feed 就只试它，否则按常见路径挨个试
  const candidates = site.feed
    ? [site.feed]
    : FEED_PATHS.map((p) => new URL(p, site.link).href);

  for (const url of candidates) {
    const xml = await tryFetch(url);
    if (!xml) continue;
    const posts = parseFeed(xml, site.link);
    if (posts.length) return posts.slice(0, 4);
  }
  return null;
}
```

两个设计决定：

- **每站最多取 4 篇。** 取 6 篇会让更新勤快的站霸屏首屏，时间线看起来像单站的文章列表。
- **抓不到不阻塞构建。** 任何一个友链挂掉都只记一条 error，最后用本地缓存兜底。构建是给人用的，不能因为别人的站 502 就红一片。

## 第二步：那个必须校验 body 的坑

这是整件事里最值得写下来的一段。

判断「这个 feed 抓成功了没有」，直觉写法是：

```js
const res = await fetch(url);
if (!res.ok) return null;
const xml = await res.text();
```

**这段是错的。** 会对两种很常见的情况给出错误结论：

**情况一：域名停放 / 站点挂了但主机还在。** 很多主机会把未配置的域名指到一个广告页或「此域名可出售」的静态页，返回的是 `200 text/html`。`res.ok` 是 `true`，`res.text()` 拿到一整页 HTML，喂给正则解析器得到 0 条。

**情况二：SPA 的 history fallback。** 这是更隐蔽的一种。Vue/React 的静态站常配 `/* → /index.html`，于是你请求 `/atom.xml`，服务器**不返回 404**，而是老老实实返回首页的 HTML，状态码 200，`content-type: text/html`。你的代码认为「这个站有 atom.xml」，兴冲冲解析，得到 0 条，然后继续试下一个路径 —— 每个路径都 200，每个都解析失败。

一次抓取从 1 个请求膨胀到 7 个请求，全部 8 秒超时叠满，构建时间直接翻倍。

正确的校验是**看内容而不是看状态码**：

```js
async function tryFetch(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: {
        Accept: 'application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
      },
    });
    if (!res.ok) return null;

    const text = await res.text();
    // 关键：只读开头 2000 字节就够判断是不是 feed
    // 兜底页/SPA 首页都是 <!DOCTYPE html>，这里会直接落空
    if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 2000))) return null;

    return text;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
```

`slice(0, 2000)` 是刻意的：feed 的根节点一定在文件最前面，读 2KB 判断完就能决定要不要继续读剩下的。抓十来个站、每个试几个路径，这一步能省下大量无谓的 body 传输。

顺带一句：`content-type` 也不可信。不少静态站把 `.xml` 配成 `text/html` 或者 `application/octet-stream`，靠它过滤会误杀真正可用的 feed。

## 第三步：解析里的三个不一致

RSS 和 Atom 是两套结构，都有人用：

| | RSS 2.0 | Atom |
|---|---|---|
| 条目 | `<item>` | `<entry>` |
| 链接 | `<link>https://…</link>`（文本） | `<link href="https://…"/>`（属性） |
| 日期 | `<pubDate>` | `<published>` / `<updated>` |

一个解析器同时吃两种：

```js
function parseFeed(xml, siteUrl) {
  const isAtom = /<feed[\s>]/i.test(xml);
  const blocks = isAtom
    ? xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || []
    : xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];

  for (const b of blocks) {
    const title = tag(b, 'title');
    const href = isAtom ? attrTag(b, 'link', 'href') : tag(b, 'link');
    const link = absolutize(href, siteUrl);
    // ...
  }
}
```

**坑二：很多 feed 根本没有日期。** 典型是 VuePress 的 feed 插件，`<item>` 里只有 `title / link / guid / description`，没有 `pubDate`。按日期排序时这些条目会全部掉到列表最后。我的处理是从文章 URL 里反推 —— 只要路径里带日期，这是唯一可靠的信息源：

```js
function dateFromLink(url) {
  const tries = [
    /\/(20\d{2})\/(\d{1,2})\/(\d{1,2})(?:[/?#]|$)/,   // /2026/11/26/xxx
    /\/(20\d{2})-(\d{1,2})-(\d{1,2})(?:[-_/.]|$)/,     // /2026-11-26-xxx
    /\/(20\d{2})(\d{2})(\d{2})\//,                     // /20261126/
  ];
  // 逐个试，命中且年月日合理就返回 YYYY-MM-DD
}
```

构建日志里会把「日期解析不出来」的条目显式喊出来，否则这种问题只能靠肉眼在页面上发现。

**坑三：站内头像不能拼域名。** 友链配置里头像经常写相对路径（`/img/links/xxx.png`）。任何「相对路径转绝对 URL」的通用函数都会把它拼到**友链的域名**上，得到 `https://friend.site/img/links/xxx.png` —— 必然 404，卡片一片灰底。判断必须分两种：以 `/` 开头的原样保留，其他才走 `new URL(src, base)`。

## 第四步：把 JSON 伪装成原接口

前端改不了（是压缩过的 Vue 产物），所以只能让后端形状对得上。原来那套 API 有五个端点：

| 前端请求 | 我返回什么 |
|---|---|
| `GET /all?rule=created&start=0&end=6` | 按日期排序后切片的分页结果 |
| `GET /randompost` | 随机一条，用于首页「友链动态」 |
| `GET /post?link=…&num=…` | 某个友链的最近文章 |
| `GET /friend` | 友链列表（名字、链接、头像、是否抓取失败） |
| `GET /version` | 固定版本号，前端用来探活 |

用 Pages Functions 一个动态路由接住：

```js
// functions/api/fcircle/[[path]].js
const DATA_PATH = '/api/fcircle-data.json';

async function loadData(context, origin) {
  // ASSETS 是 Pages 注入的静态资源绑定，直接读 build 产物
  const res = await context.env.ASSETS.fetch(new URL(DATA_PATH, origin).href);
  return res.ok ? res.json() : null;
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const action = url.pathname.replace(/^\/api\/fcircle\/?/, '').replace(/\/$/, '') || 'all';
  const data = (await loadData(context, url.origin)) || EMPTY;

  switch (action) {
    case 'all':      /* 排序 + 切片 */ break;
    case 'randompost': /* 随机一条 */ break;
    case 'post':     /* 按 link 过滤 */ break;
    case 'friend':   return json(data.friend_data);
    case 'version':  return json({ version: 'static-1.0' });
    default:         return json({ message: 'unknown action' }, 404, 0);
  }
}
```

数据文件缺失时返回**空结构而不是 500** —— 前端拿到空数组只是显示「暂无动态」，拿到 500 会走 catch 分支白屏，两种观感差很多。

## 第五步：前端那一行

主题的压缩产物里 `baseURL` 是写死的，得改 `source/js/friends/index.js` 里的 `az`：

```js
const az = "/api/fcircle/";
```

结尾的斜杠不能少。`random_friends_post.js` 里是 `apiurl + "randompost"` 字符串拼接，少了斜杠就是 `/api/fcirclerandompost`，404。

## 缓存：两层都要调

```js
'Cache-Control': 'public, max-age=0, s-maxage=300'
```

- **边缘 `s-maxage=300`**：扛住流量，回源几乎不发生。
- **浏览器 `max-age=0`**：这条是踩过才加的。最开始两个都写 300，结果改完数据刷新页面还是旧的，很容易被判断成「没修好」，其实是浏览器缓存在骗人。构建结果一更新，刷新就该拿到新的。

构建侧还有一层：`.fcircle-cache.json` 缓存 30 分钟，避免本地反复 `hexo generate` 时把十来个站重复抓一遍。

## 结果

现在这一页完全跑在静态链路上：

```text
[fcircle] 抓取完成：友链 9 / 活跃 9 / 失败 0 / 文章 35
```

第一批配置里挂掉过几个，基本是「feed 路径特殊 + 首页也没声明 `<link rel="alternate">`」。我在解析器里补了一步：常见路径全落空时，抓首页 HTML 找 `rel="alternate"` 的声明，把看起来「没有 RSS」的站救回来了。

这套东西的全部成本是构建时间多了 3~5 秒，以及一个 200 行的 generator + 一个 140 行的 Function。

## 小结

- 主题朋友圈页的 `baseURL` 是硬编码的，`friends_vue.apiurl` 对它无效
- 判断 feed 抓没抓成功，**必须校验 body 开头是不是 `<rss|feed|rdf:RDF>`**，`res.ok` 在 SPA 兜底和域名停放页面前完全不可信
- Atom 和 RSS 的 link、date 结构不同，一个解析器要同时兼容
- feed 没日期时从文章 URL 反推；站内相对头像绝不能拼到友链域名
- 后端形状要对齐前端已有的请求，前端是压缩产物，改不动就别改
