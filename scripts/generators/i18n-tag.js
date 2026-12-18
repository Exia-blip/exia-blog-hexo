'use strict';

/**
 * 标签归档生成器（接替 hexo-generator-tag），按语言分组。
 * 英文标签页挂在 /en/tags/<name>/，只统计英文文章；没有英文文章的标签不生成英文页。
 */
const pagination = require('hexo-pagination');
const { getI18nConfig, postsOfLang, prefixOf } = require('../lib/i18n');

hexo.extend.generator.register('tag', function (locals) {
  const config = this.config;
  const cfg = getI18nConfig(config);
  const tg = config.tag_generator || {};
  const perPage = tg.per_page != null ? tg.per_page : config.per_page;
  const orderBy = tg.order_by || '-date';
  const paginationDir = config.pagination_dir || 'page';
  const langs = cfg.enabled && cfg.postEnabled ? cfg.languages : [cfg.defaultLang];
  const { Query } = this.model('Post');
  const tags = locals.tags.toArray();
  const results = [];

  for (const lang of langs) {
    const prefix = prefixOf(lang, cfg);
    const langData = lang === cfg.defaultLang ? {} : { lang };
    for (const tag of tags) {
      const arr = cfg.enabled ? postsOfLang(tag.posts, lang, cfg) : tag.posts.toArray();
      if (!arr.length) continue;
      const posts = new Query(arr);
      posts.sort(orderBy);
      results.push(
        ...pagination(prefix + tag.path, posts, {
          perPage,
          layout: ['tag', 'archive', 'index'],
          format: paginationDir + '/%d/',
          data: Object.assign({ tag: tag.name }, langData),
        })
      );
    }
  }
  return results;
});
