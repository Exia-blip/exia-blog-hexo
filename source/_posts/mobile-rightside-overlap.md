---
title: '390px 下悬浮按钮压住正文 27px，我选择整列隐藏'
cover: /img/cover-4.jpg
description: '安知鱼主题右侧那列齿轮、评论、回顶按钮，在 390px 视口下会压住正文右侧 27px。右侧可用空隙只有 16px，35px 宽的按钮无论怎么摆都会盖字。这篇给出实测几何数据、隐藏整列的决定，以及把三个功能迁到顶栏和侧边栏的做法。'
keywords: 移动端, 响应式, 安知鱼, rightside, CSS, 390px
categories:
  - 技术
tags:
  - Hexo
  - CSS
  - 移动端
abbrlink: 2e7b95d1
date: 2026-12-04 22:20:00
main_color: '#6a4a5a'
---

在手机上看自己博客的文章，正文右侧总有一小块字被盖住——不是覆盖层，是那列常驻的悬浮按钮：齿轮、评论、回顶，三个圆钮竖着排在屏幕右边。

这是安知鱼主题自带的 `#rightside`，桌面端靠右边缘很自然，移动端就出问题了。

## 量一下到底压了多少

不靠肉眼，直接在浏览器里读计算样式和 `getBoundingClientRect()`：

```js
const bodyRight = document.querySelector('.post-body').getBoundingClientRect().right
const sideLeft = document.getElementById('rightside').getBoundingClientRect().left
```

390px 视口下的结果：

| 量 | 值 |
|---|---:|
| 正文内容右边界 | 372px |
| `#rightside` 左边缘 | 345px |
| 重叠 | **27px** |
| 正文右侧可用空隙 | 16px |

那 16px 是正文容器的 padding。按钮本身约 35px 宽——**没有位置可放**。

再看 `#rightside` 为什么落在 345px：主题 `main.js` 在滚动后给它写了：

```js
rightside.style.transform = 'translateX(-58px)'
```

桌面端这个位移是配合侧栏展开做的动画，移动端没做适配，直接沿用了。于是按钮从贴边位置往左挪了 58px，正好压进正文。

## 为什么不能只挪位置

试过两个方案，都不成立：

- **贴右边缘**：按钮宽 35px，贴边后左边缘在 355px，正文右界 372px——还是压 17px，而且按钮右半截会超出视口被裁掉。
- **往下挪**：悬浮列的位置是 `bottom` 定位，往下只会挡住页脚和评论区。

根子是空间不够：正文已经吃掉了 372px，剩下 18px 连一个按钮都塞不下。既然塞不下，就别塞。

```css
/* ==========================================================================
   移动端下掉右侧悬浮列（#rightside 压住正文）
   实测 390px 视口：正文内容右边界 372px，而 main.js 滚动后给 #rightside 写
   `transform: translateX(-58px)`，左边缘落在 345px —— 齿轮/目录/评论/回顶
   这一列压住正文右侧 27px，全站每篇文章都中招。
   ========================================================================== */
@media (max-width: 768px) {
  #rightside {
    display: none;
  }
}
```

断点用 768px，和主题自己的移动端断点一致。桌面端有侧栏留白，不受影响。

## 三个功能都得有去处

整列隐藏最容易被诟病的是"功能少了"。原来那列上有三个入口，逐个找了替代：

| 原功能 | 迁移到 | 说明 |
|---|---|---|
| 回顶 | 顶栏 `#nav-totp` | 主题本来就有，还带滚动百分比 |
| 深色模式 | 侧边栏 `.darkmode_switchbutton` | 原样保留 |
| 目录 | 侧边栏新增入口 | 需要自己加 |

前两项不用动，主题自带。第三项得在 `themes/anzhiyu/layout/includes/sidebar.pug` 里加一条：

```pug
a.menu-child.toc-sidebar-entry(href='javascript:void(0);' title='目录'
  onclick="var m=document.getElementById('menu-mask'); m && m.click(); setTimeout(function(){var t=document.getElementById('card-toc'); t && t.classList.add('open');}, 320);")
```

点击逻辑的两段不能合并：

1. 先触发 `#menu-mask` 的 click，关掉侧边栏（移动端侧边栏是全屏抽屉，不关会挡住目录卡）；
2. 延迟 320ms 再给 `#card-toc` 加 `.open`——这是主题抽屉的关闭动画时长，早了会被动画覆盖掉。

320 这个数是从主题的 CSS 过渡时长里抄的，写死在这里。哪天主题改了动画时长，这行要跟着改。

## 样式补一刀

主题只给 `a.darkmode_switchbutton` 写了卡片样式。新加的 `.toc-sidebar-entry` 同为 `.menu-child`，但没有专属规则，渲染出来是个裸链接，和上面的深色模式按钮对不齐。

在 `source/css/custom.css` 里补齐：

```css
#sidebar-menus .sidebar-menu-item a.toc-sidebar-entry {
  display: flex;
  align-items: center;
  padding: 4px 8px;
  margin: 6px 0 0;
  /* 其余外观跟着 .darkmode_switchbutton 走 */
}
```

`display: flex` 和垂直居中是关键——不写的话图标和文字会各占一行。

## 验证

用 390×844 的移动端视口打开文章页，检查三件事：

1. `#rightside` 的计算样式 `display` 为 `none`，正文右界到视口边缘不再被遮挡；
2. 点侧边栏的「目录」，抽屉关闭后目录卡正常展开，两个动画不打架；
3. 桌面端 1440px 下 `#rightside` 仍然可见，回顶按钮位置不变。

第三项别省——响应式改动最常见的回归就是把桌面端一起改坏。

## 收尾

这个坑的本质是主题把桌面端的定位逻辑原样带到了移动端：58px 的位移在宽屏是动画，在 390px 就是一次侵权。

修法没有走"再微调一下位移"的路，因为算下来根本没有可调空间——18px 的空隙放不下 35px 的按钮。既然物理上放不下，就把整列撤掉，把功能交还给本来就存在的顶栏和侧边栏。

顺带记一笔：`source/css/custom.css` 改完必须 `hexo clean`。它在 HTML 里是独立的 `<link>`，但 `hexo generate` 不重编它，直接 generate 看不到变化。
