/**
 * pages.dev → 正式域名的 301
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
 */
const LEGACY_HOST = 'exia-blog.pages.dev';
const CANONICAL_ORIGIN = 'https://exia.dpdns.org';

export function onRequest(context) {
  const url = new URL(context.request.url);

  // 新域名、预览部署、以及将来的其他 host 一律放行
  if (url.hostname !== LEGACY_HOST) return context.next();

  const target = CANONICAL_ORIGIN + url.pathname + url.search;

  // GET/HEAD 用 301（可缓存、传权重）；其他方法用 308，避免浏览器把 POST 降级成 GET
  const method = context.request.method;
  const status = method === 'GET' || method === 'HEAD' ? 301 : 308;

  return Response.redirect(target, status);
}
