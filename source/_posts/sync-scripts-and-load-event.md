---
title: 六个同步脚本拖住 load，但答案不是给它们全加 defer
cover: /img/cover-4.jpg
description: '定位首访自动刷新时，最先想到的改法是给六个外链脚本加 async/defer。查完依赖关系发现不能无脑加：pjax 与灯箱有初始化顺序，lazyload 要赶在图片进入视口前就位。最后修的是读取 load 状态的判据，不是加载策略。'
keywords: async, defer, load 事件, 第三方脚本, 性能诊断
categories:
  - 技术
tags:
  - 前端
  - 性能
  - 技术决策
abbrlink: c25a7f18
date: 2026-12-12 00:06:00
main_color: '#2a3a3a'
---

定位到六个同步脚本把 `load` 拖过 3 秒后，第一反应是给它们全加 `defer`。没有这么做。

## 一、这六个脚本在做什么

从线上首页 HTML 里筛出所有没有 `async`/`defer` 的外链脚本：

```bash
curl -s "https://exia.dpdns.org/" -o home.html
grep -oE '<script[^>]*src="https?://[^"]*"[^>]*>' home.html \
  | grep -vE 'async|defer|type="module"' \
  | sed -E 's/.*src="([^"]*)".*/\1/'
```

六个，用途各不相同：

| 脚本 | 作用 | 依赖特征 |
|---|---|---|
| `fancybox.umd.js` | 图片灯箱 | 要在图片节点出现后绑定 |
| `lazyload.iife.min.js` | 图片懒加载 | 要在懒加载图片进入 DOM 后初始化 |
| `qrcode.min.js` | 分享二维码 | 被点击时才用，无启动顺序要求 |
| `pjax.min.js` | 站内无刷新跳转 | 要接管页面内链接，初始化时机敏感 |
| `snackbar.min.js` | 轻提示 | 被其他脚本调用 |
| `accesskey.js` | 快捷键 | 独立运行 |

前两个和 pjax 都涉及「在什么时候初始化」，不是随便挪个加载时机就完事。

## 二、async 和 defer 不是一回事

- `async`：下载完立刻执行，多个脚本之间**不保证顺序**；
- `defer`：下载并行，按文档顺序在 DOM 解析完后执行，且一定在 `DOMContentLoaded` 之前。

`pjax.min.js` 和 `snackbar.min.js` 有先后依赖，`async` 会把顺序打乱。`defer` 保序，但把执行推到 DOM 解析完之后——pjax 的初始化时机跟着变了，是否影响页面内跳转，必须回归验证，不能凭「应该没事」。

更麻烦的是 `lazyload` 和 `fancybox`：一个负责把图片真正加载出来，一个负责给图片绑灯箱。这两个的初始化时机如果错位，表现是「有的图点不开」，而且只在特定页面、特定加载顺序下出现。

所以这六个脚本不是不能改，是改完必须重新验证整条交互链。**为了消掉一次多余的刷新，去动六个有依赖关系的脚本，风险收益不对等。**

## 三、耗时是怎么测出来的

不靠猜，也不靠看瀑布图猜哪条线长。直接逐个测：

```bash
for u in $(grep -oE '<script[^>]*src="https?://[^"]*"' home.html \
  | sed -E 's/.*src="([^"]*)".*/\1/'); do
  printf "%-48s " "$(echo "$u" | sed 's|.*/||')"
  curl -s -o /dev/null -w "ttfb=%{time_starttransfer}s total=%{time_total}s\n" --max-time 15 "$u"
done
```

`ttfb` 和 `total` 要分开看：

- `time_starttransfer` 是首字节时间，反映 CDN 调度和源站响应；
- `time_total` 含下载完成，才是阻塞 `load` 的时间。

这次 `fancybox.umd.js` 的 `ttfb=2.63s`、`total=3.22s`，说明慢的不只是传输，还有 0.6 秒的内容下载。如果只看 TTFB 会低估它对 `load` 的影响。

`curl` 测的是单次独立请求，浏览器实际并发下载六个脚本时会有连接复用和竞争，绝对值和浏览器里不完全一致。但用来找「谁慢到离谱」足够——3.22 秒和 0.98 秒之间的差距不是测量误差。

另一个坑：`fetch` 的 Performance API 拿不到 `time_starttransfer`，只有 `responseStart`。要看 TTFB 就得用 curl 的 `-w`，别用 Node 的 `fetch` 造一个近似值。

## 四、load 不是性能指标

`load` 事件是一个**生命周期标志**：所有初始资源下载完成。它不代表「用户可以读」，也不代表「交互可用」。

现代性能度量早就不用 `load` 了：

- FCP：首次内容绘制，正文开始可见；
- LCP：最大内容绘制，主要内容到位；
- INP：交互响应性。

这些指标都可能在 `load` 之前就达标。拿 `load` 当「页面活了没有」的判据，等于拿一个对用户体验没有直接意义的事件做健康检查。

这次的 bug 正是这么来的：preloader 用 `readyState === 'complete'`（等价于 `load` 已触发）判断页面是否卡住。`load` 慢说明资源慢，不说明页面挂了。资源和页面健康之间画等号，是判据设计层面的问题。

想理解「性能指标到底该信哪个」，[总纲](/posts/91bbdc4e/)里把已经结案的性能项单列了一节：那些指标达标后就不该再动的因素，和这次这种判据写错的 bug，处理方式完全不同。

## 五、最终改的东西

没有动那六个脚本，没有调 `max_wait`，只改了一行判据：

```js
const stuck = document.readyState === 'loading';
```

脚本加载策略是另一个话题——真要优化首屏，应该让 `fancybox` / `qrcode` 这类非首屏依赖按需加载。但那是性能优化，该在 LCP 数据说明有收益时再做，不该在修 bug 时顺手带上。

一次只改一件事。改判据解决刷新问题，改加载策略解决性能问题，混在一起改完就分不清是哪个生效。这条纪律在[《我给五道闸门加自检，第一次跑就红了》](/posts/2cf25e7a/)里写过一遍：闸门要能单独证伪每一个假设。

[首访自动刷新的完整因果链](/posts/a3f8c2e1/)和[只刷一次为什么反而难查](/posts/b74e9d36/)是这件事的另外两半。
