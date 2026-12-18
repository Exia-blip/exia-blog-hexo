'use strict';

/**
 * 英文页里的 feed 自动发现标签：hexo-generator-feed 的 after_render:html 写死
 * config.title（中文站名）。这里按页面 <html lang> 把 title 换成对应语言的站名。
 * 仅改 <link rel="alternate" ... atom/rss+xml> 的 title 属性，其余原样。
 */
const { getI18nConfig } = require('../lib/i18n');

hexo.extend.filter.register('after_render:html', function (str) {
  if (typeof str !== 'string' || !str.includes('type="application/atom+xml"')) return str;
  const cfg = getI18nConfig(this.config);
  if (!cfg.enabled) return str;
  const m = str.match(/<html[^>]*\blang=["']([^"']+)["']/i);
  const lang = m && cfg.others.includes(m[1]) ? m[1] : cfg.defaultLang;
  if (lang === cfg.defaultLang) return str;
  const titles = cfg.raw.titles || {};
  const title = String(titles[lang] || this.config.title || '').replace(/"/g, '&quot;');
  return str.replace(/(<link rel="alternate" href="[^"]*"\s+title=")[^"]*(")/g, `$1${title}$2`);
}, 20);
