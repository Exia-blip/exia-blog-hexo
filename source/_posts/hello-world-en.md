---
title: Hello, World
date: 2026-12-01 22:05:00
updated: 2026-12-06 21:33:00
abbrlink: 1b2c3d4e
lang: en
cover: /img/cover-1.jpg
description: The very first post on this site, used to verify that the theme, code blocks, tables, images and the table of contents all work correctly.
keywords: blog launch, first post, personal blog, site build
categories:
  - 站点
tags:
  - Hexo
  - 部署
top_group_index: 1
main_color: '#2f6b78'
---

## Why start another blog

Because **keeping your own stuff in your own hands is the most reliable option**. This site runs on Hexo with the anzhiyu theme, the source lives on GitHub, and pages are distributed worldwide by Cloudflare Pages.

The workflow is plain but steady: write Markdown locally, `git push`, and let CI do the rest.

## What this first post is for

On launch day I used a single post as a checklist to confirm that code blocks, tables, the table of contents and images all work. The site went live on 2026-12-01, so this post is kept as it was back then; the version numbers and site counts below are injected at build time and follow the current state of the site, no manual edits needed.

### Code block

```javascript
const site = {
  generator: 'Hexo',
  theme: 'anzhiyu',
  host: 'Cloudflare Pages',
};

console.log(`${site.generator} + ${site.theme} + ${site.host}`);
```

### Table

| Component | Choice | Version / Notes |
| --- | --- | --- |
| Static site generator | Hexo | @@HEXO_VER@@ |
| Theme | anzhiyu | @@THEME_VER@@ |
| Hosting | Cloudflare Pages | Global CDN |
| Source | GitHub | Version control + build trigger |

### Quotes and lists

> Slow is smooth. Build a solid foundation first, then add the fancy stuff.

- Step 1: set up the local environment
- Step 2: hook up automated deployment
- Step 3: focus on writing

### Image

![Cover image](/img/cover-3.jpg)

## What was added after launch

The three things promised at launch — comments, analytics and a custom domain — all shipped later:

- **Comments**: Waline 3.8, backend on Vercel + Neon (Singapore region), with a 3–5 second cold start
- **Analytics**: UV/PV via Vercount, script self-hosted at `/js/vercount.js` and the API reverse-proxied on the same domain at `/api/vercount` (the original Busuanzi service went fully offline in December 2026); the footer shows a dash placeholder before data arrives so there is no empty spinner while fonts load
- **Custom domain**: `exia.dpdns.org`, connected on 2026-12-02 (canonical / sitemap / friend links switched together), with a `pages.dev` → new-domain 301 middleware added on 2026-12-03; host-based redirects live there

After that came site search, the moments feed, the gear page, short links and CI gates. As of the @@BUILD_DATE@@ build, the site has @@POST_COUNT@@ posts and @@SITE_FILES@@ files. The full map of how these pieces fit together is in the [architecture overview](/posts/a7c3e91b/); this post will not repeat it.

## A note on the numbers

The version numbers and site counts in this post are injected at build time so they never go stale; the "as of" date above is the build date, marking when those numbers were measured, not a release date. Historical measurements with dates in other posts are snapshots taken at the time, not current values — see section 9 of the overview for that convention.
