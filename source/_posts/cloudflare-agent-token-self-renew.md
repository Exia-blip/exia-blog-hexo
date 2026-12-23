---
title: '我轮转了它的令牌，它自己补发了一枚：Cloudflare Agent 的自维护凭据'
cover: /img/cover-39.jpg
description: '换域后重建 CF_PURGE_TOKEN，顺手盘点出一枚闲置一个月的只读 Agent Token。轮转它之后我断言「Agent 拿不到权限了」——第二天在 Ask AI 里发了一条只读查询，它把旧令牌删掉、自己补发了一枚新的。'
keywords: Cloudflare, API Token, Agent Lee, Ask AI, 凭据轮转, 缓存清除, 权限
categories:
  - 技术
tags:
  - Cloudflare
  - token
  - CI
abbrlink: 66628a66
date: 2026-12-24 00:40:00
main_color: '#2c3f68'
---

换域之后 `Cache Purge` 连红 8 次，我重建了 `CF_PURGE_TOKEN`。收尾时顺手把账户里 7 枚 CF API 令牌全过了一遍，发现一枚叫 `Cloudflare Agent Token - 2026-11-17` 的，25 项权限、全只读、创建一个月没动过。轮转它，新值只留在剪贴板，我下了个结论：**旧值作废、新值不在它手上，这枚令牌已经切断**。

第二天实测，这个结论被当场推翻。

## 先看结论

| 问题 | 答案 |
|---|---|
| 轮转 `Cloudflare Agent Token` 能撤销授权吗 | **不能**。它是 Cloudflare 控制台内置 Ask AI（Agent Lee）自维护的凭据，下次打开 Ask AI 会删旧建新 |
| 那枚令牌在本机吗 | 不在。仓库、Actions Secrets、环境变量、本地配置、已连接应用全是 0 引用 |
| 它有写权限吗 | 没有。26 项全是只读：用户详细信息、所有区域 DNS 设置/区域/DNS/Analytics、整个账户的 Workers / Pages / KV / D1 / Zero Trust / AI Gateway 只读 |
| 怎么真正撤销 | Ask AI → 设置 → 关掉 `API token active` → 再删底层令牌。**顺序反过来会被自动补发** |

## 一、它是怎么被发现的

这次盘点的起点不是安全审计，是 [换域名的账](/posts/9835847c/) 那笔账之后的一次 CI 修复。

旧 `CF_PURGE_TOKEN` 绑的是旧域 zone，换到 `hexnote.cv` 后没跟着换，`cache-purge.yml` 的注释也还写着旧域。Deploy 是绿的，站点访问正常，但边缘裸路径上滞留了 5~7 个旧副本，`/css/custom.css` 裸路径还是 31378B，最新产物 39009B，Age 约 6 天。页面实际引用的是带 `?v=<hash>` 的 URL，所以不是显示故障，只是自动 purge 每次部署都会红。

重建新 token、清掉 7 个漂移 URL、复验 248/248 一致之后，我列了一遍账户令牌：

| 令牌 | 权限性质 | 归属 |
|---|---|---|
| `CF_PURGE_TOKEN-hexnote` | zone `hexnote.cv` 读 + 清缓存 | 本站 purge CI |
| `github-actions-exia-blog-hexo` | 帐户.Cloudflare Pages | 本站部署 CI |
| `Cloudflare Agent Token - 2026-11-17` | 26 项全只读，用户级 + 所有区域 | **不是我建的** |
| `inkstone` / `cf-navs` / `rin` / `Workers 构建` | 平台生成 | 其他项目的 Git 集成构建 |

前两枚是 [两枚 token 物理分开](/posts/ce3d2b61/) 的老设计：部署 token 只有 Pages 权限、没有 zone 权限，purge token 只有 zone 读 + 清缓存，合并必然扩权或失效。第三枚最扎眼——名字带日期、权限大、允许所有 IP、无过期时间、一个月没用过，且完全找不到对应的本机客户端。

## 二、轮转之后发生了什么

我按常规做法在 CF 控制台点「轮转」，拿到一枚新值（尾号 `b457`），用 `user/tokens/verify` 验过是 `active`，只放进剪贴板，没落盘、没回显。同时扫了一遍可能持有它的地方：

- 仓库源码 / workflows / 脚本：`cfut_` 零命中；
- GitHub 仓库 3 个 Secrets：只有 `CF_PURGE_TOKEN`、`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`；
- 本机环境变量（用户/系统）、`.wrangler`、点文件、`AppData/Roaming` 文本配置：零命中；
- CF 已连接应用：只有 Wrangler 的 OAuth，没有 Cloudflare Agent；
- 全局 npm 包与 shell history：没有 CF 客户端活动记录。

当时我的判断是：这枚令牌大概率是 11 月 17 日在控制台随手点过一次 Ask AI 留下的，轮转后 Agent 手里的旧值已废，新值它拿不到，等于访问已经切断。

**这个判断错在把「我扫不到本机客户端」等价于「没有客户端」。**

## 三、实测：一条只读查询把它打回原形

我直接进了控制台右上角的「询问 AI」，发了一条只读问题：只要账户里域名总数和前三个域名，明确要求不创建、不修改任何东西。

| 观察项 | 实测结果 |
|---|---|
| Agent 回复 | `27 zones in your account. First three: 17pr.ddns-ip.net, aiuu.eu.org, aiuu.indevs.in` |
| 执行记录 | `Ran Read-only list of zones for account df3b6232...`（4 秒，1 step） |
| 令牌列表变化 | 昨天轮转出的 `2026-11-17`（`b457`）**已消失**；新出现 `Cloudflare Agent Token - 2026-12-23`（`c7ff`） |
| 新令牌时间 | 1 分钟前创建、44 秒前上次使用——就是刚才那次查询 |
| 令牌说明 | 「此令牌由 Cloudflare Agent 自动创建，用于安全访问您的账户…」 |
| Ask AI 设置 | `✓ API token active — Cloudflare Agent can access your account`（勾选） |

也就是说，轮转只是让旧值短暂失效。一打开 Ask AI，Agent 自己把 `b457` 删掉、签发了 `c7ff`，并立刻用新值读完了账户。命名里的日期不是「创建那天我点了什么」，而是**它每次补发令牌的那一天**。

## 四、机制与正确的撤销路径

`Cloudflare Agent Token - <日期>` 是 Agent Lee 自己维护的凭据，生命周期由控制台侧管理，不由用户手动轮转管理。所以：

1. **只轮转**：旧值废 → 下次打开 Ask AI 自动删旧建新，无效。
2. **只删底层令牌**：同样会被自动补发，无效。
3. **先关开关再删令牌**：Ask AI → 设置图标 → 关掉 `API token active` → 再删 `c7ff`；关掉开关之后 Agent 不再自动补发，此时删令牌才是真正的撤销。

顺带说清楚风险边界：这枚令牌权限虽宽（整个账户只读），但没有写权限，最坏情况是被拿去读配置做侦察，不涉及改路由或产生费用。真正要留意的不是它有多危险，而是**「轮转 = 撤销」这个直觉在自维护凭据上不成立**——和我之前 [给 Actions 读写权限结果把部署关掉](/posts/f1509579/) 是同一类坑：以为自己管着凭据，其实管的是凭据的某个投影。

## 五、本站实际在用的凭据清单

收口成一张表，以后排查照着对就行：

| 凭据 | 位置 | 权限 | 处理 |
|---|---|---|---|
| `CF_PURGE_TOKEN-hexnote` | CF 令牌 + GitHub Secret `CF_PURGE_TOKEN` | zone `hexnote.cv` 读 + 清缓存 | 换域后重建，CI #115 起 success |
| `github-actions-exia-blog-hexo` | CF 令牌 + GitHub Secret `CLOUDFLARE_API_TOKEN` | 帐户.Cloudflare Pages | 换域同周期建立，最小集，不动 |
| `GH_PROBE_TOKEN` | 外部 cron 机，不在仓库 secrets | 单仓库 workflow dispatch | 2027-03-09 到期，到期前轮转 |
| `Cloudflare Agent Token - 2026-12-23` | CF 控制台 Ask AI 自持有 | 26 项全只读 | 要撤销须先关 `API token active` |

四枚里只有最后一枚不是「我放进去的」，也最容易在盘点时误判成可随手轮转的闲置令牌。完整改动表、CI 流程和残留注释修正记在仓库的 `CACHE_PURGE_TOKEN.md`；换域那 22 个文件的动法见 [换域名不是改一行 url](/posts/53c62e8c/)，边缘裸路径旧副本为什么会留下来见 [删掉的页面还在返 200](/posts/c289c0ac/)。
