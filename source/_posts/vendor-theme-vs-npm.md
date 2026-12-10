---
title: '主题 vendor 进仓库，还是走 npm：一次停更带来的取舍'
cover: /img/cover-2.jpg
description: 'npm 上的安知鱼停在 1.7.0，新版本只在 GitHub Release 发。这不是「换个源装一下」就能解决的事——主题源码要改，npm 装来的目录改了就不算数。这篇写清 vendor 的代价、手动升级流程，以及覆盖后必须补回的几处本地改动。'
keywords: Hexo, 安知鱼, npm, 主题升级, vendor, git submodule
categories:
  - 技术
tags:
  - 安知鱼
  - Hexo
  - 部署
abbrlink: 04836dd3
date: 2026-12-06 01:05:08
main_color: '#4a5b3b'
---

安知鱼主题在 npm 上的最后一个版本是 **1.7.0**，后续版本只发 GitHub Release。对一个把主题当依赖装的项目，这意味着从这里开始你只能选一条路：停在 1.7.0，或者绕开 npm。

本站选了绕开：主题源码直接放在 `themes/anzhiyu/`。这件事看起来只是"换个地方放文件"，实际改变的是升级流程、配置优先级和改动归属。用了几天之后我觉得取舍很清楚，记下来。

## 一、先分清两件事：装包 vs 改源码

如果只是用一个主题、什么都不改，npm 装 1.7.0 完全够用，vendor 没有意义。

一旦你要改主题源码，情况就变了。本站改过的地方包括：

- `layout/includes/additional-js.pug`：`dark.js` 从 `npm.elemecdn.com` 改成本地 `/js/dark.js`；
- `layout/includes/head/pwa.pug`：把 Service Worker 注册交回 `hexo-offline`；
- `layout/includes/head/Open_Graph.pug`：重写分享卡标签；
- `scripts/helpers/page.js`：去掉一层 `escapeHTML`，修双重转义；
- 两处模板把 `h1` 改成 `div`，绕开主题自带的重复标题。

这些改动如果放在 `node_modules/` 里，`npm ci` 一次全部消失，而且不会有任何提示。你只会看到线上突然变了样，然后花很久才想起来"哦，上次 CI 重装过依赖"。

**所以 vendor 的真实触发条件不是"npm 版本旧"，而是"主题源码已经成了你项目的一部分"。** 版本停更只是让这个决定提前了。

## 二、vendor 的代价

诚实说，不全是好处：

| 项 | npm 依赖 | vendor 进仓库 |
|---|---|---|
| 安装 | 一条 `npm ci` | 目录已经在仓库里，无需安装 |
| 升级 | 改版本号 | 手动拉 tag、覆盖、手工补回改动 |
| 仓库体积 | 小 | 主题整个目录进库 |
| 源码改动 | 会被重装覆盖 | 天然进版本库，可 diff、可回滚 |
| 构建确定性 | 受 registry 和 lockfile 影响 | 完全确定 |

多出来的工作量集中在升级。本站的升级流程是固定四步：

```bash
# 1. 拉目标 tag 到临时目录
git clone --depth 1 -b 1.7.2 \
  https://github.com/anzhiyu-c/hexo-theme-anzhiyu.git /tmp/anzhiyu-new

# 2. 删掉嵌套仓库元数据
rm -rf /tmp/anzhiyu-new/.git

# 3. 整体覆盖
cp -a /tmp/anzhiyu-new/. themes/anzhiyu/

# 4. 对比新旧 themes/anzhiyu/_config.yml，把新增配置键补到根目录
```

第 2 步不能省。留着 `.git` 的话，外层仓库会把它看成嵌套仓库，提交进去的是一个 gitlink，别人 clone 下来目录是空的——CI 上表现为模板全部找不到，但本地完全正常。

第 4 步也不能省。本站有两份主题配置：

- `themes/anzhiyu/_config.yml`：主题自带，升级会被覆盖；
- 根目录 `_config.anzhiyu.yml`：本站的覆盖层，优先级更高，不会被覆盖。

升级后主题新增了配置键，只改自带那份虽然当时生效，下次升级又会丢。正确做法是把新键补到根目录那份里。

## 三、覆盖之后：本地改动清单

这是 vendor 最容易翻车的地方。主题升级覆盖的是**整个目录**，你之前改过的文件会被原版悄悄替换掉，而且 CI 不会报错——它只会用回原版行为。

本站把这些改动整理成一张表放在 README 里，升级后逐项核对：

| 文件 | 改动 | 忘记补回的症状 |
|---|---|---|
| `layout/includes/additional-js.pug` | `dark.js` 改为本地路径 | 深色模式粒子背景依赖已不稳定的 elemecdn |
| `layout/includes/head/pwa.pug` | SW 注册交回 hexo-offline | 注册段被注释，PWA 失效 |
| `layout/includes/head/Open_Graph.pug` | 重写分享卡 | `og:url` 变回 `/index.html`，封面回落到 512 头像 |
| `scripts/helpers/page.js` | 去掉 `escapeHTML` | description 出现 `&amp;#x2F;` 双重转义 |
| `card_author.pug` / `post-info.pug` | 两处 `h1` 改 `div` | 单页出现两个 h1，语义结构错 |

最后一条有现成的验收命令：

```bash
grep -c '<h1' public/posts/*/index.html
```

每篇都应该是 1。不是 1 就说明主题覆盖了你的改动。

这类检查值得写成脚本挂到 CI 上。靠人记"升级后要补五处"，第三次一定忘。

## 四、什么时候不该 vendor

vendor 不是普适最优解。这几种情况我建议老实走 npm：

- **主题完全不改**，直接用默认配置；
- **升级频率远高于定制频率**，比如追着主题的开发版走；
- **多人协作且没有升级规范**，vendor 目录会变成谁都能随手改一团乱麻；
- **主题体积很大且带二进制资源**，仓库会膨胀得很难看。

反过来，符合这几条就该 vendor：

- 主题源码已经有本地修改；
- 上游发布节奏不稳定（比如 npm 停更）；
- 构建环境不能或不想配 Git 凭据；
- 你希望 `git diff` 能看到主题的每一次变化。

本站四条全中，所以选择没有悬念。

## 五、和 git submodule 的区别

有人会问：为什么不直接 `git submodule`？submodule 确实能锁定版本，但它锁的是**上游原样**，你改源码就得 fork 一份，等于多维护一个仓库。而且 CI 里 submodule 要额外 `git submodule update --init --recursive`，又回到"构建时拉 git"的老路上。

vendor 的本质是"我把上游某一份快照连同我的修改一起存下来"。它放弃的是自动升级，换回来的是**构建时零外部依赖、所有改动可审计**。对一个已经改过主题源码的个人站，这笔交易很划算。

## 小结

主题 vendor 不是"npm 装不了时的 workaround"，而是一种明确的归属声明：主题源码从"外部依赖"变成了"项目代码"。一旦承认这一点，升级流程、配置分层、改动清单就都顺了；不承认，就会每次升级都出一次莫名其妙的回归。

那句写在 README 里的"不从 npm 装主题"，重点其实不在版本旧，而在**改过的东西必须能被版本库管住**。

git 依赖在锁文件里被改成 SSH 地址、`npm ci` 在 Cloudflare 上必挂的复现，写在 [《npm 会把 git 依赖改成 SSH 地址》](/posts/194aa0ea/)；这是 vendor 路线要避开的那个坑的具体形态。
