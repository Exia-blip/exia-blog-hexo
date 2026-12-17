---
title: Cloudflare Pages 的 Direct Upload 不能后接 Git 集成，这是我的真实代价
cover: /img/cover-1.jpg
description: 官方文档里有一句话写得很清楚——选了 Direct Upload，以后就不能切回 Git 集成，只能新建项目。我当初选了它，图的是能在自己的 CI 里跑自定义校验。这篇把四条代价摊开：构建日志不在面板、拖拽上传会静默杀掉 Pages Functions、production branch 要调 API 改、以及本地直传和 CI 双路部署互相覆盖。
keywords: Cloudflare Pages, Direct Upload, Git 集成, wrangler, Pages Functions, CI 部署
categories:
  - 技术
tags:
  - Cloudflare
  - 部署
series: Cloudflare 部署
abbrlink: 97875aef
date: 2026-12-04 02:30:00
main_color: '#8a5a2f'
---

## 官方那句话

Cloudflare 的 Direct Upload 文档里有一段加粗提示，位置在很靠前的地方：

> **You cannot switch to Git integration later**
>
> If you choose Direct Upload, you cannot switch to Git integration later. You will have to create a new project with Git integration to use automatic deployments.

翻译过来：**你现在选了直传，以后就别想接 Git 了。想用自动部署，重新建一个项目。**

这不是"暂时不支持"，是"两种项目类型，不能互转"。我在建站时选了 Direct Upload，现在回头看，这个决定换来了什么、付出了什么，值得写清楚。

---

## 两类项目的本质区别：谁在跑 build

| | Git 集成 | Direct Upload |
|---|---|---|
| 代码在哪 | CF 拉你的仓库 | 你的机器 / 你的 CI |
| 谁构建 | **Cloudflare 的构建容器** | 你自己 |
| 上传内容 | 仓库源码 | **构建好的 `public/`** |
| 面板能看到 | 完整构建日志 | 只有部署记录 |
| 触发方式 | push 自动 | 你跑 `wrangler pages deploy` |
| production branch | 面板可改 | **只能调 API 改** |

一句话：Git 集成是「你给我源码，我来 build」；Direct Upload 是「你 build 好，我只管发」。

查自己项目属于哪种，一行命令：

```bash
npx wrangler pages project list --json | head -20
```

```json
[
  {
    "Project Name": "exia-blog",
    "Project Domains": "exia-blog.pages.dev, exia.dpdns.org",
    "Git Provider": "No"
  }
]
```

`"Git Provider": "No"` 就是 Direct Upload。同一个账号下我另外几个项目都是 `"Yes"`。

---

## 我为什么选它

三个理由，都是当时真实的判断：

**一、构建闸门得自己控。** 我站上 CSS/JS 走一年强缓存，靠的是引用里带 `?v=<内容哈希>`。如果哪次构建漏了这个参数，用户会一年看不到新样式。所以 CI 里必须有一道闸：

```yaml
- name: Verify asset versioning
  run: node tools/verify-asset-version.js
```

CF 的构建容器不会帮我跑这个脚本（除非把它塞进 build command，但那属于硬凑）。

**二、`functions/` 目录必须在命令执行处。** Pages Functions 的上传规则是——**wrangler 在哪运行，就上传哪里的 `functions/`**。我的仓库根目录有 `functions/_middleware.js`（pages.dev → 自有域名的 301）和 `functions/api/fcircle/[[path]].js`（朋友圈 API）。Git 集成的构建目录是 `public/`，`functions/` 的位置由 CF 的约定决定，我控制不了细节。直传时我在仓库根跑命令，所见即所得。

**三、构建可复现。** 本地跑一遍 `hexo clean && hexo generate`，和 CI 跑的是同一套命令、同一个 Node 版本（`.node-version` 锁的）。出问题能本地复现，不用猜"CI 环境里是不是缺了什么"。

这三条现在看依然成立。代价也真实存在。

---

## 代价一：构建日志不在面板

Direct Upload 项目的部署详情页只有一个「部署成功/失败」，加一份文件清单。

**构建为什么失败，面板上看不到。**因为构建根本不发生在 CF。

第一次踩这个坑是改 `_headers` 生成脚本的时候。`npx wrangler pages deploy` 报上传成功，页面也 200，但缓存头没变。查了半天才发现是脚本挂在 `after_generate` 阶段，那时文件还在异步落盘，写的 `_headers` 被后续写入覆盖了——**日志报成功，产物没变**。

这种问题在 Git 集成下会直接暴露在构建日志里。直传下你得自己去产物里翻：

```bash
grep -A2 "^/posts/\*" public/_headers
```

所以直传模式必须配一个习惯：**部署前先验产物**，别信"上传成功"这四个字。

---

## 代价二：面板拖拽会静默杀掉你的 Functions

这条最脏，官方文档里藏得很深：

> Drag and drop deployments made from the Cloudflare dashboard do not currently support compiling a `functions` folder of Pages Functions. To deploy a `functions` folder, you must use Wrangler.

**从面板拖拽上传，不会编译 `functions/` 目录。**

也就是说，如果哪天图省事，把 `public/` 文件夹拖到面板上传——301 跳转没了，朋友圈 API 404，站上所有依赖 Functions 的功能一起挂。而且**不会有任何报错**，只是那些路径开始返回 404 或者原来的 SPA 兜底页。

我站上这两处现在是活的：

```bash
curl -sI https://exia-blog.pages.dev/ | grep -i "HTTP/\|location"
# HTTP/1.1 301 Moved Permanently
# location: https://exia.dpdns.org/

curl -s -o /dev/null -w "%{http_code} %{content_type}\n" https://exia.dpdns.org/api/fcircle/randompost
# 200 application/json; charset=utf-8
```

这两条能跑，唯一的理由是每次都用 `wrangler pages deploy` 部署，而不是拖拽。

**直传项目里，"拖一下更快"是禁用操作。**

---

## 代价三：production branch 改不了

Git 集成项目在面板里有个下拉框选 production branch。Direct Upload 项目**没有这个控件**：

> If your project is a Direct Upload project, you will not have the option to configure production branch controls. To update your production branch, you will need to manually call the Update Project endpoint in the API.

要改只能发请求：

```bash
curl --request PATCH \
"https://api.cloudflare.com/client/v4/accounts/{account_id}/pages/projects/exia-blog" \
--header "Authorization: Bearer <API_TOKEN>" \
--header "Content-Type: application/json" \
--data '{"production_branch": "main"}'
```

而 wrangler 的 OAuth 令牌默认**没有** Projects 的写权限。我第一次试的时候返回的是 `Authentication error`，只能去建一个带 `Cloudflare Pages:Edit` 权限的 API Token。

一个下拉框能做的事，这里要走一趟 token 申请。

---

## 代价四：本地直传和 CI 会互相覆盖

这是四条里唯一会造成"线上回滚"的。

我同时有两套部署通道：本地 `npx wrangler pages deploy`，和 GitHub Actions 里的 `cloudflare/wrangler-action`。两边都是往同一个项目发 production。看部署记录：

```bash
npx wrangler pages deployment list --project-name=exia-blog
```

```
│ Id       │ Environment │ Branch │ Source  │ Time          │
├──────────┼─────────────┼────────┼─────────┼───────────────┤
│ bc90cf12 │ Production  │ main   │ 43453d2 │ 7 minutes ago │
│ bb7d34ce │ Production  │ main   │ 43453d2 │ 8 minutes ago │
│ 3ed84b5c │ Production  │ main   │ d033d09 │ 24 minutes ago│
```

**同一个 commit `43453d2`，两个 Production 部署，间隔一分钟。**

一次是我本地直传的，一次是 push 之后 CI 跑的。内容一样，不算事故。但如果顺序反过来就有问题了：

- 本地改了配置、跑了 `hexo generate`、直传上线
- 改动还没 commit
- 这时 push 一个别的改动，CI 检出**旧 commit** 构建，再部署一次

结果：线上产物被静默回滚到旧版本。你可能过一小时才发现"刚才改的东西怎么没了"，然后去怀疑缓存、怀疑 CDN——其实只是被另一次部署盖掉了。

我的处理是在 workflow 里加并发收口：

```yaml
concurrency:
  group: pages-deploy-${{ github.ref }}
  cancel-in-progress: true
```

这只解决 CI 内部的并发（连推两次只留最新一次），**解决不了本地直传和 CI 抢**。真正的规矩是：

> **本地直传之后，立刻 commit + push。** 让线上产物和远端 commit 保持同一个状态，否则下一次 CI 部署就是一次回滚。

判断线上问题时的第一件事也因此变了：先确认线上部署对应哪个 commit，再去怀疑配置。

```bash
npx wrangler pages deployment list --project-name=exia-blog | head -6
```

`Source` 那列就是 commit。**它和你本地 `git log -1` 对不上，就是被覆盖了。**

顺带说 `--commit-dirty=true`：工作区有未提交改动时，wrangler 默认记 `dirty` 而不是 commit sha。我加了 `true` 让它照记 HEAD——代价是部署记录显示的 commit 可能不包含实际内容。这是个取舍，用之前得知道。

---

## 选型表

| 你的情况 | 选 |
|---|---|
| 静态站、构建简单、想 push 即上线 | **Git 集成** |
| 构建要跑自定义脚本/测试闸门 | Direct Upload + 自己的 CI |
| 需要 `functions/` 的精确控制 | Direct Upload |
| 团队里有人不写代码，只想改 Markdown | **Git 集成** |
| 想以后随时切回自动部署 | **Git 集成** |

注意最后一行。**Direct Upload 是个单向门**——它不会限制你现在做什么，只会限制你以后改主意。

---

## 如果已经选错了

不用慌，迁移路径是清楚的：**新建一个 Git 集成项目，把域名挪过去。**

1. 新建项目，选 Git 集成，填构建命令和输出目录
2. 先把 `*.pages.dev` 验证一遍（Functions、301、缓存头都要重新测）
3. 在 Custom domains 里把 `exia.dpdns.org` 从老项目解绑，绑到新项目
4. 老项目先别删，留几天做回滚兜底

有两点容易漏：

- **`functions/` 在 Git 集成下也要存在于能被打包的位置**，构建完检查一下 `/api/*` 是不是还活着
- **`_headers` 和 `_redirects` 必须放在输出目录里**（`public/`），不能只留在仓库根。直传时它们在 `public/` 里是构建脚本写进去的，Git 集成下同样得这么干

我暂时没迁——现在这套跑得稳，构建闸门也确实需要。但如果哪天要把维护工作交给别人，第一件事就是迁到 Git 集成。

---

## 一句话总结

Direct Upload 不是"低配版 Git 集成"，它是另一种分工：**构建责任从 Cloudflare 转移到你身上**。换来的是控制权，付出的是便利，以及**一次不可逆的选择**。

建站第一天想清楚这件事，比上线后迁一次便宜得多。顺便：拖拽上传这个"方便功能"，在直传项目里是会静默弄坏站点的——别用。
