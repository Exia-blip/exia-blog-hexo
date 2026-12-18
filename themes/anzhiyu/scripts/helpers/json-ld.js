/**
 * 构建期输出 JSON-LD 结构化数据（无运行时开销）。
 *
 * 文章页输出两块：
 *   - BlogPosting：发布时间/修改时间/作者/分享图/规范地址
 *   - BreadcrumbList：首页 › 分类 › 文章
 * about 页输出两块实体定义：
 *   - Person（@id = /about/#person）：author.url 指向的最后一跳，补上才闭合作者实体链
 *   - Organization（@id = /#organization）：品牌实体只在这里定义一次
 *
 * 文章页的 author / publisher 改用 @id 引用这两个实体，不再每篇内联一份
 * Organization——67 篇重复 sameAs/logo 既冗余，又会让搜索引擎当成 67 个不同组织。
 *
 * image 第一张必须与 og:image 保持一致，所以这里复用同一套 .og.jpg 映射
 * （image-assets.js 的 ogSwap 只改 meta 标签，改不到 script 里的 JSON）。
 * 另外给 Google Discover 补 16:9 / 4:3 / 1:1 三比例：Discover 按 1:1 取图时
 * 只有 1.91:1 就退化成缩略图。四种比例都 ≥ 50 万像素。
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
  const { config, page } = this;
  const canonical = this.urlNoIndex();
  const home = String(config.url || '').replace(/\/+$/, '') + '/';
  const authorUrl = home + 'about/';
  const personId = authorUrl + '#person';
  const orgId = home + '#organization';

  // /about/ 是实体定义的唯一来源：Person 闭合 author.url，Organization 供所有文章 @id 引用。
  // 只给默认语言（无路径前缀）的 /about/ 输出：/en/about/ 的 @id 仍指向主域 /about/，
  // 在镜像页再输出一份等于重复定义同一实体；verify-json-ld 也要求非主 about 页 0 块。
  if (!isPost && page.type === 'about' && page.lang === config.language) {
    const blocks = [
      {
        '@context': 'https://schema.org',
        '@type': 'Person',
        '@id': personId,
        name: String(config.author || ''),
        url: authorUrl,
        image: this.full_url_for('/img/avatar.jpg'),
        worksFor: { '@id': orgId },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        '@id': orgId,
        name: (typeof this.i18n_site_title === 'function' ? this.i18n_site_title() : config.title) || '',
        url: home,
        logo: { '@type': 'ImageObject', url: this.full_url_for('/img/siteicon/any-512-v2.png') },
      },
    ];
    return blocks
      .map((b) => `<script type="application/ld+json">${safeJSON(b)}</script>`)
      .join('\n');
  }

  if (!isPost) return '';

  // 与 Open_Graph.pug 的 defaultCard 保持一致（v3 无字实拍图）；旧 og-default.jpg /
  // og-default-v2.jpg 勿回退：v1 含旧域名，v2 是过渡文字图。
  let cover = page.cover || '/img/og-default-v3.jpg';
  const ratioMatch = String(cover).match(/^\/img\/(cover-\d+)\.jpg$/i);
  let images;
  if (ratioMatch) {
    const base = ratioMatch[1];
    images = ['.og', '.16x9', '.4x3', '.1x1'].map((suffix) => this.full_url_for(`/img/${base}${suffix}.jpg`));
  } else {
    images = [/^https?:\/\//i.test(cover) ? cover : this.full_url_for(cover)];
  }
  const image = images[0]; // og:image 只用第一张 1.91:1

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
    // @id 指向 /about/ 上定义的实体：作者链闭合，组织只定义一次。
    // 保留 name/url 作为回退，搜索引擎即使暂未抓到 /about/ 也能识别作者。
    author: { '@type': 'Person', '@id': personId, name: author, url: authorUrl },
    image: images,
    publisher: { '@id': orgId },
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
