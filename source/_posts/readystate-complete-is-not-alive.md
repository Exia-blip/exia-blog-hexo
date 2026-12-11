---
title: 'readyState 不是 complete，不等于页面挂了'
cover: /img/cover-4.jpg
description: '首页首访转三秒然后自动刷一下，原因在 preloader 的一行兜底判据：用 readyState !== complete 判断「卡住」。interactive 阶段正文已经可见，只是外部脚本没下完。把性能问题当故障处理，就会 reload 一次根本没坏的页面。'
keywords: readyState, preloader, load 事件, 自动刷新, 判据误判
categories:
  - 技术
tags:
  - 前端
  - 方法论
  - 踩坑
abbrlink: a3f8c2e1
date: 2026-12-12 00:02:00
main_color: '#2a3a4a'
---

打开首页，骨架屏转三秒，页面闪一下，再正常显示。第二次打开就没这事。

浏览器没问题，CDN 没问题。是主题自己的 preloader 主动 reload 了一次。

## 一、全站唯一一个会自动刷新的地方

`themes/anzhiyu/layout/includes/loading/fullpage-loading.pug` 里有段兜底：

```js
timer = setTimeout(() => {
  timer = null;
  const stuck = document.readyState !== 'complete';
  finish(true);
  if (!stuck || interacted) return;
  setTimeout(() => location.reload(), 400);
}, MAX_WAIT);
```

`MAX_WAIT` 来自 `_config.anzhiyu.yml` 的 `preloader.max_wait: 3000`。

先排除别的可能：Service Worker 没注册，中间件只在 `pages.dev` 域名上做 301，正式域首页不走跳转，右键菜单里的 `location.reload` 需要用户点。全仓库搜索自动刷新触发点，只有这一处。

所以问题收敛到一个判断：**三秒时 `readyState !== 'complete'` 到底说明了什么。**

## 二、这行判据错在哪个层级

`document.readyState` 有三个状态：

| 状态 | 含义 | 正文可见？ |
|---|---|---|
| `loading` | HTML 还在解析，DOM 没建完 | 否 |
| `interactive` | DOM 建完了，但 `load` 还没触发 | 是 |
| `complete` | `load` 触发了，所有资源加载完 | 是 |

「页面挂了」对应的是第一种：连 DOM 都没解析出来，用户看到的是空白或半截骨架屏。

而 `!== 'complete'` 把第二种也算进去了。`interactive` 阶段正文已经渲染，用户能读能点，只是几个外部脚本还没下完。这时候 reload，等于因为「配菜上得慢」把已经吃上的主食端走重来。

判据的语义和执行动作不匹配：想检测「页面没法用」，实际检测的是「页面还没完全加载完」。后者不是故障，是常态。

## 三、首页为什么必然命中

`load` 事件要等所有同步资源加载完。抓一份线上首页 HTML，统计外链脚本：

```bash
curl -s "https://exia.dpdns.org/" -o home.html
grep -oE '<script[^>]*src="https?://[^"]*"[^>]*>' home.html \
  | grep -vE 'async|defer|type="module"' \
  | sed -E 's/.*src="([^"]*)".*/\1/'
```

六个，全在 `cdn.cbd.int`，没有一个带 `async` 或 `defer`。逐个实测：

```
fancybox.umd.js    ttfb=2.63s  total=3.22s
lazyload.iife.js   ttfb=2.24s  total=2.24s
qrcode.min.js      total=1.94s
pjax.min.js        total=1.48s
snackbar.min.js    total=0.98s
accesskey.js       total=1.00s
```

最慢的 `fancybox.umd.js` 单文件 3.22 秒，已经超过 3000ms 阈值。六个串行排队，`load` 只会更晚。

所以首访必然命中：不是偶发抖动，是阈值和正常加载时长重叠。

## 四、为什么不把 max_wait 调大

最省事的改法是 `max_wait: 3000` 改成 `8000`。不对，两个原因：

1. 骨架屏会多挂五秒，用户看到的是「这个站好慢」，比闪一下更糟；
2. 网络更慢的环境照样超阈值，问题只是被推到下一次。

阈值类参数和判据类参数要分开看。阈值决定「等多久」，判据决定「等到时该做什么」。这里错的是判据：等到三秒时页面已经能用了，就不该执行 reload。

## 五、修法

一行：

```js
const stuck = document.readyState === 'loading';
```

`max_wait` 保持 3000 不动。三秒后放行正文是合理的产品行为——骨架屏不该无限等下去；但它只该「撤掉遮罩」，不该「重新加载」。

改完重新 `hexo clean && hexo generate`，检查产物里是新的判据，跑完全部闸门，然后提交。

## 六、这类错误为什么难查

从用户视角看，这是一个「闪一下」的视觉问题，不是错误日志里的异常。没有报错，没有 4xx，没有超时告警。所有监控都是绿的，因为每个资源最终都加载成功了。

真正的问题是**把生命周期状态和健康状态混用**。`readyState` 描述的是「加载到哪一步」，不是「页面能不能用」。这两个概念在快网下几乎等价——几百毫秒内走完 `interactive` 到 `complete`，看不出区别；一旦某个资源慢下来，差异就变成一次多余的刷新。

判据写宽一点在快网下永远测不出来，只有慢网和冷缓存才暴露。这类 bug 的复现条件恰好是开发环境最难模拟的那一组。

判据误报的另一组实例，见[《审计脚本第一版命中 30 条，八成是误报》](/posts/4a7c1e93/)；这条线在[总纲](/posts/91bbdc4e/)里归到「判据被推翻」那一类。刷新只发生一次的另一个原因，写在[《只刷一次的 bug 最难查》](/posts/b74e9d36/)。
