---
title: '英文站 118 篇是怎么来的：译稿回落，以及中文 tag 那条红线'
description: '仓库里只有 2 篇 lang: en 的英文稿，英文搜索索引却有 118 条，英文站生成了 141 个 HTML 页。不是翻译，是回落：未译稿的中文原稿照样进英文站。这个设计让英文站不至于空白，也把中文标题、摘要和 tag 一并带了过去——最近两篇新文就是被中文 tag 顶红了 UI 闸门。'
keywords: 多语言, i18n, Hexo, 回落, tag, verify-i18n-ui, 闸门
categories:
  - 技术
tags:
  - i18n
  - Hexo
  - ci
abbrlink: c0c7f860
date: 2026-12-27 00:25:00
main_color: '#2f5268'
---

先看一组对不上的数字：

| 指标 | 数值 |
| --- | --- |
| `source/_posts/` 文章总数 | 122 |
| 其中 `lang: en` 的英文稿 | **2** |
| `search.xml` 条数 | 118 |
| `en/search.xml` 条数 | **118** |
| `public/en/` HTML 页数 | 141 |
| `public/en/tags/` 标签页 | 62（含 21 个中文目录） |

英文站没有任何机器翻译，也没有 118 篇译稿。它之所以不是空白，靠的是一条**回落规则**——而这条规则，顺手把中文 tag 变成了一道会突然变红的闸门。

## 一、回落只有三行逻辑

`scripts/lib/i18n.js` 的 `postsOfLang()` 对每个非默认语言做同一件事：

```js
const mine = arr.filter((p) => langOf(p, cfg) === lang);
const have = new Set(mine.map(postKey));
const fallback = arr.filter((p) => {
  if (langOf(p, cfg) !== cfg.defaultLang) return false;
  const key = postKey(p);
  return !key || !have.has(key);
});
return fallback.concat(mine);
```

拆开说：**该语言译稿 + 没有译稿的默认语言原稿，按 `abbrlink` 去重**。有译稿的中文原稿不再重复列出，由译稿顶替；没译稿的原稿原样回落到英文站。

所以 118 条 = 中文原稿里未被译稿替换的那部分 + 2 篇英文稿。`tools/verify-search-index.js` 的期望条数也是从 front-matter 按同一套规则推导出来的，不写死数字——每加一篇中文原稿，中英文两份索引会一起涨。

## 二、同 abbrlink 是译稿的接头暗号

英文稿的写法是复制中文稿的 front-matter，只把 `lang` 改成 `en`，`abbrlink` 保持不动。

`scripts/filters/i18n-post-permalink.js` 把 Hexo 内置的 `post_permalink` 过滤器摘下来重注册：先调上游算出 `/posts/<abbrlink>/`，再按 `post.lang` 加 `en/` 前缀。于是同一 `abbrlink` 对应两个 URL：

- 中文：`/posts/<abbrlink>/`
- 英文：`/en/posts/<abbrlink>/`

`postKey()` 优先取 `abbrlink`，回落去重就靠它认出「这两篇是同一篇」。如果手填了一个不同的 abbrlink，译稿不会替换原稿，英文站会同时出现两篇。另外改过 permalink 过滤器之后**必须删 `db.json`**，否则 Hexo 复用缓存里的旧路径。

## 三、回落把中文内容带进了英文 UI

英文站列表里大量卡片显示的是中文标题和中文摘要——这是回落的必然结果，不是漏翻。问题在于怎么让闸门**只放行这部分中文**。

`tools/verify-i18n-ui.js` 的做法是造一份「中文原稿语料」：扫所有中文文章页的 `<title>`、正文、`public/search.xml` 的纯文本、中文首页卡片摘要和 `source/_posts/` 原稿，空白归一后拼成一个大字符串。英文页可见文本里出现的中文，只要归一后是这份语料的子串就放行；其余一律判红。语言切换按钮的「中文」单独进了白名单 `ALLOW_VISIBLE`。

换句话说：**菜单、按钮、提示语、配置文案必须英译；来自中文原稿的标题、摘要、正文免检。** 语料白名单只放行标题节点，卡片里其它中文仍会被抓。

## 四、中文 tag 为什么突然把闸门顶红

回落生成的不只是文章列表，还有分类页、标签页、归档页。`postsOfLang` 把中文原稿带进英文站时，原稿的 tag 也一起被生成到 `/en/tags/` 下——产物里现在就有 21 个中文目录：`/en/tags/主题/`、`/en/tags/踩坑/`、`/en/tags/内存/` 等。

这些页面里的中文**不是来自文章正文**，而是标签名本身。如果某个中文 tag 词没在中文原稿语料里出现过，`verify-i18n-ui` 的 `visibleChinese()` 就抓到一条未英译 UI 文案，直接判红。

2026-12-21 写两篇新文时踩了正好这一下：用了中文 tag「判据」之后，英文站回落生成对应标签页，闸门报可见中文；两篇的 tag 换成英文（`diagnosis` / `criteria` / `domain` / `cost`）立刻全绿。

准确的说法不是「中文 tag 一律红」，而是：**中文 tag 页的标签名一旦不在中文原稿语料白名单里，就会红**。而决定它会不会在语料里，取决于某篇旧文正文碰巧有没有写过这个词——这基本等于撞运气。所以本站新文的硬规矩是：**tag 一律用英文**，除非同时补 i18n 词典；分类名同理要慎重。

## 五、另外两个回落副产物

**语言相关 partial 一律 `{cache:false}`。** 主题 pug 的片段缓存不带语言维度，开 `cache:true` 会让中文页和英文页串内容。多语言的性能代价就花在这里，不能省。

**`Query.sort()` 返回新 Query，不原地排序。** 英文站生成器曾用 `new Query(arr).sort(orderBy)` 却丢了返回值，结果新文章不进英文首页，而闸门还全绿。这类「不报错但产物悄悄不对」的静默失效，和《[写文章时留了两个假链接，产物闸门到 CI 才拦](https://hexnote.cv/posts/f2c6d80b/)》是同一类风险。`9e4133d` 修成接住返回值后才正常。

## 收口

英文站回落解决的是「别让半翻译的站一片空白」，不是「英文站已经翻译完」的承诺。它把中文原稿的标题、摘要、标签一并带过去，于是 UI 闸门必须按「有中文原稿内容」这个前提来设计白名单，而新文也必须按「回落会生成英文 tag 页」这个前提来选 tag。

理解这一点，下次再看到「英文站 118 篇、英文稿只有 2 篇」就不会觉得是统计错了——那是回落在工作，也是那条中文 tag 红线的来历。

相关：《[写文章前先跑一遍：我把验证挪到了发布之前](https://hexnote.cv/posts/f320808a/)》
