// hexo-offline 5 的配置（传给 workbox-build 的 generateSW）
// 注意：hexo-offline 只读这个文件，_config.yml 里的 offline 段无效
module.exports = {
  // 预缓存：只放静态资源，HTML 不进预缓存，避免发新文章后还看到旧页面
  globPatterns: ['**/*.{js,css,png,jpg,jpeg,gif,svg,webp,ico,woff,woff2,ttf}'],
  globIgnores: ['**/sw.js', '**/service-worker.js'],
  maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,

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
