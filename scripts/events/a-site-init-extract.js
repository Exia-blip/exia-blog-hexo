/**
 * 全站内联脚本外置（产物级，exit 阶段）。
 *
 * 背景：head 的 GLOBAL_CONFIG + saveToLocal 与 body 尾的若干全站块
 * （reload-guard / 控制台打印 / 运行时间 / mermaid 检测 / changeContent /
 * visitorMail / pjax 初始化）在 410 个 HTML 里逐字重复，全站内联脚本背着
 * 20 多 KB 死重，也拖累 HTML 边缘缓存（s-maxage=60）的传输体积。
 *
 * 为什么不合并成一个文件：共享块在文档里跨度很大，且顺序敏感——
 *   reload-guard 在 main.js 之前（特殊位置）、pjax 块依赖前面的 pjax.min.js、
 *   运行时间/mermaid 依赖执行点的 DOM 解析进度。合并前置会把它们整体提前，
 *   产生依赖倒置。所以这里每个共享块保持原位置，只把内容换成外链；
 *   相邻的共享块（mermaid + changeContent + visitorMail）合并成一个文件。
 *
 * 语言分版：GLOBAL_CONFIG（i18n_obj 翻译）、运行时间、changeContent 三块
 * zh/en 内容不同 → 文件名带 -en 后缀；其余 zh/en 逐字节相同 → 共享文件。
 *
 *   site-config.js(-en)   GLOBAL_CONFIG
 *   site-store.js         saveToLocal（zh/en 相同）
 *   site-guard.js         reload-guard
 *   site-console.js       控制台打印消除
 *   site-runtime.js(-en)  网站运行时间
 *   site-after.js(-en)    mermaid 检测 + changeContent + visitorMail
 *   site-pjax.js          pjax 初始化块（pjaxSelectors + new Pjax + 事件兜底）
 *
 * 页面特有的块一律保留内联：GLOBAL_CONFIG_SITE（pjax 按 #config-diff 跨页
 * 替换）、lazy-fallback（要尽早启动轮询）、SW 注册（仅首页）、waline/打字机/
 * 复制链接等页面逻辑。
 *
 * 安全阀：按语言分组做逐字节校验，组内任一页的块序列或内容与基准不一致，
 * 整组放弃外置（保持内联）并打警告。
 *
 * 顺序要求：文件名 a- 开头，早于 asset-version.js（a- < as）注册 exit 钩子——
 * 这里先写文件、先替换 HTML 引用，asset-version 再给新 src 补 ?v=。
 * 幂等：HTML 已是外置形式时直接跳过。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { rebuildSwPrecache } = require('../lib/sw-manifest');

const SCRIPT_RE = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;

// file 相同的签名会按页内顺序拼接进同一个文件；en 是否分语言版。
// 注意判据必须只命中「定义块」：saveToLocal 在主题切换块里也有引用
// （saveToLocal.get('theme')），用 win.saveToLocal = { 才不会把消费块
// 错认成定义块——那种误匹配会让组区间横跨整个文档，被相邻性检查拦掉。
const SIGS = [
  { name: 'config', file: 'site-config', en: true, head: true, test: (b) => b.includes('const GLOBAL_CONFIG = {') },
  { name: 'store', file: 'site-store', en: false, head: true, test: (b) => b.includes('win.saveToLocal = {') },
  { name: 'guard', file: 'site-guard', en: false, head: false, test: (b) => b.includes('const MAX_WAIT') },
  { name: 'console', file: 'site-console', en: false, head: false, test: (b) => b.includes('消除控制台打印') },
  { name: 'runtime', file: 'site-runtime', en: true, head: false, test: (b) => b.includes('var grt = new Date') },
  { name: 'mermaid', file: 'site-mermaid', en: false, head: false, test: (b) => b.includes('.mermaid-wrap') },
  // changeContent 与 visitorMail 之间在文章页会隔着 walineFn 等页特有块，
  // 必须各自独立签名；visitorMail 只有 22b，不值得外置，保留内联。
  { name: 'change', file: 'site-change', en: true, head: false, test: (b) => b.includes('const changeContent') },
  { name: 'pjax', file: 'site-pjax', en: false, head: false, test: (b) => b.trimStart().startsWith('let pjaxSelectors') },
];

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

function md5(s) {
  return crypto.createHash('md5').update(s).digest('hex').slice(0, 8);
}

function applyExtract() {
  const pub = hexo.public_dir;
  const files = walkHtml(pub);
  if (!files.length) return;

  // lang+file -> { seqKey, parts: [body...], pages: n }，seqKey 用于组内一致性校验
  const buckets = new Map();
  // rel -> { lang, cuts: [{at, src, ranges:[{start,end}]}], html }
  const plans = new Map();

  for (const full of files) {
    const rel = path.relative(pub, full).split(path.sep).join('/');
    const html = fs.readFileSync(full, 'utf8');
    if (html.includes('src="/js/site-config')) continue; // 已外置（幂等）
    const headEnd = html.search(/<\/head>/i);
    if (headEnd < 0) continue;
    const lang = rel === 'en' || rel.startsWith('en/') ? 'en' : 'zh';

    const hits = []; // 按文档顺序：{sig, start, end, body, isHead}
    let m;
    SCRIPT_RE.lastIndex = 0;
    while ((m = SCRIPT_RE.exec(html))) {
      const body = m[1];
      if (!body.trim()) continue;
      let sig = null;
      for (const s of SIGS) if (s.test(body)) { sig = s; break; }
      if (!sig) continue;
      hits.push({ sig, start: m.index, end: m.index + m[0].length, body, isHead: m.index < headEnd });
    }
    if (!hits.length) continue;

    // 组键：lang + file + 是否语言版。同一 file 的所有块拼进一个文件；
    // seqKey 记录该页的（file 内）签名顺序 + 内容哈希，跨页必须一致。
    const byFile = new Map(); // file -> [{sig,start,end,body}]
    for (const h of hits) {
      if (!byFile.has(h.sig.file)) byFile.set(h.sig.file, []);
      byFile.get(h.sig.file).push(h);
    }

    const pageCuts = [];
    for (const [file, blocks] of byFile) {
      const sig = blocks[0].sig;
      const fileName = file + (sig.en && lang === 'en' ? '-en' : '') + '.js';
      const bKey = (sig.en ? lang : 'all') + '/' + fileName;
      const seqKey =
        blocks.map((b) => b.sig.name).join(',') + '#' + blocks.map((b) => md5(b.body)).join(',');
      let bucket = buckets.get(bKey);
      if (!bucket) {
        bucket = { variants: new Map() }; // seqKey -> { parts, pages:[{rel,blocks}] }
        buckets.set(bKey, bucket);
      }
      // 拼接替换的安全前提：区间 [first.start, last.end] 内不能夹其它脚本
      // （SRC 引用或页特有块），否则会被一并删掉。
      const seg = html.slice(blocks[0].start, blocks[blocks.length - 1].end);
      const scriptCount = (seg.match(/<script\b/gi) || []).length;
      if (scriptCount !== blocks.length) {
        if (!bucket.warnDisjoint) {
          hexo.log.warn(`[site-init] ${bKey} 在 ${rel} 里与其它脚本交错，该页保持内联`);
          bucket.warnDisjoint = true;
        }
        continue;
      }
      let variant = bucket.variants.get(seqKey);
      if (!variant) {
        variant = { parts: blocks.map((b) => b.body.trim()), pages: [] };
        bucket.variants.set(seqKey, variant);
      }
      variant.pages.push({ rel, blocks, src: fileName, bKey });
      pageCuts.push({ bKey, seqKey });
    }
    if (pageCuts.length) plans.set(rel, { html, cuts: pageCuts });
  }

  // 每桶选出现次数最多的变体作为外置版本（少数派页面该组保留内联：
  // 404 等特殊页结构不同不该绑架全站基准）。出现并列时全部放弃，宁可不动。
  for (const [bKey, bucket] of buckets) {
    const variants = [...bucket.variants.values()].sort((a, b) => b.pages.length - a.pages.length);
    if (variants.length && (variants.length === 1 || variants[0].pages.length > variants[1].pages.length)) {
      bucket.winner = variants[0];
      const rest = variants.slice(1).reduce((a, v) => a + v.pages.length, 0);
      if (rest) hexo.log.info(`[site-init] ${bKey}: ${bucket.winner.pages.length} 页外置，${rest} 页保持内联`);
    } else if (variants.length > 1) {
      hexo.log.warn(
        `[site-init] ${bKey} 变体并列（${variants.map((v) => v.pages.length).join('/')}），整桶保持内联`
      );
    }
  }

  let filesWritten = 0;
  let pagesRewritten = 0;
  let bytesSaved = 0;

  for (const [bKey, bucket] of buckets) {
    if (!bucket.winner) continue;
    const fileName = bKey.split('/')[1];
    // 自己算内容哈希写进 src：asset-version 的加载顺序不确定（不依赖它补 ?v=），
    // 它的 REF_RE 会跳过带 query 的引用，两边顺序怎么排都安全。
    const v = crypto.createHash('md5').update(bucket.winner.parts.join('\n;\n') + '\n').digest('hex').slice(0, 10);
    bucket.srcTag = `<script src="/js/${fileName}?v=${v}"></script>`;
    fs.writeFileSync(path.join(pub, 'js', fileName), bucket.winner.parts.join('\n;\n') + '\n');
    filesWritten++;
  }

  for (const [rel, plan] of plans) {
    // 本页每个 cut 都必须命中该桶的外置版本，任一不符整页保持内联
    const pageCuts = plan.cuts.map((c) => {
      const bucket = buckets.get(c.bKey);
      if (!bucket || !bucket.winner) return null;
      return bucket.winner.pages.find((p) => p.rel === rel) || null;
    });
    if (pageCuts.some((c) => !c)) continue;

    let html = plan.html;
    for (const pc of [...pageCuts].sort((a, b) => b.blocks[0].start - a.blocks[0].start)) {
      const tag = buckets.get(pc.bKey).srcTag;
      let len = 0;
      for (const r of [...pc.blocks].sort((a, b) => b.start - a.start)) {
        html = html.slice(0, r.start) + (r.start === pc.blocks[0].start ? tag : '') + html.slice(r.end);
        len += r.end - r.start;
      }
      bytesSaved += len - tag.length;
    }
    fs.writeFileSync(path.join(pub, rel), html);
    pagesRewritten++;
  }

  if (pagesRewritten) {
    hexo.log.info(
      `[site-init] 外置 ${filesWritten} 个共享脚本文件，改写 ${pagesRewritten} 页，内联脚本净减 ${(bytesSaved / 1024).toFixed(1)}KB`
    );
  }
  // site-*.js 刚写盘：立即重建 SW 预缓存清单（幂等，见 sw-manifest.js）
  rebuildSwPrecache(hexo);
}

hexo.on('exit', applyExtract);
