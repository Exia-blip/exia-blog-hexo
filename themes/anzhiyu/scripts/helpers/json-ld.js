/**
 * 构建期输出 JSON-LD 结构化数据（无运行时开销）。
 *
 * 只给文章页输出两块：
 *   - BlogPosting：发布时间/修改时间/作者/分享图/规范地址
 *   - BreadcrumbList：首页 › 分类 › 文章
 *
 * image 必须与 og:image 保持一致，所以这里复用同一套 .og.jpg 映射
 * （image-assets.js 的 ogSwap 只改 meta 标签，改不到 script 里的 JSON）。
 * JSON 里的 < 全部转义成 \\u003c，避免标题里带 </script> 时提前闭合标签。
 */
function isoDate(value) {
  if (!value) return null;
  if (typeof value.toISOString === 'function') return value.toISOString();
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

function firstCategory(page) {
  const cats = page.categories;
  if (!cats) return null;
  const list = cats.data || (typeof cats.toArray === 'function' ? cats.toArray() : (Array.isArray(cats) ? cats : []));
  return list.length ? list[0] : null;
}

function safeJSON(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

hexo.extend.helper.register('jsonLd', function (isPost) {
  if (!isPost) return '';

  const { config, page } = this;
  const canonical = this.urlNoIndex();
  const home = String(config.url || '').replace(/\/+$/, '') + '/';

  let cover = page.cover || '/img/og-default.jpg';
  if (/^\/img\/cover-[1-4]\.jpg$/i.test(cover)) cover = cover.replace(/\.jpg$/i, '.og.jpg');
  const image = /^https?:\/\//i.test(cover) ? cover : this.full_url_for(cover);

  const author = page.author || config.author || '';
  const published = isoDate(page.date);
  const modified = isoDate(page.updated) || published;
  const category = firstCategory(page);

  const blocks = [{
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: page.title || '',
    datePublished: published,
    dateModified: modified,
    author: { '@type': 'Person', name: author },
    image,
    mainEntityOfPage: canonical,
  }];

  if (category) {
    const catUrl = /^https?:\/\//i.test(category.path)
      ? category.path
      : String(config.url || '').replace(/\/+$/, '') + '/' + String(category.path || '').replace(/^\/+/, '');
    const list = [
      { '@type': 'ListItem', position: 1, name: '首页', item: home },
      { '@type': 'ListItem', position: 2, name: category.name, item: catUrl },
      { '@type': 'ListItem', position: 3, name: page.title || '' },
    ];
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: list,
    });
  }

  return blocks
    .map((b) => `<script type="application/ld+json">${safeJSON(b)}</script>`)
    .join('\n');
});
