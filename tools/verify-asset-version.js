/**
 * 发布前闸门：确认产物 HTML 里的 CSS/JS/图片引用都带了 ?v=<内容哈希>。
 *
 * 因为 _headers 给 /css/* /js/* /img/* 设了一年强缓存，万一版本化钩子没跑到
 * （exit 钩子未触发、脚本报错等），部署出去就是「不带 hash + 一年缓存」，
 * 改版后用户一年看不到新样式/新图。这里在 CI 里拦下来。
 *
 * og:image 的 meta content 故意不检查：社交平台不收 webp，它必须保留裸 jpg。
 *
 * 放在 tools/ 而不是 scripts/：scripts/ 下的文件会被 Hexo 当插件加载，
 * 顶层 process.exit 会把构建进程直接干掉。
 */
const fs = require('fs');
const path = require('path');

const PUB = path.resolve(__dirname, '..', 'public');
const REF_RE = /(?:href|src)="(\/(?:css|js)\/[^"?#]+\.(?:css|js))"/g;
const IMG_ATTR_RE = /(?:\b(?:src|data-lazy-src|data-src|href)=")(\/img\/[^"?#\s]+?\.(?:webp|png|jpe?g|gif|svg|ico))"/gi;
const IMG_ERR_RE = /(\/img\/[^"'?\s)>]+?\.(?:webp|png|jpe?g|gif|svg|ico))(?!\?v=)/gi;
const IMG_CSS_RE = /url\(\s*['"]?(\/img\/[^"'?\s)]+?\.(?:webp|png|jpe?g|gif|svg|ico))(?!\?v=)/gi;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

if (!fs.existsSync(PUB)) {
  console.error('[verify] public/ 不存在，先跑 hexo generate');
  process.exit(1);
}

const bad = [];
let checked = 0;
let bareManifest = 0;
for (const file of walk(PUB)) {
  if (!file.endsWith('.html')) continue;
  const html = fs.readFileSync(file, 'utf8');
  for (const m of html.matchAll(REF_RE)) {
    checked++;
    bad.push(`${path.relative(PUB, file)} -> ${m[1]}`);
  }
  for (const m of html.matchAll(IMG_ATTR_RE)) {
    checked++;
    bad.push(`${path.relative(PUB, file)} -> ${m[1]}（图片裸引用）`);
  }
  for (const m of html.matchAll(/onerror="([^"]*)"/gi)) {
    for (const im of m[1].matchAll(IMG_ERR_RE)) {
      checked++;
      bad.push(`${path.relative(PUB, file)} -> ${im[1]}（onerror 裸引用）`);
    }
  }
  for (const m of html.matchAll(IMG_CSS_RE)) {
    checked++;
    bad.push(`${path.relative(PUB, file)} -> ${m[1]}（CSS url 裸引用）`);
  }
  if (/href="\/manifest\.json"/.test(html)) {
    bareManifest++;
    bad.push(`${path.relative(PUB, file)} -> /manifest.json（未换内容哈希文件名）`);
  }
}

// manifest 哈希版必须真的生成，否则页面引用 404
if (fs.existsSync(path.join(PUB, 'manifest.json')) &&
    !fs.readdirSync(PUB).some(f => /^manifest\.[0-9a-f]{10}\.json$/.test(f))) {
  bad.push('缺少 manifest.<hash>.json 产物');
}

if (checked === 0 && bareManifest === 0 && bad.length === 0) {
  console.log('[verify] 没有裸的 CSS/JS 或 manifest 引用，通过');
  process.exit(0);
}

if (bad.length) {
  console.error(`[verify] 发现 ${bad.length} 处未版本化引用，拒绝发布：`);
  for (const line of [...new Set(bad)].slice(0, 10)) console.error('  ' + line);
  process.exit(1);
}
console.log('[verify] 通过');
