/**
 * AI 摘要 / TTS 接口同域反代：/api/tianli/* → https://summary.tianli0.top/*
 *
 * 为什么要这一层：
 *   themes/anzhiyu/source/js/anzhiyu/ai_abstract.js 里写死了两处
 *   https://summary.tianli0.top/（POST 摘要）与 /audio?...（GET 朗读音频）。
 *   本站 post_head_ai_description.mode 是 local，翻页与展示只读文章里的本地 ai 字段，
 *   平时不会请求这个域；但 switchBtn 一旦打开、或以后切到 tianli，浏览器就会直连
 *   第三方域名，而被 CSP connect-src 'self' 拦掉（静默失败，只显示「摘要获取失败」）。
 *   现在把两处前端 URL 改到 /api/tianli，任何模式下都不出域，CSP 也不必再开例外。
 *
 * 路径约定：
 *   浏览器  /api/tianli/                 上游 https://summary.tianli0.top/
 *   浏览器  /api/tianli/audio?<params>   上游 https://summary.tianli0.top/audio?<params>
 *
 * 注意：
 *   - 摘要接口是 POST + JSON body，且靠 Referer 与 key 鉴权；请求头原样透传
 *     （只删 CF 生成的那几个），不能像 fcircle 那样只分发静态 JSON。
 *   - 上游生成摘要要几秒，超时取 10s；到点回 504 JSON 而不是让请求一直 pending。
 *   - 响应统一 no-store：摘要与朗读音频都是一次性的，边缘不许留副本。
 */
const UPSTREAM = 'https://summary.tianli0.top';
const UPSTREAM_TIMEOUT_MS = 10000;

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
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  const rest = url.pathname.replace(/^\/api\/tianli/, '') || '/';
  const target = UPSTREAM + rest + url.search;

  const headers = new Headers(req.headers);
  const clientIp = req.headers.get('cf-connecting-ip');
  for (const name of DROP_REQUEST_HEADERS) headers.delete(name);
  if (clientIp) headers.set('x-forwarded-for', clientIp);

  const init = { method: req.method, headers, redirect: 'manual', signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) };
  // 摘要 POST 的 body 只有几百字节；读成 ArrayBuffer 再发，Workers 与本地 Node
  // 走同一条路径，避免 undici 的 duplex:'half' 差异。
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await req.arrayBuffer();

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (err) {
    const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return new Response(JSON.stringify({ summary: timeout ? 'Tianli 服务超时' : 'Tianli 服务不可用' }), {
      status: timeout ? 504 : 502,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const out = new Headers();
  for (const [key, value] of upstream.headers) {
    const k = key.toLowerCase();
    if (DROP_RESPONSE_HEADERS.has(k)) continue;
    out.set(k, value);
  }
  out.set('Cache-Control', 'no-store');

  const body = upstream.status === 204 || upstream.status === 304 ? null : await upstream.arrayBuffer();

  return new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}
