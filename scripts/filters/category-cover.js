/**
 * 按主分类分配默认封面（2026-12-18，第三版：统一霓虹矢量风 cover-14..22）。
 *
 * 107 篇老文的 front-matter 全是 `cover: /img/cover-[1-4].jpg`（4 张轮换）。
 * 按主分类映射到栏目封面（图见 tools/gen-category-covers.mjs）：
 *   技术 → 14（终端）/ 21（节点）/ 22（代码符）按文章键哈希分流
 *   折腾 → 15  硬件 → 16  站点 → 17  观点 → 18  记录/随笔 → 19  踩坑 → 20
 *
 * 为什么从 14 起编号：cover-5..13 曾上过 CDN（/img/* 一年 immutable，og:image
 * 是裸路径），同路径换图不会刷新，重做必须换文件名。
 * 技术类 68 篇如果全给同一张，首页 15 张卡片会像复制粘贴；三张同主题不同构图，
 * 按 abbrlink（无则 title/source）哈希，同一篇文章结果稳定。
 *
 * 不动历史 front-matter：只在渲染前把「旧默认封面 1~4」按分类改写；
 * 作者显式写的其它 cover 一律保持原样。
 */
const LEGACY_DEFAULT = /^\/img\/cover-[1-4]\.jpg$/i;

const BY_CATEGORY = {
  技术: ['/img/cover-14.jpg', '/img/cover-21.jpg', '/img/cover-22.jpg'],
  折腾: ['/img/cover-15.jpg'],
  硬件: ['/img/cover-16.jpg'],
  站点: ['/img/cover-17.jpg'],
  观点: ['/img/cover-18.jpg'],
  记录: ['/img/cover-19.jpg'],
  随笔: ['/img/cover-19.jpg'],
  踩坑: ['/img/cover-20.jpg'],
};

const FALLBACK = ['/img/cover-14.jpg', '/img/cover-21.jpg', '/img/cover-22.jpg'];

function nameOf(c) {
  if (!c) return '';
  if (typeof c === 'string') return c.trim();
  return String(c.name || c.title || '').trim();
}

function pick(list, key) {
  if (!list || !list.length) return null;
  let h = 7;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return list[h % list.length];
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
  const key = String(data.abbrlink || data.title || data.source || '');
  let target = null;
  for (const c of cats) {
    if (BY_CATEGORY[c]) {
      target = pick(BY_CATEGORY[c], key);
      break;
    }
  }
  data.cover = target || pick(FALLBACK, key);
  return data;
});
