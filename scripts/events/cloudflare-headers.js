/**
 * Cloudflare Pages 只认产物根目录的 _headers，Hexo 又会跳过无扩展名文件，
 * 所以在这里直接写一份到 public/。
 *
 * 默认响应头是 max-age=0, must-revalidate —— 每次访问（含回访）的每个资源
 * 都要发一次校验请求。首页 30+ 个资源在跨境链路上就是 30+ 次额外往返。
 * 这里按类型分级缓存，让回访基本只发一个 HTML 请求。
 *
 * HTML 只给边缘缓存（s-maxage），浏览器侧始终 max-age=0：
 * s-maxage 只作用于共享缓存，用户刷新照样拿到最新版本；边缘那 60 秒
 * 省掉的是「回到源站取页面」那一次往返。
 */
const fs = require('fs');
const path = require('path');

// 静态资源规则
const ASSET_RULES = `# 注意：多个规则命中同一路径时 CF 会「追加」而不是覆盖，所以这里绝不能用 /*
# 去设 Cache-Control，否则会和下面的规则拼成 "max-age=60, ..., max-age=31536000"。
#
# CSS/JS 的文件名不带 hash，但页面里的引用带 ?v=<内容哈希>（scripts/events/asset-version.js）。
# URL 随内容变，所以可以给一年强缓存：内容一改 URL 就变，不存在看到旧样式的风险。
# CI 会在发布前校验引用确实带 ?v=，见 .github/workflows/deploy.yml。

/css/*
  Cache-Control: public, max-age=31536000, immutable

/js/*
  Cache-Control: public, max-age=31536000, immutable

# 图片可以和 CSS/JS 一样一年 immutable：webp-swap.js 的 imageVersion() 给所有
# /img/ 引用挂了 ?v=<内容哈希>（含 onerror 兜底），内容一改 URL 就变。
# 注意 og:image 仍是裸 jpg（社交平台不收 webp），它的换新依赖换文件名。
/img/*
  Cache-Control: public, max-age=31536000, immutable

/anzhiyu/*
  Cache-Control: public, max-age=604800

/vendor/*
  Cache-Control: public, max-age=31536000, immutable

# manifest 属于「改一次管很久」的元数据：旧值 86400 让线上旧版再发 23 小时，
# 期间安装 PWA 的用户拿到旧图标。base 路径降到 1 小时兜底；
# 页面实际引用的是 asset-version 生成的 manifest.<hash>.json，内容哈希进文件名，
# 可以一年 immutable，改图标立刻换 URL。
/manifest.json
  Cache-Control: public, max-age=3600

/manifest.*.json
  Cache-Control: public, max-age=31536000, immutable

# service-worker.js 必须可即时换新：没有专属规则时会落进 zone 对 .js 的默认
# 缓存（实测 max-age=14400, s-maxage=604800），部署后边缘最长 7 天继续发旧
# SW（实测 Age 526113 仍是 89 条旧清单）。max-age=0 + must-revalidate 让浏览器
# 每次导航重新校验（middleware 重算的 ETag 回 304），边缘不缓存。
# workbox-*.js 是 workbox 版本哈希命名的运行时块，内容不变，可以 immutable。
/service-worker.js
  Cache-Control: public, max-age=0, must-revalidate

/workbox-*.js
  Cache-Control: public, max-age=31536000, immutable
`;

// 与路径无关的全站安全头。CF 对**同名**头是追加，对不同名头就是并列，
// 所以这条 /* 只放安全头、绝不放 Cache-Control（那条必须按目录写）。
//
// CSP 的取舍：
//   script-src 留 'unsafe-inline' 'unsafe-eval' 是没办法——主题有大量内联初始化和
//   内联 onclick，hexo 没有 nonce 机制。CSP 在这里的价值不是防 XSS，是**限制可执行
//   代码的来源**。2026-12-31 第二批自托管后页面已不再从 cdn.cbd.int 加载任何脚本 /
//   样式 / 字体，白名单里一并移除该域（保留 static.cloudflareinsights.com 仅作 CF
//   边缘注入时的兜底，实际响应带 no-transform 不会注入）。
//   img/media 放开 https: 是因为友链头像、B 站封面分散在几十个域，逐条列出只会
//   在每次加友链时挂图。脚本/样式/字体不放开。
//   2027-01-01：音乐接口与 AI 摘要分别经 functions/api/meting、functions/api/tianli
//   同域反代后，connect-src 收成只剩 'self'；img2color-go.vercel.app 也随之删掉
//   （它只在 posts/d94f2a17 的旧配置示例正文里出现，本站动态主题色走 dynamic-color.js，
//   没有任何页面会请求该域）。
const SECURITY_HEADERS = `/*
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Content-Type-Options: nosniff
  X-Frame-Options: SAMEORIGIN
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: geolocation=(), camera=(), microphone=()
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: https:; connect-src 'self'; frame-src 'self' https:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'
`;

// HTML 页面：浏览器不缓存、边缘缓存 60 秒。
// 实测旧值 `no-cache, no-transform, s-maxage=60` 的边缘命中率是 0：
// no-cache 的优先级高于 s-maxage，共享缓存每次使用前都必须回源校验；
// 而 middleware 又剥掉了 ETag/Last-Modified，校验永远换不回 304，
// 于是每次浏览都在跑 Function + 读 122KB + gzip 一遍。
// 改成 max-age=0 后浏览器侧仍不缓存，边缘才是真的存 60 秒。
//
// 注意：Pages 部署并不会清掉 zone 层的这份缓存（实测 Age 走到 288 还在发旧页面），
// 所以这里的秒数就是「发版后最多多久用户还能看到旧页面」。
// 不要加 stale-while-revalidate，那会把过期后继续返回旧页的窗口拉长到小时级。
//
// CF 的 Browser Cache TTL 可能把 max-age=0 改写成 14400；
// middleware 现在会自己算 ETag 并处理 If-None-Match，校验回源只传 200 字节级响应，
// 不再整页重新生成。
//
// no-transform：CF 会往 HTML 里注入 static.cloudflareinsights.com/beacon.min.js
// （type=module，国内会挂起 → DOMContentLoaded 永不触发）。实测这个注入受 no-transform 影响，
// 加上之后 CF 不再改写响应体。
const HTML_CACHE = 'public, max-age=0, no-transform, s-maxage=60';

// 无论产物结构如何都必须覆盖的路径
const ALWAYS_HTML = ['/', '/posts/*', '/page/*'];

// 从 Hexo 的 route 表里拿真实页面路径：after_generate 阶段 public/ 还可能是空的，
// 只能读路由，不能读磁盘。
const ASSET_DIRS = ['css', 'js', 'img', 'anzhiyu', 'vendor'];

function htmlPaths() {
  const set = new Set(ALWAYS_HTML);
  let routes = [];
  try {
    routes = hexo.route.list();
  } catch {
    return [...set];
  }
  for (const r of routes) {
    // Hexo 的路由是 "about/index.html" 这种文件形式，不是目录形式
    if (!/(^|\/)index\.html$/.test(r)) continue;
    const seg = r.replace(/\/?index\.html$/, '').split('/')[0];
    if (!seg) continue; // 根页面已在 ALWAYS_HTML 里
    if (ASSET_DIRS.includes(seg)) continue;
    set.add(`/${seg}/*`);
  }
  return [...set].sort();
}

function writeHeaders() {
  // hexo clean 也会走 exit，此时 public 已被清空。不拦住的话会写出一份只有
  // ALWAYS_HTML 三条规则的 _headers，看着像成功了，实际缺所有页面规则。
  if (!fs.existsSync(path.join(hexo.public_dir, 'index.html'))) {
    hexo.log.info('[cloudflare-headers] public 里没有产物（clean 阶段），跳过');
    return;
  }

  fs.mkdirSync(hexo.public_dir, { recursive: true });

  // 注意：不要在这里加 /* 规则去设 Cache-Control。CF 对同名头是「追加」，
  // 会和下面各路径的规则拼成 "no-transform, no-cache, no-transform, s-maxage=60"。
  // 404 和不存在的路径由 functions/_middleware.js 按 content-type 补 no-transform。
  const content = `${SECURITY_HEADERS}
${ASSET_RULES}
# HTML 页面：边缘缓存，降低回源往返
${htmlPaths()
    .map((p) => `${p}\n  Cache-Control: ${HTML_CACHE}\n`)
    .join('\n')}`;

  fs.writeFileSync(path.join(hexo.public_dir, '_headers'), content);
  hexo.log.info(`已写入 public/_headers（${htmlPaths().length} 条 HTML 规则 + 分级资源缓存）`);
}

// after_generate 触发时路由文件还在异步落盘，此时写 _headers 会被 clean 掉
// （实测 clean + generate 后文件消失，单独 generate 才在）。挂 exit 才稳。
hexo.on('exit', writeHeaders);
