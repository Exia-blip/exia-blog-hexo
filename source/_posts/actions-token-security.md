---
title: '公开仓库的 Actions 密钥：那个 Account 级 Token 到底该给多大权限'
cover: /img/cover-4.jpg
description: 'CLOUDFLARE_API_TOKEN 给了 Account / Cloudflare Pages / Edit，看上去很吓人，实际拆开权限模型之后是有边界的。这篇用一次 9109 Unauthorized 的真实失败讲清 User/Account 令牌的区别、Pages 项目级最小权限怎么配、Environment 与分支限制怎么叠，以及密钥泄漏后怎么扫历史。'
keywords: GitHub Actions, Cloudflare, API Token, 密钥管理, gitleaks, CI 安全
categories:
  - 技术
tags:
  - 部署
  - Cloudflare
  - 踩坑
abbrlink: ce3d2b61
date: 2026-12-06 01:05:00
main_color: '#4a4a63'
---

公开仓库的 Actions Secrets 是个很微妙的东西：所有人都看得见 workflow 里引用了 `secrets.CLOUDFLARE_API_TOKEN`，没人看得见它的值。于是问题就变成——**这个值如果被拿走，对方能干什么？**

本站的 token 权限写死在 README 里：`Account` / `Cloudflare Pages` / `Edit`。第一眼看上去，"Account + Edit"像是把整个账号交出去了。实际上 Cloudflare 的权限模型是两层叠加，拆开看边界很清楚。

## 一、User 令牌和 Account 令牌不是一回事

CF 的 API Token 权限选择三元组合：

| 维度 | 选项 | 含义 |
|---|---|---|
| 归属 | User / Account | User 令牌跟着个人账号走；Account 令牌只对指定账号生效 |
| 资源 | Account / Zone / Pages / Workers 等 | 能操作哪一类资源 |
| 权限 | Read / Edit / Admin | 对这类资源能做什么 |

本站的 token 是 **Account 归属 + Pages 资源 + Edit 权限**。读作：只能在某一个账号下，改 Pages 项目，别的什么都不碰。

它不能直接改 Zone 设置、不能读 Worker secret、不能操作 DNS。这个边界不是靠"我们很小心的没用它做别的"维持的，是令牌本身就做不到。

**但"能改 Pages"不等于安全边界可以忽略。** Edit 权限意味着拿到 token 的人可以：

- 往项目里传一份带有后门的产物（这正好是本站部署方式——本地生成完直接上传）；
- 改环境变量；
- 删除或新建部署。

对一个公开仓库，威胁模型不是"别人看不到 secret 值"，而是"哪天这个值因为某个失误进了日志、进了 fork 的 PR、进了第三方 Action 的输出"。

## 二、一次 9109 失败，把边界测出来了

权限边界不是看文档看出来的，是撞出来的。

当时想用 Actions 里的 token 调 Zone API 改缓存配置，临时加了一个 workflow 跑 `/zones/{account_id}`。返回：

```text
9109 Unauthorized
```

同一个 token 在同一条 pipeline 里，`wrangler pages deploy` 成功，`/zones/*` 返回 9109。结论很直接：**这个 token 是 Pages 专用的，对 Zone 资源没有任何权限。**

另一条路是本地的 `wrangler` OAuth 令牌（登录时拿到的那把）。它对 Zone 的几项配置返回：

```text
10000 Authentication error
settings/browser_cache_ttl
rulesets/.../http_request_cache_settings
purge_cache
```

也就是说，CI 里的部署 token 和本地的 wrangler 令牌是两把不同的钥匙，各自只能开自己那扇门。zone 级配置最后只能去控制台点——不是因为"没找到 API 用法"，是真的没权限。

这次失败顺带确认了一件事：**部署用的 token 不该为了"以后可能要改缓存"就顺手加上 Zone 权限。** 加了的那一刻，这个长期存在公开仓库 Secrets 里的值就变成了账号级凭据。需要时用另一把短期令牌，或者去控制台，比长期放大权限安全得多。

## 三、真正该做的三道限制

### 1. 权限收到 Pages 项目级

Cloudflare 支持把令牌范围限定到**具体某个 Pages 项目**，而不是整个账号下的所有 Pages 项目。本站目前用的是 Account / Pages / Edit，还能再收一层到项目级。差别在于：即使令牌泄漏，对方也只能改 `exia-blog` 这一个项目，碰不到账号下其他东西。

配法：CF Dashboard → My Profile → API Tokens → Create Custom Token → 资源选具体 Pages 项目而不是 Account。

### 2. Environment + 部署分支限制

GitHub Secrets 可以挂在 Environment 上，Environment 可以设置**必需的审查者和部署分支**。这样即使有人从 fork 提 PR，workflow 也拿不到那把钥匙。

```yaml
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: production
      url: https://exia.dpdns.org
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npx hexo generate
      - run: npx wrangler pages deploy public --project-name=exia-blog
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

然后在仓库 Settings → Environments → production 里勾 `main` 分支，并加一个必需的 reviewer（个人仓库可以只留分支限制）。

这一层的价值在于：**它限制的是"什么时候能用"，而不是"谁有权限看"。** 权限模型管的是 token 能做什么，Environment 管的是哪次 workflow run 有资格把 token 注入进来。两者不能互相替代。

### 3. 给 token 设过期时间

长期有效的 token 是最省事也最危险的。CF 支持给令牌设 expiration，设成 90 天或更短，配一个日历提醒轮换。代价是一年要换四次，收益是任何一次静默泄漏都有自然止血点。

本站目前没做过期轮换——这一条是**应该做但还没做**，不要把它读成"本站已经很安全了"。

## 四、密钥进过历史怎么办

改 Secrets 只能改当前值。如果 token 曾经被写进文件提交过，改完 Secrets 之后它还在 git 历史里，`git clone` 一次就能翻出来。

标准动作是三步，顺序不能换：

**一、先吊销。** 去 CF Dashboard 把那把 token 删掉。先做这一步，因为后面两步都要时间，而泄漏的 token 每多活一分钟就多一分钟风险。

**二、扫历史。** 用 gitleaks 全量扫：

```bash
docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:latest \
  detect --source /repo --verbose --redact
```

`--redact` 很重要，它会遮住匹配到的值，避免扫描结果本身变成新的泄漏源。扫出来就逐个确认位置。

**三、清历史。** `git filter-repo` 或 BFG 重写提交，然后强制推送。这一步会改写所有 commit hash，所有协作者都要重新 clone。公开仓库如果没有真实泄漏证据，一般不建议轻易做——代价太大，且搜索引擎和 fork 里还有缓存。

更实用的做法其实是**第一步**：吊销 + 换新 + 收权限。历史里那把已经失效的 token 留着就留着，它不再是凭据。

## 五、几个容易忽略的泄漏口

- **workflow 里的 `run: echo ${{ secrets.X }}`**：GitHub 会打码 secret 值，但经过 shell 变换后（比如 base64、截取）打码就失效了。
- **第三方 Action**：`uses:` 引的是别人的代码，它在同一个 job 里能读全部 env。尽量 pin 到 commit hash，不要用浮动 tag。
- **PR 标题和分支名**：GitHub 会把它们插值进 `run:` 脚本，恶意构造的标题可以注入命令。用 `env:` 传值而不是直接插值。
- **构建日志里的 curl**：调试时 `curl -H "Authorization: Bearer $TOKEN"` 如果开了 `set -x`，token 会明文进日志。

## 小结

公开仓库的密钥安全不是"把值藏好"这一件事，而是四层：

1. **令牌本身**——权限收到最小，最好到项目级，设过期；
2. **注入条件**——Environment + 部署分支限制，fork 拿不到；
3. **使用方式**——不插值进脚本、不给第三方 Action 全量 env；
4. **泄漏预案**——先吊销，再扫描，历史清理看情况。

本站做到了第 2 层的一半（分支限制没配）、第 1 层的一半（权限收到 Pages 但没设过期）。写下来是为了下次别再把它当成"配了 Secrets 就安全了"。

授权面不止这一层。GitHub 侧那枚 fine-grained PAT 的边界写在 [《我给了它 Actions 读写权限，它把我的部署关掉了》](/posts/f1509579/)——两个令牌分属 Cloudflare 和 GitHub，授权模型不同，但"面板上看着最小、实际能力比标签大"是同一个认知陷阱。
