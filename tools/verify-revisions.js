/**
 * 发布前闸门：结论变更台账（source/_data/revisions.yml）必须可被构建期消费。
 *
 * 为什么单列一道闸门：revisions.yml 是纯数据，写坏了（YAML 缩进错、post 拼错、
 * commit 手滑）Hexo 不会报错——helper 里 try/catch 一吞就返回 0，文章页静默丢掉
 * 「本文修订 N 次」。这跟「闸门只检查自己关心的文件类型 = 没闸门」是同一类问题：
 * 消费端容错越厚，越需要生产端把关。
 *
 * 断言：
 *   1) YAML 能解析、entries 非空（空数组 = 台账被清空，不可用「没有错误」蒙混）
 *   2) 每条 date / post / commit / kind / claim / now / cause / status 齐全
 *   3) commit 是 6~40 位 hex（支持短 SHA）
 *   4) post 指向 source/_posts 下真实存在的 .md
 *   5) kind / status 在约定枚举内
 *   6) 每篇生成页上「修订 N 次」的 N 与台账计数一致（用产物反向验一次消费端）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const YAML = require('js-yaml');
const { selftest, scanAssert, seal } = require('./lib/gate');

const GATE = 'verify-revisions';
const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'source/_data/revisions.yml');
const POSTS_DIR = path.join(ROOT, 'source/_posts');
const PUB_POSTS = path.join(ROOT, 'public/posts');

const fail = [];

function problems(data, slugs) {
  const out = [];
  if (!data || typeof data !== 'object') return ['台账解析结果不是对象'];
  const entries = data.entries;
  if (!Array.isArray(entries)) return ['台账缺 entries 数组'];
  if (entries.length === 0) return ['台账 entries 为空'];

  const KINDS = new Set(['归因错误', '事实错误', '数值编造', '机制误判', '口径失准']);
  const STATUS = new Set(['settled', 'open']);
  const required = ['date', 'post', 'commit', 'kind', 'claim', 'now', 'cause', 'status'];

  entries.forEach((e, i) => {
    const tag = `第 ${i + 1} 条`;
    if (!e || typeof e !== 'object') {
      out.push(`${tag}: 不是映射`);
      return;
    }
    for (const k of required) {
      if (e[k] === undefined || e[k] === null || String(e[k]).trim() === '') out.push(`${tag}: 缺 ${k}`);
    }
    if (!/^[0-9a-f]{6,40}$/i.test(String(e.commit || ''))) out.push(`${tag}: commit 不是 hex SHA`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.date || ''))) out.push(`${tag}: date 不是 ISO 日期`);
    if (e.post && !slugs.has(String(e.post))) out.push(`${tag}: post 指向不存在的文章 ${e.post}`);
    if (e.kind && !KINDS.has(e.kind)) out.push(`${tag}: kind 不在枚举内 ${e.kind}`);
    if (e.status && !STATUS.has(e.status)) out.push(`${tag}: status 不在枚举内 ${e.status}`);
  });
  return out;
}

if (!fs.existsSync(DATA)) {
  console.error(`[${GATE}] ${DATA} 不存在`);
  process.exit(1);
}

const slugs = new Set(
  fs.readdirSync(POSTS_DIR).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/i, ''))
);
let data;
try {
  data = YAML.load(fs.readFileSync(DATA, 'utf8'));
} catch (e) {
  console.error(`[${GATE}] 台账 YAML 解析失败：${e.message}`);
  process.exit(1);
}

// 判据自检：拿真实台账做基座，定向变异证明每条判据会红
const sampleEntries = JSON.parse(JSON.stringify(data.entries || []));
selftest(GATE, [
  ['真实台账必须有 entries 且非空', () => Array.isArray(data.entries) && data.entries.length > 0],
  ['基座本身 0 问题', () => problems(data, slugs).length === 0],
  ['删掉 commit 必须报', () => {
    const m = JSON.parse(JSON.stringify(data));
    delete m.entries[0].commit;
    return problems(m, slugs).some((x) => x.includes('缺 commit'));
  }],
  ['commit 写非 hex 必须报', () => {
    const m = JSON.parse(JSON.stringify(data));
    m.entries[0].commit = 'not-a-sha';
    return problems(m, slugs).some((x) => x.includes('commit 不是 hex'));
  }],
  ['post 指向不存在的文章必须报', () => {
    const m = JSON.parse(JSON.stringify(data));
    m.entries[0].post = 'no-such-post-xyz';
    return problems(m, slugs).some((x) => x.includes('不存在的文章'));
  }],
  ['kind 写错必须报', () => {
    const m = JSON.parse(JSON.stringify(data));
    m.entries[0].kind = '随便写的';
    return problems(m, slugs).some((x) => x.includes('kind 不在枚举'));
  }],
  ['空 entries 必须报（清空台账是最省事的让闸门变绿的办法）', () =>
    problems({ entries: [] }, slugs).some((x) => x.includes('为空'))],
  ['基座未被自检改动', () => JSON.stringify(data.entries) === JSON.stringify(sampleEntries)],
]);

fail.push(...problems(data, slugs));

// 反向验消费端：产物里每篇的「修订 N 次」必须等于台账对该 slug 的计数。
// 只查台账里出现过的 slug（其余文章本来就不该有这个徽标）。
let checkedPages = 0;
const expected = new Map();
for (const e of data.entries) expected.set(e.post, (expected.get(e.post) || 0) + 1);

if (fs.existsSync(PUB_POSTS)) {
  for (const [slug, count] of expected) {
    // 由 abbrlink 找产物目录：文章源文件的 abbrlink 就是目录名
    const src = path.join(POSTS_DIR, `${slug}.md`);
    if (!fs.existsSync(src)) continue;
    const abbr = (fs.readFileSync(src, 'utf8').match(/^abbrlink:\s*([0-9a-f]{8})\s*$/m) || [])[1];
    if (!abbr) continue;
    const htmlFile = path.join(PUB_POSTS, abbr, 'index.html');
    if (!fs.existsSync(htmlFile)) {
      fail.push(`${slug}: 产物页 public/posts/${abbr}/index.html 不存在`);
      continue;
    }
    const html = fs.readFileSync(htmlFile, 'utf8');
    const m = html.match(/本文修订\s*(\d+)\s*次/);
    if (!m) {
      fail.push(`${slug}: 文章页缺「修订 ${count} 次」标记`);
    } else if (Number(m[1]) !== count) {
      fail.push(`${slug}: 文章页显示修订 ${m[1]} 次，台账实际 ${count} 次`);
    }
    checkedPages++;
  }
}
scanAssert(GATE, '台账对应的产物页', checkedPages, expected.size);

const ok = fail.length === 0;
if (!ok) {
  console.error(`[${GATE}] ${fail.length} 处问题，拒绝发布：`);
  for (const line of fail.slice(0, 10)) console.error('  ' + line);
}
seal(
  GATE,
  ok,
  `[${GATE}] 通过：台账 ${data.entries.length} 条字段合法；${checkedPages} 篇修订标记与台账一致`
);
if (!ok) process.exit(1);
