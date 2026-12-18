'use strict';

/**
 * page 级多语言生成器（第 1 步）
 *
 * 规则：
 * - 默认语言（i18n.languages[0]）不带路径前缀；其他语言统一挂在 `/<lang>/` 下。
 * - `source/<lang>/<slug>/index.md` 已存在的页面由 Hexo 原生生成器输出，不覆盖。
 * - 只有默认语言版本的页面，由本生成器复制到 `/<lang>/<slug>/` 兜底（原文，标题不翻译），
 *   这样语言切换和站内链接不会 404；以后补上 `source/en/<slug>/index.md` 即自动优先。
 * - 只处理 `i18n.pages` 列出的页面（如 about / link / privacy），首页、文章与归档不动。
 */
hexo.extend.generator.register('i18n-page', function (locals) {
  const cfg = hexo.config.i18n || {};
  if (!cfg.enable) return [];
  const languages = Array.isArray(cfg.languages) ? cfg.languages.filter(Boolean) : [];
  if (languages.length < 2) return [];
  const [defaultLang, ...others] = languages;
  if (defaultLang !== hexo.config.language) {
    hexo.log.warn(
      '[i18n] i18n.languages[0]=%s 与 language=%s 不一致，跳过 page 多语言',
      defaultLang,
      hexo.config.language
    );
    return [];
  }
  if (Array.isArray(cfg.type) && !cfg.type.includes('page')) return [];
  const slugs = Array.isArray(cfg.pages) && cfg.pages.length ? cfg.pages.map(String) : null;

  const allPages = locals.pages.toArray();
  const existing = new Set(allPages.map((p) => p.path));
  const prefixRe = new RegExp('^(' + others.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')/');

  const results = [];
  for (const page of allPages) {
    if (!page.layout || page.layout === 'false' || page.layout === 'off') continue;
    if (!page.path || !page.path.endsWith('index.html')) continue;
    if (prefixRe.test(page.path)) continue; // 已经是外语原生页面（source/<lang>/...）

    const slug = String(page.source || '').replace(/\\/g, '/').split('/')[0].replace(/\.md$/, '');
    if (slugs && !slugs.includes(slug)) continue;

    for (const lang of others) {
      const targetPath = `${lang}/${page.path}`;
      if (existing.has(targetPath)) continue; // 有原生译文，交给 Hexo 自己生成

      const layouts = ['page', 'post', 'index'];
      if (page.layout !== 'page') layouts.unshift(page.layout);

      results.push({
        path: targetPath,
        layout: layouts,
        data: {
          ...page,
          lang,
          path: targetPath,
          canonical_path: page.path,
        },
      });
      hexo.log.debug('[i18n] clone page %s -> %s', page.path, targetPath);
    }
  }
  if (results.length) {
    hexo.log.info('[i18n] page 兜底复制 %d 个（%s）', results.length, others.join(', '));
  }
  return results;
});
