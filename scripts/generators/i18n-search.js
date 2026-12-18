'use strict';

/**
 * 站内搜索索引生成器（接替 hexo-generator-searchdb 的 'xml' 生成器）。
 *
 * 单一 search.xml 会把中英文文章混在一起：在英文页面搜出中文文章、链接没有语言前缀。
 * 这里按语言拆成：
 *   /search.xml      默认语言文章
 *   /<lang>/search.xml  该语言文章（英文页面的搜索框读取 /en/search.xml）
 * 输出结构与原插件一致，a-search-index-trim.js 会统一做正文截断。
 */
const { getI18nConfig, toArray, postsOfLang, prefixOf } = require('../lib/i18n');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function entryOf(article, root) {
  const cfgTags = toArray(article.tags).map((t) => t.name || String(t));
  const cfgCats = toArray(article.categories).map((c) => c.name || String(c));
  let html = '';
  if (article.content) html = String(article.content).replace(/\]\]>/g, ']] >');
  const lines = [
    '  <entry>',
    `    <title>${esc(article.title)}</title>`,
    `    <url>${esc(encodeURI(String(root || '/') + article.path))}</url>`,
    `    <content><![CDATA[${html}]]></content>`,
  ];
  if (cfgCats.length) {
    lines.push('    <categories>');
    for (const c of cfgCats) lines.push(`      <category>${esc(c)}</category>`);
    lines.push('    </categories>');
  }
  if (cfgTags.length) {
    lines.push('    <tags>');
    for (const t of cfgTags) lines.push(`      <tag>${esc(t)}</tag>`);
    lines.push('    </tags>');
  }
  lines.push('  </entry>');
  return lines.join('\n');
}

hexo.extend.generator.register('xml', function (locals) {
  const config = this.config;
  const search = config.search || {};
  if (!search.path || !/\.xml$/i.test(String(search.path))) return [];
  const cfg = getI18nConfig(config);
  const langs = cfg.enabled && cfg.postEnabled ? cfg.languages : [cfg.defaultLang];
  const results = [];

  for (const lang of langs) {
    const arr = cfg.enabled ? postsOfLang(locals.posts, lang, cfg) : locals.posts.toArray();
    if (!arr.length) continue;
    arr.sort((a, b) => (b.date ? b.date.valueOf() : 0) - (a.date ? a.date.valueOf() : 0));
    const body = arr.map((article) => entryOf(article, config.root)).join('\n');
    const xml = `<?xml version="1.0" encoding="utf-8"?>\n<search>\n${body}\n</search>\n`;
    const target = prefixOf(lang, cfg) + String(search.path).replace(/^\/+/, '');
    results.push({ path: target, data: xml });
  }
  return results;
});
