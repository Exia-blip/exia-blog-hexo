/**
 * 发布前闸门：确认产物 HTML 里的 CSS/JS 引用都带了 ?v=<内容哈希>。
 *
 * 因为 _headers 给 /css/* /js/* 设了一年强缓存，万一 asset-version 没跑到
 * （exit 钩子未触发、脚本报错等），部署出去就是「不带 hash + 一年缓存」，
 * 改版后用户一年看不到新样式。这里在 CI 里拦下来。
 *
 * 放在 tools/ 而不是 scripts/：scripts/ 下的文件会被 Hexo 当插件加载，
 * 顶层 process.exit 会把构建进程直接干掉。
 */
const fs = require('fs');
const path = require('path');

const PUB = path.resolve(__dirname, '..', 'public');
const REF_RE = /(?:href|src)="(\/(?:css|js)\/[^"?#]+\.(?:css|js))"/g;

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
for (const file of walk(PUB)) {
  if (!file.endsWith('.html')) continue;
  const html = fs.readFileSync(file, 'utf8');
  for (const m of html.matchAll(REF_RE)) {
    checked++;
    bad.push(`${path.relative(PUB, file)} -> ${m[1]}`);
  }
}

if (checked === 0) {
  console.log('[verify] 没有发现裸的 CSS/JS 引用，通过');
  process.exit(0);
}

console.error(`[verify] 发现 ${checked} 处不带 ?v= 的引用，拒绝发布：`);
for (const line of [...new Set(bad)].slice(0, 10)) console.error('  ' + line);
process.exit(1);
