'use strict';

/**
 * 多语言 helper（配合 _config.yml 的 i18n 段）
 *
 * 语言范围：
 *   - i18n.pages 列出的静态页（about / link / privacy / categories / tags 等）
 *   - post：以 abbrlink 关联同一篇文章的不同语言版本（lang: en）
 *   - 列表页：首页、归档、分类归档、标签归档（由 scripts/generators/i18n-*.js 生成）
 *
 * i18n_alternates() -> [{ lang, url, current }]   供 head 输出 hreflang
 * i18n_switch()     -> { lang, url, label, title } | null  顶栏切换按钮
 *
 * 只在「另一边确实有对应页面」时给出切换入口，避免跳 404。
 */
const {
  getI18nConfig,
  langOf,
  isOtherLang,
  prefixOf,
  toArray,
  postsOfLang,
  labelOf,
  localizePath,
  taxonomyLabel,
  localizeMenu,
  localizeNavMenu,
} = require('../lib/i18n');

function currentLangOf(ctx, cfg) {
  const p = (ctx && ctx.page) || {};
  if (p.lang && cfg.languages.includes(String(p.lang))) return String(p.lang);
  const route = String(p.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const first = route.split('/')[0];
  return cfg.others.includes(first) ? first : cfg.defaultLang;
}

function routeOf(page) {
  return String((page && page.path) || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function stripLang(route, lang, cfg) {
  if (isOtherLang(lang, cfg) && (route === lang || route.startsWith(lang + '/'))) {
    return route.slice(lang.length + 1);
  }
  return route;
}

function cleanCanonical(route) {
  let r = String(route || '').replace(/^\/+/, '');
  r = r.replace(/index\.html$/, '');
  if (r && !r.endsWith('/')) r += '/';
  return r;
}

function postHasCategory(post, name) {
  return toArray(post && post.categories).some((c) => (c && (c.name || c)) === name);
}

function postHasTag(post, name) {
  return toArray(post && post.tags).some((t) => (t && (t.name || t)) === name);
}

function postDateMatch(post, year, month, day) {
  const d = post && post.date;
  if (!d) return false;
  const y = d.year();
  const m = d.month() + 1;
  const dd = d.date();
  if (year != null && y !== Number(year)) return false;
  if (month != null && m !== Number(month)) return false;
  if (day != null && dd !== Number(day)) return false;
  return true;
}

function buildAlternates(ctx, cfg) {
  if (!cfg.enabled) return [];
  const page = (ctx && ctx.page) || {};
  const lang = currentLangOf(ctx, cfg);
  const urlFor = typeof ctx.url_for === 'function' ? ctx.url_for.bind(ctx) : (p) => p;
  const allPosts = toArray(ctx.site && ctx.site.posts);
  const langsWithPosts = new Set();
  const postCount = new Map();
  for (const p of allPosts) {
    const l = langOf(p, cfg);
    postCount.set(l, (postCount.get(l) || 0) + 1);
  }
  for (const [l, n] of postCount) if (n > 0) langsWithPosts.add(l);

  // 分页第 2 页起不做语言对应（页面内容不是一一对应）
  if (page.current && Number(page.current) > 1) return [];

  const rows = (pairs) =>
    pairs
      .filter((x) => x)
      .map((x) => ({ lang: x.lang, url: urlFor(x.urlPath), current: x.lang === lang }));

  // 1) 文章页：同 abbrlink 的其他语言版本
  if (page.__post || /(?:^|\/)posts\/[^/]+\/?$/.test(routeOf(page))) {
    const abbr = page.abbrlink;
    if (!abbr) return [];
    const byLang = new Map();
    for (const p of allPosts) {
      if (!p || !p.abbrlink || String(p.abbrlink) !== String(abbr)) continue;
      const l = langOf(p, cfg);
      if (!byLang.has(l)) byLang.set(l, p);
    }
    const pairs = [];
    for (const l of cfg.languages) {
      const p = byLang.get(l);
      if (!p) continue;
      const r = String(p.path || '').replace(/^\/+/, '');
      if (!r) continue;
      pairs.push({ lang: l, urlPath: '/' + r });
    }
    return pairs.length > 1 ? rows(pairs) : [];
  }

  // 2) 首页 / 分页首页
  if (page.__index || /^(?:[^/]+\/)?(?:page\/\d+\/)?index\.html$/.test(routeOf(page))) {
    const pairs = [];
    for (const l of cfg.languages) {
      if (!langsWithPosts.has(l) && !(l === cfg.defaultLang && postCount.get(l))) continue;
      pairs.push({ lang: l, urlPath: l === cfg.defaultLang ? '/' : `/${l}/` });
    }
    return pairs.length > 1 ? rows(pairs) : [];
  }

  // 3) 归档页（archives/、archives/YYYY/、archives/YYYY/MM/ ...）
  if (page.archive) {
    const canonical = stripLang(routeOf(page), lang, cfg);
    const m = canonical.match(/^archives\/(?:(\d{4})\/)?(?:(\d{2})\/)?(?:(\d{2})\/)?/);
    const year = page.year != null ? page.year : m && m[1];
    const month = page.month != null ? page.month : m && m[2];
    const day = page.day != null ? page.day : m && m[3];
    const pairs = [];
    for (const l of cfg.languages) {
      if (!langsWithPosts.has(l)) continue;
      const ok = allPosts.some((p) => langOf(p, cfg) === l && postDateMatch(p, year, month, day));
      if (!ok) continue;
      pairs.push({ lang: l, urlPath: '/' + (prefixOf(l, cfg) + cleanCanonical(canonical)) });
    }
    return pairs.length > 1 ? rows(pairs) : [];
  }

  // 4) 分类归档页
  if (page.category) {
    const canonical = stripLang(routeOf(page), lang, cfg);
    const catName = page.category;
    const pairs = [];
    for (const l of cfg.languages) {
      const ok = allPosts.some((p) => langOf(p, cfg) === l && postHasCategory(p, catName));
      if (!ok) continue;
      pairs.push({ lang: l, urlPath: '/' + (prefixOf(l, cfg) + cleanCanonical(canonical)) });
    }
    return pairs.length > 1 ? rows(pairs) : [];
  }

  // 5) 标签归档页
  if (page.tag) {
    const canonical = stripLang(routeOf(page), lang, cfg);
    const tagName = page.tag;
    const pairs = [];
    for (const l of cfg.languages) {
      const ok = allPosts.some((p) => langOf(p, cfg) === l && postHasTag(p, tagName));
      if (!ok) continue;
      pairs.push({ lang: l, urlPath: '/' + (prefixOf(l, cfg) + cleanCanonical(canonical)) });
    }
    return pairs.length > 1 ? rows(pairs) : [];
  }

  // 6) 静态页：i18n.pages 中的页面（原生或克隆译文都一定存在）
  const route = routeOf(page);
  const canonical = stripLang(route, lang, cfg);
  const slug = canonical.split('/')[0];
  if (slug && cfg.pages.includes(slug)) {
    const canonicalUrl = cleanCanonical(canonical);
    const pairs = cfg.languages.map((l) => ({
      lang: l,
      urlPath: '/' + (prefixOf(l, cfg) + canonicalUrl),
    }));
    return pairs.length > 1 ? rows(pairs) : [];
  }

  return [];
}

hexo.extend.helper.register('i18n_alternates', function () {
  return buildAlternates(this, getI18nConfig(this.config));
});

hexo.extend.helper.register('i18n_switch', function () {
  const cfg = getI18nConfig(this.config);
  const alts = buildAlternates(this, cfg);
  if (alts.length < 2) return null;
  const target = alts.find((a) => !a.current);
  if (!target) return null;
  const label = labelOf(target.lang, cfg);
  return { lang: target.lang, url: target.url, label, title: label };
});

// ---- 路径 / 菜单 / 分类名 ----

hexo.extend.helper.register('i18n_path', function (p) {
  const cfg = getI18nConfig(this.config);
  return localizePath(p, currentLangOf(this, cfg), cfg);
});

hexo.extend.helper.register('i18n_url', function (p) {
  const cfg = getI18nConfig(this.config);
  const local = localizePath(p, currentLangOf(this, cfg), cfg);
  return this.url_for(local);
});

hexo.extend.helper.register('i18n_home_url', function () {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  return this.url_for(lang === cfg.defaultLang ? '/' : `/${lang}/`);
});

hexo.extend.helper.register('i18n_theme_menu', function () {
  const cfg = getI18nConfig(this.config);
  return localizeMenu(this.theme && this.theme.menu, currentLangOf(this, cfg), cfg);
});

hexo.extend.helper.register('i18n_nav_menu', function () {
  const cfg = getI18nConfig(this.config);
  const menu = this.theme && this.theme.nav && this.theme.nav.menu;
  return localizeNavMenu(menu, currentLangOf(this, cfg), cfg);
});

hexo.extend.helper.register('i18n_taxonomy_name', function (name) {
  const cfg = getI18nConfig(this.config);
  return taxonomyLabel(name, currentLangOf(this, cfg), cfg);
});

// ---- 站点文案 / 内联小翻译 / 搜索路径 ----

/** 两段式内联文案：默认语言取中文，其它语言取英文（模板里零散硬编码用） */
hexo.extend.helper.register('i18n_t', function (zh, en) {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  if (lang === cfg.defaultLang) return zh;
  return en !== undefined ? en : zh;
});

hexo.extend.helper.register('i18n_site_title', function () {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const titles = cfg.raw.titles || {};
  if (titles[lang]) return String(titles[lang]);
  return this.config.title;
});

hexo.extend.helper.register('i18n_site_subtitle', function () {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const subs = cfg.raw.subtitles || {};
  if (subs[lang]) return String(subs[lang]);
  return this.config.subtitle;
});

/** 当前语言的搜索索引地址：默认 /search.xml，其它 /<lang>/search.xml */
hexo.extend.helper.register('i18n_site_description', function () {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const descs = cfg.raw.descriptions || {};
  if (descs[lang]) return String(descs[lang]);
  return this.config.description;
});

/** 配置文本（主题 _config 里的文案）按 i18n.text[lang] 查表；查不到原样返回 */
hexo.extend.helper.register('i18n_text', function (s) {
  if (s == null) return s;
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const dict = (cfg.raw.text || {})[lang];
  if (dict && Object.prototype.hasOwnProperty.call(dict, s)) return String(dict[s]);
  return s;
});

/** 数据源按语言取：其它语言优先 site.data.<name>_en，缺失则回落到默认语言 */
/** 递归英译对象/数组里的字符串（按 i18n.text[lang] 查表），用于 GLOBAL_CONFIG 注入 */
hexo.extend.helper.register('i18n_obj', function (value) {
  const self = this;
  if (typeof value === 'string') return self.i18n_text(value);
  if (Array.isArray(value)) return value.map(v => self.i18n_obj(v));
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value).forEach(k => { out[k] = self.i18n_obj(value[k]); });
    return out;
  }
  return value;
});

hexo.extend.helper.register('i18n_data', function (name, lang) {
  const cfg = getI18nConfig(this.config);
  const current = lang || currentLangOf(this, cfg);
  const data = (this.site && this.site.data) || {};
  if (isOtherLang(current, cfg)) {
    const localized = data[String(name) + '_' + current];
    if (localized) return localized;
  }
  return data[name];
});

hexo.extend.helper.register('i18n_keywords', function () {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const kws = cfg.raw.keywords || {};
  if (kws[lang]) return Array.isArray(kws[lang]) ? kws[lang].join(',') : String(kws[lang]);
  return Array.isArray(this.config.keywords) ? this.config.keywords.join(',') : ([]).join(',') || this.config.keywords;
});

hexo.extend.helper.register('i18n_search_path', function () {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const raw = String((this.config.root || '/') + ((this.config.search && this.config.search.path) || 'search.xml'));
  return this.url_for(localizePath(raw, lang, cfg));
});

hexo.extend.helper.register('i18n_lang', function () {
  const cfg = getI18nConfig(this.config);
  return currentLangOf(this, cfg);
});

hexo.extend.helper.register('i18n_page_suffix', function () {
  const { page, config } = this;
  if (!(page && page.total > 1 && page.current > 1)) return '';
  const lang = (page.lang || config.language);
  if (lang && lang !== config.language) return ` · Page ${page.current} / ${page.total}`;
  return ` · 第 ${page.current} / ${page.total} 页`;
});

// ---- 按语言统计 / 列表（侧栏、标签云、分类条、相关文章） ----

function langPosts(ctx, cfg, lang) {
  const all = toArray(ctx.site && ctx.site.posts);
  return cfg.enabled ? postsOfLang(all, lang, cfg) : all;
}

hexo.extend.helper.register('i18n_posts', function (limit, sort) {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const key = sort === 'updated' ? 'updated' : 'date';
  const arr = langPosts(this, cfg, lang).slice();
  arr.sort((a, b) => {
    const av = a && a[key] ? a[key].valueOf() : 0;
    const bv = b && b[key] ? b[key].valueOf() : 0;
    return bv - av;
  });
  return limit && Number(limit) > 0 ? arr.slice(0, Number(limit)) : arr;
});

hexo.extend.helper.register('i18n_count', function (kind) {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const posts = langPosts(this, cfg, lang);
  if (kind === 'posts') return posts.length;
  if (kind === 'tags') {
    const names = new Set();
    for (const p of posts) for (const t of toArray(p.tags)) names.add(t && (t.name || t));
    return names.size;
  }
  if (kind === 'categories') {
    const names = new Set();
    for (const p of posts) for (const c of toArray(p.categories)) names.add(c && (c.name || c));
    return names.size;
  }
  return 0;
});

function countByTaxonomy(posts, field) {
  const counts = new Map();
  for (const p of posts) {
    const seen = new Set();
    for (const item of toArray(p[field])) {
      const name = item && (item.name || item);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return counts;
}

hexo.extend.helper.register('i18n_tag_items', function () {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const posts = langPosts(this, cfg, lang);
  const counts = countByTaxonomy(posts, 'tags');
  const prefix = isOtherLang(lang, cfg) ? lang + '/' : '';
  return toArray(this.site && this.site.tags)
    .map((tag) => {
      const n = counts.get(tag.name) || 0;
      if (!n) return null;
      return {
        name: taxonomyLabel(tag.name, lang, cfg),
        rawName: tag.name,
        path: prefix + String(tag.path || '').replace(/^\/+/, ''),
        length: n,
      };
    })
    .filter(Boolean);
});

hexo.extend.helper.register('i18n_category_items', function () {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const posts = langPosts(this, cfg, lang);
  const counts = countByTaxonomy(posts, 'categories');
  const prefix = isOtherLang(lang, cfg) ? lang + '/' : '';
  return toArray(this.site && this.site.categories)
    .map((cat) => {
      const n = counts.get(cat.name) || 0;
      if (!n) return null;
      return {
        name: taxonomyLabel(cat.name, lang, cfg),
        rawName: cat.name,
        path: prefix + String(cat.path || '').replace(/^\/+/, ''),
        length: n,
      };
    })
    .filter(Boolean);
});

/**
 * 按当前语言渲染的标签云（替代 theme cloudTags：源是 site.tags 全量，不分语言）。
 * 参数：{ minfontsize, maxfontsize, limit, unit, color, highlightTags }
 */
hexo.extend.helper.register('i18n_tag_cloud', function (options = {}) {
  const cfg = getI18nConfig(this.config);
  const lang = currentLangOf(this, cfg);
  const posts = langPosts(this, cfg, lang);
  const counts = countByTaxonomy(posts, 'tags');
  const prefix = isOtherLang(lang, cfg) ? lang + '/' : '';
  let items = toArray(this.site && this.site.tags)
    .filter((tag) => (counts.get(tag.name) || 0) > 0)
    .map((tag) => ({
      name: taxonomyLabel(tag.name, lang, cfg),
      path: prefix + String(tag.path || '').replace(/^\/+/, ''),
      length: counts.get(tag.name) || 0,
    }));

  const minfontsize = options.minfontsize;
  const maxfontsize = options.maxfontsize;
  const limit = options.limit;
  const unit = options.unit || 'px';
  const colorful = options.color || false;
  const highlightTags = options.highlightTags || [];

  if (limit > 0) items = items.slice(0, Number(limit));

  const sizes = [];
  items
    .slice()
    .sort((a, b) => a.length - b.length)
    .forEach((tag) => {
      if (sizes.includes(tag.length)) return;
      sizes.push(tag.length);
    });
  const span = sizes.length - 1;
  let result = '';
  items
    .slice()
    .sort((a, b) => String(a.name).localeCompare(String(b.name), lang === cfg.defaultLang ? 'zh-CN' : 'en'))
    .forEach((tag) => {
      const ratio = span ? sizes.indexOf(tag.length) / span : 0;
      const size = minfontsize + (maxfontsize - minfontsize) * ratio;
      let style = `font-size: ${parseFloat(size.toFixed(2))}${unit};`;
      if (colorful) {
        const color =
          'rgb(' +
          Math.floor(Math.random() * 201) +
          ', ' +
          Math.floor(Math.random() * 201) +
          ', ' +
          Math.floor(Math.random() * 201) +
          ')';
        style += ` color: ${color};`;
      }
      if (highlightTags.some((h) => h === tag.name)) {
        style += ` font-weight: 500; color: var(--anzhiyu-lighttext)`;
      }
      result += `<a href="${this.url_for(tag.path)}" style="${style}">${tag.name}<sup>${tag.length}</sup></a>`;
    });
  return result;
});
