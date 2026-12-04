---
title: 'CSS 前缀去掉四家：613KB 是怎么变成 485KB 的'
cover: /img/cover-2.jpg
description: 安知鱼主题有个 css_prefix 开关，但构建期没有任何代码读它——真正的来源是 hexo-renderer-stylus 写死引入的 nib 插件。它没有关掉的办法，只能在 after_render:css 阶段把 -moz-/-ms-/-o- 声明剥掉。这篇记录过滤器的实现细节，以及三个绝对不能删的 -webkit- 属性。
keywords: Hexo, stylus, nib, CSS 前缀, css_prefix, 安知鱼, 性能优化
categories:
  - 技术
tags:
  - Hexo
  - CSS
  - 性能
abbrlink: f82c4d19
date: 2026-12-04 21:40:00
main_color: '#2b6e60'
---

第一次发现这件事是因为 `index.css` 大得离谱：613KB。一个博客主题，样式表比它全部文章内容加起来还大。打开一看，同一条规则被写了四遍：

```css
.foo {
  -moz-transition: all .3s;
  -ms-transition: all .3s;
  -o-transition: all .3s;
  -webkit-transition: all .3s;
  transition: all .3s;
}
```

前三家只对 Firefox 16 以下、IE 10 以下、Opera 12 以下有效。这些浏览器现在连安装都困难。

## 先找开关，结果开关是假的

主题配置里明明有这一项：

```yaml
css_prefix: false
```

按直觉，关掉它就该停止生成前缀。我改完重新生成，体积纹丝不动。

全局搜了一遍，`css_prefix` 只在 `themes/anzhiyu/scripts/events/merge_config.js` 的默认值表里出现过——**没有任何代码读取它**。它是一个写在配置里、文档里也提、但构建期完全不起作用的死开关。

真正的来源在渲染器里。`hexo-renderer-stylus` 处理 `.styl` 时写死了：

```js
['nib'].concat(config.plugins)
```

nib 是 stylus 的官方插件，作用之一就是自动补全浏览器前缀。它被硬编码进插件数组，**没有配置入口能移除**。想关掉它，得去改 `node_modules` 里的渲染器源码——下次 `npm install` 就没了。

所以只剩一条路：**在 CSS 已经渲染出来之后，把多余的前缀剥掉**。

## 过滤器的四个细节

Hexo 提供了 `after_render:css` 钩子，拿到的是渲染完成的 CSS 字符串。我在 `scripts/filters/strip-legacy-css-prefix.js` 里注册了一个过滤器。

### 1. 声明的锚点不能只看分号

nib 在 normalize 片段里会写出这种东西：

```css
; /* KHTML */ -moz-user-drag: none;
```

属性名前面夹着注释和空白。如果正则只匹配 `;-moz-`，这条就漏了。所以锚点写成：

```js
const LEGACY_DECL = /([;{]|^)(?:\s|\/\*[^*]*\*\/)*\s*-(?:moz|ms|o)-[a-zA-Z-]+:[^;{}]*;?/g;
```

`([;{]|^)` 是锚点，中间那段允许任意空白和 `/* ... */` 注释，属性名之后的值部分只排除 `;` `{` `}` 三个字符——因为值里可能有引号和括号，比如 IE 的滤镜：

```css
-ms-filter: "progid:DXImageTransform.Microsoft.Alpha(Opacity=80)";
```

字符类如果顺手把 `(` `)` 也排除掉，这种声明会被切成两半，剩下的尾巴污染后面的规则。

### 2. 相邻声明要循环到收敛

过滤器第一轮跑完，有些遗留声明还在。原因是相邻两条前缀声明时，前一条的正则把 `{` 一起吃掉了，后一条就找不到锚点：

```css
.foo { -moz-opacity: .5; -ms-opacity: .5; opacity: .5; }
      ^ 第一条吃掉这个 {
```

所以清理函数跑一个 do-while，直到字符串不再变化：

```js
function stripLegacyDecls(css) {
  let prev;
  do {
    prev = css;
    css = css.replace(LEGACY_DECL, '$1');
  } while (css !== prev);
  return css;
}
```

实测两轮收敛。这个"循环到不再变化"的写法比试图写一个更聪明的正则可靠得多——后者要处理的边界情况无穷无尽。

### 3. keyframes 要按花括号配对切

`@-moz-keyframes` 和 `@-o-keyframes` 是整块的，不能只删 at-rule 那一行、留下里面的百分号帧。所以得自己数花括号：

```js
function stripKeyframes(css, prefix) {
  const marker = '@' + prefix + '-keyframes';
  let out = '';
  let i = 0;
  for (;;) {
    const idx = css.indexOf(marker, i);
    if (idx === -1) return out + css.slice(i);
    out += css.slice(i, idx);
    const open = css.indexOf('{', idx);
    if (open === -1) return out + css.slice(idx);
    let depth = 0;
    let k = open;
    let done = false;
    for (; k < css.length; k++) {
      if (css[k] === '{') depth++;
      else if (css[k] === '}') {
        depth--;
        if (depth === 0) { k++; done = true; break; }
      }
    }
    if (!done) return out;
    i = k;
  }
}
```

`depth` 从第一个 `{` 开始数，回到 0 的那一帧就是整块结束。CSS 里没有花括号转义这种事，配对计数是可靠的。

### 4. `-webkit-` 一个都不能删

这是最容易出事的地方。网上教人去前缀的文章经常写"把所有带前缀的声明都删掉"，照做会直接坏样式。有三个 `-webkit-` 属性至今仍然必需：

| 属性 | 为什么不能删 |
|---|---|
| `-webkit-line-clamp` | 多行截断靠它，标准属性到今天也没落地 |
| `-webkit-box-orient` | 配合上一项，指定截断方向 |
| `-webkit-backdrop-filter` | Safari 的毛玻璃效果，标准写法覆盖不到 |

所以过滤器只匹配 `-(moz|ms|o)-` 三家，`-webkit-` 整类放过。

## 效果与回归检查

过滤器注册在 `after_render:css`，构建时打印实际数字：

```
[css-prefix] 613420 -> 485106 字节（-20.9%），残留声明 0 条
```

`index.css` 从 613KB 降到 485KB，减掉约 128KB，传输压缩前相当于省了五分之一的样式体积。残留声明计数是校验闸门——只要不是 0 就会打 warning，提醒我正则漏了写法。

体积降下来不等于样式没坏。我没有靠截图对比（动画相位不同会让截图永远对不上），而是用一段浏览器脚本取**几何量**：16 个关键选择器 × 19 个计算属性（宽高、margin、padding、display、position、颜色、字体等），生成快照存到 `.tmp/style-snap.js`。每次改样式前后各跑一次，逐项 diff。数字一致才算过了。

## 一个必须记住的操作纪律

**改了 `.styl` 必须 `hexo clean`。**

`hexo generate` 不会重新编译样式，它走缓存。我在这件事上踩过两次：改完主题的 `.styl`，generate 看起来成功，产物里还是旧规则，对着页面调了半天才反应过来。

`source/css/custom.css` 也有同样的毛病——虽然它在 HTML 里是独立的 `<link>`，但 `generate` 不重编它，必须 clean。

所以现在的固定动作永远是：

```bash
npx hexo clean && npx hexo generate
```

没有例外。

## 收尾

这件事的根因不在主题，在渲染器的硬编码依赖。一个写着"关掉前缀"的配置项骗了所有人——它存在、有默认值、出现在文档里，唯独没有实现。

修法不是去改 `node_modules`，而是在渲染之后加一道过滤：剥掉三家过时前缀，保留 `-webkit-` 的三个必需项，用残留计数当闸门，用几何快照当回归基线。

那 128KB 不是什么惊天优化，但它是一次性的——写一次过滤器，以后每次构建都省。比起逐条手动改样式，这笔账很好算。
