// 一次性巡检：sitemap.xml 里的 loc 与 public 实际产物比对
const fs = require('fs');
const path = require('path');

const SITE = 'https://exia.dpdns.org';
const xml = fs.readFileSync('public/sitemap.xml', 'utf8');
const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
console.log('sitemap loc 条数:', locs.length);

// URL -> 产物文件候选
function candidates(u) {
  const p = decodeURIComponent(u.replace(SITE, ''));
  const clean = p.split('?')[0];
  if (clean.endsWith('/')) return [path.join('public', clean, 'index.html')];
  if (path.extname(clean)) return [path.join('public', clean)];
  return [path.join('public', clean + '.html'), path.join('public', clean, 'index.html')];
}

const missing = [];
for (const u of locs) {
  const cs = candidates(u);
  if (!cs.some((f) => fs.existsSync(f))) missing.push(u);
}
console.log('sitemap 指向但产物不存在:', missing.length);
missing.slice(0, 20).forEach((u) => console.log('  MISSING', u));

// 反向：产物里有、sitemap 里没有的 HTML（排除 404、搜索页等）
const inSitemap = new Set(locs.map((u) => decodeURIComponent(u.replace(SITE, ''))));
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (e.name === 'index.html') out.push(f);
  }
  return out;
}
const pages = walk('public')
  .map((f) => '/' + path.relative('public', f).replace(/\\/g, '/').replace(/index\.html$/, ''))
  .filter((u) => !/^\/(?:page|404|search)/.test(u));

const notInSitemap = pages.filter((u) => !inSitemap.has(u) && !inSitemap.has(u.replace(/\/$/, '')));
console.log('产物页面不在 sitemap:', notInSitemap.length);
notInSitemap.slice(0, 200).forEach((u) => console.log('  NOT_IN_SITEMAP', u));

// 未发布/已删文章是否混进 sitemap
const banned = ['/posts/07f47cfb', '/posts/ecb6de65', '/posts/e5a71b3c'];
const leaked = banned.filter((b) => inSitemap.has(b) || inSitemap.has(b + '/'));
console.log('未发布/已删路径混入 sitemap:', leaked.length, leaked.join(' ') || '');
