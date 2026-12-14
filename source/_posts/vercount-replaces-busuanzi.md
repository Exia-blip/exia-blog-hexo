---
title: 总访客数变成「—」：不是代理的问题，是那家服务没了
cover: /img/cover-3.jpg
description: '页面上两个计数长期显示破折号。先怀疑代理、再怀疑 DNS 污染，最后三路交叉验证指向源站下线。换 Vercount 时保留不蒜子的 DOM id，但计数从 0 起，旧数据拿不回来。'
keywords: 不蒜子, Vercount, 统计, DNS, 反代, Cloudflare
categories:
  - 技术
tags:
  - 复盘
  - 前端
abbrlink: e4a93b17
date: 2026-12-15 00:00:08
main_color: '#3a4a52'
---

> 口径锚点（2026-12-15）：不蒜子 `busuanzi.ibruce.info` 的不可达结论来自 2026-12-13 三路实测；本站统计同日改为 Vercount，旧计数为 0 起点，均属当时快照。

侧栏「总访客数 / 总访问量」长期显示 `—`。这个站用的是不蒜子，脚本标签还在，填充没发生。第一反应是代理挡了第三方脚本——这个怀疑看起来很有道理，而且错了。

## 先排除代理

按顺序测 `busuanzi.ibruce.info`：

| 路径 | 结果 |
|---|---|
| 本机直连 | `code=000`，TCP 建不起来 |
| 本机走代理 | `code=000` |
| 境外代理取 | `521`（Cloudflare 源站不可达） |
| `223.5.5.5` DoH | `97.64.23.206` / `104.243.17.131`（IT7 Networks 洛杉矶） |
| `doh.pub` | 同一组 IP |

两路 DoH 应答一致，说明不是 DNS 污染——污染通常表现为不同解析器给不同答案，或者给 Facebook / Twitter 段的 IP（本站 Waline 的 Vercel 域名就吃过这个亏）。这里所有解析器都指向同一对洛杉矶 VPS，而源站返回 521。

再查 `ibruce.info` 主站，200。只有 `busuanzi` 子域挂了：**作者停的是这套统计服务，不是整个域名**。

所以页面上的 `—` 是我们的脚本请求了一个已经不存在的接口，不是浏览器环境的问题。代理替换、换 DNS、清缓存都不会让它回来。

## 换源时保住 DOM 契约

Vercount 的 DOM id 和不蒜子完全兼容：`busuanzi_value_site_uv` / `site_pv` / `page_pv`，容器 id 也一样。这意味着主题模板一个字都不用改，只换脚本地址。

但如果把脚本地址换成 Vercount 的 CDN，等于刚从一个第三方手里脱身、又钻进另一个：它的接口域名 `events.vercount.one` 是外部域，浏览器直连就又受制于解析和可用性。这个站刚因为 `*.vercel.app` 被污染改过一轮，不能重蹈覆辙。见[Waline 改同域反代那次](/posts/2d41b8e6/) 的记录。

最终做法：

- 脚本自托管到 `/js/vercount.js`，只把上游源码里的接口地址改成 `/api/vercount/api/v2/log`；
- 接口走 Pages Functions 同域反代 `functions/api/vercount/[[path]].js` → `https://events.vercount.one/*`；
- 浏览器只碰 `exia.dpdns.org`，不碰任何第三方域；
- 计数必须实时，反代统一 `no-store`，上游 5s 超时，客户端脚本 5s 放弃。

主题配置里 `asset.busuanzi` 指向 `/js/vercount.js`，CSP 里的旧域名一并删掉。

## 拿不回来的部分

新源的计数从 0 开始。不蒜子那几年攒的 PV/UV 留在已经下线的源站上，迁不过来。

这不是可以忽略的细节：任何把「第三方统计」当长期资产的设计，都要接受服务停摆时历史数据归零。本站的应对是把关键数字改成构建期注入的站内数据，不依赖外部接口——不过那是另一套机制了，[调用 API 推 commit 那篇](/posts/e8a1b2c3/) 记的是同一类「把外部依赖收回自己手里」的思路。

诊断这类「显示成 `—`」的问题，顺序很重要：先看请求发到哪、拿到什么，再谈代理和缓存。这次如果停在「大概是代理」，就不会有后面三路 DNS 的交叉验证。
