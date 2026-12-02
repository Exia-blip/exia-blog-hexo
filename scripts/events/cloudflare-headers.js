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

/img/*
  Cache-Control: public, max-age=604800

/anzhiyu/*
  Cache-Control: public, max-age=604800

/vendor/*
  Cache-Control: public, max-age=31536000, immutable

/manifest.json
  Cache-Control: public, max-age=86400
`;

// HTML 页面：边缘缓存 60 秒。
// 注意：Pages 部署并不会清掉 zone 层的这份缓存（实测 Age 走到 288 还在发旧页面），
// 所以这里的秒数就是「发版后最多多久用户还能看到旧页面」。
// 不要加 stale-while-revalidate，那会把过期后继续返回旧页的窗口拉长到小时级。
//
// 用 no-cache 而不是 max-age=0：CF 的 Browser Cache TTL 会把 max-age 无条件改写成
// 14400，于是回访用户 4 小时内都拿浏览器缓存的旧 HTML。no-cache 是更硬的语义，
// 不会被 max-age 改写掩盖掉，浏览器每次导航仍会回源校验，边缘那 60 秒照样生效。
//
// no-transform：CF 会往 HTML 里注入 static.cloudflareinsights.com/beacon.min.js
// （type=module，国内会挂起 → DOMContentLoaded 永不触发）。实测这个注入受 no-transform 影响，
// 加上之后 CF 不再改写响应体。
const HTML_CACHE = 'no-cache, no-transform, s-maxage=60';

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

  const content = `# 全局：禁止 CF 改写响应体
# 不加这条，CF 会往 HTML 里注入 static.cloudflareinsights.com/beacon.min.js（type=module，
# 国内挂起 → DOMContentLoaded 永不触发）。HTML 的逐条规则只覆盖已知页面，
# /404.html 和「任意不存在的路径」不匹配，所以必须有一条 /* 兜底。
# 只写 no-transform 一个指令：它会被追回到各路径自己的 Cache-Control 后面，不影响缓存策略。
/*
  Cache-Control: no-transform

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
