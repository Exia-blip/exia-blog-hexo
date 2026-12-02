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
# 文件名不带 hash，CSS/JS 保持 must-revalidate，长缓存会让改版后用户看不到新样式。

/img/*
  Cache-Control: public, max-age=604800

/anzhiyu/*
  Cache-Control: public, max-age=604800

/vendor/*
  Cache-Control: public, max-age=31536000, immutable

/site.webmanifest
  Cache-Control: public, max-age=86400
`;

// HTML 页面：边缘缓存 60 秒。
// 注意：Pages 部署并不会清掉 zone 层的这份缓存（实测 Age 走到 288 还在发旧页面），
// 所以这里的秒数就是「发版后最多多久用户还能看到旧页面」。
// 不要加 stale-while-revalidate，那会把过期后继续返回旧页的窗口拉长到小时级。
const HTML_CACHE = 'public, max-age=0, s-maxage=60';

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

hexo.extend.filter.register('after_generate', () => {
  fs.mkdirSync(hexo.public_dir, { recursive: true });

  const pages = htmlPaths()
    .map((p) => `${p}\n  Cache-Control: ${HTML_CACHE}\n`)
    .join('\n');

  const content = `# Cloudflare Pages 响应头\n\n${ASSET_RULES}\n# HTML 页面：边缘缓存，降低回源往返\n${pages}`;

  fs.writeFileSync(path.join(hexo.public_dir, '_headers'), content);
  hexo.log.info(`已写入 public/_headers（${htmlPaths().length} 条 HTML 规则 + 分级资源缓存）`);
});
