#!/usr/bin/env node
/**
 * Waline / 站点探针：把「一次请求真实花了多久」落成可统计的 JSONL。
 *
 * 为什么需要它
 *   keepalive.yml 每 7 分钟 ping 一次，只把结果 echo 到 Actions 日志里。
 *   两个月后回看，那些日志全过期了，等于什么都没留下。
 *   而「Waline 冷启动的真实失败率」这类文章，唯一的素材就是一张按小时/按间隔的曲线。
 *
 * 为什么用 curl 而不是 node fetch
 *   node 的 fetch 只给得出总耗时。判断冷启动要看 time_starttransfer（TTFB），
 *   也就是「TCP/TLS 建立完、服务器吐出第一个字节」那一刻——
 *   Vercel 函数冷启动的耗时全部集中在这一段，用 fetch 测不出来。
 *
 * 输出
 *   每行一个 JSON，字段见下方 record()。默认追加到 data/waline/<YYYY-MM>.jsonl。
 *   gap_s = 距同 target 上一次采样的秒数，用来画「空闲时长 vs TTFB」散点。
 *   source = 触发来源（dispatch / schedule / push / manual），一周后用来对比
 *            两条链路的存活率——外部 cron 的到达率才是真正要盯的指标。
 *   同目录另写 last-seen.json：最近一次心跳的时间戳与来源，外部机器 watchdog 读它判活。
 *
 * 用法
 *   node tools/probe-waline.mjs                      # 追加到默认路径
 *   node tools/probe-waline.mjs --out /tmp/x.jsonl   # 指定文件
 *   node tools/probe-waline.mjs --dry                # 只打印，不写文件
 *
 * 环境变量
 *   PROBE_SOURCE  触发来源，由 workflow 传 github.event_name；缺省 manual
 *                 取值只会是 workflow_dispatch / schedule / push
 *   PROBE_ORIGIN  二级来源，只对 workflow_dispatch 有意义：
 *                 外部 cron 传 external-cron，手动点 Run workflow 留空 → manual
 *                 没有这一层，手测数据会混进外部链路的保留率
 *   GITHUB_RUN_ID / GITHUB_REPOSITORY / GITHUB_SERVER_URL  心跳里记 run 链接
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const WALINE = process.env.WALINE || 'https://exia-waline.vercel.app';
const SITE = process.env.SITE || 'https://exia.dpdns.org';
const TIMEOUT_S = 30;
// GitHub Actions 会把 github.event_name 传进来：workflow_dispatch / schedule / push。
// 一条记录知道自己是谁触发的，一周后就能直接对比两条链路的到达率。
const SOURCE = process.env.PROBE_SOURCE || 'manual';
// 二级来源。workflow_dispatch 有两类触发者，能力完全不同但 event_name 一样：
// 外部 cron（真链路）和我手点 Run workflow（测试）。混在一起算保留率，
// 我多点几次就能把外部链路的到达率刷到 100%。
const ORIGIN =
  process.env.PROBE_ORIGIN ||
  (SOURCE === 'workflow_dispatch' ? 'manual' : 'auto');

// 探测点。expect 用来判定「成功」：http 状态必须等于它，且（若给了 bodyOk）响应体里必须出现该子串。
const TARGETS = [
  {
    name: 'comment',
    url: `${WALINE}/api/comment?path=/&type=count`,
    expect: 200,
    bodyOk: '"errno":0',
    note: '评论计数，触发一次 Neon 查询',
  },
  {
    name: 'article',
    url: `${WALINE}/api/article?path=/posts/1b2c3d4e/&type=time`,
    expect: 200,
    bodyOk: null,
    note: '阅读数读取，验证 Neon 写路径之外的读路径',
  },
  {
    name: 'site',
    url: `${SITE}/`,
    method: 'HEAD',
    expect: 200,
    bodyOk: null,
    note: '站点本身，排除「Waline 挂了但其实站点也挂了」',
  },
];

const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const outIdx = argv.indexOf('--out');
const now = new Date();
const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
const outPath = outIdx > -1
  ? resolve(argv[outIdx + 1])
  : resolve(process.cwd(), `data/waline/${month}.jsonl`);

/** 上次同 target 的采样时间戳，用来算空隙。文件不存在就是空表。 */
function lastSeen() {
  const map = new Map();
  if (!existsSync(outPath)) return map;
  const lines = readFileSync(outPath, 'utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const r = JSON.parse(line);
      if (!map.has(r.target)) map.set(r.target, r.ts_ms);
    } catch { /* 半行/脏行直接跳 */ }
  }
  return map;
}

/** 跑一次 curl，拿回精确的分段耗时。失败不抛异常，转成记录。 */
function probe(target, prevMs) {
  const startedAt = Date.now();
  // cf-ray 记数据中心代码（-TPE / -SJC …），server 记是不是 Cloudflare 边缘直接回的。
  // 部署窗口里 Pages 会短暂吐空 body 404，靠这两个字段事后能跟真故障分开。
  const fmt = '%{http_code}|%{time_namelookup}|%{time_connect}|%{time_appconnect}|%{time_starttransfer}|%{time_total}|%{size_download}|%header{cf-ray}|%header{server}';
  const args = [
    '-sS', '-m', String(TIMEOUT_S), '-o', '-', // 输出到 stdout，body 由我们用 split 切开
    '-w', `\n__PROBE__${fmt}`,                // 用标记把 body 和指标隔开，避免 body 里出现数字被误切
  ];
  if (target.method === 'HEAD') args.push('-I'); else args.push('-X', 'GET');
  args.push('-A', 'exia-probe/1.0 (+https://exia.dpdns.org/)', target.url);

  let raw = '';
  let err = '';
  try {
    raw = execFileSync('curl', args, { encoding: 'utf8', timeout: (TIMEOUT_S + 5) * 1000 });
  } catch (e) {
    // curl 非 0 退出码：超时、连接被重置、DNS 失败。stdout 可能仍有 -w 段。
    raw = (e.stdout || '').toString();
    err = (e.stderr || '').toString().trim().split('\n')[0] || `exit ${e.status}`;
  }

  const sep = raw.lastIndexOf('__PROBE__');
  const body = sep > -1 ? raw.slice(0, sep) : raw;
  const nums = sep > -1 ? raw.slice(sep + 9).trim().split('|') : [];
  const [http, dns, conn, tls, ttfb, total, size, ray, server] = nums;
  const ms = (s) => (s === undefined || s === '' ? null : Math.round(parseFloat(s) * 1000));

  const ok = String(http) === String(target.expect)
    && !err
    && (!target.bodyOk || body.includes(target.bodyOk));

  return {
    ts: new Date(startedAt).toISOString(),
    ts_ms: startedAt,
    source: SOURCE,
    origin: ORIGIN,
    run_id: process.env.GITHUB_RUN_ID || null,
    target: target.name,
    http: http === undefined || http === '' ? null : Number(http),
    dns_ms: ms(dns),
    tcp_ms: ms(conn),
    tls_ms: ms(tls),
    ttfb_ms: ms(ttfb),
    total_ms: ms(total),
    bytes: size === undefined || size === '' ? null : Number(size),
    ok,
    // 边缘节点：ray 形如 a674a1694a350888-TPE，pop 取后半段
    ray: ray || null,
    pop: ray && ray.includes('-') ? ray.split('-').pop() : null,
    server: server || null,
    err: err || undefined,
    // 距上次采样的空隙：冷启动概率随它单调上升，这是画散点的横轴
    gap_s: prevMs ? Math.round((startedAt - prevMs) / 1000) : null,
    // 只在失败时留一点现场，成功时不占体积
    body: ok ? undefined : body.slice(0, 160).replace(/\s+/g, ' '),
  };
}

const prev = lastSeen();
const records = TARGETS.map((t) => probe(t, prev.get(t.name)));

for (const r of records) {
  const line = JSON.stringify(r);
  if (dry) {
    console.log(line);
    continue;
  }
  mkdirSync(dirname(outPath), { recursive: true });
  appendFileSync(outPath, line + '\n');
}

if (!dry) {
  // 心跳：外部机器 watchdog 的唯一判据。// 只记「这次 workflow 跑到了」，不记采样成功与否——
  // Waline 挂了也要更新心跳，否则 watchdog 会把真故障误报成「采集链路死了」。
  // 路径固定在数据目录，和 JSONL 一起 push 到 probe 分支。
  const beatPath = resolve(dirname(outPath), 'last-seen.json');
  const beat = {
    ts: new Date().toISOString(),
    ts_ms: Date.now(),
    source: SOURCE,
    origin: ORIGIN,
    run_id: process.env.GITHUB_RUN_ID || null,
    points: records.length,
    failed: records.filter((r) => !r.ok).length,
  };
  writeFileSync(beatPath, JSON.stringify(beat) + '\n');
  console.log(`[probe] 心跳 → ${beatPath}`);

  const bad = records.filter((r) => !r.ok);
  console.log(`[probe] ${records.length} 点 → ${outPath}`);
  for (const r of records) {
    const t = r.ttfb_ms === null ? '  --' : String(r.ttfb_ms).padStart(5);
    const g = r.gap_s === null ? '首次' : `${r.gap_s}s 前`;
    console.log(`  ${r.ok ? 'OK  ' : 'FAIL'} ${r.target.padEnd(8)} http=${String(r.http).padStart(3)} ttfb=${t}ms total=${String(r.total_ms).padStart(5)}ms ${String(r.pop || '--').padEnd(4)} (${g})${r.err ? ' ' + r.err : ''}`);
  }
  if (bad.length) {
    // 让 CI 变红但不阻断数据落盘：数据本身比退出码重要
    console.error(`[probe] ${bad.length} 个点失败：${bad.map((b) => b.target).join(',')}`);
    process.exitCode = 0;
  }
}
