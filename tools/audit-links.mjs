// 全站内部链接死链审计（只读，不写产物）：node tools/audit-links.mjs
import fs from 'node:fs';
import path from 'node:path';

const PUB = path.resolve('public');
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

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'img' || e.name === 'css' || e.name === 'js') continue;
      walk(full);
    } else if (e.name.endsWith('.html')) {
      const html = fs.readFileSync(full, 'utf8');
      const rel = '/' + path.relative(PUB, full).replace(/\\/g, '/');
      const re = /href="(\/[^"#?]*)/g;
      let m;
      while ((m = re.exec(html))) {
        let target = m[1];
        if (target.startsWith('//')) continue;
        // 标签/分类页的 href 是 percent-encoded（/tags/%E4%B8%BB%E9%A2%98），
        // 产物目录名却是解码后的中文。不解码就会把 170 处正常链接误报成死链。
        try {
          target = decodeURIComponent(target);
        } catch {
          /* 非法编码，按原样比对 */
        }
        const clean = target.replace(/\/+$/, '') || '/';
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
if (!missing.size) {
  console.log('[link-audit] 内部链接全部有对应产物');
} else {
  console.log(`[link-audit] ${missing.size} 个死链目标：`);
  for (const [t, srcs] of [...missing].sort((a, b) => b[1].size - a[1].size)) {
    console.log(`  ${t}  ← ${srcs.size} 处，例：${[...srcs].slice(0, 3).join(', ')}`);
  }
}
