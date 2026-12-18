/**
 * 系列导航 helper：文首渲染「本文属于 XX 系列 · 上篇 / 下篇」。
 *
 * 为什么按 source 文件名（slug）而不是标签或日期排序：
 *   标签云只能靠读者撞进去；日期顺序会被补写的旧文打乱（本站 12-16 补了 12-04 的文章）。
 *   系列是**作者定义的阅读顺序**，所以顺序必须由作者显式给定——就是下面 SERIES 的数组顺序。
 *
 * 为什么顺序写在 helper 里、文章只写一个 series key：
 *   文章 front-matter 只标「我属于哪一组」，顺序集中在一处。调整顺序不用改 10 篇正文，
 *   也不必担心某篇的 date 改了就把系列打乱。新增文章先在这里插到正确位置，再给它加 key。
 *
 * 返回 null 表示这篇不属于任何系列，模板据此不渲染那一块。
 */
'use strict';

// 键 = 文章 front-matter 里的 series 值；数组 = source/_posts 下的文件名（不带 .md）
const SERIES = {
  'URL 与链接': [
    'hexo-abbrlink-url-stability',
    'abbrlink-crc16-to-crc32',
    'markdown-autolink-version-number',
    'linkify-cctld-table-248',
  ],
  '缓存与删除': [
    'asset-version-four-parts',
    'headers-cache-control-override',
    'deleted-page-200-cache',
    'deleted-page-still-200',
    'cover-redesign-three-rounds',
  ],
  'Cloudflare 部署': [
    'hexo-anzhiyu-cloudflare',
    'pages-custom-domain-404',
    'pages-dev-301-middleware',
    'pages-direct-upload-vs-git',
    'pages-functions-static-site-api',
    'worker-route-vs-pages-functions',
    'standalone-worker-when',
    'hexo-deploy-github-cloudflare-pages',
  ],
};

hexo.extend.helper.register('seriesNav', function () {
  const page = this.page;
  if (!page || !page.source) return null;
  const slug = page.source.replace(/^_posts\//, '').replace(/\.md$/i, '');

  for (const [name, slugs] of Object.entries(SERIES)) {
    const i = slugs.indexOf(slug);
    if (i === -1) continue;
    const at = (s) => {
      const p = this.site.posts.data.find(
        (x) => x.source && x.source.replace(/^_posts\//, '').replace(/\.md$/i, '') === s
      );
      return p ? { title: p.title, url: this.url_for(p.path) } : null;
    };
    return {
      name,
      index: i + 1,
      total: slugs.length,
      prev: i > 0 ? at(slugs[i - 1]) : null,
      next: i < slugs.length - 1 ? at(slugs[i + 1]) : null,
    };
  }
  return null;
});
