/**
 * 给本地 CSS/JS 引用挂内容哈希：/css/index.css -> /css/index.css?v=9f3c1a2b7d
 *
 * 为什么需要：
 * Cloudflare 的 zone 级 Browser Cache TTL 会把源站的 Cache-Control 改写成
 * max-age=14400，也就是「发版后最多 4 小时内，回访用户还在用旧样式/旧脚本」。
 * 这个改写发生在边缘出口，源站 _headers 里写什么都不管用；改名 TTL 需要
 * Zone Settings:Edit 权限，wrangler 的 OAuth 令牌没有。
 *
 * 用内容哈希把 URL 变成新地址，缓存键随之改变，旧缓存自然失效：
 * - 内容没变 -> URL 不变 -> 4 小时缓存照旧命中，回访零请求
 * - 内容变了 -> URL 变 -> 立刻拿新文件
 * 效果比「Respect origin TTL」（每次回访都要 304）更好，且不依赖任何控制台设置。
 *
 * 挂在 exit 事件上做：Hexo 8 的 after_generate 触发时，路由文件还在异步落盘，
 * 此时改写 HTML 会被随后的写入覆盖（实测改完 34 个页面，产物里一个都没留下）。
 * exit 是 CLI 收尾阶段，public/ 已全部写完，改写才稳。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ASSET_DIRS = ['css', 'js', 'anzhiyu'];
const ASSET_EXT = /\.(css|js)$/;
// 只匹配本地绝对路径的样式/脚本引用，跳过外链、协议相对地址和已带 query 的
const REF_RE = /(href|src)="(\/(?:css|js|anzhiyu)\/[^"?#]+\.(?:css|js))"/g;
// 动态 import('/js/...') 同样需要 ?v=：/js/* 一年 immutable，裸路径发版后拿不到新代码
const IMPORT_RE = /import\(\s*(["'])(\/(?:css|js|anzhiyu)\/[^"'?#]+\.(?:css|js))\1\s*\)/g;
// PWA manifest 同理：/manifest.json 本身只给 1 小时缓存兜底，页面实际引用内容哈希版。
// 图标一改，manifest 内容变 → 文件名变 → 立刻生效，不用等旧副本过期。
const MANIFEST_RE = /href="\/manifest\.json"/g;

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
    else out.push(full);
  }
  return out;
}

function hashFile(file) {
  return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
}

function applyVersion() {
  const pub = hexo.public_dir;

  // 1. 算出 /css/x.css -> v=hash 的映射表
  const version = new Map();
  for (const dir of ASSET_DIRS) {
    for (const file of walk(path.join(pub, dir))) {
      if (!ASSET_EXT.test(file)) continue;
      const urlPath = '/' + path.relative(pub, file).split(path.sep).join('/');
      version.set(urlPath, hashFile(file));
    }
  }
  if (!version.size) {
    hexo.log.warn('[asset-version] 没找到任何 CSS/JS 产物，跳过');
    return;
  }

  const manifestFile = path.join(pub, 'manifest.json');
  let manifestHref = null;
  if (fs.existsSync(manifestFile)) {
    const hash = hashFile(manifestFile);
    manifestHref = `/manifest.${hash}.json`;
    fs.copyFileSync(manifestFile, path.join(pub, `manifest.${hash}.json`));
  }

  // 2. 改写所有 HTML 里的引用
  let pages = 0;
  let refs = 0;
  let manifestRefs = 0;
  for (const file of walk(pub)) {
    if (!file.endsWith('.html')) continue;
    const html = fs.readFileSync(file, 'utf8');
    let out = html.replace(REF_RE, (whole, attr, url) => {
      const hash = version.get(url);
      if (!hash) return whole;
      refs++;
      return `${attr}="${url}?v=${hash}"`;
    });
    out = out.replace(IMPORT_RE, (whole, q, url) => {
      const hash = version.get(url);
      if (!hash) return whole;
      refs++;
      return `import(${q}${url}?v=${hash}${q})`;
    });
    if (manifestHref) {
      out = out.replace(MANIFEST_RE, () => {
        manifestRefs++;
        return `href="${manifestHref}"`;
      });
    }
    if (out !== html) {
      fs.writeFileSync(file, out);
      pages++;
    }
  }

  hexo.log.info(`[asset-version] ${version.size} 个资源，改写 ${pages} 个页面 / ${refs} 处引用；manifest ${manifestRefs} 处 → ${manifestHref || '未生成'}`);
}

// CLI 收尾时 public/ 已完全落盘
hexo.on('exit', applyVersion);
