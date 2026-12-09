/**
 * 站内死链闸门：public/ 下每个内链 href 都必须在产物里有落点。
 *
 * 它以前只是「审计」——打印报告、exit 0、不在 CI 里。等于没有。
 * 现在默认有死链就 exit 1；要只看报告加 --report。
 *
 * 判据里唯一容易错的地方是 percent-encoded：
 *   标签/分类页的 href 是 /tags/%E4%B8%BB%E9%A2%98 这种形式，而产物目录名是
 *   解码后的中文。不解码就会把 170 处正常链接全报成死链（踩过）。
 *   所以解码抽成 decodeTarget 单独测——这条判据错了，整张报告都是噪音。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { selftest, scanAssert, seal } = require('./lib/gate');

const GATE = 'link-audit';
const REPORT_ONLY = process.argv.includes('--report');
const PUB = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..', 'public');

if (!fs.existsSync(PUB)) {
  console.error(`[${GATE}] public/ 不存在，先跑 hexo generate`);
  process.exit(1);
}

const missing = new Map(); // target -> [source pages]

function exists(p) {
  const abs = path.join(PUB, p);
  if (fs.existsSync(abs)) {
    const st = fs.statSync(abs);
    if (st.isFile()) return true;
    if (st.isDirectory() && fs.existsSync(path.join(abs, 'index.html'))) return true;
  }
  if (fs.existsSync(abs + '.html')) return true;
  return false;
}

/** href 里取出来的原始路径 → 用于比对的 clean 路径。非法编码按原样保留。 */
function decodeTarget(raw) {
  let t = raw;
  try {
    t = decodeURIComponent(t);
  } catch {
    /* 非法编码，按原样比对 */
  }
  return t.replace(/\/+$/, '') || '/';
}

// ---- 判据自检 ----
const POSTS = path.join(PUB, 'posts');
const onePostDir = fs.existsSync(POSTS)
  ? fs.readdirSync(POSTS, { withFileTypes: true }).find((e) => e.isDirectory())
  : null;

selftest(GATE, [
  ['percent-encoded 中文必须被解码', () => decodeTarget('/tags/%E4%B8%BB%E9%A2%98') === '/tags/主题'],
  ['尾部斜杠必须被吃掉', () => decodeTarget('/posts/abc///') === '/posts/abc'],
  ['根路径归一成 /', () => decodeTarget('/') === '/'],
  ['不存在的路径必须判死', () => exists('/definitely-not-here-xyz-123') === false],
  [
    '真实存在的文章页必须判活',
    () => {
      if (!onePostDir) throw new Error('产物里没有文章目录，基座失效');
      return exists(`/posts/${onePostDir.name}/`) === true;
    },
  ],
  [
    '非法 percent 编码不许抛异常',
    () => {
      try {
        decodeTarget('/tags/%E4%ZZ');
        return true;
      } catch {
        return false;
      }
    },
  ],
]);

// ---- 主扫描 ----
let htmlScanned = 0;

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'img' || e.name === 'css' || e.name === 'js') continue;
      walk(full);
    } else if (e.name.endsWith('.html')) {
      htmlScanned++;
      const html = fs.readFileSync(full, 'utf8');
      const rel = '/' + path.relative(PUB, full).replace(/\\/g, '/');
      const re = /href="(\/[^"#?]*)/g;
      let m;
      while ((m = re.exec(html))) {
        if (m[1].startsWith('//')) continue;
        const clean = decodeTarget(m[1]);
        if (clean === '/' || clean === '') continue;
        if (!exists(clean)) {
          if (!missing.has(clean)) missing.set(clean, new Set());
          missing.get(clean).add(rel);
        }
      }
    }
  }
}

walk(PUB);

const postDirs = fs.readdirSync(POSTS, { withFileTypes: true }).filter((e) => e.isDirectory()).length;
scanAssert(GATE, 'HTML 文件', htmlScanned, postDirs);

if (!missing.size) {
  seal(GATE, true, `[${GATE}] 通过：${htmlScanned} 个页面，内部链接全部有对应产物`);
  process.exit(0);
}

const total = [...missing.values()].reduce((a, s) => a + s.size, 0);
console.log(`[${GATE}] ${missing.size} 个死链目标 / 共 ${total} 处引用：`);
for (const [t, srcs] of [...missing].sort((a, b) => b[1].size - a[1].size)) {
  console.log(`  ${t}  ← ${srcs.size} 处，例：${[...srcs].slice(0, 3).join(', ')}`);
}

if (REPORT_ONLY) {
  console.log(`[${GATE}] --report：只报告，不拦发布`);
  process.exit(0);
}
console.error(`[${GATE}] 有死链，拒绝发布`);
process.exit(1);
