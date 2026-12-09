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
 *
 * 自检（tools/lib/gate.js）：
 *   判据抽成 checkHtml(html, rel, kind, out) 这个纯函数，就是为了能拿真实产物页
 *   做基座、做定向变异，再断言它必须报错。夹具（手写的小 HTML 片段）能通过，
 *   不代表真实页面能通过——所以基座用的是产物里真的一篇文章。
 */

const fs = require('fs');
const path = require('path');
const { selftest, scanAssert, seal } = require('./lib/gate');

const GATE = 'verify-jsonld';
const PUB = path.resolve(__dirname, '..', 'public');
const POSTS = path.join(PUB, 'posts');
const SITE_URL = 'https://exia.dpdns.org';
const ABOUT_URL = SITE_URL + '/about/';

if (!fs.existsSync(PUB) || !fs.existsSync(POSTS)) {
  console.error(`[${GATE}] public/ 或 public/posts/ 不存在，先跑 hexo generate`);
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

/**
 * 纯函数：喂 html 字符串，往 out 里塞问题。返回本次新增的问题条数。
 * 不读文件、不碰全局 fail —— 这样自检才能拿它做变异测试。
 */
function checkHtml(html, rel, pageKind, out) {
  const before = out.length;
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const expected = pageKind === 'none' ? 0 : 2;
  if (blocks.length !== expected) {
    out.push(`${rel}: 有 ${blocks.length} 块 JSON-LD，应为 ${expected} 块（${pageKind}）`);
    return out.length - before;
  }
  if (!blocks.length) return 0;

  const parsed = [];
  for (const b of blocks) {
    let o;
    try {
      o = JSON.parse(b[1]);
    } catch (err) {
      out.push(`${rel}: JSON 解析失败（${err.message}）`);
      continue;
    }
    parsed.push(o);
  }
  if (pageKind === 'about') return checkAbout(parsed, rel, out) - before;

  let blog;
  let crumb;
  for (const o of parsed) {
    if (o['@type'] === 'BlogPosting') blog = o;
    if (o['@type'] === 'BreadcrumbList') crumb = o;
  }

  if (!blog) out.push(`${rel}: 缺 BlogPosting`);
  if (!crumb) out.push(`${rel}: 缺 BreadcrumbList`);
  if (blog) {
    if (!blog.headline || !blog.datePublished || !blog.dateModified || !blog.author || !blog.image || !blog.mainEntityOfPage) {
      out.push(`${rel}: BlogPosting 字段缺失`);
    }
    if (!blog.author || !/^https?:\/\/[^/]+\/about\/$/.test(blog.author.url || '')) {
      out.push(`${rel}: author.url 没指向 /about/`);
    }
    if (!blog.author || blog.author['@id'] !== ABOUT_URL + '#person') {
      out.push(`${rel}: author.@id 没指向 /about/#person`);
    }
    if (!blog.publisher || blog.publisher['@id'] !== SITE_URL + '/#organization') {
      out.push(`${rel}: publisher 没用 @id 引用 Organization`);
    }
    if (blog.publisher && Object.keys(blog.publisher).some((k) => !['@id'].includes(k))) {
      out.push(`${rel}: publisher 仍有内联字段，应只留 @id`);
    }
    const images = Array.isArray(blog.image) ? blog.image : [blog.image];
    if (images.length < 4) out.push(`${rel}: image 不足 4 种比例`);
    for (const u of images) {
      const p = localPath(u);
      if (!p || !fs.existsSync(p)) out.push(`${rel}: image 文件不存在 ${u}`);
    }
    const og = (html.match(/<meta property="og:image" content="([^"]*)"/) || [])[1];
    if (og && images[0] !== og) out.push(`${rel}: image[0] 与 og:image 不一致`);
    const canonical = (html.match(/<link rel="canonical" href="([^"]*)"/) || [])[1];
    if (canonical && canonical !== blog.mainEntityOfPage) out.push(`${rel}: mainEntityOfPage 与 canonical 不一致`);
  }
  if (crumb) {
    const items = crumb.itemListElement || [];
    if (items.length !== 3 || items.some((x, i) => x.position !== i + 1)) {
      out.push(`${rel}: BreadcrumbList 层级异常`);
    }
  }
  return out.length - before;
}

function checkAbout(blocks, rel, out) {
  const top = out.length;
  const person = blocks.find((o) => o['@type'] === 'Person');
  const org = blocks.find((o) => o['@type'] === 'Organization');
  if (!person) out.push(`${rel}: 缺 Person 实体（author.url 的最后一跳会断）`);
  if (!org) out.push(`${rel}: 缺 Organization 实体（文章页的 @id 会指向空处）`);
  if (person) {
    if (person['@id'] !== ABOUT_URL + '#person') out.push(`${rel}: Person.@id 应为 ${ABOUT_URL}#person`);
    if (person.url !== ABOUT_URL) out.push(`${rel}: Person.url 应为 ${ABOUT_URL}`);
    if (!person.name || !person.image) out.push(`${rel}: Person 缺 name/image`);
    if (!person.worksFor || person.worksFor['@id'] !== SITE_URL + '/#organization') {
      out.push(`${rel}: Person.worksFor 没引用 Organization`);
    }
  }
  if (org) {
    if (org['@id'] !== SITE_URL + '/#organization') out.push(`${rel}: Organization.@id 应为 ${SITE_URL}/#organization`);
    if (!org.name || !org.url || !org.logo || org.logo['@type'] !== 'ImageObject') {
      out.push(`${rel}: Organization 缺 name/url/logo`);
    }
  }
  return out.length - top;
}

function checkPage(file, rel, pageKind) {
  checkHtml(fs.readFileSync(file, 'utf8'), rel, pageKind, fail);
}

const posts = fs.readdirSync(POSTS, { withFileTypes: true }).filter((e) => e.isDirectory());

// ---- 判据自检：用真实产物页做基座，做定向变异 ----
// 顺序很重要：先确认产物存在，再拿产物当样本。
if (posts.length) {
  const sampleDir = posts[0].name;
  const sampleFile = path.join(POSTS, sampleDir, 'index.html');
  const sample = fs.readFileSync(sampleFile, 'utf8');
  const oneBlock = /<script type="application\/ld\+json">[\s\S]*?<\/script>/;
  const authorUrlRe = new RegExp(`"url":"${ABOUT_URL}"`);

  selftest(GATE, [
    ['完好样本必须 0 问题', () => {
      const out = [];
      checkHtml(sample, 'sample', 'post', out);
      return out.length === 0;
    }],
    [
      '删掉一块 JSON-LD 必须报「块数不对」',
      () => {
        const mutated = sample.replace(oneBlock, '');
        if (mutated === sample) throw new Error('样本里没有 JSON-LD 块，基座失效');
        const out = [];
        checkHtml(mutated, 'sample', 'post', out);
        return out.some((m) => m.includes('应为 2 块'));
      },
    ],
    [
      'author.url 改掉必须报',
      () => {
        if (!authorUrlRe.test(sample)) throw new Error('样本里找不到 author.url，基座失效');
        const mutated = sample.replace(authorUrlRe, '"url":"https://example.com/nowhere/"');
        const out = [];
        checkHtml(mutated, 'sample', 'post', out);
        return out.some((m) => m.includes('author.url'));
      },
    ],
    [
      '文章页按非文章页检查必须报「应为 0 块」',
      () => {
        const out = [];
        checkHtml(sample, 'sample', 'none', out);
        return out.some((m) => m.includes('应为 0 块'));
      },
    ],
    [
      'og:image 改掉必须报不一致',
      () => {
        const mutated = sample.replace(/(<meta property="og:image" content=")[^"]*/, '$1https://example.com/x.jpg');
        if (mutated === sample) throw new Error('样本里没有 og:image，基座失效');
        const out = [];
        checkHtml(mutated, 'sample', 'post', out);
        return out.some((m) => m.includes('与 og:image 不一致'));
      },
    ],
  ]);
}

// ---- 主扫描 ----
let htmlScanned = 0;
for (const dir of posts) {
  const file = path.join(POSTS, dir.name, 'index.html');
  if (!fs.existsSync(file)) {
    fail.push(`posts/${dir.name}/: 缺 index.html`);
    continue;
  }
  checkPage(file, path.relative(PUB, file).replace(/\\/g, '/'), 'post');
  htmlScanned++;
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
      htmlScanned++;
    }
  }
})(PUB);

if (!posts.length) {
  console.error(`[${GATE}] public/posts/ 下没有文章目录，先跑 hexo generate`);
  process.exit(1);
}

// 扫描量断言：遍历到的 HTML 必须至少覆盖所有文章页。少一个都说明有目录没进视野。
scanAssert(GATE, 'HTML 文件', htmlScanned, posts.length);

const ok = fail.length === 0;
if (!ok) {
  console.error(`[${GATE}] ${fail.length} 处问题，拒绝发布：`);
  for (const line of fail.slice(0, 10)) console.error('  ' + line);
}
seal(
  GATE,
  ok,
  `[${GATE}] 通过：${posts.length} 篇文章各 2 块（publisher/author 用 @id）；about 页 Person + Organization 闭合；其余 ${htmlScanned - posts.length} 个非文章页 0 块`
);
if (!ok) process.exit(1);
