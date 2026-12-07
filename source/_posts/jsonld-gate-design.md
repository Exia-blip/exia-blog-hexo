---
title: '结构化数据的坑不在标记，在闸门'
cover: /img/cover-1.jpg
description: '补 JSON-LD 最容易被忽略的不是字段，而是验证方式：只统计「有块的页面」会让漏注入静默通过，@id 引用要靠断言守住，常量少个斜杠能让 67 篇同时变红。'
keywords: JSON-LD, 结构化数据, 闸门, CI, schema.org
categories:
  - 记录
tags:
  - SEO
  - 方法论
  - CI
abbrlink: f308e7a8
date: 2026-12-08 01:00:00
main_color: '#4a3a5a'
---

写 JSON-LD 的教程很多，抄一段 `<script type="application/ld+json">` 贴进模板就算完。没人写的是：贴完之后怎么知道它真的到了每一页、字段对不对、引用有没有断。

这篇只讲后半段。标记本身二十分钟能写完，验证它花了三代闸门。

> **口径说明**：本文的「67 篇」是改动当时的基线快照。当前文章数看[架构总览](/posts/a7c3e91b/)——那页的数字是构建期注入的。

## 一、先看两处判断错的地方

**第一处：`publisher` 不是必需项。**

我最初按 SEO 博客的口径做，理由是「Article 缺 publisher 会失格」。回头查 Google 现行文档，Article 的属性全部列在「建议」里，没有必需项。那套说法是旧口径的残留——早期富媒体测试工具确实把它当硬要求，文档改了，二手文章没改。

所以加 `publisher` 的理由只有一个：品牌实体识别。不是为了通过某个校验。这个区别很重要——如果它只是建议项，那么写错比不写更糟，因为错误的实体声明会被抓取，而缺失的不会。

**第二处：`@id` 引用优于 67 份内联 Organization。**

最初每篇文章都内联一份完整的 publisher：

```json
"publisher": {
  "@type": "Organization",
  "name": "Exia 的博客",
  "url": "https://exia.dpdns.org/",
  "logo": { "@type": "ImageObject", "url": "..." }
}
```

67 篇抄 67 份。问题不是冗余——是搜索引擎可能把它当成 67 个同名组织。`sameAs` 和 `logo` 重复出现，实体消歧反而更模糊。

改成在 `/about/` 定义一次 Organization，文章页只留：

```json
"publisher": { "@id": "https://exia.dpdns.org/#organization" }
```

顺带补了 Person：`/about/` 输出 `Person @id=/about/#person`，`worksFor` 指向 Organization；文章页的 `author` 保留 `name`/`url` 做回退，同时带 `@id`。实体链是四跳：

```
BlogPosting.author.@id → /about/#person → worksFor.@id → /#organization
```

四跳落在同一套 ID 上。任何一跳断了，搜索引擎顺过去就是死路。

**判定：实体设计本身不是难点，难的是让它一直正确。**

## 二、第一版闸门：只统计「有块的页面」

第一版 `verify-json-ld.js` 的逻辑：

```js
const pagesWithBlocks = allHtml.filter(h => h.includes('application/ld+json'));
if (pagesWithBlocks.length !== EXPECTED) fail(...);
```

跑起来全绿。但它是个自我实现的预言——helper 漏注入一篇时，那一页自然没有块，于是它被排除在统计外，剩下的页面全部通过。

实测：临时移走一篇的 `index.html`，`66/67` 照打通过。

这类闸门有个共同特征：**它检查的是「已经通过的东西」，而不是「应该通过的东西」**。分母由被测对象自己决定，漏掉的样本自动从分母里消失。

改成先枚举应该存在的页面，再逐个断言：

```js
const posts = fs.readdirSync(POSTS, { withFileTypes: true })
  .filter(e => e.isDirectory());

for (const dir of posts) {
  const file = path.join(POSTS, dir.name, 'index.html');
  if (!fs.existsSync(file)) { fail.push(`缺 index.html`); continue; }
  checkPage(file, ..., 'post');   // 每篇必须恰好 2 块
}
```

非文章页另外走一遍 walker，断言 0 块；`/about/` 单独断言 Person + Organization 两块实体。临时移走一篇后闸门正确 exit 1。

**判定：分母必须来自外部（文章目录），不能来自被测结果（有没有块）。**

## 三、第二版闸门：断言引用而不是断言存在

`@id` 引用带来一个新问题：`"publisher": { "@id": "..." }` 看着对，但如果 `/about/` 那页没输出对应实体，这个引用就指向空处。

所以闸门要多做三件事：

| 断言 | 防的是什么 |
|---|---|
| `author.@id === /about/#person` | 引用写错路径 |
| `publisher` 只准留 `@id` 一个键 | 旧内联字段没清干净 |
| `/about/` 必须有 Person + Organization | 引用目标不存在 |

第三件是关键。原来的闸门只检查文章页，而 `/about/` 恰好是「非文章页」——按旧规则它应该 0 块。补完实体后如果忘了改闸门，67 篇文章全绿，实体链其实断在最后一跳。

现在 `verify-json-ld.js` 把页面分成三类：文章页（2 块 BlogPosting + BreadcrumbList）、about 页（2 块实体定义）、其余非文章页（0 块）。三类各自断言，互不掩盖。

## 四、第三版闸门：一个斜杠让 67 篇全红

`ABOUT_URL` 常量写成 `SITE_URL + '/about'`，拼 `@id` 时用 `ABOUT_URL + '/#person'`。表面看没问题，但生成出来的是 `https://exia.dpdns.org/about#person`——少了一级斜杠。

闸门直接报 67 条错，全部拒发。

这是有价值的一次失败：如果闸门只做「有引用就算通过」，这个错误会安安静静上线，67 篇文章的 author 全指向一个不存在的 URL。同时它也说明一件事——**URL 常量应该集中定义**。同一个地址在 helper、闸门、模板里各拼一次，就总有一处会拼错。

修法是把 `ABOUT_URL` 定义成带尾斜杠的完整形式，所有引用点直接拼 `#fragment`，不再各自补斜杠。

## 五、两个容易漏的细节

**`image` 必须自己复用映射。** 构建期的 `ogSwap()` 只改 `<meta>` 标签，改不到 `<script>` 里的 JSON。所以 JSON-LD 里的 `image` 要单独套用同一套 `.og.jpg` 路径规则，并且第一张必须等于 `og:image`——否则社交卡片和结构化数据指向两张图。闸门里加了一条硬断言：

```js
if (og && images[0] !== og) fail.push('image[0] 与 og:image 不一致');
```

**JSON 里的 `<` 要转义成 `\u003c`。** 标题里如果出现 `</script>`，未转义的 JSON 会提前闭合脚本标签，后面的内容被浏览器当 HTML 解析。`safeJSON()` 在 `JSON.stringify` 之后统一替换：

```js
return JSON.stringify(obj).replace(/</g, '\\u003c');
```

这两条都不是 SEO 问题，是解析正确性问题。

## 六、闸门设计清单

把这三代踩坑抽象成可复用的规则：

| 规则 | 反例 | 正例 |
|---|---|---|
| 分母来自应然集合 | 统计「有块的页面」 | 遍历文章目录逐篇断言 |
| 断言字段内容，不只是存在 | 有 `publisher` 就通过 | 断言 `@id` 值且无内联残留 |
| 断言引用目标 | 只检查文章页 | `/about/` 实体单独断言 |
| 一处失败就拒发 | 打印 warning 继续 | `process.exit(1)` |
| 常量集中定义 | 三处各拼一遍 URL | 一处定义，全局复用 |
| 先显式失败一次 | 写完就看绿灯 | 临时移走一篇，确认会红 |

最后一条最重要。一个从未拒绝过任何东西的闸门，等于没有闸门。上线前先故意破坏一次，看它会不会拦——这比再读一遍断言代码有用。

## 结论

结构化数据的难点不在标记语言，在于**它会随着站点增长悄悄失效**。加一篇文章、改一次主题、动一次域名，任何一个都可能让引用断掉，而搜索引擎不会给你报错。

闸门的价值不是「证明现在是对的」，而是「下次错了会拦住」。按这个标准设计，分母就不能由被测结果自己提供。
