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
 *
 * 2026-12-10 修掉一处自欺：
 *   原来有个分支 `if (checked === 0 && bareManifest === 0 && bad.length === 0) 通过`。
 *   「什么都没检查」被当成了通过的理由。产物目录空、walk 路径写错、正则被改坏，
 *   三种情况都会走进这个分支然后打印通过。现在改成扫描量断言 + 判据自检。
 */
const fs = require('fs');
const path = require('path');
const { selftest, scanAssert, seal } = require('./lib/gate');

const GATE = 'verify-asset';
const PUB = path.resolve(__dirname, '..', 'public');
const REF_RE = /(?:href|src)="(\/(?:css|js)\/[^"?#]+\.(?:css|js))"/g;
const IMPORT_RE = /import\(\s*(["'])(\/(?:css|js)\/[^"'?#]+\.(?:css|js))\1\s*\)/g;
const IMG_ATTR_RE = /(?:\b(?:src|data-lazy-src|data-src|href)=")(\/img\/[^"?#\s]+?\.(?:webp|png|jpe?g|gif|svg|ico))"/gi;
const IMG_ERR_RE = /(\/img\/[^"'?\s)>]+?\.(?:webp|png|jpe?g|gif|svg|ico))(?!\?v=)/gi;
const IMG_CSS_RE = /url\(\s*['"]?(\/img\/[^"'?\s)]+?\.(?:webp|png|jpe?g|gif|svg|ico))(?!\?v=)/gi;
const BARE_MANIFEST_RE = /href="\/manifest\.json"/;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** 纯函数：喂 html，返回这页里所有「未版本化」的引用。自检靠它做变异测试。 */
function scanHtml(html, rel) {
  const out = [];
  for (const m of html.matchAll(REF_RE)) out.push(`${rel} -> ${m[1]}`);
  for (const m of html.matchAll(IMPORT_RE)) out.push(`${rel} -> ${m[2]}（动态 import 裸引用）`);
  for (const m of html.matchAll(IMG_ATTR_RE)) out.push(`${rel} -> ${m[1]}（图片裸引用）`);
  for (const m of html.matchAll(/onerror="([^"]*)"/gi)) {
    for (const im of m[1].matchAll(IMG_ERR_RE)) out.push(`${rel} -> ${im[1]}（onerror 裸引用）`);
  }
  for (const m of html.matchAll(IMG_CSS_RE)) out.push(`${rel} -> ${m[1]}（CSS url 裸引用）`);
  if (BARE_MANIFEST_RE.test(html)) out.push(`${rel} -> /manifest.json（未换内容哈希文件名）`);
  return out;
}

if (!fs.existsSync(PUB)) {
  console.error(`[${GATE}] public/ 不存在，先跑 hexo generate`);
  process.exit(1);
}

// ---- 判据自检：每条正则都要有「该命中」和「不该命中」两侧 ----
selftest(GATE, [
  [
    'CSS/JS 裸引用必须命中',
    () => scanHtml('<link href="/css/index.css">', 'x').some((m) => m.includes('/css/index.css')),
  ],
  [
    'CSS/JS 带哈希必须不命中',
    () => scanHtml('<link href="/css/index.abc123def0.css?v=abc123def0">', 'x').length === 0,
  ],
  [
    '动态 import 裸引用必须命中',
    () => scanHtml("import('/js/friends/index.js')", 'x').some((m) => m.includes('动态 import 裸引用')),
  ],
  [
    '动态 import 带哈希必须不命中',
    () => scanHtml("import('/js/friends/index.js?v=abc123def0')", 'x').length === 0,
  ],
  [
    '图片裸引用必须命中',
    () => scanHtml('<img src="/img/cover-1.webp">', 'x').some((m) => m.includes('图片裸引用')),
  ],
  [
    '图片带 ?v= 必须不命中',
    () => scanHtml('<img src="/img/cover-1.webp?v=abc123">', 'x').length === 0,
  ],
  [
    'onerror 兜底里的裸图必须命中',
    () =>
      scanHtml('<img src="/img/a.webp?v=1" onerror="this.src=\'/img/a.jpg\'">', 'x').some((m) =>
        m.includes('onerror 裸引用')
      ),
  ],
  [
    'CSS url() 裸图必须命中',
    () => scanHtml('<style>.a{background:url(/img/bg.png)}</style>', 'x').some((m) => m.includes('CSS url 裸引用')),
  ],
  [
    '裸 manifest 必须命中',
    () => scanHtml('<link rel="manifest" href="/manifest.json">', 'x').some((m) => m.includes('manifest')),
  ],
  [
    '哈希版 manifest 必须不命中',
    () => scanHtml('<link rel="manifest" href="/manifest.abc123def0.json">', 'x').length === 0,
  ],
  ['空页面必须 0 命中（防止正则在空串上乱报）', () => scanHtml('', 'x').length === 0],
]);

// ---- 主扫描 ----
const bad = [];
let htmlScanned = 0;
for (const file of walk(PUB)) {
  if (!file.endsWith('.html')) continue;
  htmlScanned++;
  const rel = path.relative(PUB, file).replace(/\\/g, '/');
  bad.push(...scanHtml(fs.readFileSync(file, 'utf8'), rel));
}

// 扫描量：必须真的扫到了页面。0 个页面说明产物没生成或路径错了，
// 这时候「没有裸引用」是一个没有信息量的结论。
const posts = fs.existsSync(path.join(PUB, 'posts'))
  ? fs.readdirSync(path.join(PUB, 'posts'), { withFileTypes: true }).filter((e) => e.isDirectory()).length
  : 0;
scanAssert(GATE, 'HTML 文件', htmlScanned, Math.max(posts, 1));

// manifest 哈希版必须真的生成，否则页面引用 404
if (
  fs.existsSync(path.join(PUB, 'manifest.json')) &&
  !fs.readdirSync(PUB).some((f) => /^manifest\.[0-9a-f]{10}\.json$/.test(f))
) {
  bad.push('缺少 manifest.<hash>.json 产物');
}

if (bad.length) {
  console.error(`[${GATE}] 发现 ${bad.length} 处未版本化引用，拒绝发布：`);
  for (const line of [...new Set(bad)].slice(0, 10)) console.error('  ' + line);
  process.exit(1);
}

seal(GATE, true, `[${GATE}] 通过：${htmlScanned} 个 HTML 里没有裸的 CSS/JS/图片/manifest 引用`);
