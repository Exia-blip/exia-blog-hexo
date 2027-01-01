/* global hexo */

'use strict';

/**
 * 把主题 CSS 编译产物 index.css 按「原子段」拆开，再按页面角色按需装配。
 *
 * 背景：安知鱼的 themes/anzhiyu/source/css/index.styl 一次编译了全部 100+ 个
 * stylus/css 文件，产物 485KB（br 后 56KB），首页/文章页都付全站所有功能页的样式，
 * 其中 room.css 58KB、about.styl 编译后数十 KB、_tags/* 45KB 在多数页面根本用不到。
 *
 * 做法：
 * 1. before_generate 包装 styl renderer，给 index.styl 的每个 @import 注入保留型注释标记；
 *    把 _page 与 _extra 下的通配导入展开为逐文件 import，得到精确到源文件的段。
 * 2. after_render:css 按标记把一次编译的完整 CSS 切成原子段，
 *    只把「全站核心（normalize → _layout）」作为 index.css 返回给 Hexo 写盘。
 * 3. exit 按段所属的桶写出 page-common / page-<role> / index-tail / extra-<role>，
 *    并在 HTML 的 <!--CSS_CHUNKS--> 占位处按原级联顺序插入当前页需要的 <link>（自带 ?v=）。
 *    同时生成 /js/css-chunks.js，pjax:complete 时补载目标角色缺失的分块。
 *
 * 配置与 DOM 驱动的剔除与延迟加载：
 * - 主题里关闭的功能（nav.clock → clock/clock + fix/clock，
 *   comment_barrage_config.enable → commentBarrage/commentBarrage，
 *   aside.card_weixin.enable → aside_weixin，greetingBox.enable → greeting_box）
 *   直接不进任何分块。
 * - greeting_box（欢迎语，仅在中文首页渲染）并入 extra-home，只在首页加载。
 * - aside_weixin / single_card 按构建产物里的 DOM 标记按需装配：
 *   页面有 #card-wechat / #single_top 才引对应分块，没有页面用就不落盘。
 * - centerConsole.enable 时把 console/console（22.9KB）单独写成 lazy-console.css，
 *   首屏不引用，点击中控台入口或按 Shift+A 时才由 css-chunks.js 按需加载。
 *
 * 关键约束：
 * - 只切一次编译的产物，绝不二次编译，避免 Stylus @extend / hexo-config 条件产生偏差。
 * - HTML 中 <link> 的先后顺序与原 index.css 内部的段顺序一致，保持层叠语义。
 * - exit 钩子以 a- 开头，先于 asset-version.js；自带 ?v= 后 asset-version 会跳过已带 query 的引用。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stripLegacyCss } = require('../lib/strip-legacy-css');
const { rebuildSwPrecache } = require('../lib/sw-manifest');

const MARK_RE = /\/\*@@CSS_SPLIT:([a-zA-Z0-9_./-]+)@@\*\//g;
const PLACEHOLDER = '<!--CSS_CHUNKS-->';
const MAIN_CSS_RE = /(<link\s+rel="stylesheet"\s+href=")(\/css\/index\.css)(?:\?v=[0-9a-f]+)?(")/g;
// css-chunks.js 由本钩子在 exit 时写出，不能依赖 asset-version 的执行顺序（Linux 下目录遍历顺序可能相反），
// 这里在装配 HTML 时直接补上内容哈希，已带 query 也统一覆盖成最新哈希。
const CLIENT_JS_RE = /(<script[^>]*\ssrc=")(\/js\/css-chunks\.js)(?:\?v=[0-9a-f]+)?(")/g;

// _page/<name>.styl -> 桶
const PAGE_ROLE = {
  common: 'common',
  homepage: 'home',
  about: 'about',
  flink: 'link',
  music: 'music',
  equipment: 'equipment',
  archives: 'archive',
  categories: 'archive',
  tags: 'archive',
  tag_page: 'archive',
  '404': '404',
  reward: 'reward',
};

// _extra/<rel>（不含 .css）-> 桶；未列出的归 index-tail（全站通用）
const EXTRA_ROLE = {
  'album/album': 'album',
  'album/album_detail': 'album-detail',
  'aside_weixin/aside_weixin': 'aside-weixin',
  'categoryBar/categoryBar': 'home',
  'console/console': 'lazy-console',
  'essay_page/essay_page': 'essay',
  'essay_page/home_essay_bar': 'home',
  'fix/fcircle_page': 'fcircle',
  'friends/friends': 'fcircle',
  'greeting_box/greeting_box': 'home',
  'home_top/categorygroup': 'home',
  'home_top/home_top': 'home',
  'home_top/home_top_post_group': 'home',
  'home_top/random-banner': 'home',
  'home_top/swiperstyle': 'home',
  'home_top/top_group_banner': 'home',
  'reward/about-reward': 'about',
  'single_card/single_card': 'single-card',
  'tag/link': 'link',
};

// 只在页面实际渲染了对应 DOM 时才加载的分块（按构建产物里的标记判定）。
// aside_weixin 还受 card_weixin 开关约束（关闭时整段不进产物），
// single_card 只在页面 front-matter 设了 top_single 时才会出现 #single_top。
const CONDITIONAL_CHUNKS = [
  { chunk: 'extra-aside-weixin', marker: 'id="card-wechat"', id: 'card-wechat' },
  { chunk: 'extra-single-card', marker: 'id="single_top"', id: 'single_top' },
];

// 按主题配置决定哪些功能样式根本不该进产物。
// hexo.theme.config 在 generate 阶段才加载完毕，exit 时可能已不可靠，
// 因此在 after_render:css 先缓存开关快照，exit 复用这份快照。
// 若将来重新启用 clock 或留言弹幕，改 _config.anzhiyu.yml 后这里会自动放行。
function readFeatureFlags() {
  const cfg = (hexo.theme && hexo.theme.config) || {};
  return {
    clock: !!(cfg.nav && cfg.nav.clock),
    barrage: !!(cfg.comment_barrage_config && cfg.comment_barrage_config.enable),
    console: !!(cfg.centerConsole && cfg.centerConsole.enable),
    cardWeixin: !!(cfg.aside && cfg.aside.card_weixin && cfg.aside.card_weixin.enable),
    greeting: !!(cfg.greetingBox && cfg.greetingBox.enable),
  };
}

function disabledExtras(flags) {
  const skip = new Set();
  if (!flags.clock) {
    skip.add('extra/clock/clock');
    skip.add('extra/fix/clock');
  }
  if (!flags.barrage) skip.add('extra/commentBarrage/commentBarrage');
  if (!flags.console) skip.add('extra/console/console');
  if (!flags.cardWeixin) skip.add('extra/aside_weixin/aside_weixin');
  if (!flags.greeting) skip.add('extra/greeting_box/greeting_box');
  return skip;
}

// import 目标 -> 标记名；null 表示不打标记（跟随下一段）
function keyForImport(target) {
  if (target === '_global/*') return 'global';
  if (target === '_highlight/highlight') return 'highlight';
  if (target === '_layout/*') return 'layout';
  if (target === '_tags/*') return 'tags';
  if (target === '_mode/*') return 'mode';
  if (target === '_third-party/*') return 'third';
  if (target.startsWith('_search/')) return 'search';
  return null;
}

function listFiles(dir, ext, base = '') {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...listFiles(path.join(dir, e.name), ext, rel));
    else if (e.name.endsWith(ext)) out.push(rel);
  }
  return out;
}

function injectMarkers(text, themeCssDir) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const m = line.match(/^(\s*)@import\s+['"]([^'"]+)['"]/);
    if (!m) {
      out.push(line);
      continue;
    }
    const [, indent, target] = m;
    if (target === '_page/*') {
      for (const name of listFiles(path.join(themeCssDir, '_page'), '.styl')) {
        out.push(`${indent}/*!@@CSS_SPLIT:page/${name.replace(/\.styl$/, '')}@@*/`);
        out.push(`${indent}@import '_page/${name}'`);
      }
    } else if (target === '_extra/**/*.css') {
      for (const rel of listFiles(path.join(themeCssDir, '_extra'), '.css')) {
        out.push(`${indent}/*!@@CSS_SPLIT:extra/${rel.replace(/\.css$/, '')}@@*/`);
        out.push(`${indent}@import '_extra/${rel}'`);
      }
    } else {
      const key = keyForImport(target);
      if (key) out.push(`${indent}/*!@@CSS_SPLIT:${key}@@*/`);
      out.push(line);
    }
  }
  return out.join('\n');
}

function splitCss(css) {
  const marks = [];
  MARK_RE.lastIndex = 0;
  let m;
  while ((m = MARK_RE.exec(css))) {
    marks.push({ name: m[1], start: m.index, end: m.index + m[0].length });
  }
  if (!marks.length) return [{ name: 'base', body: css }];
  const segments = [{ name: 'base', body: css.slice(0, marks[0].start) }];
  for (let i = 0; i < marks.length; i++) {
    const end = i + 1 < marks.length ? marks[i + 1].start : css.length;
    segments.push({ name: marks[i].name, body: css.slice(marks[i].end, end) });
  }
  return segments;
}

function bucketOf(name) {
  if (name === 'base' || ['var', 'global', 'highlight', 'layout', 'search', 'mode', 'third'].includes(name)) {
    // 核心区间（normalize → _layout）留 index.css；mode/third/search 归 index-tail
    return ['mode', 'third', 'search'].includes(name) ? 'index-tail' : 'index';
  }
  if (name === 'tags') return 'page-post';
  if (name.startsWith('page/')) {
    const role = PAGE_ROLE[name.slice(5)];
    return role === 'common' ? 'page-common' : role ? `page-${role}` : 'index-tail';
  }
  if (name.startsWith('extra/')) {
    const role = EXTRA_ROLE[name.slice(6)];
    if (!role) return 'index-tail';
    // lazy-* 是独立延迟加载文件，不参与按页面角色装配
    return role.startsWith('lazy-') ? role : `extra-${role}`;
  }
  return 'index-tail';
}

function hash(str) {
  return crypto.createHash('md5').update(str).digest('hex').slice(0, 10);
}

function walkHtml(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkHtml(full, out);
    else if (e.name.endsWith('.html')) out.push(full);
  }
  return out;
}

function roleOf(url) {
  const clean = String(url || '').replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0]
    .replace(/^\/+/, '').replace(/index\.html$/, '').replace(/^en(?=\/|$)/, '').replace(/^\/+/, '');
  if (!clean || clean === '/' || /^page\/\d+\/?$/.test(clean)) return 'home';
  if (/^404\.html$/.test(clean)) return '404';
  if (/^(archives|tags|categories)(\/|$)/.test(clean)) return 'archive';
  if (/^about(\/|$)/.test(clean)) return 'about';
  if (/^album_detail(\/|$)/.test(clean)) return 'album-detail';
  if (/^album(\/|$)/.test(clean)) return 'album';
  if (/^essay(\/|$)/.test(clean)) return 'essay';
  if (/^fcircle(\/|$)/.test(clean)) return 'fcircle';
  if (/^link(\/|$)/.test(clean)) return 'link';
  if (/^music(\/|$)/.test(clean)) return 'music';
  if (/^equipment(\/|$)/.test(clean)) return 'equipment';
  return 'post';
}

// 按原 index.css 内部级联顺序分两层：_page / _tags 在 mode 之前，_extra 页面专属在最后
const PAGE_BY_ROLE = {
  home: ['page-home'],
  post: ['page-post'],
  about: ['page-about'],
  archive: ['page-archive'],
  link: ['page-link'],
  music: ['page-music'],
  equipment: ['page-equipment'],
  '404': ['page-404'],
  reward: ['page-reward'],
};
const EXTRA_BY_ROLE = {
  home: ['extra-home'],
  about: ['extra-about'],
  link: ['extra-link'],
  essay: ['extra-essay'],
  album: ['extra-album'],
  'album-detail': ['extra-album-detail'],
  fcircle: ['extra-fcircle'],
};

// 缓存一次编译切出的全部原子段与主题功能开关
let splitSegments = null;
let coreCss = null;
let featureFlags = null;

// Hexo 8 没有 before_render filter：包装 styl renderer，在源码进 Stylus 前注入标记，
// 不改磁盘上的 index.styl，也不影响其它 .styl 文件。
hexo.extend.filter.register('before_generate', function () {
  const orig = hexo.extend.renderer.get('styl');
  if (!orig || orig.__cssSplitWrapped) return;
  const wrapped = function (data, options) {
    if (data && data.path && path.basename(data.path) === 'index.styl' && typeof data.text === 'string') {
      data.text = injectMarkers(data.text, path.join(hexo.theme_dir, 'source/css'));
    }
    return orig.call(this, data, options);
  };
  wrapped.__cssSplitWrapped = true;
  hexo.extend.renderer.register('styl', 'css', wrapped);
});

hexo.extend.filter.register('after_render:css', function (str, data) {
  const base = data && data.path ? path.basename(data.path) : '';
  if (base !== 'index.css' && base !== 'index.styl') return str;
  if (typeof str !== 'string' || !str.includes('@@CSS_SPLIT:')) return str;
  // a- 前缀使本钩子先于 filters/strip-legacy-css-prefix.js 执行，
  // 因此这里先做同一份前缀剥离，再切分，保证每个分块都是最终产物。
  splitSegments = splitCss(stripLegacyCss(str));
  featureFlags = readFeatureFlags();
  coreCss = splitSegments.filter(s => bucketOf(s.name) === 'index').map(s => s.body).join('');
  hexo.log.info('[css-split] ' + splitSegments.length + ' 个原子段，index.css 核心 ' + Buffer.byteLength(coreCss) + ' 字节');
  return coreCss;
});

function clientScript(wantByRole, version, lazyHash, ord, cond) {
  return `/* 构建期生成：pjax 补载角色 CSS 分块 + 中控台样式按需加载 + 条件分块 */
(function () {
  var WANT = ${JSON.stringify(wantByRole)};
  var V = ${JSON.stringify(version)};
  var ORD = ${JSON.stringify(ord)};
  var COND = ${JSON.stringify(cond)};
  var LAZY_CONSOLE = ${JSON.stringify(lazyHash || '')};

  function roleOf(url) {
    var clean = String(url || '').replace(/^https?:\\/\\/[^/]+/, '').split(/[?#]/)[0]
      .replace(/^\\/+/, '').replace(/index\\.html$/, '').replace(/^en(?=\\/|$)/, '').replace(/^\\/+/, '');
    if (!clean || clean === '/' || /^page\\/\\d+\\/?$/.test(clean)) return 'home';
    if (/^404\\.html$/.test(clean)) return '404';
    if (/^(archives|tags|categories)(\\/|$)/.test(clean)) return 'archive';
    if (/^about(\\/|$)/.test(clean)) return 'about';
    if (/^album_detail(\\/|$)/.test(clean)) return 'album-detail';
    if (/^album(\\/|$)/.test(clean)) return 'album';
    if (/^essay(\\/|$)/.test(clean)) return 'essay';
    if (/^fcircle(\\/|$)/.test(clean)) return 'fcircle';
    if (/^link(\\/|$)/.test(clean)) return 'link';
    if (/^music(\\/|$)/.test(clean)) return 'music';
    if (/^equipment(\\/|$)/.test(clean)) return 'equipment';
    return 'post';
  }

  function sync() {
    var want = (WANT[roleOf(location.pathname)] || WANT.post || []).slice();
    // 条件分块：pjax 换页后 DOM 已替换，按新页面里是否存在对应元素决定是否补载
    COND.forEach(function (c) {
      if (V[c.chunk] && document.getElementById(c.id) && want.indexOf(c.chunk) === -1) want.push(c.chunk);
    });
    var rank = function (name) { return ORD[name] == null ? 1e9 : ORD[name]; };
    want.sort(function (a, b) { return rank(a) - rank(b); });
    var head = document.head;
    // 按 want 顺序锚定前一块，保证 pjax 补载的层叠顺序与首屏一致，
    // 且始终位于 custom.css 之前。
    var prev = head.querySelector('link[href*="/css/index.css"]');
    if (!prev) return;
    want.forEach(function (name) {
      if (!V[name]) return;
      var href = '/css/' + name + '.css?v=' + V[name];
      var exists = head.querySelector('link[data-css-chunk="' + name + '"]');
      if (exists) {
        if (exists.getAttribute('href') !== href) exists.setAttribute('href', href);
        prev = exists;
        return;
      }
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.setAttribute('data-css-chunk', name);
      link.href = href;
      head.insertBefore(link, prev.nextSibling);
      prev = link;
    });
  }

  // 中控台（22.9KB）首屏不下载：点开入口时再拉 lazy-console.css，
  // 期间由 head 里的 #console-css-guard 隐藏未样式化的 #console。
  // 加载完成（或失败）后移除 guard，并放行/重放这次点击，保证中控台照常打开。
  var consoleLoaded = !LAZY_CONSOLE;
  function ensureConsoleCss(done) {
    if (consoleLoaded) { done && done(); return; }
    consoleLoaded = true;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/css/lazy-console.css?v=' + LAZY_CONSOLE;
    function finish() {
      var guard = document.getElementById('console-css-guard');
      if (guard) guard.remove();
      done && done();
    }
    link.onload = finish;
    link.onerror = finish;
    document.head.appendChild(link);
  }

  if (LAZY_CONSOLE) {
    document.addEventListener('click', function (e) {
      if (consoleLoaded) return;
      var t = e.target;
      if (!t || !t.closest) return;
      var trigger = t.closest('#center-console, label[for="center-console"], #TA-con, [onclick*="switchConsole"], [onclick*="rewardShowConsole"]');
      if (!trigger) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      ensureConsoleCss(function () { trigger.click(); });
    }, true);

    // Shift+A 快捷键经延迟回调直接调用 switchConsole，预加载样式但不拦事件
    document.addEventListener('keydown', function (e) {
      if (consoleLoaded) return;
      if (e.shiftKey && (e.keyCode === 65 || e.key === 'A')) ensureConsoleCss();
    }, true);

    document.addEventListener('pjax:complete', function () {
      if (consoleLoaded) {
        var guard = document.getElementById('console-css-guard');
        if (guard) guard.remove();
      }
    });
  }

  document.addEventListener('pjax:complete', sync);
})();
`;
}

function applySplit() {
  if (!splitSegments || !coreCss) {
    hexo.log.warn('[css-split] 未捕获到 index.styl 分段，跳过');
    return;
  }
  const pub = hexo.public_dir;
  const cssDir = path.join(pub, 'css');
  const skip = disabledExtras(featureFlags || readFeatureFlags());
  const buckets = new Map();
  // 记录每个分块在原始 index.styl 级联里的首次出现位置，装配与 pjax 补载都按它排序
  const firstIdx = {};
  for (let i = 0; i < splitSegments.length; i++) {
    const seg = splitSegments[i];
    if (skip.has(seg.name)) continue;
    const key = bucketOf(seg.name);
    if (key === 'index' || !seg.body.trim()) continue;
    if (firstIdx[key] === undefined) firstIdx[key] = i;
    buckets.set(key, (buckets.get(key) || '') + seg.body);
  }

  const baseListFor = role => ['page-common'].concat(PAGE_BY_ROLE[role] || [], ['index-tail'], EXTRA_BY_ROLE[role] || []);
  const byOrder = names => names.slice().sort((a, b) => {
    const x = firstIdx[a] === undefined ? 1e9 : firstIdx[a];
    const y = firstIdx[b] === undefined ? 1e9 : firstIdx[b];
    return x - y;
  });
  const chunksFor = (role, html) => {
    const names = new Set(baseListFor(role));
    for (const c of CONDITIONAL_CHUNKS) if (html.includes(c.marker)) names.add(c.chunk);
    return byOrder([...names]).filter(name => buckets.has(name));
  };

  // 先收集所有页面实际需要的分块，避免生成无任何页面引用的死文件（如 album_detail）
  const pending = [];
  const used = new Set();
  for (const file of walkHtml(pub)) {
    const html = fs.readFileSync(file, 'utf8');
    if (!html.includes(PLACEHOLDER)) continue;
    const url = '/' + path.relative(pub, file).split(path.sep).join('/');
    const list = chunksFor(roleOf(url), html);
    for (const name of list) if (buckets.has(name)) used.add(name);
    pending.push({ file, html, list });
  }

  // 写出被引用的分块（lazy-console 单独落盘，不进任何页面的首屏 <link>）与它们的 ?v= 哈希
  const version = {};
  for (const [key, body] of buckets) {
    if (!used.has(key) && key !== 'lazy-console') continue;
    fs.writeFileSync(path.join(cssDir, key + '.css'), body);
    version[key] = hash(body);
  }
  version.index = hash(coreCss);
  const mainCssFile = path.join(cssDir, 'index.css');
  if (fs.existsSync(mainCssFile)) fs.writeFileSync(mainCssFile, coreCss);

  const wantByRole = {};
  const allRoles = Object.keys(PAGE_BY_ROLE).concat(Object.keys(EXTRA_BY_ROLE),
    ['post', 'home', 'archive', 'essay', 'album', 'album-detail', 'fcircle', '404', 'reward', 'link', 'music', 'equipment', 'about']);
  for (const role of new Set(allRoles)) {
    wantByRole[role] = byOrder(baseListFor(role)).filter(name => version[name]);
  }
  const ord = {};
  for (const name of Object.keys(version)) if (firstIdx[name] !== undefined) ord[name] = firstIdx[name];
  const cond = CONDITIONAL_CHUNKS.map(c => ({ chunk: c.chunk, id: c.id }));
  fs.mkdirSync(path.join(pub, 'js'), { recursive: true });
  const clientJs = clientScript(wantByRole, version, version['lazy-console'], ord, cond);
  fs.writeFileSync(path.join(pub, 'js/css-chunks.js'), clientJs);
  const clientHash = hash(clientJs);

  let pages = 0;
  for (const { file, html, list } of pending) {
    const links = list.filter(name => version[name])
      .map(name => `<link rel="stylesheet" data-css-chunk="${name}" href="/css/${name}.css?v=${version[name]}">`)
      .join('\n');
    let out = html.replace(PLACEHOLDER, links);
    out = out.replace(MAIN_CSS_RE, (_, a, b, c) => `${a}${b}?v=${version.index}${c}`);
    out = out.replace(CLIENT_JS_RE, (_, a, b, c) => `${a}${b}?v=${clientHash}${c}`);
    fs.writeFileSync(file, out);
    pages++;
  }
  hexo.log.info(`[css-split] 生成 ${buckets.size} 个分块 + /js/css-chunks.js，装配 ${pages} 个页面（核心 index.css ${Buffer.byteLength(coreCss)} 字节）`);
  // 分块 CSS 与 css-chunks.js 刚写盘：立即重建 SW 预缓存清单（幂等，见 sw-manifest.js）
  rebuildSwPrecache(hexo);
}

hexo.on('exit', applySplit);
