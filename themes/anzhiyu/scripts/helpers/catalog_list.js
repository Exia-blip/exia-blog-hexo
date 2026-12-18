const path = require('path');

hexo.extend.helper.register('catalog_list', function (type) {
  const i18nLib = require(path.join(hexo.base_dir, 'scripts/lib/i18n'));
  const cfg = i18nLib.getI18nConfig(this.config);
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
  let html = ``;
  items.forEach(function (item) {
    // data-count 供分类归档页的排序条使用（文章数），不参与视觉输出
    html += `
    <div class="catalog-list-item" id="/${item.path}" data-count="${item.length}">
      <a href="/${item.path}">
        ${item.name}
      </a>
    </div>
    `;
  });
  return html;
});
