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
 *   挂在 exit 而不是 after_generate：后者触发时路由文件还在异步落盘，改完会被覆盖
 *   （同 asset-version.js 的理由，见那篇《内容哈希四件套》）。
 *
 * 与 asset-version.js 的关系：
 *   两者都挂在 exit、都是同步 FS 操作，注册顺序按文件名排，串行执行不会互相覆盖。
 *   本脚本只替换 token，不碰 CSS/JS 引用；体积与文件数的统计也不受 ?v= 影响。
 *
 * 配套闸门：tools/verify-overview-stats.js 在 CI 里断言没有残留 token。
 */
const fs = require('fs');
const path = require('path');

// 需要注入统计数字的页面。新增一篇「引用同一口径」的文章时加到这里，
// 正文里写同样的 @@TOKEN@@ 即可，不要在文章里手抄数字。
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

  const posts = fs.existsSync(path.join(pub, 'posts'))
    ? fs.readdirSync(path.join(pub, 'posts'), { withFileTypes: true }).filter((e) => e.isDirectory()).length
    : 0;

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
  const missing = [];

  for (const abbr of TARGET_ABBRS) {
    const file = path.join(hexo.public_dir, 'posts', abbr, 'index.html');
    if (!fs.existsSync(file)) {
      missing.push(abbr);
      continue;
    }

    const before = fs.readFileSync(file, 'utf8');
    if (!before.includes('@@')) continue; // 这篇没写 token，跳过

    let hits = 0;
    const after = before.replace(/@@([A-Z0-9_]+)@@/g, (whole, key) => {
      if (!(key in stats)) return whole; // 未知 token 原样保留，交给 CI 闸门报错
      hits++;
      return stats[key];
    });

    fs.writeFileSync(file, after);
    totalHits += hits;

    const left = after.match(/@@[A-Z0-9_]+@@/g);
    if (left) hexo.log.warn(`[overview-stats] /posts/${abbr}/ 残留未知 token：${[...new Set(left)].join(' ')}`);
  }

  if (missing.length) hexo.log.warn(`[overview-stats] 没找到这些页面的产物，跳过：${missing.join(' ')}`);
  if (!totalHits) {
    hexo.log.warn('[overview-stats] 一处 token 都没替换，检查文章里的占位符');
    return;
  }

  hexo.log.info(
    `[overview-stats] 注入 ${totalHits} 处：${stats.POST_COUNT} 篇 / ${stats.SITE_FILES} 文件 / ` +
      `${stats.SITE_SIZE_MB}MB，图片 ${stats.IMG_FILES} 文件 ${stats.IMG_SIZE_MB}MB（${stats.IMG_SHARE_PCT}%），` +
      `Hexo ${stats.HEXO_VER} / 主题 ${stats.THEME_VER} / Node ${stats.NODE_VER}`
  );
}

hexo.on('exit', inject);
