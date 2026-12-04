---
title: '评论卡片高了 16px：580 对 564 的空态错位'
cover: /img/cover-2.jpg
description: '中控台「最新评论」一条都没有时，卡片照样撑到 580px，比右列容器高 16px，下方还留一大片空白。修法是在模板层给空态加标记、CSS 只针对这一态收口。记录为什么不能给 .card-content 加 display:flex，以及为什么不能用 classList 模拟中控台打开状态。'
keywords: 安知鱼, Waline, 中控台, CSS, min-height, 空态
categories:
  - 技术
tags:
  - 安知鱼
  - CSS
  - 前端
abbrlink: e4a9d7c3
date: 2026-12-04 23:10:00
main_color: '#c25c5c'
---

一个只有 16px 的错位，排查花的时间比修的时间长十倍。因为它不是「样式写错了」，而是主题预设的一个固定高度，在没有数据时显得多余。

## 一、现象

打开中控台的「最新评论」卡片，一条评论都没有时：

- 卡片仍然撑到 580px 高
- 标题下面挂着一句「没有评论」
- 剩余空间全是空白
- 右列容器实测 564px，卡片溢出 16px，整体错位

有评论时完全正常。也就是说，问题只在空态。

## 二、定位：580 这个数字从哪来

主题 CSS 给卡片写死了：

```css
#card-newest-comments {
  height: 100%;
  min-height: 580px;
}
```

而右列容器是 `max-height: 70%`，在当前视口下算出来是 564px。580 > 564，溢出 16px。

`min-height` 是硬下限，不会因为内容少而收缩。主题的意图大概是「评论多时滚动，评论少时也有一个像样的高度」——但没考虑零条的情况。

## 三、第一步：让模板标记空态

CSS 没法直接判断「列表里有没有子元素」——`:empty` 对动态插入的 DOM 不可靠，而且 `.aside-list` 里可能有空白文本节点。

所以改模板。`themes/anzhiyu/layout/includes/third-party/newest-comments/waline.pug` 的 `generateHtml` 里，评论列表渲染完之后加一行：

```js
const $consoleGroup = document.querySelector('#console .console-card-group')
$consoleGroup && $consoleGroup.classList.toggle('is-empty', !array.length)
```

数组为空时挂 `.is-empty`，有评论时自动摘掉。这样 CSS 只需要处理一种明确状态，不影响正常路径。

## 四、第二步：CSS 只针对空态收口

`source/css/custom.css`：

```css
#console .console-card-group.is-empty {
  min-height: 564px;
}
#console .console-card-group.is-empty #card-newest-comments {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
#console .console-card-group.is-empty #card-newest-comments .card-content {
  flex-shrink: 0;
}
#console .console-card-group.is-empty #card-newest-comments .aside-list {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--anzhiyu-secondtext);
}
```

逐条解释：

| 规则 | 作用 |
|---|---|
| 容器 `min-height: 564px` | 和右列容器等高，不再溢出 |
| 卡片 `min-height: 0` | 覆盖主题的 580px |
| 卡片 `display:flex; flex-direction:column` | 让空文案垂直居中 |
| `.card-content { flex-shrink: 0 }` | 防止标题被压缩 |
| `.aside-list { flex:1 }` | 吃掉剩余空间，文字居中 |

## 五、踩坑：display:flex 放错位置

第一版给 `.card-content` 加了 `display: flex`：

```css
/* 错误示范 */
#card-newest-comments .card-content {
  display: flex;
}
```

结果是小标题和主标题被挤成横向并排，两行文字重叠成一团。因为 `.card-content` 内部本来就是两个块级标题，改成 flex 容器后默认 `flex-direction: row`。

正确做法：**flex 加在卡片外层用来分配垂直空间，`.card-content` 只加 `flex-shrink: 0` 保证它不被压缩**。里面保持原来的块级布局。

## 六、验证时的另一个坑：中控台不能用 classList 模拟

想在浏览器里看效果，直觉是：

```js
document.getElementById('console').classList.add('show')
```

但这样布局是半残的——`initConsoleState()` 没跑对，右列容器的实际高度和真实打开时不一样，量出来的 564px 不准，空态样式看起来也不对。

真实入口是这个元素的 click：

```js
document.querySelector('label.widget[for="center-console"]').click()
```

走完整初始化链路，量出来的几何才是用户实际看到的。

## 七、为什么不在主题 CSS 里直接改

可以，但不建议：

1. 主题升级会覆盖 `themes/anzhiyu/source/css/` 下的文件
2. 580px 在有评论时是有意义的，直接改全局会影响正常态

本站的约定是：主题文件只改必要处（比如这里的 pug 标记），样式收口统一放 `source/css/custom.css`。这样升级主题时只需要确认 pug 那一处没被覆盖回去。

另外提醒：`source/css/custom.css` 改动必须 `hexo clean`，否则它在 `<link>` 里虽然是独立文件，`hexo generate` 也不会重编，直接 generate 看不到变化。这条和 `.styl` 是同一个病。

## 八、结论

空态不是「少了几条数据」这么简单。主题写死的高度、容器的百分比上限、字体行高、边距，任何一个数字没对上都会露出马脚。

这 16px 的修法可以推广到一类问题：

- 先在模板层产生明确的状态标记，别靠 CSS 猜
- 样式只作用于该状态，正常路径零改动
- 验证必须走真实入口，不要手动加 class 模拟
- 用几何量（高度、边界位置）判断，别靠截图肉眼比
