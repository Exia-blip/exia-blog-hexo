---
title: '删掉的页面还在返 200：加个 ?cb=1 就 404，问题在缓存键'
cover: /img/cover-4.jpg
description: '页面已经从仓库和产物里删掉，普通请求却仍然返回 200；在 URL 后面加个 ?cb=1，立刻变成 404。这不是部署失败，是缓存键在作怪。这篇用一次真实的"以为发版没生效"讲清 query 为什么能绕过缓存、以及四种处理方式各自适合什么场景。'
keywords: Cloudflare, 缓存, cache key, 404, s-maxage, 部署, 静态站
categories:
  - 技术
tags:
  - Cloudflare
  - 部署
  - 踩坑
series: 缓存与删除
abbrlink: c289c0ac
date: 2026-12-06 01:05:02
main_color: '#4c4c60'
---

删了一篇文章，重新生成、重新部署，产物里确认没有那个目录了。

然后 `curl` 那个 URL：

```text
HTTP/2 200
cf-cache-status: HIT
age: 391247
```

页面好端端地在那儿，连评论区都还在。

加个 query 再试：

```text
curl -sI 'https://exia.dpdns.org/posts/已删除/?cb=1'
HTTP/2 404
```

**同一个 URL，只差一个问号，一个是 200，一个是 404。**

这不是部署失败，也不是文件没删干净。是缓存键（cache key）在起作用。

## 一、query 改变了缓存键

Cloudflare 的默认缓存键包含 URL path 和 query string。所以：

- `/posts/xxx/` 和 `/posts/xxx/?cb=1` 是两个不同的缓存对象；
- 第一个对象在删页前就被缓存了，带 7 天的 `s-maxage`；
- 第二个对象从来没人访问过，只能回源；回源发现文件不在，返 404。

那个 `?cb=1` 不是什么特殊参数，随便写一个 `?x`、`?v=2` 都一样。**它唯一的作用是造出一个新的缓存键，绕过旧对象。**

所以"加 query 就 404"不是玄学，它恰好证明了：源站已经正确返回 404，问题全在中间那层缓存。

## 二、为什么发版没有清掉它

直觉上，"部署"应该让旧页面失效。但本站的部署方式是 Cloudflare Pages Direct Upload，而缓存发生在 Zone 层——**两者不共享失效通道**。

实测过一次：部署完成后 `Age` 已经走到 288，边缘仍在发旧页面。Pages 部署会更新自己的资产版本，但不会主动 purge Zone 缓存里的 HTML 对象。如果 HTML 带的是长 `s-maxage`，用户就会在发版后继续看到旧内容，直到自然过期。

这点特别容易误判成"CI 部署没生效"。排查时先看响应头：

```bash
curl -sI https://exia.dpdns.org/ | grep -Ei 'HTTP/|cf-cache-status|age:|cache-control'
```

| 现象 | 结论 |
|---|---|
| `cf-cache-status: HIT` + 很大的 `age` | 缓存没失效，部署可能是好的 |
| `cf-cache-status: DYNAMIC` | 没走缓存，问题在别处 |
| 源站产物里也没有该文件 | 真的没删干净 |

本站的静态 HTML 后来设成 `s-maxage=60`，就是为了让这个窗口缩到一分钟：发版后最多一分钟的旧页，比长 TTL 下"一周都返 200"可接受得多。

## 三、四种处理，按场景选

### 1. 主动 purge（一次性救火）

确认部署没问题后，去 Cloudflare Dashboard 清对应 URL 的缓存，或者调 API：

```bash
curl -X POST "https://api.cloudflare.com/client/v4/zones/<id>/purge_cache" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"files":["https://exia.dpdns.org/posts/xxx/"]}'
```

**本站的部署令牌调不通这个接口**，返回 `10000 Authentication error`——Pages 专用令牌没有 Zone 的 Cache 权限。要么用有权限的令牌，要么去控制台点。

### 2. 降 s-maxage（长期预防）

把 HTML 的边缘缓存时间压到 60 秒：

```text
Cache-Control: no-cache, no-transform, s-maxage=60
```

代价是每次过期都要回源校验，TTFB 会多一些 revalidate 的请求。本站实测调整后 TTFB 仍在 0.45–0.48s，可以接受。

**别把 SWR 设成小时级。** 曾经试过 `stale-while-revalidate=86400`，结果是发版后一天内都可能返回旧页——SWR 的语义就是"先用旧的，后台慢慢换"，设一天等于主动延长不一致窗口。后来去掉了。

### 3. 换 URL / 加版本号（对静态资源）

对图片、CSS、JS 这类一年 immutable 的资源，purge 又贵又慢，正确做法是**换文件名**：

```text
/img/cover-4.jpg      →  /img/cover-4-v2.jpg
/css/main.a1b2c3.css  →  /css/main.d4e5f6.css
```

本站的资源 `?v=<hash>` 机制配 `_headers`、hexo-offline ignore、CI 闸门，四件套缺一不可。原因就是这条：**缓存命中时改内容没用，浏览器根本不会重新请求。**

### 4. 保留旧路径做 301（对已删文章）

如果那篇文章有外链，最稳的不是让它 404，而是在 `_middleware.js` 里留一条映射：

```js
'/posts/已删除的abbrlink': '/posts/替代文章/',
```

这样旧链接还能跳到相关内容，缓存里的旧 200 即使命中一段时间，用户也能走到对的地方。本站合并文章时就是这么处理的，而不是直接删掉路径。

## 四、软 404 是另一个坑

还有一类情况长得一模一样但原因不同：Pages 把不存在的路径交给 `/404.html` 渲染，状态码是 **200**。

```text
curl -sI https://exia.dpdns.org/不存在的路径
HTTP/2 200
```

后果：

- 搜索引擎把 404 页当正常页收录；
- 这个 200 响应还会进边缘缓存，发版后继续存在。

本站的 `functions/_middleware.js` 专门有一段把它纠成真 404：

```js
const NOT_FOUND_PATHS = new Set(['/404', '/404.html']);

function as404(res) {
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store, no-transform');
  return new Response(res.body, { status: 404, statusText: 'Not Found', headers });
}
```

注意同时设了 `no-store`——只改状态码不改缓存头的话，这个 404 本身又会被缓存住，将来真有页面挂到这个路径上时还是返 404。

## 五、排查顺序

遇到"改了没生效"，按这个顺序：

1. **加一个随机 query 重试。** 立刻区分"缓存问题"和"源站问题"。
2. **看 `cf-cache-status` 和 `age`。** HIT + 大 age 就是缓存；DYNAMIC 就别在缓存上浪费时间。
3. **确认产物。** `ls public/posts/xxx/` 到底有没有，别让部署背锅。
4. **看 `Cache-Control`。** HTML 的 `s-maxage` 是多少，`no-store` 有没有被覆盖。
5. **最后才查部署日志。** 前面四步能排掉绝大多数情况。

第 1 步成本几乎为零，信息量却最大。**先加 query，再谈别的。**

## 小结

"删了页面还返 200"这件事，最误导人的地方是它看起来像部署问题，实际是缓存问题；而缓存问题又经常被人误以为是自己 `Cache-Control` 写错了。

记住两句话就够：

- **query 改变缓存键**，所以 `?cb=1` 能绕过旧对象——这是诊断工具，不是修复手段；
- **Pages 部署不清 Zone 缓存**，所以 HTML 的 `s-maxage` 决定用户多久能看到新版本。

本站最后把 HTML 压到 60 秒、图片坚持换文件名、旧文章路径留 301。三件事不复杂，但每一件都是被"明明删了却还在"这种事教育出来的。

> **后续复核（2026-12-08）**：上面把"压到 60 秒 + 加 `?cb=1` 绕过"当成了收尾，这只说对了一半。两天后实测发现：TTL 到期只保证边缘重新回源，不保证旧对象被删除；`purge` 返回 `success` 之后页面照样 200——Pages 的 asset 层还留着那份 HTML，middleware 又跑在 zone 缓存之后，HIT 时整条函数都不执行。**query 是诊断工具，不是修复手段**这句在这里成立，但"压到 60 秒就够"不成立。四层判断和真正能收口的三种做法写在[《删掉的页面还在返 200：四层判断，四次都错》](/posts/837128a6/)；按本文单独操作，会以为清完缓存就没了。
