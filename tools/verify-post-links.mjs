/**
 * 源码级内链闸门：每篇已发布文章正文里的 /posts/<8位hex>/ 都必须在 abbrlink 库里。
 *
 * 为什么不让 audit-links.mjs 独做这件事：
 *   它扫的是 public/ 产物，必须在 generate 之后才跑得起来。而「猜一个不存在的
 *   abbrlink」或「留 /posts/???/ 占位」这类错误，在写文章的当下就能查出来，
 *   不该等到构建完、CI 跑到最后一步才发现。2026-12-14 就发生过一次：新文章
 *   里两个链接一个是占位符、一个是凭空猜的 hex，生成前手动扫内链才抓到。
 *
 * 两道防线，各有位置：
 *   verify-post-links（本脚本）—— 源码级，写稿阶段就能跑，不依赖产物
 *   audit-links.mjs          —— 产物级，覆盖标签/分类/附件等所有 href
 *
 * 判据要点：
 *   - abbrlink 库从 source/_posts/*.md 的 front-matter 取，不是从产物反推
 *   - published: false 的文章不算有效目标（产物里根本没有）
 *   - 剥代码块与行内代码：讨论判据时引用的假链接不是真内链
 *   - 扫量断言：扫到的文章数必须等于源文件数，防止 glob 写错导致空跑
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { selftest, scanAssert, seal } = require('./lib/gate');

const GATE = 'post-links';
const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const POSTS = path.join(ROOT, 'source', '_posts');

function fmOf(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  return { fm: m[1], body: raw.slice(m[0].length) };
}

function get(fm, key) {
  const line = fm.split(/\r?\n/).find((l) => l.startsWith(key + ':'));
  return line ? line.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '') : '';
}

/** 已发布文章的 abbrlink 库（草稿不算：产物里没有那个路径） */
function abbrlinkSet(files) {
  const set = new Set();
  for (const f of files) {
    const parsed = fmOf(f);
    if (!parsed) continue;
    if (/^published:\s*false/m.test(parsed.fm)) continue;
    const a = get(parsed.fm, 'abbrlink');
    if (a) set.add(a);
  }
  return set;
}

/** 剥代码块与行内代码后，抽正文里的 /posts/<...>/ 链接 */
function extractLinks(body) {
  const stripped = body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '');
  const out = [];
  const re = /\/posts\/([A-Za-z0-9?]{1,16})\//g;
  let m;
  while ((m = re.exec(stripped))) out.push(m[1]);
  return out;
}

// ---- 判据自检：正反例取自真实事故 ----
selftest(GATE, [
  ['占位符 ??? 必须判死', () => extractLinks('见 [/posts/???/](x)').includes('???')],
  ['凭空猜的 abbrlink 必须被识别为链接', () => extractLinks('[/posts/bb8c2a6d/]').includes('bb8c2a6d')],
  ['真实 8 位 hex 必须被抽出', () => extractLinks('[/posts/7c2e9a41/]').includes('7c2e9a41')],
  ['代码块里的假链接必须被剥掉', () => extractLinks('```md\n[/posts/???/]\n```').length === 0],
  ['行内代码里的假链接必须被剥掉', () => extractLinks('`[/posts/bb8c2a6d/]`').length === 0],
  ['非 posts 路径不算内链', () => extractLinks('[/bangumis/] [/archives/]').length === 0],
  ['abbrlink 库必须排除草稿', () => {
    // 用一个临时目录验证，不碰真实文章
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'postlinks-'));
    try {
      fs.writeFileSync(path.join(dir, 'a.md'), '---\nabbrlink: aaaaaaaa\n---\n');
      fs.writeFileSync(path.join(dir, 'b.md'), '---\nabbrlink: bbbbbbbb\npublished: false\n---\n');
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => path.join(dir, f));
      const s = abbrlinkSet(files);
      return s.has('aaaaaaaa') && !s.has('bbbbbbbb');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }],
]);

const files = fs.readdirSync(POSTS).filter((f) => f.endsWith('.md')).map((f) => path.join(POSTS, f));
const published = files.filter((f) => {
  const parsed = fmOf(f);
  return parsed && !/^published:\s*false/m.test(parsed.fm);
});
scanAssert(GATE, '已发布文章数', published.length, 1);

const abbrs = abbrlinkSet(files);
const broken = [];
for (const f of published) {
  const parsed = fmOf(f);
  if (!parsed) continue;
  for (const link of extractLinks(parsed.body)) {
    if (!/^[0-9a-f]{8}$/.test(link)) {
      broken.push(`${path.basename(f)}: /posts/${link}/（非 8 位 hex，占位符或拼错）`);
    } else if (!abbrs.has(link)) {
      broken.push(`${path.basename(f)}: /posts/${link}/（abbrlink 库里不存在）`);
    }
  }
}

if (broken.length) {
  console.error(`[${GATE}] ${broken.length} 处内链无效 —— 发布前必须修：`);
  broken.forEach((b) => console.error('  - ' + b));
  process.exit(1);
}

seal(GATE, true, `[${GATE}] ${published.length} 篇已发布文章内链全部有效（abbrlink 库 ${abbrs.size} 个）`);
