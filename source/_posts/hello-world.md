---
title: 你好，世界
date: 2026-12-01 22:05:00
updated: 2026-12-06 21:33:00
abbrlink: 1b2c3d4e
cover: /img/cover-1.jpg
description: 这是本站的第一篇文章，用来验证主题、代码块、表格、图片和目录是否都正常工作。
keywords: 博客开站, 第一篇文章, 个人博客, 建站记录
categories:
  - 站点
tags:
  - Hexo
  - 部署
top_group_index: 1
main_color: '#2f6b78'
---

## 为什么又开了一个博客

因为**自己的东西放在自己手里最踏实**。这个站跑在 Hexo 上，主题是安知鱼，源码丢在 GitHub，页面由 Cloudflare Pages 全球分发。

写作方式很土，但很稳：本地写 Markdown，`git push`，剩下的事交给 CI。

## 这一篇主要干什么

新主题上线那天，先拿一篇当"体检单"，确认代码块、表格、目录、图片都没毛病。开站日期是 2026-12-01，这一篇保留当时的原样；下面的版本号和规模数字由构建期注入，随站点更新，不需手改。

### 代码块

```javascript
const site = {
  generator: 'Hexo',
  theme: 'anzhiyu',
  host: 'Cloudflare Pages',
};

console.log(`${site.generator} + ${site.theme} + ${site.host}`);
```

### 表格

| 组件 | 选择 | 版本 / 备注 |
| --- | --- | --- |
| 静态站生成器 | Hexo | @@HEXO_VER@@ |
| 主题 | 安知鱼 | @@THEME_VER@@ |
| 托管 | Cloudflare Pages | 全球 CDN |
| 源站 | GitHub | 版本管理 + 触发构建 |

### 引用和列表

> 慢即是快。先把地基打稳，再谈花活。

- 第一步：搭好本地环境
- 第二步：接上自动化部署
- 第三步：安心写字

### 图片

![封面图](/img/cover-3.jpg)

## 开站之后接了什么

开站时列的三件事——评论、统计、自定义域名——后来都接上了：

- **评论**：Waline 3.8，后端跑在 Vercel + Neon（新加坡区），冷启动 3~5 秒
- **统计**：UV/PV 走 Vercount，脚本自托管到 `/js/vercount.js`、接口走 `/api/vercount` 同域反代（原不蒜子的源站 2026-12 已彻底下线）；页脚初始态用破折号占位，避免字体没加载时的空转圈
- **自定义域名**：`exia.dpdns.org`，2026-12-02 接入（canonical / sitemap / 友链同步切域），2026-12-03 补上 `pages.dev` → 新域的 301 中间件；按 host 的跳转就走它

再往后又补了站内搜索、朋友圈、装备页、短链，以及两道 CI 闸门。截至 @@BUILD_DATE@@ 构建，站上现有 @@POST_COUNT@@ 篇文章、@@SITE_FILES@@ 个文件。这套东西的完整耦合点写在[站点架构总纲](/posts/a7c3e91b/)，本篇不再罗列。

## 关于数字口径

本篇正文里的版本号和规模数字是构建期注入的，不会过期；上面那处"截至某日构建"的日期同样是构建当天写入的，标的是这组数字的统计时间，不是发版时间。其他文章里带日期的历史测量值，一律读作"当时的快照"，不当作当前值——这条约定见总纲第九节。
