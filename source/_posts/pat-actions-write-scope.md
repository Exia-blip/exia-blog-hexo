---
title: '我给了它 Actions 读写权限，它把我的部署关掉了'
cover: /img/cover-3.jpg
description: '为了给外部 cron 一枚只能触发采样 workflow 的 fine-grained token，我照最小权限勾了「仅此一个仓库 + Actions 读写」。建完顺手把端点打了一遍，一半结果和预期相反：它能一次性把部署 workflow 变成 disabled_manually，而 GitHub 不会发任何通知。这篇是那张实测矩阵，两种长得一样的 403 的区别，以及为什么「permitted」这个词在权限里也没有信息量。'
keywords: GitHub, fine-grained PAT, Actions, 最小权限, workflow_dispatch, CI 安全
categories:
  - 技术
tags:
  - GitHub
  - CI
  - 踩坑
abbrlink: f1509579
date: 2026-12-10 01:10:00
main_color: '#3d4f66'
---

我需要一枚 token，让一台外部机器每小时替我触发一次采样 workflow。

按最小权限的原则勾：**只给 `exia-blog-hexo` 这一个仓库**，**只给 Actions**，**只给 90 天**。GitHub 的 fine-grained 面板上，这三项各有明确的输入框，勾完看着很干净。

建完我没有直接拿它去 dispatch，而是把周边端点挨个打了一遍——反正一分钟的事。结果是：**一半的结果和我预判的相反**，还有一条比「能触发 workflow」严重得多。

## 面板上写的是什么

fine-grained token 的权限页只有两栏值得看：

| 权限 | 面板显示 |
|---|---|
| Actions | Read and write（默认是 Read-only，必须手动切） |
| Metadata | Read-only（强制，所有细粒度 token 都有） |

Repository access 选了 Only select repositories，只勾 `exia-blog-hexo`。Expiration 90 天。

如果只看这两行，结论是：**它能读 Actions、能写 Actions，别的什么都不能。**

实际打出来是这样。

## 给得起的（全部 200）

| 动作 | 端点 | 状态 |
|---|---|---|
| 仓库元信息 | `GET /repos/{o}/{r}` | 200 |
| 全部 run 列表 | `GET /repos/{o}/{r}/actions/runs` | 200 |
| workflow 清单 | `GET /repos/{o}/{r}/actions/workflows` | 200 |
| artifact 列表 | `GET /repos/{o}/{r}/actions/artifacts` | 200 |
| 列 branch | `GET /repos/{o}/{r}/branches` | 200 |
| 列 commit | `GET /repos/{o}/{r}/commits` | 200 |
| **读代码文件** | `GET /repos/{o}/{r}/contents/package.json` | **200** |
| **读 workflow 文件** | `GET /repos/{o}/{r}/contents/.github/workflows/probe.yml` | **200** |

最后两行是第一个意外。

我没有给 `Contents: Read`，照样能读。原因是 **Metadata: Read-only 覆盖了公开仓库的全部只读内容**——仓库既然是公开的，代码本来就谁都能看，给它一个 `Contents: Read` 权限也不会多挡住任何人。

所以「只给 Actions」这个说法，在公开仓库上是**没有收缩效果的**。它本来就看得见全部源码。

`Contents: Read` 这个勾，在公开仓库上唯一的作用是让权限表看起来更干净。

## 给不起的（403，消息统一）

| 动作 | 端点 | 状态 |
|---|---|---|
| 建 branch | `POST /git/refs` | 403 |
| 改仓库设置 | `PATCH /repos/{o}/{r}` | 403 |
| 列仓库 Secret | `GET /actions/secrets` | 403 |
| 关闭 issue | `PATCH /issues/{n}` | 403 |

这四条的消息完全一样：

```
Resource not accessible by personal access token
```

这是**权限不够**的标准答案。代码改不了、设置改不了、密钥看不到——这三样是真正被挡住的，符合预期。

`GET /actions/secrets` 被挡这一条值得单独记：**Actions 读写权限不含 Secrets**。Secrets 是独立的一项权限，UI 里在 Permissions 列表里另有一栏。也就是说，一枚能触发部署的 token，看不到部署用的密钥——这是设计上做对了的地方。

## 真能干的事（actions:write 的实际边界）

这才是这枚 token 真正的量。

| 动作 | 端点 | 状态 | 结果 |
|---|---|---|---|
| 触发 probe | `POST .../probe.yml/dispatches` | 204 | run 真的跑起来了 |
| **触发 deploy** | `POST .../deploy.yml/dispatches` | **204** | **绕开 push 直接部署** |
| 取消运行中的 run | `POST /actions/runs/{id}/cancel` | 202 | 状态转 `cancelled` |
| 删除运行中的 run | `DELETE /actions/runs/{id}` | **403** | 见下 |
| 删除已完成的 run | `DELETE /actions/runs/{id}` | 204 | 复查 404 |
| 禁用 probe | `PUT .../probe.yml/disable` | 204 | → `disabled_manually` |
| 禁用 **deploy** | `PUT .../deploy.yml/disable` | **204** | **→ `disabled_manually`** |
| 恢复 | `PUT .../enable` | 204 | → `active` |

我原本以为「Actions 读写」约等于「能发 dispatch，别的做不了」。实际是**整个仓库 CI 域的控制权**：

- 能触发任意 workflow，包括部署，不需要 push、不需要过 CI 的前置检查
- 能取消任意 run，包括正在跑的部署
- 能删历史 run（删掉之后，那条记录不存在了，无法事后审计）
- 能**禁用**任意 workflow

最后一条最狠，下面单独说。

## 两种 403，长得一样，含义相反

删除运行中的 run 返回 403，消息是：

```
Could not delete the workflow run
```

不是 `Resource not accessible`。

同一个状态码，两种完全不同的意思：

| 消息 | 含义 |
|---|---|
| `Resource not accessible by personal access token` | 权限不够，你的 token 没这个能力 |
| `Could not delete the workflow run` | 权限**够**，但当前状态/规则不允许删 |

我当时第一反应是「哦，删不了」，差点写进结论。等那个 run 跑完再打一次，**204，删掉了**。

如果只看状态码，这两件事看起来一模一样。**权限层的「不行」和状态层的「现在不行」，在 HTTP 里都是 403。**

一条能删历史、能禁 workflow 的 token，在第一次删除失败时会伪装成「权限不够」。

## 最严重的那个：disable 产生的是静默成功

`PUT /actions/workflows/{id}/disable` 返回 204，然后 workflow 的 `state` 从 `active` 变成 `disabled_manually`。

我在这枚 token 上实测了 `deploy.yml`——禁用，确认 `disabled_manually`，立刻恢复，确认 `active`。前后不到两秒。线上站点从头到尾 200，因为那两秒里没有新的 push。

这意味着：**一枚只能触发采样脚本的 token，可以一次把你的部署关掉，而且关掉的方式不会产生任何可见的失败。**

它不报错。之后每次 push，GitHub 都不会跑那个 workflow——不跑，就没有 run 记录，就没有红色叉，就没有邮件。你在 Actions 页面看到的是「最近一次部署成功，绿色」，因为被禁用的 workflow 只是不再有新的 run。

这和我前几天写的三件事是同一个形状：

| 场景 | 你看到的 | 实际 |
|---|---|---|
| `*/7` 的 cron | 配置在 `crontab` / workflow 里，8 天没报错 | 98% 被丢弃，从没跑 |
| 闸门全绿 | CI 显示 Verify 通过 | 有一道闸门把「检查到 0 个」当成通过 |
| 探针采样 | 有一堆 TTFB 数据 | 那些数是保活任务失败率，不是性能 |
| **这枚 token** | Actions 页面一切正常 | 某个 workflow 可能已经 `disabled_manually` |

`enabled`、`green`、`running`、`permitted`——这四个词，每一个都可以是真的，同时整件事是假的。

区别在于前三个都是**没有东西会告诉你**，第四个更糟：**有一个东西会告诉你，但它骗你**。403 那两种情况就是。

## 反着看：我没给，但它成了

打这一遍还有个副产品，是我最不想看到的一条。

给的是「单仓库 + Actions」。发 `POST /repos/{o}/{r}/issues`，想验证它会不会被挡——**201，issue 真的建出来了**。

再建一次，还是 201。然后 `PATCH /issues/{n}` 想把它关掉（顺便测编辑权限），**403 `Resource not accessible`**。

能建，不能关。

我原地删了那两个测试 issue（只有管理员能在 UI 里删，token 删不了），仓库现在 issue 数是 0。这是实测产物，不该留在那儿。

这一条的归因我不敢下。可能是公开仓库的 issue 创建走了一条没校验细粒度权限的路径，可能是我的理解有偏差，也可能是 GitHub 侧的某个行为。我只记录可复现的事实：**两次 `POST` 都是 201，`PATCH` 都是 403**。

它说明的问题不需要归因：**你在 UI 里勾的权限集合，和这枚凭证实际能做的事，是两个集合。** 前者是枚举，后者要靠打。

## 那怎么办

能做的，按有效程度排：

**1. 换一个专用 workflow。** 别复用 `probe.yml`。新建一个只含 `workflow_dispatch`、只写 `probe` 分支的最小 workflow，token 只要够触发它就行。

注意这条**不改变 token 的权限面**——Actions 读写还是整个域。它改变的是**暴露面**：这个 workflow 里没有 `wrangler deploy`、没有 `contents: write`、没有密钥引用，就算被拿它去 dispatch 别的，也是空的。

**2. 缩短有效期。** 90 天不是安全值，是自动化的方便值。外部机器的 cron 一旦跑稳，可以换成 30 天、手写到期日历。到期即失效，比「一直有效」安全。

**3. 在 workflow 里校验来源。** `workflow_dispatch` 的 run 会带 `github.actor` 和 `github.ref`。用 `if:` 挡掉非预期的 ref，等于在服务端加一道 token 管不到的闸门。

**4. 别让 token 待在剪贴板里。** 这枚 token 生成时只显示一次，那一瞬间它同时存在于：页面 DOM、系统剪贴板、可能还有同步剪贴板。我把它粘进外部机器的 env 文件后，第一件事是清剪贴板历史、关掉那个页面。**风险窗口不是 90 天，是从生成到落进文件那一刻。**

做不到的：**按单个 workflow 授权。** fine-grained PAT 的粒度是「仓库 × 权限类别」，不是「某个 workflow 的某个动作」。你需要 dispatch 一件事，就得交出整个 Actions 域，包括 disable。

这个粒度缺口，只能靠缩小暴露面补，不能靠勾选框补。

## 小结

这枚 token 的配置，在面板上看起来是最小权限：一个仓库、一个权限类别、90 天。

实际能力是：**读全部源码、触发任意 workflow（含部署）、取消任意 run、删除任意已完成 run、禁用任意 workflow。**

而它最危险的能力不是「能做坏事」——是「能**安静地**让一件该发生的事不发生」。

那个动作返回 204。

CF 侧那枚 token 的权限边界写在 [《公开仓库的 Actions 密钥》](/posts/ce3d2b61/)。两把令牌分属 GitHub 和 Cloudflare，授权模型不同，但踩的是同一个坑：标签写着"最小权限"，实际能力比标签大一圈。

