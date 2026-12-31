/**
 * 追番页（hexo-bilibili-bangumi）的两处修补：
 *
 * 1) 插件把整只 pug 编译器（/js/pug.js，892 KB）同步塞进 <head>，只为在浏览器里
 *    编译一张 1.9 KB 的卡片模板——等于「下载编译器再渲染一个静态页」。
 *    这里在构建期用 pug.compileClient 预编译同一份模板，产物约 6.5 KB 内联脚本；
 *    waitForPug 从等 require('pug') 改为等预编译结果，分页行为不变。
 *    页面不再引用 pug.js，source/js/pug.js 也随之删除。
 *
 * 2) 封面兜底。B 站图床偶发返回非图片内容，Chrome 会以 ERR_BLOCKED_BY_ORB
 *    拦掉，表现为那一格空白。主题的 post_lazyload 过滤器会给所有 <img> 统一塞
 *    onerror="/img/cover-2.jpg"，但那是文章封面图，比例和语义都不对；而分页后
 *    由客户端渲染的卡片根本没有 onerror。
 *    所以在 <head> 里挂一个捕获阶段的 error 监听：无论图片是服务端输出还是
 *    后来动态插入，只要在 .bangumi-picture 里加载失败，就换成占位图。
 *    必须放 head，否则首屏图片的错误事件在脚本执行前就已经过去了。
 *    同一个脚本里再挂一个捕获阶段的 load 监听：封面真正落地（naturalWidth≥2，
 *    排除 1×1 透明占位 gif）后给 .bangumi-picture 打 data-bgm-loaded="1"，
 *    供 custom.css 的封面骨架屏扫光收尾。
 */
const pug = require('pug');

const FALLBACK = '/img/bangumi-cover.svg';
const TPL_RE = /pugTemplate = `([\s\S]*?)`;/;
const PUG_TAG_RE = /<script[^>]+src="(?:https:\/\/pugjs\.org\/js\/pug\.js|\/js\/pug\.js)[^"]*"[^>]*><\/script>/g;

hexo.extend.filter.register('after_render:html', function (str) {
  if (!str || !str.includes('bangumi-picture')) return str;

  const root = (this.config.root || '/').replace(/\/?$/, '/');
  const fb = root.replace(/\/$/, '') + FALLBACK;
  const tpl = str.match(TPL_RE);
  let boot = '';

  if (tpl && !str.includes('data-bgm-pug')) {
    let compiled = pug
      .compileClient(tpl[1], { compileDebug: false, filename: 'bangumi-card.pug' })
      // 插件模板把 src 拼成 ('https:' + item.cover.replace(/^https:/, ''))：
      // 对 https:// 封面是恒等回环，但封面本地化后 cover 是站内相对路径，
      // 拼出来 https:/img/... 必然加载失败。客户端渲染的 422 张卡全走这个
      // 分支，load 事件前就整体 error → 全部落进兜底占位图。直接用 item.cover。
      .replace("('https:' + item.cover.replace(/^https:/, ''))", 'item.cover')
      // 避免模板里出现 </script> 时提前闭合内联脚本
      .replace(/<\/script/gi, '<\\/script');
    boot =
      '<script data-bgm-pug>(function(){\n' + compiled +
      '\nwindow.__BGM_PUG_COMPILED__={' +
      'compile:function(){return template;},' +
      'render:function(_,locals){return template(locals);}' +
      '};})();</script>';

    str = str.replace(PUG_TAG_RE, '');
    str = str.replace(
      /typeof require !== 'undefined' && require\('pug'\)/g,
      '!!window.__BGM_PUG_COMPILED__'
    );
    str = str.replace(
      /window\.hexoBilibiliBangumiOptions\.pug = require\('pug'\)/g,
      'window.hexoBilibiliBangumiOptions.pug = window.__BGM_PUG_COMPILED__'
    );
  }

  let fallback = '';
  if (!str.includes('data-bgm-fallback') && str.includes('</head>')) {
    fallback =
      '<script data-bgm-fallback>' +
      '(function(){var FB=' + JSON.stringify(fb) + ';' +
      // ① 封面加载失败：换成本地占位图，同时给骨架屏收尾（占位图会盖住扫光）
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
      'var p=t.closest(".bangumi-picture");if(p)p.setAttribute("data-bgm-loaded","1");' +
      '},true);' +
      // ② 骨架屏收尾（custom.css 的 .bangumi-picture::before 扫光）：
      //    真实封面画上去后停掉动画。懒加载占位是 1×1 透明 gif，
      //    naturalWidth 只有 1，必须排除，否则图片一插进来就误判成已加载。
      'document.addEventListener("load",function(e){' +
      'var t=e.target;' +
      'if(!t||t.tagName!=="IMG")return;' +
      'var p=t.closest&&t.closest(".bangumi-picture");' +
      'if(!p||t.naturalWidth<2)return;' +
      'p.setAttribute("data-bgm-loaded","1");' +
      '},true);' +
      '})();' +
      '</script>';
  }

  const scripts = boot + fallback;
  if (scripts && str.includes('</head>')) {
    str = str.replace('</head>', scripts + '</head>');
  }

  // 3) 评分星星图本地化。插件模板（index.css）把 .bangumi-starstop / .bangumi-starlight
  //    的背景图硬编码成 cdn.jsdelivr.net/npm/hexo-bilibili-bangumi@.../rate_star_2x.png，
  //    这里在产物里换成本地 /img/bangumis/rate_star_2x.png（?v= 由 image-assets 统一补）。
  str = str.replace(
    /https:\/\/cdn\.jsdelivr\.net\/npm\/hexo-bilibili-bangumi@[^/]+\/lib\/img\/rate_star_2x\.png/g,
    '/img/bangumis/rate_star_2x.png'
  );

  // 4) SSR 兜底：插件服务端渲染的 src 走 ('https:' + cover.replace(/^https:/,''))，
  //    本地相对路径会被拼成 https:/img/bangumis/（单斜杠）。主题 post_lazyload
  //    在根 scripts 过滤器之后执行，会把这里的 src 原样挪进 data-lazy-src，
  //    所以必须在本 filter 里修掉。注意正则里 https: 后不能再写 \/ ——
  //    那会变成只匹配双斜杠的 https://img/...，永远碰不到误拼串。
  str = str.replace(/https:(\/img\/bangumis\/)/g, '$1');

  return str;
});
