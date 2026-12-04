---
title: '内容哈希四件套：改了 CSS 为什么用户还是旧样式'
cover: /img/cover-2.jpg
description: 'CSS 与 JS 走一年强缓存，靠的是页面引用上的版本哈希参数。这件事需要构建脚本、响应头、Service Worker 和 CI 闸门四处同时配合，少一处就会出现改了样式用户一年看不到、或者离线白屏。这篇记录四件套各自负责什么、彼此怎么咬合，以及线上裸 URL 命中旧缓存的实测。'
keywords: Cloudflare, 内容哈希, Cache-Control, Service Worker, Hexo, immutable, CI
categories:
  - 技术
tags:
  - Hexo
  - Cloudflare
  - 性能
abbrlink: a3d7f2e1
date: 2026-12-04 22:50:00
main_color: '#2f6f8f'
---

改完样式、`hexo generate` 通过、部署成功，用户刷新还是旧样式。这种问题通常不是改错了，而是缓存键没变。

本站的解法是把 CSS/JS 的 URL 变成随内容变化的地址：`/css/index.css?v=9f3c1a2b7d`。内容一改哈希就变，旧缓存自然失效，不需要手动清 CDN。听起来简单，落地要四个地方同时正确。

## 一、起因：zone 级 TTL 会吃掉源站的 Cache-Control

Cloudflare 的 Browser Cache TTL 曾经是 14400 秒。它的行为不是「给个上限」，而是**把 HTML 的整个 `Cache-Control` 重写**：

```
源站   no-cache, s-maxage=60
线上   max-age=14400, s-maxage=60
```

`no-cache` 被吃掉，`public` 也被吃掉。后果是发版后最多四小时，回访用户还在用旧 HTML，自然也用旧脚本。

改 zone 设置需要 `Zone Settings:Edit` 权限，wrangler 的 OAuth 令牌没有；CI 用的 Pages token 也没有。两条 API 路径都试过，返回 10000 / 9109。所以最后的解法是绕开权限：**让 URL 自己变**。

后来 zone 侧 `browser_cache_ttl` 改成了 0（Respect Existing Headers），HTML 恢复 `no-cache, s-maxage=60`。但 CSS/JS 的一年 immutable 策略保留了下来——它本身是对的，前提就是哈希四件套齐全。

## 二、第一件：构建期挂哈希

`scripts/events/asset-version.js` 做两件事：

1. 扫描 `public/{css,js,anzhiyu}` 下所有 `.css` / `.js`，算 MD5 取前 10 位，得到 URL → hash 的映射。
2. 遍历 `public/` 下所有 HTML，把本地绝对路径的 `href` / `src` 改成 `?v=<hash>`。

```js
const REF_RE = /(href|src)="(\/(?:css|js|anzhiyu)\/[^"?#]+\.(?:css|js))"/g;
const hash = crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
```

正则刻意只匹配本地绝对路径：外链、协议相对地址、已经带 query 的引用都不动，避免重复挂 `?v=`。

**关键在挂载时机**：

```js
hexo.on('exit', applyVersion);
```

挂 `after_generate` 不行。Hexo 8 在那个阶段路由文件还在异步落盘，脚本改完 34 个页面，产物里一个都没留下——日志报成功，文件没变化。`exit` 是 CLI 收尾阶段，`public/` 已经全部写完，改写才稳。

这条坑不只影响哈希脚本。任何要改写产物或写 `_headers` 的后处理，都挂 `exit`。

## 三、第二件：响应头敢给一年

`public/_headers` 里 CSS/JS 是这么写的：

```
/css/*
  Cache-Control: public, max-age=31536000, immutable

/js/*
  Cache-Control: public, max-age=31536000, immutable
```

敢给一年，是因为 URL 已经绑定内容。文件改了 URL 就改，浏览器和边缘缓存会当成全新资源，不存在「用户拿着旧缓存一年」的风险。

这里还有个 Cloudflare 的细节：**多条规则命中同一路径时是追加，不是覆盖**。所以不能用 `/*` 统一设 Cache-Control，否则会和下面的目录规则拼成：

```
max-age=60, ..., max-age=31536000
```

重复指令的行为未定义，轻则失效重则 502。本站只对具体目录写规则，HTML 页面逐目录列 `no-cache, no-transform, s-maxage=60`。

## 四、第三件：Service Worker 要认这个 query

`hexo-offline.config.cjs`：

```js
ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],
```

Workbox 默认只忽略 `utm_` 和 `fbclid`。不把 `v` 加进去，带 `?v=` 的请求会被当成不同 URL，**绕过预缓存直连网络**——有网时看不出问题，断网就白屏，因为预缓存里躺着的是不带 query 的那一版。

这件的隐蔽性最高：前两件做完，本地测一切正常，只有断网才暴露。

## 五、第四件：CI 闸门拦裸引用

`tools/verify-asset-version.js` 在发布前扫一遍产物 HTML，只要发现不带 `?v=` 的 CSS/JS 引用就直接 `process.exit(1)`。CI 里的位置在建完之后、发布之前：

```yaml
- name: Build
  run: npx hexo clean && npx hexo generate
- name: Verify asset versioning
  run: node tools/verify-asset-version.js
- name: Publish
  uses: cloudflare/wrangler-action@v4
```

脚本放在 `tools/` 而不是 `scripts/`：Hexo 会把 `scripts/` 下的文件当插件加载，顶层 `process.exit` 会直接把构建进程干掉。

四件套的关系：

| 组件 | 负责 | 缺了会怎样 |
|---|---|---|
| `asset-version.js` | URL 随内容变 | 一年缓存锁死旧样式 |
| `_headers` | 允许长缓存 | 每次回访都要 revalidate |
| `hexo-offline` | query 不参与缓存键 | 断网白屏 |
| CI 闸门 | 防止前三者漏跑 | 某次发版静默退回裸引用 |

## 六、线上实测：裸 URL 和带哈希 URL 是两个世界

部署后做验证时撞到一个很直观的现象。用裸 URL 请求：

```
curl https://exia.dpdns.org/js/search/local-search.js
→ 9255 字节，没有修复标记
```

带上 HTML 里实际引用的哈希：

```
curl "https://exia.dpdns.org/js/search/local-search.js?v=1dfa5dedc9"
→ 9624 字节，与本地产物逐字节一致
```

朋友圈脚本同理：裸 URL 比本地多 96 个字符（管理面板入口还在），带 `?v=d06bfab8e9` 的才是新版。

一开始以为是部署失败。实际原因是边缘旧副本还没过期，而**页面引用的从来都是带哈希的版本**——用户永远拿到新文件，裸 URL 只是我们测试时自己造出来的地址。这也是为什么 CI 闸门值得存在：只要有一次哈希没挂上，裸 URL 就会成为真实用户访问的地址，一年缓存立刻变成长久故障。

## 七、结论

缓存失效有三条路：改文件名、改 URL query、主动清除。本站选第二条，因为它可以完全在构建期自动化，不依赖任何控制台权限，也不需要在发版流程里记着「这次要 Purge」。

代价是四个文件必须保持一致。所以它们被写进同一个 CI 流程，任何一环断了都在发布前报错，而不是等用户反馈。
