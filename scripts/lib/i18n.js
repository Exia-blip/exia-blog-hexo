'use strict';

/**
 * 多语言公共工具（纯函数，不依赖 Hexo 运行上下文）。
 *
 * 约定（_config.yml 的 i18n 段）：
 *   languages[0] 为默认语言（URL 不带前缀，对应 config.language）
 *   其余语言的所有内容挂在 /<lang>/ 下
 *
 * 内容的语言归属：
 *   page：source/<lang>/... 原生产生，或由 i18n-page 从默认语言克隆
 *   post：front-matter 里 lang: <lang> 标识；必须与默认语言版本共用同一 abbrlink，
 *         默认语言版本不写 lang（或写默认语言本身）
 */

function getI18nConfig(config) {
  const raw = (config && config.i18n) || {};
  const languages = Array.isArray(raw.languages) ? raw.languages.filter(Boolean).map(String) : [];
  const configLang = (config && config.language) || languages[0] || 'zh-CN';
  const types = Array.isArray(raw.type) ? raw.type.map(String) : ['page'];
  const enabledBase = Boolean(raw.enable) && languages.length >= 2 && languages[0] === configLang;
  const cfg = {
    raw,
    languages: languages.length >= 2 ? languages : [configLang],
    defaultLang: configLang,
    others: enabledBase ? languages.slice(1) : [],
    enabled: enabledBase,
    pages: Array.isArray(raw.pages) ? raw.pages.map(String) : [],
    pageEnabled: enabledBase && types.includes('page'),
    postEnabled: enabledBase && types.includes('post'),
    labels: raw.labels || {},
    menuDict: raw.menu || {},
    taxonomy: raw.taxonomy || {},
  };
  return cfg;
}

/** 内容对象（post/page）所属语言；未知/缺省归默认语言 */
function langOf(item, cfg) {
  const raw = item && item.lang;
  if (!raw) return cfg.defaultLang;
  const l = String(raw);
  if (cfg.others.includes(l)) return l;
  return cfg.defaultLang;
}

function isOtherLang(lang, cfg) {
  return Boolean(cfg && cfg.enabled && cfg.others.includes(lang));
}

function prefixOf(lang, cfg) {
  return isOtherLang(lang, cfg) ? lang + '/' : '';
}

/** 把 Query / 数组 / {data:[]} 统一成普通数组（浅拷贝） */
function toArray(source) {
  if (!source) return [];
  if (Array.isArray(source)) return source.slice();
  if (typeof source.toArray === 'function') return source.toArray();
  if (Array.isArray(source.data)) return source.data.slice();
  return [];
}

/** 同一篇文章的中英稿共用 abbrlink；取不到就用 slug 兜底 */
function postKey(p) {
  if (!p) return '';
  return String(p.abbrlink || p.slug || p._id || '');
}

/**
 * 某语言站点要展示的文章集合。
 * - 默认语言：全部默认语言文章
 * - 其它语言：该语言译稿 + 没有译稿的默认语言原稿（回落，避免未翻译时英文站空白）
 *   有译稿的原稿不重复列出（同 abbrlink 取译稿）
 */
function postsOfLang(posts, lang, cfg) {
  const arr = toArray(posts);
  if (!cfg || !lang || lang === cfg.defaultLang) {
    return arr.filter((p) => !cfg || langOf(p, cfg) === lang || !lang);
  }
  const mine = arr.filter((p) => langOf(p, cfg) === lang);
  const have = new Set(mine.map(postKey));
  const fallback = arr.filter((p) => {
    if (langOf(p, cfg) !== cfg.defaultLang) return false;
    const key = postKey(p);
    return !key || !have.has(key);
  });
  return fallback.concat(mine);
}

function labelOf(lang, cfg) {
  const labels = cfg.labels || {};
  if (labels[lang]) return String(labels[lang]);
  if (lang === cfg.defaultLang) return '中文';
  return String(lang).toUpperCase();
}

/**
 * 站内内容路径的语言化：
 * - 默认语言原样返回
 * - 其它语言只给「有对应译文的路径段」加前缀：
 *   archives / categories / tags / posts 以及 i18n.pages 列出的 page
 * - i18n.pages 列出的页面（含 essay / music / equipment / fcircle / album 等）都加前缀
 * - 外部链接、javascript:、锚点原样返回
 * 返回的是以 / 开头的站内路径（交给 url_for 再做编码/加 root）。
 */
const LOCALIZED_SECTIONS = ['archives', 'categories', 'tags'];

function localizePath(p, lang, cfg) {
  if (typeof p !== 'string' || !p) return p;
  if (!isOtherLang(lang, cfg)) return p;
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(p) || /^(?:javascript|mailto|tel):/i.test(p) || p.startsWith('#')) return p;
  const clean = p.replace(/^\/+/, '');
  if (!clean) return '/' + lang + '/';
  const first = clean.split(/[/?#]/)[0];
  if (first === lang) return '/' + clean;
  // search.xml 每种语言一份（i18n-search.js 生成），直接挂在 /<lang>/search.xml
  if (first === 'search.xml') return '/' + lang + '/' + clean;
  const localizable = new Set([...(cfg.pages || []), ...LOCALIZED_SECTIONS]);
  if (!localizable.has(first)) return p;
  return '/' + lang + '/' + clean;
}

function taxonomyLabel(name, lang, cfg) {
  if (!name) return name;
  const dict = cfg.taxonomy && cfg.taxonomy[lang];
  if (dict && typeof dict === 'object' && Object.prototype.hasOwnProperty.call(dict, name)) {
    return String(dict[name]);
  }
  return String(name);
}

function translateMenuLabel(label, lang, cfg) {
  if (!label) return label;
  const dict = cfg.menuDict && cfg.menuDict[lang];
  if (dict && typeof dict === 'object' && Object.prototype.hasOwnProperty.call(dict, label)) {
    return String(dict[label]);
  }
  return label;
}

/** 形如 "/archives/ || icon-class" 的菜单链接值：只改 URL 部分，其余原样 */
function localizeMenuLink(value, lang, cfg) {
  if (typeof value !== 'string') return value;
  const parts = value.split('||');
  const rawUrl = parts[0].trim();
  parts[0] = localizePath(rawUrl, lang, cfg);
  return parts.join('||');
}

/** theme.menu（对象，键是文案）→ 当前语言的菜单对象（键翻译、链接加语言前缀） */
function localizeMenu(menu, lang, cfg) {
  if (!isOtherLang(lang, cfg) || !menu || typeof menu !== 'object') return menu;
  const out = {};
  for (const rawKey of Object.keys(menu)) {
    const parts = rawKey.split('||');
    const name = parts[0].trim();
    const translated = translateMenuLabel(name, lang, cfg);
    const key = translated + (parts.length > 1 ? '||' + parts.slice(1).join('||') : '');
    const val = menu[rawKey];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      out[key] = localizeMenu(val, lang, cfg);
    } else {
      out[key] = localizeMenuLink(val, lang, cfg);
    }
  }
  return out;
}

/** theme.nav.menu（数组 [{title,item:[{name,link,icon}]}]）→ 当前语言的菜单 */
function localizeNavMenu(groups, lang, cfg) {
  if (!isOtherLang(lang, cfg) || !Array.isArray(groups)) return groups;
  return groups.map((g) => ({
    ...g,
    title: translateMenuLabel(g.title, lang, cfg),
    item: Array.isArray(g.item)
      ? g.item.map((it) => ({
          ...it,
          name: translateMenuLabel(it.name, lang, cfg),
          link: localizePath(it.link, lang, cfg),
        }))
      : g.item,
  }));
}

module.exports = {
  getI18nConfig,
  langOf,
  isOtherLang,
  prefixOf,
  toArray,
  postsOfLang,
  labelOf,
  localizePath,
  taxonomyLabel,
  translateMenuLabel,
  localizeMenuLink,
  localizeMenu,
  localizeNavMenu,
};
