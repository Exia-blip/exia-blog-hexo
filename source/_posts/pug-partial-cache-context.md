---
title: '侧边栏加个目录入口，为什么只在首页不显示'
cover: /img/cover-3.jpg
description: '给安知鱼主题的侧边栏加了一个带 is_post() 判断的目录入口，结果首页和文章页渲染出的侧边栏一模一样。问题出在 layout.pug 里 partial 的 cache: true——它缓存的是渲染结果，包括当时的页面上下文判断。这篇记录定位过程和去掉缓存后的验证。'
keywords: Pug, partial, cache, Hexo, is_post, 安知鱼, 侧边栏
categories:
  - 技术
tags:
  - Hexo
  - Pug
  - 踩坑
abbrlink: 9d3ac604
date: 2026-12-04 22:30:00
main_color: '#4a6a5a'
---

移动端把右侧悬浮列整列隐藏之后，目录功能得有个去处。我把它加进了侧边栏——在 `sidebar.pug` 里放一条入口，条件是"当前页面是文章，且没关目录"：

```pug
if is_post() && page.toc !== false
  a.menu-child.toc-sidebar-entry(href='javascript:void(0);' title='目录' ...)
```

逻辑看着没任何问题。生成站点，打开首页——侧边栏里没有这条入口，正常。打开一篇文章——**还是没有**。

## 先排除是条件写错

`is_post()` 是主题注册的 helper，判断 `page` 是不是文章。在文章页的模板里直接调它应该返回 `true`。为了确认，我在 `post.pug` 里临时加了一行输出，生成后看产物：文章页确实返回 `true`。

那问题就不在条件本身，而在**这段模板有没有在文章页重新执行**。

## 真正的原因：partial 缓存的是结果，不是模板

打开 `themes/anzhiyu/layout/includes/layout.pug`，找到侧边栏的引入：

```pug
!=partial('includes/sidebar', {}, {cache: true})
```

`cache: true` 是 Hexo Pug 渲染器提供的选项。它的行为是：以模板路径和传入的参数为 key，把**渲染后的 HTML 字符串**缓存起来。下次同样的调用直接返回缓存字符串，不再重新执行模板里的任何逻辑。

注意缓存的是结果，不是编译后的模板函数。这意味着：

- `is_post()` 的返回值
- `page.toc !== false` 的判断
- 所有基于当前页面上下文生成的分支

……全部在**第一次渲染的那一次**被定死，之后所有页面共用一个结果。

Hexo 生成站点时从首页开始。首页的分页对象不是文章，`is_post()` 返回 `false`，那行目录入口没被生成，整段侧边栏 HTML 被缓存下来。后面渲染几百篇文章时，`partial` 命中缓存，直接吐出首页那份侧边栏——目录入口自然永远不出现。

这也解释了为什么现象是"首页和文章页的侧边栏一模一样"，而不是"有的页面有、有的页面没有"。

## 修法只有一行

```pug
!=partial('includes/sidebar')
```

去掉 `cache: true`，让每个页面独立渲染自己的侧边栏。

代价是每页多一次模板渲染。对 Hexo 这种构建期生成来说，几百页的 Pug 渲染耗时可以忽略——我这边 92 个页面，整体生成时间没有可测量的变化。换来的是上下文正确，这笔账很好算。

## 相邻的 partial 要顺手检查

同一个 `layout.pug` 里还有一处：

```pug
!=partial('includes/shortcutKey', {}, {cache: true})
```

这个我保留了。`shortcutKey` 是快捷键说明面板，内容只依赖主题配置，不读 `page`，缓存它是安全的。

判断标准很简单：**partial 里有没有读 `page` 或调用页面级 helper**。有就必须关缓存，没有就可以留着。下次主题升级后重新检查这两行，别让 `cache: true` 被合并回来。

## 验证：两页对照

改完重新生成，用浏览器分别打开首页和文章页，检查同一条入口：

| 页面 | `a.toc-sidebar-entry` 数量 | 预期 |
|---|---:|---|
| `/` | 0 | 首页不是文章，不显示 |
| `/posts/9ac7ee97/` | 1 | 文章页，显示目录入口 |
| `page.toc: false` 的文章 | 0 | 显式关闭目录，不显示 |

第三条容易漏。主题允许在 front-matter 里设 `toc: false` 关掉某篇文章的目录，条件里的 `page.toc !== false` 就是为它准备的。缓存一开，这个判断同样会被首页的结果覆盖。

## 顺带说一句 Pug 的 include 和 partial

`layout.pug` 里混用了两种引入方式：

```pug
include ./404.pug          // include：编译期内联，没有 cache 选项
!=partial('includes/sidebar')  // partial：运行时调用，可以带 cache
```

`include` 是 Pug 语法层面的内联，模板被打进父模板，每次渲染都会执行里面的逻辑。`partial` 是 Hexo 提供的 helper，本质是运行时函数调用，才有缓存这一层。

所以如果一段模板需要按页面上下文变化，用 `include` 天然不会踩这个坑；用 `partial` 就必须盯住第三个参数。

## 收尾

这是个典型的"配置看起来无害、实际改变了语义"的坑。`cache: true` 的名字暗示它只是性能优化，但它缓存的是**包含判断结果的输出**，等于把动态模板变成了静态片段。

以后在任何模板引擎里看到带缓存的局部渲染，先问一句：这段模板读不读当前请求/页面的上下文？读了，缓存就必须关。
