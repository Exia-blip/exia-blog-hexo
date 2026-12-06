/**
 * 构建期输出 JSON-LD 结构化数据（无运行时开销）。
 *
 * 只给文章页输出两块：
 *   - BlogPosting：发布时间/修改时间/作者/分享图/规范地址
 *   - BreadcrumbList：首页 › 分类 › 文章
 *
 * image 第一张必须与 og:image 保持一致，所以这里复用同一套 .og.jpg 映射
 * （image-assets.js 的 ogSwap 只改 meta 标签，改不到 script 里的 JSON）。
 * 另外给 Google Discover 补 16:9 / 4:3 / 1:1 三比例：Discover 按 1:1 取图时
 * 只有 1.91:1 就退化成缩略图。四种比例都 ≥ 50 万像素。
 * author.url 指向 /about/ 闭合作者实体；publisher 用 Organization 做品牌识别。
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
  const ratioMatch = String(cover).match(/^\/img\/(cover-[1-4])\.jpg$/i);
  let images;
  if (ratioMatch) {
    const base = ratioMatch[1];
    images = ['.og', '.16x9', '.4x3', '.1x1'].map((suffix) => this.full_url_for(`/img/${base}${suffix}.jpg`));
  } else {
    images = [/^https?:\/\//i.test(cover) ? cover : this.full_url_for(cover)];
  }
  const image = images[0]; // og:image 只用第一张 1.91:1

  const author = page.author || config.author || '';
  const authorUrl = String(config.url || '').replace(/\/+$/, '') + '/about/';
  const published = isoDate(page.date);
  const modified = isoDate(page.updated) || published;
  const category = firstCategory(page);

  const blocks = [{
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: page.title || '',
    datePublished: published,
    dateModified: modified,
    author: { '@type': 'Person', name: author, url: authorUrl },
    image: images,
    publisher: {
      '@type': 'Organization',
      name: config.title || '',
      url: String(config.url || '').replace(/\/+$/, '') + '/',
      logo: { '@type': 'ImageObject', url: this.full_url_for('/img/siteicon/any-512-v2.png') },
    },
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
