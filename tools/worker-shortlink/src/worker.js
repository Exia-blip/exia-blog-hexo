/**
 * 短链 Worker
 *
 * 为什么不用 Pages Functions：
 *   1) /s/* 需要一段独立前缀路由，Functions 只能跟随 Pages 项目的路径空间；
 *   2) 改一行要重传整个站点，且会生成一个新的 Production 部署；
 *   3) 将来要加 Cron 清理过期链接，Functions 没有 triggers.crons。
 *
 * 存储用 KV：读多写少，创建后几秒内全局可见，够用。
 * 免费层写额度 1000 次/天 —— 足够手建短链，不够做点击计数。
 * 要做计数请上 Analytics Engine 或 D1，不要往这里塞。
 *
 * 部署：
 *   npx wrangler kv namespace create LINKS
 *   npx wrangler secret put ADMIN_TOKEN --config tools/worker-shortlink/wrangler.jsonc
 *   npx wrangler deploy --config tools/worker-shortlink/wrangler.jsonc
 */
const ALPHABET = '23456789abcdefghijkmnpqrstuvwxyz'; // 去掉 0/1/l/o 等易混字符
const DEFAULT_CODE_LEN = 6;
// 浏览器和中间设备对 URL 的实用上限在 2KB 附近，长过这个的短链打开时会出问题，
// 所以创建时就拒掉，而不是等跳转失败再查。
const MAX_URL_LEN = 2048;
const CODE_RE = /^[a-z0-9-]{3,24}$/;

// 短码长度做成环境变量：量大了改 7 位不用动代码。
// 4~12 之外的值直接忽略，避免配错时生成一个字符的码。
function codeLen(env) {
  const n = Number(env && env.CODE_LEN);
  return Number.isInteger(n) && n >= 4 && n <= 12 ? n : DEFAULT_CODE_LEN;
}

function newCode(env) {
  const bytes = crypto.getRandomValues(new Uint8Array(codeLen(env)));
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });
}

// 定长比较：字符串 === 的短路会泄露长度与公共前缀，虽然短链不值钱，但这是零成本做法
function authorized(request, env) {
  const h = request.headers.get('Authorization') || '';
  const got = h.replace(/^Bearer\s+/i, '');
  const want = env.ADMIN_TOKEN || '';
  if (!want || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

// 写入口的限流：token 泄露就是敞开的写接口，KV 免费层 1000 写/天打两下就穿。
// 用 Worker 的 ratelimits 绑定（免费），key 取真实客户端 IP。
// 没绑定、或限流器报错时放行 —— 宁可漏限，不能因为限流器抖动把正常创建全拒了。
//
// 实测（2026-12-05）：这是「每 Cloudflare 节点、每 isolate 的本地近似计数」，
//   limit=2 时第 3 次立刻 429，说明绑定确实生效；
//   但 limit=20 时连打 65 次（同一 colo、同一出口 IP）一次都没触发 ——
//   请求分散到多个 isolate，各自本地计数都不到 20。
// 结论：它挡的是「持续高强度刷量」，挡不住「中等强度滥用」。要严格限流得用 Durable Object。
async function rateLimited(request, env) {
  const rl = env && env.LINK_WRITE;
  if (!rl || typeof rl.limit !== 'function') return false;
  const key = request.headers.get('CF-Connecting-IP') || 'unknown';
  try {
    const { success } = await rl.limit({ key });
    return !success;
  } catch {
    return false;
  }
}

function normalize(input) {
  if (typeof input !== 'string' || input.length > MAX_URL_LEN) return null;
  try {
    const u = new URL(input);
    // 只允许 http/https：挡住 javascript: 和 data: 这类可被用作 XSS 载体的协议
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.href;
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        },
      });
    }

    // POST /api/link  { "url": "...", "code": "可选" }
    if (path === '/api/link' && request.method === 'POST') {
      if (!authorized(request, env)) return json({ message: 'unauthorized' }, 401);
      if (await rateLimited(request, env)) return json({ message: 'too many requests' }, 429);

      let body;
      try {
        body = await request.json();
      } catch {
        return json({ message: 'invalid json' }, 400);
      }

      const target = normalize(body.url);
      if (!target) return json({ message: 'invalid url', max: MAX_URL_LEN }, 400);

      // 手填了码但格式不合法时直接报错。原来会静默换成随机码，
      // 调用方以为拿到了自己指定的短链，实际是另一个，回头找不到。
      if (body.code !== undefined && body.code !== null && body.code !== '') {
        if (typeof body.code !== 'string' || !CODE_RE.test(body.code)) {
          return json({ message: 'invalid code', pattern: '^[a-z0-9-]{3,24}$' }, 400);
        }
      }

      // KV 的 put 是覆盖语义，撞码会静默改掉别人的链接，所以必须读一次确认
      let code = null;
      for (let i = 0; i < 5; i++) {
        const candidate = body.code ? body.code : newCode(env);
        const exists = await env.LINKS.get(candidate);
        if (!exists) {
          code = candidate;
          break;
        }
        if (body.code) return json({ message: 'code taken' }, 409); // 手填的码不重试
      }
      if (!code) return json({ message: 'code collision' }, 409);

      await env.LINKS.put(code, JSON.stringify({ url: target, created: new Date().toISOString() }));
      return json({ code, short: `https://${url.host}/s/${code}`, url: target }, 201);
    }

    // GET /api/link/<code> → 元数据，不跳转
    if (path.startsWith('/api/link/') && request.method === 'GET') {
      if (!authorized(request, env)) return json({ message: 'unauthorized' }, 401);
      const code = path.slice('/api/link/'.length);
      const raw = await env.LINKS.get(code);
      if (!raw) return json({ message: 'not found' }, 404);
      return json({ code, ...JSON.parse(raw) });
    }

    // GET /s/<code> → 302
    const m = path.match(/^\/s\/([a-z0-9-]{3,24})$/);
    if (m && (request.method === 'GET' || request.method === 'HEAD')) {
      const raw = await env.LINKS.get(m[1]);
      if (!raw) {
        return new Response('short link not found\n', {
          status: 404,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      const { url: target } = JSON.parse(raw);
      // 302 + no-store：短链要能改目标；301 会被浏览器永久缓存，改了追不回来
      return new Response(null, {
        status: 302,
        headers: {
          Location: target,
          'Cache-Control': 'no-store',
          // 不加的话目标站能从 Referer 拿到 exia.dpdns.org，短链的意义少一半
          'Referrer-Policy': 'no-referrer',
        },
      });
    }

    return new Response('shortlink worker\n', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  },
};
