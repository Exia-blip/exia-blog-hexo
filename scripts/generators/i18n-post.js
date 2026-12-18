'use strict';

/**
 * post 生成器（接替 Hexo 内置 'post'）。
 *
 * 按语言分组生成：
 * - 每个语言的 post 只在该语言组内计算 prev/next（默认语言的文章不会链到英文版，
 *   反之亦然），乱序/混链的根源就是内置生成器把两种语言混在一个列表里。
 * - post.path 已由 scripts/filters/i18n-post-permalink.js 按 lang 加前缀，
 *   所以这里租路径直接用 post.path。
 * - 默认语言列表只含默认语言文章；英文等其它语言只含对应 lang 的文章。
 */
const { getI18nConfig, langOf } = require('../lib/i18n');

hexo.extend.generator.register('post', function (locals) {
  const cfg = getI18nConfig(this.config);
  const all = locals.posts.sort('-date').toArray();
  const langs = cfg.enabled && cfg.postEnabled ? cfg.languages : [cfg.defaultLang];
  const result = [];

  for (const lang of langs) {
    const posts = cfg.enabled ? all.filter((p) => langOf(p, cfg) === lang) : all.slice();
    const { length } = posts;
    posts.forEach((post, i) => {
      post.prev = i > 0 ? posts[i - 1] : undefined;
      post.next = i < length - 1 ? posts[i + 1] : undefined;

      const { path, layout } = post;
      if (!layout || layout === 'false') {
        result.push({ path, data: post.content });
        return;
      }
      const layouts = ['post', 'page', 'index'];
      if (layout !== 'post') layouts.unshift(layout);
      post.__post = true;
      result.push({ path, layout: layouts, data: post });
    });
  }
  return result;
});
