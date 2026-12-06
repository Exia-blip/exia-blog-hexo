---
title: 站内搜索选型：14 篇文章 233KB，我为什么还在用 searchdb
cover: /img/cover-3.jpg
description: 给博客选站内搜索时，我把本地 searchdb 和 Algolia 都跑了一遍。本地方案零成本、离线可用，但输入一个加号就能让搜索结果区直接空白；Algolia 有真分词和相关性排序，代价是要在 CI 里多一步上传。这篇给出一张按文章数划线的决策表。
keywords: 站内搜索, hexo-generator-searchdb, Algolia, 本地搜索, 博客搜索
categories:
  - 技术
tags:
  - Hexo
  - 性能
  - 搜索
abbrlink: 1d2237c4
date: 2026-12-04 02:10:00
main_color: '#3d5a80'
---

选站内搜索这件事，网上的文章基本分成两派：一派说「静态博客当然用本地搜索，零成本」，另一派说「Algolia 才是工业级方案」。两边都不提**自己的站点有多大**，而这个变量恰恰是唯一的决策依据。

> **口径锚点（2026-12-04 02:10）**：标题和下文所有体积、延迟数字都是**当时的实测快照**，那一轮站点是 14 篇。2026-12-06 复测：@@POST_COUNT@@ 篇、`search.xml` 976KB（gzip 288KB），已越过文中「< 50 篇」那一档，落在「50 ~ 200 篇：searchdb + 修掉正则崩溃」——**结论没变，档位变了**。当前规模看[架构总览](/posts/a7c3e91b/)（构建期注入，不过期）。

我把两种方案都在自己站上跑了一遍，量了体积、延迟、和三个能直接让功能挂掉的边界条件。结论先放这儿：**14 篇文章、233KB 索引，继续用 searchdb**；但我知道它什么时候会撑不住，也知道换的时候要付什么代价。

## searchdb 到底生成了什么

安知鱼用的是 `hexo-generator-searchdb`，配置就三行：

```yaml
search:
  path: search.xml
  field: post
  content: true
  format: html
```

`content: true` 是关键 —— 它把**每篇文章的完整 HTML 正文**塞进 XML 的一个 `<entry>` 里。不是摘要，不是关键词，是全文，带 `<p>` `<code>` `<table>` 标签的那种。

生成出来的结构长这样：

```xml
<search>
  <entry>
    <title>安知鱼 1.7.0 升 1.7.1：26 个文件逐个 diff</title>
    <url>/posts/c3d81e6f/</url>
    <content><![CDATA[<p>网上关于 1.7.1 的说法基本是两种…</p>
<p>我把两个版本全量 diff 了一遍…</p>]]></content>
  </entry>
  ...
</search>
```

浏览器端拿到之后，`DOMParser` 解析，把每条 `<content>` 的 `textContent` 取出来，**每次按键都跑一遍 `replace(/<[^>]+>/g, '')` 去标签**，再用 `indexOf` 判断命中。

所以它的本质是：**一份随文章数线性膨胀的全文副本，每次搜索在客户端做子串匹配。**

## 实测：14 篇文章的账

| 指标 | 实测值 |
|---|---|
| 条目数 | 14 |
| XML 原始体积 | 233 KB |
| gzip 传输 | 64.9 KB |
| brotli 传输 | 64.3 KB |
| 正文字符总数 | 18.3 万 |
| 单次全量遍历 | 0.55 ms |
| 响应头 | `max-age=0, must-revalidate` |

两个数字值得单独说。

**第一个：遍历成本不是问题。** 0.55ms 跑完 14 篇 18 万字，就算 100 篇也就 4ms 上下，比一次 React 重渲染便宜。所以「本地搜索很慢」这个说法在小站上不成立，慢的是别的东西。

**第二个：`max-age=0, must-revalidate` 是真问题。** search.xml 落在 `_headers` 的默认规则里，没有长缓存。配上主题默认的 `preload: true`：

```
search.xml 请求次数: 1  + 970ms 后触发
```

页面加载完 1 秒就拉走了 64KB，而且**每次访问都要重新验证**。虽然带 ETag 能拿到 304，但往返是实打实的。一篇首页 HTML 才 30KB 出头，等于每个访客为「可能用不到的搜索」多付了两倍首页的流量。

想省这 64KB，把 `preload` 关掉，改成首次打开弹层才拉：

```yaml
local_search:
  enable: true
  preload: false   # 点开搜索才拉索引
```

代价是第一次点搜索图标会有一次 200~400ms 的空窗。这个取舍看你首页的跳出率，没有普适答案。

顺便说个自指的事：这套数字有个讨厌的性质 —— **文章一发布就过时了**。上面那张表测的是 14 篇的状态，而这篇连同另外两篇发布之后，索引立刻变成 17 条、284KB。三篇文章增加了 51KB，平均每篇 17KB。

所以别看绝对值，看这个系数：**每篇文章大约给索引增加 17KB**。按这个增长率，100 篇时是 1.7MB，200 篇时 3.4MB。前面决策表里那条「> 200 篇换方案」的线，就是这么推出来的。

## 三个会让功能直接挂掉的边界

体积只是账面上的成本，下面三条是**真的会坏**的，而且都不在文档里。

### 一、输入 `+ * ( )` 任意一个，结果区直接空白

搜索结果高亮是这么写的：

```js
keywords.forEach(keyword => {
  const regS = new RegExp(keyword, "gi")   // ← 用户输入直接当正则
  matchContent = matchContent.replace(regS, '<span class="search-keyword">' + keyword + '</span>')
})
```

用户输入被原样塞进 `RegExp` 构造函数。实测输入这几个字符：

| 输入 | 页面错误 | 结果 |
|---|---|---|
| `+` | `Invalid regular expression: /+/gi: Nothing to repeat` | 空白 |
| `*` | `Invalid regular expression: /*/gi: Nothing to repeat` | 空白 |
| `(` | `Invalid regular expression: /(/gi: Unterminated group` | 空白 |
| `)` | `Invalid regular expression: /)/gi: Unmatched ')'` | 空白 |

异常抛在 `input` 事件的同步栈里，`innerHTML` 已经先被清空了 —— 用户看到的是**一个空面板，没有任何提示**，只能怀疑自己打错了字。

任何在博客里写过 C++、正则、或者数学公式的人，都会自然地去搜 `c++` 或者 `(?:`。这个坑触发概率不低。

修法只有一行，转义元字符：

```js
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const regS = new RegExp(esc(keyword), 'gi')
```

主题源码在 `themes/anzhiyu/source/js/search/local-search.js`，改完记得 `hexo clean`。

### 二、没有分词，中文搜索靠巧合

搜索逻辑是 `dataContent.indexOf(keyword)`，纯子串匹配，**没有任何分词**。

所以「内存超频」能搜到，是因为这三个字在正文里连续出现过；搜「超频内存」就不行。我实测搜「存超」居然命中了一篇 —— 不是分词起了作用，纯粹是「内存超频」这四个字里「存超」连着。

多关键词是 **AND** 逻辑，空格分隔，每个词都必须在标题或正文里出现：

```
"内存"      → 4 条
"内存 超频" → 2 条   （两个词都得中，范围反而收窄）
```

英文同样吃亏：搜 `cloudflare pages` 命中 8 条，但搜 `pages cloudflare` 顺序反了也是 8 条（因为 AND 不讲顺序），可搜 `cloudpages` 就是 0 条 —— 没有前缀匹配、没有模糊匹配、没有同义词。

### 三、结果顺序 = 文件顺序，没有相关性

命中的条目按 `search.xml` 里的顺序输出，也就是 `hexo-generator-searchdb` 遍历文章的先后。**标题命中正文命中权重完全一样，没有打分。**

搜「内存」，第一篇返回的是 1.7.0→1.7.1 那篇 diff 文章 —— 因为标题里没有「内存」但正文提了一句，而它恰好排在文件前面。真正的主角 DDR5 篇排到第二。

用户看到的第一条不是最相关的，这在小站上还能忍（总共就 4 条），到 50 篇以上就是灾难。

## Algolia 那一边

`algolia_search` 在主题里是现成的，改三行配置就能开：

```yaml
algolia_search:
  enable: true
  hits:
    per_page: 6
```

再加上 `appId` / `apiKey` / `indexName`，以及 CI 里一步索引上传。

它的能力和代价，我按官方文档核过：

| 维度 | searchdb | Algolia |
|---|---|---|
| 费用 | ¥0 | 免费档 10K 搜索/月、50K 条记录 |
| 索引位置 | 你的 `public/` | Algolia 服务器 |
| 分词 | 无，纯子串 | 有，CJK 走字典分词 |
| 相关性排序 | 无 | 有（默认排序 + 自定义 Ranking） |
| 拼写容错 | 无 | 拉丁语系支持，**中文/日文不支持** |
| 离线可用 | 是 | 否 |
| 隐私 | 全文不出站 | 全文上传第三方 |
| 接入成本 | 改配置即可 | 需要 CI 上传 + 三个密钥 |
| 国内访问 | 快（同源） | 看 Algolia 节点，通常可接受 |

两个容易被忽略的点：

**中文没有拼写容错。** 官方文档写得很直白：typo tolerance 对表意文字不适用，因为汉字没有「拼错一个字母」的概念。所以别指望它能救「内存」打成「內存」这类错误 —— 繁简转换倒是会做。

**50K 条记录的免费额度基本等于无限。** 一个写十年、每周一篇的博客也就 500 篇。真正会先撞的是 10K 次/月的搜索请求，但一个日均 300 访客的小站，就算人人搜一次也才 9000 次。**对个人博客来说 Algolia 的钱不是问题，问题是索引要在 CI 里维护。**

至于 DocSearch，它是另一个免费项目，但只对**技术文档站**开放申请，个人博客不给过。别浪费时间。

## 决策表：按文章数划线

这不是「哪个更好」的问题，是「你现在在哪一段」：

| 文章数 | 建议 | 理由 |
|---|---|---|
| < 50 | searchdb | 索引 < 800KB，子串匹配够用，零维护 |
| 50 ~ 200 | searchdb + 修掉正则崩溃 | 开始感到排序不合理，但还不值得上云 |
| > 200 | 换 Algolia 或 Pagefind | 索引过 3MB，无排序的缺陷压不住了 |

写这篇时的 14 篇在表格第一行；现在 @@POST_COUNT@@ 篇在第二行，建议仍是 searchdb —— 但上面那个正则崩溃必须修，那不是选型问题，是 bug。（档位按写稿时 14 篇算的当前位置；表格本身不随篇数变。）

**如果你要换，接入步骤是这样：**

```bash
# 1. 本地生成索引并上传（一次性 + 每次构建）
npm i hexo-algoliasearch --save
```

```yaml
algolia:
  appId: XXXXXXXXXX
  apiKey: 你的_ADMIN_KEY        # 只在本地/CI 用，绝不进前端
  adminApiKey: 同上
  indexName: exia_blog
  chunkSize: 5000
  fields:
    - content:striphtml
    - title
    - url
    - tags
```

`apiKey` 这里填的是 **Admin Key**（写权限），它只能出现在 CI 的 Secrets 里；前端用的 `search-only key` 是另一个，权限只有查询，暴露在 HTML 里是设计允许的。**这两个别搞混**，把 Admin Key 打进前端等于把索引的写权限公开。

## 一个没选但值得看的方案

Pagefind 是这两年的新选择：构建时对 `public/` 做静态索引，切成按需加载的小分片，浏览器只在搜索时下载命中的那几个。它同时解决了 searchdb 的三个问题 —— 有 BM25 排序、有分片加载、体积随查询增长而不是随文章数增长。

代价是它需要跑一次 WASM，且中文分词质量不如 Algolia 的字典方案（它按语言做 stem，中文基本是字级切分）。

对 200 篇以上的纯静态站，这是我最看好的路线。但 @@POST_COUNT@@ 篇还轮不到它上场 —— 现在换，等于为一个不存在的问题增加构建步骤。

## 小结

- searchdb 的**体积和速度都不是瓶颈**（写稿时 14 篇 233KB / 0.55ms；2026-12-06 复测 @@POST_COUNT@@ 篇 976KB / gzip 288KB），真正的缺陷是无分词、无排序、正则崩溃
- 正则那一条是必修 bug，一行转义就能修，跟选型无关
- `preload: true` + `max-age=0` 让每个访客多付 64KB，关掉 preload 是零成本优化
- Algolia 对个人博客**不缺额度**，缺的是「值不值得为索引维护一条 CI 流水线」
- 决策看文章数：50 篇以内别折腾，200 篇以上别硬撑

顺手记一句：`preload` 关掉之后，搜索图标的首次点击会有个 300ms 左右的空窗，我在弹层里加了个 loading 态兜底（主题本来就有 `#loading-status`，只需要把 `preload` 改成 false 它就会自己显示）。
