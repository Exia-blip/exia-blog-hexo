#!/usr/bin/env node
/**
 * 外链巡检：把构建产物里所有指向站外的链接挨个打一遍。
 *
 * 跟 audit-links.mjs 的分工
 *   audit-links.mjs 查的是**站内**内部链接（反查目录是否存在）。
 *   这个查的是**站外**——友链、外链、别人的图床。这类链接会随时间自然死亡，
 *   而且死得没有规律：图床关停、域过期、文章被删、Cloudflare 开始挡 bot。
 *
 * 为什么要记来源页
 *   只知道「有个链接挂了」没法修。要修得先知道是哪篇文章在引用它。
 *   所以每条记录都带 source（引用它的页面路径），一篇 404 能直接定位。
 *
 * 为什么先 HEAD 再降级 GET
 *   很多站（尤其是带 WAF 的）对 HEAD 回 405/403，但 GET 正常。
 *   直接判死会把一大批活链算成死链——这类误报比漏报更毁数据。
 *
 * 为什么 403 不算死
 *   403/429/503 大多是反爬或限流，换个 UA、换个时段就能通。
 *   单独归到 blocked，报告里分开列，别混进死链数里。
 *
 * 用法
 *   node tools/audit-external-links.mjs                    # 扫 public/
 *   node tools/audit-external-links.mjs --root dist        # 换目录
 *   node tools/audit-external-links.mjs --out /tmp/x.jsonl # 指定记录路径
 *   node tools/audit-external-links.mjs --only-dead        # 只打印有问题的
 */

import { readdirSync, readFileSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, dirname, resolve, extname } from 'node:path';

const argv = process.argv.slice(2);
const argOf = (name, def) => {
  const i = argv.indexOf(name);
  return i > -1 ? argv[i + 1] : def;
};
const ROOT = resolve(argOf('--root', 'public'));
const OUT = resolve(argOf('--out', `data/external/${new Date().toISOString().slice(0, 10)}.jsonl`));
const ONLY_DEAD = argv.includes('--only-dead');
const CONCURRENCY = Number(argOf('--concurrency', '8'));
const TIMEOUT_MS = Number(argOf('--timeout', '15000'));

// 自家域名不算外链。少列一个就会把站内跳转当外链打死。
const SELF_HOSTS = new Set([
  'hexnote.cv',
  // 旧域保留：历史文章里还有指向它的绝对链接，301 后仍是自家地址
  'exia.dpdns.org',
  'exia.xyz.ci',
  'exia.kz.ci',
  'exia-blog.pages.dev',
]);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** 递归列出所有 .html */
function walk(dir, acc = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (extname(e.name) === '.html') acc.push(p);
  }
  return acc;
}

/** 从一个页面里抠出所有站外 URL，带出现位置标记 */
function extract(file) {
  const html = readFileSync(file, 'utf8');
  const pagePath = '/' + file.slice(ROOT.length + 1).replace(/\\/g, '/').replace(/index\.html$/, '');
  const found = [];

  // href / src 都扫；srcset 里是逗号分隔的多候选，先跳过（占比小，先不引入误报）
  const re = /\b(?:href|src)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[1].trim();
    if (!/^https?:\/\//i.test(raw)) continue;
    if (raw.startsWith('//')) continue;
    let u;
    try { u = new URL(raw); } catch { continue; }
    if (SELF_HOSTS.has(u.hostname)) continue;
    found.push({
      url: raw,
      key: u.href.split('#')[0], // 去掉 fragment：同一资源不同锚点只测一次
      source: pagePath,
      kind: /<img[^>]*$/i.test(html.slice(Math.max(0, m.index - 200), m.index)) ? 'img' : 'link',
    });
  }
  return found;
}

/** 打一次。HEAD 不通就降级 GET（拿到响应头即断开，不下载正文） */
async function check(entry) {
  const started = Date.now();
  const attempt = async (method) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(entry.url, {
        method,
        redirect: 'follow',
        signal: ctl.signal,
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,image/*,*/*' },
      });
      // 不读正文：外链巡检只关心状态，下载全文既慢又容易把对方打痛
      try { await res.body?.cancel(); } catch { /* 已结束 */ }
      return {
        status: res.status,
        finalUrl: res.url && res.url !== entry.url ? res.url : null,
        method,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let r;
  let err = '';
  try {
    r = await attempt('HEAD');
    // HEAD 拿到任何非 2xx 都降级 GET 复测，不只是 403/405。
    // 踩过的坑：intel.cn 和 baike.baidu.com 对 HEAD 一律回 404，GET 才回 403（反爬），
    // 只看 HEAD 会把两条活链报成死链。GET 是浏览器的真实行为，以它为准。
    // 代价是每个异常链接多打一次请求——比误报便宜。
    if (r.status === null || r.status >= 300) {
      const g = await attempt('GET');
      if (g.status !== null) r = g;
    }
  } catch (e) {
    err = e.name === 'AbortError' ? 'timeout' : (e.cause?.code || e.message || 'error');
    r = { status: null, finalUrl: null, method: 'HEAD' };
  }

  const ms = Date.now() - started;
  let verdict;
  if (err) verdict = 'error';
  else if (r.status === null) verdict = 'error';
  else if (r.status >= 200 && r.status < 300) verdict = 'ok';
  else if (r.status === 404 || r.status === 410) verdict = 'dead';
  else if ([401, 403, 429, 451, 503].includes(r.status)) verdict = 'blocked';
  else if (r.status >= 400) verdict = 'dead';
  else verdict = 'ok';

  return {
    ...entry,
    verdict,
    status: r.status,
    finalUrl: r.finalUrl,
    method: r.method,
    ms,
    err: err || undefined,
    at: new Date().toISOString(),
  };
}

/** 简单并发池：不打满对方，也不一个个排队等超时 */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  }));
  return out;
}

// ---------------- 主流程 ----------------
const pages = walk(ROOT);
if (!pages.length) {
  console.error(`[ext] ${ROOT} 下没有 HTML，先 hexo generate`);
  process.exit(1);
}

const all = pages.flatMap(extract);
const uniq = new Map();
for (const e of all) {
  if (!uniq.has(e.key)) uniq.set(e.key, { ...e, count: 1 });
  else uniq.get(e.key).count++;
}
// 按被引用次数降序：挂掉一个高频链接，影响面比挂一个只出现一次的图床大得多
const targets = [...uniq.values()].sort((a, b) => b.count - a.count);

console.log(`[ext] ${pages.length} 页 → ${all.length} 处站外引用 → ${targets.length} 个唯一 URL`);
console.log(`[ext] 并发 ${CONCURRENCY}，超时 ${TIMEOUT_MS}ms，预计 ${Math.ceil(targets.length / CONCURRENCY) * 1.5 | 0}s 起`);

const results = await pool(targets, CONCURRENCY, check);

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, results.map((r) => JSON.stringify(r)).join('\n') + '\n');

const groups = { dead: [], blocked: [], error: [], ok: [], redirect: [] };
for (const r of results) {
  if (r.finalUrl) groups.redirect.push(r);
  groups[r.verdict].push(r);
}

const show = (title, list) => {
  if (!list.length) return;
  console.log(`\n${title}（${list.length}）`);
  for (const r of list.slice(0, 30)) {
    const st = r.status ?? '--';
    console.log(`  ${String(st).padStart(4)} ${r.url}`);
    console.log(`       ← ${r.source}${r.count > 1 ? `  (+${r.count - 1} 处)` : ''}${r.err ? `  [${r.err}]` : ''}`);
  }
  if (list.length > 30) console.log(`  … 另有 ${list.length - 30} 条，见 ${OUT}`);
};

console.log(`\n=== 汇总 ===`);
console.log(`  正常 ${groups.ok.length} ｜ 死链 ${groups.dead.length} ｜ 被挡 ${groups.blocked.length} ｜ 连不上 ${groups.error.length} ｜ 跳转 ${groups.redirect.length}`);

if (!ONLY_DEAD) {
  show('死链', groups.dead);
  show('连不上', groups.error);
}
show('被挡（403/429/503，多半是反爬不是死）', groups.blocked);

if (!ONLY_DEAD && groups.redirect.length) {
  console.log(`\n跳转（${groups.redirect.length}）——不是错误，但值得知道对方搬去了哪`);
  for (const r of groups.redirect.slice(0, 15)) {
    console.log(`  ${String(r.status).padStart(4)} ${r.url}`);
    console.log(`       → ${r.finalUrl}`);
  }
}

console.log(`\n[ext] 记录写入 ${OUT}`);
