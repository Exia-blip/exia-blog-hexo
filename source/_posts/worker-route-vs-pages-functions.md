---
title: 'Worker route 和 Pages Functions 撞在同一条路径上，谁赢'
cover: /img/cover-1.jpg
description: '同一个 zone 里 Worker route 优先于 Pages Functions——这句话只对了一半。它只在 pattern 命中的路径上优先，没命中的照常落到 Pages。真正难查的是写宽了抢走别人的接口，以及 route 把 _middleware.js 的 301 悄悄吃掉。这篇用短链 Worker 和朋友圈接口的共存实例讲清边界与验证方法。'
keywords: Cloudflare Workers, Pages Functions, route, middleware, 短链, zone
categories:
  - 技术
tags:
  - Cloudflare
  - 部署
  - 踩坑
series: Cloudflare 部署
abbrlink: 820442d2
date: 2026-12-06 01:05:10
main_color: '#3c5a5a'
---

官方文档里那句"Worker routes take precedence over Pages deployments"很容易读成"建了 Worker，整个域都归 Worker 管"。实际不是。本站同时跑着一个短链 Worker 和一套 Pages Functions，两边在同一个 host 上共存了很久，撞过一次，差点又撞第二次。

先把规则说准确：

> 在同一个 zone 里，**Worker route 的优先级高于 Pages 项目，但只对命中 pattern 的请求生效**。没命中的路径照常进 Pages，走 `functions/_middleware.js`，再读静态文件。

这句话本身不复杂。复杂的是 pattern 怎么写才算"恰好命中"，以及你怎么知道一次 404 到底是哪一层给的。

## 一、本站的两条 route

短链 Worker 的 `wrangler.jsonc`：

```jsonc
"routes": [
  { "pattern": "exia.dpdns.org/s/*",     "zone_name": "exia.dpdns.org" },
  { "pattern": "exia.dpdns.org/api/link*", "zone_name": "exia.dpdns.org" }
]
```

 Pages 这边同时有：

- `functions/api/fcircle/[[path]].js` → 朋友圈接口 `/api/fcircle/*`
- `functions/_middleware.js` → 全站 301、404 纠正、响应头、压缩

所以同一个 host 上实际存在三种东西：Worker route 抢走的两段前缀、Pages Functions 管的一段接口、其余静态文件。

## 二、第一次撞：`/api/link*` 写宽了会怎样

第二条 pattern 我一开始写成 `exia.dpdns.org/api/*`，理由是"反正都是接口，放一起好记"。

部署成功，短链正常。看起来一切都很对——直到有人打开 `/fcircle/`。

朋友圈页面拿到了短链 Worker 那句纯文本：

```text
shortlink worker
```

而不是原本的 JSON。原因是 `/api/fcircle/version` 被 `api/*` 抢走了，前端拿到一个字符串再去读 `.code`，直接抛 `Cannot read properties of undefined (reading 'code')`，整页白屏。

**这类冲突的隐蔽之处在于：没有人"做错"什么。** Worker 的日志正常，Pages 的部署正常，`wrangler deploy` 输出里绑定和路由全绿。唯一的信号是"某个不相干的页面突然坏了"，而它在几分钟甚至几小时后才有人访问。

## 三、怎么判断请求被谁接走了

最有效的手段是看**返回体形态**，不是看状态码：

| 现象 | 结论 |
|---|---|
| `/api/fcircle/version` 返回 `{"version":"static-1.0"}` | 正确，Pages Functions 处理 |
| 返回 `shortlink worker` 纯文本 | Worker 抢走了 |
| `/s/zzzzzz` 返回博客那个带主题样式的 404 页 | route 没生效，请求还在走 Pages |
| `/s/zzzzzz` 返回纯文本 `短链不存在` | 正确，Worker 处理 |

这套检查的价值在于它能区分两个方向相反的故障：一个是抢多了，一个是没抢到。二者配置上只差一个字符，但排查方向完全不同。

固定跑这五条：

```bash
# 短链创建 / 跳转
curl -s -X POST https://exia.dpdns.org/api/link \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com"}'
curl -sI https://exia.dpdns.org/s/<code> | head -3

# 未授权与不存在
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://exia.dpdns.org/api/link -d '{}'
curl -s https://exia.dpdns.org/s/zzzzzz

# 最关键的一条：确认没抢走 Pages 的接口
curl -s https://exia.dpdns.org/api/fcircle/version
```

最后一条必须放进发布后的固定检查里。前四条全绿也不能证明 pattern 没写宽——只有它专门验证"别人还能正常工作"。

## 四、第二次险些撞：route 吃掉 301

`functions/_middleware.js` 的开头有一段 host 判断：

```js
if (url.hostname !== LEGACY_HOST) {
  const moved = movedTarget(url.pathname);
  if (moved) return Response.redirect(CANONICAL_ORIGIN + moved, 301);
  // ...
}
```

所有旧路径的 301——`/rss.xml` → `/atom.xml`、旧分类、旧文章——都靠这段代码。如果哪天短链 route 写成 `exia.dpdns.org/*`，这些请求会先被 Worker 接走，`_middleware.js` 根本没机会执行。表现是"所有 301 突然失效"，而且因为 Worker 的兜底返回 200 纯文本，搜索引擎会把它当正常页收录。

这说明一件事：**route 和中间件不是两套独立的路由，它们会互相覆盖。** 设计时必须把两边已占用的路径列成一张表，改任何一边都对着表看一遍。

本站现在的表：

| 路径前缀 | 归属 | 处理者 |
|---|---|---|
| `/s/*` | Worker | KV + 302 |
| `/api/link*` | Worker | 创建与元数据 |
| `/api/fcircle/*` | Pages Functions | 朋友圈分发 |
| 其他所有路径 | Pages | `_middleware.js` → 静态文件 |

这张表比任何文档都管用。它回答的问题是"这条路归谁"，而不是"这段代码怎么写"。

## 五、预览部署的坑

还有一个不常被提到的问题：**Worker route 是按 host + pattern 匹配的，它不区分 Production 和 Preview 部署。**

本站的 `exia-blog.pages.dev` 会 301 到正式域，预览部署是 `<hash>.exia-blog.pages.dev`。如果 Worker route 绑定的是 `*.exia-blog.pages.dev/s/*`，预览环境里的短链也会走生产 Worker，读写同一份 KV namespace。

后果是：你在预览里试着"创建一条测试短链"，实际往生产 KV 写了一条数据。

避免的办法很直接——**route 只绑正式域的精确 host**，不绑通配。本站的两条 route 都写了 `exia.dpdns.org`，没有 `*.`，预览部署不会被接管。代价是预览环境里短链不可用，但那正是我们想要的行为。

## 六、为什么不用 Pages Functions 全包了

有人会问：既然 Functions 也能写路径路由，为什么不把短链也放进去，省掉一层 Worker？

能，但有三个具体代价：

1. **部署粒度**：改短链里一行代码，要重传整站产物。本站 @@SITE_FILES@@ 个文件，一次部署十几秒，还会产生一个新的 Production 部署记录；
2. **定时任务**：短链将来要做过期清理，Functions 没有 Cron Triggers；
3. **KV 绑定方式**：Direct Upload 的 Pages 项目，绑定是在 dashboard 配的，不在 `wrangler.jsonc` 里，改起来没有版本记录。

Worker 的 `wrangler deploy` 只传脚本，2~3 秒，不影响博客版本。这些差异在《独立 Worker 什么时候才值得建》里展开过，这里只说与路由相关的部分：**一旦决定拆出 Worker，就必须同时接受两条执行链共存，route 边界是新的维护成本。**

## 七、一个排查顺序

出问题时按这个顺序查，能省掉大量瞎猜：

1. **确认请求进了哪一层**：看响应体形态、响应头里的 `Server`，对照上面那张表；
2. **确认 pattern 的精确写法**：`api/link*` 和 `api/*` 差一个 `/`，前者只匹配以 `link` 开头的路径，后者匹配整个 api 空间；
3. **确认 route 绑的 host**：有没有把预览域也包进去；
4. **确认 Pages 侧的中间件有没有被跳过**：用一条已知的 301 路径试，看状态码是不是真 301；
5. **最后才看代码逻辑**。

第 5 步放最后是有意的。这类故障的代码基本没动过，变的是路由归属。先看代码会浪费最多时间。

## 小结

Worker route 和 Pages Functions 的关系不是"谁替代谁"，而是**同一层里的两段分区**。优先级规则只在自己的分区里成立。

三条经验：

- pattern 写到**刚好够用**为止，`api/link*` 不要写成 `api/*`；
- 维护一张"路径 → 归属"表，改任一侧都对着看；
- 发布后固定验证"没抢走别人的路径"，比验证自己那条路径正常更重要——抢多了不会报错，只会让别的功能悄悄坏掉。

什么时候该把逻辑搬去独立 Worker、而不是继续留在 Functions 里，写在 [《独立 Worker 什么时候才值得建》](/posts/c8f2a70d/)；本篇解决的是"两者共存时谁接管哪段路径"。
