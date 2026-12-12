/**
 * Waline 入口：读走 Neon 直连，写回落到 Vercel 那份 Waline 服务端。
 *
 * ## 为什么要这一层（历史）
 *   *.vercel.app 在境内被 DNS 污染。实测五家 DNS 对 exia-waline.vercel.app 的应答：
 *     本地 10.10.10.248 → 31.13.94.41        （Facebook 段）
 *     223.5.5.5        → 31.13.96.194        （Facebook 段）
 *     119.29.29.29     → 174.36.228.136      （Twitter 段）
 *     8.8.8.8          → 31.13.94.10         （Facebook 段）
 *     1.1.1.1          → 128.242.240.253     （Twitter 段）
 *   IPv6 全是 2a03:2880:...:face:b00c::/96 —— face:b00c 是 Facebook 的标志段。
 *   浏览器直连 serverURL 一律连不上，评论区静默空白，页面其他部分正常。
 *
 * ## 为什么又要直连 Neon（2026-12-13）
 *   反代能连，但慢：CF 边缘 → Vercel → Neon 这一趟实测 ttfb 1.4–3.2s，冷启动更久。
 *   评论区骨架要等两个接口（comment + article）串行，用户看到的就是几秒空白。
 *   Cloudflare 的出口离 Neon sin1 只有一跳，读接口直连能压到 50–150ms。
 *
 *   写不动：发表/编辑/删除/登录/上传依赖 Waline 的 Bearer 校验、user 关联、审核、
 *   邮件通知、Akismet。重写等于自制一个可能丢评论或绕过审核的后端。
 *
 * ## 兜底
 *   DATABASE_URL 没配、Neon 报错、SQL 超时 —— 一律回落到原来那条反代路径。
 *   直连只允许「更快」，不允许「更差」。
 *
 * 路径约定（Waline 客户端请求 {serverURL}/api/<endpoint>）：
 *   浏览器  /api/waline/api/comment
 *   上游    https://exia-waline.vercel.app/api/comment
 */
import { createWalineReader } from '../../_shared/waline-neon.js';

const UPSTREAM = 'https://exia-waline.vercel.app';

/**
 * 上游超时上限。
 * 兜底路径不设上限时浏览器那个请求会一直 pending，而 Waline 客户端对 GET
 * 不做超时重试，评论区就永久转圈——看着像卡死，其实是一个永不返回的 fetch。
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

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function proxy(req, url) {
  const rest = url.pathname.replace(/^\/api\/waline/, '') || '/';
  const target = UPSTREAM + rest + url.search;

  const headers = new Headers(req.headers);
  for (const name of DROP_REQUEST_HEADERS) headers.delete(name);

  const init = {
    method: req.method,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = req.body;

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (err) {
    const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const reason = timeout
      ? `upstream timeout after ${UPSTREAM_TIMEOUT_MS}ms`
      : `waline upstream unreachable: ${err && err.message ? err.message : 'fetch failed'}`;
    return json({ errno: 1, errmsg: reason }, timeout ? 504 : 502);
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

/**
 * 判断这个请求能不能本地处理。只吃读，且只吃客户端真会发的形状。
 * 管理后台的 type=list 需要管理员 token，本地不认，直接回落。
 */
function localHandler(req, url, env) {
  if (!env || !env.DATABASE_URL) return null;
  if (req.method !== 'GET' && req.method !== 'POST') return null;

  const rest = url.pathname.replace(/^\/api\/waline/, '');
  const reader = () => createWalineReader(env);

  if (rest === '/api/comment' && req.method === 'GET') {
    const type = url.searchParams.get('type');
    if (type === 'count') return () => reader().countComments(url.searchParams);
    if (type === 'recent') return () => reader().recentComments(url.searchParams);
    if (type === 'list') return null;
    return () => reader().listComments(url.searchParams);
  }

  if (rest === '/api/article' && req.method === 'GET') {
    return () => reader().getCounter(url.searchParams);
  }

  if (rest === '/api/article' && req.method === 'POST') {
    return async () => {
      let payload = null;
      try {
        payload = await req.clone().json();
      } catch {
        return { errno: 1, errmsg: 'invalid JSON body' };
      }
      return reader().incCounter(payload);
    };
  }

  return null;
}

export async function onRequest(context) {
  const { request: req, env } = context;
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

  const handler = localHandler(req, url, env);
  if (handler) {
    try {
      const body = await handler();
      // errno 非 0 说明参数错了，这种错没有再问上游的意义（上游会回一样的结果）
      return json(body);
    } catch (err) {
      // 直连挂了不能让评论区跟着挂：记一行日志，退回原来那条路
      console.log(
        `[waline] neon direct failed (${url.pathname}${url.search}), falling back: ${err && err.message}`
      );
    }
  }

  return proxy(req, url);
}
