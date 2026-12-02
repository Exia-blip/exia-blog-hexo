// hexo-offline 5 的配置（传给 workbox-build 的 generateSW）
// 注意：hexo-offline 只读这个文件，_config.yml 里的 offline 段无效
module.exports = {
  // 预缓存：只放静态资源，HTML 不进预缓存，避免发新文章后还看到旧页面
  globPatterns: ['**/*.{js,css,png,jpg,jpeg,gif,svg,webp,ico,woff,woff2,ttf}'],
  globIgnores: ['**/sw.js', '**/service-worker.js'],
  maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,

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
        // 关键：CF 的 Browser Cache TTL 会把 HTML 改写成 max-age=14400，
        // workbox 的 fetch() 默认也吃浏览器 HTTP 缓存，于是回访 4 小时内会
        // 拿到旧 HTML（实测三次导航第 2、3 次 fromDiskCache: true）。
        // cache: 'reload' 强制绕过 HTTP 缓存直接到 CF 边缘，HTML 最多旧 60 秒
        // （边缘 s-maxage=60）。离线仍由 networkTimeoutSeconds 回退缓存兜底。
        fetchOptions: { cache: 'reload' },
        expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 7 }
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
