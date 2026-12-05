/**
 * sitemap 里混进了非页面资源。
 *
 * hexo-generator-sitemap 把路由表里所有带 index.html 的页面都收进去没问题，
 * 但主题的几个生成器会额外产出 /manifest.json、/json/music.json、/bangumis.json
 * 这类 JSON —— 它们同样带 URL，就一起进了 sitemap。
 *
 * 把一个 JSON 当页面提交给搜索引擎，后果不是「多一条」那么轻：抓取配额被浪费，
 * 而 sitemap 的「已提交 / 已收录」比例会一直上不去，站长后台看着像站点有问题。
 *
 * 这里在 exit 阶段把 <loc> 以 .json 结尾的 <url> 整块删掉。
 * 用正则而不是 XML parser：这份文件是 hexo 自己生成的、结构固定，
 * 引入 parser 只为删几行不值得。
 */
const fs = require('fs');
const path = require('path');

const NON_PAGE = /\.(?:json|txt|xml|webmanifest)$/i;

function prune() {
  const file = path.join(hexo.public_dir, 'sitemap.xml');
  if (!fs.existsSync(file)) return;

  const before = fs.readFileSync(file, 'utf8');
  let removed = 0;
  const after = before.replace(/[ \t]*<url>[\s\S]*?<\/url>\s*/g, (block) => {
    const m = block.match(/<loc>([^<]+)<\/loc>/);
    if (!m) return block;
    let p = '';
    try {
      p = new URL(m[1]).pathname;
    } catch {
      return block;
    }
    if (!NON_PAGE.test(p)) return block;
    removed++;
    return '';
  });

  if (!removed) return;
  fs.writeFileSync(file, after);
  hexo.log.info(`[sitemap-prune] 从 sitemap 移除 ${removed} 条非页面条目（.json/.txt 等）`);
}

hexo.on('exit', prune);
