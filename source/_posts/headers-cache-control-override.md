---
title: '_headers 写对了却没生效：Zone 的 Browser Cache TTL 会重写整个 Cache-Control'
cover: /img/cover-2.jpg
description: '源站返回 no-cache, s-maxage=60，线上看到的却是 max-age=14400。不是 _headers 写错，也不是缓存没刷新——是 Zone 级 Browser Cache TTL 把源站的 Cache-Control 整个换掉了，连 no-cache 都吃掉。这篇记一次完整的定位过程，以及为什么 wrangler 令牌改不了这个设置。'
keywords: Cloudflare, _headers, Cache-Control, Browser Cache TTL, Browser TTL, 缓存, Pages
categories:
  - 技术
tags:
  - Cloudflare
  - 部署
  - 踩坑
series: 缓存与删除
abbrlink: 660efe18
date: 2026-12-06 01:05:03
main_color: '#4b6350'
---

有一段时间我反复调 `_headers`，改一次部署一次，`curl -I` 看到的 `Cache-Control` 始终不是我写的那个。

源站写的是：

```text
Cache-Control: no-cache, s-maxage=60
```

线上拿到的是：

```text
Cache-Control: max-age=14400, s-maxage=60
```

`no-cache` 不见了，`max-age=14400` 不知道从哪冒出来的。改 `_headers` 多少个版本都没用，因为**问题根本不在 Pages 这一层**。

## 一、两个缓存层，两套配置

Cloudflare 在静态站前面叠了两层缓存，配置入口完全分开：

| 层 | 配置位置 | 谁能改 |
|---|---|---|
| Pages 源站响应头 | 仓库里的 `_headers` | 部署产物的人 |
| Zone 级浏览器缓存策略 | CF Dashboard → Caching → Configuration → Browser Cache TTL | 有 Zone Settings 权限的令牌或控制台用户 |

第二层有个叫 "Browser Cache TTL" 的设置。默认值是 **Respect origin**（尊重源站），但很多账号被设成了一个具体时长，比如 4 小时（14400 秒）。

一旦它不是 Respect origin，Cloudflare 会把源站返回的 `Cache-Control` **整个重写**——不是追加 `max-age`，而是用新的值替换掉你写的那一串。实测把 HTML 改成 `no-cache, s-maxage=60` 部署上去，线上依旧是 `max-age=14400`：`public`/`no-cache` 全部消失，`s-maxage` 倒是保留了。

这就是我调了半天没效果的原因：**我在第一层改，第二层每次都给我改回去。**

## 二、为什么 wrangler 令牌改不了

发现根因之后，第一反应是用 API 改设置。试了三条路，全部失败：

```text
PUT /zones/{id}/settings/browser_cache_ttl   → 10000 Authentication error
POST /zones/{id}/rulesets/.../http_request_cache_settings → 10000 Authentication error
POST /zones/{id}/purge_cache                → 10000 Authentication error
```

三把都指向同一个事实：**本站部署用的令牌是 Pages 专用的**（Account / Cloudflare Pages / Edit），对 Zone 资源零权限。CI 里的那把和本地 `wrangler login` 拿到的 OAuth 令牌还不是同一把，但两边都过不了 Zone 设置这道门。

这也顺带回答了"为什么不把权限加上"：部署凭据不应该为了改一次缓存配置就升成 Zone 级。那种配置一年动不了几次，去控制台点两下比长期放大 token 权限安全。

## 三、控制台也不是点一下就完

在 Dashboard 里改 Browser Cache TTL 时，遇到一个更麻烦的情况：**普通登录会话里的修改可能因为跨站安全校验失败而不生效**。

可行的做法是在一个独立的调试窗口里直接调 Dashboard 自己用的 API：

```bash
fetch('https://dash.cloudflare.com/api/v4/zones/<id>/settings/browser_cache_ttl', {
  method: 'PUT',
  headers: {
    'content-type': 'application/json',
    'x-cross-site-security': 'dash',
  },
  body: JSON.stringify({ value: 'respect_origin' }),
})
```

关键在 `x-cross-site-security: dash` 这个头——它是 Dashboard 前端自己带的，普通的 API token 请求没有。这也是为什么 wrangler 令牌走同一条 URL 会返回 10000。

改完之后要验证，别看控制台的绿色提示，直接 `curl`：

```bash
curl -sI https://exia.dpdns.org/ | grep -i cache-control
# 期望：no-cache, no-transform, s-maxage=60（源站原值）
```

实测改成 Respect origin 之后：

- `/`、`/about/` 返回 `no-cache, no-transform, s-maxage=60`，源站原值终于出来了；
- `/css/*`、`/js/*` 仍是 `31536000, immutable`；
- `/img/*` 仍是 `604800`；
- TTFB 0.45–0.48s，没有退化。

**关键是静态资源那两类没受影响。** 这说明 Browser TTL 的重写是全局的，但源站头里带 `immutable` 或明确 `max-age` 的资源，行为跟 HTML 不一样——HTML 用了 `no-cache` 这种"不带 max-age"的指令，最容易被重写吞掉。

## 四、还有一层：`_headers` 同名头是追加

就算 Zone TTL 弄对了，`_headers` 自己也有个坑，很多人卡在这里：

```text
/*
  Cache-Control: no-transform

/posts/*
  Cache-Control: no-cache, s-maxage=60
```

Cloudflare 对**同名响应头是追加，不是覆盖**。上面两条规则命中 `/posts/xxx` 时会拼成：

```text
Cache-Control: no-transform, no-cache, no-transform, s-maxage=60
```

重复指令、语义混乱，浏览器按哪条算就不确定了。

本站的写法是把安全头和缓存头分开管理：

- `scripts/events/cloudflare-headers.js` 生成 `/*` 段，**只放安全头**（HSTS、CSP、X-Frame-Options 等），绝不写 `Cache-Control`；
- HTML 的缓存头按具体路由生成，不用 `/*`；
- 中间件 `noTransform()` 里也做了幂等判断——`Cache-Control` 已经含 `no-transform` 就不再追加。

一句话原则：**`/*` 段里永远不要出现 `Cache-Control`。**

## 五、Pages 的 HTML 还有个反直觉的地方

在 Zone TTL 修好之前，我试过给 HTML 加 `s-maxage=60, stale-while-revalidate=600`，结果 `cf-cache-status` 恒为 `DYNAMIC`，连续四次请求都不缓存。

原因：**Pages 的 HTML 走资产层，不经过 Zone 缓存。** `s-maxage` 对 Pages 生成的 HTML 在那段时间是 inert 的，写了等于没写。

后来加了 Cache Rule，这条才真正生效。但紧接着又踩了一个：

- `stale-while-revalidate=86400`（24 小时）意味着发版后一天内都可能返回旧页；
- Pages 部署**不会主动清 Zone 层的 HTML 缓存**，实测部署完 `Age` 已经走到 288 还在发旧页面。

最后定成 `s-maxage=60`、去掉 SWR：发版后最多一分钟的旧页，可接受。

这条和 Browser TTL 是两件事，但经常被混在一起谈。**Browser TTL 管浏览器缓存多久，s-maxage 管边缘缓存多久，Pages 的 HTML 走的是自己的资产层。** 三层各有各的开关。

## 六、一套排查顺序

以后再遇到"头写对了没生效"，按这个顺序查：

1. `curl -I` 看**线上实际拿到**的值，不要只看 `_headers` 文件；
2. 对比源站产物里的 `_headers`——如果产物和线上不同，问题在 Zone 层；
3. 查 Dashboard 的 Browser Cache TTL 是不是 Respect origin；
4. 查令牌权限，别指望 Pages 令牌能改 Zone 设置；
5. 检查 `_headers` 有没有多条同名规则相加；
6. 最后才检查自己写的那一行对不对。

第 1 步和第 2 步分开做特别重要。它们把"配置错了"和"配置被覆盖了"两种情况区分开——这两种问题的修复方向完全相反，混着查会一直在 `_headers` 里打转。

## 小结

这类问题的传播价值在于**症状和原因隔得太远**：你在仓库里改头，实际被 Cloudflare 的 Zone 设置重写；你有 API 令牌，但令牌恰好管不到那一层；你想用控制台改，会话校验又拦了一下。

记一句话就够了：**源站头与线上头不一致时，先怀疑中间层，别死磕源站。** 在 Cloudflare 这套体系里，"中间层"至少有三层——Zone Browser TTL、Cache Rules、Pages 自己的资产层——每层都有独立的配置入口。
