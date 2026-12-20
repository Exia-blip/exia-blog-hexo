---
title: '手机端标题看不清：banner 和文章标题是两回事'
cover: /img/cover-38.jpg
description: '一句"手机端标题看不清"，我先改了首页 banner，被老板纠正才知道说的是文章标题。两处标题的选择器、背景、成因都不同：一个是人物压在字后面，一个是主题只给白字没给阴影。'
keywords: Hexo, 安知鱼, 手机端, CSS, text-shadow, 动态主题色, 踩坑
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - CSS
  - 踩坑
abbrlink: 4eb156bb
date: 2026-12-21 00:05:00
main_color: '#2f3550'
---

老板说"手机端标题还是有些亮，有些看不清"。我第一枪打的是首页 banner——加暗罩、加深标题阴影，改完提交，回来说的是"手机端**文章**标题"。同一个词，两处完全不同的东西。

## 一、两处标题不是一回事

| | 首页 banner | 文章页 |
|---|---|---|
| 选择器 | `#page-header.full_page #site-title` / `#site-subtitle` | `#post-info .post-title` |
| 定位 | `#site-info` 绝对定位垂直居中 | 在 `#post-info` 里，两行截断 |
| 背景 | 整张 `banner-v3` 人物图，竖屏按 74% 裁切 | 主题给的 inset 蒙层 + 顶部图局部 |
| 成因 | 少女的浅色围巾和脸正好裁到标题正后方 | 白字没有 `text-shadow`，末行压在浅色衣服上发虚 |
| 解法 | 局部暗罩 + 双层阴影 | 只补双层阴影，不动蒙层 |

先做的那次是 banner（`e87a2d3`），不是这次要解决的问题。但它是真问题，留在了 `custom.css` 里。

## 二、文章标题为什么发虚

翻主题的 `_layout/head.styl`，`.post-title` 在顶图区里的定义只有这些：

```styl
.post-title
  @extend .limit-more-line
  color: var(--white)
  line-height: 1.5
  font-weight: 700
  font-size: 3.3rem
  text-align: left
  -webkit-line-clamp: 2
  padding: 0
  overflow: hidden
```

白字、两行截断、没有 `text-shadow`。背景靠的是 `maxWidth768()` 分支里给 `#post-info` 的 inset 蒙层：

```styl
#post-info:after
  box-shadow: 0px -214px 287px 45px var(--anzhiyu-black-op) inset
```

这个蒙层是纵向渐变，越往上越黑。文章标题两行，末行往往落在蒙层已经变淡的位置。竖屏下人物顶部图是 `position: fixed; height: 30rem`，末行正好压在人物浅色衣服上——白字贴白底，边缘糊掉。

不是"文字不够白"，是白字背后没有贴着字形的暗边。

## 三、老账：mainTone.enable 这次没动

上一篇《给安知鱼装 AOS 和动态主题色》里我写过"开了 `dynamic_color` 就把 `mainTone.enable` 关掉"，那是错的，已经在原文和变更台账里改过。原因记在这里免得下次再踩：`mainTone.enable` 是 `head.styl` 的**编译开关**，关掉之后移动端顶部图从"30rem 固定图 + 纯色条"退化成整屏铺图，白标题直接压在亮图上，第一轮就是这么看不见的。

现在 YAML 里保持 `true`，旧的取色脚本由 `config.pug` 在 `dynamic_color.enable` 时注入 `mainTone: undefined` 关掉，两件事分开。这次修标题可读性，一行配置都没碰——只是给字加阴影。

## 四、修复：双层阴影，不碰主题蒙层

```css
@media screen and (max-width: 768px) {
  #post-info .post-title {
    text-shadow: 0 1px 3px rgba(0, 0, 0, .7), 0 2px 14px rgba(0, 0, 0, .55);
  }
}
```

两层各有分工：`0 1px 3px` 是紧贴字形的硬边，把笔画从浅色衣服上抠出来；`0 2px 14px` 是外围柔边，让整行文字周围有一圈暗过渡，不会像只加一层那样显得"描了边"。

亮色和暗色模式用同一套黑色阴影。因为主题里 `.post-title` 的 `color` 始终是 `var(--white)`，两种模式下字都是白的，需要的对比度来源也一样；暗色模式下背景更暗，阴影只会更自然。

没有再加一层背景暗罩。主题自己已经铺了 inset 蒙层，再叠一层会把整块顶部图压黑，图就不剩什么了。阴影的好处是贴着字形走，字在哪暗边在哪，背景图该亮的地方还亮。

## 五、为什么 banner 那次用了暗罩

首页不一样。`#site-info` 是整块绝对居中，标题横跨画面中间，后面可能同时是脸、围巾、天空——明暗变化太大，只靠阴影压不住。所以那次的做法是给标题块本身铺一层局部渐变：

```css
#page-header.full_page #site-info {
  background: radial-gradient(ellipse 80% 130px at 50% 50%,
    rgba(8, 12, 28, .6) 0%, rgba(8, 12, 28, .32) 55%, rgba(8, 12, 28, 0) 100%);
}
```

中心深、边缘透明，只罩住标题那一条，不铺满整张 banner。标题和副标题再各加一层双层阴影。同样没动背景图和取色配置——换图要走新文件名、purge 缓存，修字不用。

参见 [《首页 banner 换成动漫人物图：人物靠右是构图，手机裁切是另一回事》](/posts/74ed6264/)。

## 六、作用域为什么只写在 768px 以下

桌面端 `#post-top-cover` 是 70% 宽的旋转斜切图，标题落在它左侧的 `--anzhiyu-bar-background` 纯色条上，白字本身就有足够对比度，加阴影只会让字发脏。手机端布局完全不同：图变成 100% 宽、固定 30rem 铺在标题后面，才需要阴影。所以整段规则收在 `max-width: 768px` 里，桌面一点不碰。

另见 [《给安知鱼装 AOS 和动态主题色》](/posts/56746cd9/) 里动态取色和顶部图编译分支的关系。

## 七、实测与验证

| 项 | 值 |
|---|---|
| 文章标题阴影 | `0 1px 3px rgba(0,0,0,.7)` + `0 2px 14px rgba(0,0,0,.55)` |
| 首页标题暗罩 | `radial-gradient(ellipse 80% 130px at 50% 50%, …)`，中心 `.6` 边缘透明 |
| 作用域 | 仅 `max-width: 768px` |
| 主题样式改动 | 无；只覆盖 `source/css/custom.css` |
| 配置改动 | 无；`mainTone.enable` 保持 `true` |
| 提交 | `e87a2d3`（banner）、`1753caf`（文章标题） |

改的是 `custom.css`，本地验证必须先 `hexo clean` 再 generate，否则旧 CSS 会留着。浏览器侧还要先把 Service Worker 注销掉再刷新——`Network.clearBrowserCache` 清不掉 SW 里缓存的旧哈希文件。11 道闸门全绿后 push，CI 部署。

最后记一句教训： feedback 里出现"标题"这种词，先确认是哪一处的标题。改对了地方但改错了对象，视觉上就是白干。
