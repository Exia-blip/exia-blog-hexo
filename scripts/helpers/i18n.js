'use strict';

/**
 * 多语言 page 的链接 helper（配合 _config.yml 的 i18n 段）
 *
 * i18n_alternates() -> [{ lang, url, current }] | []
 * i18n_switch()     -> { lang, url, label, title } | null   （顶栏切换按钮用）
 *
 * 只对 i18n.pages 列出的页面生效；首页、文章、归档返回空，避免生成不存在的链接。
 */
function i18nState(ctx) {
  const cfg = (ctx.config && ctx.config.i18n) || {};
  const languages = Array.isArray(cfg.languages) ? cfg.languages.filter(Boolean) : [];
  if (!cfg.enable || languages.length < 2) return null;
  const [defaultLang, ...others] = languages;
  const pages = Array.isArray(cfg.pages) ? cfg.pages.map(String) : [];
  const page = ctx.page || {};
  const rawPath = String(page.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rawPath.endsWith('index.html')) return null;

  let currentLang = defaultLang;
  let canonical = rawPath;
  for (const lang of others) {
    if (rawPath === lang + '/' || rawPath.startsWith(lang + '/')) {
      currentLang = lang;
      canonical = rawPath.slice(lang.length + 1);
      break;
    }
  }

  const slug = canonical.split('/')[0];
  if (pages.length && !pages.includes(slug)) return null;

  const urlFor = typeof ctx.url_for === 'function' ? ctx.url_for.bind(ctx) : (p) => p;
  const alternates = languages.map((lang) => {
    const prefixed = (lang === defaultLang ? '' : lang + '/') + canonical;
    return {
      lang,
      url: urlFor('/' + prefixed.replace(/index\.html$/, '')),
      current: lang === currentLang,
    };
  });
  const labels = cfg.labels || {};
  const labelOf = (lang) => labels[lang] || (lang === 'zh-CN' ? '中文' : lang.toUpperCase());
  return { languages, currentLang, alternates, labelOf };
}

hexo.extend.helper.register('i18n_alternates', function () {
  const state = i18nState(this);
  return state ? state.alternates : [];
});

hexo.extend.helper.register('i18n_switch', function () {
  const state = i18nState(this);
  if (!state) return null;
  const target = state.alternates.find((a) => !a.current);
  if (!target) return null;
  const label = state.labelOf(target.lang);
  return { lang: target.lang, url: target.url, label, title: label };
});
