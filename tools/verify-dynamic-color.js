/**
 * 发布前闸门：AOS 滚动动画 + Material You 动态主题色的产物与配置完整性。
 *
 * 这个功能大部分逻辑在运行时 JS 里，静态闸门只能看「可验证的接线」：
 *   1) 配置层：dynamic_color.enable 为 true；mainTone.enable 必须为 true（head.styl 顶部图手机布局分支的编译开关，
 *      关掉会把文章页顶部图变成整屏铺图）；旧取色脚本靠 config.pug 注入 mainTone: undefined 关掉；
 *      dynamicEffect.aos 有选择器表；
 *   2) 产物层：dynamic-color.js / aos-init.js / aos.js / aos.css 都在 public/，且 HTML 引用带了 ?v=；
 *   3) 注入层：HTML 的 GLOBAL_CONFIG_SITE 里有 toneSrc（多数页面非空，首页指向 banner 图），
 *      GLOBAL_CONFIG 里有 dynamicColor / aos 对象。
 *
 * 运行时行为（取出来的色对不对、动画播没播）靠本地浏览器验收，这里不装。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { selftest, scanAssert, seal } = require('./lib/gate');

const GATE = 'verify-dynamic-color';
const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const CFG = path.join(ROOT, '_config.anzhiyu.yml');

const ARTIFACTS = {
  'dynamic-color.js': /src="\/js\/dynamic-color\.js\?v=[0-9a-f]{6,}"/,
  'aos-init.js': /src="\/js\/aos-init\.js\?v=[0-9a-f]{6,}"/,
  'aos.js': /src="\/js\/third-party\/aos\/aos\.js\?v=[0-9a-f]{6,}"/,
  'aos.css': /href="\/css\/third-party\/aos\/aos\.css\?v=[0-9a-f]{6,}"/,
};

/** 纯函数：这页 HTML 缺了哪些接线，返回缺失描述数组（空数组 = 通过）。
 * GLOBAL_CONFIG 已外置到 /js/site-config(-en).js：页面引用了它时，
 * dynamicColor / aos / mainTone 的检查转移到文件内容上（引用本身必须带 ?v=）；
 * toneSrc 在 GLOBAL_CONFIG_SITE 里，仍留在每页内联，照旧查页面。 */
function scanHtml(html, siteConfigContent) {
  const missing = [];
  for (const name of Object.keys(ARTIFACTS)) {
    if (!ARTIFACTS[name].test(html)) missing.push(`${name} 未引用或未版本化`);
  }
  const hasExtRef = /src="\/js\/site-config(-en)?\.js/.test(html);
  if (hasExtRef) {
    if (!/src="\/js\/site-config(-en)?\.js\?v=[0-9a-f]{6,}"/.test(html)) {
      missing.push('site-config 引用未版本化');
    } else if (!siteConfigContent) {
      missing.push('引用了外置 site-config 但文件内容为空');
    } else {
      const gc = siteConfigContent;
      if (!/dynamicColor:\s*\{/.test(gc)) missing.push('缺少 GLOBAL_CONFIG.dynamicColor（site-config）');
      if (!/aos:\s*\{[^}]*selectors/.test(gc)) missing.push('缺少 GLOBAL_CONFIG.aos.selectors（site-config）');
      if (/mainTone:\s*\{/.test(gc)) missing.push('GLOBAL_CONFIG.mainTone 仍是对象（site-config），旧 coverColor 脚本会和 dynamic_color 抢 --anzhiyu-main');
      if (!/mainTone:\s*undefined/.test(gc)) missing.push('缺少 GLOBAL_CONFIG.mainTone: undefined（site-config）');
    }
  } else {
    if (!/dynamicColor:\s*\{/.test(html)) missing.push('缺少 GLOBAL_CONFIG.dynamicColor');
    if (!/aos:\s*\{[^}]*selectors/.test(html)) missing.push('缺少 GLOBAL_CONFIG.aos.selectors');
    if (/mainTone:\s*\{/.test(html)) missing.push('GLOBAL_CONFIG.mainTone 仍是对象，旧 coverColor 脚本会和 dynamic_color 抢 --anzhiyu-main');
    if (!/mainTone:\s*undefined/.test(html)) missing.push('缺少 GLOBAL_CONFIG.mainTone: undefined');
  }
  if (!/toneSrc:\s*'[^']*'/.test(html)) missing.push('缺少 GLOBAL_CONFIG_SITE.toneSrc');
  return missing;
}

function toneSrcOf(html) {
  const m = html.match(/toneSrc:\s*'([^']*)'/);
  return m ? m[1] : null;
}

function walk(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.name.endsWith('.html')) out.push(full);
  }
  return out;
}

// ---------- 自检：判据必须能「命中好样本、拦住坏样本」 ----------
const GOOD_HTML = `<link rel="stylesheet" href="/css/third-party/aos/aos.css?v=1234567890">
<script src="/js/third-party/aos/aos.js?v=1234567890"></script>
<script src="/js/aos-init.js?v=1234567890"></script>
<script src="/js/dynamic-color.js?v=1234567890"></script>
<script>var GLOBAL_CONFIG = { mainTone: undefined, dynamicColor: {"min_chroma":0.1}, aos: {"duration":600,"selectors":{"a":"fade-up"}} };
var GLOBAL_CONFIG_SITE = { toneSrc: '/img/banner.webp' };</script>`;

// 外置形态：GLOBAL_CONFIG 在 /js/site-config.js，页面只剩引用 + GLOBAL_CONFIG_SITE
const GOOD_EXT_HTML = `<link rel="stylesheet" href="/css/third-party/aos/aos.css?v=1234567890">
<script src="/js/third-party/aos/aos.js?v=1234567890"></script>
<script src="/js/aos-init.js?v=1234567890"></script>
<script src="/js/dynamic-color.js?v=1234567890"></script>
<script src="/js/site-config.js?v=1234567890"></script>
<script>var GLOBAL_CONFIG_SITE = { toneSrc: '/img/banner.webp' };</script>`;
const GOOD_EXT_CFG = `const GLOBAL_CONFIG = { mainTone: undefined, dynamicColor: {"min_chroma":0.1}, aos: {"duration":600,"selectors":{"a":"fade-up"}} };`;

selftest(GATE, [
  ['好样本零缺失', () => scanHtml(GOOD_HTML).length === 0],
  ['外置形态好样本零缺失', () => scanHtml(GOOD_EXT_HTML, GOOD_EXT_CFG).length === 0],
  ['外置引用未版本化被拦', () => scanHtml(GOOD_EXT_HTML.replace('site-config.js?v=1234567890', 'site-config.js'), GOOD_EXT_CFG).some((x) => x.includes('site-config 引用未版本化'))],
  ['外置文件缺 dynamicColor 被拦', () => scanHtml(GOOD_EXT_HTML, GOOD_EXT_CFG.replace(/dynamicColor:\s*\{[^}]*\},?/, '')).some((x) => x.includes('dynamicColor'))],
  ['外置文件 mainTone 变对象被拦', () => scanHtml(GOOD_EXT_HTML, GOOD_EXT_CFG.replace('mainTone: undefined', 'mainTone: {"mode":"x"}')).some((x) => x.includes('mainTone'))],
  ['裸引用（无 ?v=）被拦', () => scanHtml(GOOD_HTML.replace('dynamic-color.js?v=1234567890', 'dynamic-color.js')).length > 0],
  ['缺 aos.css 被拦', () => scanHtml(GOOD_HTML.replace(/<link[^>]*aos\.css[^>]*>/, '')).some((x) => x.startsWith('aos.css'))],
  ['缺 toneSrc 被拦', () => scanHtml(GOOD_HTML.replace(/toneSrc:[^\n]*/, '')).some((x) => x.includes('toneSrc'))],
  ['缺 dynamicColor 被拦', () => scanHtml(GOOD_HTML.replace(/dynamicColor:\s*\{[^}]*\},?/, '')).some((x) => x.includes('dynamicColor'))],
  ['mainTone 仍是对象被拦', () => scanHtml(GOOD_HTML.replace('mainTone: undefined', 'mainTone: {"mode":"colorthief"}')).some((x) => x.includes('mainTone'))],
  ['toneSrc 取值能读出来', () => toneSrcOf(GOOD_HTML) === '/img/banner.webp'],
  ['空 toneSrc 读成空串', () => toneSrcOf(GOOD_HTML.replace("'/img/banner.webp'", "''")) === ''],
]);

// ---------- 配置层 ----------
const fail = [];
const cfg = yaml.load(fs.readFileSync(CFG, 'utf8')) || {};
const dyn = cfg.dynamic_color || {};
const mainTone = cfg.mainTone || {};
const aos = (cfg.dynamicEffect && cfg.dynamicEffect.aos) || {};

if (dyn.enable !== true) fail.push('_config.anzhiyu.yml: dynamic_color.enable 不是 true');
if (mainTone.enable !== true) fail.push('_config.anzhiyu.yml: mainTone.enable 不是 true——head.styl 的顶部图手机布局分支（图片 70% + 纯色条）依赖它，关掉会整屏铺图');
if (aos.enable !== true) fail.push('_config.anzhiyu.yml: dynamicEffect.aos.enable 不是 true');
if (!aos.selectors || Object.keys(aos.selectors).length === 0) fail.push('_config.anzhiyu.yml: dynamicEffect.aos.selectors 为空');
const assets = (cfg.CDN && cfg.CDN.option) || {};
for (const key of ['aos', 'aos_css', 'colorthief']) {
  if (!assets[key]) fail.push(`_config.anzhiyu.yml: CDN.option.${key} 未配置`);
}

// 首页 banner 路径以配置里的 index_img 为准（换图只改配置，不用动闸门）
const homeBanner = ((cfg.index_img || '').match(/url\(([^)]+)\)/) || [])[1] || '';
if (!homeBanner) fail.push('_config.anzhiyu.yml: index_img 里没有 url(...) 背景图');

// ---------- 产物层 ----------
for (const rel of [
  'js/dynamic-color.js',
  'js/aos-init.js',
  'js/third-party/aos/aos.js',
  'css/third-party/aos/aos.css',
]) {
  if (!fs.existsSync(path.join(PUB, rel))) fail.push(`产物不存在：public/${rel}`);
}

// ---------- 页面层 ----------
const htmlFiles = walk(PUB);
scanAssert(GATE, 'public 下 HTML 页面', htmlFiles.length, 1);

const withTone = [];
const badPages = [];
// 外置 GLOBAL_CONFIG 文件内容缓存（按引用路径）
const extCfgCache = new Map();
const readExtCfg = (html) => {
  const m = html.match(/src="\/js\/(site-config(?:-en)?\.js)\?v=[0-9a-f]{6,}"/);
  if (!m) return null;
  const rel = 'js/' + m[1];
  if (!extCfgCache.has(rel)) {
    const p = path.join(PUB, rel);
    extCfgCache.set(rel, fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
  }
  return extCfgCache.get(rel);
};
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, 'utf8');
  const missing = scanHtml(html, readExtCfg(html));
  if (missing.length) badPages.push(`${path.relative(PUB, file)}: ${missing.join('；')}`);
  // 种子来源两种：头图 toneSrc，或文章 front-matter 的 main_color（优先）
  const tone = toneSrcOf(html);
  const manual = (html.match(/postMainColor:\s*'([^']*)'/) || [])[1] || '';
  if (tone || manual) withTone.push(path.relative(PUB, file).replace(/\\/g, '/'));
}

if (badPages.length) {
  fail.push(`${badPages.length} 个页面接线不全（示例 ${badPages.slice(0, 3).join(' | ')}）`);
}

// 首页必须指向 banner 图
const homeHtml = fs.existsSync(path.join(PUB, 'index.html'))
  ? fs.readFileSync(path.join(PUB, 'index.html'), 'utf8')
  : '';
if (homeBanner && toneSrcOf(homeHtml) !== homeBanner) {
  fail.push(`首页 toneSrc ${JSON.stringify(toneSrcOf(homeHtml))} ≠ ${homeBanner}`);
}
// 除 404 与无头图功能页外，绝大多数页面都应有种子来源
scanAssert(GATE, '有主题色种子来源（toneSrc 或 main_color）的页面', withTone.length, Math.ceil(htmlFiles.length * 0.9));

const ok = fail.length === 0;
seal(
  GATE,
  ok,
  `[${GATE}] 通过：${htmlFiles.length} 页接线齐全，${withTone.length} 页有主题色种子来源，首页 → ${homeBanner}`
);
if (!ok) {
  for (const x of fail.slice(0, 12)) console.error(`  ✗ ${x}`);
  process.exit(1);
}
