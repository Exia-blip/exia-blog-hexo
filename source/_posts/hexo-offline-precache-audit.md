---
title: 'hexo-offline 到底预缓存了什么：1.3MB 死资源的来龙去脉'
cover: /img/cover-2.jpg
description: '删掉两个没人引用的主题 GIF 后，Service Worker 清单从 10014 字节缩到 9875。它们唯一的去处是 hexo-offline 的预缓存——每个首次访问都要下载 1.3MB。这篇记录怎么发现、怎么验证、以及一年 immutable 为什么让线上旧副本迟迟不散。'
keywords: hexo-offline, Service Worker, Workbox, 预缓存, immutable, GIF
categories:
  - 技术
tags:
  - Hexo
  - 性能
abbrlink: 8e2d4b7a
date: 2026-12-04 23:25:00
main_color: '#8a6b3f'
---

性能优化最容易做错的一件事：优化了一个没人走的路径。反过来也有——一个没人调用的资源，可能还在每个首次访问时被下载。

## 一、发现：两个 GIF 占了 1.3MB

主题目录里躺着两个老资源：

```
themes/anzhiyu/source/img/loading.gif   724KB  572×454  261 帧
themes/anzhiyu/source/img/friend_404.gif 604KB  658×494  408 帧
```

先查引用面：

```bash
grep -rn 'loading\.gif\|friend_404\.gif' themes/anzhiyu/layout themes/anzhiyu/source source
```

HTML、CSS、业务 JS 里零引用。原因：

- preloader 用的是 `avatar.jpg`，不是 `loading.gif`
- 主题默认 `error_img.flink` 指向 `friend_404.gif`，但被站点 `_config.anzhiyu.yml` 覆盖成 `/img/cover-1.jpg`

按理说这就是两个死文件，删掉即可。但真正决定要不要删的，是另一个地方。

## 二、它们还活着，因为 Service Worker 会拉

`public/service-worker.js` 里出现了这两个路径。来源是 `hexo-offline`：它把 `public/` 下匹配 glob 的文件全部写进 Workbox 预缓存清单。

浏览器实测确认——本地起服务，用真实浏览器导航，Network 面板里看到 Service Worker 主动请求：

```
/img/loading.gif     200
/img/friend_404.gif  200
```

不是「理论上会拉」，是每个首次访问都真的拉了 1.3MB，只是为了往 Cache Storage 里塞两份永远用不到的字节。

## 三、配置里哪些字段是真的

`hexo-offline.config.cjs` 是唯一生效的配置——`_config.yml` 里的 `offline` 段它根本不读。

```js
module.exports = {
  globPatterns: ['**/*.{js,css,png,jpg,jpeg,gif,svg,webp,ico,woff,woff2,ttf}'],
  globIgnores: ['**/sw.js', '**/service-worker.js'],
  maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
  ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],
  runtimeCaching: [ ... ],
  skipWaiting: true,
  clientsClaim: true,
  cleanupOutdatedCaches: true
};
```

三个关键点：

| 字段 | 影响 |
|---|---|
| `globPatterns` 含 `gif` | 两个死 GIF 被纳入预缓存 |
| `maximumFileSizeToCacheInBytes: 10MB` | 724KB / 604KB 远低于阈值，不会被跳过 |
| `globPatterns` 不含 `html` | HTML 不进预缓存，避免发新文章后看到旧页面 |

`maximumFileSizeToCacheInBytes` 是个容易调的参数。调低到 500KB 可以挡住这两个 GIF，但也会挡掉其他大图，而且治标不治本——没人用的资源就该删，不该靠阈值兜。

## 四、三种方案的选择

| 方案 | 做法 | 收益 / 代价 |
|---|---|---|
| A 直接删源文件 | 删两个 GIF，重新 `hexo clean && generate` | 省 1.3MB 预缓存，零代码改动 |
| B 换静帧 WebP | 取一帧转 WebP q75，换新文件名，配置指过去 | 约 10–30KB，保留占位图能力；仍无人调用 |
| C 转 animated WebP | q60 | 约 80–150KB（-80%），但收益不如 A |

选 A。理由很简单：HTML/CSS/JS 零引用，配置已经覆盖了默认指向，留着只是因为主题自带。

## 五、删除后的验证

```bash
rm themes/anzhiyu/source/img/loading.gif themes/anzhiyu/source/img/friend_404.gif
npx hexo clean && npx hexo generate
```

对比：

| 指标 | 删除前 | 删除后 |
|---|---|---|
| 产物文件数 | 220 | 218 |
| `public/img/` 下 GIF | 2 | 0 |
| `service-worker.js` | 10014 B | 9875 B |

HTML/CSS/JS 里对这两个名字的引用数为 0。

后续新增了装备页图，清单涨过一轮。这是**写稿时的快照（2026-12-05）**：11748 字节、138 个条目。

```
svg   56
webp  28
js    19
png   17
jpg    9
css    7
ico    2
gif    0
html   0
```

2026-12-06 复测：`service-worker.js` 13609 字节、160 个条目，分布为 svg 56 / webp 49 / js 19 / png 17 / jpg 10 / css 7 / ico 2。变化来自装备页 25 项从线稿换成 webp 产品图——webp +21、jpg +1，SVG 数量没动（那些线稿源文件仍在 `source/img/equipment/` 里，只是不再被装备页引用）。

GIF 和 HTML 都是 0，符合预期。清单会随每次 generate 变，上面两组数字都不是当前值的承诺。

## 六、运行时缓存和预缓存不是一回事

`runtimeCaching` 管的是**运行时**请求，和预缓存清单是两套逻辑：

```js
{
  urlPattern: ({ request }) => request.mode === 'navigate',
  handler: 'NetworkFirst',
  options: {
    cacheName: 'pages',
    networkTimeoutSeconds: 5,
    expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 7 }
  }
},
{
  urlPattern: /\.(?:png|jpg|jpeg|webp|svg|gif|ico)$/,
  handler: 'CacheFirst',
  options: {
    cacheName: 'images',
    expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 }
  }
}
```

导航走 NetworkFirst，5 秒超时回退缓存；图片走 CacheFirst，200 条 30 天。

`skipWaiting: true` + `clientsClaim: true` 让新 SW 立即接管，`cleanupOutdatedCaches: true` 清掉旧版本缓存。这三件保证发版后用户不会卡在旧 SW 上。

## 七、query 必须忽略

页面里的 CSS/JS 引用带 `?v=<内容哈希>`（见内容哈希那篇）。Workbox 默认只忽略 `utm_` 和 `fbclid`，不认 `v`。

不写 `ignoreURLParametersMatching` 加 `/^v$/` 的话，带 query 的请求和预缓存里的裸路径对不上，会绕过预缓存直连网络——有网时一切正常，断网白屏。

这是第二件「平时看不出、出问题才致命」的配置。

## 八、线上旧副本的尾巴

部署之后发现：

```
curl -I https://exia.dpdns.org/img/loading.gif
→ 200
→ cf-cache-status: HIT
→ Age: 85249
→ Cache-Control: public, max-age=604800
```

源站已删、新 SW 清单已无、业务代码零引用，但边缘还有旧副本。`/img/` 是 7 天缓存，所以最长 7 天自然过期。

当前 wrangler 的 OAuth 令牌不含 Purge 权限，调清理接口会返回鉴权错误。想立刻清只能走控制台。

不影响新访客和功能——新访客拿到的 HTML 不引用它，新 SW 也不预缓存它。只是那两份字节在边缘多待几天。

## 九、结论

审计预缓存的方法：

1. 读 `hexo-offline.config.cjs` 的 `globPatterns`，知道哪些类型会被拉
2. 生成后解析 `public/service-worker.js`，列出实际条目和体积
3. 对体积大、来源可疑的条目查 HTML/CSS/JS 引用面
4. 浏览器 Network 面板确认 SW 真的请求了
5. 删除后对比清单体积和文件数

最值得删的是「体积大 + 零引用 + 被预缓存」三项全中的资源。它们没有收益，只有成本，而且成本按每个首次访问计。
