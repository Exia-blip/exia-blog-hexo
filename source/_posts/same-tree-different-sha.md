---
title: 两棵树一模一样，Git 却说我们分叉了
cover: /img/cover-4.jpg
description: 'ahead 1, behind 1 看起来是真分叉，但两边 tree SHA 完全相同。Git 判分叉看 commit 图不看树内容，API 建的提交和本地提交指向同一棵树却是两个对象。记怎么用树 SHA 判假分叉，以及为什么重建 commit 对象的尝试会失败。'
keywords: git 分叉, tree sha, commit sha, reset --soft, ahead behind
categories:
  - 技术
tags:
  - 部署
  - 方法论
  - 踩坑
abbrlink: f93d4e51
date: 2026-12-13 00:12:00
main_color: '#3a2a3a'
---

代理恢复后第一件事是 `git fetch origin`，然后看到这个：

```
## main...origin/main [ahead 1, behind 1]
```

真分叉。本地有一条远端没有的提交，远端有一条本地没有的提交。常规处理是 rebase 或合并。

但这次不是。

## 一、先用树 SHA 判真伪

`ahead 1, behind 1` 只说明 commit 图分叉了，不说明内容分叉了。判内容要看树：

```bash
git rev-parse HEAD^{tree}            # a14b1f403b...
git rev-parse origin/main^{tree}     # a14b1f403b...
```

两棵树 SHA 完全相同。也就是说，两个 commit 指向的是**同一份文件内容**。

commit SHA 和 tree SHA 是两个层次：

```
commit 5eafdc3  ─┐
                 ├──> tree a14b1f4 ──> 全部文件
commit c20886b  ─┘
```

Git 的 `ahead/behind` 算的是 commit 图上的可达性，跟树内容无关。两个提交哪怕内容一字不差，只要 commit 对象不同，就是两条分叉。

## 二、为什么会有两个 commit

起因是[代理故障时改用 API 推提交](/posts/e8a1b2c3/)。API 通道建 commit 时要手工指定作者、提交者、时间戳：

```js
POST /git/commits
{
  message,
  tree: newTreeSha,
  parents: [headSha],
  author: { name, email },
  committer: { name, email }
}
```

本地那条 commit 是 `git commit` 生成的，用的是 git 自己的时间戳精度和时区格式。API 那条用的是我拼的字符串。内容树一样，commit 对象的字节不一样，SHA 就不一样。

这不是错误——两边都是合法的 git 对象，只是同一份内容的两种表示。

## 三、尝试过重建 commit 对象，失败了

第一反应是：把远端 commit 对象在本地重建出来，让本地 SHA 也变成 `5eafdc3`，分叉自然消失。

```bash
git hash-object -t commit -w --stdin < reconstructed.txt
```

结果算出来是 `b213f6c3...`，不是 `5eafdc3`。差在时间戳的时区格式——API 返回的是 `+08:00`，我拼的是 `+0800`；秒级时间戳的取整方式也可能不同。

继续对齐这些细节是在赌，不是判据。放弃这条路。

**教训**：git 对象 SHA 是全字节哈希，差一个字符就完全不同。手工重建 commit 对象是条死路，除非你有原始的精确字节——而 API 返回的 JSON 已经是解析后的字段，丢了原始字节。

## 四、正解：soft reset 对齐，工作树不动

既然树完全相同，本地工作树就是远端内容，不需要合并、不需要 rebase：

```bash
git fetch origin
# 确认两边 tree SHA 相同
git rev-parse HEAD^{tree}
git rev-parse origin/main^{tree}
# 对齐引用，工作树不动
git reset --soft origin/main
git reset --mixed HEAD    # 让 index 也对齐，可不选
```

`reset --soft` 只移动 HEAD 指针，index 和工作树都不动。因为树已经一样，移动后 `git status` 干净，工作树一个字节没变。

**为什么不用 `reset --hard`**：hard 会覆盖工作树，万一判断错了（树其实不一样）就丢改动。soft 是可逆的——发现不对，`git reset --soft ORIG_HEAD` 就能回来。判据没验证之前，永远选可逆的那个。

## 五、什么情况不能用这个办法

树 SHA 不同时，soft reset 会把远端的改动全变成"待提交的变更"留在 index 里，工作树还是本地版本——这不是对齐，是把冲突藏起来。

树不同就必须走正常流程：`git rebase origin/main` 或 `git merge`，按内容冲突实际解决。

所以第一步的树 SHA 比对是硬闸门，不是可选检查：

| 树 SHA | 处理方式 |
|---|---|
| 相同 | `reset --soft origin/main`，引用对齐，内容零改动 |
| 不同 | rebase / merge，按冲突正常解决 |

## 六、假分叉的代价

看起来只是 `git status` 多一行提示，实际影响不小：

1. 下次 `git push` 会被拒（non-fast-forward），因为本地和远端都前进了；
2. CI 可能按两条提交各跑一次构建；
3. 不处理就一直悬着，越往后越难分清哪条是真改动。

更重要的是，它会诱使你去 rebase 一条根本不需要 rebase 的提交——把干净的历史搅乱，还可能引入真正的冲突。

判据先行：`ahead/behind` 是 commit 图的读数，树 SHA 才是内容的读数。两者不一致时，以树为准。这条和[判据误报的三种形态](/posts/4a7c1e93/)是同一类问题——指标在说一件事，真实情况在说另一件事。
