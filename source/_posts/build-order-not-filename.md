---
title: '构建顺序不能靠文件名'
cover: /img/cover-2.jpg
description: '总纲页的统计依赖产物最终体积，却必须最后跑。原来靠脚本文件名字母序碰运气，加一个文件就翻车；改成 process.nextTick 排在所有 exit 监听器之后。顺带讲 token 为什么要全站替换。'
keywords: Hexo, 构建顺序, process.nextTick, exit hook, CI 闸门
categories:
  - 记录
tags:
  - 构建
  - CI
  - 方法论
abbrlink: e2804e79
date: 2026-12-08 04:00:00
main_color: '#3a4a5a'
---

Hexo 的 `after_generate` 听起来像「生成完了」，其实不是——那时路由文件还在异步落盘，你改完它们会被覆盖。所以所有后处理都得挂 `exit`。

但挂上 `exit` 只是第一步。多个 exit 钩子之间有顺序，而顺序决定数字对不对。这篇记一次靠文件名排序翻车、两次实测才定型的过程。

## 一、问题：总纲页的数字会过期

架构总览页手写了一张常量表：文章数、产物文件数、总体积、图片占比、Hexo 版本、主题版本。这些数字每次升主题、拆包、加文章都会变，手抄必然过期。

过期一处的索引页比没有索引更害人——读者按它去核对，得出「站点和文档不一致」的结论，然后不再信任任何一篇。

做法是正文写 token——变量名用两个 `@` 包起来，形如 `@@` + `POST_COUNT` + `@@`：

```
@@ + POST_COUNT + @@ 篇 / @@ + SITE_FILES + @@ 文件 / @@ + SITE_SIZE_MB + @@ MB
```

（上面用拼接写法展示，是因为真实 token 会被构建脚本直接替换掉，贴原文读者就看不到占位符长什么样了。）

`scripts/events/overview-stats.js` 在 `exit` 阶段扫 `public/` 统计真实值，整页正则替换。配套的 `tools/verify-overview-stats.js` 在 CI 里断言零残留 token——替换失败就拒发。

## 二、第一版坑：after_generate 被覆盖

最初挂在 `after_generate`。构建日志显示注入成功，产物里却是旧值。

原因：Hexo 触发 `after_generate` 时，部分路由文件仍在异步写入。你在那个时点写进去的数字，随后被异步落盘的原内容覆盖。

改挂 `hexo.on('exit', ...)`。这是所有后处理脚本的共同前提——`asset-version.js`（挂哈希）、`image-assets.js`（webp 替换 + 挂哈希）也都挂在 exit。

## 三、第二版坑：exit 钩子之间的顺序

exit 钩子不止一个：

| 脚本 | 作用 | 对体积的影响 |
|---|---|---|
| `asset-version.js` | CSS/JS 引用挂 `?v=<hash>`，生成 `manifest.<hash>.json` | 改 HTML 字节数，新增 JSON 文件 |
| `image-assets.js` | 图片换 webp、挂 `?v=`、换 onerror 兜底 | 改 HTML 字节数，改图片文件 |
| `overview-stats.js` | 统计产物并注入 token | **依赖前两者的最终结果** |

`overview-stats` 必须在最后跑。先统计再挂哈希，注入的「N 文件 / X MB」就会和最终产物不符。

一开始靠文件名排序：`asset-version` → `image-assets` → `overview-stats`，字母序看着对。

翻车过程：新增一个退出钩子后，Hexo 的脚本加载顺序变了。`asset-version` 和 `image-assets` 谁先跑不固定。有一次注入的是 22.4MB，最终产物是 22.6MB，闸门直接拒发——这是好的，说明闸门在干活。

**靠文件名排序的隐含假设是「加载顺序 = 文件名序」，这个假设没有任何保证。** 加一个文件就变。

## 四、修法：nextTick 排到最后

```js
hexo.on('exit', () => process.nextTick(inject));
```

`process.nextTick` 把 `inject()` 排到当前调用栈清空之后、事件循环继续之前。所有同步注册的 exit 监听器都会先执行完，然后才轮到它。同时它还在 hexo-cli 的 `process.exit()` 之前——否则根本来不及写文件。

连续两次干净构建，顺序一致，闸门全绿。

注释里写清了为什么不用文件名：

```js
// exit 监听器由 Hexo 按脚本加载顺序注册，实测这个顺序在新增文件后会变
// （asset-version 与 image-assets 谁先跑不固定），靠文件名排序不可靠。
// nextTick 排在同步监听器之后、hexo-cli 的 process.exit() 之前，
// 保证统计永远发生在所有改写 HTML / 生成哈希文件之后。
```

## 五、配套坑：token 要全站替换，不是只替那几篇

第一版只扫三篇「引用同一口径」的文章。构建日志显示首页残留 13 处 token。

原因：hexo 的列表页和归档页会渲染文章正文的摘要，摘要里带着上面那种 `@@` + `SITE_FILES` + `@@` 占位符，跟着跑到首页、归档页、标签页上。

所以替换范围必须是产物里**所有** `.html`，而不是指定的几篇：

```js
const htmlFiles = walk(hexo.public_dir).filter(f => f.endsWith('.html'));
```

`TARGET_ABBRS` 那三篇只用来在「文章被删或 abbrlink 撞车」时报警，不参与替换范围限制。

闸门也按全站扫——任何一处 `@@[A-Z0-9_]+@@` 残留都拒发。

## 六、数字口径也要固定

`overview-stats` 统计的是「带扩展名的文件」， deliberately 排除 `_headers` / `_redirects` 这类无扩展名文件——它们由构建脚本在 exit 阶段后写，是否已落盘取决于监听器执行顺序，计入会让数字抖动。

图片统计有两组，别混：

| 口径 | 值（快照） | 含义 |
|---|---|---|
| 产物 `public/img` | 161 文件 / 6.3MB | 实际部署的图片 |
| 源 `source/img` | 另一组数字 | 未经 webp 替换的原始图 |

总纲页显示的是产物侧。文章里如果要写「页面上有多少张图」，那是另一个口径——遍历页面去重后的唯一 URL 数，比文件数小得多。

URL 常量也一样。`ABOUT_URL` 少个斜杠那次，67 篇文章同时变红——失败是好的，但说明常量应该集中定义，别在 helper、闸门、模板里各拼一遍。

## 七、可复用的规则

| 规则 | 做法 |
|---|---|
| 后处理挂 `exit`，不挂 `after_generate` | 后者触发时文件仍在异步落盘 |
| 顺序靠事件循环，不靠文件名 | `nextTick` 排在所有同步 exit 监听器之后 |
| 替换范围按产物全扫 | token 会跟着摘要跑到别的页面 |
| 闸门断言零残留 | 替换失败就拒发，不打印 warning 了事 |
| 统计口径写进注释 | 什么算「一个文件」，说清楚 |
| 常量集中定义 | 少一处拼接，少一类错误 |

最后一条最实在：让错误在构建期爆出来，比让它在读者眼前慢慢腐烂强。

## 结论

构建脚本的顺序是**依赖关系**，不是**命名约定**。命名约定看着整齐，但它会在某次新增文件后悄悄失效——而且失效方式是「数字差 0.2MB」这种不容易一眼看出的偏差。

用事件循环保证顺序，用闸门保证结果。两道都上，才敢让文档里的数字跟着构建自动变。
