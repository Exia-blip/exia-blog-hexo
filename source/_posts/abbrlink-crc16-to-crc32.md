---
title: 'abbrlink 从 crc16 迁到 crc32：URL 一次性全换的代价'
cover: /img/cover-2.jpg
description: 'hexo-abbrlink 默认 crc16 + dec 只有 65536 个位置，几百篇时碰撞概率高得离谱；手填 abbrlink 又绕过了查重逻辑，重复会导致文章静默消失。这篇算清楚迁移账：为什么改算法必须考虑 force 开关，以及为什么本站最终选了手填固定链接。'
keywords: Hexo, abbrlink, crc32, crc16, 固定链接, 碰撞概率
categories:
  - 技术
tags:
  - Hexo
  - 部署
  - 踩坑
series: URL 与链接
abbrlink: d2e8b5f4
date: 2026-12-04 23:05:00
main_color: '#8a5a9c'
---

固定链接这件事，平时完全没存在感，出事的时候一篇静默消失，连报错都没有。

本站现在 @@POST_COUNT@@ 篇文章全部手填 `abbrlink`，配置是 `crc32 + hex`。这篇把为什么不继续用默认值、以及迁移时最危险的开关讲清楚。

## 一、默认值的问题：65536 个位置

`hexo-abbrlink` 默认 `crc16 + dec`：

```yaml
abbrlink:
  alg: crc16
  rep: dec
```

`dec` 是十进制，crc16 的值域是 0–65535，也就是**全站只有 65536 个可用路径**。

按生日悖论算碰撞概率：500 篇时至少一次碰撞的概率是

```
1 - exp(-500 × 499 / 2 / 65536) ≈ 85%
```

不是「可能撞」，是「大概率撞」。而且越往后越密：写到 700 篇时已经超过 99%。

本站目前的配置：

```yaml
abbrlink:
  alg: crc32   # support crc16(default) and crc32
  rep: hex     # support dec(default) and hex
  drafts: false
  force: false
```

crc32 + hex 是 8 位十六进制，值域 2³²，几百篇的碰撞概率可以忽略。

## 二、更危险的是手填查重盲区

换成 crc32 只是降低概率，真正让人丢文章的是另一件事。

看 `hexo-abbrlink` 的逻辑：

- `model.check()`（查重）写在 `if (!abbrlink || force)` 分支**里面**
- `model.add()`（写入）写在分支**外面**

也就是说：

| 场景 | 查重是否执行 |
|---|---|
| 没手填 abbrlink，自动生成 | 执行 |
| 手填 abbrlink | **不执行** |
| `force: true` | 执行，但会重写全站 |

手填两个重复的 abbrlink，结果是两篇文章写同一个输出路径，后写的覆盖先写的。Hexo 不报错，日志一片正常，产物里少一篇。

本站 @@POST_COUNT@@ 篇全是手填的，所以校验必须自己写：

```bash
awk '/^---$/{c++;next} c==1 && /^abbrlink:/' source/_posts/*.md \
  | sort | uniq -d
```

**不能用 `grep '^abbrlink:'`**——正文里的代码块示例会被抓进来，误报一堆重复。awk 那个写法只在第一个 `---` 到第二个 `---` 之间取值，也就是只认 front-matter。

## 三、force: true 的连锁反应

配置里的 `force` 是最容易被误用的开关。

它做的事是：对**所有文章**重新计算 abbrlink，忽略已有的值。后果：

- 全站 @@POST_COUNT@@ 个 URL 一次性全换
- 搜索引擎已收录的链接全部变成 404
- 友链、分享链接、RSS 存档里的旧地址全部失效
- 站外引用不可恢复（除非写 301 映射）

本站对合并过的文章写过 301：

```js
const MOVED_POSTS = {
  '/posts/e5a71b3c/': '/posts/9ac7ee97/',
  '/posts/e5a71b3c': '/posts/9ac7ee97/',
};
```

这是合并文章时一条链接必须作废的补救，只是单条还能这么做。`force: true` 一次换 29 条，就是 29 条映射，维护成本陡增。

所以正确做法是：

1. 把 `alg` / `rep` 改成 `crc32` / `hex`
2. **保持 `force: false`**
3. 新文章用新算法生成，已发布的链接原样保留

代价是站内链接格式不统一（旧的 8 位 hex 和新的 8 位 hex 其实看不出区别，但来源不同），换来的是零外部链接失效。

## 四、本站的实际选择：全部手填

既然自动生成的碰撞概率已经很低，为什么还全手填？

因为手填能表达语义。比如：

- `9ac7ee97` 是 DDR5 调参总账
- `a1c7e93f` 是 pages.dev 301 中间件
- `3ef0a883` 是 abbrlink 那篇本身

这些值本身没有语义，但和文章一一绑定后，改标题、改分类、移动文件都不会动 URL。自动生成的话，某些操作会触发重算——具体取决于插件版本和触发条件，这个不确定性本身就够烦人。

代价就是第二节说的查重盲区。所以流程里固定加了一步：

```
写完新文章 → awk 校验 abbrlink 唯一性 → hexo clean && generate → 检查产物数量
```

上次写 7 篇新文章时，就是因为少了产物检查这一步，第 7 篇的 front-matter 里 `description` 写了 `cache: true` 没加引号，YAML 把它当嵌套映射，Hexo **静默跳过该篇且零报错**。生成后数产物才发现少一篇。

教训是：**Hexo 对 front-matter 异常的宽容度过高，任何写操作之后都要数产物**。

## 五、一个 Git Bash 专属的坑

造测试文章不要用 shell 的 `printf`：

```bash
printf 'title: test\n---\n' > test.md
```

Git Bash（MSYS）会把 `\n` 转成字面 `/n`，YAML 直接烂掉。用 Write 工具或者 Python 写文件，别用 `printf`。

## 六、「abbrlink 对 CDN 缓存友好」在本站不成立

常见说法是：固定链接路径稳定，CDN 缓存命中率高。

本站的 HTML 响应头是：

```
Cache-Control: no-cache, no-transform, s-maxage=60
```

边缘只缓存 60 秒。也就是说，不管 URL 是不是固定，60 秒后都要回源校验。所谓的缓存收益在这里几乎为零。

abbrlink 的真实收益全部在站外：

- 搜索索引里的 URL 稳定
- 友链和分享链接不会失效
- RSS 存档里的历史链接可访问
- 别人引用时能稳定指向

如果站点 HTML 是长缓存，固定链接确实有额外收益；本站不是，所以别拿缓存当理由——**拿「外部引用稳定」当理由就够了**。

## 七、结论

| 决策 | 建议 |
|---|---|
| 算法 | crc32 + hex，别用默认的 crc16 + dec |
| force | 永远保持 false，除非准备写全量 301 |
| 手填 | 可以，但每次必须自己查重 |
| 校验 | awk 只取 front-matter，不用 grep |
| 写完 | 数产物，Hexo 会静默跳过坏 front-matter |

固定链接的价值在于「不变」。为了让它真正不变，宁可在构建流程里多设两道闸门，也别指望插件自己兜底。
