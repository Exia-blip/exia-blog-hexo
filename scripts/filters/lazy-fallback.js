/**
 * 懒加载兜底（不依赖 DOMContentLoaded / load）。
 *
 * 背景：站点绑到 Cloudflare zone 后，CF 会给「浏览器 UA」的 HTML 响应注入
 * Web Analytics 的 beacon.min.js（curl 抓不到，所以肉眼看源码是干净的）。
 * 这个域名在部分网络下迟迟不返回，浏览器把 defer 脚本算进 DOMContentLoaded，
 * 于是 readyState 停在 interactive、DCL 永不触发，主题挂在 DCL 上的懒加载初始化
 * 也跟着不执行 —— 全站 img 的 data-lazy-src 没人替换，图片区一片空白。
 *
 * 所以这里只用定时器轮询：谁能先建好 LazyLoad 就用谁，实在没有就把 src 写回去。
 */
hexo.extend.filter.register('after_render:html', (str) => {
  if (!/<\/head>/i.test(str)) return str;
  if (str.includes('data-lazy-fallback')) return str;

  const snippet = `<script data-lazy-fallback>
(function () {
  var tries = 0, timer = null;
  function boot() {
    if (window.lazyLoadInstance) return true;
    if (typeof window.LazyLoad === 'undefined') return false;
    try {
      window.lazyLoadInstance = new window.LazyLoad({
        elements_selector: 'img',
        threshold: 0,
        data_src: 'lazy-src'
      });
    } catch (e) { return false; }
    return true;
  }
  function rescue() {
    if (window.lazyLoadInstance) return;
    var list = document.querySelectorAll('img[data-lazy-src]');
    for (var i = 0; i < list.length; i++) {
      var img = list[i];
      if (img.naturalWidth > 1) continue;
      var src = img.getAttribute('data-lazy-src');
      if (!src) continue;
      img.src = src;
      img.style.opacity = '1';
      img.classList.add('lazyloaded');
    }
  }
  function tick() {
    tries++;
    if (boot()) { clearInterval(timer); return; }
    if (tries >= 10) { clearInterval(timer); rescue(); }
  }
  timer = setInterval(tick, 600);
})();
</script>`;

  return str.replace(/<\/head>/i, snippet + '</head>');
});
