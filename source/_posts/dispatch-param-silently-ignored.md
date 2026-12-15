---
title: 日志里那行 echo 是命令回显，不是执行结果
cover: /img/cover-3.jpg
description: '清缓存传了 urls 参数，日志里搜到「清单来源：默认清单」就断定传参没生效。两笔 run、一次并发、一行 echo 回显把结论带偏了——参数其实生效了。'
keywords: GitHub Actions, 日志, 判据, 缓存, 误判
categories:
  - 技术
tags:
  - Cloudflare
  - 方法论
  - CI
abbrlink: 9c2e5a73
date: 2026-12-16 00:30:00
main_color: '#2c4436'
---

> 口径锚点（2026-12-16）：本文结论当日已更正。最初写成「dispatch 传参没生效」，复核两笔 run 的原始日志后确认传参是生效的，错误出在读日志的方式。两笔 run 的 ID 和 purged 列表是当日实测值。

站上的 [资源版本化四件套](/posts/a3d7f2e1/) 里，裸路径是最容易漏的一环。

先说清楚这算什么问题。`/js/reports-admin.js` 线上还是旧字节 3123，本地已经 3319。页面引用的是 `?v=b84db41d1b` 哈希版，用户看到的是新脚本，功能不受影响。但裸路径按 immutable 长期缓存，任何直接访问这个地址的人拿到的还是旧字节。不致命，属于卫生问题——而卫生问题不处理就会一直烂在那儿。

## 一次看起来很清楚的误判

站上有现成的 `cache-purge.yml`，支持 `workflow_dispatch` 手动触发。我用 GitHub API 调 dispatch，payload 里带了三个 URL，跑完去日志里搜「清单来源」，看到：

```text
echo "清单来源：tools/purge-targets.txt"
```

结论下得很快：传参没生效，workflow 读的是默认清单。结果之所以正确，是因为默认清单恰好包含那三个 URL——我把这个写成了一篇文章。

后来复核，两件事同时错了。

## 第一件事：读错了 run

`cache-purge.yml` 有两个触发源：我手动 dispatch 的 `workflow_dispatch`，以及部署成功后的 `workflow_run`。当时刚 push 过一笔，部署完成时自动触发了第二笔，而且它的创建时间比我的 dispatch 更晚。

我查的是 `runs?per_page=1`——拿到的是后那笔自动触发的运行。两笔因为 `concurrency.group` 串行排队，但日志是两个不同的 run。

| run id | event | purged 条数 |
|---|---|---|
| `49594751146` | `workflow_dispatch` | **3**（正是我传的那三个） |
| `49595249430` | `workflow_run` | 33（默认清单） |

传参从头到尾都生效了。

## 第二件事：把命令回显当成了输出

GitHub Actions 会把脚本里的 `echo "..."` 这行命令本身也写进日志。我搜到的是那行命令的文本，不是它执行后的输出。

dispatch 那笔日志里真实的执行结果是：

```text
purge 第 1 批 3 个
  purged https://exia.dpdns.org/js/reports-admin.js
  purged https://exia.dpdns.org/js/pug.js
  purged https://exia.dpdns.org/js/pug.min.js
```

只有三条，就是我传的。而默认清单有 33 条，两笔的 purged 数量差了一个数量级——这个判据比搜「清单来源」可靠得多。

## 判据要看结果，也要看是不是那一次结果

这和之前 [闸门全绿但机制描述过期](/posts/7c2e9a41/) 是同一类：观察的对象不对，绿灯反而更危险。这次更绕一层——观察的对象对了（确实是清除日志），但看的是另一笔运行。

三条规矩：

1. 查 workflow 运行结果必须带上 `event` 字段。`per_page=1` 在并发触发的场景下不可靠，两笔 run 只差几分钟，肉眼很容易拿错。
2. 区分「命令回显」和「实际输出」。搜日志时优先搜结果行（这里是 `purged`），不要搜流程说明文字。
3. 结果对了不代表你看的那笔就是你要的那笔。这次两笔都成功、都 clean，唯一的区别是清了 3 条还是 33 条。

## 代码侧的修法

光记住规矩不够，把歧义从源头消掉：

- 清单来源改由 `cf-cache.mjs` 自己打印。脚本里 `console.log` 的输出没有命令行回显，日志里只有一行真实结果，还带条数：`清单来源：CF_PURGE_URLS（workflow_dispatch 输入），共 3 条`。
- workflow 不再 `echo` 来源，只负责准备环境变量。
- `CF_PURGE_URLS` 有内容但解析不出合法 URL 时直接报错，不静默降级到默认清单——否则传参格式写错也会「看起来成功」。
- `github.event.inputs.urls` 换成 `inputs.urls`，两种触发事件下都安全。

复查仍然要做：`edge-drift.mjs` 报 188 个资源漂移 **0**，线上裸路径 3319 字节，和本地一致，且包含新加的 401 清理逻辑。这部分结论没变——缓存确实清干净了，只是我把清它的那笔 run 认错了。
