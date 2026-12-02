/**
 * 1) pages.dev → 正式域名的 301
 * 2) 给所有 HTML 响应补 no-transform
 * 3) 把 /404、/404.html 的 200 纠正成真 404（no-store）
 *
 * 为什么用 Pages Functions 而不是 Bulk Redirects：
 *   Bulk Redirects 需要账号级 API token（Bulk URL Redirects: Edit + Filter Lists: Edit），
 *   现有凭据没有这个权限。Functions 跟着 wrangler 部署一起上传，不需要额外授权。
 *
 * 为什么不用 _redirects 文件：
 *   Cloudflare Pages 的 _redirects 只支持路径匹配，domain-level 重定向官方明确不支持，
 *   写了不报错、部署成功、但永远不匹配。
 *
 * 只精确匹配生产 host。预览部署是 <hash>.exia-blog.pages.dev 这类子域，
 * 一旦用 endsWith('.pages.dev') 之类的前缀判断，以后想看新版效果就没入口了。
 *
 * 关于 no-transform：
 *   CF 会往 HTML 里注入 static.cloudflareinsights.com/beacon.min.js（type=module）。
 *   国内该域名会挂起，defer/module 脚本不完成 → DOMContentLoaded 永不触发 → 主题所有
 *   初始化（播放器、目录、控制台、懒加载）全不执行。响应带 no-transform 时 CF 不改写响应体。
 *   _headers 的 /* 规则覆盖不到「任意不存在路径」的 404 响应（那条走默认 no-store），
 *   所以这里按 content-type 兜一层。
 */
const LEGACY_HOST = 'exia-blog.pages.dev';
const CANONICAL_ORIGIN = 'https://exia.dpdns.org';

// /404 与 /404.html 是真实存在的静态文件，Pages 会按 200 返回（clean URL 把 .html 抹掉）。
// 两个后果：
//   1) 软 404 会被搜索引擎当正常页收录；
//   2) 200 + max-age=0 会进边缘缓存，发版后用户还可能看到旧的 404 页。
// 这里统一纠成 404 + no-store。
const NOT_FOUND_PATHS = new Set(['/404', '/404.html']);

function as404(res) {
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store, no-transform');
  return new Response(res.body, { status: 404, statusText: 'Not Found', headers });
}

function noTransform(res) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('text/html')) return res;
  const cc = res.headers.get('cache-control') || '';
  if (cc.includes('no-transform')) return res;
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', cc ? `${cc}, no-transform` : 'no-cache, no-transform');
  return out;
}

export async function onRequest(context) {
  const url = new URL(context.request.url);

  // 新域名、预览部署、以及将来的其他 host 一律放行
  if (url.hostname !== LEGACY_HOST) {
    const res = await context.next();
    if (NOT_FOUND_PATHS.has(url.pathname)) return as404(res);
    return noTransform(res);
  }

  const target = CANONICAL_ORIGIN + url.pathname + url.search;

  // GET/HEAD 用 301（可缓存、传权重）；其他方法用 308，避免浏览器把 POST 降级成 GET
  const method = context.request.method;
  const status = method === 'GET' || method === 'HEAD' ? 301 : 308;

  return Response.redirect(target, status);
}
