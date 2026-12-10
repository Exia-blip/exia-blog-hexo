---
title: 'npm 会把 git 依赖改成 SSH 地址：本地能装，Cloudflare 上 npm ci 必挂'
cover: /img/cover-1.jpg
description: 'README 里那句「git+https 被规范化成 git+ssh，CF 没有 SSH key」不是传说。实测一条 npm install --package-lock-only 就能复现：package.json 里写 HTTPS，锁文件里变成 git+ssh。这篇拆开规范化发生在哪一步、为什么本地察觉不到、以及三种解法的代价。'
keywords: npm, git 依赖, package-lock, Cloudflare Pages, npm ci, SSH
categories:
  - 技术
tags:
  - Hexo
  - 部署
  - 踩坑
abbrlink: 194aa0ea
date: 2026-12-06 01:05:04
main_color: '#3b4a6b'
---

仓库 README 里留了一段注释，是当初踩完坑才补上的：

> 之前用 git 依赖时留下的坑：npm 会把 `git+https://...` 规范化成 `github:` 简写，锁文件里解析成 `git+ssh://git@github.com/...`，Cloudflare 上没有 SSH key，`npm ci` 必挂。

这段话只写了结论。今天把它复现了一遍，发现事情比"npm 改了地址"更具体——**规范化发生在锁文件生成时，不是安装时**，所以本地跑 `npm install` 的那一刻你就已经把坑写进仓库了，只是自己看不出来。

## 一、四行命令复现

找个空目录，只生成锁文件，不真的拉代码：

```bash
npm init -y
npm install --package-lock-only --ignore-scripts \
  'git+https://github.com/hexojs/hexo-theme-landscape.git'
```

打开 `package-lock.json`：

```json
"node_modules/hexo-theme-landscape": {
  "version": "1.1.0",
  "resolved": "git+ssh://git@github.com/hexojs/hexo-theme-landscape.git#980e03e03e5e9273edaa759d5a5701c41b4ed820",
  "license": "MIT"
}
```

`package.json` 里我写的是 `git+https://`，锁文件里出来的是 `git+ssh://git@`。**地址协议、认证主体、末尾的 commit hash，三项全变了。**

注意这里用的是 `--package-lock-only`：没有 clone、没有 SSH 连接、没有网络认证参与。也就是说这不是 Git 在握手阶段做的转换，**是 npm 自己在解析依赖规格时重写了它**。

## 二、中间那一跳：`github:` 简写

从 `git+https://` 到 `git+ssh://` 不是直接替换，中间经过了 npm 的 hosted-git-info 识别：

1. npm 看到 URL 指向 `github.com`，把它识别成托管平台依赖，规格记作 `github:owner/repo`；
2. 需要写进锁文件时，要把简写展开成"权威地址"，而 GitHub 的权威 git 端点默认取 SSH；
3. 同时把当前解析到的 commit 钉在 `#` 后面，保证锁文件可复现。

于是 `resolved` 字段变成了 `git+ssh://git@github.com/...#<sha>`。这一步对 HTTPS 和 SSH 一视同仁——你写哪种协议，出来的都是 SSH。想靠"我写的是 HTTPS 所以 CI 能用"绕过去，行不通。

## 三、为什么本地永远发现不了

因为本地机器几乎必然具备 CI 没有的两样东西之一：

- **SSH agent 里已有 GitHub key**，或者 `~/.ssh/config` 配了 Host 别名；
- 更隐蔽的一种：`git config --global url."https://github.com/".insteadOf git@github.com:`。这条配置把 SSH 地址悄悄换回 HTTPS，命令行看起来走的是 SSH，实际走的是 HTTPS。

CI 是干净环境，两样都没有。于是 `npm ci` 严格按锁文件里的 `git+ssh://git@github.com/...` 去拉，拿不到私钥，报 `Permission denied (publickey)` 或直接 `Host key verification failed`。

**最坑的是失败时机**：`npm install` 本地开发时一切正常，因为锁文件已经存在、node_modules 已经装好；只有 CI 那台第一次见面、严格按 `npm ci` 走干净安装的机器会挂。这类问题在本地完全无法预演。

## 四、三种解法，代价不同

| 解法 | 做法 | 代价 |
|---|---|---|
| **给 CI 配 SSH key** | 生成 deploy key，写进 Secrets，workflow 里 `webfactory/ssh-agent` | 多一组长期密钥要管和轮换；公开仓库的部署密钥权限要收紧；公有仓库只读 key 够用但仍是额外攻击面 |
| **强制 HTTPS 解析** | `git config --global url."https://github.com/".insteadOf git@github.com:` 写进 CI | 依赖 runner 的全局 git 配置，换个 CI 或换镜像就要重配；且锁文件里仍是 SSH，语义没变，只是被劫持了 |
| **vendor 进仓库** | 把依赖源码直接放到仓库目录，`package.json` 里删掉这条依赖 | 仓库变大、升级要手动；但构建时零网络、零密钥、零版本漂移 |

本站选的是第三种，而且不是因为密钥不好配——是因为**主题本来就要改源码**。既然 `themes/anzhiyu/` 里的 pug 和 helper 会被本地修改，vendor 就不是退而求其次，而是唯一诚实的选择：改过的文件必须进版本库，否则下次 CI 装回原版，线上和本地行为不一致。

## 五、vendor 之后必须做的两件事

**一、从 `package.json` 彻底删掉依赖。** 只把目录放进去、依赖还留着的话，`npm ci` 依然会去拉那个 git 地址——它不会因为你本地有同名目录就跳过。本站的 `package.json` 里没有 `hexo-theme-anzhiyu`，这一条是硬要求。

**二、删掉目录里的 `.git`。** 不删的话，外层仓库会把它当成 submodule 或未跟踪的嵌套仓库，提交时只剩一个 gitlink，别人 clone 下来目录是空的。`git clone --depth 1` 之后第一件事就是 `rm -rf .git`。

## 六、怎么验证自己中没中

不用等 CI 挂。拉一下锁文件就够：

```bash
grep -n 'git+ssh\|git@github' package-lock.json
```

有输出，就说明干净安装需要 SSH 凭据。再确认一次 CI 里有没有配 key，没有的话这就是一颗定时炸弹。

还可以直接模拟 CI 的干净安装：临时把 `~/.ssh` 移走、清掉 `insteadOf` 配置，删掉 `node_modules` 跑一次 `npm ci`。比看日志猜快得多。

## 小结

这条坑的稀缺性不在"SSH key 要配"这种常识，而在**转换发生在你写 package.json 之后、锁文件生成之前，而且本地开发环境会主动掩盖它**。你在本地永远测不出来，因为你的机器恰好有 CI 没有的那把钥匙。

对一个要长期维护的静态站，vendor 掉那些"本来就要改源码"的依赖，比配一把 deploy key 更省事：少一个密钥轮换周期，少一个 CI 环境差异，构建还少一次 clone。本站为什么直接把主题源码放进仓库，写在 [《主题 vendor 进仓库，还是走 npm》](/posts/04836dd3/)——删掉 git 依赖只是第一步，决定"要不要改源码"才是根因。
