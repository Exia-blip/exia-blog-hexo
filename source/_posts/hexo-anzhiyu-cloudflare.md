---
title: 用 Hexo + 安知鱼搭一个博客，并部署到 Cloudflare Pages
cover: /img/cover-2.jpg
description: 从零到上线：Hexo 8 + 安知鱼主题的安装、个性化配置、Cloudflare Pages 自动构建流水线，以及踩过的坑。
keywords: 静态博客, Cloudflare Pages, 博客搭建, 免费部署, 静态站点
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - Cloudflare
  - 部署
series: Cloudflare 部署
abbrlink: f4bdcb3c
date: 2026-12-01 21:00:00
updated: 2026-12-01 22:06:00
top_group_index: 4
main_color: '#4a6fa5'
---

## 环境

```bash
node -v   # v22.x
npm -v    # 10.x
git --version
```

## 初始化

```bash
npx hexo-cli init my-blog
cd my-blog
npm i hexo-theme-anzhiyu hexo-renderer-pug hexo-generator-searchdb hexo-wordcount hexo-abbrlink
```

改 `_config.yml` 里的 `theme: anzhiyu`，然后把主题包的 `_config.yml` 复制到根目录并改名 `_config.anzhiyu.yml` —— 这样主题升级时你的配置不会被覆盖。

## 必备配置项

### 固定链接用 abbrlink

```yaml
permalink: posts/:abbrlink/
abbrlink:
  alg: crc32
  rep: hex
```

好处是文章标题改了 URL 也不会变，对 CDN 缓存、外部引用都友好。

### 站内搜索

```yaml
# 站点 _config.yml
search:
  path: search.xml
  field: post
  content: true
  format: html
```

```yaml
# _config.anzhiyu.yml
local_search:
  enable: true
```

搜不到东西的时候，九成是这两个没配对：一个负责生成索引，一个负责读索引。

## Cloudflare Pages 构建参数

| 参数 | 值 |
| --- | --- |
| Framework preset | `None`（预设列表里没有 Hexo） |
| Build command | `npm ci && npx hexo generate` |
| Build output directory | `public` |
| Root directory | 留空 |

Node 版本不用配。Cloudflare Pages 的 v3 构建镜像默认就是 Node 22，优先级是 `NODE_VERSION` 环境变量 > 仓库里的 `.node-version` / `.nvmrc` > 镜像默认。仓库根目录放一个内容为 `22` 的 `.node-version` 就够了。

真正容易踩的是这个：**用 wrangler 建的项目是 Direct Upload 类型，之后不能改成 Git 集成**，想用 Dashboard 自动构建必须新建项目。

## 小结

整套链路跑通之后，写文章就只剩三件事：写 Markdown、`git commit`、`git push`。剩下的自动化会替你做完。
