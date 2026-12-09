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
const OUT = path.join(ROOT, 'source', '_data', 'probe-stats.json');

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const fileArg = args.indexOf('--file');
const LOCAL = fileArg >= 0 ? args[fileArg + 1] : null;

// 各来源的「期望间隔」（秒）。只对自动化链路有意义；
// push / manual / actions-log 是人工或一次性导入，不参与保留率。
const EXPECTED = {
  dispatch: 1800, // 外部 cron 每 30 分钟
  schedule: 3600, // probe.yml 每小时（仅作备胎）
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

// 无 source 字段的记录：永久无法归因（那时还没记这个字段）。
// 它们是这篇文章最硬的一条论据——字段缺失不可追补。
const unattributed = rows.filter((r) => !r.source);
const groups = {};
for (const r of rows) {
  if (!r.source) continue;
  (groups[r.source] ||= []).push(r);
}

const sources = {};
for (const [k, v] of Object.entries(groups)) sources[k] = summarize(v, k);
if (unattributed.length) sources._unattributed = summarize(unattributed, '_unattributed');

const start = new Date(rows[0]._t);
const end = new Date(rows[rows.length - 1]._t);
const days = (end - start) / 86400000;

const num = (v, unit = '') => (v === null || v === undefined ? '—' : `${v}${unit}`);
const fixed = (v, d = 1, unit = '') => (v === null || v === undefined ? '—' : `${v.toFixed(d)}${unit}`);
const g = (k) => sources[k] || null;

const d = g('dispatch');
const s = g('schedule');

// token 表：键名全部带 PROBE_ 前缀，overview-stats.js 会跳过它们
const tokens = {
  PROBE_GENERATED: end.toISOString().slice(0, 10),
  PROBE_WINDOW_START: start.toISOString().slice(0, 10),
  PROBE_WINDOW_END: end.toISOString().slice(0, 10),
  PROBE_WINDOW_DAYS: fixed(days),
  PROBE_ROWS_TOTAL: String(rows.length),
  PROBE_ROWS_UNATTR: String(unattributed.length),
  PROBE_UNATTR_RATIO: String(Math.round((unattributed.length / rows.length) * 100)),

  PROBE_DISPATCH_ROUNDS: d ? String(d.rounds) : '—',
  PROBE_DISPATCH_GAP_MED: d ? num(d.gap_s.med, 's') : '—',
  PROBE_DISPATCH_GAP_P95: d ? num(d.gap_s.p95, 's') : '—',
  PROBE_DISPATCH_KEEP: d ? num(d.keep_pct, '%') : '—',

  PROBE_SCHEDULE_ROUNDS: s ? String(s.rounds) : '—',
  PROBE_SCHEDULE_GAP_MED: s ? num(s.gap_s.med, 's') : '—',
  PROBE_SCHEDULE_GAP_P95: s ? num(s.gap_s.p95, 's') : '—',
  PROBE_SCHEDULE_KEEP: s ? num(s.keep_pct, '%') : '—',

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
  round_gap_s: ROUND_GAP_S,
  sources,
  tokens,
};

// ---- 控制台表格 ----
console.log(
  `[probe-report] ${rows.length} 行 / ${Object.values(sources).reduce((a, x) => a + x.rounds, 0)} 轮 / ` +
    `${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)}（${days.toFixed(1)} 天）`
);
console.log(`[probe-report] 无来源标记：${unattributed.length} 行（${tokens.PROBE_UNATTR_RATIO}%），永久无法归因`);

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
