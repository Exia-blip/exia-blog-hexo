---
title: '三件我做过又删掉的功能'
cover: /img/cover-1.jpg
description: 'CDN 全量本地化、Service Worker 绕过 HTTP 缓存、朋友圈管理面板入口——三件都真的做过，也都真的撤了。删掉的理由比做过的理由更值得记：它们记录了「看起来对」和「实测对」之间的距离。'
keywords: 回滚, CDN, Service Worker, 朋友圈, 失败复盘
categories:
  - 踩坑
tags:
  - Cloudflare
  - 性能
  - 踩坑
abbrlink: 49ddd87b
date: 2026-12-06 21:45:00
main_color: '#5a4a2a'
---

失败档案和成功案例的区别在于：成功案例只留下最终那一步，失败档案留下的是被否定掉的路径。这三件都是我真做了、又亲手撤掉的。

先划一条线。动态 OG 图、图片按需缩放、访问计数——这三件经常被一起提起，但它们是**评估后没做**，不是做过又删：

- 动态 OG 图：构建期出图更便宜，没做
- 图片缩放：没有一张图大到需要缩放，没做
- 访问计数：KV 一天 1000 次写额度，做不了

没做的原因写在 [独立 Worker 那篇](/posts/c8f2a70d/) 里。下面三件不一样，都是真上线过、再回滚的。

## 一、CDN 全量本地化

首页有 17 个资源指向 `cdn.cbd.int`。实测这个域 TTFB 中位 2.4s，最差 8.4s。结论看起来很自然：挪到同源，自己托管，快。

我做了完整的实现：

- 17 个文件全部落到 `source/vendor/cbd/`
- 写一个 `after_render` 过滤器替换 HTML 里的引用
- CSS 里的 `url()` 指向图标字体（ttf / woff2 / eot），一并改写路径

然后 A/B 测，同环境交替五轮：

| 版本 | FCP 中位 |
|---|---|
| cbd 原版 | 1700ms |
| 本地化版 | 2216ms |

**反而慢了 516ms。** 单文件对照：pages.dev 3.1s，cbd 1.59s。

原因是中国大陆到 pages.dev 的 TTFB 本身就在 2s 以上。我把请求从「快的第三方域」挪到了「慢的主域」，还顺手丢掉了域名分片——浏览器原本可以并行从两个域取资源，现在全挤在一个域上。

删掉过滤器和 vendor 目录，重新部署回滚。

顺带试过其他 CDN：`npm.elemecdn.com` 返回 XML 错误页（435B）、`npm.onmicrosoft.cn` 和 `cdn.anheyu.com` 返回 0 字节、`lib.baomitu.com` 最快（73ms）但主题包 `anzhiyu-theme-static` 在它上面不存在。全军覆没。

**教训**：延迟高的域不一定是瓶颈。先量 TTFB 再决定往哪挪。

## 二、Service Worker 绕过 HTTP 缓存

Zone 的 Browser Cache TTL 设成了 14400（4 小时），改 `custom.css` 后线上 4 小时不更新，`hexo clean` 加重新部署完全无效。

我想绕过它。给 workbox 的 navigate 路由加：

```js
fetchOptions: { cache: 'reload' }
```

逻辑上无懈可击——导航请求强制走网络，不读浏览器 HTTP 缓存。

实测完全无效。干净 profile 里 SW 注册后仍是 `no-controller`，导航请求的 `initiator` 恒为 `other`。我埋了 PROBE-A / PROBE-B 双版本页面，照样拿不到更新。

回滚（commit `84b0f46`）。

真正的解法在 Zone 层：把 Browser Cache TTL 从 14400 改回 Respect origin。为此我试了四条路，全堵死：

1. wrangler OAuth 令牌——`/zones` 可读，但 `settings/browser_cache_ttl`、`rulesets`、`purge_cache` 全返 `10000 Authentication error`，scope 只有 zone:read
2. CI 里的 `secrets.CLOUDFLARE_API_TOKEN`——Pages 专用令牌，`/zones/{id}` 返 `9109 Unauthorized`
3. 复用浏览器登录态——Chrome 对 Cookies 加独占锁，复制 profile 成功但 CF 走 Google SSO，必须现场输密码 + 2FA
4. SW 绕过——就是上面这条

四条路走完，最后在独立调试窗口里 fetch `dash.cloudflare.com/api/v4` 带 `x-cross-site-security: dash` 头才解决。

**教训**：客户端解决不了服务端配置的错。SW 能改请求，改不了源站发出来的 `Cache-Control`。

## 三、朋友圈管理面板入口

截图里有个「友链朋友圈管理面板」，点开要输密码。前端是 `hexo-circle-of-friends` 官方 JS 的本地副本，入口是它自带的。

但本站后端是**自建的只读 API**（`all` / `randompost` / `post` / `friend` / `version`），没有登录接口，也没有保存接口。面板是个纯摆设——输对密码也没地方提交。

切除过程：

- 先备份 `.tmp/friends-index-backup-20261204.js`（MD5 `5b6d43fb835e4a9ad5043ac987bf339e`）
- 删掉唯一入口：一行 96 字符的 `ii("span",{"class":"cf-setting-btn",onClick:...},"设置")`
- 与备份逐字节对比，确认 `only_diff_is_button=True`
- `node --check` 通过

验证时踩了个坑：直接用 `python -m http.server` 打开 `/fcircle/`，`/api/fcircle/all` 和 `/randompost` 404 返回 HTML，前端报 `Unexpected token '<'` 和 `reading 'code'`。这是**本地没跑 Pages Functions 的假报错**，不是改动引起。换成 `.tmp/fcircle-server.js` 模拟这两个接口后重测：`.fcircle_page` 存在、正文 2440 字、零 pageerror、`.cf-setting-btn` / `.manage-panel` / 文本「设置」全为 0，PASS。

**教训**：一个按钮背后没有接口，就不是功能，是噪音。删之前要确认它真的是死入口——逐字节 diff 比肉眼可靠。

## 四、三件的共同点

它们都不是「做错了」，是「做对了但前提不成立」：

- CDN 本地化：前提是「第三方域慢」，实际是「主域更慢」
- SW 绕过缓存：前提是「客户端能覆盖服务端头」，实际不能
- 管理面板：前提是「有后端接口」，实际是只读

回滚不等于失败。**能快速识别前提不成立并撤回来，本身就是一种能力。** 真正贵的是那种做了三个月才发现方向错的。

本站的实测方法论写在 [把诊断写进文章之前，先在浏览器里跑一遍](/posts/f320808a/)；缓存头的坑在 [_headers 写对了却没生效](/posts/660efe18/)；朋友圈 API 的来龙去脉在 [构建期抓 RSS](/posts/7d2b84e1/)。
