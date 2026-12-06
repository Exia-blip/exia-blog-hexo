---
title: 'bench-hexo 在我这儿跑不起来：一次工具版本不匹配的排查'
cover: /img/cover-2.jpg
description: 'bench-hexo 0.2.2 承诺给出 Hexo 构建的分阶段耗时。在这站上，profiling 只打印帮助、benchmark 崩在 processing mark 缺失。这篇记录排查过程——以及为什么决定不修它。'
keywords: bench-hexo, Hexo 8, 构建性能, 工具排查, 0x
categories:
  - 踩坑
tags:
  - Hexo
  - 性能
  - 踩坑
abbrlink: 6564e7c7
date: 2026-12-06 20:51:00
main_color: '#3b4a4a'
---

写《构建规模实验》时我想要一组分阶段耗时：Load Plugin / Process Source / Render Posts / Render Files / Save Database。自己包 `time` 太粗，搜到 `bench-hexo`，描述里正好写着这五段。

装上，跑，两条命令都没给我想要的东西。

## 一、先看工具承诺了什么

`bench-hexo@0.2.2`，两个子命令：

- `profiling`：声称用 0x 生成 flamegraph，给出构建阶段耗时
- `benchmark`：声称跑冷构建，给出分阶段统计

这正好是我要的。

## 二、profiling：跑了，但跑的不是构建

执行：

```bash
npx --yes bench-hexo profiling
```

终端打印出**完整的 hexo 命令帮助**——bail、concurrency、deploy、force、watch 那些选项。没有构建日志。

工具最后报告：

```
Profiling complete. Flamegraph saved to 0x directory.
```

我去看 `0x` 目录，45MB 的 flamegraph。打开，里面记录的是**打印帮助**这个动作——node 启动、加载模块、输出文本、退出。没有任何渲染或写盘的调用栈。

工具给的站点统计是真的：

```
Number of posts: 45          Number pages: 29
Number of post assets: 0     Number of page assets: 159
Avg of post content length: 12894
Avg of page content length: 71140
Number of tags: 14           Number of categories: 3
Number of routes: 263
```

但这不是性能数据。它统计的是站点内容，不是构建耗时。

**根因**：工具内部执行的是一个没有子命令的 `hexo`。在它适配的 Hexo 版本里，裸 `hexo` 可能默认跑 `generate`；到 Hexo 8，裸 `hexo` 只打印帮助。工具没报错，因为它不检查子进程到底做了什么。

目录里的 45MB flamegraph 最后删掉了。

## 三、benchmark：崩在一个 mark 上

换 `benchmark`：

```bash
npx --yes bench-hexo benchmark
```

这次它真的做了冷构建——先 clean，再 generate。然后崩：

```
DOMException: The "processing" performance mark has not been set
```

`processing` 是工具自己 `performance.mark()` 的锚点。它在构建完成后 `performance.measure()` 这个 mark，但 Hexo 8 的某个环节把 mark 清掉了——或者工具期待的生命周期钩子在 Hexo 8 上不再触发。

我去翻了工具的入口，确认它依赖 Hexo 内部事件来打点。Hexo 8 的事件顺序或名称变了，mark 没打上，measure 就抛。

**这不是我的构建有问题。** 同一个站点 `npx hexo generate` 正常，产物完整，闸门全绿。只是工具读的一个 mark 不存在。

## 四、决定不修

我有三条路：

1. fork 一份，把 `performance.measure('processing')` 改成可选读取
2. 在 Hexo 8 里把那个 mark 补回去
3. 不用它

选了第三条。理由很直接：**我已经拿到我需要的结论了。**

用 `hexo generate --debug`，日志每行带时间戳。取五个锚点：

| 阶段 | 耗时 |
|---|---|
| 启动 | 3.6s |
| 源处理 | 3.9s |
| 模板渲染 | 7.0s |
| 写盘 | 0.2s |
| 收尾 | 0.4s |

结论：**构建慢在模板，不在 markdown。** 模板渲染 7.0s，占了大头；写盘只有 0.2s。

这个结论足够支撑我的决策——要优化构建，该动的是模板，不是文章数量。bench-hexo 那五段分阶段耗时即使拿到了，也不会改变这个结论。

修工具是为了满足「工具应该能跑」这个洁癖。洁癖不产生内容。

## 五、这件事留下的东西

文章里没有假装拿到分阶段数据。完整写了工具崩在哪里、profiling 实际跑了什么、45MB flamegraph 里是什么，以及用什么替代方案拿到结论。

`--debug` 拆段法的细节写在 [构建规模实验](/posts/58bd1ad9/) 里。四组 20/44/60/80 篇、每组五次冷构建，拟合出 `16.10s 固定 + 27.3ms/篇`——那组数字是实测的，不是工具给的。

**一个工具的失败过程本身可以是内容。** 前提是别把没测到的东西写成测到了。
