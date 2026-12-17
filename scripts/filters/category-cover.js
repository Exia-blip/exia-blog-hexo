/**
 * 按主分类分配默认封面（2026-12-18）。
 *
 * 107 篇老文的 front-matter 全是 `cover: /img/cover-[1-4].jpg`（4 张轮换），
 * 首页卡片与社交分享出来大量重复。现在按主分类映射到 7 张栏目封面 cover-5..11
 * （图源见 tools/gen-category-covers.mjs）。
 *
 * 不动历史 front-matter：只在渲染前把「旧默认封面 1~4」按分类改写；
 * 作者显式写的其它 cover 一律保持原样。
 */
const LEGACY_DEFAULT = /^\/img\/cover-[1-4]\.jpg$/i;

const BY_CATEGORY = {
  技术: '/img/cover-5.jpg',
  折腾: '/img/cover-6.jpg',
  硬件: '/img/cover-7.jpg',
  站点: '/img/cover-8.jpg',
  观点: '/img/cover-9.jpg',
  记录: '/img/cover-10.jpg',
  随笔: '/img/cover-10.jpg',
  踩坑: '/img/cover-11.jpg',
};

const FALLBACK = '/img/cover-5.jpg';

function nameOf(c) {
  if (!c) return '';
  if (typeof c === 'string') return c.trim();
  return String(c.name || c.title || '').trim();
}

hexo.extend.filter.register('before_post_render', function (data) {
  if (!data.cover || !LEGACY_DEFAULT.test(String(data.cover))) return data;
  // Hexo 这里给的 categories 是 Query（带 toArray），不是普通数组
  const rawCats = data.categories;
  const list =
    rawCats && typeof rawCats.toArray === 'function'
      ? rawCats.toArray()
      : Array.isArray(rawCats)
        ? rawCats
        : rawCats
          ? [rawCats]
          : [];
  const cats = list.map(nameOf);
  let target = null;
  for (const c of cats) {
    if (BY_CATEGORY[c]) {
      target = BY_CATEGORY[c];
      break;
    }
  }
  data.cover = target || FALLBACK;
  return data;
});
