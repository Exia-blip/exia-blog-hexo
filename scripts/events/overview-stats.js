/**
 * 总纲防腐：构建期把真实数字注入到架构总览页
 *
 * 为什么需要：
 *   总纲的价值全在准确，而它是手写的。升一次主题、拆一次包、加几篇文章，
 *   里面那张常量表就过期。过期一处的索引页比没有索引更害人 —— 读者按它去核对，
 *   会得出「站点和文档不一致」的结论，然后不再信任任何一篇。
 *
 * 做法：
 *   正文里写 @@SITE_FILES@@ 这类 token，exit 阶段扫 public/ 统计真实值并替换。
 *   替换范围是产物里**所有** .html，不是指定的几篇 —— 因为文章摘要会被首页 /
 *   归档页引用，token 会跟着摘要一起跑到别的页面上。
 *   挂在 exit 而不是 after_generate：后者触发时路由文件还在异步落盘，改完会被覆盖
 *   （同 asset-version.js 的理由，见那篇《内容哈希四件套》）。
 *
 * 与其他 exit 钩子的关系：
 *   注册顺序按文件名排：asset-version → cloudflare-headers → image-assets → 本脚本。
 *   本脚本必须最后跑：asset-version / image-assets 会给 HTML 里的 CSS/JS/图片引用
 *   挂 ?v=<哈希>，改变文件体积；先统计再挂哈希，注入的「N 文件 / X MB」就会和产物不符。
 *
 * 配套闸门：tools/verify-overview-stats.js 在 CI 里断言没有残留 token。
 */
const fs = require('fs');
const path = require('path');

// 至少要出现在产物里的三篇「引用同一口径」的文章。它们不参与替换范围限制
// （替换是全站 HTML 扫的，见 inject 注释），列在这里只为在它们消失时报错，
// 避免文章改名 / abbrlink 撞车后注入静默失效。
const TARGET_ABBRS = ['a7c3e91b', 'b4e8d26f', 'c8f2a70d'];
const MB = 1024 * 1024;

function walk(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    // 只统计带扩展名的文件：_headers / _redirects 这类由构建脚本在 exit 阶段
    // 后写，是否已落盘取决于监听器执行顺序，计入会让数字抖动。
    else if (path.extname(e.name)) out.push(full);
  }
  return out;
}

function sizeOf(dir) {
  const files = walk(dir);
  let bytes = 0;
  for (const f of files) {
    try {
      bytes += fs.statSync(f).size;
    } catch {
      /* 统计时文件可能正在被替换，跳过即可 */
    }
  }
  return { files: files.length, bytes };
}

function readJSON(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return {};
  }
}

function pad(n, digits = 1) {
  return n.toFixed(digits).replace(/\.0$/, '');
}

function buildStats() {
  const root = hexo.base_dir;
  const pub = hexo.public_dir;

  const site = sizeOf(pub);
  const img = sizeOf(path.join(pub, 'img'));
  const imgSrc = sizeOf(path.join(root, 'source', 'img'));
  // 图片里最大的一个文件：用来在文章里说明「没有一张图超过 X KB」
  let maxImg = { bytes: 0, name: '' };
  for (const f of walk(path.join(pub, 'img'))) {
    try {
      const st = fs.statSync(f);
      if (st.size > maxImg.bytes) maxImg = { bytes: st.size, name: path.basename(f) };
    } catch {
      /* 统计时文件可能正在被替换 */
    }
  }

  // 文章目录：默认语言 public/posts + 其它语言 public/<lang>/posts
  const countPostDirs = (dir) =>
    fs.existsSync(dir)
      ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).length
      : 0;
  let posts = countPostDirs(path.join(pub, 'posts'));
  if (fs.existsSync(pub)) {
    for (const e of fs.readdirSync(pub, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === 'posts') continue;
      const d = path.join(pub, e.name, 'posts');
      if (fs.existsSync(d) && fs.statSync(d).isDirectory()) posts += countPostDirs(d);
    }
  }

  const pkg = readJSON(path.join(root, 'package.json'));
  const deps = pkg.dependencies || {};
  const themePkg = readJSON(path.join(root, 'themes', 'anzhiyu', 'package.json'));

  let nodeVer = '';
  try {
    nodeVer = fs.readFileSync(path.join(root, '.node-version'), 'utf8').trim();
  } catch {
    nodeVer = process.version.replace(/^v/, '');
  }

  const clean = (v) => String(v || '').replace(/^[\^~>=<\s]+/, '') || '—';
  const pct = site.bytes ? Math.round((img.bytes / site.bytes) * 100) : 0;

  return {
    SITE_FILES: String(site.files),
    SITE_SIZE_MB: pad(site.bytes / MB),
    IMG_FILES: String(img.files),
    IMG_SIZE_MB: pad(img.bytes / MB),
    IMG_SRC_FILES: String(imgSrc.files),
    IMG_SRC_SIZE_MB: pad(imgSrc.bytes / MB),
    IMG_SHARE_PCT: String(pct),
    IMG_FREE_MB: pad((site.bytes - img.bytes) / MB),
    MAX_IMG_KB: String(Math.round(maxImg.bytes / 1024)),
    MAX_IMG_NAME: maxImg.name,
    POST_COUNT: String(posts),
    HEXO_VER: clean(pkg.hexo && pkg.hexo.version),
    THEME_VER: clean(themePkg.version),
    NODE_VER: nodeVer,
    ABBRLINK_VER: clean(deps['hexo-abbrlink']),
    SEARCHDB_VER: clean(deps['hexo-generator-searchdb']),
    OFFLINE_VER: clean(deps['hexo-offline']),
    BANGUMI_VER: clean(deps['hexo-bilibili-bangumi']),
    PUG_VER: clean(deps['hexo-renderer-pug']),
    STYLUS_VER: clean(deps['hexo-renderer-stylus']),
    MDIT_VER: clean(deps['hexo-renderer-markdown-it']),
    BUILD_DATE: new Date().toISOString().slice(0, 10),
  };
}

function inject() {
  const stats = buildStats();
  let totalHits = 0;
  const touched = [];

  // 全站扫，不是只扫那三篇。
  //
  // 原因：token 会以「引用」的形式跑到别的页面去。首页 / 归档 / 标签页的卡片
  // 渲染的是文章正文的摘要（theme 的 post-ui 取 content），摘要里带着
  // 「245 个文件」这类 token 的话，就原样印在首页上给读者看了。
  // 2026-12-05 实测：只有 /index.html 残留 13 处，正是这个渠道。
  // 所以按页面挑 target 是错的方向——只要产物里有 token，就应该被替换。
  //
  // .xml 也要扫：atom.xml 的 content:encoded 是全文，search.xml 存全部文章的
  // 原始正文。2026-12-10 实测这两个文件里躺着 40+ 处 SITE_FILES / POST_COUNT，
  // 站内搜一下 token 名就能搜出来。之前只扫 .html，一直没发现。
  const htmlFiles = walk(hexo.public_dir).filter((f) => f.endsWith('.html') || f.endsWith('.xml'));

  for (const abbr of TARGET_ABBRS) {
    const file = path.join(hexo.public_dir, 'posts', abbr, 'index.html');
    if (!fs.existsSync(file)) hexo.log.warn(`[overview-stats] 没找到产物页：/posts/${abbr}/（文章被删或 abbrlink 变了？）`);
  }

  for (const file of htmlFiles) {
    let before;
    try {
      before = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (!before.includes('@@')) continue;

    let hits = 0;
    const after = before.replace(/@@([A-Z0-9_]+)@@/g, (whole, key) => {
      if (!(key in stats)) return whole; // 未知 token 原样保留，交给闸门报错
      hits++;
      return stats[key];
    });

    if (!hits) continue; // 只有不认识的 token，交给下面的残留告警
    fs.writeFileSync(file, after);
    totalHits += hits;
    touched.push(`${path.relative(hexo.public_dir, file).replace(/\\/g, '/')}×${hits}`);

    // PROBE_ 前缀归 probe-stats.js（字母序 o < p，本脚本先跑，那时它们还没被替换）。
    // 不豁免的话这里会先报一轮假警告，日志里看起来像注入失败。
    const left = after.match(/@@(?!PROBE_)[A-Z0-9_]+@@/g);
    if (left) hexo.log.warn(`[overview-stats] ${file} 残留未知 token：${[...new Set(left)].join(' ')}`);
  }

  if (!totalHits) {
    hexo.log.warn('[overview-stats] 一处 token 都没替换，检查文章里的占位符');
    return;
  }

  hexo.log.info(`[overview-stats] 注入 ${totalHits} 处，涉及 ${touched.length} 个页面：${touched.join(' ')}`);
  hexo.log.info(
    `[overview-stats] 口径：${stats.POST_COUNT} 篇 / ${stats.SITE_FILES} 文件 / ` +
      `${stats.SITE_SIZE_MB}MB，图片 ${stats.IMG_FILES} 文件 ${stats.IMG_SIZE_MB}MB（${stats.IMG_SHARE_PCT}%），` +
      `Hexo ${stats.HEXO_VER} / 主题 ${stats.THEME_VER} / Node ${stats.NODE_VER}`
  );
}

// exit 监听器由 Hexo 按脚本加载顺序注册，实测这个顺序在新增文件后会变
// （asset-version 与 image-assets 谁先跑不固定），靠文件名排序不可靠。
// nextTick 排在同步监听器之后、hexo-cli 的 process.exit() 之前，
// 保证统计永远发生在所有改写 HTML / 生成哈希文件之后。
hexo.on('exit', () => process.nextTick(inject));
