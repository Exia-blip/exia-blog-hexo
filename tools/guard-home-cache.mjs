#!/usr/bin/env node
/**
 * 首页缓存守卫：发现边缘派发的首页落后于源站，就清掉它并复验。
 *
 * 为什么需要一个「守卫」而不是只靠部署后 purge：
 *   12-09 那份首页响应带着 s-maxage=604800 进了边缘，Age 走到 86997（24 小时）
 *   仍在 HIT。文章全在、sitemap 全在、归档可见，只有首页一条新文章都不露出。
 *   部署后的 purge 只覆盖「部署那一刻」，两次部署之间新塞进去的长缓存对象没人管。
 *
 * 判据为什么不看 Cache-Control：
 *   头是「缓存对象的声明」，不是「内容的新旧」。头正常但内容旧、头异常但内容对，
 *   两种情况都真实存在过。所以主判据是**边缘版与源站版的首页做文章链接集合 diff**：
 *   边缘版缺了源站版有的 /posts/<id>/ → 用户看到的就是旧首页；边缘版多了源站版
 *   没有的 → 源站已删的文章还在派发。两者都判陈旧。
 *   缓存头（s-maxage / Age / cf-cache-status）只作为附加判据与诊断信息。
 *
 * 用法：
 *   node tools/guard-home-cache.mjs            # 检测，陈旧则 purge（需 CF_API_TOKEN）
 *   node tools/guard-home-cache.mjs --check    # 只检测，不写，陈旧时 exit 1
 *   node tools/guard-home-cache.mjs --json     # 机器可读输出（CI 摘要用）
 *
 * 环境变量：
 *   CF_API_TOKEN / CF_PURGE_TOKEN   purge 用；缺省时只检测不修复
 *   SITE_URL                        默认 https://exia.dpdns.org
 *   CF_ZONE_NAME                    默认取 SITE_URL 的 hostname
 *   CF_ZONE_ID                      给了就不查 zone
 *   GUARD_MAX_SMAXAGE               边缘 s-maxage 上限（秒），默认 300
 *   GUARD_MAX_AGE                   边缘 Age 上限（秒），默认 900
 *
 * 退出码：0 干净或已自愈；1 仍陈旧（需人工）；2 需要修复但没有 token。
 */
const API = 'https://api.cloudflare.com/client/v4';
const SITE = (process.env.SITE_URL || 'https://exia.dpdns.org').replace(/\/+$/, '');
const HOME = `${SITE}/`;

const MAX_SMAXAGE = intEnv('GUARD_MAX_SMAXAGE', 300);
const MAX_AGE_S = intEnv('GUARD_MAX_AGE', 900);

const TOKEN = process.env.CF_API_TOKEN || process.env.CF_PURGE_TOKEN || '';
const ZONE_NAME = process.env.CF_ZONE_NAME || safeHost(SITE);

const argv = process.argv.slice(2);
const CHECK_ONLY = argv.includes('--check');
const JSON_OUT = argv.includes('--json');
const IN_CI = !!process.env.GITHUB_ACTIONS;

function intEnv(name, dflt) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : dflt;
}

function safeHost(u) {
  try {
    return new URL(u).hostname;
  } catch {
    return 'exia.dpdns.org';
  }
}

const log = (...a) => {
  if (!JSON_OUT) console.log('[guard]', ...a);
};
const fmt = (n) => (n === null || n === undefined ? '—' : String(n));

/** 解析 s-maxage（CF 改写过的那个才是边缘真实 TTL） */
function smaxageOf(headers) {
  const cc = headers.get('cache-control') || '';
  const m = /s-maxage=(\d+)/i.exec(cc);
  return m ? Number(m[1]) : null;
}

/** 从首页 HTML 里抠出所有站内文章 id */
function postIds(html) {
  const ids = new Set();
  const re = /\/posts\/([a-z0-9]{4,})\//gi;
  let m;
  while ((m = re.exec(html))) ids.add(m[1].toLowerCase());
  return ids;
}

async function getHome(url) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
    headers: { 'user-agent': 'exia-home-cache-guard/1.0' },
  });
  const body = await res.text();
  return {
    status: res.status,
    cache: (res.headers.get('cf-cache-status') || '').toUpperCase() || null,
    age: Number(res.headers.get('age') ?? NaN) || 0,
    smaxage: smaxageOf(res.headers),
    etag: res.headers.get('etag') || null,
    ids: postIds(body),
  };
}

function diff(edge, origin) {
  const missing = [...origin.ids].filter((id) => !edge.ids.has(id));
  const extra = [...edge.ids].filter((id) => !origin.ids.has(id));
  return { missing, extra };
}

/** 取源站真身：带随机 query 绕过边缘；若仍命中缓存则判据不可信，降级 */
async function getOrigin() {
  const url = `${HOME}?__guard=${Date.now().toString(36)}`;
  const origin = await getHome(url);
  // CF 对未在 cache key 里的 query 一般直接回源；万一它仍然 HIT，说明两次请求命中同一对象
  return { origin, bypassed: origin.cache !== 'HIT' };
}

async function cf(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const errs = (json.errors || []).map((e) => `${e.code} ${e.message}`).join('; ') || `HTTP ${res.status}`;
    throw new Error(`${method} ${path} -> ${errs}`);
  }
  return json.result;
}

async function zoneId() {
  if (process.env.CF_ZONE_ID) return process.env.CF_ZONE_ID;
  const list = await cf('GET', `/zones?name=${encodeURIComponent(ZONE_NAME)}`);
  if (!list?.length) throw new Error(`token 看不到 zone ${ZONE_NAME}（权限不足或不属于此账号）`);
  return list[0].id;
}

async function purgeHome() {
  const zid = await zoneId();
  const r = await cf('POST', `/zones/${zid}/purge_cache`, { files: [HOME] });
  log(`purge ${HOME}（id ${r.id}）`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** purge 之后必须复验：清了但边缘仍在派发旧对象的「假成功」遇到过 */
async function revalidate(expectIds, rounds = 5) {
  for (let i = 1; i <= rounds; i++) {
    await sleep(i === 1 ? 4000 : 5000);
    const edge = await getHome(HOME);
    const d = diff(edge, { ids: expectIds });
    const ok = d.missing.length === 0 && d.extra.length === 0 && (edge.smaxage ?? 0) <= MAX_SMAXAGE;
    log(`复验第 ${i} 次：missing=${d.missing.length} extra=${d.extra.length} age=${fmt(edge.age)} s-maxage=${fmt(edge.smaxage)} cache=${fmt(edge.cache)}`);
    if (ok) return { ok: true, edge };
  }
  return { ok: false, edge: await getHome(HOME) };
}

async function main() {
  const edge = await getHome(HOME);
  const { origin, bypassed } = await getOrigin();

  const reasons = [];
  const d = bypassed ? diff(edge, origin) : { missing: [], extra: [] };

  if (d.missing.length) reasons.push(`边缘缺 ${d.missing.length} 篇：${d.missing.slice(0, 8).join(', ')}`);
  if (d.extra.length) reasons.push(`边缘多 ${d.extra.length} 篇（源站已删）：${d.extra.slice(0, 8).join(', ')}`);
  if (!bypassed) reasons.push('无法取到源站副本（绕缓存的请求仍 HIT），内容判据降级，只看缓存头');

  if ((edge.smaxage ?? 0) > MAX_SMAXAGE) reasons.push(`边缘 s-maxage=${edge.smaxage} 超过上限 ${MAX_SMAXAGE}`);
  if (edge.cache === 'HIT' && edge.age > MAX_AGE_S) reasons.push(`边缘 Age=${edge.age}s 超过上限 ${MAX_AGE_S}s`);

  // 头判据单独不足以判陈旧（HIT + Age 大可能是正常内容刚好没变），
  // 所以它只在与内容判据并存时计数；只有内容判据不可用（bypassed=false）时才独立生效。
  const stale =
    d.missing.length > 0 ||
    d.extra.length > 0 ||
    (!bypassed && ((edge.smaxage ?? 0) > MAX_SMAXAGE || (edge.cache === 'HIT' && edge.age > MAX_AGE_S)));

  const report = {
    site: SITE,
    edge: {
      status: edge.status,
      cache: edge.cache,
      age: edge.age,
      smaxage: edge.smaxage,
      etag: edge.etag,
      links: edge.ids.size,
    },
    origin: bypassed
      ? { status: origin.status, cache: origin.cache, links: origin.ids.size }
      : { unavailable: true, cache: origin.cache },
    stale,
    reasons,
    purged: false,
    healed: false,
    needsToken: false,
  };

  if (!JSON_OUT) {
    log(`edge:   status=${edge.status} cache=${fmt(edge.cache)} age=${fmt(edge.age)} s-maxage=${fmt(edge.smaxage)} links=${edge.ids.size}`);
    log(`origin: status=${origin.status} cache=${fmt(origin.cache)} links=${origin.ids.size}${bypassed ? '' : '（未绕过）'}`);
  }

  if (!stale) {
    report.healed = true;
    if (JSON_OUT) console.log(JSON.stringify(report, null, 2));
    else log('判定：干净');
    return 0;
  }

  for (const r of reasons) log(`陈旧依据：${r}`);

  if (CHECK_ONLY) {
    if (JSON_OUT) console.log(JSON.stringify(report, null, 2));
    else log('判定：陈旧（--check，不修复）');
    return 1;
  }

  if (!TOKEN) {
    report.needsToken = true;
    if (JSON_OUT) console.log(JSON.stringify(report, null, 2));
    else {
      log('判定：陈旧，但环境里没有 CF_API_TOKEN / CF_PURGE_TOKEN，无法 purge');
      if (IN_CI) console.log(`::warning title=Home cache stale::首页落后于源站，但仓库未配置 CF_PURGE_TOKEN，守卫无法自愈`);
    }
    return 2;
  }

  if (bypassed) {
    report.purged = true;
    await purgeHome();
  } else {
    // 源站副本拿不到时，purge 的依据只有缓存头；仍然清，但明确标注判据较弱
    report.purged = true;
    log('源站副本不可用，按缓存头判据执行 purge');
    await purgeHome();
  }

  const expect = bypassed ? origin.ids : edge.ids;
  const v = await revalidate(expect);
  report.healed = v.ok;
  report.after = {
    cache: v.edge.cache,
    age: v.edge.age,
    smaxage: v.edge.smaxage,
    links: v.edge.ids.size,
  };

  if (JSON_OUT) console.log(JSON.stringify(report, null, 2));
  else log(v.ok ? '结果：已自愈' : '结果：purge 后仍不一致，需要人工看');

  return v.ok ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error('[guard] 失败:', e.message);
    if (JSON_OUT) console.log(JSON.stringify({ error: e.message }, null, 2));
    process.exit(1);
  });
