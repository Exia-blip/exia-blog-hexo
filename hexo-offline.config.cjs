// hexo-offline 5 的配置（传给 workbox-build 的 generateSW）
// 注意：hexo-offline 只读这个文件，_config.yml 里的 offline 段无效
//
// 预缓存清单的最终决定权在 scripts/lib/sw-manifest.js：hexo-offline 在
// after_generate 生成的清单早于 exit 阶段写盘（CSS 分块、site-*.js、
// css-chunks.js），构建收尾时会按 public/ 最终状态全量重建并回写。
// 这里的 globPatterns/globIgnores 只影响被丢弃的初版清单。
//
// 预缓存只放「壳」：任意页面离线可渲染所需的最小集合（CSS 分块按角色
// union、site-*.js、全站核心 JS、小图标、iconfont woff/woff2）。
// 单页/按需大件（waline、swiper、fancybox、APlayer、sharejs、qrcode、
// 朋友圈三件套、login-logo 等）由 scripts/lib/sw-manifest.js 的
// RUNTIME_ONLY 名单排除，走下面的 CacheFirst 运行时缓存。
// HTML 永远不进预缓存，避免发新文章后还看到旧页面。
module.exports = {
  globPatterns: ['**/*.{js,css,svg,ico}'],
  globIgnores: [
    '**/sw.js',
    '**/service-worker.js',
    '**/service-worker.js.map',
    '**/*.map',
    // 单页专用大件，首屏用不到：pug.js（已 410）、friends 应用 JS 338 KB + CSS 153 KB（/fcircle/）
    '**/pug.js',
    '**/friends/index.js',
    '**/friends.css',
    // 中控台 22.9KB 按需加载，点开时才请求并由下面的 CacheFirst 缓存
    '**/lazy-console.css',
  ],
  // 兜住将来新增的大文件；当前 css/index.css 168 KB 是预缓存里最大的一项。
  maximumFileSizeToCacheInBytes: 600 * 1024,

  // 页面里的 JS/CSS 引用带 ?v=<内容哈希>（见 scripts/events/asset-version.js）。
  // workbox 默认只忽略 utm_/fbclid，不认 v，带 query 的请求会绕过预缓存直连网络，
  // 断网时就白屏。这里把 v 也加进忽略列表，保证离线仍命中预缓存。
  ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],

  // 页面导航走 network-first：有网拿最新的，断网回退到缓存
  runtimeCaching: [
    {
      urlPattern: ({ request }) => request.mode === 'navigate',
      handler: 'NetworkFirst',
      options: {
        cacheName: 'pages',
        networkTimeoutSeconds: 5,
        expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 7 }
      }
    },
    {
      urlPattern: /\/css\/lazy-console\.css(?:\?|$)/,
      handler: 'CacheFirst',
      options: {
        cacheName: 'lazy-css',
        expiration: { maxEntries: 5, maxAgeSeconds: 60 * 60 * 24 * 30 }
      }
    },
    {
      // 未进预缓存的 JS/CSS 大件（RUNTIME_ONLY 名单）：在线访问过即缓存。
      // 缓存键含 ?v= 内容哈希——部署后新哈希自然产生新条目，旧条目靠
      // maxEntries 淘汰，不会拿到旧代码。
      urlPattern: /\/(?:js|css)\/.+\.(?:js|css)(?:\?|$)/,
      handler: 'CacheFirst',
      options: {
        cacheName: 'assets',
        expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 }
      }
    },
    {
      // 字体：eot/ttf/svg 等非 woff 格式离线按需缓存（woff/woff2 已预缓存）
      urlPattern: /\.(?:woff2?|ttf|eot|otf)(?:\?|$)/,
      handler: 'CacheFirst',
      options: {
        cacheName: 'fonts',
        expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 180 }
      }
    },
    {
      // 图片与图标：引用带 ?v=，正则必须容忍 query（原来以 $ 结尾，
      // 带 ?v= 的 URL 永远匹配不上，图片运行时缓存实际从未生效）
      urlPattern: /\.(?:png|jpg|jpeg|webp|svg|gif|ico)(?:\?|$)/,
      handler: 'CacheFirst',
      options: {
        cacheName: 'images',
        expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 }
      }
    }
  ],

  skipWaiting: true,
  clientsClaim: true,
  cleanupOutdatedCaches: true
};
