'use strict';

/**
 * 首页生成器（接替 hexo-generator-index），按语言分组。
 * 默认语言：/ 与 /page/N/；其它语言：/<lang>/ 与 /<lang>/page/N/。
 * 每种语言只列自己语言的文章（英文版不会重复出现在中文首页）。
 */
const pagination = require('hexo-pagination');
const { getI18nConfig, postsOfLang, prefixOf } = require('../lib/i18n');

hexo.extend.generator.register('index', function (locals) {
  const config = this.config;
  const cfg = getI18nConfig(config);
  const ig = config.index_generator || {};
  const perPage = ig.per_page;
  const orderBy = ig.order_by || '-date';
  const paginationDir = ig.pagination_dir || config.pagination_dir || 'page';
  const langs = cfg.enabled && cfg.postEnabled ? cfg.languages : [cfg.defaultLang];
  const { Query } = this.model('Post');
  const results = [];

  for (const lang of langs) {
    const arr = cfg.enabled ? postsOfLang(locals.posts, lang, cfg) : locals.posts.toArray();
    if (!arr.length) continue;
    const posts = new Query(arr);
    posts.sort(orderBy);
    if (Array.isArray(posts.data)) {
      posts.data.sort((a, b) => (b.sticky || 0) - (a.sticky || 0));
    }
    const base = prefixOf(lang, cfg) + (ig.path || '');
    const data = { __index: true };
    if (lang !== cfg.defaultLang) data.lang = lang;
    results.push(
      ...pagination(base, posts, {
        perPage,
        layout: ig.layout || ['index', 'archive'],
        format: paginationDir + '/%d/',
        data,
      })
    );
  }
  return results;
});
