/**
 * 发布前闸门：英文追番页的简介必须是英译版，且客户端翻页数据要真的存在。
 *
 * 背景：/en/bangumis/ 的简介有两处来源 —— 首屏 12 张卡片由插件从
 * source/_data/bangumis.json 渲染；其余 411 条由浏览器 fetch ../bangumis.json
 * 动态渲染。只翻其中一处，另一处仍是一整页中文；只改 HTML 不改 JSON，
 * 客户端翻页还会 404。这道闸门同时盯住两条腿。
 *
 * 断言：
 *   1) public/en/bangumis/index.html 里每张卡片的 Summary 都不含汉字，且不是占位文案
 *   2) 首屏卡片数 = 三个分组各取前 10 条后的实际条数
 *   3) public/en/bangumis.json 存在，分组条数与 id 顺序都跟中文源一致
 *   4) JSON 里每条 des 都不含汉字（分页模板会把整段塞进页面）
 *   5) 页面里不再出现旧的「Synopsis on Bilibili」占位文案
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { selftest, scanAssert, seal } = require('./lib/gate');

const GATE = 'verify-bangumi-i18n';
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'source/_data/bangumis.json');
const PAGE = path.join(ROOT, 'public/en/bangumis/index.html');
const JSON_FILE = path.join(ROOT, 'public/en/bangumis.json');
const PLACEHOLDER = 'Synopsis on Bilibili (Chinese source)';

const hasCJK = (s) => /[\u3400-\u9fff]/.test(String(s || ''));

selftest(GATE, [
  ['汉字判据对中文为真', () => hasCJK('简介：主角工藤新一') === true],
  ['汉字判据对英文为假', () => hasCJK('Summary: Shinichi Kudo') === false],
  ['卡片提取正则命中', () => '<p>Summary：Hello world.</p>'.match(/<p>Summary：([\s\S]*?)<\/p>/g)?.length === 1],
  ['占位文案判据命中', () => ('`Summary：' + PLACEHOLDER + '`').includes(PLACEHOLDER) === true],
  ['id 比对判据命中', () => JSON.stringify([1, 2]) === JSON.stringify([1, 2])],
]);

const fail = [];
if (!fs.existsSync(SRC)) fail.push('中文源 source/_data/bangumis.json 缺失');
if (!fs.existsSync(PAGE)) fail.push('public/en/bangumis/index.html 缺失');
if (!fs.existsSync(JSON_FILE)) fail.push('public/en/bangumis.json 缺失（客户端翻页会 404）');

if (fail.length === 0) {
  const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
  const en = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));
  const html = fs.readFileSync(PAGE, 'utf8');

  const groups = ['wantWatch', 'watching', 'watched'];
  for (const g of groups) {
    if (!Array.isArray(src[g])) fail.push(`中文源缺 ${g} 数组`);
    if (!Array.isArray(en[g])) { fail.push(`英文 JSON 缺 ${g} 数组`); continue; }
    if (en[g].length !== src[g].length) {
      fail.push(`${g} 条数 ${en[g].length} ≠ 中文源 ${src[g].length}`);
      continue;
    }
    for (let i = 0; i < src[g].length; i++) {
      if (en[g][i].id !== src[g][i].id) {
        fail.push(`${g}[${i}] id 不一致（${en[g][i].id} ≠ ${src[g][i].id}）`);
        break;
      }
      if (hasCJK(en[g][i].des)) {
        fail.push(`${g}[${i}] des 仍是中文：${String(en[g][i].des).slice(0, 40)}`);
        break;
      }
      if (!en[g][i].des) {
        fail.push(`${g}[${i}] des 为空`);
        break;
      }
    }
  }

  const cards = [...html.matchAll(/<p>Summary：([\s\S]*?)<\/p>/g)].map((m) => m[1]);
  const expectedCards = groups.reduce((n, g) => n + Math.min(10, src[g].length), 0);
  scanAssert(GATE, '首屏简介卡片', cards.length, expectedCards);
  if (cards.length !== expectedCards) {
    fail.push(`首屏卡片 ${cards.length} ≠ 预期 ${expectedCards}`);
  }
  cards.forEach((c, i) => {
    if (hasCJK(c)) fail.push(`首屏第 ${i + 1} 张卡片简介仍是中文：${c.slice(0, 40)}`);
    if (c.includes(PLACEHOLDER)) fail.push(`首屏第 ${i + 1} 张卡片仍是占位文案`);
    if (c.trim().length < 20) fail.push(`首屏第 ${i + 1} 张卡片简介过短，可能被替换成占位`);
  });
  if (html.includes(PLACEHOLDER)) fail.push('页面（含客户端模板）仍出现旧占位文案');
}

scanAssert(GATE, '英文追番 JSON 条目', fs.existsSync(JSON_FILE) ? Object.values(JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'))).flat().length : 0, 1);
seal(GATE, fail.length === 0, `[${GATE}] 通过：${fs.existsSync(JSON_FILE) ? Object.values(JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'))).flat().length : 0} 条英文简介，首屏卡片与客户端分页数据齐全`);
if (fail.length) {
  for (const x of fail) console.error(`  ✗ ${x}`);
  process.exit(1);
}
