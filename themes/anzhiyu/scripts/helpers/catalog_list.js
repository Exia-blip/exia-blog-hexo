hexo.extend.helper.register("catalog_list", function (type) {
  let html = ``;
  hexo.locals.get(type).map(function (item) {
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
