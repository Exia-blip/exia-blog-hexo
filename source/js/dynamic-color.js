/**
 * Material You 动态主题色（配置：_config.anzhiyu.yml -> dynamic_color）
 *
 * 流程：取当前页头图的种子色 -> OKLCH 色板（亮/暗两套）-> 写 :root 内联 CSS 变量。
 * 全站生效：文章头图（#post-top-bg）、首页 banner、栏目/普通页页头（构建期注入
 * GLOBAL_CONFIG_SITE.toneSrc）；文章 front-matter 的 main_color 优先。
 *
 * 为什么用 OKLCH 自己算而不是搬 Material Color Utilities：
 *  完整 HCT/quantize 要 ~50KB JS，这里只需要「保住色相 + 选对亮度档位」，
 *  OKLCH 几十行就够。档位按 Material 3 的思路：亮色主色 tone 40 / 暗色 tone 80，
 *  再用 WCAG 对比度兜底（白底 / 暗底至少 4.5:1），保证正文与按钮可读。
 *
 * 与主题自带 mainTone 的关系：
 *  老逻辑（main.js coverColor）只在文章页跑、只写一个 --anzhiyu-main，
 *  色值 = color-thief 原始色 ±40 明暗。dynamic_color.enable=true 时要把
 *  mainTone.enable 设成 false，避免两套脚本抢同一个变量。
 *
 * 状态同步：
 *  - 亮/暗切换（按钮、右键菜单、系统自动）：MutationObserver 盯 html[data-theme]；
 *  - PJAX 换页：pjax:complete 后重读当前页的种子图重算；
 *  - 取色失败 / 无头图：清掉内联变量，回到主题默认色。
 */
(function () {
  // GLOBAL_CONFIG 在 head 里是顶层 const，不会挂到 window 上，只能裸名引用
  var GC = typeof GLOBAL_CONFIG !== 'undefined' ? GLOBAL_CONFIG : window.GLOBAL_CONFIG;
  var cfg = GC && GC.dynamicColor;
  if (!cfg || !cfg.enable) return;

  var ROOT = document.documentElement;
  var TOKEN_KEYS = [
    '--anzhiyu-main',
    '--anzhiyu-theme',
    '--anzhiyu-theme-deep',
    '--anzhiyu-theme-op',
    '--anzhiyu-theme-op-deep',
    '--anzhiyu-lighttext',
    '--anzhiyu-bar-background',
    '--anzhiyu-on-theme',
  ];
  var DEFAULT_HUE = 270; // #425AEF 的 OKLCH 色相（约 270°），灰度图兜底
  var MIN_C = typeof cfg.min_chroma === 'number' ? cfg.min_chroma : 0.1;
  var MAX_C = typeof cfg.max_chroma === 'number' ? cfg.max_chroma : 0.24;
  var memo = {}; // src -> 种子（OKLCH）| null
  var current = { src: '', seed: null };

  // ---------- 颜色数学：sRGB <-> OKLCH ----------
  function srgbToLinear(c) {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function linearToSrgb(c) {
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }

  function rgbToOklch(rgb) {
    var r = srgbToLinear(rgb[0]);
    var g = srgbToLinear(rgb[1]);
    var b = srgbToLinear(rgb[2]);
    var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    var L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    var A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    var B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    var C = Math.sqrt(A * A + B * B);
    var H = (Math.atan2(B, A) * 180) / Math.PI;
    if (H < 0) H += 360;
    return { L: L, C: C, H: H };
  }

  function oklchToLinearRgb(L, C, H) {
    var hr = (H * Math.PI) / 180;
    var a = C * Math.cos(hr);
    var b = C * Math.sin(hr);
    var l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    var m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    var s_ = L - 0.0894841775 * a - 1.291485548 * b;
    var l = l_ * l_ * l_;
    var m = m_ * m_ * m_;
    var s = s_ * s_ * s_;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  }

  function inGamut(rgb) {
    for (var i = 0; i < 3; i++) if (rgb[i] < -0.0001 || rgb[i] > 1.0001) return false;
    return true;
  }

  function toHex(rgb) {
    var out = '#';
    for (var i = 0; i < 3; i++) {
      var v = Math.round(Math.min(1, Math.max(0, linearToSrgb(rgb[i]))) * 255);
      out += (v < 16 ? '0' : '') + v.toString(16);
    }
    return out;
  }

  // 超色域时二分降 chroma 保住色相（直接 clamp 三个通道会偏色/发灰）
  function oklchToHex(L, C, H) {
    var rgb = oklchToLinearRgb(L, C, H);
    if (!inGamut(rgb)) {
      var lo = 0;
      var hi = C;
      for (var i = 0; i < 14; i++) {
        var mid = (lo + hi) / 2;
        if (inGamut(oklchToLinearRgb(L, mid, H))) lo = mid;
        else hi = mid;
      }
      rgb = oklchToLinearRgb(L, lo, H);
    }
    return toHex(rgb);
  }

  function hexToRgb(hex) {
    if (typeof hex !== 'string') return null;
    var m = hex.trim().replace(/^#/, '');
    if (m.length === 3) m = m[0] + m[0] + m[1] + m[1] + m[2] + m[2];
    if (!/^[0-9a-fA-F]{6}$/.test(m)) return null;
    return [parseInt(m.slice(0, 2), 16), parseInt(m.slice(2, 4), 16), parseInt(m.slice(4, 6), 16)];
  }

  function rgba(hex, alpha) {
    var rgb = hexToRgb(hex);
    if (!rgb) return hex;
    return 'rgba(' + rgb[0] + ', ' + rgb[1] + ', ' + rgb[2] + ', ' + alpha + ')';
  }

  // WCAG 相对亮度 / 对比度
  function luminance(hex) {
    var rgb = hexToRgb(hex);
    if (!rgb) return 0;
    return (
      0.2126 * srgbToLinear(rgb[0]) +
      0.7152 * srgbToLinear(rgb[1]) +
      0.0722 * srgbToLinear(rgb[2])
    );
  }
  function contrast(a, b) {
    var la = luminance(a);
    var lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  // ---------- 色板 ----------
  // 种子 -> 一套 token。亮色主色大约 tone 40（OKLab L≈0.55 起步），暗色 tone 80（L≈0.80 起步），
  // 再按对比度兜底：亮色对 #fff 至少 4.5:1，暗色对 #18171d 至少 4.5:1。
  function buildPalette(seed, mode) {
    var H = seed.H;
    var dark = mode === 'dark';
    var C = Math.min(Math.max(seed.C, MIN_C), MAX_C);
    if (dark) C = Math.min(Math.max(C * 0.86, MIN_C * 0.9), MAX_C * 0.84);

    var L = dark ? 0.8 : 0.55;
    var step = dark ? 0.02 : -0.02;
    var primary = oklchToHex(L, C, H);
    var floor = dark ? '#18171d' : '#ffffff';
    for (var i = 0; i < 30 && contrast(primary, floor) < 4.5; i++) {
      L += step;
      primary = oklchToHex(L, C, H);
    }
    var deep = oklchToHex(L + step * (dark ? 4 : 3), C, H);
    // 文章页手机端顶部图下方纯色条、导航渐变底色（head.styl 里的 --anzhiyu-bar-background）。
    // 固定压到 L≈0.42：白标题压在上面两种模式都够对比度，不跟亮/暗档位走。
    var bar = oklchToHex(0.42, C, H);

    return {
      '--anzhiyu-main': primary,
      '--anzhiyu-theme': primary,
      '--anzhiyu-theme-deep': deep,
      '--anzhiyu-theme-op': rgba(primary, 0.14),
      '--anzhiyu-theme-op-deep': rgba(primary, 0.87),
      '--anzhiyu-lighttext': primary,
      '--anzhiyu-bar-background': bar,
      // 压在主题色实心块上的文字色：亮色主色是深色调（tone≈40）配白字；
      // 暗色主色是浅色调（tone≈80）配近黑字。两边都被上面的 4.5:1 兜底覆盖。
      '--anzhiyu-on-theme': dark ? '#14131a' : '#ffffff',
    };
  }

  function mode() {
    return ROOT.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function apply() {
    if (!current.seed) {
      clearTokens();
      return;
    }
    var pal = buildPalette(current.seed, mode());
    for (var k in pal) {
      if (Object.prototype.hasOwnProperty.call(pal, k)) ROOT.style.setProperty(k, pal[k]);
    }
  }

  function clearTokens() {
    for (var i = 0; i < TOKEN_KEYS.length; i++) ROOT.style.removeProperty(TOKEN_KEYS[i]);
  }

  // ---------- 种子取色 ----------
  function pickSeed(palette) {
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < palette.length; i++) {
      var c = rgbToOklch(palette[i]);
      if (c.L > 0.92 || c.L < 0.1) continue; // 近白 / 近黑不当种子
      if (c.C < 0.04) continue; // 近灰
      var score = c.C * (1 - i * 0.06); // 越靠前（占比越高）权重越大
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  function loadImage(src) {
    return new Promise(function (resolve) {
      var im = new Image();
      try {
        if (new URL(src, location.href).origin !== location.origin) {
          im.crossOrigin = 'anonymous';
        }
      } catch (e) {
        /* 非法 URL 走 onerror */
      }
      var done = false;
      var finish = function (val) {
        if (done) return;
        done = true;
        resolve(val);
      };
      im.onload = function () {
        finish(im.naturalWidth ? im : null);
      };
      im.onerror = function () {
        finish(null);
      };
      window.setTimeout(function () {
        finish(null);
      }, 3000);
      im.src = src;
    });
  }

  function getSeed(src, imgEl) {
    if (Object.prototype.hasOwnProperty.call(memo, src)) {
      return Promise.resolve(memo[src]);
    }
    var ready =
      imgEl && imgEl.complete && imgEl.naturalWidth
        ? Promise.resolve(imgEl)
        : loadImage(src);
    return ready.then(function (el) {
      if (!el || typeof window.ColorThief !== 'function') {
        memo[src] = null;
        return null;
      }
      var seed = null;
      try {
        var pal = new window.ColorThief().getPalette(el, 8, 10) || [];
        var picked = pickSeed(pal);
        if (picked) seed = { L: picked.L, C: picked.C, H: picked.H };
      } catch (e) {
        seed = null;
      }
      memo[src] = seed;
      return seed;
    });
  }

  // ---------- 每页入口 ----------
  function run() {
    var site = window.GLOBAL_CONFIG_SITE || {};

    // 1) front-matter 手填 main_color 优先
    if (site.postMainColor) {
      var manual = hexToRgb(site.postMainColor);
      if (manual) {
        current = { src: 'manual:' + site.postMainColor, seed: rgbToOklch(manual) };
        apply();
        return;
      }
    }

    // 2) 页面头图：优先用 DOM 里已经带 ?v= 的 img.src，其次用构建期注入的 toneSrc
    var imgEl = document.getElementById('post-top-bg');
    var src = (imgEl && imgEl.getAttribute('src')) || site.toneSrc || '';
    if (!src) {
      current = { src: '', seed: null };
      clearTokens();
      return;
    }
    if (src === current.src) {
      apply();
      return;
    }
    current = { src: src, seed: null };
    getSeed(src, imgEl).then(function (seed) {
      if (current.src !== src) return; // 期间换页了
      current.seed = seed;
      if (seed) apply();
      else clearTokens();
    });
  }

  // 亮/暗切换：按钮、右键菜单、系统自动三条路径最终都会改 html[data-theme]
  new MutationObserver(function () {
    apply();
  }).observe(ROOT, { attributes: true, attributeFilter: ['data-theme'] });

  document.addEventListener('pjax:complete', function () {
    window.setTimeout(run, 0);
  });

  function start() {
    run();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
    document.addEventListener('readystatechange', function () {
      if (document.readyState === 'interactive') window.setTimeout(start, 300);
    });
    window.setTimeout(start, 1500);
  } else {
    start();
  }
})();
