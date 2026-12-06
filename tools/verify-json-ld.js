/**
 * 发布前闸门：每篇文章都必须有两块合法 JSON-LD（BlogPosting + BreadcrumbList），
 * 且 image 与 og:image、mainEntityOfPage 与 canonical 一致。
 *
 * 结构化数据是构建期 helper 注入的，helper 里改错字段不会报错，只会静默输出
 * 搜索引擎读不到的数据。这里在 CI 里拦下来。
 */
const fs = require('fs');
const path = require('path');

const PUB = path.resolve(__dirname, '..', 'public');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.name.endsWith('.html')) out.push(full);
  }
  return out;
}

if (!fs.existsSync(PUB)) {
  console.error('[verify-jsonld] public/ 不存在，先跑 hexo generate');
  process.exit(1);
}

const fail = [];
let posts = 0;
for (const file of walk(PUB)) {
  const html = fs.readFileSync(file, 'utf8');
  const rel = path.relative(PUB, file).replace(/\\/g, '/');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (!blocks.length) continue;

  posts++;
  let blog;
  let crumb;
  for (const b of blocks) {
    let o;
    try {
      o = JSON.parse(b[1]);
    } catch (err) {
      fail.push(`${rel}: JSON 解析失败（${err.message}）`);
      continue;
    }
    if (o['@type'] === 'BlogPosting') blog = o;
    if (o['@type'] === 'BreadcrumbList') crumb = o;
  }

  if (!blog) fail.push(`${rel}: 缺 BlogPosting`);
  if (!crumb) fail.push(`${rel}: 缺 BreadcrumbList`);
  if (blog) {
    if (!blog.headline || !blog.datePublished || !blog.dateModified || !blog.author || !blog.image || !blog.mainEntityOfPage) {
      fail.push(`${rel}: BlogPosting 字段缺失`);
    }
    const og = (html.match(/<meta property="og:image" content="([^"]*)"/) || [])[1];
    if (og && og !== blog.image) fail.push(`${rel}: image 与 og:image 不一致`);
    const canonical = (html.match(/<link rel="canonical" href="([^"]*)"/) || [])[1];
    if (canonical && canonical !== blog.mainEntityOfPage) fail.push(`${rel}: mainEntityOfPage 与 canonical 不一致`);
  }
  if (crumb) {
    const items = crumb.itemListElement || [];
    if (items.length !== 3 || items.some((x, i) => x.position !== i + 1)) {
      fail.push(`${rel}: BreadcrumbList 层级异常`);
    }
  }
}

if (!posts) {
  console.error('[verify-jsonld] 一篇文章都没有 JSON-LD，helper 没跑到');
  process.exit(1);
}
if (fail.length) {
  console.error(`[verify-jsonld] ${fail.length} 处问题，拒绝发布：`);
  for (const line of fail.slice(0, 10)) console.error('  ' + line);
  process.exit(1);
}
console.log(`[verify-jsonld] 通过：${posts} 篇文章各 2 块，字段与 og/canonical 一致`);
