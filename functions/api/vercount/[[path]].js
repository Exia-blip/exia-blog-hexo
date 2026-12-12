/**
 * Vercount 同域反代：/api/vercount/* → https://events.vercount.one/*
 *
 * 为什么要这一层：
 *   原来的不蒜子（busuanzi.ibruce.info）已经挂了。多路验证（2026-12-13）：
 *     本机直连        → code=000，TCP 都建不起来
 *     本机走代理      → code=000
 *     境外代理取      → 521（Cloudflare「源站不可达」）
 *     223.5.5.5 DoH   → 97.64.23.206 / 104.243.17.131（IT7 Networks 洛杉矶单点 VPS）
 *     doh.pub         → 同一组 IP
 *   三路 DNS 应答一致，说明不是污染，是源站真的没了。ibruce.info 主站还活着（200），
 *   只有 busuanzi 子域不可用——作者早就停了这套服务。
 *
 *   页面上的「—」不是我们改坏的：脚本标签还在，脚本 404 了，回填自然不执行。
 *
 * 替代：Vercount（DOM id 与不蒜子完全兼容：busuanzi_value_site_uv / site_pv / page_pv）。
 *   但它的接口域名 events.vercount.one 是第三方域名，浏览器直连等于又把命交给别人
 *   ——这个站刚因为 *.vercel.app 被污染吃过一次亏（见 api/waline 的注释）。
 *   所以脚本自托管到 /js/vercount.js，接口走同域反代；浏览器只碰 exia.dpdns.org。
 *
 * 路径约定：
 *   浏览器  /api/vercount/api/v2/log
 *   上游    https://events.vercount.one/api/v2/log
 *
 * 注意：
 *   - 计数必须实时，统一 no-store，边缘不许留副本。
 *   - 上游 1.0s 左右（CF Anycast），上游超时阈值取 5s：客户端那个 AbortController
 *     是 5s，服务端到点先断并回 504，客户端拿到明确失败而不是干等到自己超时。
 *   - 上游也挂在 Cloudflare 上（server: cloudflare），透传 cf-* 头没有意义，
 *     保留真实客户端 IP 走 x-forwarded-for，其余的删掉。
 */
const UPSTREAM = 'https://events.vercount.one';
const UPSTREAM_TIMEOUT_MS = 5000;

const DROP_REQUEST_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'cf-connecting-ip',
  'cf-ipcountry',
  'cf-ray',
  'cf-visitor',
  'cf-worker',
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

  const rest = url.pathname.replace(/^\/api\/vercount/, '') || '/';
  const target = UPSTREAM + rest + url.search;

  const headers = new Headers(req.headers);
  const clientIp = req.headers.get('cf-connecting-ip');
  for (const name of DROP_REQUEST_HEADERS) headers.delete(name);
  if (clientIp) headers.set('x-forwarded-for', clientIp);

  const init = { method: req.method, headers, redirect: 'manual', signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) };
  // 上游 body 只有 {url, isNewUv} 几十个字节，缓冲成 ArrayBuffer 再发：
  // 流式转发在 Workers 里没问题，但 Node 的 undici 要求 duplex:'half'，
  // 缓冲后两边行为一致，本地测试和线上是同一条路径。
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await req.arrayBuffer();

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (err) {
    const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const reason = timeout
      ? `vercount upstream timeout after ${UPSTREAM_TIMEOUT_MS}ms`
      : `vercount upstream unreachable: ${err && err.message ? err.message : 'fetch failed'}`;
    return new Response(JSON.stringify({ status: 'error', message: reason, data: null }), {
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
