---
title: '主题升级会覆盖的 OG 修正：非文章页也带 article:tag'
cover: /img/cover-2.jpg
description: '安知鱼主题的 Open_Graph.pug 把站点关键词当成文章标签输出，而且非文章页也带着 article:*。改法只有几行，但它在主题目录里，升级一次就会被覆盖回去。这篇记录修改内容、判断依据，以及升级后怎么第一时间发现被回滚。'
keywords: Open Graph, 安知鱼, Pug, SEO, article:tag, 主题升级
categories:
  - 技术
tags:
  - 安知鱼
  - SEO
  - Hexo
abbrlink: 0a6c9f2d
date: 2026-12-04 23:20:00
main_color: '#2f6f8f'
---

Open Graph 标签是给社交平台看的。它写错不会导致页面异常，只会在分享出去的时候展示错误的结构化信息——这类问题最容易被忽略。

## 一、原版哪里错了

主题原本的 `Open_Graph.pug` 大致是这么写的：

```pug
meta(property="og:type", content=is_post() ? 'article' : 'website')
meta(property="article:author" content=config.author)
each keyword in config.keywords
  meta(property="article:tag" content=keyword)
```

两个问题：

1. **标签来源错了**：`config.keywords` 是站点级关键词（比如「Hexo, 博客, 技术」），不是这篇文章的标签。社交平台把它当文章标签读，得到的是全站通用词。
2. **非文章页也输出**：首页、归档页、关于页都会带 `article:author` 和 `article:tag`，但 `og:type` 明明是 `website`。结构自相矛盾。

## 二、改后版本

现在的 `themes/anzhiyu/layout/includes/head/Open_Graph.pug`：

```pug
if theme.Open_Graph_meta
  - let contentType = is_post() ? 'article' : 'website'
  - let metaImage = (page.cover || theme.avatar.img) ? full_url_for(page.cover || theme.avatar.img) : ''

  meta(property="og:type", content=contentType)
  meta(property="og:title", content=pageTitle)
  meta(property="og:url", content=theme.post_copyright.decode ? decodeURI(url) : url)
  meta(property="og:site_name", content=config.title)
  meta(property="og:description", content=page_description())
  meta(property="og:locale", content=config.language)
  meta(property="og:image", content=metaImage)
  if is_post()
    - let postTags = page.tags ? (page.tags.toArray ? page.tags.toArray() : page.tags) : []
    meta(property="article:author" content=config.author)
    each tag in postTags
      meta(property="article:tag" content=tag.name)
  meta(name="twitter:card", content="summary")
  meta(name="twitter:image", content=metaImage)
```

变化：

| 项 | 原版 | 现在 |
|---|---|---|
| `article:tag` 来源 | `config.keywords` | `page.tags` |
| `article:*` 输出条件 | 所有页面 | 仅 `is_post()` |
| `og:type` | 已有 | 保留，与 `article:*` 一致 |

`page.tags` 的兼容性写法是因为 Hexo 的 tag 集合在不同版本里可能是 Warehouse 对象（有 `toArray()`）也可能是普通数组：

```js
let postTags = page.tags ? (page.tags.toArray ? page.tags.toArray() : page.tags) : []
```

没有标签的文章不会输出任何 `article:tag`，这是对的——不该凭空造标签。

## 三、图片地址要用 full_url_for

`og:image` 必须是绝对 URL，社交平台不会拿相对路径去当前站点解析。原版用了 `full_url_for()`，这点是对的，保留。

相关的一个前提：站点 `_config.yml` 的 `url` 必须和正式域名一致：

```yaml
url: https://exia.dpdns.org
```

写错的话 canonical、sitemap、`og:url`、`og:image` 全跟着错，而且不会有任何报错。换域名时这是第一处要改的。

## 四、升级会被覆盖

这是本篇真正想记的事。

修改位于 `themes/anzhiyu/`，不在 `source/` 也不在站点配置里。执行主题升级（覆盖主题目录）时这个文件会被原版替换，修正静默消失。

本站升级 1.7.0 → 1.7.1 时做过完整 diff：

```bash
git diff --strip-trailing-cr v1.7.0 v1.7.1 -- themes/anzhiyu/
```

必须加 `--strip-trailing-cr`，否则 Windows 换行符差异会把每个文件都标成改动，真实变更被淹没。那次结果是 26 个文件、零视觉改动。

以后升级的检查清单：

| 检查项 | 位置 |
|---|---|
| OG 标签修正 | `includes/head/Open_Graph.pug` |
| 侧边栏目录入口 | `includes/sidebar.pug` + `layout.pug` 的 cache |
| 初始化兜底 | `source/js/main.js` 尾部 |
| 评论空态标记 | `third-party/newest-comments/waline.pug` |
| 已删的两个 GIF | `source/img/loading.gif`、`friend_404.gif` |

前四项是改过的代码，第五项要确认 `_config.anzhiyu.yml` 里 `error_img.flink` 仍指向 `/img/cover-1.jpg`——主题默认值还指向已经被删掉的 `friend_404.gif`。

## 五、验证方法

生成后直接 grep 产物：

```bash
# 文章页应有 article:tag，且值来自文章标签
grep -o 'property="article:tag" content="[^"]*"' public/posts/9ac7ee97/index.html | head

# 首页不应有 article:*
grep -c 'property="article:' public/index.html
```

第二条应该是 0。如果大于 0，说明修正被回滚了。

也可以看 `og:type`：首页是 `website`，文章页是 `article`。这两个值如果和 `article:*` 的出现位置不一致，就是模板逻辑出了问题。

## 六、结论

主题里的修正都有一个共同特点：能跑、能生效、升级会没。所以每次升级之后要做的不只是「看新版本有什么功能」，还要确认自己改过的地方还在。

最省事的做法是把所有主题内改动列成一张表，升级后逐条 grep。比出事之后再回头查快得多。
