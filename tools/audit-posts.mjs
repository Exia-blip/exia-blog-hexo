/**
 * 84 篇的更新优先级排序
 *
 * 为什么要有这个脚本：
 *   "哪些文章该先改"如果只靠人脑记，加一篇新文章就废了。
 *   判据必须是可计算的，排序才能重跑。
 *
 * 四档判据（按"读者照做会不会做错"降序）：
 *   P0 结论分叉：同主题的多篇文章互不引用、结论不一致。读者按旧的那篇做会做错。
 *                主题分叉靠人判定（机器不知道哪两篇讲同一件事），记在
 *                source/_data/post-conflicts.yml，本脚本只做校验和渲染。
 *   P1 数字过期：正文写了「N 篇 / N 个文件 / N MB」，而这处没有对应 token。
 *                这类数字会随新文章和构建变化，手抄必烂。
 *   P2 孤岛：出链 0 且入链 0。内容在，但读者从任何地方都到不了。
 *   P3 待收口：作者自己承认结论没下完。判据是「待观察项章节里有条目没写结论」
 *              或「等一周再写 / 尚未决定」这类承诺句式，不是裸字符串。
 *              裸词会误报：正文里「边缘节点尚未完全同步」是副词用法，
 *              总纲里「引用"待观察"这个词来讨论判据」是提到而非使用。
 *
 * 用法：
 *   node tools/audit-posts.mjs            # 分档清单
 *   node tools/audit-posts.mjs --json     # 机器可读
 *   node tools/audit-posts.mjs --check    # 只跑 P0，有分叉 exit 1（可挂 CI）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POSTS = path.join(ROOT, 'source', '_posts');
const CONFLICTS = path.join(ROOT, 'source', '_data', 'post-conflicts.yml');

// exit 阶段注入的 token 名，用于判断「这处数字是不是已经交给构建期了」。
// 与 scripts/events/overview-stats.js 的 buildStats() 返回值对应；
// PROBE_ 前缀由 probe-stats.js 注入，同样算自动化。
const KNOWN_TOKENS = /@@(SITE_|IMG_|MAX_IMG_|POST_COUNT|HEXO_VER|THEME_VER|NODE_VER|BUILD_DATE|ABBRLINK_VER|SEARCHDB_VER|OFFLINE_VER|BANGUMI_VER|PUG_VER|STYLUS_VER|MDIT_VER|PROBE_)/;

const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');
const CHECK_ONLY = argv.includes('--check');

function listPosts() {
  return fs
    .readdirSync(POSTS)
    .filter((f) => f.endsWith('.md'))
    .map((file) => {
      const raw = fs.readFileSync(path.join(POSTS, file), 'utf8');
      const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      const fm = fmMatch ? fmMatch[1] : '';
      const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
      const get = (k) => {
        const m = fm.match(new RegExp(`^${k}:\\s*(.+)$`, 'm'));
        return m ? m[1].replace(/^['"]|['"]$/g, '').trim() : '';
      };
      return {
        file,
        abbr: get('abbrlink'),
        title: get('title'),
        date: get('date'),
        published: !/^published:\s*false/m.test(fm),
        body,
      };
    });
}

/**
 * 「这处数字是不是已经过期」——只认一种：
 *   正文声称本站当前有 N 篇，且 N 与构建后的真实篇数不符，且这一篇没有口径锚点。
 *
 * 为什么不能简单匹配「N 篇」：
 *   第一版就是这么写的，30 条命中里真过期不到 5 条，其余全是误报 ——
 *   `500 篇时碰撞概率` 是生日悖论的数学示例、`64MB` 是显卡显存规格、
 *   `26 个文件` 是主题 diff 里一次性的事实。误报率 80% 的闸门比没有更糟：
 *   人会开始忽略它，然后真的过期也看不见。
 *
 * 三道关，全过才算：
 *   (a) 附近有「本站 / 站上 / 现在 / 已有 / 全站 / 累计」这类指向当下的措辞
 *   (b) 这一篇没有口径锚点（有锚点的快照本来就说明「不是当前值」）
 *   (c) 数字与真实篇数不符（相等的没理由改）
 */
function staleCount(body, realPosts) {
  // 豁免只认「锚点声明」本身，不认「提到这四个字」。
  // 判据写成 /口径锚点/ 时，讨论这个机制的文章会自动免疫——
  // 有一篇讲锚点滥用的文章正好因此被豁免，表格里的过期数字逃过了检查。
  const decl = body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '');
  // 锚点声明允许带日期注解：**口径锚点（2026-12-06）**：
  if (/\*\*口径锚点[^*]*\*\*\s*[：:]/.test(decl)) return []; // 已声明是快照，不算过期
  // 先剥代码块、行内代码与引用块：代码和引用里的数字不是本文叙述，不能当过期数字。
  // 这一条是被自己的自检代码块误报后补上的——审计脚本正文里就写着
  // 「站上已有 56 篇」，剥不掉就会被自己扫中。
  const text = body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/^>\s?.*$/gm, '')
    .replace(/「[^」\n]{0,80}」/g, '')
    .replace(/"[^"\n]{0,80}"/g, '');
  const hits = [];
  const re = /(\d{1,4})\s*篇/g;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 20), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 8);
    // 必须紧贴指向当下的措辞，中间不隔标点 —— 隔着逗号的「搜索只有 3 篇」是标签计数，
    // 不是全站规模，不能算。
    // 「本站 / 站上 / 全站 / 累计 / 已有」才明确指全站规模。
    // 「现在」不能算 —— 「现在 3 篇」说的是某个标签下的文章数，实测误报过。
    if (!/(本站|站上|全站|累计|已有)[^，。；、]{0,4}$/.test(before)) continue;
    if (/^(时|以下|以内|以上|左右)/.test(after)) continue; // 「500 篇时」是假设，不是现状
    const n = Number(m[1]);
    if (n === realPosts) continue;
    hits.push(`${m[0]}（实际 ${realPosts}）`);
  }
  return [...new Set(hits)];
}

/**
 * 自检：判据本身必须被证伪过。
 * 三个正例（必须命中）与四个反例（必须不命中）都取自本站真实误报，
 * 不是构造的玩具样本。任何一条不符，闸门当场失败。
 */
function selftest() {
  const real = 84;
  const cases = [
    ['站上已有 56 篇，读者看完一篇就走', 1, '正例：指代当下且不等'],
    ['本站 29 篇全是手填的，所以校验必须自己写', 1, '正例：本站直述'],
    ['现在 @@POST_COUNT@@ 篇已经进第二行', 0, '反例：token 注入，不是手抄'],
    ['按生日悖论算碰撞概率：500 篇时至少一次碰撞的概率是', 0, '反例：500 篇时是假设'],
    ['`搜索` 只有 3 篇、`硬件` 3 篇', 0, '反例：标签计数不是全站规模'],
    ['内容量还会增长：现在 3 篇但明显会写成一个系列', 0, '反例：现在 N 篇说的是标签，不是全站'],
    ['站上真实是 44 篇（这篇发布后变成 45 篇）', 1, '正例：历史规模，确实过期'],
    ['> **口径锚点**：站上已有 56 篇是快照', 0, '反例：已声明是快照'],
    ['「口径锚点」这四个字会让整篇豁免，所以站上已有 56 篇没被报', 1, '正例：提到机制不等于声明'],
    ['```md\n> **口径锚点**：站上已有 56 篇是快照\n```', 0, '反例：代码块里的锚点示例不算声明'],
    ['> **口径锚点（2026-12-06）**：17 篇是实测快照', 0, '反例：带日期注解的锚点声明'],
    ['```js\n[\'站上已有 56 篇，读者看完一篇就走\', 1]\n```', 0, '反例：代码块里的自检用例'],
    ['`站上已有 56 篇` 是判据例子，不是本文叙述', 0, '反例：行内代码'],
    ['> 别处原文：站上已有 56 篇，读者看完就走', 0, '反例：引用块里的别人数字'],
    ['报一条「站上已有 56 篇」过期', 0, '反例：中文引号里的引用'],
  ];
  const fail = [];
  for (const [body, want, why] of cases) {
    const got = staleCount(body, real).length;
    const ok = want === 0 ? got === 0 : got > 0;
    if (!ok) fail.push(`${why}：期望 ${want === 0 ? '不命中' : '命中'}，实际 ${got}`);
  }
  if (fail.length) {
    console.error('[audit-posts] 判据自检失败 —— 先修判据，别看下面的清单');
    fail.forEach((f) => console.error('  - ' + f));
    process.exit(1);
  }
}

/**
 * P3 判据：作者自己承认结论没下完。两条独立信号，都不是裸字符串。
 *
 * 信号一：有「待观察」章节标题，且该章节内没有任何「已定性 / 已收口 / 复核结论」。
 *         收口后章节还在（快照不能删），但每条都写了结论，就不算待办。
 * 信号二：承诺句式「等一周再 / 尚未决定 / 等数据再」。
 *         先剥掉引号和代码块——引用别人的词不算自己的待办。
 *
 * 为什么不能用裸词匹配：df2fa4a2 的「边缘节点尚未完全同步」是副词，
 * 总纲的「引用"待观察"这个词来讨论判据」是提到而非使用。
 * 第一版就是裸匹配，四篇里两篇是误报。
 */
function pendingItems(body) {
  const hits = [];
  const lines = body.split(/\r?\n/);

  // 信号一：待观察章节，且整节没有收口标记
  for (let i = 0; i < lines.length; i++) {
    if (!/^#{1,4}\s/.test(lines[i]) || !/待观察/.test(lines[i])) continue;
    const section = [];
    for (let j = i + 1; j < lines.length && !/^#{1,4}\s/.test(lines[j]); j++) {
      section.push(lines[j]);
    }
    if (!/已定性|已收口|已结案|复核结论/.test(section.join('\n'))) {
      hits.push('待观察章节未收口');
    }
  }

  // 信号二：承诺句式。先剥代码块、行内代码、引号，再匹配——引用与示例不算待办。
  // 代码块必须最先剥：判据自己的正则示例就写在 ```js 里，漏了会自指命中。
  const stripped = body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]{0,80}`/g, '')
    .replace(/"[^"\n]{0,60}"/g, '')
    .replace(/「[^」\n]{0,60}」/g, '');
  const promises = stripped.match(/等一周(?:再|后|才|写|补)|尚未决定|尚待决定|等数据(?:再|才)/g) || [];
  for (const p of promises) hits.push(p);

  return [...new Set(hits)];
}

function pendingSelftest() {
  const cases = [
    ['## 七、待观察项\n\n1. **冷启动**——还没测。', 1, '正例：待观察章节无结论'],
    ['这条等一周再写，现在还没数据。', 1, '正例：承诺句式'],
    ['决定尚未决定，先留着。', 1, '正例：尚未决定'],
    ['边缘节点尚未完全同步造成的，所以定位边界至少跑两轮。', 0, '反例：尚未是副词（df2fa4a2 真实误报）'],
    ['脚本把这篇也扫进了 P3，因为正文里出现了"待观察 / 等一周"这类字样', 0, '反例：引用词（总纲真实误报）'],
    ['## 七、待观察项的复核\n\n1. x——已定性：不碰。', 0, '反例：章节已逐条定性'],
    ['**六项正常，五项待观察，零项需要处理。**（这是原判，后续定性见上。）', 0, '反例：结论句里的历史快照标注'],
    ['`等一周再写` 是判据里的例句，不是本文待办。', 0, '反例：行内代码里的例句'],
    ['```js\n/待观察|等一周|尚未决定/\n```', 0, '反例：代码块里的判据正则'],
  ];
  const fail = [];
  for (const [body, want, why] of cases) {
    const got = pendingItems(body).length;
    const ok = want === 0 ? got === 0 : got > 0;
    if (!ok) fail.push(`${why}：期望 ${want === 0 ? '不命中' : '命中'}，实际 ${got}`);
  }
  if (fail.length) {
    console.error('[audit-posts] P3 判据自检失败 —— 先修判据');
    fail.forEach((f) => console.error('  - ' + f));
    process.exit(1);
  }
}

/**
 * P1b 机制描述过期：正文用**现在时**陈述一个已经改掉的事实。
 *
 * 为什么单独加这一类：
 *   2026-12-13 把 atom.xml 从全文改成摘要后，两篇老文章仍写着「content:encoded
 *   是全文」。P1 数字判据查不到（没有数字），P0 分叉也查不到（主题不同），
 *   六道闸门全绿，但读者照那两篇的描述去接 RSS 会做错。
 *
 * 窄判据：只认「已变更机制表」里登记过的模式，按句判断，且句内有时间限定
 * （当时 / 已改 / 快照 / 具体日期）就豁免。不认泛化的「是全文」——那是
 * search.xml 等仍然成立的机制。每次机制反转都要往表里加一条并写清日期。
 */
const MECHANISM_FACTS = [
  {
    id: 'atom-full-content',
    since: '2026-12-13',
    pattern: /atom\.xml|content:encoded/,
    also: /全文/,
    // 句中的时间限定 = 作者已标「历史快照」，不是拿旧机制当现状讲
    safe: /当时|原先|原来|曾是|已改|改成|改摘要|2026-12-13|12-13|快照|旧版|以前|原本|曾经/,
  },
];

function staleMechanism(body) {
  // 剥代码块（里面的例句是判据讨论，不是本文陈述）；不剥行内代码——
  // `atom.xml` / `content:encoded` 本来就该用反引号写，剥了反而抓不到真句。
  const text = body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/「[^」\n]{0,120}」/g, '')
    .replace(/"[^"\n]{0,120}"/g, '');
  const hits = [];
  for (const sentence of text.split(/[。！？\n]/)) {
    for (const fact of MECHANISM_FACTS) {
      if (!fact.pattern.test(sentence) || !fact.also.test(sentence)) continue;
      if (fact.safe.test(sentence)) continue;
      hits.push(`${fact.id}（${fact.since} 起已变更）`);
    }
  }
  return [...new Set(hits)];
}

function mechanismSelftest() {
  const cases = [
    ['但 `atom.xml` 的 `content:encoded` 是全文，`search.xml` 存全部文章的原始正文。', 1, '正例：gate-selftest 改前原句'],
    ['`atom.xml` 的 `content:encoded` 是**全文**，订阅器里直接能看到。', 1, '正例：probe 改前原句'],
    ['但当时 `atom.xml` 的 `content:encoded` 输出全文，2026-12-13 起 feed 已改摘要。', 0, '反例：已标时间与变更后状态'],
    ['`atom.xml` 当时的 `content:encoded` 是**全文**（2026-12-13 起已改摘要）。', 0, '反例：probe 改后原句'],
    ['`search.xml` 存的是全部文章的原始正文，订阅器里搜得到。', 0, '反例：search.xml 现在仍是全文'],
    ['「`atom.xml` 的 content:encoded 是全文」这句话出现在老文章里。', 0, '反例：引号里是引用，不是本文陈述'],
    ['```md\n`atom.xml` 的 content:encoded 是全文\n```', 0, '反例：代码块里的例句'],
    ['原记「改摘要能降一个数量级」，当时决定不做——全文输出对 RSS 读者有用。', 0, '反例：健康报告已有快照标记'],
  ];
  const fail = [];
  for (const [body, want, why] of cases) {
    const got = staleMechanism(body).length;
    const ok = want === 0 ? got === 0 : got > 0;
    if (!ok) fail.push(`${why}：期望 ${want === 0 ? '不命中' : '命中'}，实际 ${got}`);
  }
  if (fail.length) {
    console.error('[audit-posts] P1b 判据自检失败 —— 先修判据');
    fail.forEach((f) => console.error('  - ' + f));
    process.exit(1);
  }
}

selftest();
pendingSelftest();
mechanismSelftest();

function linkStats(posts) {
  const abbrs = new Set(posts.map((p) => p.abbr).filter(Boolean));
  const outbound = new Map();
  const inbound = new Map([...abbrs].map((a) => [a, 0]));

  for (const p of posts) {
    const refs = new Set();
    for (const m of p.body.matchAll(/\/posts\/([a-z0-9]{8})\//g)) {
      if (abbrs.has(m[1]) && m[1] !== p.abbr) refs.add(m[1]);
    }
    outbound.set(p.abbr, refs);
    for (const r of refs) inbound.set(r, (inbound.get(r) || 0) + 1);
  }
  return { outbound, inbound };
}

function loadConflicts() {
  if (!fs.existsSync(CONFLICTS)) return [];
  const text = fs.readFileSync(CONFLICTS, 'utf8');
  const groups = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const head = line.match(/^\s*-\s*abbrs:\s*(.+)$/);
    if (head) {
      if (cur) groups.push(cur);
      cur = { abbrs: head[1].split(',').map((s) => s.trim()).filter(Boolean), note: '' };
    } else if (cur && /^\s*note:/.test(line)) {
      cur.note = line.replace(/^\s*note:\s*/, '').replace(/^['"]|['"]$/g, '');
    }
  }
  if (cur) groups.push(cur);
  return groups;
}

// ---------- 分档 ----------

const posts = listPosts().filter((p) => p.published);
const byAbbr = new Map(posts.map((p) => [p.abbr, p]));
const { outbound, inbound } = linkStats(posts);
const conflicts = loadConflicts();

const P0 = [];
for (const g of conflicts) {
  const missing = g.abbrs.filter((a) => !byAbbr.has(a));
  if (missing.length) {
    P0.push({ kind: '配置失效', detail: `post-conflicts.yml 里的 ${missing.join(',')} 不在已发布文章里`, group: g });
    continue;
  }
  // 组内任意两篇互不引用 → 读者读完一篇就断了，且可能拿到旧结论
  const naked = [];
  for (let i = 0; i < g.abbrs.length; i++) {
    for (let j = i + 1; j < g.abbrs.length; j++) {
      const a = g.abbrs[i];
      const b = g.abbrs[j];
      if (!outbound.get(a)?.has(b) && !outbound.get(b)?.has(a)) naked.push(`${a} ↔ ${b}`);
    }
  }
  if (naked.length) P0.push({ kind: '结论分叉', detail: `互不引用：${naked.join(' / ')}`, group: g });
}

const P1 = [];
const P2 = [];
const P3 = [];
const REAL_POSTS = posts.length;

for (const p of posts) {
  const nums = staleCount(p.body, REAL_POSTS);
  const mechanisms = staleMechanism(p.body);
  if (nums.length || mechanisms.length) {
    P1.push({ abbr: p.abbr, title: p.title, detail: [...nums, ...mechanisms].join(' / ') });
  }

  const out = outbound.get(p.abbr)?.size || 0;
  const inb = inbound.get(p.abbr) || 0;
  if (out === 0 && inb === 0) P2.push({ abbr: p.abbr, title: p.title, detail: '出链 0 / 入链 0' });

  const pending = pendingItems(p.body);
  if (pending.length) P3.push({ abbr: p.abbr, title: p.title, detail: pending.join('；') });
}

P1.sort((a, b) => b.detail.split('/').length - a.detail.split('/').length);

if (JSON_OUT) {
  console.log(JSON.stringify({ P0, P1, P2, P3, totals: { posts: posts.length } }, null, 1));
  process.exit(0);
}

const pad = (s, n) => String(s).padEnd(n);

console.log(`扫描 ${posts.length} 篇已发布文章\n`);

console.log(`## P0 结论分叉（${P0.length}）— 读者按旧文做会做错`);
P0.forEach((r) => console.log(`  ${r.kind}｜${r.detail}${r.group?.note ? `\n      ${r.group.note}` : ''}`));
if (!P0.length) console.log('  （无）');

console.log(`\n## P1 数字过期（${P1.length}）— 手抄的全局口径，会随构建变`);
P1.forEach((r) => console.log(`  ${r.abbr} ${pad(String(r.title).slice(0, 26), 28)} ${r.detail}`));

console.log(`\n## P2 孤岛（${P2.length}）— 出链入链都是 0`);
P2.forEach((r) => console.log(`  ${r.abbr} ${String(r.title).slice(0, 40)}`));

console.log(`\n## P3 待收口（${P3.length}）— 结论没下完，先别动`);
P3.forEach((r) => console.log(`  ${r.abbr} ${pad(String(r.title).slice(0, 26), 28)} ${r.detail}`));

if (CHECK_ONLY) {
  const hard = P0.filter((r) => r.kind === '结论分叉' || r.kind === '配置失效');
  if (hard.length) {
    console.error(`\n[audit-posts] ${hard.length} 处分叉未收口`);
    process.exit(1);
  }
  console.log('\n[audit-posts] 无结论分叉');
}
