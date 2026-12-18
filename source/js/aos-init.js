/**
 * AOS 滚动进场动画（配置：_config.anzhiyu.yml -> dynamicEffect.aos）
 *
 * 设计取舍：
 * - 不在 pug 模板写 data-aos：由本脚本按选择器表批量给元素打属性。
 *   JS 没执行 / 被拦 / 报错时页面里没有任何 [data-aos]，aos.css 不会把元素藏起来
 *   （fail-open，最坏情况 = 没有动画，页面照常可读）。
 * - 初始首屏（页面坐标 top < 一屏高）的元素不挂：不参与 LCP，也不闪一下。
 * - AOS 动画进行时 [data-aos].aos-animate 会把 transform 钉成 translateZ(0)
 *   （选择器权重 0,3,0，压得住卡片 hover 的 translateY）。所以每个元素
 *   transitionend 之后立刻把 data-aos* 摘掉，把样式控制权还给主题。
 * - 移动端（<=768px）与 prefers-reduced-motion 不挂。
 * - PJAX 换页后重新打标 + AOS.refreshHard()。
 */
(function () {
  // GLOBAL_CONFIG 在 head 里是顶层 const，不会挂到 window 上，只能裸名引用
  var GC = typeof GLOBAL_CONFIG !== 'undefined' ? GLOBAL_CONFIG : window.GLOBAL_CONFIG;
  var cfg = GC && GC.aos;
  if (!cfg || !cfg.enable || !(window.AOS && typeof window.AOS.init === 'function')) return;

  var SELECTORS = cfg.selectors || {};
  var STEP = typeof cfg.delay_step === 'number' ? cfg.delay_step : 70;
  var MAX = typeof cfg.max_delay === 'number' ? cfg.max_delay : 280;
  var DURATION = typeof cfg.duration === 'number' ? cfg.duration : 600;
  var SEL_KEYS = Object.keys(SELECTORS);
  var ATTRS = ['data-aos', 'data-aos-delay', 'data-aos-duration'];
  var started = false;

  function disabled() {
    return (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      window.innerWidth <= 768
    );
  }

  function clean(el) {
    for (var i = 0; i < ATTRS.length; i++) el.removeAttribute(ATTRS[i]);
    el.classList.remove('aos-init', 'aos-animate');
  }

  function mark() {
    if (disabled()) return;
    var vh = window.innerHeight || document.documentElement.clientHeight;
    var scrollY = window.scrollY || window.pageYOffset || 0;

    for (var k = 0; k < SEL_KEYS.length; k++) {
      var sel = SEL_KEYS[k];
      var list = document.querySelectorAll(sel);
      for (var i = 0; i < list.length; i++) {
        var el = list[i];
        if (el.hasAttribute('data-aos')) continue; // 已挂过、还没播完
        if (el.getBoundingClientRect().top + scrollY < vh) continue; // 首屏不挂
        el.setAttribute('data-aos', SELECTORS[sel]);
        el.setAttribute('data-aos-duration', String(DURATION));
        var delay = Math.min(i * STEP, MAX);
        if (delay) el.setAttribute('data-aos-delay', String(delay));
        bindCleanup(el);
      }
    }
  }

  function bindCleanup(el) {
    var onEnd = function (e) {
      if (e.target !== el) return; // transitionend 会冒泡
      // AOS 先把 .aos-animate 加上才开始过渡；没有它说明是别的过渡
      if (!el.classList.contains('aos-animate')) return;
      el.removeEventListener('transitionend', onEnd);
      clean(el);
    };
    el.addEventListener('transitionend', onEnd);
  }

  function boot() {
    if (started) return;
    started = true;
    mark();
    window.AOS.init({
      duration: DURATION,
      easing: 'ease',
      once: true,
      offset: 40,
      disable: false, // 禁用逻辑已在上面的 disabled() 处理：不挂属性 = 不参与
    });
  }

  function refresh() {
    if (!started || disabled()) return;
    mark();
    if (window.AOS && typeof window.AOS.refreshHard === 'function') {
      window.AOS.refreshHard();
    }
  }

  // 与 main.js 相同：Cloudflare 注入的 defer beacon 可能挂起 DOMContentLoaded，
  // 所以 DCL 之外再挂 readystatechange / 超时兜底；boot 幂等。
  function start() {
    if (started) return;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
      document.addEventListener('readystatechange', function () {
        if (document.readyState === 'interactive') {
          window.setTimeout(function () {
            if (!started) boot();
          }, 300);
        }
      });
      window.setTimeout(function () {
        if (!started) boot();
      }, 1500);
    } else {
      boot();
    }
  }

  start();
  document.addEventListener('pjax:complete', function () {
    window.setTimeout(refresh, 0);
  });
})();
