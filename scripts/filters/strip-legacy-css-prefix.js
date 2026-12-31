/* global hexo */

'use strict';

const { stripLegacyCss } = require('../lib/strip-legacy-css');

hexo.extend.filter.register('after_render:css', function (str) {
  if (typeof str !== 'string' || str.length < 1024) return str;

  const before = Buffer.byteLength(str);
  const css = stripLegacyCss(str);
  const after = Buffer.byteLength(css);

  const left = (css.match(/-(?:moz|ms|o)-[a-zA-Z-]+\s*:/g) || []).length;
  if (before !== after) {
    const pct = (((before - after) / before) * 100).toFixed(1);
    hexo.log.info('[css-prefix] ' + before + ' -> ' + after + ' 字节（-' + pct + '%），残留声明 ' + left + ' 条');
  }
  if (left > 0) {
    hexo.log.warn('[css-prefix] 仍有 %d 条遗留前缀声明未清理，检查选择器写法', left);
  }
  return css;
});
