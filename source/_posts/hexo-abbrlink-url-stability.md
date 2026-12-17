---
title: hexo-abbrlink 值得装：不是因为它短，是因为它锁死了 URL
cover: /img/cover-3.jpg
description: 装了 abbrlink 之后 URL 变成 /posts/3ef0a883/ 这种八位十六进制。所有人都在说它"短、好看、对 CDN 友好"。我实测了三个场景，发现真正的价值只有一个：第一次生成之后，URL 就再也动不了了。另外两个场景是坑，一个会让文章凭空消失，一个会让全站链接一次性报废。
keywords: hexo-abbrlink, 永久链接, permalink, 博客 URL, crc32, CDN 缓存
categories:
  - 技术
tags:
  - Hexo
  - Cloudflare
  - 部署
series: URL 与链接
abbrlink: 3ef0a883
date: 2026-12-04 02:00:00
main_color: '#3f6b4a'
---

## 先说结论

abbrlink 的价值不在"短"。

短只是副产品。真正的问题是：**Hexo 默认的 permalink 里塞着标题，而标题是会变的。** 你改一个字，URL 就换一个，所有指过来的链接全部 404——搜索引擎的索引、别人友链里的地址、你自己贴在别处的分享链接、RSS 订阅者本地存的那份存档，一起作废。

abbrlink 干的事很朴素：**第一次生成时按标题算一个哈希，写进文章头部，之后永远不再算。** URL 从此和标题解耦。

至于"对 CDN 缓存友好"这半句——在我这套架构里其实不成立，后面会拿自己站点的响应头打自己的脸。

---

## 默认 permalink 的真实代价

Hexo 装完默认是这样：

```yaml
permalink: :year/:month/:day/:title/
```

中文标题会被 percent-encode。我拿站上六篇文章算了一下，同一个域名下两种方案的 URL 长度：

| 标题 | 日期+标题方案 | abbrlink |
|---|---|---|
| 这台机器值得记录的几个配置 | 152 字符 | 38 |
| 零成本博客架构：Hexo + GitHub + Cloudflare Pages | 149 字符 | 38 |
| 安知鱼 1.7.0 升 1.7.1：26 个文件逐个 diff | 156 字符 | 38 |
| 用 Hexo + 安知鱼搭一个博客，并部署到 Cloudflare Pages | **196 字符** | 38 |

196 字符长这样：

```
https://exia.dpdns.org/2026/12/01/%E7%94%A8%20Hexo%20+%20%E5%AE%89%E7%9F%A5%E9%B1%BC%E6%90%AD%E4%B8%80%E4%B8%AA%E5%8D%9A%E5%AE%A2%EF%BC%8C%E5%B9%B6%E9%83%A8%E7%BD%B2%E5%88%B0%20Cloudflare%20Pages/
```

压缩到 1/5。这个长度差在几个地方是真的疼：

- **IM 分享**：微信、QQ、Telegram 的链接预览对超长 URL 处理不一致，有的会截断成 `...`，点开就是 404
- **curl 和 git bash**：`%` 和 `+` 在 shell 里要引号，粘来粘去经常少一个字符
- **日志和统计**：一堆 `%E9%9B%B6` 根本没法肉眼读，排查问题时得先解码
- **有些 WAF/CDN 对 URL 长度有硬限制**，196 字符已经接近某些默认值

---

## abbrlink 到底做了什么

配置就四行：

```yaml
# _config.yml
permalink: posts/:abbrlink/

abbrlink:
  alg: crc32   # crc16(默认) / crc32
  rep: hex     # dec(默认) / hex
  force: false
```

翻源码（`hexo-abbrlink@2.2.1`），核心就一句：

```js
// lib/logic.js
if (!abbrlink || config.force) {
  let res = opt_alg == 'crc32' ? crc32.str(data.title) >>> 0 : crc16(data.title) >>> 0
  abbrlink = model.check(res)          // 查重
  abbrlink = opt_rep == 'hex' ? abbrlink.toString(16) : abbrlink
  data.abbrlink = abbrlink
  // 然后 fs.writeFileSync 把 abbrlink 写回你的 .md 文件
}
```

三个要点：

1. **输入是 `data.title`，不是文件名、不是日期、不是正文。**
2. **只有 `abbrlink` 为空或者 `force: true` 时才计算**——这是整个插件的命门。
3. **算完会直接改写你的源文件**，把 `abbrlink: xxx` 塞进 front-matter。所以它是一次性动作，第二次构建时 `abbrlink` 已经有值，整个 if 块跳过。

这篇自己的 abbrlink 是 `3ef0a883`，就是标题那串字算出来的。可以自己验：

```bash
node -e "const c=require('hexo-abbrlink/lib/crc32');console.log((c.str('hexo-abbrlink 值得装：不是因为它短，是因为它锁死了 URL')>>>0).toString(16))"
# 3ef0a883
```

---

## 实测一：标题改了，URL 纹丝不动

这是卖点，得证明。

我拿一篇真文章，把标题改成一个完全不同的字符串，重新构建：

```bash
# 改之前
title: 这台机器值得记录的几个配置
abbrlink: 6ebd4c6e

# 改成
title: 这台机器值得记录的几个配置（标题已改，测试 abbrlink）

# 构建
npx hexo generate
```

结果：

```
INFO  Generated: posts/6ebd4c6e/index.html
```

URL 还是 `6ebd4c6e`，front-matter 里的值也没被覆盖。

这就是全部价值。标题从 12 个字改成 24 个字，URL 一个字符都没动。**写博客的人都知道标题是要反复改的**——发出去觉得不够准，过两天补一句限定词；或者发现标题有歧义，加个定语。有 abbrlink 这些都不用付代价。

顺带一个反面验证：`hexo-anzhiyu-cloudflare.md` 这篇在 `force: true` 下 abbrlink 也没变（后面那张表里它没出现），因为它的标题算出来**正好**就是 `f4bdcb3c`。这说明它当初是插件真算出来的，不是我手填的。

---

## 实测二：手填重复，一篇文章凭空消失

这个坑我在测试时才发现，副作用比想象严重。

造两篇文章，abbrlink 都填 `deadbeef`：

```yaml
# A 篇
title: 撞车测试 A
abbrlink: deadbeef

# B 篇
title: 撞车测试 B
abbrlink: deadbeef
```

构建，零报错。产物目录：

```
public/posts/deadbeef/index.html     ← 只有这一个
```

打开看标题：

```html
<title>撞车测试 A | Exia 的博客</title>
```

**B 篇不见了，而且构建过程一句警告都没有。**

原因是源码里这个位置：

```js
if (!abbrlink || config.force) {
  ...
  abbrlink = model.check(res)   // 查重在这里面
  ...
}
model.add(abbrlink)             // 但登记在外面
```

因为 A 和 B 的 front-matter 都有 `abbrlink`，两个都跳过了 `if` 块，**`model.check()` 的查重逻辑根本没机会执行**。两篇都往 `model.add()` 里登记了 `deadbeef`，都生成到同一个路径，后写覆盖前写。站点里仍然有两篇文章的列表项、标签、RSS 条目，但点进去都是同一份内容。

对自动生成的文章，查重是生效的——因为走的是 `if` 分支。手工填的值是查重的盲区。

所以：**要么全交给插件，要么手填时自己保证唯一。** 别一半一半。

---

## 实测三：`force: true` 是核按钮

把 `force` 改成 `true` 跑一次，同时记录前后差异：

| 文章 | 改动前 | 改动后 |
|---|---|---|
| hello-world | `1b2c3d4e` | `acf5da54` |
| markdown-playground | `a1b2c3d4` | `975f8cef` |
| hardware-notes | `6ebd4c6e` | `a5637d8a` |
| pages-dev-301-middleware | `a1c7e93f` | `bde80411` |
| fcircle-build-time-rss | `7d2b84e1` | `6dad058c` |
| zero-cost-blog-arch | `c94f0a62` | `eede34fb` |
| hexo-anzhiyu-cloudflare | `f4bdcb3c` | `f4bdcb3c` ← 本来就是这个值 |
| …（共 12 篇） | | **全部换掉** |

一次构建，**12 篇文章的 URL 全部变更**。已经发出去的链接、已被搜索引擎收录的页面、几个月的访问统计，一次性归零。

`force: true` 只有一种合法用途：**你确定要把当前这套自动生成的值推倒重算**（比如测试期间填了一堆假值，上线前想统一）。

顺便说个自己的教训：上表里 `1b2c3d4e`、`a1b2c3d4`、`a1c7e93f` 这些都是我写文章时手填的"看起来像 abbrlink"的假值，只有 `f4bdcb3c` 和 `6ebd4c6e` 是插件真算的。看着没区别，但假值有个隐患——它们不参与任何校验，跟"随手填的字符串"没两样。要么干脆留空让插件填，要么手填前就接受"这些值是随便的"。

---

## 为什么默认参数是个坑

上面那张撞车表里最正常的一行，是 `hexo-anzhiyu-cloudflare` 不变。其余全变，说明默认值不稳定。

但更大的问题在默认参数本身：

```js
alg: crc16   // 默认
rep: dec     // 默认
```

`crc16` 的值域是 0~65535，`dec` 输出 5 位十进制，比如 `38472`。整个命名空间只有 65536 个位置。

按生日问题算一下碰撞概率（`p ≈ 1 - e^(-N²/2M)`）：

| 文章数 | `crc16`+`dec`（默认） | `crc32`+`hex` |
|---|---|---|
| 50 | 1.85% | ≈ 0% |
| 100 | 7.27% | 0.0001% |
| 200 | 26.19% | 0.0005% |
| 500 | **85.10%** | 0.0029% |
| 1000 | 99.95% | 0.0116% |

写满 500 篇，用默认参数有 85% 的概率已经撞过车。而撞车在自动生成路径下是**静默 +1**：

```js
let checKCrc = function(res) {
    if (crcRes.indexOf(res) > -1) {
        res++;              // 撞了就 +1
        return checKCrc(res);
    }
}
```

`abc123` 撞了变 `abc124`。这个值跟标题完全无关，你在文章里怎么找都找不到规律——而且如果那篇文章已经发布过，改这一下就是一次 URL 变更。

`crc32` + `hex` 是 4.29e9 个位置，比 `crc16` 大 65536 倍。**装上就该改这两个参数，别用默认值。**

---

## 对 CDN 缓存友好？这半句我得收回

几乎所有 abbrlink 的介绍都会写"URL 稳定，对 CDN 缓存友好"。我原来也这么以为，直到看了自己站点的响应头：

```bash
curl -sI https://exia.dpdns.org/posts/3ef0a883/ | grep -i cache-control
# cache-control: no-cache, no-transform, s-maxage=60
```

**HTML 边缘只缓存 60 秒。**

在这种策略下，URL 稳不稳定对缓存命中率的影响几乎为零——反正一分钟就过期了。真正靠 UUID 吃饭的是那些对静态资源做一年 immutable 的场景，可那些资源本来就带内容哈希（我站上的 `?v=` 参数），跟 abbrlink 没关系。

所以诚实的结论是：

| 常见说法 | 实际情况 |
|---|---|
| "URL 短、好看、好记" | 成立。196 → 38 字符，实测。 |
| "对 CDN 缓存友好" | **在我这套架构下不成立**。HTML 只缓存 60s，缓存键稳不稳定无所谓。 |
| "改标题不掉流量" | 成立，而且是唯一真正重要的收益。 |

abbrlink 的收益全在**站外**：搜索引擎索引、别人友链里的链接、你贴在论坛和群里的分享、RSS 订阅者的本地存档、文章被转载时带回去的原文链接。这些东西的共同点是——**你没法回头去改**。

一个链接的有效期是永久，而标题的寿命通常只有几天。

---

## 三条纪律

1. **`alg: crc32` + `rep: hex`**。默认的 crc16/dec 在 500 篇时有 85% 撞车率。
2. **`force: false` 别碰**。除非你明确要让全站 URL 重算，否则它就是一次全站链接报废。
3. **手填只在一种情况下做：你确定要一个语义化的短链，并且自己保证唯一。** 混着手填和自动生成，撞车时会有一篇文章静默消失。

装它的理由可以压缩成一句话：**你写博客，迟早会想改标题。**
