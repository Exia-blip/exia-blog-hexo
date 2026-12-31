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
 *   - 上游歌单（type=playlist 等）返回的 JSON 里，每首歌的 url / pic / lrc 都是
 *     **绝对地址** https://api.injahow.cn/meting/?...（实测 153 首共 459 处）。
 *     只改前端的 meting_api 不够：APlayer 会照着这些地址直连，CSP connect-src 'self'
 *     直接拦掉歌词和封面（控制台 "violates ... connect-src"），音乐只剩个能播的壳。
 *     所以 JSON 响应体里要把上游 origin 改写成 /api/meting/，整条链路才真的同域。
 *   - 上游返回的 302 Location 是带时效的签名地址，统一 no-store，避免边缘缓存
 *     把过期链接继续发出去。
 *   - 上游可能已 gzip；这里解成字节后交给 _middleware.js 的 shapeEncoding
 *     统一重压（与 api/waline 同一套处理）。JSON 分支用 .text() 取明文再改写。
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

  const body =
    upstream.status === 204 || upstream.status === 304 || req.method === 'HEAD'
      ? null
      : await responseBody(upstream, out);

  return new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}

/** JSON 歌单里的绝对上游地址必须改回同域，否则 APlayer 会绕过反代直连 */
async function responseBody(upstream, out) {
  if (!/json/i.test(out.get('content-type') || '')) return upstream.arrayBuffer();
  const text = await upstream.text();
  // 上游把 JSON 里的斜杠转义成 \/（"https:\/\/api.injahow.cn\/meting\/"），
  // 所以正则里每个 / 都要允许可选的转义反斜杠，否则 459 处一处都匹配不到。
  const upstreamUrl = /(?:https?:)?(?:\\?\/){2}api\.injahow\.cn(?:\\?\/)meting(?:\\?\/)/g;
  return text.replace(upstreamUrl, '/api/meting/');
}
