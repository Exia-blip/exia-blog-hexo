/**
 * 英文页 UI 闸门：h1 之外的可见 UI 不得出现中文。
 *
 * 背景：主题配置里的中文注入 GLOBAL_CONFIG（问候语、卖萌标题、作者技能等），
 * 中文版要保留中文，英文版必须经 i18n_obj 查表英译。这些字段改起来很容易漏，
 * 而且不进 search/JSON-LD 那几道闸门，所以单开一道。
 *
 * 判据分两层：
 *   1) 可见文本节点：剥 script/style/注释/标签后，中文只允许「中文」（语言切换按钮的目标语言名）
 *   2) GLOBAL_CONFIG 里几个已知会显示的 JSON 字段：authorStatus / greetingBox / diytitle / linkPageTop
 *      不得含汉字（控制台 console.log 里的中文不算，非页面显示）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { selftest, scanAssert, seal } = require('./lib/gate');

const ROOT = path.resolve(__dirname, '..');
const EN = path.join(ROOT, 'public', 'en');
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

function visibleChinese(html) {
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
    if (x && CJK.test(x) && !ALLOW_VISIBLE.has(x)) hits.push(x);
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

selftest('verify-i18n-ui', [
  ['汉字判据命中', () => CJK.test('数码科技爱好者') === true],
  ['纯英文不命中', () => CJK.test('Gadget enthusiast') === false],
  ['可见文本能剥掉 script', () => visibleChinese('<p>Hello</p><script>"中文文案"</script>').length === 0],
  ['可见中文能抓到', () => visibleChinese('<p>你好呀</p>').length === 1],
  ['语言按钮白名单生效', () => visibleChinese('<a>中文</a>').length === 0],
  ['GLOBAL_CONFIG 中文能抓到', () => configChinese('\n  authorStatus: {"skills":["数码科技爱好者"]},').length === 1],
  ['GLOBAL_CONFIG 英文不误报', () => configChinese('\n  authorStatus: {"skills":["Gadget enthusiast"]},').length === 0],
]);

const files = walk(EN);
const zhPages = fs.existsSync(path.join(ROOT, 'public', 'index.html'))
  ? [path.join(ROOT, 'public', 'index.html')] : [];
scanAssert('verify-i18n-ui', '英文页面数', files.length, zhPages.length * 2); // 中英至少 1:2（实际远多于此）

let bad = 0;
for (const f of files) {
  const html = fs.readFileSync(f, 'utf8');
  const v = visibleChinese(html);
  const c = configChinese(html);
  if (v.length || c.length) {
    bad++;
    console.error(`[verify-i18n-ui] ${path.relative(ROOT, f)}`);
    v.slice(0, 5).forEach(x => console.error('  可见中文:', x));
    c.slice(0, 5).forEach(x => console.error('  配置中文:', x));
  }
}

seal('verify-i18n-ui', bad === 0,
  `[verify-i18n-ui] 通过：${files.length} 个英文页无可见中文 UI，GLOBAL_CONFIG 文案已英译`);
if (bad) process.exit(1);
