---
title: '删掉的页面还在返 200：三层判断，三次都错'
cover: /img/cover-4.jpg
description: '删掉的文章在 sitemap 里消失，线上却一直返回 200。我先判断是长期缓存，又判断 60 秒会自愈，两次都错。第三天拿到响应头才看清：边缘每 60 秒回源拿一次 404，然后继续派发旧副本。'
keywords: Cloudflare, 边缘缓存, 404, s-maxage, 缓存失效
categories:
  - 记录
tags:
  - Cloudflare
  - 性能
  - 方法论
abbrlink: 837128a6
date: 2026-12-08 00:25:00
main_color: '#3a3a4a'
---

一篇文章合并进另一篇，旧路径作废了。`sitemap.xml` 里确实没有了，产物里也没有了，构建日志干净。

但线上那个 URL 一直返回 200。

这件事我判断了三次，三次都错。每次都「有道理」，每次都没验证到最后一步。写下来是因为第三层的机制，比「删掉的东西还在」这个现象有价值得多。

## 一、第一次判断：immutable 长期缓存

现象：`/posts/ecb6de65/` 返回 200，正文是合并前那篇的全文；`sitemap.xml` 里搜不到它。

第一反应是缓存规则。站点的图片和 JS 挂了一年 `immutable`，删掉的文件确实会继续发一年——`/js/pug.js` 就是这么挂的。

所以判断：这是长期缓存，跟 `/js/pug.js` 同类，只能 purge。

**错在哪：** `_headers` 里 `/posts/*` 的规则是 `public, max-age=0, no-transform, s-maxage=60`——60 秒，不是一年。我把「站上有 immutable 规则」直接套到了「所有资源」，没看这条路径实际命中的是哪一条。

## 二、第二次判断：60 秒会自愈

看到 `s-maxage=60` 之后，我修正了结论：最多挂 60 秒，边缘过期后回源拿到 404，就会替换掉。

**又错。** 两天过去，它还在返回 200。

这次错得更隐蔽。`s-maxage=60` 确实控制边缘条目的 TTL，但它只回答「多久后重新验证」，不回答「重新验证拿到 404 之后该怎么办」。我把 TTL 当成了「失效即删除」，而 HTTP 缓存里从来没有这个保证。

## 三、第三次：把响应头拿全

第三天做了三组请求，才有完整证据。

**裸路径：**

```
GET /posts/ecb6de65/
HTTP/1.1 200 OK
cf-cache-status: REVALIDATED
Age: 97027
cache-control: public, max-age=0, no-transform, s-maxage=60
etag: "dee20e7a29ed9e4e26bdd145"
```

**同一个路径加随机参数（换 cache key）：**

```
GET /posts/ecb6de65/?x=1786...
HTTP/1.1 404 Not Found
Cache-Control: no-store, no-transform
cf-cache-status: BYPASS
```

**带 `If-None-Match` 命中缓存里的 ETag：**

```
If-None-Match: "dee20e7a29ed9e4e26bdd145"
HTTP/1.1 304 Not Modified
cf-cache-status: HIT
Age: 22
```

三组放在一起，机制就清楚了：

1. **源站确实删了。** 换 cache key 直接打到源站，404。`no-store` 是 middleware 给的，说明函数执行了。
2. **裸路径的 200 是边缘的旧副本。** `Age: 97027` 是约 27 小时前写入的。
3. **`REVALIDATED` 说明它刚回源验证过。** 回源拿到的是 404，但边缘没有用 404 替换这个 200 条目——它继续派发旧副本，并把 Age 重置。
4. **304 是边缘自己回的。** 客户端条件头与缓存条目 ETag 一致，边缘直接 304 + `HIT + Age: 22`，根本没回源。所以「Age 很小」看起来像「刚刚刷新过」，实际是「刚刚又续了一次旧副本」。

这就解释了为什么挂两天：**不是 TTL 太长，是「源站 404」和「缓存里的 200」冲突时，边缘选择了保守策略——宁可继续发旧的，也不用一个 404 覆盖已存在的正常页。**

这个策略本身有道理：如果源站某次临时故障返回 404，直接覆盖缓存会把整站变成 404。代价就是现在这样——**一个真的被删掉的页面，永远停在了 200**。

## 四、middleware 为什么拦不住

站上有一个 Pages Functions 中间件，本来应该在边缘缓存之前拦掉废弃路径（`/js/pug.js` 就是这么被 410 掉的）。

但它没拦住这一条，原因是执行顺序：

```
客户端 → 边缘缓存 → [命中就返回] → Functions → 静态资源
```

边缘有可用副本时，请求在缓存层就结束了，**整条 Functions 都不执行**。所以：

- 裸路径 `HIT`：middleware 不跑，直接发旧副本；
- 带参数 `BYPASS`：没有缓存条目，middleware 跑了，返回 404。

这也是为什么 `/js/pug.js` 当时「加了 410 代码但线上还是 200」——直到显式 purge 掉那份 immutable 副本，代码才真正开始生效。

**结论：middleware 只能管「还没被缓存的请求」，管不了「已经被缓存的旧副本」。** 想改后者，只有 purge 或 Cache Rule 两种手段。

## 五、三层判断错在哪

| 判断 | 依据 | 缺口 |
|---|---|---|
| 长期缓存 | 站上有 immutable 规则 | 没看 `/posts/*` 实际命中的 TTL |
| 60 秒自愈 | `s-maxage=60` | 把 TTL 当成「过期即删除」 |
| 边缘在发旧副本 | 完整响应头 | — |

前两层都有同一个毛病：**用一条听起来对的规则，替代了对这条路径的实际观测。**

第一条是「站上有 immutable」→ 推到「这条路径也是」。第二条是「TTL 是 60 秒」→ 推到「60 秒后一定更新」。两次都跳过了「去看响应头」这一步。

## 六、怎么处理

三条路，按彻底程度排：

**1. purge 精确 URL。** 已有 `CF_PURGE_TOKEN` 和部署后的自动 purge 流程，一条命令：

```bash
curl -X POST "https://api.cloudflare.com/client/v4/zones/$ZONE/purge_cache" \
  -H "Authorization: Bearer $CF_API_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"files":["https://exia.dpdns.org/posts/ecb6de65/"]}'
```

purge 之后边缘没有旧条目，请求直接 404，和带参数那次一致。

**2. Cache Rule 对废弃路径 bypass。** 长期有效，但 zone 级配置，`wrangler` 的令牌改不了，只能控制台或带 zone 权限的 API token。

**3. 根本做法：不删已发布文章的路径。** 合并文章时保留旧 abbrlink，用 301 指向新地址——站上的 `MOVED_PATHS` 就是干这个的，`/posts/e5a71b3c` → `/posts/9ac7ee97/`。这样根本不会出现「源站 404 vs 缓存 200」的冲突。

第三条是唯一不需要事后清理的方案。前两条都是补锅。

## 结论

| 项 | 结果 |
|---|---|
| 源站是否已删 | 是，换 cache key 返回 404 + `no-store` |
| 裸路径为何 200 | 边缘旧副本，`REVALIDATED` 后续期 |
| TTL 是否 60 秒 | 是，但 TTL 不等于「失效即删除」 |
| middleware 能否拦住 | 不能，HIT 时 Functions 不执行 |
| 解法 | purge / Cache Rule / 不删已发布路径 |

这件事的价值不在于「又发现一个缓存坑」，而在于三层判断的失败方式完全一样：**每一层都用一条通用规则替代了对具体对象的观测**。响应头就在那里，拿到它只需要三条 curl。
