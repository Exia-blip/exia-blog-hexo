/**
 * 发布前闸门：确认架构总览页的数字是真的。
 *
 * 总览页的数字由 scripts/events/overview-stats.js 在 exit 阶段注入。
 * 这个东西会有三种坏法，都是静默的：
 *   1) exit 钩子没跑（脚本报错 / 挂了别的事件）-> 页面里留着 @@SITE_FILES@@ 这种 token
 *   2) 注入了但口径漂移（比如以后改成排除 .map）-> 页面数字与产物实际不符
 *   3) 版本号改了但页面没刷新（缓存 / 手改过 HTML）
 *
 * 这里逐条比对，任一条不符就拒绝发布。口径必须与 overview-stats.js 一致：
 * public/ 下递归所有文件，包含 _headers 与 service-worker。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const ABBR = process.argv[2] || 'a7c3e91b';
const PAGE = path.join(PUB, 'posts', ABBR, 'index.html');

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
    // 与 overview-stats.js 同口径：只数带扩展名的文件，排除 _headers
    else if (e.isFile() && path.extname(e.name)) out.push(full);
  }
  return out;
}

const fail = (msg) => {
  console.error('[verify-overview] ' + msg);
  process.exitCode = 1;
};

if (!fs.existsSync(PAGE)) {
  fail(`总览页不存在：${path.relative(ROOT, PAGE)}，先跑 hexo generate`);
  process.exit(1);
}

const html = fs.readFileSync(PAGE, 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const themeVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'themes', 'anzhiyu', 'package.json'), 'utf8')).version;
const nodeVer = fs.readFileSync(path.join(ROOT, '.node-version'), 'utf8').trim();
const hexoVer = String((pkg.hexo && pkg.hexo.version) || '');

// 1) 残留 token：扫**全站** HTML，不只扫总览页。
//    token 会随文章摘要流进首页 / 归档 / 标签页，只盯一页等于没盯。
const offenders = [];
for (const f of walk(PUB)) {
  if (!f.endsWith('.html')) continue;
  let html;
  try {
    html = fs.readFileSync(f, 'utf8');
  } catch {
    continue;
  }
  if (!html.includes('@@')) continue;
  const left = [...new Set(html.match(/@@[A-Z0-9_]+@@/g) || [])];
  if (left.length) offenders.push(`${path.relative(PUB, f).replace(/\\/g, '/')} → ${left.join(' ')}`);
}
if (offenders.length) fail(`产物里残留未替换的 token（${offenders.length} 个页面）：${offenders.slice(0, 5).join('；')}`);

// 2) 版本号必须出现在页面里
const must = [
  ['Hexo 版本', hexoVer],
  ['主题版本', themeVer],
  ['Node 版本', nodeVer],
];
for (const [label, v] of must) {
  if (!v) continue;
  if (!html.includes(`>${v}<`) && !html.includes(`>${v} `) && !html.includes(`${v}</td>`)) {
    fail(`${label} ${v} 没出现在总览页里（页面没刷新或注入失败）`);
  }
}

// 3) 产物文件数与实测一致
const files = walk(PUB).length;
const m = html.match(/(\d+)\s*文件\s*\/\s*([\d.]+)\s*MB/);
if (!m) {
  fail('找不到「N 文件 / X MB」这行，模板可能被改过');
} else {
  if (Number(m[1]) !== files) fail(`页面写 ${m[1]} 文件，实测 ${files} 文件（口径不一致）`);
  const realMB = walk(PUB).reduce((acc, f) => acc + fs.statSync(f).size, 0) / 1048576;
  if (Math.abs(Number(m[2]) - Number(realMB.toFixed(1))) > 0.15) {
    fail(`页面写 ${m[2]}MB，实测 ${realMB.toFixed(1)}MB`);
  }
}

// 4) 文章数与实际 posts 目录一致
const posts = fs.existsSync(path.join(PUB, 'posts'))
  ? fs.readdirSync(path.join(PUB, 'posts'), { withFileTypes: true }).filter((d) => d.isDirectory()).length
  : 0;
if (!html.includes(`${posts} 篇`)) fail(`页面里找不到「${posts} 篇」，文章数口径不一致`);

if (process.exitCode) {
  console.error('[verify-overview] 校验失败，拒绝发布');
} else {
  console.log(`[verify-overview] 通过：${posts} 篇 / ${files} 文件 / Hexo ${hexoVer} / 主题 ${themeVer} / Node ${nodeVer}`);
}
