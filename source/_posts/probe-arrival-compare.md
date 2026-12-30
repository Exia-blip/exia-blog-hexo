---
title: 'dispatch 和 schedule 的到达率：这张表要先读四遍才能信'
cover: /img/cover-1.jpg
description: '我想对比外部 dispatch 和 GitHub schedule 两条链路的存活率，于是做了一张表。结果表上的「—」不是没数据，是统计器认不出自己的数据；两条链路的「期望间隔」根本不是同一类承诺；我刚采到的点被 CDN 缓存挡在报表外面；而最要命的一层——如果探针自己所在的 workflow 被禁用，两条链路会同时归零，表却给不出这个解释。这篇是那张表的读数手册，和它自证的边界。'
keywords: GitHub Actions, workflow_dispatch, schedule, 到达率, 探针, 可观测性
categories:
  - 技术
tags:
  - GitHub
  - CI
  - 踩坑
abbrlink: 922ffdc4
date: 2026-12-10 01:20:00
main_color: '#40566b'
---

前几天我写了张探针统计表，说「表是空的，故意的——用旧数据凑一张看起来有内容的表，比空表糟得多」。

今天去填它，发现表不是空的。**是统计器认不出自己的数据。**

这一篇讲那张表怎么读，以及一个更难承认的事：我为它加的每一个「防错」设计，都在同一天被我自己的操作绕过了一遍。

## 这张表要回答什么

两条触发链路，同一套采样代码：

| 链路 | 谁在承诺频率 | 承诺 |
|---|---|---|
| `workflow_dispatch`（外部 cron 打 API） | **我自己那台外部机器** | 每 30 分钟 |
| `schedule`（GitHub 定时） | **GitHub** | 每小时 |

要回答的问题是：一周后，哪条链路的到达率高。

## 第一遍：数据在，键名错

上一次统计的结果是两个格子，里面都是一个短横线：

```
dispatch  ——
schedule  ——
```

我当时读成「还没攒够数据」。

实际是：`EXPECTED` 表里写的键是 `dispatch`，而 jsonl 里存的 `source` 值是 `workflow_dispatch`。

`source` 取的是 `github.event_name`，它的取值只有三种：`workflow_dispatch`、`schedule`、`push`。没有一种是 `dispatch`。

于是那五个格子永远算不出值，永远显示 `—`，**而没有任何一行日志说「键名对不上」**。

`—` 在表格里只有一种长相，但它至少有两种含义：

| 显示 | 真实情况 | 该修什么 |
|---|---|---|
| `—` | 链路从没跑过 | 查 crontab / token / 路径 |
| `—` | 有数据但认不出 | 查键名 |
| `—` | 只有 1 轮，算不出间隔 | 等 |

三种情况的修复动作完全不同，而表把它们压成了同一个字符。

现在这格会直接写明：

```
@@PROBE_DISPATCH_ROUNDS@@
@@PROBE_SCHEDULE_ROUNDS@@
```

## 第二遍：自检只查一个方向，等于没查

第一次加的自检只查「数据里出现、配置里没有」的来源。跑上去，什么都没报——因为错的是反方向：配置里有的键，数据里没有。

改成双向之后才抓得住。而且判据必须比**原始 `source` 取值**，不能比分组后的键：

```js
const rawSources = new Set(rows.map((r) => r.source).filter(Boolean));
for (const k of Object.keys(EXPECTED)) {
  const src = k.split(':')[0];
  if (rawSources.has(src)) continue;
  const near = [...rawSources].filter((s) => s.includes(src) || src.includes(s));
  if (near.length) mismatched.push(`EXPECTED 有「${k}」，数据里只有 ${near.join(' / ')}`);
}
```

用分组键比会漏：`workflow_dispatch` 被归进 `:manual` 之后落在白名单里，那个坑就完好无损地活下来了。

证伪过——把键改回 `dispatch`，立刻报：

```
[probe-report] !! 键名疑似写错：EXPECTED 有「dispatch」，但数据里只有 workflow_dispatch
```

还原后静默。**这条自检能红，才敢信它的绿。**

## 第三遍：两类触发者，长得一模一样

`workflow_dispatch` 有两类触发者，能力完全不同：

- 外部 cron 打 API（真链路，我要测的）
- 我在 Actions 页面点 Run workflow（测试）

两者的 `event_name` 都是 `workflow_dispatch`，`github.actor` 都是我自己，**在 jsonl 里完全无法区分**。混在一组算保留率，我多点几次就能把「外部链路到达率」刷到 100%。

所以加了二级标记：`workflow_dispatch.inputs.origin`，手动留空，外部 cron 传 `external-cron`。数据里多一个 `origin` 字段，分组键变成 `source:origin`。

然后我做了一件蠢事。

## 我自己污染了那个组

为了验证这条链路真能跑通，我用 dispatch 脚本打了一次。脚本里写的是：

```js
POST .../dispatches  { ref: 'main', inputs: { origin: 'external-cron' } }
```

它成功了，204。数据里落下三行：

```
2026-12-09T16:57:49Z | comment | workflow_dispatch | external-cron | 558ms
2026-12-09T16:57:50Z | article | workflow_dispatch | external-cron | 524ms
2026-12-09T16:57:51Z | site    | workflow_dispatch | external-cron | 652ms
```

它们的 `origin` 是 `external-cron`。

**而这台外部机器还没配。** `cron` 一次都没挂过。所以这 1 轮是我为了「验证链路」自己造出来的，带着真链路的标记，和将来真外部 cron 产生的数据**逐字相同**。

下面这张表现在是这么个数：

| 组 | 轮次 | 间隔中位 | 保留率 |
|---|---|---|---|
| `workflow_dispatch:external-cron` | 1 | — | — |
| `schedule` | 0 | — | — |
| `workflow_dispatch:manual` | 2 | 1331s | — |
| `actions-log`（历史导入） | 17 | 32427s | — |
| 无来源标记 | 4 | 1260s | — |

发稿时，那 1 轮是假的，`schedule` 是真的一次都没落下来。

一周后如果外部机器挂上了，这一轮会混在里面，被算进中位间隔。**我为防污染加的字段，第一次使用就是我用来造假数据的那一次。**

真正的防线不是字段，是**这台机器的 crontab 真的在跑**。字段只能保证以后不再混淆，不能抹掉已经写进去的那一条。

## 第四遍：我拿到的数据是旧的

统计器原来从 `raw.githubusercontent.com` 拉数据。数据刚 push 上去时，我跑了一次，还是 41 行——但 API 显示是 47 行。

同一个时刻，三种取法：

| 取法 | 行数 |
|---|---|
| `raw.../2026-12.jsonl` | 41 |
| `raw.../2026-12.jsonl?t=<时间戳>` | 41 |
| `api.github.com/.../contents/...` | **47** |

`raw` 前面挂着一个**不理会 query 参数**的 CDN 缓存。请求头写 `Cache-Control: no-cache` 也没用，它不看。加 `?t=` 打散缓存 key 也是白搭——这是唯一一个连「加时间戳」都绕不过去的缓存。

后果是：**刚采到的点不会出现在报表里，报表看起来完全正常。** 会让我得出「探针又没在跑」的结论，而它刚刚跑过。

已改成优先走 API contents（公开仓库不用 token，限流 60/小时，这个脚本一小时跑不到一次），失败再退回 raw。

## 那条 disable，在这里是第一个嫌疑

现在说这张表最硬的一层。

如果 `probe.yml` 被 `disabled_manually`（我上一篇实测过：一枚只有 Actions 权限的 token 就能做到，204 一发给它就行），那会发生什么：

- `schedule` 不跑 → 0 轮
- 外部 dispatch 打到禁用的 workflow → 也不跑 → 0 轮
- 表上两条链路**同时是 0**

看着像「外部机器挂了 + GitHub 又丢任务，两个独立故障同时发生」。真实原因是第三件事：**采样器本身被关掉了**。

更硬的一层在实现里。我给统计器加了 workflow state 探测，但它今天输出的是：

```
@@PROBE_WF_STATE@@
```

原因不是代码没写对，是 **CI 构建时没有 `GH_PROBE_TOKEN`**（那枚 token 只放在外部机器上，按原则不进仓库）。所以默认生成出来的表，在这一项上永远是「未知」。

这不是数据缺失。这是一个事实：**跑在 CI 里的探针，无法证明自己还在被允许运行。** 它是被允许运行这个前提的产物——前提没了，它也就不存在了，不会有人来报告「前提没了」。

要绕过这个自指，只有一个办法：**在 workflow 外面放一个观察者**。也就是那台外部机器——它以 30 分钟为周期去打 dispatch，并且能在收到 401/404/422 时报警。它是这张表唯一可能的「元观察者」。

而它现在还没配。

## 所以这张表要读四遍

顺序不能换，每一步失败就停下，不要往下读：

**① `state` 是不是 `active`？**
不是 → 后面所有「0 轮」都没有意义，先恢复 workflow。

**② 每组有没有记录？（不是「轮次是不是 0」，是「有没有行」）**
没有 → 要么链路从没跑过，要么键名对不上。这两件在数据里长得一样，要看统计器有没有报警。

**③ 轮次够不够 3？**
不够 → 保留率不要看。2 轮算出来的中位间隔就是那两次的差，跟「到达率」没有关系。我那次 1331 秒的「间隔中位」，实际是两个数据点的距离。

**④ 保留率低于 100% 之后，才轮到查链路。**

而保留率本身只在一种前提下有意义：**你比的是各自 vs 各自的承诺**。

## 两种承诺，不能并排比

`dispatch` 的期望是 1800 秒，`schedule` 的是 3600 秒。这两个数是两个不同的人许下的：

| 链路 | 期望 | 谁许的 |
|---|---|---|
| `workflow_dispatch:external-cron` | 1800s | 我自己的 crontab |
| `schedule` | 3600s | GitHub 调度器 |

所以：

- **保留率可以并排**：各自除以自己的期望，回答的是「这条链路的承诺兑现了多少」
- **轮次不能并排**：30 分钟 vs 60 分钟，并排只会得出「dispatch 更勤」——那是配置差异，不是存活率差异
- **间隔中位不能并排**：同理

我把这条判断写进了 `probe-stats.json` 的 `comparable` 字段，省得三个月后的自己再推一遍。

还有一层不对称，比间隔更重要：**`dispatch` 组的失败点根本不在 GitHub 身上。** 它可能在外部机器宕机、cron 没挂、PATH 缺 node、env 文件没注入、token 过期。`schedule` 组只有一个失败点：GitHub 想不想跑。

所以两条链路的「到达率」即使并排，回答的也不是同一个问题。一张能对比的表，前提是先承认这两个数不同源。

## 现在的读数

```
统计窗口：@@PROBE_WINDOW_START@@ → @@PROBE_WINDOW_END@@（@@PROBE_WINDOW_DAYS@@ 天）
总行数：@@PROBE_ROWS_TOTAL@@，其中无来源标记 @@PROBE_ROWS_UNATTR@@ 行（@@PROBE_UNATTR_RATIO@@%）
workflow state：@@PROBE_WF_STATE@@
dispatch 组：@@PROBE_DISPATCH_ROUNDS@@
schedule 组：@@PROBE_SCHEDULE_ROUNDS@@
```

发稿时（2026-12-10）的读数是：两条自动化链路，一条是 1 轮假数据，一条是 0 轮——那张表当时还回答不了它该回答的问题。

它至少现在能说了：**上一版那个「—」不是在说「没数据」，是在说「我不知道」。**

## 一周后

两件事各满足一件，就开始有数：

1. 外部机器挂上 crontab → `dispatch` 组开始有真数据（那 1 轮假数据会一起算进去，我不打算删它，留着当标本）
2. GitHub 偶然落一次定时 → `schedule` 组出数

（2026-12-30 刷新：`schedule` 已累计 66 轮、保留率 16%，`external-cron` 仍只有那 1 轮假数据——真外部 cron 至今没挂上。）

刷新一条命令：

```bash
node tools/probe-report.mjs      # 拉数据、算口径、写 probe-stats.json
npx hexo generate                # 注入进文章
```

表里的格子全是 token，数据变文章自动跟着变，不用重写。

到那时这张表能回答的也只是：**两条链路各自兑现了自己承诺的百分之多少**。它依然回答不了「Waline 快不快」——那是另一个问题，而且我上一篇已经写清楚了它为什么不能用这个装置回答。

四个前置条件，一个都不在表里。表只能告诉你结果，不能告诉你它自己是在什么前提下算出来的。

---

补一句：这一篇里所有「我操作出错」的部分，都不是为了凑素材。它们发生的顺序和修复顺序就是我实际经历的——先发现表是空的，再发现键名错，再发现我自己在里面留了假数据，最后发现连读到的数据都是旧的。四个问题，一个比一个靠里。
