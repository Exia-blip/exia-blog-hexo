---
title: 你好，世界
date: 2026-12-01 22:05:00
updated: 2026-12-01 22:05:00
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

新主题上线，先拿一篇当"体检单"，确认各种元素都没毛病。

### 代码块

```javascript
const site = {
  generator: 'Hexo',
  theme: 'anzhiyu',
  host: 'Cloudflare Pages',
};

console.log(`${site.generator} + ${site.theme} + ${site.host}`);
```

```bash
hexo clean && hexo generate && hexo server
```

### 表格

| 组件 | 选择 | 备注 |
| --- | --- | --- |
| 静态站生成器 | Hexo 8.x | 快、插件多 |
| 主题 | 安知鱼 1.7 | 卡片式、深色模式 |
| 托管 | Cloudflare Pages | 免费、全球 CDN |
| 源站 | GitHub | 版本管理 + 触发构建 |

### 引用和列表

> 慢即是快。先把地基打稳，再谈花活。

- 第一步：搭好本地环境
- 第二步：接上自动化部署
- 第三步：安心写字

### 图片

![封面占位图](/img/cover-3.jpg)

## 接下来

把评论、统计、自定义域名一件件接上，然后就是持续更新了。
