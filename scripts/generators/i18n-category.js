'use strict';

/**
 * 分类归档生成器（接替 hexo-generator-category），按语言分组。
 * 英文分类页挂在 /en/categories/<name>/，只统计英文文章；
 * 没有英文文章的分类不生成英文页。
 */
const pagination = require('hexo-pagination');
const { getI18nConfig, postsOfLang, prefixOf } = require('../lib/i18n');

hexo.extend.generator.register('category', function (locals) {
  const config = this.config;
  const cfg = getI18nConfig(config);
  const cg = config.category_generator || {};
  const perPage = cg.per_page != null ? cg.per_page : config.per_page;
  const orderBy = cg.order_by || '-date';
  const paginationDir = config.pagination_dir || 'page';
  const langs = cfg.enabled && cfg.postEnabled ? cfg.languages : [cfg.defaultLang];
  const { Query } = this.model('Post');
  const cats = locals.categories.toArray();
  const results = [];

  for (const lang of langs) {
    const prefix = prefixOf(lang, cfg);
    const langData = lang === cfg.defaultLang ? {} : { lang };
    for (const category of cats) {
      const arr = cfg.enabled ? postsOfLang(category.posts, lang, cfg) : category.posts.toArray();
      if (!arr.length) continue;
      const posts = new Query(arr);
      posts.sort(orderBy);
      results.push(
        ...pagination(prefix + category.path, posts, {
          perPage,
          layout: ['category', 'archive', 'index'],
          format: paginationDir + '/%d/',
          data: Object.assign({ category: category.name }, langData),
        })
      );
    }
  }
  return results;
});
