/* global hexo */

'use strict';

/**
 * 关掉 markdown-it 的 fuzzyLink，只保留带协议头的自动链接。
 *
 * 背景：本站在 `_config.yml` 里开了 `markdown.linkify: true`，于是 markdown-it
 * 会对「看起来像域名」的裸文本自动补 http:// 变成链接。它的判据是
 * linkify-it 内置的 TLD 表，而那张表的构成是：
 *
 *   1. 全部两位国家码（由 IANA 列表生成的正则，ca / cc / py / md / sh / ai / io ...）
 *   2. 一小撮 2014 年前的老 gTLD（biz com edu gov net org pro web xxx
 *      aero asia coop info museum name shop 以及 рф）
 *
 * 两位国家码里包含了 .ca（加拿大）、.cc（科科斯）、.py（巴拉圭）、.md（摩尔多瓦）、
 * .sh（圣赫勒拿）、.ai（安圭拉）、.io（英属印度洋）、.rs（塞尔维亚）、.so（索马里）、
 * .am（亚美尼亚）……所以正文里凡是出现
 *
 *     AGESA 1.2.0.Ca    main.py    README.md    build.sh
 *
 * 这种「点后面跟两个字母」的写法，全部会被转成 <a href="http://1.2.0.Ca"> 之类
 * 指向不存在站点的链接。这不是主题的问题，也不是 Hexo 的 bug，是 linkify 的正常行为。
 *
 * 反过来，新 gTLD（dev / app / top / xyz / icu / online / cloud）不在那张表里，
 * 所以 `1.0.0.dev`、`index.js`、`config.yml` 不会被转——这个不对称让问题很难靠
 * 「我记住哪些会转」来规避。
 *
 * 修法有两种：
 *   A. 每处加反引号隔离（`1.2.0.Ca`）——局部有效，但每写一篇都得想一次，且
 *      链接语法、表格、front-matter 里漏一处就带一个死链上线。
 *   B. 全局关掉 fuzzyLink——版本号、文件名、裸域名不再自动成链，而
 *      `https://example.com` 这种带协议头的仍然自动成链。
 *
 * 这里用 B。markdown-it 的 linkify 实例由 hexo-renderer-markdown-it 暴露在
 * `markdown-it:renderer` filter 上（见 node_modules/hexo-renderer-markdown-it/
 * lib/renderer.js:72 的 execFilterSync），是官方扩展点。
 *
 * 需要裸域名可点时，写完整协议头即可：`见 https://example.com/`。
 */

hexo.extend.filter.register('markdown-it:renderer', (parser) => {
  if (!parser || !parser.linkify || typeof parser.linkify.set !== 'function') return parser;

  // 这个 filter 每次渲染都会被调用一次，set() 会重建正则，加个标记避免重复开销
  if (parser.__fuzzyLinkDisabled) return parser;

  parser.linkify.set({ fuzzyLink: false });
  parser.__fuzzyLinkDisabled = true;

  return parser;
});
