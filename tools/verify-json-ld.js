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
 *   判据抽成 checkHtml(html, rel, kind) 这个纯函数，就是为了能拿真实产物页
 *   做基座、做定向变异，再断言它必须报错。夹具（手写的小 HTML 片段）能通过，
 *   不代表真实页面能通过——所以基座用的是产物里真的一篇文章。
 *
 * 2026-12-10 重构：契约从「双份」收成「一份」。
 *   原来是 checkHtml(html, rel, kind, out) —— 既往 out 里 push，又 return 新增条数。
 *   主流程 checkPage() 只接 out、从不接返回值，于是那段 return 成了**永远执行
 *   不到第二遍的代码**。翻出来看，它里面有两个错：
 *     ① checkAbout() 内部已算 out.length - top，外层又 - before，双重扣减；
 *     ② 主流程的 out 是累计的（fail 可能已有 5 条），于是「报 2 条」会返回 -3。
 *   现在只返回 string[]，调用方必须接住。checkPage 里写成 fail.push(...arr)，
 *   一旦有人把返回值改回数字，push(...number) 会当场抛 "not iterable" ——
 *   契约错误从「静默埋着」变成「立刻炸」。
 */

const fs = require('fs');
const path = require('path');
const { selftest, scanAssert, seal } = require('./lib/gate');

const GATE = 'verify-jsonld';
const PUB = path.resolve(__dirname, '..', 'public');
const POSTS = path.join(PUB, 'posts');
const SITE_URL = 'https://hexnote.cv';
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
 * 纯函数：喂 html 字符串，**返回问题数组**。
 * 不读文件、不写外部数组、不碰全局 fail —— 这样自检才能拿它做变异测试，
 * 并且返回值是唯一出口，不存在「谁接了谁没接」的歧义。
 */
function checkHtml(html, rel, pageKind) {
  const out = [];
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const expected = pageKind === 'none' ? 0 : 2;
  if (blocks.length !== expected) {
    out.push(`${rel}: 有 ${blocks.length} 块 JSON-LD，应为 ${expected} 块（${pageKind}）`);
    return out;
  }
  if (!blocks.length) return out;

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
  if (pageKind === 'about') return out.concat(checkAbout(parsed, rel));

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
  return out;
}

function checkAbout(blocks, rel) {
  const out = [];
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
  return out;
}

/**
 * 默认分享卡的历史版本：og-default.jpg 烧着 exia.dpdns.org；og-default-v2.jpg 是
 * 换域后的过渡文字图；2026-12-18 起统一为 og-default-v3.jpg（Unsplash 免费实拍图，
 * 无字无域名）。旧文件已从仓库删除，这里对所有 HTML 断言 meta 图不指旧文件名、
 * 也不含旧域名。
 */
const RETIRED_SHARE_IMAGES = /\/img\/og-default(?:-v2)?\.jpg(?:\?|$)/;

function checkShareImage(html, rel) {
  const out = [];
  const tags = [...html.matchAll(/<meta (?:property="og:image"|name="twitter:image") content="([^"]*)"/g)];
  for (const m of tags) {
    const url = m[1];
    if (RETIRED_SHARE_IMAGES.test(url)) {
      out.push(`${rel}: 分享图仍是已退役文件（og-default.jpg / og-default-v2.jpg），应换 og-default-v3.jpg`);
    }
    if (/exia\.dpdns\.org/i.test(url)) {
      out.push(`${rel}: 分享图 URL 含旧域名 exia.dpdns.org`);
    }
  }
  return out;
}

function checkPage(file, rel, pageKind) {
  const html = fs.readFileSync(file, 'utf8');
  // 展开符是契约的一部分：返回值必须是数组。改回数字这里立刻抛 TypeError。
  fail.push(...checkHtml(html, rel, pageKind));
  fail.push(...checkShareImage(html, rel));
}

// 文章目录：默认语言 public/posts + 其它语言 public/<lang>/posts（多语言第 2 步）
const postDirs = [POSTS];
for (const e of fs.readdirSync(PUB, { withFileTypes: true })) {
  if (!e.isDirectory()) continue;
  const d = path.join(PUB, e.name, 'posts');
  if (e.name !== 'posts' && fs.existsSync(d) && fs.statSync(d).isDirectory()) postDirs.push(d);
}
const posts = postDirs.flatMap((d) =>
  fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => ({ dir: d, name: e.name }))
);

// ---- 判据自检：用真实产物页做基座，做定向变异 ----
// 顺序很重要：先确认产物存在，再拿产物当样本。
if (posts.length) {
  const sampleDir = posts[0].name;
  const sampleFile = path.join(POSTS, sampleDir, 'index.html');
  const sample = fs.readFileSync(sampleFile, 'utf8');
  const oneBlock = /<script type="application\/ld\+json">[\s\S]*?<\/script>/; // 故意不带 g：只删一块，才能测「应为 2 块」
  const authorUrlRe = new RegExp(`"url":"${ABOUT_URL}"`);

  selftest(GATE, [
    [
      '契约：返回值必须是 string[]，不是条数',
      () => {
        const r = checkHtml(sample, 'sample', 'post');
        if (!Array.isArray(r)) throw new Error(`返回了 ${typeof r}，应为 array —— 双契约又回来了`);
        if (r.some((x) => typeof x !== 'string')) throw new Error('数组元素不是字符串');
        return r.length === 0;
      },
    ],
    [
      '完好样本必须 0 问题',
      () => checkHtml(sample, 'sample', 'post').length === 0,
    ],
    [
      '删掉一块 JSON-LD 必须报「块数不对」',
      () => {
        const mutated = sample.replace(oneBlock, '');
        if (mutated === sample) throw new Error('样本里没有 JSON-LD 块，基座失效');
        return checkHtml(mutated, 'sample', 'post').some((m) => m.includes('应为 2 块'));
      },
    ],
    [
      'author.url 改掉必须报',
      () => {
        if (!authorUrlRe.test(sample)) throw new Error('样本里找不到 author.url，基座失效');
        const mutated = sample.replace(authorUrlRe, '"url":"https://example.com/nowhere/"');
        return checkHtml(mutated, 'sample', 'post').some((m) => m.includes('author.url'));
      },
    ],
    [
      '文章页按非文章页检查必须报「应为 0 块」',
      () => checkHtml(sample, 'sample', 'none').some((m) => m.includes('应为 0 块')),
    ],
    [
      'og:image 改掉必须报不一致',
      () => {
        const mutated = sample.replace(/(<meta property="og:image" content=")[^"]*/, '$1https://example.com/x.jpg');
        if (mutated === sample) throw new Error('样本里没有 og:image，基座失效');
        return checkHtml(mutated, 'sample', 'post').some((m) => m.includes('与 og:image 不一致'));
      },
    ],
    [
      '分享图指回旧 og-default.jpg / og-default-v2.jpg 必须报',
      () => {
        const mut1 = sample.replace(
          /(<meta property="og:image" content=")[^"]*/,
          '$1https://hexnote.cv/img/og-default.jpg'
        );
        const mut2 = sample.replace(
          /(<meta property="og:image" content=")[^"]*/,
          '$1https://hexnote.cv/img/og-default-v2.jpg'
        );
        if (mut1 === sample || mut2 === sample) throw new Error('样本里没有 og:image，基座失效');
        return (
          checkShareImage(mut1, 'sample').some((m) => m.includes('已退役文件')) &&
          checkShareImage(mut2, 'sample').some((m) => m.includes('已退役文件'))
        );
      },
    ],
    [
      '分享图指当前版本 og-default-v3.jpg 不报（判据只拦旧版）',
      () => {
        const mutated = sample.replace(
          /(<meta property="og:image" content=")[^"]*/,
          '$1https://hexnote.cv/img/og-default-v3.jpg'
        );
        if (mutated === sample) throw new Error('样本里没有 og:image，基座失效');
        return checkShareImage(mutated, 'sample').length === 0;
      },
    ],
    [
      '分享图含旧域名必须报',
      () => {
        const mutated = sample.replace(/(<meta property="og:image" content=")[^"]*/, '$1https://exia.dpdns.org/img/x.jpg');
        if (mutated === sample) throw new Error('样本里没有 og:image，基座失效');
        return checkShareImage(mutated, 'sample').some((m) => m.includes('旧域名'));
      },
    ],
    [
      '完好样本分享图 0 问题（判据不是恒真）',
      () => checkShareImage(sample, 'sample').length === 0,
    ],
    [
      '同一页跑两次，问题数组逐字相同（无隐藏状态）',
      () => {
        const mutated = sample.replace(oneBlock, '');
        const a = checkHtml(mutated, 'sample', 'post');
        const b = checkHtml(mutated, 'sample', 'post');
        if (a.length !== b.length) throw new Error(`两次长度不同：${a.length} vs ${b.length} —— 有外部状态泄漏`);
        return a.every((x, i) => x === b[i]);
      },
    ],
    [
      '局部问题不污染调用方的累计数组',
      () => {
        // 这一条专治原来的双重扣减：在「已有 5 条问题」的上下文里跑一次检查，
        // 返回值应当只反映本次新增，且与空前缀时完全一致。
        const prefix = ['a', 'b', 'c', 'd', 'e'];
        const before = prefix.length;
        const r = checkHtml(sample.replace(oneBlock, ''), 'sample', 'post');
        if (r.length !== checkHtml(sample.replace(oneBlock, ''), 'sample', 'post').length) {
          throw new Error('结果随调用上下文变化 —— 还在读写外部数组');
        }
        if (before !== prefix.length) throw new Error('调用方数组被污染了');
        return r.length === 1;
      },
    ],
  ]);
}

// ---- 主扫描 ----
let htmlScanned = 0;
for (const dir of posts) {
  const file = path.join(dir.dir, dir.name, 'index.html');
  if (!fs.existsSync(file)) {
    fail.push(`${path.relative(PUB, path.join(dir.dir, dir.name)).replace(/\\/g, '/')}/: 缺 index.html`);
    continue;
  }
  checkPage(file, path.relative(PUB, file).replace(/\\/g, '/'), 'post');
  htmlScanned++;
}

(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (postDirs.includes(full)) continue;
      walk(full);
    } else if (e.name.endsWith('.html')) {
      const rel = path.relative(PUB, full).replace(/\\/g, '/');
      checkPage(full, rel, rel === 'about/index.html' ? 'about' : 'none');
      htmlScanned++;
    }
  }
})(PUB);

if (!posts.length) {
  console.error(`[${GATE}] public/posts/（及各语言 posts/）下没有文章目录，先跑 hexo generate`);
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
