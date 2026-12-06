/**
 * 封面图换成 webp（构建期，产物级）。
 *
 * 为什么在产物里换、不改 front-matter：
 *   front-matter 的 cover 同时喂两个地方 —— 页面上的 <img> 和 og:image。
 *   og:image 不能是 webp（微信 / X / Facebook 都不收），所以 cover 必须继续指 jpg；
 *   真正该瘦身的是浏览器要下载的那一份。于是只改 HTML 里的 src / data-lazy-src，
 *   meta 的 content 原样留着。
 *
 * 为什么不做 <picture> 兜底：
 *   主题的懒加载是 vanilla-lazyload 把 data-lazy-src 复制进 src，插 <picture> 会和
 *   它的选择器打架。图片上有现成的 onerror 兜底图，老浏览器最差走到那张，
 *   不会白屏。等哪天 webp 之外的格式（avif）要上，再考虑换实现。
 */
const fs = require('fs');
const path = require('path');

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

function swap() {
  const imgDir = path.join(hexo.public_dir, 'img');
  const bases = webpBases(imgDir, hexo.public_dir);
  if (!bases.size) return;

  let files = 0;
  let hits = 0;

  const walk = (dir) => {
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
      if (!e.name.endsWith('.html')) continue;
      let html;
      try {
        html = fs.readFileSync(full, 'utf8');
      } catch {
        continue;
      }
      if (!html.includes('.jpg') && !html.includes('.png')) continue;

      let n = 0;
      // 只动这三个属性：src / data-lazy-src / data-src。meta 的 content 不在其中。
      const after = html.replace(
        /(\b(?:src|data-lazy-src|data-src)=")(\/img\/[^"]+?)\.(?:jpe?g|png)(")/gi,
        (whole, pre, base, post) => {
          if (!bases.has(base)) return whole;
          n++;
          return `${pre}${base}.webp${post}`;
        }
      );
      if (!n) continue;
      fs.writeFileSync(full, after);
      files++;
      hits += n;
    }
  };

  walk(hexo.public_dir);
  if (hits) hexo.log.info(`[webp-swap] ${hits} 处图片引用改到 webp（涉及 ${files} 个页面），共 ${bases.size} 张有 webp 版本`);
}

hexo.on('exit', swap);
