/**
 * 发布前闸门：public/posts/ 下**每一篇**都必须恰好有两块合法 JSON-LD
 * （BlogPosting + BreadcrumbList），且字段与 og/canonical 一致、引用的图片确实落盘。
 *
 * 旧版只统计「有块的页面」，helper 漏掉一篇时 66/67 照样打印通过——那正是
 * 本闸门要防的静默失败。改为遍历文章目录逐篇断言，少一篇就拒发。
 *
 * 非文章页按当前设计不输出 JSON-LD，也一并断言，避免误注入到列表页。
 */
const fs = require('fs');
const path = require('path');

const PUB = path.resolve(__dirname, '..', 'public');
const POSTS = path.join(PUB, 'posts');

if (!fs.existsSync(PUB) || !fs.existsSync(POSTS)) {
  console.error('[verify-jsonld] public/ 或 public/posts/ 不存在，先跑 hexo generate');
  process.exit(1);
}

const fail = [];

function localPath(url) {
  try {
    return path.join(PUB, decodeURIComponent(new URL(url).pathname));
  } catch {
    return null;
  }
}

function checkPage(file, rel, expectBlocks) {
  const html = fs.readFileSync(file, 'utf8');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (expectBlocks && blocks.length !== 2) {
    fail.push(`${rel}: 有 ${blocks.length} 块 JSON-LD，应为 2 块（少注入一篇也会在这里拦下）`);
    return;
  }
  if (!expectBlocks && blocks.length) {
    fail.push(`${rel}: 非文章页不该有 JSON-LD（发现 ${blocks.length} 块）`);
    return;
  }
  if (!blocks.length) return;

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
    if (!blog.author || !/^https?:\/\/[^/]+\/about\/$/.test(blog.author.url || '')) {
      fail.push(`${rel}: author.url 没指向 /about/`);
    }
    if (!blog.publisher || blog.publisher['@type'] !== 'Organization' || !blog.publisher.logo) {
      fail.push(`${rel}: publisher 实体不完整`);
    }
    const images = Array.isArray(blog.image) ? blog.image : [blog.image];
    if (images.length < 4) fail.push(`${rel}: image 不足 4 种比例`);
    for (const u of images) {
      const p = localPath(u);
      if (!p || !fs.existsSync(p)) fail.push(`${rel}: image 文件不存在 ${u}`);
    }
    const og = (html.match(/<meta property="og:image" content="([^"]*)"/) || [])[1];
    if (og && images[0] !== og) fail.push(`${rel}: image[0] 与 og:image 不一致`);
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

const posts = fs.readdirSync(POSTS, { withFileTypes: true }).filter((e) => e.isDirectory());
for (const dir of posts) {
  const file = path.join(POSTS, dir.name, 'index.html');
  if (!fs.existsSync(file)) {
    fail.push(`posts/${dir.name}/: 缺 index.html`);
    continue;
  }
  checkPage(file, path.relative(PUB, file).replace(/\\/g, '/'), true);
}

(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (full === POSTS) continue;
      walk(full);
    } else if (e.name.endsWith('.html')) {
      checkPage(full, path.relative(PUB, full).replace(/\\/g, '/'), false);
    }
  }
})(PUB);

if (!posts.length) {
  console.error('[verify-jsonld] public/posts/ 下没有文章目录，先跑 hexo generate');
  process.exit(1);
}
if (fail.length) {
  console.error(`[verify-jsonld] ${fail.length} 处问题，拒绝发布：`);
  for (const line of fail.slice(0, 10)) console.error('  ' + line);
  process.exit(1);
}
console.log(`[verify-jsonld] 通过：${posts.length} 篇文章各 2 块，字段/图片/og/canonical 一致；非文章页 0 块`);
