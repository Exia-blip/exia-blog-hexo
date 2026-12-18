const path = require('path');

hexo.extend.helper.register('tags_page_list', function (type) {
  const i18nLib = require(path.join(hexo.base_dir, 'scripts/lib/i18n'));
  const cfg = i18nLib.getI18nConfig(this.config);
  const page = this.page || {};

  let items;
  if (cfg.enabled && cfg.postEnabled && typeof this.i18n_category_items === 'function') {
    items = type === 'categories' ? this.i18n_category_items() : this.i18n_tag_items();
  } else {
    const list = hexo.locals.get(type);
    items = (list && typeof list.toArray === 'function' ? list.toArray() : Array.from(list || [])).map((item) => ({
      name: item.name,
      path: String(item.path || '').replace(/^\/+/, ''),
      length: item.length,
    }));
  }

  const lang = cfg.enabled && typeof this.i18n_lang === 'function' ? this.i18n_lang() : cfg.defaultLang;
  const locale = lang === cfg.defaultLang ? 'zh-CN' : 'en';

  // 文档里的 orderby / order 原本在主题里被写死成「按文章数倒序」，这里补上实际支持：
  //   orderby: name | length | random    order: 1/asc 升序，-1/desc 降序
  // 默认仍按文章数倒序，和主题原有观感一致。
  const orderby = page.orderby || 'length';
  const orderRaw = page.order === undefined ? -1 : page.order;
  const desc = orderRaw === -1 || String(orderRaw).toLowerCase() === 'desc';
  // 次级比较用原始下标，保证文章数相同的项不打乱 Hexo 给出的顺序
  const indexed = items.map((item, i) => ({ item, i }));

  let sorted;
  if (orderby === 'random') {
    sorted = indexed.map((v) => v.item);
    for (let i = sorted.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
    }
  } else if (orderby === 'name') {
    sorted = indexed
      .sort((x, y) => {
        const r = String(x.item.name).localeCompare(String(y.item.name), locale);
        return (desc ? -r : r) || x.i - y.i;
      })
      .map((v) => v.item);
  } else {
    // length 在这里是文章数（Hexo 的 Tag/Category 对象上 length = posts.length）
    // 文章数相同的用名称兜底排序：Hexo 每次构建给出的标签顺序并不固定，
    // 只按下标兜底会导致同样的内容在本地和 CI 上排出不同顺序。
    sorted = indexed
      .sort((x, y) => {
        const r = x.item.length - y.item.length;
        return (desc ? -r : r) || String(x.item.name).localeCompare(String(y.item.name), locale);
      })
      .map((v) => v.item);
  }

  let html = ``;
  sorted.forEach(function (item) {
    // data-count 供前端排序脚本统一读取，避免再解析标签里的数字节点
    html += `
      <a href="/${item.path}" id="/${item.path}" data-count="${item.length}">
        <span class="tags-punctuation">#</span>${item.name}
        <span class="tagsPageCount">${item.length}</span>
      </a>
    `;
  });

  return html;
});
