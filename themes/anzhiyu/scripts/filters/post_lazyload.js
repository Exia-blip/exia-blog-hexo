/**
 * AnZhiYu
 * lazyload
 * replace src to data-lazy-src
 */

"use strict";

const urlFor = require("hexo-util").url_for.bind(hexo);

const lazyload = htmlContent => {
  const error_img = hexo.theme.config.error_img.post_page
  const bg = hexo.theme.config.lazyload.placeholder
    ? urlFor(hexo.theme.config.lazyload.placeholder)
    : "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  return htmlContent.replace(
    // 注意 [^>]*? 不能写成 .*? ：后者会跨标签匹配，一旦页面上出现
    // 只带 data-lazy-src、没有 src 的 <img>（如装备页卡片），正则就会
    // 从那个 img 一路吞到后面第一个 " src="，把 <script src="..."> 也
    // 改成懒加载图片，导致全站 JS 直接失效。
    /(<img(?!.class[\t]*=[\t]*['"].*?nolazyload.*?['"])[^>]*? src=)/gi,
    `$1 "${bg}" onerror="this.onerror=null,this.src=&quot;${error_img}&quot;" data-lazy-src=`
  );
}

hexo.extend.filter.register('after_render:html', data => {
  const { enable, field } = hexo.theme.config.lazyload
  if (!enable || field !== 'site') return
  return lazyload(data)
})

hexo.extend.filter.register('after_post_render', data => {
  const { enable, field } = hexo.theme.config.lazyload
  if (!enable || field !== 'post') return
  data.content = lazyload(data.content)
  return data
})
