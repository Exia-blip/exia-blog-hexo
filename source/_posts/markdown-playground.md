---
title: 站长自用的语法速查表
cover: /img/cover-3.jpg
description: 主题支持的数学公式、流程图、提示块、脚注、代码高亮、图片查看，一篇全测到，写文章时直接抄。
keywords: 语法速查, 数学公式, 流程图, 代码高亮, 脚注
categories:
  - 技术
tags:
  - Markdown
  - Mermaid
  - LaTeX
abbrlink: a1b2c3d4
date: 2026-12-01 23:30:00
ai: "这篇是写给自己看的语法速查：数学公式用 markdown-it-mathjax3 在构建时渲染成 SVG，流程图必须写成 mermaid 标签而不是代码块，脚注靠 markdown-it-footnote 补上，另外还测了提示块、代码高亮和图片大图查看。,一句话概括：主题支持的那些语法到底该怎么写，这篇里每种都跑了一遍，配置和踩坑点都写在正文里。,概括：公式、流程图、脚注、提示块、代码块、表格、图片查看逐项自测，附上渲染器从 marked 换成 markdown-it 的原因。"
top_group_index: 2
main_color: '#2f6f92'
---

写文章时最烦回头翻文档，这里把常用的几种语法堆一篇，样式对不对一眼看得出来。

## 数学公式

行内：当 $a \ne 0$ 时，方程 $ax^2 + bx + c = 0$ 的两个根为 $x = \dfrac{-b \pm \sqrt{b^2-4ac}}{2a}$。

块级：

$$
\int_{-\infty}^{+\infty} e^{-x^2}\,\mathrm{d}x = \sqrt{\pi}
$$

矩阵也能写：

$$
\begin{pmatrix} a & b \\ c & d \end{pmatrix}
\begin{pmatrix} x \\ y \end{pmatrix}
=
\begin{pmatrix} ax+by \\ cx+dy \end{pmatrix}
$$

## 流程图

主题用的是 `mermaid` 标签而不是代码块，写成这样才会渲染：

{% mermaid %}
graph LR
  A[写 Markdown] --> B{hexo generate}
  B -->|通过| C[public/]
  C --> D[Cloudflare Pages]
  D --> E[上线]
  B -->|报错| A
{% endmermaid %}

## 提示块

{% note info flat %}
`note` 标签支持 simple / modern / flat 三种风格，这个是 flat。
{% endnote %}

{% note warning modern %}
构建前记得 `hexo clean`，不然删掉的页面还会留在 `public/` 里。
{% endnote %}

## 脚注

安知鱼主题源自 Butterfly 的改造[^1]，很多标签插件是通用的[^2]。

[^1]: 主题仓库：anzhiyu-c/hexo-theme-anzhiyu。
[^2]: 标签插件文档见主题官方文档的「标签插件」一节。

## 代码块

```js
const pick = (list) => list[Math.floor(Math.random() * list.length)];
// 代码块带语言标识、行号可选、右上角一键复制
console.log(pick(['浅色', '深色', '跟随系统']));
```

```bash
npm run clean && npm run build && npm run deploy
```

## 表格与列表

| 功能 | 开关 | 依赖 |
| --- | --- | --- |
| 本地搜索 | `local_search` | hexo-generator-searchdb |
| 数学公式 | `mathjax` | 主题 CDN |
| 流程图 | `mermaid` | 主题 CDN |
| 大图查看 | `fancybox` | 主题内置 |

1. 无序和有序列表都支持嵌套
   - 二级条目
   - 二级条目
2. 任务列表：

- [x] 写完这篇
- [ ] 补一张封面

## 图片查看

点击图片会打开大图，可左右切换：

![示例封面](/img/cover-1.jpg)
