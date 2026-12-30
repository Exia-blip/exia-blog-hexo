/**
 * Waline 同域反代请求的「一次重试」补丁。
 *
 * 为什么需要：
 *   反代链路是 同域 /api/waline → Pages Functions → Vercel → Neon。Vercel 冷启动时
 *   首个请求常在 8s 网关超时边缘失败，浏览器侧表现为 waline.js 抛 `TypeError: Failed to fetch`，
 *   文章页的阅读量与评论数停在 spinner 上（无头实测偶发一次，刷新即恢复；探针数据也证实
 *   comment 首次请求中位 5.4s、78% 超过 2s）。
 *
 * 做什么：
 *   只拦截同源 `/api/waline` 的 GET 请求：网络错误（fetch reject）或 408/502/503/504
 *   这类可重试状态码，等 700ms 后重发一次。最多一次，幂等；不碰 POST（评论提交不能自动重发），
 *   不碰其他域名。
 *
 * 加载位置：additional-js.pug 中紧跟 main.js，早于评论脚本动态 import waline.js。
 */
(function () {
  if (window.__walineFetchRetry) return;
  window.__walineFetchRetry = true;
  if (typeof window.fetch !== 'function') return;

  var origFetch = window.fetch;
  var RETRY_STATUS = { 408: 1, 502: 1, 503: 1, 504: 1 };
  var DELAY = 700;

  function isWalineGet(input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/api/waline') === -1) return false;
    // 只处理同源相对路径或同域绝对地址
    if (/^https?:\/\//i.test(url) && url.indexOf(location.origin) !== 0) return false;
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    return method === 'GET';
  }

  function later(fn) {
    return new Promise(function (resolve) { setTimeout(resolve, DELAY); }).then(fn);
  }

  window.fetch = function (input, init) {
    var self = this;
    var args = arguments;
    if (!isWalineGet(input, init)) return origFetch.apply(self, args);

    return origFetch.apply(self, args).catch(function (err) {
      return later(function () { return origFetch.apply(self, args); }).catch(function () { throw err; });
    }).then(function (res) {
      if (res && RETRY_STATUS[res.status]) {
        return later(function () { return origFetch.apply(self, args); });
      }
      return res;
    });
  };
})();
