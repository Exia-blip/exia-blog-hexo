#!/usr/bin/env node
/**
 * 闸门：确认没有裸文本被 markdown-it 自动补成 http:// 链接。
 *
 * 为什么需要这个闸门：
 *   markdown-it 在 linkify 开启、fuzzyLink 打开时会用 linkify-it 的 TLD 表猜
 *   「这段文字像不像域名」。那张表的构成是「全部两位国家码 + 一小撮老 gTLD」，
 *   所以 AGESA 1.2.0.Ca、main.py、README.md、build.sh 都会被转成
 *   <a href="http://1.2.0.Ca"> 这类指向不存在站点的死链。而新 gTLD
 *   （dev / app / top / xyz / icu）不在表里，反而不转——这个不对称让人没法靠
 *   记忆规避，只能从配置上根治。
 *
 *   scripts/filters/markdown-it-fuzzy-link.js 关掉了 fuzzyLink，只保留带协议头的
 *   自动链接。这个脚本在 CI 里守住它。
 *
 * 两层判据：
 *   1) 产物层（真回归检测）：public/ 下所有 HTML 里 `<a href="http://` 必须为 0。
 *      因为正常内容不会写 http://（全站统一 https），一旦出现就说明 fuzzyLink
 *      重新开了、某个裸文本被补了协议头。
 *   2) 源码层（信息输出）：用默认 fuzzyLink 重跑一遍源文件，列出「如果没关会转
 *      多少处」——这组数字是回归时定位问题的第一手材料。
 */

'use strict';

const fs = require('fs');
const path = require('path');
const MarkdownIt = require('markdown-it');
const { scanAssert } = require('./lib/gate');

// 与 _config.yml 的 markdown 段保持一致，唯一差别是 fuzzyLink 状态
const BASE = {
  html: true,
  xhtmlOut: false,
  langPrefix: 'language-',
  breaks: true,
  linkify: true,
  typographer: false,
  quotes: '\u201c\u201d\u2018\u2019',
};

// 与 _config.yml 的 markdown 段保持一致。注意必须走构造函数传 options：
// markdown-it 13 的 configure(obj) 只在 obj 带 .options 键时才生效，扁平对象会被静默忽略
// （这个坑第一版就踩了——闸门自己假通过）。
const mdOnline = new MarkdownIt('default', BASE);
mdOnline.linkify.set({ fuzzyLink: false }); // 与 scripts/filters/markdown-it-fuzzy-link.js 对齐

const mdNaive = new MarkdownIt('default', BASE); // 默认 fuzzyLink: true，用来估算「没关会怎样」

const SKIP_DIRS = new Set(['node_modules', '.git', '.github', 'themes', 'scaffolds']);

function walk(dir, filter, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, filter, out);
    else if (filter(e.name)) out.push(p);
  }
  return out;
}

function stripFrontMatter(lines) {
  // 这些 md 有 CRLF 行尾的（Windows 下手写过），不统一掉会让首个 '---' 匹配不上
  const clean = lines.map((l) => l.replace(/\r$/, ''));
  if (clean[0] !== '---') return { body: clean, offset: 0 };
  const end = clean.indexOf('---', 1);
  if (end === -1) return { body: clean, offset: 0 };
  return { body: clean.slice(end + 1), offset: end + 1 };
}

// 收集一行里被 linkify 自动补了 http:// 的片段
function autoLinked(parser, line) {
  let tokens;
  try {
    [tokens] = parser.parseInline(line, {});
  } catch {
    return [];
  }
  const children = (tokens && tokens.children) || [];
  const hits = [];
  for (let k = 0; k < children.length; k++) {
    const t = children[k];
    if (t.type !== 'link_open' || t.markup !== 'linkify') continue;
    const href = t.attrGet('href') || '';
    const next = children[k + 1] || {};
    const shown = next.type === 'text' ? next.content : '';
    if (href.startsWith('http://') && !shown.startsWith('http://')) {
      hits.push({ shown, href });
    }
  }
  return hits;
}

function scanSource(parser) {
  const files = walk(path.join(process.cwd(), 'source'), (n) => n.endsWith('.md'));
  const found = [];
  for (const f of files) {
    const raw = fs.readFileSync(f, 'utf8').split('\n');
    const { body, offset } = stripFrontMatter(raw);
    let fence = null;
    body.forEach((line, i) => {
      const fm = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (fm) {
        const mark = fm[1][0];
        if (fence === null) fence = mark;
        else if (fence === mark) fence = null;
        return;
      }
      if (fence !== null || !line.trim()) return;
      for (const h of autoLinked(parser, line)) {
        found.push({ file: path.relative(process.cwd(), f), line: offset + i + 1, ...h });
      }
    });
  }
  return { files: files.length, found };
}

// 从一段 HTML 里找出「自动补了 http://」的 <a>。抽成独立函数是为了能自我证伪。
function findBadHttpLinks(html) {
  const found = [];
  const re = /<a\s[^>]*href="http:\/\/[^"]*"[^>]*>/g;
  let m;
  while ((m = re.exec(html))) {
    const start = m.index + m[0].length;
    const close = html.indexOf('</a>', start);
    const inner = close > -1 ? html.slice(start, close).replace(/<[^>]*>/g, '') : '';
    if (inner.startsWith('http://')) continue; // 原文自带的 http://，不是误转
    found.push({ tag: m[0].slice(0, 120), text: inner.slice(0, 60) });
  }
  return found;
}

function scanOutput() {
  const files = walk(path.join(process.cwd(), 'public'), (n) => n.endsWith('.html'));
  const found = [];
  for (const f of files) {
    const html = fs.readFileSync(f, 'utf8');
    for (const h of findBadHttpLinks(html)) {
      found.push({ file: path.relative(process.cwd(), f), ...h });
    }
  }
  return { files: files.length, found };
}

/**
 * 闸门自己也必须被证伪过一次才能信。
 *
 * 2026-12-09 的第一版用 md.configure(扁平对象) 构造解析器；markdown-it 13 的
 * configure() 只在参数带 .options 键时才调用 set()，扁平对象被静默忽略，
 * 于是拿一个 linkify:false 的实例去查「有没有被 linkify 误转」——
 * 0 命中、退出码 0、打印「通过」。假通过比被检测的问题更危险。
 *
 * 这里正反各喂一个已知答案的样本：
 *   正例：markdown-it 默认配置必须把 1.2.0.Ca 转成 http://1.2.0.Ca
 *   反例：detector 不能把「原文自带 http://」算成误转
 * 任何一个不成立就 fail，不进真正的扫描。
 */
function selfCheck() {
  const line = 'AGESA 1.2.0.Ca 修 CVE';
  const hits = autoLinked(mdNaive, line);
  if (!hits.some((h) => h.shown === '1.2.0.Ca' && h.href === 'http://1.2.0.Ca')) {
    console.error('[verify-autolink] 自检失败：正例 1.2.0.Ca 没被默认解析器识别为 linkify 误转。');
    console.error('  多半是 markdown-it 版本变了、或 mdNaive 的构造方式被改坏。闸门不可信，拒绝继续。');
    return false;
  }

  const bad = findBadHttpLinks('<p>见 <a href="http://1.2.0.Ca">1.2.0.Ca</a></p>');
  if (bad.length !== 1) {
    console.error('[verify-autolink] 自检失败：产物检测器没认出已知误转样本。');
    return false;
  }

  const good = findBadHttpLinks('<p>见 <a href="http://example.com">http://example.com</a></p>');
  if (good.length !== 0) {
    console.error('[verify-autolink] 自检失败：产物检测器把原文自带的 http:// 也算成了误转。');
    return false;
  }

  console.log('[verify-autolink] 自检通过：正例命中 / 反例不误报');
  return true;
}

function main() {
  if (!selfCheck()) return 1;

  const out = scanOutput();
  const src = scanSource(mdNaive);

  console.log(`[verify-autolink] 产物 ${out.files} 个 HTML | 源码 ${src.files} 个 md`);

  // 扫描量断言：扫到 0 个页面时「没有自动补链」这句话没有意义。
  // 参照用产物里的文章目录数——它是独立的另一条路径，不会跟着 walk 一起错。
  const postsDir = path.join(process.cwd(), 'public', 'posts');
  const postDirs = fs.existsSync(postsDir)
    ? fs.readdirSync(postsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).length
    : 0;
  scanAssert('verify-autolink', 'HTML 文件', out.files, Math.max(postDirs, 1));

  if (src.found.length) {
    console.log(`[verify-autolink] 备注：源码里仍有 ${src.found.length} 处裸文本「本来会被转」，靠 fuzzyLink 关闭兜住：`);
    for (const h of src.found.slice(0, 12)) {
      console.log(`    ${h.file}:${h.line}  ${h.shown} → ${h.href}`);
    }
    if (src.found.length > 12) console.log(`    ...另外 ${src.found.length - 12} 处`);
  }

  if (!out.found.length) {
    console.log('[verify-autolink] 通过：产物里没有 http:// 自动补链');
    return 0;
  }

  console.error(`[verify-autolink] 失败：产物里有 ${out.found.length} 处 http:// 自动补链\n`);
  for (const h of out.found.slice(0, 30)) {
    console.error(`  ${h.file}`);
    console.error(`    ${h.tag}`);
    console.error(`    可见文字：${h.text}`);
  }
  console.error('\n检查 scripts/filters/markdown-it-fuzzy-link.js 是否还在、_config.yml 的 markdown 段是否被改过。');
  return 1;
}

process.exit(main());
