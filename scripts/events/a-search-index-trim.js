/**
 * search.xml 瘦身（2026-12-18）。
 *
 * 105 篇文章的完整 HTML 正文被塞进一个 1.4MB 的 search.xml，本地搜索虽然
 * 改成点开才拉（preload: false），首次搜索仍要下 1.4MB。搜索只需要能命中，
 * 不需要索引整篇样式和代码块：这里在产物落盘后把每条的 <content> 截成
 * 纯文本前 260 字。
 *
 * 顺序：文件名以 a- 开头，保证 exit 钩子排在 overview-stats.js（o）之前，
 * 否则总览页的文件体积会按未瘦身的 search.xml 统计，与线上不符。
 */
const fs = require('fs');
const path = require('path');

const MAX_CHARS = 260;

function toText(html) {
  return String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

hexo.on('exit', function () {
  // 默认语言 /search.xml + 其它语言 /<lang>/search.xml（i18n-search.js 生成）
  const rawLangs = (hexo.config.i18n && hexo.config.i18n.languages) || [];
  const langs = Array.isArray(rawLangs) && rawLangs.length > 1 ? rawLangs.slice(1) : [];
  const files = [path.join(hexo.public_dir, 'search.xml')].concat(
    langs.map((l) => path.join(hexo.public_dir, String(l), 'search.xml'))
  );
  let total = 0;
  const beforeAll = [];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    let n = 0;
    const out = raw.replace(/<content><!\[CDATA\[([\s\S]*?)\]\]><\/content>/g, function (_, body) {
      n++;
      let text = toText(body);
      if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS) + '…';
      // CDATA 里不能出现 ]]>，保险起见打断
      text = text.replace(/\]\]>/g, ']] >');
      return `<content><![CDATA[${text}]]></content>`;
    });
    fs.writeFileSync(file, out);
    total += n;
    beforeAll.push(
      `${path.relative(hexo.public_dir, file)} ${(Buffer.byteLength(raw) / 1024 / 1024).toFixed(2)}MB→${(Buffer.byteLength(out) / 1024).toFixed(0)}KB`
    );
  }
  if (total) hexo.log.info(`[search-trim] ${total} 篇 content 截到 ${MAX_CHARS} 字：${beforeAll.join('，')}`);
});
