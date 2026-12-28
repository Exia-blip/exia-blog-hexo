---
title: '按钮套在链接里，onclick 把跳转拦掉了：首页「更多推荐」的一次实点排查'
description: '首页今日卡片上的「更多推荐」点了不跳页，卡片反而淡出。控制台 0 报错，问题既不在 CSS 也不在脚本加载，而是按钮内层一行内联 onclick 先拦掉了父级 <a> 的跳转，再调 hideTodayCard 露出底下 6 张置顶小卡。删掉 onclick、文案改「查看总纲」，事件冒泡回到父级链接，无头 Chrome 实点验证通过。'
keywords: onclick, 事件冒泡, 首页卡片, 安知鱼, 无头浏览器
categories:
  - 技术
tags:
  - Hexo
  - anzhiyu
  - javascript
  - i18n
abbrlink: d3b9e473
date: 2026-12-29 01:05:00
main_color: '#2f5268'
---

首页顶部那张今日推荐卡右下角有个「更多推荐」按钮。点它，不跳页，卡片自己淡出消失了——视觉上像"按钮坏了"。

这类问题最容易先往 CSS 或脚本加载上猜。但控制台 0 报错、DOM 里也确实有按钮，说明代码全跑起来了，只是**跑的不是你以为的那件事**。

## 一、先看 DOM 结构：按钮在 `<a>` 里面

`themes/anzhiyu/layout/includes/top/top.pug` 的 89–97 行，整张今日卡片本身就是一个链接：

```pug
a#todayCard.todayCard(href='/posts/a7c3e91b/')
  ...
  .banner-button(onclick='event.stopPropagation();event.preventDefault();anzhiyu.hideTodayCard();')
    i.anzhiyufont.anzhiyu-icon-arrow-circle-right
    span.banner-button-text= i18n_text('更多推荐')
```

注意按钮那行的 `onclick`：它做了三件事——`stopPropagation()` 阻止事件冒泡到父级 `a#todayCard`、`preventDefault()` 取消默认跳转、然后调 `anzhiyu.hideTodayCard()`。

也就是说，**「更多推荐」从来不是跳转按钮，而是「收起今日推荐卡、展开底下 6 篇置顶推荐」的开关**。按钮文案和行为从一开始就不一致。

## 二、`hideTodayCard()` 到底改了什么

`themes/anzhiyu/source/js/utils.js` 879–888 行：

```js
hideTodayCard() {
  document.querySelector('#todayCard').classList.add('hide');
  const items = document.querySelectorAll('.topGroup .recent-post-item');
  items.forEach(item => { item.style.display = 'flex'; });
}
```

再看 `themes/anzhiyu/source/css/_extra/home_top/top_group_banner.css` 16–31 与 112–115 行：`.todayCard` 是 `position: absolute; z-index: 1`，600×340 铺满整个 `.topGroup`；6 张 `.recent-post-item` 本来就在渲染，只是被这张绝对定位的大卡压在底下。`.hide` 只做 `opacity: 0; pointer-events: none`，不销毁节点。

所以初始看到的是浮在最上层的那张「本站的技术栈与架构总览」大卡；点完按钮，大卡淡出，露出被盖住的 6 张置顶小卡（配置来自 `_config.anzhiyu.yml` 的 `top_group_list`），而按钮随卡片一起消失，没有二次收起入口——刷新首页才复位。视觉上就成了「点了没反应，卡片还没了」。

## 三、无头 Chrome 实点取证据

写一次性脚本开无头 Chrome 访问首页，点 `.banner-button`，对比点击前后 DOM 与控制台异常：

| 项 | 点击前 | 点击后 |
| --- | --- | --- |
| `#todayCard.className` | `todayCard` | `todayCard hide` |
| `#todayCard` opacity | `1` | `0` |
| `.topGroup .recent-post-item` | 6 张（被大卡盖住） | 6 张全部 `display: flex` |
| `anzhiyu.hideTodayCard` | function | function |
| 控制台 / 未捕获异常 | 0 | 0 |

展开的 6 篇依次是：总纲、`pages.dev 跳自有域名`、`朋友圈页面官方后端挂了`、`零成本博客架构`、`用 Hexo + 安知鱼搭一个博客`、`这台机器值得记录的几个配置`。

0 报错直接排除了脚本加载失败和 CSS 冲突，把定位收窄到「事件被有意拦掉了」。这也是《[把诊断写进文章之前，先在浏览器里跑一遍](https://hexnote.cv/posts/14c5dcd4/)》里那条思路的具体一次应用：先看真实 DOM 变化，再读代码。

## 四、修复：删掉 onclick，让事件冒泡回父级

既然父级 `a#todayCard` 本来就指向总纲页 `/posts/a7c3e91b/`，按钮不需要自己拦一遍：

```pug
.banner-button
  i.anzhiyufont.anzhiyu-icon-arrow-circle-right
  span.banner-button-text= i18n_text('查看总纲')
```

`_config.yml` 的 i18n 映射同步把 `"更多推荐": "More picks"` 改成 `"查看总纲": "View overview"`，否则英文站还是会冒出旧文案。`hideTodayCard()` 和 `.todayCard.hide` 的样式保留不动——它们本身没坏，只是不再被这个按钮触发。

改完 `hexo clean && hexo generate`，因为动了 pug 模板，不 clean 会吃旧缓存。

## 五、复验

无头 Chrome 重新实点，确认：

- 点击 `.banner-button` 后 URL 跳到 `/posts/a7c3e91b/`，`#todayCard` 不进入 `.hide` 状态；
- 中文首页按钮文案为「查看总纲」，英文首页为 `View overview`；
- 11 道闸门全绿，中英文产物收录与 `og:image` 正常。

## 六、这类坑的通用判据

按钮套在链接里、又带内联 `onclick`，是最容易被忽略的拦截点：看按钮像有独立功能，实际上父级 `<a>` 才是真正目标，`stopPropagation()` + `preventDefault()` 两行就把跳转吃掉了。排查顺序应当是先查父级标签与内联事件，再查脚本和样式；改文案时也要同步 i18n 表，别只改 pug 一处。
