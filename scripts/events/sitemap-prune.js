/**
 * sitemap 的两处失真，都在 exit 阶段修。
 *
 * 一、混进了非页面资源。
 * hexo-generator-sitemap 把带 index.html 的页面收进去没问题，但主题的几个生成器
 * 会额外产出 /manifest.json、/json/music.json、/bangumis.json 这类 JSON —— 它们
 * 同样带 URL，就一起进了 sitemap。把 JSON 当页面提交给搜索引擎，后果不是「多一条」
 * 那么轻：抓取配额被浪费，而 sitemap 的「已提交 / 已收录」比例会一直上不去。
 * 这里把 <loc> 以 .json/.txt 结尾的 <url> 整块删掉。
 *
 * 二、漏掉了生成器页面。
 * 该插件只收 locals.posts + locals.pages —— 也就是「有 front-matter 的东西」。
 * /bangumis/（hexo-bilibili-bangumi）和 /comments/（hexo-butterfly-envelope）是插件
 * 直接 route.set 出来的路由，没有 page 对象，于是永远进不了 sitemap：线上有页面、
 * 有内链、能被抓，sitemap 里却没有。这里按白名单补回去。
 *
 * 用正则而不是 XML parser：这份文件是 hexo 自己生成的、结构固定，引入 parser 只为
 * 删/插几行不值得。
 */
const fs = require('fs');
const path = require('path');

const NON_PAGE = /\.(?:json|txt|xml|webmanifest)$/i;
// 管理页不进 sitemap：它有 key 校验、不是给搜索引擎看的公开内容
const PRIVATE_PATH = /^\/admin\//;

/**
 * 生成器产出的页面（没有 front-matter，sitemap 生成器看不见）。
 * lastmod 取数据源文件的 mtime —— 用构建时间会让每次 generate 都改一遍这个文件，
 * git 里全是无意义 diff，而读者看到的时间也没变准。
 */
const GENERATED_PAGES = [
  { path: 'bangumis/', source: 'source/bangumis.json', changefreq: 'weekly', priority: '0.5' },
  { path: 'comments/', changefreq: 'monthly', priority: '0.5' },
  { path: 'en/bangumis/', source: 'source/bangumis.json', changefreq: 'weekly', priority: '0.5' },
  { path: 'en/comments/', changefreq: 'monthly', priority: '0.5' }
];

function todayShanghai(ms) {
  // en-CA 的日期格式就是 YYYY-MM-DD，省掉自己拼零
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(ms));
}

function lastmodOf(page) {
  if (!page.source) return null;
  const file = path.join(hexo.base_dir, page.source);
  try {
    return todayShanghai(fs.statSync(file).mtimeMs);
  } catch {
    // 数据源还没生成（首次构建、插件抓取失败）→ 不写 lastmod，不编一个日期
    return null;
  }
}

function prune(xml) {
  let removed = 0;
  const out = xml.replace(/[ \t]*<url>[\s\S]*?<\/url>\s*/g, (block) => {
    const m = block.match(/<loc>([^<]+)<\/loc>/);
    if (!m) return block;
    let p = '';
    try {
      p = new URL(m[1]).pathname;
    } catch {
      return block;
    }
    if (!NON_PAGE.test(p) && !PRIVATE_PATH.test(p)) return block;
    removed++;
    return '';
  });
  return { out, removed };
}

function inject(xml) {
  const base = hexo.config.url.replace(/\/+$/, '');
  let added = 0;

  for (const page of GENERATED_PAGES) {
    const loc = `${base}/${page.path}`;
    if (xml.includes(`<loc>${loc}</loc>`)) continue;

    // 白名单也不能盲信：页面没生成出来就不要往 sitemap 里塞死链
    const built = path.join(hexo.public_dir, page.path, 'index.html');
    if (!fs.existsSync(built)) {
      hexo.log.warn(`[sitemap] ${page.path} 没有产物，跳过注入`);
      continue;
    }

    const lastmod = lastmodOf(page);
    const block = [
      '\n  <url>',
      `    <loc>${loc}</loc>`,
      lastmod ? `    <lastmod>${lastmod}</lastmod>` : null,
      `    <changefreq>${page.changefreq}</changefreq>`,
      `    <priority>${page.priority}</priority>`,
      '  </url>'
    ]
      .filter(Boolean)
      .join('\n');

    xml = xml.replace('</urlset>', `${block}\n</urlset>`);
    added++;
  }

  return { out: xml, added };
}

function fix() {
  const file = path.join(hexo.public_dir, 'sitemap.xml');
  if (!fs.existsSync(file)) return;

  const before = fs.readFileSync(file, 'utf8');
  const pruned = prune(before);
  const filled = inject(pruned.out);

  if (!pruned.removed && !filled.added) return;
  if (!filled.out.includes('</urlset>')) return; // 结构不认识就别写坏它

  fs.writeFileSync(file, filled.out);
  if (pruned.removed) {
    hexo.log.info(`[sitemap] 移除 ${pruned.removed} 条非页面条目（.json/.txt 等）`);
  }
  if (filled.added) {
    hexo.log.info(`[sitemap] 补入 ${filled.added} 条生成器页面（${GENERATED_PAGES.map(p => p.path).join(', ')}）`);
  }
}

hexo.on('exit', fix);
