---
title: 'Hexo 博客部署到 GitHub 和 Cloudflare Pages：从 push 到上线的完整链路'
cover: /img/cover-35.jpg
description: '这个博客的部署只有一条路：push 到 main，GitHub Actions 跑 npx hexo generate 和七道闸门，wrangler pages deploy 推到 Cloudflare Pages 的 exia-blog 项目，最后落在自定义域 hexnote.cv。两条通道为什么只能留一条、控制台显示活动却空 body 404、删了文章线上还 200、60 秒边缘旧副本——都是这几个月真实撞过的。'
keywords: Hexo, GitHub Actions, Cloudflare Pages, 部署, wrangler, 自定义域名
categories:
  - 技术
tags:
  - Hexo
  - GitHub
  - Cloudflare
  - 部署
series: Cloudflare 部署
abbrlink: a971cc84
date: 2026-12-18 21:40:00
main_color: '#28536b'
---

这个博客从 12 月初上线到现在，写文章只需要三步：写 Markdown、`git commit`、`git push`。剩下的活由 GitHub Actions 干完。

整个部署拆开是五件事：GitHub 仓库、两枚 Secret、一条工作流、Cloudflare Pages 项目、自定义域。每一件都有几个「第一次配完看起来正常，过两天才发现没生效」的地方，列在下面。

## 一、全链路

```
push main
  └─ GitHub Actions（.github/workflows/deploy.yml）
       ├─ npm ci（命中 node_modules 缓存则跳过）
       ├─ node tools/verify-post-links.mjs      源码级闸门
       ├─ npx hexo generate                     → public/
       ├─ 7 道产物闸门
       └─ wrangler pages deploy public --project-name=exia-blog --branch=main
            └─ Cloudflare Pages 项目 exia-blog（Direct Upload）
                 └─ 自定义域 https://hexnote.cv
```

仓库在 GitHub（`Exia-blip/exia-blog-hexo`），主线只有 `main`。上线只认这一条通道：工作流跑成功，新的 `public/` 整批替换上一版资产。

## 二、GitHub 仓库和两枚 Secret

仓库 Settings → Secrets and variables → Actions 里只放两枚：

| 名字 | 用途 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | 部署用，权限给到 Account → Cloudflare Pages → Edit 就够 |
| `CLOUDFLARE_ACCOUNT_ID` | 账号 ID，wrangler 找项目用 |

**别把部署 token 扩成「大而全」。** 部署用的这枚没有 zone 权限，所以缓存 purge 做不了；需要清边缘缓存就单独建一枚只管 Cache Purge 的 `CF_PURGE_TOKEN`，挂到另一个 workflow（`workflow_run: Deploy 完成`）上，没配置就跳过、不让部署变红。实测过：把部署 token 换成带 zone 权限的版本，Pages 部署权限就没了——两个用途只能用两把钥匙。

## 三、工作流的每一步为什么在那

```yaml
on:
  push:
    branches: [main]
  workflow_dispatch:

concurrency:
  group: pages-deploy-${{ github.ref }}
  cancel-in-progress: true
```

- `concurrency`：连续 push 只保留最后一次部署，不然两次并发上传互相覆盖。
- `permissions: contents: read / deployments: write`：别的权限不给。
- `actions/setup-node` 用 `node-version-file: .node-version`（内容是 `22`）。
- 缓存的是 `node_modules` 整个目录，key 绑 `package-lock.json` 的哈希——命中时连 `npm ci` 的安装都省了，比只缓存 `~/.npm` 快。
- `Verify source` 放在 `hexo generate` 之前：正文里写的 `/posts/<8位hex>/` 必须在已发布文章的 abbrlink 库里，占位符和手猜的链接在生成前就被拦下。
- CI 里不需要 `hexo clean`：每次都是全新 checkout，`public/` 和 `db.json` 根本不存在。
- 生成后跑 7 道产物闸门：资产版本、总纲数字、JSON-LD、autolink、修订台账、搜索索引、站内链接。
- 发布用 `cloudflare/wrangler-action`，命令 `pages deploy public --project-name=exia-blog --branch=main`。

## 四、Cloudflare Pages 项目：本地 wrangler 建出来的 Direct Upload

`exia-blog` 这个项目最早是本地 `npx wrangler pages deploy public --project-name=exia-blog --branch=main` 建出来的，类型是 **Direct Upload**——只接收上传好的静态目录，不在 Cloudflare 上构建。

如果想让 Dashboard 的「Connect to Git」全自动构建，有两条限制：

1. Direct Upload 项目**不能原地改成 Git 集成**，只能新建项目，且项目名不能和现有的 `exia-blog` 重名。
2. 新项目的构建参数：Framework preset 选 `None`，Build command 填 `npm ci && npx hexo generate`，Build output directory 填 `public`，Root directory 留空。
3. 同时把 `.github/workflows/deploy.yml` 停掉：同一个 commit 会出现两次 Production，互相覆盖。

Node 版本不用额外配：Pages v3 构建镜像默认就是 Node 22.23.4，优先级是 `NODE_VERSION` 环境变量 > 仓库里的 `.node-version` / `.nvmrc` > 镜像默认。仓库根目录有一个内容为 `22` 的 `.node-version`，就够了。

## 五、绑自定义域：最坑的一段

现在页面在 `hexnote.cv`。绑法本身只有一步：Pages 项目 → Custom domains → 添加根域。但有两种「域名对了、页面不对」：

- **控制台显示「活动」，线上空 body 404**（响应 `content-length: 0`）：DNS 解析对、控制台全绿，可路由没下发到新域。删了重加没用，**再触发一次部署**才会好。
- 部署窗口里的几十秒空 body 404：切换新资产的窗口，会自愈。先看是不是刚推过代码，别急着改配置。

旧地址统一 301 到 `https://hexnote.cv`，保留路径和查询串：`exia-blog.pages.dev`、旧域 `exia.dpdns.org`、`www.hexnote.cv` 三个都在列。这里有个限制：`_redirects` 不支持按主机名跳转，只能走 Pages Functions 的 middleware，按 `request.url` 的 hostname 精确匹配。预览子域要放行，别一刀切 `endsWith('.pages.dev')`。

## 六、本地应急发布

```bash
npm run deploy
# = hexo clean && hexo generate
#   && npx wrangler pages deploy public --project-name=exia-blog --branch=main
```

首次要 `npx wrangler login` 一次。平时别和 push 一起发——同一份产物会出两次 Production，而且 Pages 的旧资产层还会把旧文件留在那里。

## 七、上线之后才会遇到的四件事

1. **Direct Upload 不删旧文件。** 文章设 `published: false` 或者删掉源文件，新的 `public/` 里确实没有了，可线上那个 URL 还在返回 200 和旧全文。按 URL purge 也没用——边缘 MISS 回源，Pages 从自己的资产层又吐出旧 HTML。唯一的解法是 middleware 里维护一份未发布路径黑名单，命中回 404 + `no-store`。删文章必须同时加一条。
2. **边缘缓存在 middleware 前面。** 边缘已经有缓存对象时，Functions 整条都不会执行：裸路径命中缓存返 200，加个 `?x=1` 才绕过去拿到 410。所以「在 middleware 里拦一下」对已缓存的长期缓存资源没用，得先显式 purge。
3. **`/img/*` 是一年 immutable。** 同一个文件名换图片，CDN 和浏览器都不会来取新的；`og:image` 还是裸路径，社交平台抓过的卡片也不刷新。换图必须换文件名——栏目封面从 `cover-14..22` 重做成 `cover-23..31` 就是为这个。
4. **HTML 有 60 秒边缘缓存**（`s-maxage=60`）。刚推完的新文章，裸路径可能还是旧副本或者旧 404；等一分钟，或者带 `?cb=<随机数>` 再看就是最新。验证部署别只看一次结果。

## 八、上线验收清单

五条 curl 就能跑完：

```bash
curl -sI https://hexnote.cv/ | head -1                        # 200
curl -s https://hexnote.cv/sitemap.xml | grep -c <新文章hex>   # 1
curl -s https://hexnote.cv/atom.xml | grep -c <新文章hex>      # >=1，注意 60 秒缓存
curl -sI https://www.hexnote.cv/ | grep -i location            # 301 到主域
curl -s https://hexnote.cv/posts/<abbrlink>/ | grep -c '<title>' # >=1
```

分享图和图标也抽一下：`/img/cover-23.og.jpg` 这类 og 图必须是 200。它和页面上的 jpg 同名不同后缀，漏了只有分享出去的那一刻才会发现。

## 九、踩过的报错速查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `npm ci` 在 Cloudflare 上挂 | 依赖里的 `git+https://` 被 npm 规范化成 `git+ssh://`，构建机没有 SSH key | 不引 git 依赖；主题直接 vendor 进仓库 |
| 本地构建 OOM 后 `npx hexo` 退出码 127 | 是内存炸了，不是命令不存在 | `NODE_OPTIONS=--max-old-space-size=8192 npx hexo generate`；验退出码别走管道 |
| 改完映射、换完图，本地产物还是旧的 | Hexo 把加工后的文章缓存进 `db.json` | 删 `db.json` 再 generate（CI 每次全新 checkout，没这个问题） |
| 同一个 commit 出现两次 Production | Direct Upload 和 Git 集成两条通道同时开 | 只留一条，停掉 `deploy.yml` 或不用 Git 集成 |

## 最后

部署配好之后就不用再碰配置了：写 Markdown → `git push` → 一分钟左右上线。这一分钟里跑的就是开头那张五步图，每一步都应该有能失败的东西——没有闸门的流水线，只会把错误直接部署上去。

（相关：[用 Hexo + 安知鱼搭一个博客](/posts/f4bdcb3c/)、[封面改到第三版](/posts/8c9b77f9/)。）
