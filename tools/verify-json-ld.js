/**
 * 发布前闸门：public/posts/ 下**每一篇**都必须恰好有两块合法 JSON-LD
 * （BlogPosting + BreadcrumbList），且字段与 og/canonical 一致、引用的图片确实落盘。
 *
 * 旧版只统计「有块的页面」，helper 漏掉一篇时 66/67 照样打印通过——那正是
 * 本闸门要防的静默失败。改为遍历文章目录逐篇断言，少一篇就拒发。
 *
 * /about/ 例外：它输出 Person + Organization 两块实体定义，是文章页 @id 引用的
 * 唯一目标；缺了它，67 篇文章的 author.url / publisher 就会指向空处。
 * 其余非文章页仍断言 0 块，避免误注入到列表页。
 */
const fs = require('fs');
const path = require('path');

const PUB = path.resolve(__dirname, '..', 'public');
const POSTS = path.join(PUB, 'posts');
const SITE_URL = 'https://exia.dpdns.org';
const ABOUT_URL = SITE_URL + '/about/';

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

function checkPage(file, rel, pageKind) {
  const html = fs.readFileSync(file, 'utf8');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const expected = pageKind === 'none' ? 0 : 2;
  if (blocks.length !== expected) {
    fail.push(`${rel}: 有 ${blocks.length} 块 JSON-LD，应为 ${expected} 块（${pageKind}）`);
    return;
  }
  if (!blocks.length) return;

  const parsed = [];
  for (const b of blocks) {
    let o;
    try {
      o = JSON.parse(b[1]);
    } catch (err) {
      fail.push(`${rel}: JSON 解析失败（${err.message}）`);
      continue;
    }
    parsed.push(o);
  }
  if (pageKind === 'about') return checkAbout(parsed, rel);

  let blog;
  let crumb;
  for (const o of parsed) {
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
    if (!blog.author || blog.author['@id'] !== ABOUT_URL + '#person') {
      fail.push(`${rel}: author.@id 没指向 /about/#person`);
    }
    if (!blog.publisher || blog.publisher['@id'] !== SITE_URL + '/#organization') {
      fail.push(`${rel}: publisher 没用 @id 引用 Organization`);
    }
    if (blog.publisher && Object.keys(blog.publisher).some((k) => !['@id'].includes(k))) {
      fail.push(`${rel}: publisher 仍有内联字段，应只留 @id`);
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

function checkAbout(blocks, rel) {
  const person = blocks.find((o) => o['@type'] === 'Person');
  const org = blocks.find((o) => o['@type'] === 'Organization');
  if (!person) fail.push(`${rel}: 缺 Person 实体（author.url 的最后一跳会断）`);
  if (!org) fail.push(`${rel}: 缺 Organization 实体（67 篇文章的 @id 会指向空处）`);
  if (person) {
    if (person['@id'] !== ABOUT_URL + '#person') fail.push(`${rel}: Person.@id 应为 ${ABOUT_URL}#person`);
    if (person.url !== ABOUT_URL) fail.push(`${rel}: Person.url 应为 ${ABOUT_URL}`);
    if (!person.name || !person.image) fail.push(`${rel}: Person 缺 name/image`);
    if (!person.worksFor || person.worksFor['@id'] !== SITE_URL + '/#organization') {
      fail.push(`${rel}: Person.worksFor 没引用 Organization`);
    }
  }
  if (org) {
    if (org['@id'] !== SITE_URL + '/#organization') fail.push(`${rel}: Organization.@id 应为 ${SITE_URL}/#organization`);
    if (!org.name || !org.url || !org.logo || org.logo['@type'] !== 'ImageObject') {
      fail.push(`${rel}: Organization 缺 name/url/logo`);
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
  checkPage(file, path.relative(PUB, file).replace(/\\/g, '/'), 'post');
}

(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (full === POSTS) continue;
      walk(full);
    } else if (e.name.endsWith('.html')) {
      const rel = path.relative(PUB, full).replace(/\\/g, '/');
      checkPage(full, rel, rel === 'about/index.html' ? 'about' : 'none');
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
console.log(`[verify-jsonld] 通过：${posts.length} 篇文章各 2 块（publisher/author 用 @id）；about 页 Person + Organization 闭合；其余非文章页 0 块`);
