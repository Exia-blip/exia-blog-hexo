#!/usr/bin/env node
/**
 * 边缘缓存漂移审计（+ 可选一键清理）。
 *
 * 背景：_headers 给 /css /js /img 设了长期缓存。文件内容一改，带 ?v= 的 URL 会
 * 自动变（asset-version / image-assets 按内容哈希），但**裸路径**那一份是固定 URL，
 * 内容改了也不会自动刷新——它会按 immutable 一直发旧字节，直到有人显式 purge。
 * 正常情况下没人引用裸路径，所以不影响用户；但它是个长期的陷阱：外链、旧 HTML
 * 副本、别人手抄的地址都会命中旧副本。删掉的文件（如 /js/pug.js）更严重，会返 200。
 *
 * 用法：
 *   node tools/edge-drift.mjs            只审计，列出漂移与需要 purge 的 URL
 *   node tools/edge-drift.mjs --json     同上，额外输出可直接喂给 purge_cache 的 payload
 *   CF_API_TOKEN=xxx node tools/edge-drift.mjs --purge
 *                                        审计 + 实际清理（30 个 URL 一批）
 *
 * --purge 需要的 token 权限：Zone → Cache Purge → Purge，Zone → Zone → Read。
 * 清理后回源拿到的是当前产物；/js/pug.js 这类已删文件由 functions/_middleware.js
 * 返回 410 + no-store，所以清一次就永久生效，不需要长期挂 Cache Rule。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.resolve(HERE, '..', 'public');
const ORIGIN = 'https://exia.dpdns.org';
const API = 'https://api.cloudflare.com/client/v4';
const ZONE_NAME = process.env.CF_ZONE_NAME || 'exia.dpdns.org';
const CONC = 6;
// svg 是文本：Windows checkout 会转 CRLF，CI(Linux) 部署的是 LF。
// 当二进制比字节会把纯换行差异误报成漂移，所以和 css/js 一样归一化换行后比。
const TEXT_EXT = new Set(['.css', '.js', '.svg']);
const BATCH = 30; // purge_cache 单次 URL 上限

// 已经删掉、但仍被边缘旧副本覆盖的 URL（回源是 410，见 _middleware.js）
const GONE = ['/js/pug.js', '/js/pug.min.js'];

const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (/\.(css|js|jpg|jpeg|png|webp|svg|ico|gif|woff2?|ttf)$/i.test(e.name)) out.push(f);
  }
  return out;
}

const files = walk(PUB)
  .filter((f) => /\/(css|js|img|vendor)\//.test(f.split(path.sep).join('/')))
  .filter((f) => !/\/(sw|service-worker)\.js$/.test(f));

async function check(file) {
  const rel = '/' + path.relative(PUB, file).split(path.sep).join('/');
  const local = fs.statSync(file).size;
  const url = ORIGIN + rel;
  const ext = path.extname(file).toLowerCase();
  try {
    // 图片不走压缩，content-length 可以直接比；不一致再拉 body 复核
    if (!TEXT_EXT.has(ext)) {
      const head = await fetch(url, { method: 'HEAD', redirect: 'manual' });
      const len = Number(head.headers.get('content-length') || 0);
      if (head.status !== 200) return { rel, status: head.status };
      if (len === local) return { rel, ok: true, age: head.headers.get('age') };
    }
    const res = await fetch(url, { redirect: 'manual' });
    if (res.status !== 200) return { rel, status: res.status };
    const body = Buffer.from(await res.arrayBuffer());
    // 文本类统一按 LF 比较，避免 Windows CRLF 与 CI LF 的假漂移
    const canon = (b) => TEXT_EXT.has(ext) ? Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n')) : b;
    return {
      rel,
      ok: md5(canon(body)) === md5(canon(fs.readFileSync(file))),
      age: res.headers.get('age'),
      edgeLen: body.length,
      localLen: local,
      cc: res.headers.get('cache-control') || '',
    };
  } catch (e) {
    return { rel, error: e.message };
  }
}

async function audit() {
  const results = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: CONC }, async () => {
      while (i < files.length) results.push(await check(files[i++]));
    })
  );
  const ok = results.filter((r) => r.ok);
  const stale = results.filter((r) => r.ok === false || r.status);
  const errors = results.filter((r) => r.error);
  const ages = ok.map((r) => Number(r.age || 0)).sort((a, b) => b - a);

  console.log(`扫描 ${results.length} 个资源：一致 ${ok.length} / 漂移 ${stale.length} / 失败 ${errors.length}`);
  if (ages.length) console.log(`一致资源 Age 区间 ${ages[ages.length - 1]}s ~ ${ages[0]}s`);

  for (const r of stale) {
    const tag = r.status ? `HTTP ${r.status}` : `size ${r.edgeLen} vs local ${r.localLen}`;
    console.log(`  漂移 ${r.rel}  Age=${r.age ?? '-'}  ${tag}`);
  }
  return { ok, stale, errors };
}

async function cf(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${process.env.CF_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const errs = (json.errors || []).map((e) => `${e.code} ${e.message}`).join('; ') || `HTTP ${res.status}`;
    throw new Error(`${method} ${url} -> ${errs}`);
  }
  return json.result;
}

async function purgeAll(urls) {
  const zones = await cf('GET', `${API}/zones?name=${encodeURIComponent(ZONE_NAME)}`);
  if (!zones.length) throw new Error(`token 看不到 zone ${ZONE_NAME}`);
  const zid = zones[0].id;
  for (let s = 0; s < urls.length; s += BATCH) {
    const batch = urls.slice(s, s + BATCH);
    const r = await cf('POST', `${API}/zones/${zid}/purge_cache`, { files: batch });
    console.log(`purge 第 ${s / BATCH + 1} 批 ${batch.length} 个：${r.id}`);
  }
}

const args = process.argv.slice(2);
const { stale } = await audit();
const targets = [...GONE.map((p) => ORIGIN + p), ...stale.map((r) => ORIGIN + r.rel)];

if (!targets.length) {
  console.log('没有需要清理的 URL');
} else if (args.includes('--json')) {
  const chunks = [];
  for (let s = 0; s < targets.length; s += BATCH) chunks.push({ files: targets.slice(s, s + BATCH) });
  console.log('\n' + JSON.stringify(chunks.length === 1 ? chunks[0] : chunks, null, 2));
} else if (args.includes('--purge')) {
  if (!process.env.CF_API_TOKEN) {
    console.error('缺少 CF_API_TOKEN');
    process.exit(2);
  }
  console.log(`\n准备清理 ${targets.length} 个 URL（含已删文件 ${GONE.length} 个）`);
  await purgeAll(targets);
  console.log('完成。复验：curl -sS -o /dev/null -D - https://exia.dpdns.org/js/pug.js');
} else {
  console.log(`\n共 ${targets.length} 个 URL 需要清理。加 --json 看 payload，或 CF_API_TOKEN=xxx 加 --purge 直接清。`);
}
