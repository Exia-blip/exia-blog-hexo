---
title: 查「有没有新版」要问三个问题，我以前只问一个
cover: /img/cover-1.jpg
description: 'Hexo 的 npm latest、主题的 GitHub release、分支上的未发版提交，是三个互不等价的版本。npm outdated 返回空只能证明第一项持平——把三个口径混成一个，就会得出「没有更新」或者「必须升级」两种都错的结论。'
keywords: 版本, npm, release, 分支, 依赖管理, Hexo, 安知鱼
categories:
  - 技术
tags:
  - 方法论
  - Hexo
abbrlink: d81f4c02
date: 2026-12-15 00:00:05
main_color: '#2f4a5c'
---

> 口径锚点（2026-12-15）：npm latest `8.1.2`、主题 release `1.7.1`、main 分支领先 1 个提交，均为本次查询的快照。版本会动，查法不会。

有人问这站要不要升 Hexo、主题有没有新版。我以前回答这类问题的方式是跑一条 `npm outdated`，看有没有输出。这次把三个口径分开查了一遍，发现「有没有更新」根本没有单一答案。

## 三个问题，三个答案

| 问的是什么 | 命令 / 来源 | 本次结果 |
|---|---|---|
| npm registry 上最新发布版 | `npm view hexo version` / registry `latest` | `8.1.2` |
| 已装依赖有没有可升版本 | `npm outdated --json` | `{}` |
| 主题最新正式发布 | GitHub `releases/latest` | `1.7.1`（2025-12-10） |
| 主题主线是否已发版 | `compare/1.7.1...main` | `ahead_by: 1`，未发版 |

本地 `package.json` 里 `hexo` 写的是 `^8.0.0`，实际安装 `8.1.2`。npm 的 latest 就是 `8.1.2`——**持平**。`npm outdated` 返回空对象，说明所有直接依赖都在满足范围的最新版上——**没有一项需要升**。

主题这边：本地 `themes/anzhiyu/package.json` 版本 `1.7.1`，GitHub 最新 release 也是 `1.7.1`。**持平**。

但 main 分支比 `1.7.1` 多一个提交：2026-01-05 的 `feat(artalk): 增强评论数量检索并添加暗黑模式支持 fix #340`，改了两个 pug 文件。

于是同一个问题出现三个答案：按 npm 看没有新版，按 release 看没有新版，按分支看有一个未发版提交。只问其中一个，都会漏掉另外两个。

## 那个未发版提交，对本站是零收益

`72439d9` 做的是两件事：Artalk 评论数接口从 `/api/v2/pages/pv` 换成 `/api/v2/stats/page_comment`，以及评论组件跟随站点暗黑模式。

本站评论用的是 Waline，不是 Artalk。`compare` 返回的 `files` 只有：

```
layout/includes/header/post-info.pug
layout/includes/third-party/comments/artalk.pug
```

两个文件都不在本站的调用链上。**上游有新提交 ≠ 这个站点需要跟**。这和之前记过的「不追版本」判断是同一类，但理由不同：那次是不想为版本变化付出代价，这次是改动落在一条自己根本没走的路径上。详见[不追版本的决定](/posts/31e778f3/)。

## 为什么不能直接覆盖主题

本地主题不是 npm 装的，是直接 vendored 进仓库的 `themes/anzhiyu/`，历史里有 43 次针对它的提交：首访刷新误判、CSS 去重、JSON-LD 输出、PJAX 弱网兜底、manifest 哈希化……全都在这个目录里。

上游 1.7.0 → 1.7.1 的 diff 我当时是逐文件对的，26 个文件，没有一处改视觉，记录在[那次 26 文件 diff](/posts/c3d81e6f/)。即便如此也没做整包替换——vendored 目录一旦 `git clone` 覆盖，43 次本地改动一次性全丢，而且丢的是已经上线跑稳的修复。

正确的动作顺序是：先看 `compare` 的 `files` 列表 → 判断每个文件是否在自己的调用链上 → 只挑相关的改 → 跑闸门和 clean/generate。这次的 `files` 列表两项都无关，所以动作是「什么都不做」。

## 把口径写成一句话

以后查版本，固定问三句：

1. registry 的 latest 是什么？（`npm outdated` 只能覆盖这一层）
2. 上游最新 release 是什么？（npm 包可能落后于 release，主题 npm latest 还停在 `1.7.0`）
3. 分支上有没有 release 之后的提交？（有也不等于要升，先看它改了哪些文件）

三个答案出来再决定。只跑 `npm outdated` 就宣布「没有更新」，是把一个工具的覆盖范围当成了事实的全部。
