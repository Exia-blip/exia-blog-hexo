---
title: 朋友圈页面官方后端挂了，我改成构建期抓 RSS
cover: /img/cover-1.jpg
description: 主题自带的朋友圈页依赖一个已经解析到拦截页的官方后端。不跑 MongoDB、不做定时任务，改成 Hexo 构建期抓友链 RSS，再由 Pages Functions 伪造成原接口形状。附 SPA 站点返回 200 text/html 的识别陷阱、favicon 假 200、feed 无日期从 URL 反推，以及一份可直接用的 feed 体检命令。
keywords: 朋友圈, hexo-circle-of-friends, RSS 抓取, Atom, Cloudflare Pages Functions, 安知鱼主题, 友链, SPA fallback
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - RSS
  - Cloudflare
abbrlink: 7d2b84e1
date: 2026-12-04 01:20:00
updated: 2026-12-04 02:50:00
top_group_index: 6
main_color: '#4a6fa5'
---

安知鱼主题有个「朋友圈」页：把友链站点最近的更新聚合到一页时间线里。它依赖 `hexo-circle-of-friends` 这套后端，官方给的演示地址是 `friends.anheyu.com`。

我装完主题，页面一直在转圈。

## 一、定位：不是我配错了，上游没了

打开 `/fcircle/`，骨架在、数据没有，控制台一条红：

```text
GET https://friends.anheyu.com/all?rule=created&start=0&end=6  net::ERR_NAME_NOT_RESOLVED
```

`dig` 一下，`friends.anheyu.com` 已经不解析到原主机了 —— 指到 `a07e349c61257159.qaxwzws.com`（`183.146.28.73`），一个域名停放的拦截页，`curl` 直接 `000`。上游挂了。

再看主题的 `friends/index.*.js`（压缩过的 Vue 产物），`baseURL` 是硬编码的：

```js
const az = "https://friends.anheyu.com/";
```

而 `_config.anzhiyu.yml` 里那个看起来该生效的配置项：

```yaml
friends_vue:
  apiurl: /api/fcircle/   # 注意结尾斜杠
```

只给首页那块「随机一条友链动态」的组件用（`random_friends_post.js` 里是 `apiurl + "randompost"` 字符串拼接），**朋友圈页本身不读它**。所以改配置改不动这个页面 —— 文档和源码不一致的典型。

想让这一页活过来，只有三条路：

| 方案 | 需要什么 | 代价 |
|---|---|---|
| 等官方后端恢复 | 等 | 不可控，已经挂了很久 |
| 自建 `hexo-circle-of-friends` | 常驻机器 + Python + Rust 组件 + MongoDB + 定时爬虫 | 最重，为一页友链动态养一套数据库 |
| 构建期抓 RSS | 一个 Hexo generator + 一个 Pages Function | 零运行时、零数据库 |

博客本身是纯静态的，为了一页友链更新去养数据库，性价比太低。而「友链最近发了什么」这件事，RSS 里本来就有 —— 只要在 `hexo generate` 时抓一次，产物就是一份 JSON，剩下的交给边缘节点分发。

整条链路：

```text
构建时：友链 RSS → 解析 → 归一化 → 合并排序 → public/api/fcircle-data.json
运行时：/api/fcircle/all → Pages Function 读 JSON → 伪装成原接口形状 → 前端无感
```

最终落地的文件只有三个：

| 文件 | 职责 |
|---|---|
| `scripts/generators/fcircle.js` | 构建期抓取 + 解析 + 产出静态 JSON |
| `functions/api/fcircle/[[path]].js` | 把静态 JSON 按原接口路径分发 |
| `source/js/friends/index.js` | 官方前端的本地副本，只改一行 `az` |

## 二、第一步：构建期抓 RSS

注册一个 Hexo generator，`hexo generate` 时跑。三个常量决定它的性格：

```js
const CACHE_TTL = 30 * 60 * 1000;      // 构建期缓存，反复 generate 不重复抓
const FETCH_TIMEOUT = 8000;            // 单站超时
const PER_SITE_POSTS = 4;              // 每站取最近几篇
const FEED_PATHS = ['atom.xml', 'rss2.xml', 'feed', 'index.xml', 'rss.xml', 'feed.xml', 'atom'];
```

`PER_SITE_POSTS` 从 6 改成 4 是被页面教会的：8 个源、每站 6 篇时，一屏 8 张卡全是少数派，像专题页；改成 4 之后首屏能同时出现 5 个来源。

数据源有两处：`source/_data/link.yml` 的友链自动并入，`source/_data/fcircle.yml` 追加非友链的订阅源，按 hostname 去重（去掉 `www.`）。抓取逻辑：

```js
async function grabSite(site) {
  const candidates = site.feed
    ? [site.feed]                                     // 显式配了就只试它
    : FEED_PATHS.map((p) => new URL(p, site.link).href);

  for (const url of candidates) {
    const xml = await tryFetch(url);
    if (!xml) continue;
    const posts = parseFeed(xml, site.link);
    if (posts.length) return posts.slice(0, PER_SITE_POSTS);
  }

  // 常见路径全落空 → 读首页 <link rel="alternate"> 里声明的 feed
  if (!site.feed) {
    for (const url of await discoverFeed(site.link)) {
      const xml = await tryFetch(url);
      if (xml) {
        const posts = parseFeed(xml, site.link);
        if (posts.length) return posts.slice(0, PER_SITE_POSTS);
      }
    }
  }
  return null;
}
```

**抓不到不阻塞构建。** 任何站点异常只记一条 error，最后用 `.fcircle-cache.json` 兜底。构建是给人用的，不能因为别人的站 502 就红一片。

## 三、最值得写下来的坑：`res.ok` 完全不可信

判断「这个 feed 抓成功了没有」，直觉写法是：

```js
const res = await fetch(url);
if (!res.ok) return null;
const xml = await res.text();
```

**这段是错的。** 它对两种很常见的情况给出错误结论。

**情况一：域名停放 / 站点挂了但主机还在。** 很多主机会把未配置的域名指到广告页或「此域名可出售」的静态页，返回 `200 text/html`。`res.ok` 是 `true`，`res.text()` 拿到一整页 HTML，喂给解析器得到 0 条。

**情况二：SPA 的 history fallback。** 更隐蔽。Vue/React 的静态站常配 `/* → /index.html`，于是你请求 `/atom.xml`，服务器**不返回 404**，而是把首页 HTML 返回给你，状态码 200，`content-type: text/html`。你的代码认为「这个站有 atom.xml」，解析得到 0 条，继续试下一个路径 —— 每个路径都 200，每个都解析失败。

一次抓取从 1 个请求膨胀到 7 个请求，全部 8 秒超时叠满，构建时间直接翻倍。本站的 `pages.cloudflare.com` 就是这种：所有路径都返 `200 text/html`，HTML 里只有 `hreflang` 的 alternate，没有任何 feed 声明。

正确的校验是**看内容而不是看状态码**：

```js
async function tryFetch(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ExiaBlogFcircle/1.0; +https://exia.dpdns.org)',
        Accept: 'application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
      },
    });
    if (!res.ok) return null;
    const text = await res.text();

    // 关键：只读开头 2000 字节就够判断是不是 feed
    // 兜底页 / SPA 首页都是 <!DOCTYPE html>，这里直接落空
    if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 2000))) return null;
    return text;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
```

`slice(0, 2000)` 是刻意的：feed 的根节点一定在文件最前面，读 2KB 判断完就能决定要不要继续。抓十来个站、每个试若干路径，这一步省下大量无谓的 body 传输。

`content-type` 也不可信 —— 不少静态站把 `.xml` 配成 `text/html` 或 `application/octet-stream`，靠它过滤会误杀真正可用的 feed。

### 一份可直接用的 feed 体检命令

加源之前先跑这个，比写代码猜快得多：

```bash
SITE=https://example.com
for p in /atom.xml /rss2.xml /feed /feed/ /index.xml /rss.xml /feed.xml /atom /rss /blog/feed /sitemap.xml; do
  curl -sL -o /dev/null -w "$p %{http_code} %{content_type}\n" "$SITE$p"
done
curl -sL "$SITE/" | grep -oiE '<link[^>]*(alternate|rss|atom)[^>]*>'
```

记住判读规则：**`200 + text/html` 等于「没有这个文件」**，不是「抓取代码坏了」。多数 SPA 和反向代理会把 404 兜成首页。

用这份命令过了一遍候选源，结果：

| 状态 | 站点 |
|---|---|
| 可用 | `ruanyifeng/blog/atom.xml`、`zhangxinxu/wordpress/feed`、`blog.codingnow.com/atom.xml`、`xaoxuu.com/atom.xml`、`blog.zhheo.com/rss.xml`、`wiki.eryajf.net/rss.xml`、`tech.meituan.com/rss.xml`、`sspai.com/feed` |
| 挂了 | `coolshell.cn`（000）、`diygod.cc/atom.xml`（404）、`liaoxuefeng`（302 到首页，无 feed）、`rsshub.app`（403） |

还有两个「不是抓取代码问题」的站，最后从 `fcircle.yml` 里排除掉：

- `docs.anheyu.com`：12 个常见路径全 404，首页 HTML 里也没有 `rel="alternate"`。VitePress 文档站，本来就没有 RSS。
- `pages.cloudflare.com`：所有路径都返 `200 text/html`，SPA 兜底路由。产品落地页，无解。

为此把 `fcircle.yml` 从数组改成 `{exclude, feeds}` 对象（generator 兼容旧数组格式）：

```yaml
exclude:
  - docs.anheyu.com
  - pages.cloudflare.com

feeds:
  - name: 阮一峰的网络日志
    link: https://www.ruanyifeng.com/blog/
    feed: https://www.ruanyifeng.com/blog/atom.xml
  # ...
```

排除只影响朋友圈，友链页照常显示。`error_num` 也因此归零。

## 四、解析里的三个不一致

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
    // 日期按常见标签逐个试
    const raw = tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated')
      || tag(b, 'dc:date') || tag(b, 'date') || tag(b, 'issued') || tag(b, 'modified');
    // ...
  }
}
```

### 坑一：很多 feed 根本没有日期

典型是 VuePress 的 feed 插件，`<item>` 里只有 `title / link / guid / description`，没有 `pubDate`。本站的 `tech.meituan.com/rss.xml` 就是这样，4 篇文章日期全空，排序时会掉到列表最后。

处理办法是从文章 URL 反推 —— 只要路径里带日期，这是唯一可靠的信息源：

```js
function dateFromLink(url) {
  const ok = (y, mo, d) => y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31;
  const tries = [
    /\/(20\d{2})\/(\d{1,2})\/(\d{1,2})(?:[/?#]|$)/,   // /2026/11/26/xxx
    /\/(20\d{2})-(\d{1,2})-(\d{1,2})(?:[-_/.]|$)/,     // /2026-11-26-xxx
    /[?&](?:date|d|day)=(\d{4})-?(\d{1,2})-?(\d{1,2})/, // ?date=2026-11-26
    /\/(20\d{2})(\d{2})(\d{2})\//,                     // /20261126/
  ];
  for (const re of tries) {
    const m = url.match(re);
    if (!m) continue;
    const [y, mo, d] = [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
    if (ok(y, mo, d)) return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return '';
}
```

年份必须校验（2000–2100），否则 `/1999/...` 也会被当成有效日期。构建日志里会把「日期解析不出来」的条目显式喊出来，否则这种问题只能靠肉眼在页面上发现。

### 坑二：站内头像不能拼域名

友链配置里头像经常写相对路径（`/img/links/xxx.png`）。任何「相对路径转绝对 URL」的通用函数都会把它拼到**友链的域名**上，得到 `https://friend.site/img/links/xxx.png` —— 必然 404，卡片一片灰底。判断必须分两种：

```js
function resolveAsset(src, base) {
  if (!src) return '';
  if (src.startsWith('/') || /^(?:https?:)?\/\//i.test(src) || src.startsWith('data:')) return src;
  return absolutize(src, base);   // 文章链接仍要强制绝对化
}
```

### 坑三：favicon 大量假 200

`fcircle.yml` 里不想手填头像，就自动从站点首页捞 `<link rel="icon">`。但 `/favicon.ico` 的假 200 非常多：`xaoxuu`、`zhheo` 直接 404，`eryajf`、美团技术返回 `text/html` 状态 200，`sspai` 的 CDN 域名 `000`。

只校验状态码必挂。改成三步：

1. 抓首页 HTML 找 `<link rel="icon">`，优先 `apple-touch` / `180` / `192` / `512` 这类大尺寸，跳过 `.svg`（`img` 标签放 svg 有时不渲染）
2. 都找不到才退到 `/favicon.ico`
3. 回退路径**校验 `content-type` 是 `image/*`**

```js
const ct = res.headers.get('content-type') || '';
if (res.ok && /^image\//i.test(ct)) return fallback;
```

8 个源全部解析成功，yaml 里不用写一个 avatar 字段。

## 五、把 JSON 伪装成原接口

前端是压缩过的 Vue 产物，改不了（也不该改），所以只能让后端形状对得上。原后端有五个端点：

| 前端请求 | 我返回什么 |
|---|---|
| `GET /all?rule=created&start=0&end=6` | 按日期排序后切片的分页结果 |
| `GET /randompost` | 随机一条，用于首页「友链动态」 |
| `GET /post?link=…&num=…` | 某个友链的最近文章 |
| `GET /friend` | 友链列表（名字、链接、头像、是否抓取失败） |
| `GET /version` | 固定版本号 `static-1.0`，前端用来探活 |

用 Pages Functions 一个动态路由接住：

```js
// functions/api/fcircle/[[path]].js
const DATA_PATH = '/api/fcircle-data.json';

async function loadData(context, origin) {
  const assets = context.env && context.env.ASSETS;  // Pages 注入的静态资源绑定
  if (!assets) return null;
  try {
    const res = await assets.fetch(new URL(DATA_PATH, origin).href);
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const action = url.pathname.replace(/^\/api\/fcircle\/?/, '').replace(/\/$/, '') || 'all';
  const data = (await loadData(context, url.origin)) || EMPTY;

  switch (action) {
    case 'all':       /* 按 rule 排序 + 切片 */ break;
    case 'randompost':/* 随机一条 */ break;
    case 'post':      /* 按 link 前缀过滤 */ break;
    case 'friend':    return json(data.friend_data);
    case 'version':   return json({ version: 'static-1.0' }, 200, 3600);
    default:          return json({ message: `unknown action: ${action}` }, 404, 0);
  }
}
```

几个形状细节都是对着前端请求调出来的：

- `/all` 的 `rule` 有 `created` / `updated` 两种，按对应字段排序，`end` 是**闭区间**（`slice(s, e+1)`）
- `/randompost` 返回单条对象，不是数组，还要带 `rule: 'feed'` 和 `createdAt`
- `/post` 的 `link` 匹配用 `startsWith`，匹配不到就返回 `{ message: 'not found' }` 而不是 404
- `OPTIONS` 要单独回 204 + CORS 头，非 GET/HEAD 回 405

**数据文件缺失时返回空结构而不是 500。** 前端拿到空数组只是显示「暂无动态」，拿到 500 会走 catch 分支白屏，两种观感差很多。

## 六、前端那一行与结尾斜杠

主题的压缩产物里 `baseURL` 写死，得改 `source/js/friends/index.js` 里的 `az`：

```js
const az = "/api/fcircle/";
```

结尾的斜杠不能少。`random_friends_post.js` 里是 `apiurl + "randompost"` 字符串拼接，少了就是 `/api/fcirclerandompost`，404。

这是全站最容易漏的一处：`_config.anzhiyu.yml` 里的 `friends_vue.apiurl` 对朋友圈页无效，但首页「随机友链动态」读它。两个地方都要指到同一个 `/api/fcircle/`，且都带斜杠。

## 七、缓存：三层都要调

| 层 | 配置 | 作用 |
|---|---|---|
| 构建期 | `.fcircle-cache.json`，TTL 30 分钟 | 本地反复 `hexo generate` 不重复抓十来个站 |
| 浏览器 | `max-age=0` | 构建结果一更新，刷新就拿到新的 |
| 边缘 | `s-maxage=300` | 扛流量，回源几乎不发生 |

```js
'Cache-Control': 'public, max-age=0, s-maxage=300'
```

浏览器这层是踩过才加的。最开始两个都写 300，结果改完数据刷新页面还是旧的，很容易被判断成「没修好」，其实是浏览器缓存在骗人。

`.fcircle-cache.json` 已加进 `.gitignore`，只做本地加速；CI 每次是干净 checkout，一定会重新抓。

顺带一个 Hexo 的坑：**`source/css/custom.css` 改动必须 `hexo clean`** —— 它在 `<link>` 里是独立文件，但 `hexo generate` 不重编，直接 generate 看不到变化（跟 `.styl` 同病）。

## 八、结果

现在这一页完全跑在静态链路上：

```text
[fcircle] 抓取完成：友链 9 / 活跃 9 / 失败 0 / 文章 35
```

11 个订阅源按域名合并去重后是 9 个活跃站，每站 4 篇，共 35 条时间线。本地和线上各跑一遍：12 张卡片渲染正常，`/all` 与 `/randompost` 返回 200，JS 报错 0，骨架屏 2.1–2.4 秒按时关闭，16 页回归全绿。接口 `s-maxage=300` 走边缘 HIT。

全部成本：构建时间多 3~5 秒，392 行 generator + 140 行 Function。没有数据库、没有常驻进程、没有定时任务 —— 别人更新博客，最多等下一次 `hexo generate`。

## 小结

- 主题朋友圈页的 `baseURL` 是硬编码的，`friends_vue.apiurl` 对它无效；那个配置只给首页随机动态用
- 判断 feed 抓没抓成功，**必须校验 body 开头是不是 `<rss|feed|rdf:RDF>`**。`res.ok` 在 SPA 兜底和域名停放页前完全不可信，`200 + text/html` 等于「没有这个文件」
- `content-type` 也不可信；`favicon.ico` 有大量假 200，回退路径必须校验 `image/*`
- Atom 和 RSS 的 link、date 结构不同，一个解析器要同时兼容
- feed 没日期时从文章 URL 反推，年份要校验；站内相对头像绝不能拼到友链域名
- 后端形状要对齐前端已有的请求；前端是压缩产物，改不动就别改
- 缓存三层：构建期 30 分钟、浏览器 0、边缘 300 秒。浏览器那层写 300 会让人以为「修了没生效」
