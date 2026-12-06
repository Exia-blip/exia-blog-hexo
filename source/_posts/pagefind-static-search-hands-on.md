---
title: Pagefind 接入实操：17 篇文章，一次搜索要下 233KB
cover: /img/cover-1.jpg
description: 给 Hexo 站接 Pagefind，第一件要改的不是配置而是 HTML —— 默认它会索引整个 body，把归档页、标签页、404 全塞进索引，一次「内存超频」返回 72 条。这篇记录从 72 页降到 17 篇的完整过程、一次搜索的真实请求明细（233KB，不含 UI）、中文按字切分带来的怪现象，以及为什么当时的 17 篇不该换。
keywords: Pagefind, 静态搜索, Hexo 搜索, BM25, data-pagefind-body, 中文分词, Cloudflare Pages
categories:
  - 技术
tags:
  - Hexo
  - 性能
  - 搜索
abbrlink: 5c8a04d1
date: 2026-12-04 01:45:00
main_color: '#3d5a80'
---

上一篇写站内搜索选型，结论是「17 篇继续用 searchdb，200 篇以上考虑 Pagefind 或 Algolia」。

但结论是推演出来的，没跑过。这篇文章把它跑一遍：**Pagefind 到底怎么接、接完一次搜索要下多少字节、中文表现如何、以及那个「200 篇再换」的线到底该画在哪。**

先说三个反直觉的结果：

1. **接 Pagefind 第一件事不是装包，是改 HTML。** 默认配置下它索引整个 `<body>`，我的 17 篇文章被索引成 **72 个页面**，搜「内存超频」返回 **72 条**。
2. **一次搜索要下 233KB，比 searchdb 的 79KB 更重。** Pagefind 的「按需分片」是真的，但 wasm 加运行时加两个索引分片，起手就不便宜。
3. **中文搜索是字级 OR，不是短语匹配。** 搜「超频内存」和「内存超频」返回完全一样的结果 —— 它把四个字拆开各自命中再合并。

如果你只想知道结论：**小站别换，大站必换，中间那段看你能不能接受一次 230KB。** 下面是账。

---

## 一、它到底索引了什么

Pagefind 的工作方式是「对构建产物做二次扫描」：遍历 `public/` 下的 HTML，抽出正文，建倒排索引，切成小分片。

```bash
npx pagefind --site public
```

第一次跑的输出值得逐行看：

```
[Walking source directory]
Found 72 files matching **/*.{html}

[Parsing files]
Did not find a data-pagefind-body element on the site.
↳ Indexing all <body> elements on the site.

[Reading languages]
Discovered 1 language: zh-cn

[Building search indexes]
  Indexed 1 language
  Indexed 72 pages
  Indexed 13811 words
Finished in 0.432 seconds
```

我站上一共 17 篇文章。**它索引了 72 个页面。**

多出来的 55 个是：首页、归档、6 个分类页、20 多个标签页、相册、关于、隐私、404……每一条都带着导航栏、侧边栏、页脚、以及「最新文章」列表。于是同一篇文章会以三种身份进入索引：文章页、标签页、归档页。

后果不是体积问题，是**排序问题**。搜「内存超频」的实际返回：

```
total = 72
1. /tags/超频/          超频. 文章数名称筛选. #Hexo 9 #安知鱼 5 ...
2. /tags/内存/          内存. 文章数名称筛选. #Hexo 9 #安知鱼 5 ...
3. /tags/硬件/          硬件. #超频 2 #环境 2 ...
4. /tags/DDR5/          DDR5. ...
5. /categories/折腾/    折腾. ...
```

**前五条全是标签页，一条正文都没有。** 原因是这些页面很短，关键词密度极高，BM25 打分自然高 —— 索引器没有错，是我没告诉它「哪儿才是正文」。

### 修法：把索引范围钉在正文上

Pagefind 认三个属性：

| 属性 | 作用 |
|---|---|
| `data-pagefind-body` | 只索引这个元素内的内容；**页面没有它就不进索引** |
| `data-pagefind-ignore` | 跳过这个元素（导航、评论、版权框） |
| `data-pagefind-meta="title"` | 指定某个元素作为结果标题 |

主题的文章模板里，正文容器是 `article#article-container.post-content`。改一行：

```pug
//- themes/anzhiyu/layout/post.pug
article#article-container.post-content(data-pagefind-body itemscope itemtype=url_for(url))
  header(data-pagefind-ignore)
    ...
  !=page.content
```

`header` 里是分类、标签、作者、日期，全部标 `data-pagefind-ignore` —— 否则每篇 fragment 的开头都会是「硬件超频DDR5」这种标签串。

重新构建：

```
Indexed 17 pages
Indexed 12023 words
Finished in 0.247 seconds
```

**72 → 17。** 同样的查询：

| 查询 | 索引整个 body | 只索引正文 |
|---|---|---|
| 内存超频 | 72 | **3** |
| 超频内存 | 72 | **3** |
| 双面条 | 25 | **2** |
| DDR5 | 55 | **6** |
| pages cloudflare | 72 | **10** |

第一条结果也从 `/tags/超频/` 变成了真正的 Z790 那篇。

**这一步是接入 Pagefind 唯一必须改 HTML 的地方，也是官方文档最容易跳过的地方。** 不做，后面所有数据都没有意义。

---

## 二、体积：限定范围后省了多少

| 指标 | 整个 body（72 页） | 只索引正文（17 篇） |
|---|---|---|
| 目录总体积 | 1.3 MB | 882 KB |
| 实际字节 | 1119 KB | 800 KB |
| index 分片 | 10 个 / 264 KB | 5 个 / 149 KB |
| fragment | 72 个 / 287 KB | 17 个 / 83 KB |
| 单篇 fragment | — | 平均 4.9 KB |
| 构建耗时 | 0.43 s | 0.25 s |

注意 800KB 里有 180KB 是官方 UI、43KB 是 highlight、54KB 是 wasm —— **真正的索引只有 232KB**（149 index + 83 fragment）。

单篇 fragment 平均 4.9KB，最大 7.7KB。这个数字很重要：它意味着**搜索结果每多一条，客户端就多下 5KB 左右**。

### 这些文件压不动

我按文件单独 gzip 了一遍，结果很怪：

```
index 5 个 149KB → gzip 149KB
fragment 17 个 83KB → gzip 83KB
wasm 54KB → gzip 54KB
```

**完全没变小。** 因为 Pagefind 输出的 `.pf_index` / `.pf_fragment` 本身就是压缩过的二进制，wasm 也是。能压的只有 JS 和 CSS：

| 文件 | 原始 | gzip |
|---|---|---|
| pagefind.js | 47 KB | 13 KB |
| pagefind-worker.js | 43 KB | 12 KB |
| pagefind-ui.js | 127 KB | 30 KB |
| pagefind-ui.css | 14 KB | 3 KB |

所以后面算传输量时，索引和 wasm 按原大小算，JS/CSS 按 gzip 后算。

---

## 三、一次搜索的真实请求

这是我最想量的东西。用官方 UI（`PagefindUI`）打开一个页面，输入「内存超频」，记录 `/pagefind/` 下的每一个请求：

| 请求 | 字节 | 说明 |
|---|---|---|
| pagefind-ui.css | 14,482 | UI 样式 |
| pagefind-ui.js | 126,634 | UI 组件 |
| pagefind.js | 47,228 | 运行时入口 |
| pagefind-worker.js | 42,928 | 索引解析 worker |
| pagefind-entry.json | 181 | 版本与语言清单 |
| wasm.unknown.pagefind | 55,384 | 查询引擎 |
| zh-cn_*.pf_meta | 327 | 语言元数据 |
| index #1 | 37,787 | 索引分片 |
| index #2 | 37,700 | 索引分片 |
| fragment × 3 | 16,994 | 三条结果的摘要 |
| **合计** | **379,645 B（371 KB）** | |

**不含官方 UI 的话是 233KB。** UI 那一层（141KB 未压缩 / 33KB gzip）是可选的 —— 它就是一个现成的搜索框组件，自己写 40 行也能替代。

### 热查询只付增量

同一个会话里继续搜「Cloudflare」：

```
新增 1 个 index 分片  37,940
新增 5 个 fragment    19,112
合计                  57,052 B（55.7 KB）
```

再搜回「内存超频」：**0 字节**。wasm 已编译，index 已缓存，fragment 已缓存。

所以真实的成本结构是：

```
首次搜索  ≈ 233 KB（不含 UI）
后续换词  ≈ 38 KB（拉一个新的索引分片）+ 结果条数 × 5 KB
重复搜索  = 0
```

### 和 searchdb 摆在一起

| 指标 | searchdb（17 篇） | Pagefind（17 篇） |
|---|---|---|
| 首次加载 | ≈79 KB gzip（整个 XML） | 233 KB（不含 UI） |
| 后续查询 | 0（全在内存里） | ~38 KB + 结果数 × 5 KB |
| 200 篇时首次 | ~950 KB gzip（全量） | 仍然 ~230 KB 起 |
| 200 篇时换词 | 0 | ~38 KB |
| 排序 | 无 | BM25 |
| 中文切分 | 子串匹配 | 字级 OR |

**结论和直觉相反：在 17 篇这个量级，Pagefind 的首查比 searchdb 重 3 倍。**

它的优势不在「轻」，在「不随文章数线性变重」。searchdb 是每次把全站正文拉下来，Pagefind 是拉一个固定大小的引擎 + 命中词所在的几个分片。

两个口径的交叉点不一样：

```
按原始体积：searchdb 每篇 17 KB，Pagefind 固定 233 KB     → 交叉 14 篇
按 gzip 传输：searchdb 每篇 4.65 KB，Pagefind 固定 233 KB  → 交叉 50 篇
```

原始体积那个不准确，因为 searchdb 的 XML 是大量重复标签，gzip 后只剩 28%；而 Pagefind 的索引本身已是压缩格式，压不动。**该看的是传输字节，所以交叉点是 50 篇。**

我 17 篇时实测 searchdb 是 79KB gzip、Pagefind 是 233KB —— 完全对得上这条线。

---

## 四、中文：字级 OR，不是短语

这一节是我最想写清楚的，因为它决定了「值不值得换」。

Pagefind 对 CJK 没有词典分词，走的是 Unicode 文本分段 —— 中文基本按**单字**切。查询时的逻辑是：把输入拆成若干 term，各自查倒排表，**取并集**，再用 BM25 排序。

实测：

| 输入 | 结果数 | 说明 |
|---|---|---|
| `内存超频` | 3 | 四个字各自命中，合并 |
| `超频内存` | 3 | **完全一样** —— 顺序无关，是词袋不是短语 |
| `"内存超频"` | 2 | 加引号才是短语匹配 |
| `存超` | 7 | 字级 OR 的副作用：任意两字相邻都算 |

对比 searchdb 的「存超」是 1 条（纯子串，只有「内存超频」里连着的那处）。**在这个特定输入上，Pagefind 反而更差** —— 因为它把「存」「超」当成两个独立 term 求并集，凡是同时出现这两个字的文章都被捞出来了。

这是分词策略的必然代价，不是 bug：

- **searchdb**：子串匹配。搜「存超」只中连续出现的地方，精确但漏召回（「超频内存」搜不到）。
- **Pagefind**：字级 term + BM25。搜「内存超频」能中「超频的内存」，但搜两字词会捞出一堆噪音。

对中文博客来说，实际体验是：**搜完整词条（三字以上）比 searchdb 好，搜两字词比 searchdb 差。** 中文里两字词占多数（内存、超频、缓存、部署），所以这个缺点不小。

缓解办法只有两个，都不完美：

1. **查询时自动加引号**：把用户输入包成 `"..."` 走短语匹配。代价是丢掉词序变化和近义召回，且英文多词查询会变成严格相邻。
2. **换分词器**：Pagefind 不支持自定义分词。真要中文分词得上 Algolia 或自建 Meilisearch。

如果中文搜索是站点的主要入口，这一点要在选型时就认下来。

---

## 五、完整接入步骤

下面是可以直接抄的，按顺序。

### 1. 标记正文（必须）

```pug
//- themes/anzhiyu/layout/post.pug
article#article-container.post-content(data-pagefind-body itemscope itemtype=url_for(url))
  header(data-pagefind-ignore)
    //- 分类、标签、标题、作者、日期
  !=page.content
```

只改这一处，`data-pagefind-body` 会自动把「没有这个属性的页面」排除掉。**不用给归档页、标签页写任何排除规则。**

### 2. 构建顺序不能错

Pagefind 扫的是 `public/`，所以必须排在 `hexo generate` 之后。而 `hexo clean` 会把整个 `public/` 删掉 —— 包括上一次的 `pagefind/` 目录。

正确顺序：

```bash
npx hexo clean
npx hexo generate
npx pagefind --site public      # ← 必须在这之后
```

`package.json` 里加一条：

```json
{
  "scripts": {
    "build": "hexo generate && pagefind --site public"
  }
}
```

CI 里插在 Build 和 Publish 之间：

```yaml
- name: Build
  run: npx hexo clean && npx hexo generate

- name: Build search index
  run: npx pagefind --site public

- name: Publish
  uses: cloudflare/wrangler-action@v4
```

`pagefind` 建议装成 devDependency（`npm i -D pagefind`），别用 `npx` 临时拉 —— CI 上每次多几秒，而且版本会漂。

### 3. 前端：官方 UI 或自己写

**官方 UI**，两行标签加一行初始化：

```html
<link href="/pagefind/pagefind-ui.css" rel="stylesheet">
<script src="/pagefind/pagefind-ui.js"></script>
<div id="search"></div>
<script>
new PagefindUI({
  element: "#search",
  showSubResults: true,
  showImages: false,
  translations: { placeholder: "搜索文章…" }
});
</script>
```

代价是 141KB（gzip 33KB）。它还自带中文（实测 placeholder 默认就是「搜索」），但文案是机翻风格，至少覆盖 `placeholder` / `zero_results` / `many_results` / `searching` 这几个 key。

**自己写**，省掉 141KB，代价是 40 行：

```html
<input id="pf-q" type="search" placeholder="搜索文章…">
<div id="pf-results"></div>
<script type="module">
  const pf = await import('/pagefind/pagefind.js')
  await pf.init()

  const box = document.getElementById('pf-results')
  document.getElementById('pf-q').addEventListener('input', async (e) => {
    const q = e.target.value.trim()
    if (!q) return box.replaceChildren()

    const { results } = await pf.search(q)
    const items = await Promise.all(results.slice(0, 8).map(r => r.data()))

    box.replaceChildren(...items.map(d => {
      const wrap = document.createElement('div')
      const a = document.createElement('a')
      a.href = d.url
      a.textContent = d.meta.title
      const p = document.createElement('p')
      p.innerHTML = d.excerpt            // 已带 <mark> 高亮
      wrap.append(a, p)
      return wrap
    }))
  })
</script>
```

注意 `d.excerpt` 是 HTML 片段（自带 `<mark>`），`d.meta.title` 是纯文本。别搞反，否则标题里的 `<` 会被当标签。

### 4. 缓存：这里有个会炸的坑

`pagefind/` 下的文件名分两类：

| 类型 | 例子 | 带内容哈希 |
|---|---|---|
| 索引分片 | `index/zh-cn_514bb8f.pf_index` | ✅ |
| fragment | `fragment/zh-cn_d259e53.pf_fragment` | ✅ |
| 运行时 | `pagefind.js`、`pagefind-worker.js`、`wasm.unknown.pagefind` | ❌ |

带哈希的可以给一年 immutable，不带的**绝对不能**。新版本 JS 配旧索引会直接报版本不匹配，搜索框永远转圈。

Cloudflare `_headers` 要按不重叠的模式写（同名头会追加，不能用 `/*` 再叠一层）：

```
/pagefind/index/*
  Cache-Control: public, max-age=31536000, immutable

/pagefind/fragment/*
  Cache-Control: public, max-age=31536000, immutable

/pagefind/*.js
  Cache-Control: public, max-age=3600

/pagefind/*.css
  Cache-Control: public, max-age=3600

/pagefind/*.pagefind
  Cache-Control: public, max-age=3600

/pagefind/*.json
  Cache-Control: public, max-age=3600
```

一小时足够让发版后的客户端在下次访问拿到新运行时，又不至于每次都回源。

---

## 六、要不要换：一张按篇数划线的表

| 文章数 | 建议 | 理由 |
|---|---|---|
| < 50 | **别换** | 首查 233KB 大于 searchdb 的 79KB，为了一个不存在的性能问题增加构建步骤 |
| 50 ~ 80 | 可换可不换 | 传输体积打平，Pagefind 赢在排序，输在中文两字词 |
| > 80 | **该换** | searchdb 到 80 篇约 1.3MB 原始 / 370KB gzip，每次访问都要验证；排序缺陷也压不住了 |
| > 200 | 必须换 | searchdb 每次近 1MB gzip，而 Pagefind 还是 230KB 起 |

> **口径锚点（2026-12-06）**：下面的 17 篇 / 233KB / 154KB 是写稿时的实测快照。当时站在第一行「别换」；现在 @@POST_COUNT@@ 篇已经进第二行「可换可不换」（`search.xml` 976KB，gzip 288KB），判断依据变了，结论仍是不换。当前值看[架构总览](/posts/a7c3e91b/)。

写这篇时的 17 篇在表格第一行，所以**线上仍然用 searchdb**。上面所有命令和代码我都本地跑通了，`data-pagefind-body` 也已经加到模板上（不影响现有搜索），但页面上没挂 Pagefind 的 UI。

这不是「以后再说」，是明确的取舍：

- 按写稿时的 17 篇换，换来的是 BM25 排序（那时差别很小）和 +154KB 的首屏负担；放到现在的 @@POST_COUNT@@ 篇，排序差别开始可感，但首查体积已经不是 233KB 对 79KB 的差距
- 等到 80 篇再换，那时 searchdb 每次要传近 1MB，换的理由才成立；当前 gzip 288KB，离那条线还有距离

**选型的判断依据不该是「哪个更先进」，而是「你现在付多少、以后付多少」。**

---

## 七、几个次要但会绊人的点

**`hexo clean` 会连索引一起删。** 本地改了样式跑 `hexo generate` 之后忘了重跑 pagefind，搜索会用旧索引 —— 表现是「新文章搜不到」。把它并进 `npm run build` 就没这个问题。

**索引是构建产物，不能进版本库。** `public/` 本来就不提交，但如果你是手动上传 `public/`，记得 `pagefind/` 也要一起传。

**Pagefind 只认 HTML。** 如果文章页是客户端渲染出来的（SPA），它扫不到内容。Hexo 是纯静态输出，没这个问题。

**多语言要分会话。** 站上如果有中英双语，`pagefind-entry.json` 会列出多个语言，查询时传 `{ language: 'zh-cn' }`，否则按浏览器语言猜。

**`data-pagefind-body` 一个页面只能有一个。** 放两个，索引范围会以第一个为准，后面的内容静默丢失。

---

## 小结

| 结论 | 数据 |
|---|---|
| 默认会索引整个 body，把全站页面都塞进去 | 17 篇 → 72 页，搜「内存超频」返回 72 条 |
| 加 `data-pagefind-body` 是必需的第一步 | 72 → 17 页，结果 72 → 3 条 |
| 一次搜索不含 UI 要 233KB | pagefind.js 47 + worker 43 + wasm 55 + index 75 + fragment 17 |
| 换词只付增量 | 1 个索引分片 38KB + 结果数 × 5KB |
| 中文是字级 OR | 「超频内存」与「内存超频」结果完全一致，加引号才短语匹配 |
| 小站首查比 searchdb 重 | 233KB vs 79KB gzip |
| 传输体积的交叉点在 50 篇 | gzip 后 searchdb ≈ 每篇 4.65KB，Pagefind 固定 233KB |

Pagefind 是个好东西，但它的好是「不随规模变坏」，不是「一开始就很轻」。**17 篇文章用它，等于给自行车装了个货车的刹车 —— 能用，但没必要。**

等站到 80 篇，我会换。到那时这篇文章里所有命令都还能直接跑。
