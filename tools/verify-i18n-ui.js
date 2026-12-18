/**
 * 英文页 UI 闸门：可见 UI 与 GLOBAL_CONFIG 注入文案不得出现未英译的中文。
 *
 * 背景：
 *   1) 主题配置里的中文注入 GLOBAL_CONFIG（问候语、卖萌标题、作者技能等），
 *      中文版要保留中文，英文版必须经 i18n_obj 查表英译。
 *   2) 英文站文章列表采用回落策略：译稿 + 未翻译的默认语言原稿。所以英文列表页/
 *      归档/分类/标签/侧栏最近文章里出现的**文章标题、标签、摘要**本来就来自中文
 *      原稿，不算 UI 漏翻；其余中文（菜单、按钮、提示语、配置文案）才算。
 *
 * 判据：
 *   1) 可见文本节点：剥 script/style/注释/标签后，中文只允许
 *      - 「中文」（语言切换按钮的目标语言名）
 *      - 来自中文原稿的内容（中文文章标题 / 正文，按空白归一后做子串比对）
 *   2) GLOBAL_CONFIG 里几个已知会显示的 JSON 字段：authorStatus / greetingBox / diytitle / linkPageTop
 *      不得含汉字（控制台 console.log 里的中文不算，非页面显示）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { selftest, scanAssert, seal } = require('./lib/gate');

const ROOT = path.resolve(__dirname, '..');
const EN = path.join(ROOT, 'public', 'en');
const ZH_POSTS = path.join(ROOT, 'public', 'posts');
const CJK = /[\u3400-\u9fff]/;
const ALLOW_VISIBLE = new Set(['中文']); // 语言切换按钮显示目标语言名

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.html')) out.push(p);
  }
  return out;
}

const CONFIG_KEYS = ['authorStatus:', 'greetingBox:', 'diytitle:', 'linkPageTop:'];

function stripToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, '\n');
}

const decodeEntities = (s) =>
  String(s)
    .replace(/&(?:quot|#34);/g, '"')
    .replace(/&(?:amp|#38);/g, '&')
    .replace(/&(?:lt|#60);/g, '<')
    .replace(/&(?:gt|#62);/g, '>')
    .replace(/&(?:apos|#39);/g, "'")
    .replace(/&nbsp;|&#160;/g, ' ');

// 摘要会被截断并以省略号结尾：去掉尾部省略号再比对
const norm = (s) =>
  decodeEntities(s)
    .replace(/\s+/g, '')
    .replace(/(?:\.{2,}|…)+$/, '')
    .replace(/&[a-zA-Z#0-9]*$/, '') // 摘要截断在 HTML 实体中间（&quo…）
    .replace(/[|*`]/g, ''); // 摘要可能取自未渲染的 Markdown（表格竖线、强调符）

/**
 * 中文原稿语料：中文文章页的标题 + 正文。
 * 英文站列表里出现的文章标题/摘要在归一空白后都是这些文本的子串。
 */
function buildZhCorpus() {
  const parts = [];
  for (const f of walk(ZH_POSTS)) {
    const html = fs.readFileSync(f, 'utf8');
    const tm = html.match(/<title>([\s\S]*?)<\/title>/i);
    if (tm) parts.push(tm[1].replace(/\s*\|\s*[^|]*$/, ''));
    const am = html.match(/<article[^>]*id="article-container"[^>]*>([\s\S]*?)<\/article>/i);
    if (am) parts.push(stripToText(am[1]));
  }
  // 搜索索引的正文是站点最终替换过占位记号（@@HEXO_VER@@ 等）后的纯文本，摘要常与它同源
  const searchXml = path.join(ROOT, 'public', 'search.xml');
  if (fs.existsSync(searchXml)) {
    const xml = fs.readFileSync(searchXml, 'utf8');
    for (const m of xml.matchAll(/<content><!\[CDATA\[([\s\S]*?)\]\]><\/content>/g)) parts.push(m[1]);
  }
  // 中文首页/分页卡片里的摘要（与英文列表卡片同源，占位记号已在 exit 阶段替换成数值）
  for (const f of walk(path.join(ROOT, 'public', 'page')).concat([path.join(ROOT, 'public', 'index.html')])) {
    if (!fs.existsSync(f)) continue;
    const html = fs.readFileSync(f, 'utf8');
    for (const m of html.matchAll(/<div class="content">([\s\S]*?)<\/div>/g)) parts.push(stripToText(m[1]));
  }
  // 摘要有时直接摘自原始 Markdown（表格竖线、代码块等尚未渲染），把源文件也纳入语料
  const srcDir = path.join(ROOT, 'source', '_posts');
  if (fs.existsSync(srcDir)) {
    for (const name of fs.readdirSync(srcDir)) {
      if (!/\.(md|markdown)$/i.test(name)) continue;
      const raw = fs.readFileSync(path.join(srcDir, name), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
      parts.push(raw);
    }
  }
  return norm(parts.join('\n'));
}

function visibleChinese(html, isAllowed = (x) => ALLOW_VISIBLE.has(x)) {
  let t = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  // 番剧标题是作品专名（名侦探柯南 / SPY×FAMILY 等），按既定决策保留原名；
  // 只放行标题节点，卡片里其它中文（简介、元数据）仍要被判据抓到。
  t = t.replace(/<div[^>]*class="[^"]*bangumi-title[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '');
  t = t.replace(/<[^>]+>/g, '\n');
  const hits = [];
  for (const line of t.split('\n')) {
    const x = line.trim();
    if (x && CJK.test(x) && !isAllowed(x)) hits.push(x);
  }
  return hits;
}

function configChinese(html) {
  const hits = [];
  for (const key of CONFIG_KEYS) {
    const i = html.indexOf('\n  ' + key);
    if (i < 0) continue;
    const line = html.slice(i + 3, html.indexOf('\n', i + 3));
    // JSON 那一行里所有引号串，逐条看是否带汉字
    for (const m of line.match(/"(?:[^"\\]|\\.)*"/g) || []) {
      if (CJK.test(m)) hits.push(key + ' ' + m.slice(0, 60));
    }
  }
  return hits;
}

const makeAllowed = (corpus) => (x) => {
  if (ALLOW_VISIBLE.has(x)) return true;
  if (!corpus) return false;
  return corpus.includes(norm(x));
};

selftest('verify-i18n-ui', [
  ['汉字判据命中', () => CJK.test('数码科技爱好者') === true],
  ['纯英文不命中', () => CJK.test('Gadget enthusiast') === false],
  ['可见文本能剥掉 script', () => visibleChinese('<p>Hello</p><script>"中文文案"</script>').length === 0],
  ['可见中文能抓到', () => visibleChinese('<p>你好呀</p>').length === 1],
  ['语言按钮白名单生效', () => visibleChinese('<a>中文</a>').length === 0],
  ['文章语料内的中文放行', () => visibleChinese('<div class="title">固定链接这件事</div>', makeAllowed(norm('固定链接这件事，平时完全没存在感'))).length === 0],
  ['文章语料外的中文仍要抓', () => visibleChinese('<a class="nav">归档</a>', makeAllowed(norm('固定链接这件事，平时完全没存在感'))).length === 1],
  ['GLOBAL_CONFIG 中文能抓到', () => configChinese('\n  authorStatus: {"skills":["数码科技爱好者"]},').length === 1],
  ['GLOBAL_CONFIG 英文不误报', () => configChinese('\n  authorStatus: {"skills":["Gadget enthusiast"]},').length === 0],
]);

const files = walk(EN);
const zhFiles = walk(ZH_POSTS);
scanAssert('verify-i18n-ui', '英文页面数', files.length, zhFiles.length); // 英文页至少不少于中文文章数（首页分页+归档+标签+功能页，实际远多于此）
const corpus = buildZhCorpus();
scanAssert('verify-i18n-ui', '中文原稿语料量', corpus.length, 10000);
const isAllowed = makeAllowed(corpus);

let bad = 0;
for (const f of files) {
  const html = fs.readFileSync(f, 'utf8');
  const v = visibleChinese(html, isAllowed);
  const c = configChinese(html);
  if (v.length || c.length) {
    bad++;
    console.error(`[verify-i18n-ui] ${path.relative(ROOT, f)}`);
    v.slice(0, 5).forEach(x => console.error('  可见中文:', x));
    c.slice(0, 5).forEach(x => console.error('  配置中文:', x));
  }
}

seal('verify-i18n-ui', bad === 0,
  `[verify-i18n-ui] 通过：${files.length} 个英文页无可见中文 UI（文章原稿内容除外），GLOBAL_CONFIG 文案已英译`);
if (bad) process.exit(1);
