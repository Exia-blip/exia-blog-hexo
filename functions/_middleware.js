/**
 * 1) pages.dev → 正式域名的 301
 * 2) 给所有 HTML 响应补 no-transform
 * 3) 把 /404、/404.html 的 200 纠正成真 404（no-store）
 * 4) 兜住文本响应的压缩（no-transform 把 CF 的自动压缩一起禁掉了）
 * 5) 给改写过编码的响应重算 ETag，命中 If-None-Match 直接 304
 * 6) /tags/ /categories/ 大小写不敏感 301
 * 7) 已删除的 /js/pug.js 回 410，绕过边缘里那份 immortal 旧副本
 * 8) 已删除的旧栏目封面 cover-23..31 回 410（配一次显式 purge）
 * 9) 已删除的 room 页面配套图片 /img/room/* 回 410（配一次显式 purge）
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
 *
 * 关于压缩：
 *   no-transform 同时也禁掉了 CF 的 br/gzip，HTML 变成 82KB 明文直传（回访也一样）。
 *   这里按 body 的实际状态处理：Pages 静态服务有时给出的 body 已经是 gzip 但头被剥掉，
 *   所以先看魔数再决定补头 / 解压 / 压缩，不依赖任何一边的假设。
 */
// 301 → 正式域的来源 host。旧自定义域必须留在这里：搜索引擎收录、友链、
// 已经发出去的文章链接都还指向它，301 才能把权重和访客带过去。
// www 子域同样挂在本项目上，不拦会 200 出一份重复站点（搜索引擎视为重复内容）。
// 预览部署是 <hash>.exia-blog.pages.dev，不在集合里，照常放行。
const LEGACY_HOSTS = new Set(['exia-blog.pages.dev', 'exia.dpdns.org', 'www.hexnote.cv']);
const CANONICAL_ORIGIN = 'https://hexnote.cv';

// /404 与 /404.html 是真实存在的静态文件，Pages 会按 200 返回（clean URL 把 .html 抹掉）。
// 两个后果：
//   1) 软 404 会被搜索引擎当正常页收录；
//   2) 200 + max-age=0 会进边缘缓存，发版后用户还可能看到旧的 404 页。
// 这里统一纠成 404 + no-store。
const NOT_FOUND_PATHS = new Set(['/404', '/404.html']);

// 追番页的分页模板改成构建期 pug.compileClient 预编译后，892KB 的客户端编译器
// （source/js/pug.js）已经从产物里删掉了。但它在删之前被 /js/* 的 immutable 规则
// 缓存到 zone 层，实测 Age 走到 26 万仍然在发 200 —— 一年内都不会自然过期。
// 部署不会清掉这份副本，purge 又需要 Cache Purge 权限的 token。
// 所以在这里按路径直接拦掉：无论边缘存没存，这个 URL 都不该再返回 200。
// 410 而不是 404：文件是永久移除，不是临时找不到。
// 只要中间件在边缘缓存之前执行，这一条就能取代「加 Cache Rule + 手动 purge」。
const GONE_PATHS = new Set(['/js/pug.js', '/js/pug.min.js']);

// 旧栏目封面（暗色霓虹矢量版 cover-23..31）的 6 种派生文件，2026-12-19 换成
// 动漫人物版 cover-32..40 后已从 source/img 删除。Pages Direct Upload 的 asset
// 层不会因为新部署删旧文件，回源仍会拿到 200；/img/* 又是 1 年 immutable，
// 边缘旧副本不会自然过期。这里按路径永久拦成 410，purge 一次后即不再复活。
// 只匹配 23..31，新编号 32..40 照常放行。
const GONE_COVER = /^\/img\/cover-(?:2[3-9]|3[01])\.(?:jpg|webp|og\.jpg|16x9\.jpg|4x3\.jpg|1x1\.jpg)$/;

// room 页本站并不存在，room.css 已不进产物；其配套的电视画面三张图
// （7c22edd 为本地化外链而下载）随 CSS 拆分一并移除。/img/* 是 1 年 immutable，
// 同样先拦 410 再精确 purge，避免边缘旧副本复活。
const GONE_ROOM = /^\/img\/room\//;

function gone() {
  return new Response('410 Gone: this file was removed.\n', {
    status: 410,
    statusText: 'Gone',
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      // 不能让边缘把这条 410 也存起来：将来真要恢复这个路径时不好撤
      'Cache-Control': 'no-store, no-transform',
    },
  });
}

// 未发布文章的旧地址。
//
// 实测链条：文章设成 `published: false`（或直接删掉）之后，构建产物里确实没有
// /posts/ecb6de65/ 了，sitemap 也没有；但线上仍然 200，正文是旧全文。
// 而且 —— 这一条最反直觉 —— **purge 之后还是 200**：
//   边缘 MISS → 回源 Pages → Pages 从自己的 asset 层把旧 HTML 拿出来，带 Age 98688 返回。
// 也就是说 Direct Upload 并不会因为「新产物里没有这个文件」就把旧 asset 删掉，
// 回源永远能拿到那份旧的。所以按 URL purge 只是让边缘重新去拉一次旧副本。
// 结论：源站层面拦。不管 Pages 还存不存在，这个路径都不该再吐正文。
//
// 用 404 + no-store 而不是 410：文章是「还没写」不是「永久作废」，将来发布时
// 从集合里删掉这一条即可（abbrlink 不变，不需要别的迁移）。
const UNPUBLISHED_PATHS = new Set([
  '/posts/ecb6de65',
  '/posts/ecb6de65/',
  // 07f47cfb《读书与观影笔记：一个空槽位》同样是 published: false。
  // 本地 public 里早已没有它，线上却仍是 200 + HIT 旧全文——
  // Pages Direct Upload 的 asset 层不会因为新部署而删掉旧文件，
  // 必须在这里显式判 404，光 purge 缓存没用（回源还是那份旧 HTML）。
  '/posts/07f47cfb',
  '/posts/07f47cfb/',
]);

function unpublished() {
  return new Response('404 Not Found: this post is not published yet.\n', {
    status: 404,
    statusText: 'Not Found',
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Robots-Tag': 'noindex',
    },
  });
}

// 改地址留下的旧路径 → 新路径。
// abbrlink 固定哈希，合并文章时必然有一条要作废；分类改名同理（生活 → 站点）。
// 只做精确匹配，不做前缀匹配，避免误伤正常的 /posts/ 页面。
const MOVED_PATHS = {
  '/posts/e5a71b3c': '/posts/9ac7ee97/',
  '/categories/生活': '/categories/站点/',
  // 站上只有 atom.xml，但一堆聚合器、RSS 阅读器默认先探 /rss.xml 和 /feed。
  // 它们拿到 404 就直接判定「这个站没有订阅」，不会再去试 atom。
  '/rss.xml': '/atom.xml',
  '/rss': '/atom.xml',
  '/feed': '/atom.xml',
  '/feed.xml': '/atom.xml',
  '/feed/atom': '/atom.xml',
};

// 路径里可能带中文（分类名），运行时给的是 percent-encoded，先解码再查表。
// 解码失败（畸形编码）就按原样查，不抛错。
function movedTarget(pathname) {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    /* 保持原样 */
  }
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return MOVED_PATHS[p] || null;
}

// 三个标签首字母大写，站内链接没问题，但外站转载 / IM 识别链接经常小写化 → 404。
// key 一律小写，输入大小写混杂也能命中；值是 Hexo 真实生成的路径。
// 新增大写标签时在这里补一行即可。
const TAXONOMY_CANONICAL = new Map([
  ['/tags/cloudflare', '/tags/Cloudflare/'],
  ['/tags/hexo', '/tags/Hexo/'],
  ['/tags/waline', '/tags/Waline/'],
]);

function canonicalTaxonomy(pathname) {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    /* 畸形编码按原样 */
  }
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return TAXONOMY_CANONICAL.get(p.toLowerCase()) || null;
}

const COMPRESSIBLE = /^(?:text\/|application\/(?:json|javascript|xml|xhtml\+xml))/i;
const GZIP_MAGIC = [0x1f, 0x8b];

// 传给客户端的响应体我们已经重压过，源站 ETag 不再代表实际字节，所以自己算。
// 只取 SHA-256 前 12 字节，够冲突检测且头短。
async function strongETag(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest).slice(0, 12)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `"${hex}"`;
}

// 304 不能带 body，也不能带 Content-Encoding / Content-Length。
// 保留 Cache-Control / ETag / Vary 让浏览器和 CF 边缘正确更新缓存条目。
const REVALIDATE_HEADERS = [
  'cache-control', 'etag', 'vary', 'content-type',
  'strict-transport-security', 'x-content-type-options', 'x-frame-options',
  'referrer-policy', 'permissions-policy', 'content-security-policy',
];

function notModified(res, etag) {
  const h = new Headers();
  for (const name of REVALIDATE_HEADERS) {
    const v = res.headers.get(name);
    if (v) h.set(name, v);
  }
  h.set('ETag', etag);
  return new Response(null, { status: 304, statusText: 'Not Modified', headers: h });
}

function etagMatches(request, etag) {
  const raw = request.headers.get('if-none-match');
  if (!raw) return false;
  if (raw.trim() === '*') return true;
  return raw.split(',').some((v) => v.trim() === etag || v.trim() === `W/${etag}`);
}

async function pipeThroughBytes(bytes, stream) {
  const body = new Response(bytes).body.pipeThrough(stream);
  return new Uint8Array(await new Response(body).arrayBuffer());
}

// Workers 里 request 的 Accept-Encoding 恒为 "gzip"（runtime 已经改写过，判断不出真实客户端），
// 所以不看它，文本响应一律 gzip —— CF 边缘会给不支持的客户端解掉。
// 唯一要防的是上游 body 本身已经是 gzip 但 content-encoding 被剥掉，那种情况只补头、别再压。
async function shapeEncoding(request, res) {
  const h = res.headers;
  if (h.get('content-encoding')) return res;
  if (!res.body || res.status === 204 || res.status === 304) return res;
  if (!COMPRESSIBLE.test(h.get('content-type') || '')) return res;

  const bytes = new Uint8Array(await res.arrayBuffer());

  const headers = new Headers(h);
  headers.delete('Content-Length');
  // 我们改了 body 的编码，源站的 ETag/Last-Modified 不再代表最终字节。
  // 留着它们会让 CF 边缘拿旧 ETag 校验出 304，继续发缓存里的旧（脏）正文。
  headers.delete('ETag');
  headers.delete('Last-Modified');

  const vary = headers.get('Vary');
  if (!vary) headers.set('Vary', 'Accept-Encoding');
  else if (!/accept-encoding/i.test(vary)) headers.set('Vary', `${vary}, Accept-Encoding`);

  // 太小就别压，gzip 头比省下的字节还大
  if (bytes.length < 512) {
    const etag = await strongETag(bytes);
    headers.set('ETag', etag);
    if (etagMatches(request, etag)) return notModified(res, etag);
    return new Response(bytes, { status: res.status, statusText: res.statusText, headers });
  }

  const isGzip = bytes.length > 2 && bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1];
  const body = isGzip ? bytes : await pipeThroughBytes(bytes, new CompressionStream('gzip'));
  headers.set('Content-Encoding', 'gzip');

  const etag = await strongETag(body);
  headers.set('ETag', etag);
  if (etagMatches(request, etag)) return notModified(res, etag);

  // encodeBody: 'manual'（Workers 专有）告诉 runtime「body 已经是编码后的字节，别再压一遍」。
  // 不加这个，runtime 会照着 Content-Encoding 再编码一次，客户端解一层出来还是乱码。
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers,
    encodeBody: 'manual',
  });
}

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
  // 注意：不能用 new Response(res.body, res) —— 那样会把 content-encoding 剥掉，
  // body 却仍是压缩后的字节，浏览器拿到的就是一堆乱码。必须显式带 headers。
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', cc ? `${cc}, no-transform` : 'no-cache, no-transform');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// 我们改写了 body 的编码，源站的 ETag 已经不代表最终字节。
// 若把浏览器（或 CF 边缘 revalidate 时）的条件请求继续透传，静态服务会回 304，
// 缓存层于是继续沿用旧正文 —— 表现就是「改了代码，线上一直不生效」。
// 所以带条件头的请求一律剥掉再回源。
async function fetchStatic(context) {
  const req = context.request;
  const headers = new Headers(req.headers);
  if (!headers.has('if-none-match') && !headers.has('if-modified-since')) return context.next();
  headers.delete('if-none-match');
  headers.delete('if-modified-since');
  try {
    return await context.next(new Request(req.url, { method: req.method, headers }));
  } catch {
    return context.next();
  }
}

export async function onRequest(context) {
  const url = new URL(context.request.url);

  // 正式域（hexnote.cv）、预览部署、以及将来的其他 host 一律放行
  if (!LEGACY_HOSTS.has(url.hostname)) {
    if (GONE_PATHS.has(url.pathname) || GONE_COVER.test(url.pathname) || GONE_ROOM.test(url.pathname)) return gone();
    if (UNPUBLISHED_PATHS.has(url.pathname)) return unpublished();

    const moved = movedTarget(url.pathname);
    if (moved) return Response.redirect(CANONICAL_ORIGIN + moved, 301);

    const taxonomy = canonicalTaxonomy(url.pathname);
    if (taxonomy && taxonomy !== url.pathname) {
      return Response.redirect(CANONICAL_ORIGIN + taxonomy + url.search, 301);
    }

    let res = await fetchStatic(context);
    res = NOT_FOUND_PATHS.has(url.pathname) ? as404(res) : noTransform(res);
    return shapeEncoding(context.request, res);
  }

  const path = canonicalTaxonomy(url.pathname) || url.pathname;
  const target = CANONICAL_ORIGIN + path + url.search;

  // GET/HEAD 用 301（可缓存、传权重）；其他方法用 308，避免浏览器把 POST 降级成 GET
  const method = context.request.method;
  const status = method === 'GET' || method === 'HEAD' ? 301 : 308;

  return Response.redirect(target, status);
}
