'use strict';

/**
 * 非默认语言的 post 路径加 /<lang>/ 前缀。
 *
 * Hexo 8 的 post.path 是虚拟属性：每次读取都跑一遍 post_permalink 过滤器。
 * 默认过滤器只认 permalink 模板（本站 posts/:abbrlink/），不带语言信息。
 * 这里把默认过滤器换下来：先用内置实现算出正常路径，再按 post.lang 加前缀。
 * 必须在其它脚本读 post.path 之前完成注册（脚本在插件之后加载）。
 */
const upstream = require('hexo/dist/plugins/filter/post_permalink');
const { getI18nConfig, langOf, isOtherLang } = require('../lib/i18n');

const existing = hexo.extend.filter.list('post_permalink').slice();
for (const fn of existing) {
  hexo.extend.filter.unregister('post_permalink', fn);
}

hexo.extend.filter.register('post_permalink', function (data) {
  const base = upstream.call(this, data);
  const cfg = getI18nConfig(this.config);
  if (!cfg.enabled || !cfg.postEnabled || !data) return base;
  const lang = langOf(data, cfg);
  if (!isOtherLang(lang, cfg)) return base;
  const clean = String(base || '').replace(/^\/+/, '');
  if (clean === lang || clean.startsWith(lang + '/')) return base;
  return `${lang}/${clean}`;
});
