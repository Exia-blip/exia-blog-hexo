---
title: '打开网页却后退到上一页：pjax 里那个 12 秒定时器'
cover: /img/cover-2.jpg
description: 点了文章、按后退回首页，几秒后页面又自己跳回那篇文章。罪魁祸首是为弱网加的 12 秒兜底定时器——它不可取消，也不区分点击和后退。这篇拆开 MoOx/pjax 的事件时序，给出满足条件才开火的修法。
keywords: pjax, 后退, popstate, 弱网, 定时器, Hexo, 安知鱼
categories:
  - 技术
tags:
  - Hexo
  - 前端
  - 踩坑
abbrlink: c6f18a29
date: 2026-12-04 22:10:00
main_color: '#5a4a7a'
---

有个很难复现的怪现象：点进一篇文章，按浏览器后退回首页，过几秒——长短取决于当时网络——页面**自己又跳回那篇文章**。

不是刷新，不是历史记录多了几条，是页面在用户没有操作的情况下换了个地址。

## 先定位是谁在跳转

这种"延迟发生的自动导航"，第一嫌疑人是定时器。全局搜 `setTimeout` 加 `location.href`，在 `themes/anzhiyu/layout/includes/third-party/pjax.pug` 里找到这段：

```js
document.addEventListener('pjax:send', function () {
  if (!lastClickHref || lastClickHref === location.href) return
  navGuardTimer = setTimeout(function () {
    if (location.href !== lastClickHref) location.href = lastClickHref
  }, 12000)
})
```

这是给弱网加的兜底：MoOx/pjax 在请求长时间挂起时既不成功也不报错，用户点完链接会看到"什么都没发生"。所以 12 秒后强制整页跳转到目标地址。

设计意图没问题，实现少了两个判断。

## 两个让它误伤的条件

### 第一，`pjax:send` 不区分点击和后退

用户点链接会触发 `pjax:send`。但按后退键触发的 `popstate` 导航，**也会发 `pjax:send`**。

原代码只检查 `lastClickHref` 有没有值。用户之前点过那篇文章，这个值就一直在。于是后退触发的加载也挂上了兜底定时器，目标是"上一次点击的那篇文章"——正好是用户刚离开的页面。

### 第二，定时器不可取消

这是更致命的一条。原代码没有任何 `clearTimeout`：

```js
pjax:success -> 什么都没做
pjax:complete -> 什么都没做
```

所以哪怕 pjax 已经成功渲染了首页，12 秒后那个定时器照样开火，检查 `location.href !== lastClickHref`——此时地址是首页，目标是一篇文章，条件成立，跳转执行。

用户感受到的"几秒后"其实是"距离点击后 12 秒"，和网络快慢无关。这也是为什么它难复现：大多数人在同一页面停留不到 12 秒就继续操作了。

## 修法：满足三个条件才允许开火

重写后的兜底逻辑：

```js
var navGuardTimer = null
var navGuardTarget = null

function clearNavGuard() {
  if (navGuardTimer) {
    clearTimeout(navGuardTimer)
    navGuardTimer = null
  }
  navGuardTarget = null
}

document.addEventListener('pjax:success', clearNavGuard)
document.addEventListener('pjax:complete', clearNavGuard)

document.addEventListener('pjax:send', function () {
  // 只对「刚点完链接」的加载生效
  if (Date.now() - lastClickAt > 800) return
  var target = lastClickHref
  clearNavGuard()
  if (!target || target === location.href) return
  navGuardTarget = target
  navGuardTimer = setTimeout(function () {
    navGuardTimer = null
    if (navGuardTarget && location.href !== navGuardTarget) location.href = navGuardTarget
    navGuardTarget = null
  }, 12000)
})
```

三个条件缺一不可：

1. **点击时间窗**：`Date.now() - lastClickAt > 800` 就返回。后退、前进、代码里的 `pjax.loadUrl()` 都不会落在 800ms 的窗口内，挂不上定时器。
2. **加载仍未成功**：`pjax:success` 和 `pjax:complete` 都会调 `clearNavGuard()`，渲染完成后定时器被清掉。
3. **地址还没到目标**：回调里再判一次，避免竞态下重复跳转。

`clearNavGuard()` 里同时清 timer 和 target，是为了让"已取消"和"待执行"两个状态不会错位。

## `pjax:error` 有同样的病

同一段代码里还有一个相邻的坑：

```js
document.addEventListener('pjax:error', function (e) {
  var status = e.request && e.request.status
  if (status === 404) {
    pjax.loadUrl('/404.html')
    return
  }
  if (!lastClickHref || lastClickHref === location.href) return
  location.href = lastClickHref
})
```

原本没有时间窗判断。后退加载失败时，用户会被送到"上一次点击的链接"——同样是凭空改变浏览位置。

修法一样，加 800ms 窗口：

```js
if (Date.now() - lastClickAt > 800) return
if (!lastClickHref || lastClickHref === location.href) return
location.href = lastClickHref
```

404 分支保留：pjax 请求到不存在的路径时只抛事件，不退回浏览器默认跳转，表现是"点链接完全没反应"。这条兜底是必要的，不删。

## 点击记录怎么来的

时间窗依赖一个全局的点击监听：

```js
document.addEventListener('click', function (e) {
  var a = e.target && e.target.closest ? e.target.closest('a[href]') : null
  if (!a) return
  var href = a.getAttribute('href') || ''
  if (!href || href.charAt(0) === '#' || href.indexOf('javascript:') === 0) return
  if (a.target === '_blank' || a.hasAttribute('download') || a.origin !== location.origin) return
  lastClickHref = a.href
  lastClickAt = Date.now()
}, true)
```

捕获阶段监听（`true`），保证在 pjax 自己的处理器之前记录。过滤掉锚点、`javascript:`、新窗口、下载链接和站外链接——这些都不会走 pjax 导航，记下来只会污染时间窗。

## 验证思路

这类 bug 不能靠"我点了几次没问题"来判断，因为它需要特定时序。验证要构造三条路径：

| 路径 | 预期 |
|---|---|
| 点链接 -> 正常加载完成 | 12 秒后不跳转（`success` 清了定时器） |
| 点链接 -> 后退回上一页 -> 等待 15 秒 | 停在上一步的页面，不被绑架回文章 |
| 点链接 -> 请求挂起 -> 12 秒 | 整页跳转到点击目标（兜底仍有效） |

前两条是回归，第三条确认没把功能一起删掉。

## 收尾

给异步操作加超时兜底时，最容易漏掉的是**取消路径**。定时器一旦 set 出去，就默认它一定会执行——但用户会后退、会点别的链接、会在加载完成前失去耐心。

三个判断里，"是否由点击引起"是最不直观的一条：同一个 `pjax:send` 事件，点击和后退都发，只有 `lastClickAt` 的时间窗能区分。这也说明靠事件名判断用户意图是不靠谱的，得把用户动作单独记下来。
