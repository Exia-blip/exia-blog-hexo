/**
 * 追番页（hexo-bilibili-bangumi）的两处修补：
 *
 * 1) 分页依赖客户端 pug 编译模板，插件把 https://pugjs.org/js/pug.js 硬编码在
 *    模板里。国内访问 pugjs.org 时常超时，一旦加载失败，分页脚本里的 waitForPug
 *    会无限轮询，页面永远停在前 10 条。这里把外链换成本地 /js/pug.js
 *    （source/js/pug.js，913KB，边缘节点自动 gzip/brotli 压到 150KB 左右）。
 *
 * 2) 封面兜底。B 站图床偶发返回非图片内容，Chrome 会以 ERR_BLOCKED_BY_ORB
 *    拦掉，表现为那一格空白。主题的 post_lazyload 过滤器会给所有 <img> 统一塞
 *    onerror="/img/cover-2.jpg"，但那是文章封面图，比例和语义都不对；而分页后
 *    由客户端 pug 渲染的卡片根本没有 onerror。
 *    所以在 <head> 里挂一个捕获阶段的 error 监听：无论图片是服务端输出还是
 *    后来动态插入，只要在 .bangumi-picture 里加载失败，就换成占位图。
 *    必须放 head，否则首屏图片的错误事件在脚本执行前就已经过去了。
 */
const FALLBACK = '/img/bangumi-cover.svg';

hexo.extend.filter.register('after_render:html', function (str) {
  if (!str || !str.includes('bangumi-picture')) return str;

  const root = (this.config.root || '/').replace(/\/?$/, '/');
  const fb = root.replace(/\/$/, '') + FALLBACK;

  if (str.includes('pugjs.org/js/pug.js')) {
    str = str.replace(/https:\/\/pugjs\.org\/js\/pug\.js/g, `${root}js/pug.js`);
  }

  if (!str.includes('data-bgm-fallback') && str.includes('</head>')) {
    const script =
      '<script data-bgm-fallback>' +
      '(function(){var FB=' + JSON.stringify(fb) + ';' +
      'document.addEventListener("error",function(e){' +
      'var t=e.target;' +
      'if(!t||t.tagName!=="IMG"||!t.closest||!t.closest(".bangumi-picture"))return;' +
      'if(t.getAttribute("data-bgm-fb"))return;' +
      't.setAttribute("data-bgm-fb","1");' +
      't.onerror=null;t.removeAttribute("onerror");' +
      't.setAttribute("data-bangumi-src",FB);' +
      't.setAttribute("data-lazy-src",FB);' +
      't.removeAttribute("srcset");' +
      'e.stopImmediatePropagation();' +
      't.src=FB;' +
      '},true);})();' +
      '</script>';
    str = str.replace('</head>', script + '</head>');
  }

  return str;
});
