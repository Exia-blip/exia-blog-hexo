/**
 * Meting 音乐接口同域反代：/api/meting/* → https://api.injahow.cn/meting/*
 *
 * 为什么要这一层：
 *   浏览器原本直连 api.injahow.cn（腾讯云北京，在国内其实不慢），但它是唯一
 *   一个被 CSP connect-src 显式放开的第三方接口域。既然 Waline / Vercount /
 *   fcircle 都走同域反代，音乐接口也没理由留这个例外：浏览器只碰 hexnote.cv，
 *   CSP 可以收成 connect-src 'self'，也不存在跨域预检和第三方被墙时的静默失效。
 *
 * 路径约定：
 *   浏览器  /api/meting/?server=netease&type=url&id=1973665667
 *   上游    https://api.injahow.cn/meting/?server=netease&type=url&id=1973665667
 *
 * 上游的四种 type：
 *   url / pic / lrc / song 等。url 与 pic 会 302 到 music.126.net 等源站，
 *   所以必须 redirect:'manual' 让浏览器自己跳（img-src / media-src 已放开 https:），
 *   不能让 Workers 把音频流拉回来再转一遍。
 *
 * 注意：
 *   - 上游返回的 302 Location 是带时效的签名地址，统一 no-store，避免边缘缓存
 *     把过期链接继续发出去。
 *   - 上游可能已 gzip；剥掉 content-encoding/length 后交给 _middleware.js 的
 *     shapeEncoding 统一重压（与 api/waline 同一套处理）。
 *   - 音频 302 通常 <1s，取 8s 超时；到点回 504 JSON，播放器拿到明确失败，
 *     不会一直 pending。
 */
const UPSTREAM = 'https://api.injahow.cn/meting/';
const UPSTREAM_TIMEOUT_MS = 8000;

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
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Max-Age': '86400',
      },
    });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response(JSON.stringify({ message: 'method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const rest = url.pathname.replace(/^\/api\/meting\/?/, '');
  const target = UPSTREAM + rest + url.search;

  const headers = new Headers(req.headers);
  const clientIp = req.headers.get('cf-connecting-ip');
  for (const name of DROP_REQUEST_HEADERS) headers.delete(name);
  if (clientIp) headers.set('x-forwarded-for', clientIp);

  const init = { method: req.method, headers, redirect: 'manual', signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) };

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (err) {
    const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return new Response(JSON.stringify({ message: timeout ? 'meting upstream timeout' : 'meting upstream unreachable' }), {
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

  const body = upstream.status === 204 || upstream.status === 304 || req.method === 'HEAD'
    ? null
    : await upstream.arrayBuffer();

  return new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}
