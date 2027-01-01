// hexo-offline 5 的配置（传给 workbox-build 的 generateSW）
// 注意：hexo-offline 只读这个文件，_config.yml 里的 offline 段无效
module.exports = {
  // 预缓存只放「壳」：CSS / 小体积 JS / SVG / ico。
  // 实测全量图片预缓存是 160 条 7.00 MB，其中图片占 4.5 MB；一个访客平均只看 2–3 页，
  // 首屏之后静默下载几 MB 用不到的图纯属浪费。图片改由下面的 CacheFirst 按需缓存，
  // 访问过的图片照样离线可用，没访问过的不预下载。
  // HTML 永远不进预缓存，避免发新文章后还看到旧页面。
  globPatterns: ['**/*.{js,css,svg,ico}'],
  globIgnores: [
    '**/sw.js',
    '**/service-worker.js',
    '**/service-worker.js.map',
    '**/*.map',
    // 单页专用大件，首屏用不到：pug.js（/bangumis/）、friends 应用 JS 338 KB + CSS 153 KB（/fcircle/）
    '**/pug.js',
    '**/friends/index.js',
    '**/friends.css',
    // 中控台 22.9KB 按需加载，点开时才请求并由下面的 CacheFirst 缓存
    '**/lazy-console.css',
  ],
  // 兜住将来新增的大文件；当前 css/index.css 474 KB 是预缓存里最大的一项。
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
      urlPattern: /\.(?:png|jpg|jpeg|webp|svg|gif|ico)$/,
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
