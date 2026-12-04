---
title: 'Service Worker 替我缓存了 1.3MB 没人要的 GIF'
cover: /img/cover-4.jpg
description: 主题自带的两张 GIF 加起来 1.3MB，HTML 和 CSS 里一次都没被引用，但每个首次访问的浏览器都会把它们下载下来——因为 hexo-offline 生成的 Service Worker 把 public 目录下所有文件都列进了预缓存。这篇记录怎么确认"零引用"、怎么验证流量成本，以及删掉之后要留意的升级坑。
keywords: Service Worker, hexo-offline, 预缓存, GIF, 静态资源, Hexo, 性能优化
categories:
  - 技术
tags:
  - Hexo
  - 性能
  - 缓存
abbrlink: 3a9e6f27
date: 2026-12-04 21:50:00
main_color: '#8a5a44'
---

清理主题资源时翻出两个大文件：

```
724K  themes/anzhiyu/source/img/loading.gif
592K  themes/anzhiyu/source/img/friend_404.gif
```

加起来 1.3MB。名字看着都像有用——一张加载动画，一张友链头像加载失败的兜底图。但查完引用我发现，**它们在本站一次都不会被显示**。

## 先确认"零引用"

判断一个静态文件有没有用，光看名字不行，得看产物。

我在 `public/` 下搜这两个文件名，只看 HTML 和 CSS：

```bash
grep -rl 'loading\.gif\|friend_404\.gif' public --include='*.html' --include='*.css'
```

结果是空的。再往回追到主题源码：

```bash
grep -rn 'loading\.gif\|friend_404\.gif' themes/anzhiyu source scripts
```

只找到两处配置默认值：

```yaml
# themes/anzhiyu/_config.yml
error_img:
  flink: /img/friend_404.gif
```

以及 `merge_config.js` 里同样的默认值。两张图的真实情况：

| 文件 | 尺寸 / 帧数 | 本站实际用什么 |
|---|---|---|
| `loading.gif` | 572×454，261 帧 | preloader 走 `avatar.jpg`（`source: 3`，fullpage + pace），根本不用它 |
| `friend_404.gif` | 658×494，408 帧 | `error_img.flink` 被站点配置覆盖成 `/img/cover-1.jpg` |

覆盖项在 `_config.anzhiyu.yml`：

```yaml
error_img:
  flink: /img/cover-1.jpg
```

也就是说，**主题默认会用的图，本站早就换掉了；主题不用的那张，还老老实实躺在资源目录里**。

## 那它们怎么会被下载

HTML/CSS 零引用，不代表浏览器不下载。搜整个 `public/` 时，这两个名字出现在了 `service-worker.js` 里——各一次。

`hexo-offline` 生成 Service Worker 的逻辑是扫描 `public` 目录，把**所有静态文件**写进预缓存清单。它不关心这个文件有没有被页面引用，只关心它存不存在。于是：

- 用户第一次访问 -> SW 安装
- SW 安装 -> 预缓存清单里的每个文件都拉一遍
- 清单里有这两张 GIF -> 1.3MB

我起了一个本地文件服务器，用真实浏览器打开首页，日志直接坐实了这件事：

```
GET /img/loading.gif    200
GET /img/friend_404.gif 200
```

每轮导航都会请求一次。不是"可能浪费"，是**确定浪费**，而且发生在访客最在意的首屏加载阶段——SW 预缓存是后台并发拉的，但流量和磁盘写入都是实打实的。

## 三个方案，选最省事的

| 方案 | 做法 | 代价 |
|---|---|---|
| A. 直接删 | 删源文件，重新生成 | 零代码改动，sw 清单自动瘦身 |
| B. 静帧替换 | 各取一帧转 WebP q75，换新文件名 | 约 10–30KB，但依然没人用 |
| C. 动图压缩 | 转 animated WebP q60 | 约 80–150KB，省 80%，可没人会看 |

既然业务代码零引用，B 和 C 都是给不存在的用户做优化。选 A。

## 删除与验证

删的是源文件，不是产物：

```bash
rm themes/anzhiyu/source/img/loading.gif \
   themes/anzhiyu/source/img/friend_404.gif

npx hexo clean && npx hexo generate
```

结果：

| 指标 | 改前 | 改后 |
|---|---:|---:|
| 产物文件数 | 220 | 218 |
| `service-worker.js` | 10014 字节 | 9875 字节 |
| `public/img/*.gif` | 2 个 | 0 |

sw 只小了 139 字节，因为清单里存的只是两个路径字符串。真正的收益不在这 139 字节，而在访客不再下载那 1.3MB。

## 两个不能忘的坑

**第一，`/img/` 走一年 immutable。** 站点的 `_headers` 给图片设了长期强缓存。任何换图操作都必须**换文件名**——同名路径下客户端永远拿缓存里的旧图，连条件请求都不会发。这次是删除，不涉及替换，但如果将来真要给友链页加兜底图，记得用新名字。

**第二，主题升级会把默认值带回来。** `themes/anzhiyu/_config.yml` 和 `scripts/events/merge_config.js` 里 `error_img.flink` 的默认值仍然是 `/img/friend_404.gif`。本站靠 `_config.anzhiyu.yml` 的覆盖项才没有引用它。升级主题后要确认这条覆盖还在，否则 `onerror` 的兜底会指向一个不存在的文件——图挂了还是小事，控制台多一堆 404 会干扰真正的问题排查。

## 收尾

Service Worker 的预缓存不是免费的，而且它的默认行为是"**缓存所有文件**"，不是"缓存用到的文件"。对静态博客来说，这意味着主题里任何一个遗留素材都会变成每个访客的流量成本。

定期扫一遍 `public/` 里没人引用的大文件，比事后纠结 gzip 级别有用得多。这次两分钟的清理，省掉的是每个新访客 1.3MB 的无谓下载。
