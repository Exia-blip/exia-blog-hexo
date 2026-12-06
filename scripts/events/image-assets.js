/**
 * 图片构建期处理（产物级），两件事：
 *   1) 把 HTML 里真正要下载的 jpg/png 换成同名 webp（meta 的 og:image 保留 jpg）
 *   2) 给所有 /img/ 引用挂 ?v=<内容哈希>，让 /img/* 可以一年 immutable
 *
 * 为什么在产物里换、不改 front-matter：
 *   front-matter 的 cover 同时喂两个地方 —— 页面上的 <img> 和 og:image。
 *   og:image 不能是 webp（微信 / X / Facebook 都不收），所以 cover 必须继续指 jpg；
 *   真正该瘦身的是浏览器要下载的那一份。于是只改 HTML 里的 src / data-lazy-src，
 *   meta 的 content 原样留着。
 *
 * onerror 兜底也在产物里换：主题的 error_img 配置可能写 jpg，主题 JS 还会用
 * &quot; 编码后塞进属性里，共四种写法。改配置只能覆盖模板生成的那两种，产物级
 * 统一替换才不会漏（实测全站 4083 处）。
 *
 * 为什么不做 <picture> 兜底：
 *   主题的懒加载是 vanilla-lazyload 把 data-lazy-src 复制进 src，插 <picture> 会和
 *   它的选择器打架。图片上有现成的 onerror 兜底图，老浏览器最差走到那张，
 *   不会白屏。
 *
 * 顺序要求：
 *   1) 本文件 swap() 先注册、imageVersion() 后注册。Hexo 的 exit 监听器按注册顺序执行，
 *      必须先换完 webp 再算哈希，否则 ?v= 会插在 .jpg 后面导致 webp 替换正则匹配不到。
 *   2) 文件名必须排在 overview-stats.js 之前（image- < o）。挂 ?v= 会让 HTML 体积涨
 *      约 0.2MB，总纲页的文件数/体积是构建期注入的，必须在本脚本改写完之后再统计。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 递归扫描：子目录里也有 webp 版本（links / envelope / post / album ...）。
// 原来只看 public/img 根目录，导致这些图片虽然已经生成 webp，HTML 里仍在下 jpg/png。
function webpBases(dir, root, set = new Set()) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return set;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      webpBases(full, root, set);
      continue;
    }
    if (!/\.webp$/i.test(e.name)) continue;
    const rel = path.relative(root, full).split(path.sep).join('/');
    set.add('/' + rel.replace(/\.webp$/i, ''));
  }
  return set;
}

function walkHtml(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkHtml(full, out);
    else if (e.name.endsWith('.html')) out.push(full);
  }
  return out;
}

function swap() {
  const imgDir = path.join(hexo.public_dir, 'img');
  const bases = webpBases(imgDir, hexo.public_dir);
  if (!bases.size) return;

  let files = 0;
  let hits = 0;
  let errs = 0;

  for (const full of walkHtml(hexo.public_dir)) {
    let html;
    try {
      html = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    if (!html.includes('.jpg') && !html.includes('.png') && !html.includes('.jpeg')) continue;

    let n = 0;
    let fileErrs = 0;
    // 只动这三个属性：src / data-lazy-src / data-src。meta 的 content 不在其中。
    let after = html.replace(
      /(\b(?:src|data-lazy-src|data-src)=")(\/img\/[^"]+?)\.(?:jpe?g|png)(")/gi,
      (whole, pre, base, post) => {
        if (!bases.has(base)) return whole;
        n++;
        return `${pre}${base}.webp${post}`;
      }
    );

    // onerror 兜底：四种写法（单引号 / &quot; / onerror=null;src= / this.src=...;）
    // 统一在产物里换，不依赖主题配置和主题 JS 里的字面量。
    after = after.replace(/(onerror=")([^"]*)(")/gi, (whole, pre, body, post) => {
      let m = 0;
      const next = body.replace(/(\/img\/[^"'?\s]+?)\.(?:jpe?g|png)(?!\?v=)/gi, (u, base) => {
        if (!bases.has(base)) return u;
        m++;
        return `${base}.webp`;
      });
      if (!m) return whole;
      fileErrs += m;
      errs += m;
      return `${pre}${next}${post}`;
    });

    if (!n && !fileErrs) continue;
    fs.writeFileSync(full, after);
    files++;
    hits += n;
  }

  if (hits || errs) {
    hexo.log.info(`[webp-swap] ${hits} 处图片 src 改到 webp，${errs} 处 onerror 兜底改到 webp（涉及 ${files} 个页面），共 ${bases.size} 张有 webp 版本`);
  }
}

// 图片 URL 全带 ?v=<md5 前 10 位> 后，/img/* 可以跟 CSS/JS 一样给一年 immutable：
// 内容变 -> URL 变 -> 立刻拿新图；内容没变 -> 一年缓存全命中。
const IMG_FILE_RE = /\.(?:webp|png|jpe?g|gif|svg|ico)$/i;
const IMG_URL_RE = /\/img\/[^"'?\s)>]+?\.(?:webp|png|jpe?g|gif|svg|ico)(?!\?v=)/gi;
const ATTR_RE = /(\b(?:src|data-lazy-src|data-src|href)=")(\/img\/[^"?#\s]+?\.(?:webp|png|jpe?g|gif|svg|ico))(")/gi;
const CSS_URL_RE = /(url\(\s*)(['"]?)(\/img\/[^"'?\s)]+?\.(?:webp|png|jpe?g|gif|svg|ico))(\2\s*\))/gi;

function imageVersion() {
  const pub = hexo.public_dir;
  const version = new Map();

  (function walk(dir) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full);
        continue;
      }
      if (!IMG_FILE_RE.test(e.name)) continue;
      const urlPath = '/' + path.relative(pub, full).split(path.sep).join('/');
      version.set(urlPath, crypto.createHash('md5').update(fs.readFileSync(full)).digest('hex').slice(0, 10));
    }
  })(path.join(pub, 'img'));

  if (!version.size) return;

  const withVersion = (url) => {
    if (url.includes('?')) return url;
    const h = version.get(url);
    return h ? `${url}?v=${h}` : url;
  };

  let pages = 0;
  let refs = 0;
  for (const full of walkHtml(pub)) {
    const html = fs.readFileSync(full, 'utf8');
    let out = html.replace(ATTR_RE, (whole, pre, url, post) => {
      const next = withVersion(url);
      if (next === url) return whole;
      refs++;
      return `${pre}${next}${post}`;
    });
    out = out.replace(/(onerror=")([^"]*)(")/gi, (whole, pre, body, post) => {
      let n = 0;
      const next = body.replace(IMG_URL_RE, (url) => {
        const v = withVersion(url);
        if (v === url) return url;
        n++;
        return v;
      });
      if (!n) return whole;
      refs += n;
      return `${pre}${next}${post}`;
    });
    out = out.replace(CSS_URL_RE, (whole, p, q, url, s) => {
      const next = withVersion(url);
      if (next === url) return whole;
      refs++;
      return `${p}${q}${next}${s}`;
    });
    if (out === html) continue;
    fs.writeFileSync(full, out);
    pages++;
  }

  hexo.log.info(`[image-version] ${version.size} 张图片，改写 ${pages} 个页面 / ${refs} 处引用`);
}

// 分享卡必须是 1200×630：4 张封面原图是 1200×800，社交平台按 1.91:1 裁剪时
// 会切掉上下各 86px（约 21% 高度），封面压字会被切到。source/img/cover-N.og.jpg
// 是构建前用 sharp 中心裁剪好的 1200×630 版本；这里只改 og:image / twitter:image，
// 页面 <img> 仍用原图（og:image 不收 webp，也不能带 ?v=）。
const OG_RE = /(<meta (?:property="og:image"|name="twitter:image") content="[^"]*?)(\/img\/cover-[1-4])\.jpg(")/g;

function ogSwap() {
  let pages = 0;
  let refs = 0;
  for (const full of walkHtml(hexo.public_dir)) {
    const html = fs.readFileSync(full, 'utf8');
    if (!html.includes('og:image')) continue;
    let n = 0;
    const out = html.replace(OG_RE, (whole, pre, base, post) => {
      n++;
      return `${pre}${base}.og.jpg${post}`;
    });
    if (!n) continue;
    fs.writeFileSync(full, out);
    pages++;
    refs += n;
  }
  if (refs) hexo.log.info(`[og-swap] ${refs} 处分享图指向 1200×630 裁剪版（涉及 ${pages} 个页面）`);
}

hexo.on('exit', swap);
hexo.on('exit', ogSwap);
hexo.on('exit', imageVersion);
