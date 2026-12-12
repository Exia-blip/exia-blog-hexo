/**
 * Waline 同域反代：/api/waline/* → https://exia-waline.vercel.app/*
 *
 * 为什么需要这一层：
 *   *.vercel.app 在境内被 DNS 污染。实测四家 DNS 对 exia-waline.vercel.app 的应答：
 *     本地 10.10.10.248 → 31.13.94.41        （Facebook 段）
 *     223.5.5.5        → 31.13.96.194        （Facebook 段）
 *     119.29.29.29     → 174.36.228.136      （Twitter 段）
 *     8.8.8.8          → 31.13.94.10         （Facebook 段）
 *     1.1.1.1          → 128.242.240.253     （Twitter 段）
 *   IPv6 全部是 2a03:2880:...:face:b00c::/96 —— face:b00c 是 Facebook 的标志性段。
 *   结果：浏览器直连 serverURL 一律连不上，评论区静默空白，页面其他部分正常，
 *   所以从表现上很难发现（不报错、不影响首屏）。
 *
 * 解法：
 *   前端 serverURL 改成同域 https://exia.dpdns.org/api/waline，
 *   由本函数转发到 Vercel。Cloudflare 的出口在境外，不受这条污染影响。
 *   同域还顺带解决了两件事：CSP 不需要额外放行外部域名、不产生跨域预检。
 *
 * 路径约定（Waline 客户端请求 {serverURL}/api/<endpoint>）：
 *   浏览器  /api/waline/api/comment
 *   上游    https://exia-waline.vercel.app/api/comment
 *   即：把 /api/waline 前缀整体剥掉，剩下的原样拼到上游 origin。
 *
 * 注意：
 *   - 评论、阅读量都走这里，任何一条都不能被边缘缓存，统一 no-store。
 *   - 上游可能返回 set-cookie（登录态），必须逐条 append，不能 set 覆盖。
 *   - 上游 body 可能已 gzip；这里解成字节后交给 _middleware.js 的 shapeEncoding
 *     统一重压，避免「头说 gzip、body 却是明文」这类双重编码问题。
 *   - 上游不可达时返回 502 + 明确 JSON，前端才能显示「评论加载失败」而不是永久转圈。
 */
const UPSTREAM = 'https://exia-waline.vercel.app';

/**
 * 上游超时上限。
 * 实测（境内 → CF 边缘 → Vercel）ttfb 稳定在 1.4–3.2s，冷启动偶尔拖到十几秒。
 * 不设上限时浏览器那个请求会一直 pending，而 Waline 客户端对 GET 不做超时重试，
 * 于是评论区永久转圈——页面看着像卡死，其实是一个永远不返回的 fetch。
 * 到点主动断，回 504 + JSON，客户端至少能显示「加载失败」。
 */
const UPSTREAM_TIMEOUT_MS = 8000;

// 这些头由 Cloudflare / 目标主机自己生成，透传会与运行时冲突
const DROP_REQUEST_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'cf-connecting-ip',
  'cf-ipcountry',
  'cf-ray',
  'cf-visitor',
  'cf-worker',
  'x-forwarded-proto',
  'x-real-ip',
]);

const DROP_RESPONSE_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
]);

export async function onRequest(context) {
  const req = context.request;
  const url = new URL(req.url);

  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  const rest = url.pathname.replace(/^\/api\/waline/, '') || '/';
  const target = UPSTREAM + rest + url.search;

  const headers = new Headers(req.headers);
  for (const name of DROP_REQUEST_HEADERS) headers.delete(name);

  const init = { method: req.method, headers, redirect: 'manual', signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) };
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = req.body;

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (err) {
    const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const reason = timeout
      ? `upstream timeout after ${UPSTREAM_TIMEOUT_MS}ms`
      : `waline upstream unreachable: ${err && err.message ? err.message : 'fetch failed'}`;
    return new Response(JSON.stringify({ errno: 1, errmsg: reason }), {
      status: timeout ? 504 : 502,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const out = new Headers();
  for (const [key, value] of upstream.headers) {
    const k = key.toLowerCase();
    if (DROP_RESPONSE_HEADERS.has(k)) continue;
    if (k === 'set-cookie') out.append(k, value);
    else out.set(k, value);
  }
  // 评论数据随时会变，边缘和浏览器都不许留副本
  out.set('Cache-Control', 'no-store');

  const body =
    upstream.status === 204 || upstream.status === 304 ? null : await upstream.arrayBuffer();

  return new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}
