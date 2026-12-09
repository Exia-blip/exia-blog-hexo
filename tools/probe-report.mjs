#!/usr/bin/env node
/**
 * 探针数据汇总：从 jsonl 算出「按触发来源分组」的到达率与延迟，落成 token 表。
 *
 * 为什么要有这一层：
 *   原始 jsonl 只能回答「某一次采样多快」。要回答「外部 dispatch 和 GitHub
 *   schedule 哪条链路存活率高」，必须先按 source 分组、把散点聚成轮次、
 *   再用间隔反推保留率。这套口径如果写在文章里手算，下次更新就得重算一遍，
 *   而且一定算错——所以口径固定在这个文件里，文章只引用 token。
 *
 * 三个口径陷阱（都踩过）：
 *   1) 一条「轮次」不是一行。一次采样会打 comment / article / site 三个 target，
 *      3 行属于同一轮。按行数算到达率会直接虚高 3 倍。
 *   2) 轮次聚合不能靠 run_id —— 早期记录没有这个字段（就是那 12 条），
 *      所以统一按「时间间隔 > 120s 切一轮」，两种记录都能算。
 *   3) timing 字段不同源不可合流。actions-log 导入的 17 条只有 total_ms
 *      且 timing=time_total，没有 ttfb_ms；新探针才有 ttfb_ms。
 *      混在一起算中位数，得出的是「两个不同指标的平均」，没有意义。
 *      => TTFB 统计只吃带 ttfb_ms 的行，其余单独归到 total-only。
 *
 * 用法：
 *   node tools/probe-report.mjs                        # 从 probe 分支拉最新
 *   node tools/probe-report.mjs --file x.jsonl         # 用本地文件
 *   node tools/probe-report.mjs --dry                  # 只打印，不写 json
 *
 * 产物：source/_data/probe-stats.json（tokens 供 scripts/events/probe-stats.js 注入）
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const RAW = 'https://raw.githubusercontent.com/Exia-blip/exia-blog-hexo/probe/waline/2026-12.jsonl';
const API_CONTENT =
  'https://api.github.com/repos/Exia-blip/exia-blog-hexo/contents/waline/2026-12.jsonl?ref=probe';
const OUT = path.join(ROOT, 'source', '_data', 'probe-stats.json');

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const fileArg = args.indexOf('--file');
const LOCAL = fileArg >= 0 ? args[fileArg + 1] : null;

// 各来源的「期望间隔」（秒）。只对自动化链路有意义；
// push / actions-log / 手测 dispatch 是人工或一次性触发，不参与保留率。
//
// 注意这里的「期望」不是同一类东西，这是两条链路不能直接对比的根源：
//   workflow_dispatch:external-cron 1800s = 那台外部机器的 crontab 承诺（Owner: 我自己）
//   schedule 3600s = GitHub 调度器承诺（Owner: 不是我）
// 所以 keep_pct 可以并排看（各自 vs 自己的承诺），
// 但 rounds / gap_med 不能并排看（分母不同源）。
//
// 键名必须是 github.event_name 的真实取值，不能简写成 dispatch ——
// 简写的那一版在这里躺了一小时：数据 9 行都在，五个 token 全是「—」，
// 表格看起来像「还没数据」，实际是统计器认不出自己的数据。见下方键名自检。
const EXPECTED = {
  'workflow_dispatch:external-cron': 1800,
  schedule: 3600,
};
const PROMISE_OWNER = {
  'workflow_dispatch:external-cron': '外部机器的 crontab',
  'workflow_dispatch:manual': '我点 Run workflow 的那一下',
  schedule: 'GitHub 调度器',
  push: '我 push 这个动作',
  'actions-log': '历史日志导入（一次性）',
};
// 轮次切分阈值：一轮三 target 在 2 秒内跑完，跨轮至少隔几分钟
const ROUND_GAP_S = 120;

function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// 最近秩法：小样本下比线性插值诚实——报出来的值一定真实出现过
function pct(a, p) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))];
}

async function load() {
  if (LOCAL) return readFileSync(LOCAL, 'utf8');

  // 优先走 API contents，再退回 raw。
  //
  // 原因：raw.githubusercontent 前面挂着一个不理会 query 的 CDN 缓存。
  // 2026-12-10 实测 —— 同一个时刻，raw 带 ?t=<时间戳> 和带 ?t= 都是 41 行，
  // API contents 是 47 行。刚 push 上去的那几个采样点在报表里不存在，
  // 而且没有任何东西提示你手上是旧数据。请求头写 Cache-Control: no-cache
  // 也没用，它不看。
  //
  // API 走公开仓库不需要 token（限流 60 次/小时，这个脚本一小时跑一次都不到）。
  if (!LOCAL) {
    try {
      const h = { Accept: 'application/vnd.github+json' };
      if (process.env.GH_PROBE_TOKEN) h.Authorization = `Bearer ${process.env.GH_PROBE_TOKEN}`;
      const r = await fetch(API_CONTENT, { headers: h });
      if (r.ok) {
        const j = await r.json();
        if (j.content) return Buffer.from(j.content, 'base64').toString('utf8');
      }
    } catch {
      /* 落下去走 raw */
    }
  }

  const r = await fetch(RAW, { headers: { 'Cache-Control': 'no-cache' } });
  if (!r.ok) throw new Error(`拉取 probe 数据失败：HTTP ${r.status}`);
  return r.text();
}

function parseRows(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      const r = JSON.parse(t);
      if (!r.ts) continue;
      r._t = Date.parse(r.ts);
      if (!Number.isFinite(r._t)) continue;
      rows.push(r);
    } catch {
      /* 坏行跳过，不因为一行脏数据全表报废 */
    }
  }
  return rows.sort((a, b) => a._t - b._t);
}

// 按时间间隔切轮次，返回每轮的首个时间戳（毫秒）
function roundStarts(rows) {
  const out = [];
  let last = null;
  for (const r of rows) {
    if (last === null || (r._t - last) / 1000 > ROUND_GAP_S) out.push(r._t);
    last = r._t;
  }
  return out;
}

function summarize(rows, source) {
  const starts = roundStarts(rows);
  const gaps = [];
  for (let i = 1; i < starts.length; i++) gaps.push(Math.round((starts[i] - starts[i - 1]) / 1000));

  // TTFB 只吃带 ttfb_ms 的行；其它的记 total-only，绝不混算
  const ttfbRows = rows.filter((r) => Number.isFinite(r.ttfb_ms));
  const totalOnly = rows.filter((r) => !Number.isFinite(r.ttfb_ms) && Number.isFinite(r.total_ms));

  const byTarget = {};
  for (const r of ttfbRows) {
    (byTarget[r.target] ||= []).push(r.ttfb_ms);
  }
  const ttfb = {};
  for (const [k, v] of Object.entries(byTarget)) {
    ttfb[k] = { n: v.length, med: median(v), p95: pct(v, 0.95) };
  }

  const exp = EXPECTED[source] ?? null;
  // 保留率 = 期望间隔 / 实际中位间隔。实际比期望密（重复触发）时截到 100%
  const gapMed = median(gaps) === null ? null : Math.round(median(gaps));
  const keep = exp && gapMed ? Math.min(100, Math.round((exp / gapMed) * 100)) : null;

  return {
    rows: rows.length,
    rounds: starts.length,
    first: rows.length ? new Date(rows[0]._t).toISOString() : null,
    last: rows.length ? new Date(rows[rows.length - 1]._t).toISOString() : null,
    gap_s: {
      n: gaps.length,
      med: gapMed,
      p95: gaps.length ? Math.round(pct(gaps, 0.95)) : null,
      max: gaps.length ? Math.round(Math.max(...gaps)) : null,
      min: gaps.length ? Math.round(Math.min(...gaps)) : null,
    },
    expected_s: exp,
    keep_pct: keep,
    ttfb_ms: ttfb,
    total_only_rows: totalOnly.length,
    total_ms: totalOnly.length ? { n: totalOnly.length, med: median(totalOnly.map((r) => r.total_ms)) } : null,
    failed_rows: rows.filter((r) => r.ok === false).length,
  };
}

const rows = parseRows(await load());
if (!rows.length) {
  console.error('[probe-report] 没有可用记录');
  process.exit(1);
}

// ---- workflow 自身的 state：这个文件里最重要的一个悖论 ----
//
// 如果 probe.yml 被 disable，它就不再跑，也就没人会重新生成这张表。
// 于是「表里写着 active」和「现在真的 active」是两件不同的事，
// 而这张表恰恰没有能力区分它们。
//
// 更硬的一层：CI 构建时没有 GH_PROBE_TOKEN（token 只放在外部机器），
// 所以默认生成的表在这一项上永远是「未知」。这不是数据缺失，
// 这是事实——一个跑在 CI 里的探针，无法证明自己还在被允许运行。
async function probeWorkflow() {
  const T = process.env.GH_PROBE_TOKEN;
  if (!T) return { known: false, why: '生成时无 GH_PROBE_TOKEN（CI 无法自证）' };
  try {
    const r = await fetch(
      'https://api.github.com/repos/Exia-blip/exia-blog-hexo/actions/workflows/probe.yml',
      {
        headers: {
          Authorization: `Bearer ${T}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      }
    );
    if (!r.ok) return { known: false, why: `查询失败 HTTP ${r.status}` };
    const j = await r.json();
    return { known: true, state: j.state, id: j.id, checked_at: new Date().toISOString() };
  } catch (e) {
    return { known: false, why: `请求异常：${e.message}` };
  }
}

const wf = await probeWorkflow();

// 无 source 字段的记录：永久无法归因（那时还没记这个字段）。
// 它们是这篇文章最硬的一条论据——字段缺失不可追补。
const unattributed = rows.filter((r) => !r.source);

// 分组键：source 一层，workflow_dispatch 再按 origin 切二层。
// 只按 source 切是不够的——外部 cron 和我手点 Run workflow 的 event_name 一模一样，
// 混在一组里，我多点几次就能把「外部链路到达率」刷到 100%。
function groupKey(r) {
  if (!r.source) return null;
  if (r.source !== 'workflow_dispatch') return r.source;
  return r.origin === 'external-cron' ? 'workflow_dispatch:external-cron' : 'workflow_dispatch:manual';
}

const groups = {};
for (const r of rows) {
  const k = groupKey(r);
  if (!k) continue;
  (groups[k] ||= []).push(r);
}

const sources = {};
for (const [k, v] of Object.entries(groups)) sources[k] = summarize(v, k);
if (unattributed.length) sources._unattributed = summarize(unattributed, '_unattributed');

// ---- 键名自检 ----
// 这个文件最容易出的错不是算错，是「键名和数据对不上」：
// EXPECTED 里写 dispatch，数据里存 workflow_dispatch，于是那组永远算不出保留率，
// 表格显示「—」，没有任何东西报错，看起来就像「还没攒够数据」。
// 判据：轮次 ≥ 2 却既不在 EXPECTED、也不在人工白名单里的组 = 认不出的来源。
// 注意这条只报警不 exit —— 新来源出现是正常事，硬退会让构建挂掉；
// 代价是它必须靠人看输出，和文章里讲的那批「静默」是同一类问题。
// ---- 键名自检（两个方向）----
//
// 这个文件最容易出的错不是算错，是「键名和数据对不上」：
// EXPECTED 里写 dispatch，数据里存 workflow_dispatch，于是那组永远算不出保留率，
// 表格显示一个「—」，没有任何东西报错，看起来就像「还没攒够数据」。
//
// 方向一：数据里出现、EXPECTED 和人工白名单都没有 → 认不出的来源
// 方向二：EXPECTED 里有、数据里 0 行，但存在一个名字很像的组 → 疑似键名写错
//
// 方向二才是真正踩过的那个。只查方向一，那个坑会完好无损地活下来。
// 同样只报警不 exit：新来源是正常事，硬退会让构建挂掉。代价是必须靠人看。
const MANUAL_SOURCES = new Set(['push', 'actions-log', 'workflow_dispatch:manual', '_unattributed']);
const unrecognized = Object.entries(sources)
  .filter(([k, v]) => !(k in EXPECTED) && !MANUAL_SOURCES.has(k) && v.rounds >= 2)
  .map(([k, v]) => `${k}（${v.rounds} 轮）`);

const mismatched = [];
// 比对的必须是「原始 source 取值」，不是分组键。
// 用分组键比会漏掉自己踩的那个坑：workflow_dispatch 被 groupKey 归进 :manual 后
// 落在白名单里，于是「EXPECTED 写 dispatch、数据存 workflow_dispatch」永远不会被发现。
const rawSources = new Set(rows.map((r) => r.source).filter(Boolean));
for (const k of Object.keys(EXPECTED)) {
  const src = k.split(':')[0];
  if (rawSources.has(src)) continue; // 这个 source 真的出现过
  const near = [...rawSources].filter((s) => s.includes(src) || src.includes(s));
  if (near.length) mismatched.push(`EXPECTED 有「${k}」，但数据里只有 ${near.join(' / ')} —— 疑似键名写错`);
}

// 「无记录」和「0 轮」必须分开说。它们都曾经在表格里显示成「—」，
// 但修复动作完全不同：前者要查链路跑没跑过／键名对不对，后者要查触发是否被丢。
const statusOf = (v) => {
  if (!v) return '无记录（链路没跑过，或键名对不上）';
  if (v.rounds === 0) return '有记录但未成轮';
  return `${v.rounds} 轮`;
};

const start = new Date(rows[0]._t);
const end = new Date(rows[rows.length - 1]._t);
const days = (end - start) / 86400000;

const num = (v, unit = '') => (v === null || v === undefined ? '—' : `${v}${unit}`);
const fixed = (v, d = 1, unit = '') => (v === null || v === undefined ? '—' : `${v.toFixed(d)}${unit}`);
const g = (k) => sources[k] || null;

const d = g('workflow_dispatch:external-cron');
const s = g('schedule');
const m = g('workflow_dispatch:manual');

// token 表：键名全部带 PROBE_ 前缀，overview-stats.js 会跳过它们
const tokens = {
  PROBE_GENERATED: end.toISOString().slice(0, 10),
  PROBE_GENERATED_AT: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
  PROBE_WINDOW_START: start.toISOString().slice(0, 10),
  PROBE_WINDOW_END: end.toISOString().slice(0, 10),
  PROBE_WINDOW_DAYS: fixed(days),
  PROBE_ROWS_TOTAL: String(rows.length),
  PROBE_ROWS_UNATTR: String(unattributed.length),
  PROBE_UNATTR_RATIO: String(Math.round((unattributed.length / rows.length) * 100)),

  PROBE_WF_STATE: wf.known ? wf.state : '未知',
  PROBE_WF_CHECKED: wf.known ? wf.checked_at.slice(0, 16).replace('T', ' ') + ' UTC' : '从未查过',
  PROBE_WF_WHY: wf.known ? '查询于生成时刻，非实时' : wf.why,

  PROBE_DISPATCH_ROUNDS: statusOf(d),
  PROBE_DISPATCH_GAP_MED: d ? num(d.gap_s.med, 's') : '—',
  PROBE_DISPATCH_GAP_P95: d ? num(d.gap_s.p95, 's') : '—',
  PROBE_DISPATCH_KEEP: d ? num(d.keep_pct, '%') : '—',

  PROBE_SCHEDULE_ROUNDS: statusOf(s),
  PROBE_SCHEDULE_GAP_MED: s ? num(s.gap_s.med, 's') : '—',
  PROBE_SCHEDULE_GAP_P95: s ? num(s.gap_s.p95, 's') : '—',
  PROBE_SCHEDULE_KEEP: s ? num(s.keep_pct, '%') : '—',

  // 手测轮次单独出：它不进任何保留率，但不能从表里消失——
  // 读者需要知道「dispatch 那 9 行里有多少是我为了测试点的」
  PROBE_MANUAL_ROUNDS: m ? String(m.rounds) : '0',

  PROBE_COMMENT_TTFB_DISPATCH:
    d && d.ttfb_ms.comment ? num(Math.round(d.ttfb_ms.comment.med), 'ms') : '—',
  PROBE_COMMENT_TTFB_SCHEDULE:
    s && s.ttfb_ms.comment ? num(Math.round(s.ttfb_ms.comment.med), 'ms') : '—',

  PROBE_TOTALONLY_ROWS: String(rows.filter((r) => !Number.isFinite(r.ttfb_ms) && Number.isFinite(r.total_ms)).length),
  PROBE_FAILED_ROWS: String(rows.filter((r) => r.ok === false).length),
};

const payload = {
  _note:
    '由 tools/probe-report.mjs 生成，勿手改。tokens 由 scripts/events/probe-stats.js 在 exit 阶段注入文章里的 @@PROBE_*@@ 占位符。',
  generated: new Date().toISOString(),
  window: { start: start.toISOString(), end: end.toISOString(), days: Number(days.toFixed(2)) },
  rows_total: rows.length,
  rows_unattributed: unattributed.length,
  expected_s: EXPECTED,
  promise_owner: PROMISE_OWNER,
  workflow: wf,
  // 哪些格子可以并排看、哪些一并不排就是在胡说。写进 payload 是为了
  // 让下一次读这张表的人（包括三个月后的我）不用重新推一遍。
  comparable: {
    keep_pct: true, // 各自 vs 自己的承诺 → 可比
    rounds: false, // dispatch 30min vs schedule 60min，轮次数不同源
    gap_med: false, // 同上；并排只会得出「dispatch 更勤」这种废话
    why: 'keep_pct 的分母是各自的承诺；rounds 与 gap_med 的分母是各自的配置间隔，不同源',
  },
  round_gap_s: ROUND_GAP_S,
  sources,
  // 空数组 = 键名和数据对上了。非空 = 统计器认不出某个来源，那组的保留率会永远「—」
  unrecognized_sources: unrecognized,
  mismatched_sources: mismatched,
  tokens,
};

// ---- 控制台表格 ----
console.log(
  `[probe-report] ${rows.length} 行 / ${Object.values(sources).reduce((a, x) => a + x.rounds, 0)} 轮 / ` +
    `${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)}（${days.toFixed(1)} 天）`
);
console.log(`[probe-report] 无来源标记：${unattributed.length} 行（${tokens.PROBE_UNATTR_RATIO}%），永久无法归因`);
console.log(
  `[probe-report] workflow state：${wf.known ? wf.state + '（查于 ' + tokens.PROBE_WF_CHECKED + '）' : '未知 —— ' + wf.why}`
);
if (unrecognized.length) {
  console.error(`[probe-report] !! 认不出的来源：${unrecognized.join('、')}`);
  console.error('[probe-report] !! 这些组的保留率会永远是「—」，但不会有任何东西报错');
}
for (const x of mismatched) console.error(`[probe-report] !! 键名疑似写错：${x}`);

const head = ['source', '轮次', '间隔中位', '间隔p95', '保留率', 'comment TTFB', '失败'];
const body = Object.entries(sources).map(([k, v]) => [
  k,
  v.rounds,
  v.gap_s.med === null ? '—' : v.gap_s.med + 's',
  v.gap_s.p95 === null ? '—' : v.gap_s.p95 + 's',
  v.keep_pct === null ? '—' : v.keep_pct + '%',
  v.ttfb_ms.comment ? Math.round(v.ttfb_ms.comment.med) + 'ms' : '—',
  v.failed_rows,
]);
const w = head.map((h, i) => Math.max(h.length, ...body.map((r) => String(r[i]).length)));
const line = (r) => r.map((c, i) => String(c).padEnd(w[i])).join('  ');
console.log('\n' + line(head));
console.log(w.map((x) => '-'.repeat(x)).join('  '));
for (const r of body) console.log(line(r));

console.log('\n[probe-report] token：');
for (const [k, v] of Object.entries(tokens)) console.log(`  @@${k}@@  →  ${v}`);

if (DRY) {
  console.log('\n[probe-report] --dry：未写文件');
} else {
  const dir = path.dirname(OUT);
  if (!existsSync(dir)) throw new Error(`目录不存在：${dir}`);
  writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');
  console.log(`\n[probe-report] 已写 ${path.relative(ROOT, OUT)}`);
}
