---
title: '删掉的页面还在返 200：四层判断，四次都错'
cover: /img/cover-4.jpg
description: '删掉的文章在 sitemap 里消失，线上却一直返回 200。我先判断是长期缓存，又判断 60 秒会自愈，第三次拿到响应头才看清边缘在续期旧副本；purge 之后撞上第四层——Pages 的静态资源层根本不删旧文件。'
keywords: Cloudflare, 边缘缓存, 404, s-maxage, 缓存失效
categories:
  - 记录
tags:
  - Cloudflare
  - 性能
  - 方法论
series: 缓存与删除
abbrlink: 837128a6
date: 2026-12-08 00:25:00
main_color: '#3a3a4a'
---

一篇文章合并进另一篇，旧路径作废了。`sitemap.xml` 里确实没有了，产物里也没有了，构建日志干净。

但线上那个 URL 一直返回 200。

这件事我判断了四次，四次都错。每次都「有道理」，每次都没验证到最后一步。写下来是因为后面那两层的机制，比「删掉的东西还在」这个现象有价值得多。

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

## 五、第四次：purge 也不行

上一节最后一句给了两条路。Cache Rule 是 zone 级配置，手上只有 Pages 部署令牌和后来单独建的 `CF_PURGE_TOKEN`，改不了，所以先走 purge：

```bash
curl -X POST "https://api.cloudflare.com/client/v4/zones/$ZONE/purge_cache" \
  -H "Authorization: Bearer $CF_PURGE_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"files":["https://exia.dpdns.org/posts/ecb6de65/"]}'
```

```json
{"success": true, "errors": [], "result": {"id": "<request-id>"}}
```

API 说清干净了——`success: true`，`errors` 空。那就再请求一次：

```
GET /posts/ecb6de65/
HTTP/1.1 200 OK
cf-cache-status: MISS
Age: 98688
cache-control: public, max-age=0, no-transform, s-maxage=60
```

`MISS` 是真的——边缘条目确实没了，这次是回源拿的。但拿回来的**还是 200**，而且 `Age` 还有 98688 秒，约 27 小时。

一个刚 `MISS` 的响应不可能带着 27 小时的 Age，除非**给它打 Age 的不是刚才那层缓存**。

于是第四层浮出来了：

```
客户端 → zone 边缘缓存 → Pages Functions → Pages 静态资源层
```

Pages 自己的静态资源层也是缓存。Direct Upload 模式下，它的职责是「把上传过的文件按路径发出去」，而**上传是增量的，删除不是**：新产物里已经没有 `ecb6de65/` 了，asset 层里那份旧 HTML 还在，回源照旧命中，200。

`MISS + 200 + Age: 98688` 三个值能并存，就是因为：zone 边缘清空了，asset 层没清，而 **asset 层没有任何手段能清**。它不是 zone 缓存，purge 够不着；它也不是构建产物，重新构建不会通知它删。

**错在哪：** 把「purge 成功」当成了「结果达成」。purge 的语义只是「删掉这个 cache key 在 zone 边缘的条目」，它对回源拿到什么没有任何影响力。回源是 200，它就重新存一个 200；60 秒后再回源，还是 200。

这也顺带解释了为什么之前几次 purge「看起来没用」：清完 zone 边缘，asset 层立刻把旧正文再喂一次，边缘再存 60 秒。观察到的永远是 200，只有 `cf-cache-status` 在 `MISS` 和 `HIT` 之间来回跳——那是边缘在反复重建，不是页面还在。

## 六、真正的解：在源站前面拦

四层摆齐之后，能动手的位置就清楚了：

| 层 | 能改吗 | 手段 |
|---|---|---|
| zone 边缘缓存 | 能，但会重建 | purge（一次性）/ Cache Rule（长期） |
| Pages Functions | 能 | 代码 |
| Pages 静态资源层 | **不能** | 无 |
| 源站产物 | 能 | 重新构建 |

asset 层碰不到，那就在它**前面**判。middleware 是唯一跑在「边缘缓存之后、静态资源之前」的东西——第四节担心的正是这个位置：HIT 时它根本不执行。但 HIT 是可以消掉一次的。

组合起来就是：

1. `_middleware.js` 里加一张 `UNPUBLISHED_PATHS`，命中直接返回 404；
2. purge 一次，把边缘那份旧 200 清掉；
3. 之后所有请求边缘 MISS → 进 Functions → 404 且 `no-store`，不写回缓存 → 永远 404。

```js
const UNPUBLISHED_PATHS = new Set(['/posts/ecb6de65', '/posts/ecb6de65/']);

if (UNPUBLISHED_PATHS.has(url.pathname)) return unpublished();

function unpublished() {
  return new Response('404 Not Found: this post is not published yet.\n', {
    status: 404,
    statusText: 'Not Found',
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Robots-Tag': 'noindex',
    },
  });
}
```

验证：

```
GET /posts/ecb6de65/
HTTP/1.1 404 Not Found
cache-control: no-store, no-transform
cf-cache-status: BYPASS
x-robots-tag: noindex
```

`BYPASS` 是关键：这个响应**不进缓存**，所以不存在「过阵子又要 purge 一次」的问题。一次 purge 加一张表，事情才算完。

前提是**必须 purge 那一次**。代码先上线、边缘旧副本还在，浏览器照样拿 200。这和前面 `/js/pug.js` 是同一句话：**没 purge，新代码等于没部署。**

## 七、四层判断错在哪

| 判断 | 依据 | 缺口 |
|---|---|---|
| 长期缓存 | 站上有 immutable 规则 | 没看 `/posts/*` 实际命中的 TTL |
| 60 秒自愈 | `s-maxage=60` | 把 TTL 当成「过期即删除」 |
| 边缘在发旧副本 | 完整响应头 | 只对了半句：副本是 asset 层给的，不是边缘自己守的 |
| purge 能解决 | purge API 返回 success | 没查回源那一侧还有几层缓存 |

前三层都有同一个毛病：**用一条听起来对的规则，替代了对这条路径的实际观测。**

第一条是「站上有 immutable」→ 推到「这条路径也是」。第二条是「TTL 是 60 秒」→ 推到「60 秒后一定更新」。第三条稍微接近了，拿到 `REVALIDATED` 和 `Age: 97027`，确认边缘在续期旧副本——但没接着问「这份旧副本每次是从哪儿捞回来的」。答案就是 asset 层，这一问就能提前一天撞上第四层。

第四条是另一类：把「操作成功」当成「结果达成」。API 返回 `success: true` 只说明命令被接受，不说明它够得着问题所在的那一层。

## 八、怎么处理

三条路，按「以后还要不要操心」排：

**1. 根本做法：不删已发布文章的路径。** 合并文章时保留旧 abbrlink，用 301 指向新地址——站上的 `MOVED_PATHS` 就是干这个的，`/posts/e5a71b3c` → `/posts/9ac7ee97/`。301 是源站给出的正常响应，不存在「404 与缓存 200 冲突」这回事，后面一整套问题都不会出现。

**2. 已经删了的：middleware 拦截 + 一次 purge。** 只拦不 purge，边缘旧副本照发；只 purge 不拦，asset 层再把旧正文喂回来。两件一起做，做完就不需要再管。

**3. Cache Rule 对废弃路径 bypass。** 治的是「以后别再缓存这条路径」，不改已有响应，属于防守。zone 级配置，`wrangler` 的令牌够不着，得单独建带 zone 权限的 token。

站上现在：`/posts/ecb6de65/` 返回 404、`cf-cache-status: BYPASS`，那条 200 已经不在了。

## 结论

| 项 | 结果 |
|---|---|
| 源站是否已删 | 是，换 cache key 返回 404 + `no-store` |
| 裸路径为何 200 | 边缘旧副本，`REVALIDATED` 后续期 |
| TTL 是否 60 秒 | 是，但 TTL 不等于「失效即删除」 |
| middleware 能否拦住 | 不能，HIT 时 Functions 不执行 |
| purge 后为何还是 200 | 边缘 `MISS`，Pages asset 层仍有旧 HTML，`Age: 98688` |
| purge 有没有用 | 有用，但只清第一层，必须和 middleware 一起上 |
| 解法 | 不删已发布路径 / middleware + 一次 purge / Cache Rule |

这件事的价值不在于「又发现一个缓存坑」，而在于四次判断的失败方式几乎是同一套：**前三次用通用规则替代了观测，第四次用操作成功替代了结果**。响应头就在那里，三条 curl 就能拿到；回源到底给了什么也在那里，一个 `cf-cache-status` 就能看出来。

这篇接着[《删掉的页面还在返 200：加个 ?cb=1 就 404，问题在缓存键》](/posts/c289c0ac/)往下写。那篇把 `?cb=1` 绕过和 60 秒 TTL 当成了结论，前提是"缓存里那份过期了就会消失"；这里的四层判断说明这个前提不成立——TTL 到期只是回源，不是删除，asset 层那份 HTML 不会自己走。**读到这里为止，以前那篇的结论算被推翻了一层**：query 仍然只能诊断，但"压到 60 秒就够"不成立。

同一种「控制台全绿、实际没生效」的形态，域名绑定也有一份：状态「活动」、证书已启用，路由却不随绑定下发。[《Cloudflare Pages 绑了自定义域名，控制台全绿，访问还是 404》](/posts/522dc513/)
