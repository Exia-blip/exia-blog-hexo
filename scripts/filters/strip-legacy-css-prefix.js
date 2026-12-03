/* global hexo */

'use strict';

/**
 * 去掉 stylus 的 nib 插件给每条声明强行追加的 -moz- / -ms- / -o- 前缀。
 *
 * 背景：hexo-renderer-stylus 固定 `['nib'].concat(config.plugins)`，nib 关不掉，
 * 它会把 opacity / transform / transition / box-shadow / flexbox 全展开成四家前缀。
 * 主题的 `css_prefix` 配置项在构建期没有任何代码读取（只出现在
 * themes/anzhiyu/scripts/events/merge_config.js 的默认值表里），是个死开关。
 *
 * 这三类前缀只对 Firefox < 16、IE <= 10、Opera <= 12 有效，现代浏览器全部忽略，
 * 属于纯下载体积。实测 index.css 613KB 中约 130KB 是它们。
 *
 * -webkit- 一律保留：-webkit-line-clamp / -webkit-box-orient / -webkit-backdrop-filter
 * 至今仍是生效必需的，删掉会真的坏样式。
 */

// 一条遗留前缀声明：前面必须是 `;` 或 `{`（或串首），连尾部分号一起吃掉。
// nib 会在 normalize 片段里写成 `; /* KHTML */ -moz-user-drag: none;`，
// 所以锚点与属性名之间允许夹空白和注释。
// 值里可能带引号和括号（-ms-filter:"progid:DXImageTransform...Alpha(Opacity=80)"），
// 所以字符类只排除 ; { } 三个。
const LEGACY_DECL = /([;{]|^)(?:\s|\/\*[^*]*\*\/)*\s*-(?:moz|ms|o)-[a-zA-Z-]+:[^;{}]*;?/g;

// 整块删除 @-moz-keyframes / @-o-keyframes，需按花括号配对切，不能只删 at-rule
function stripKeyframes(css, prefix) {
  const marker = '@' + prefix + '-keyframes';
  let out = '';
  let i = 0;
  for (;;) {
    const idx = css.indexOf(marker, i);
    if (idx === -1) return out + css.slice(i);
    out += css.slice(i, idx);
    const open = css.indexOf('{', idx);
    if (open === -1) return out + css.slice(idx);
    let depth = 0;
    let k = open;
    let done = false;
    for (; k < css.length; k++) {
      if (css[k] === '{') depth++;
      else if (css[k] === '}') {
        depth--;
        if (depth === 0) { k++; done = true; break; }
      }
    }
    if (!done) return out;
    i = k;
  }
}

function stripLegacyDecls(css) {
  let prev;
  // 相邻两条遗留声明时，前一条会把 `{` 一并吃掉，后一条这一轮就找不到锚点，
  // 因此循环到不再变化为止（实测两轮收敛）。
  do {
    prev = css;
    css = css.replace(LEGACY_DECL, '$1');
  } while (css !== prev);
  return css;
}

hexo.extend.filter.register('after_render:css', function (str) {
  if (typeof str !== 'string' || str.length < 1024) return str;

  const before = Buffer.byteLength(str);
  let css = stripKeyframes(str, '-moz');
  css = stripKeyframes(css, '-o');
  css = stripLegacyDecls(css);
  const after = Buffer.byteLength(css);

  const left = (css.match(/-(?:moz|ms|o)-[a-zA-Z-]+\s*:/g) || []).length;
  if (before !== after) {
    // hexo-log 不走 util.format 的浮点占位符，拼好字符串再输出
    const pct = (((before - after) / before) * 100).toFixed(1);
    hexo.log.info('[css-prefix] ' + before + ' -> ' + after + ' 字节（-' + pct + '%），残留声明 ' + left + ' 条');
  }
  if (left > 0) {
    hexo.log.warn('[css-prefix] 仍有 %d 条遗留前缀声明未清理，检查选择器写法', left);
  }
  return css;
});
