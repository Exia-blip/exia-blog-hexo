/**
 * Cloudflare Pages 只认产物根目录的 _headers，Hexo 又会跳过无扩展名文件，
 * 所以在这里直接写一份到 public/。
 *
 * 默认响应头是 max-age=0, must-revalidate —— 每次访问（含回访）的每个资源
 * 都要发一次校验请求。首页 30+ 个资源在跨境链路上就是 30+ 次额外往返。
 * 这里按类型分级缓存，让回访基本只发一个 HTML 请求。
 */
const fs = require('fs');
const path = require('path');

const HEADERS = `# Cloudflare Pages 响应头
# 注意：多个规则命中同一路径时 CF 会「追加」而不是覆盖，所以这里绝不能用 /*
# 去设 Cache-Control，否则会和下面的规则拼成 "max-age=60, ..., max-age=31536000"。
# HTML/CSS/JS 保持默认的 max-age=0, must-revalidate —— 文件名不带 hash，
# 长缓存会让改版后用户看不到新样式。

/img/*
  Cache-Control: public, max-age=604800

/anzhiyu/*
  Cache-Control: public, max-age=604800

/vendor/*
  Cache-Control: public, max-age=31536000, immutable

/site.webmanifest
  Cache-Control: public, max-age=86400
`;

hexo.extend.filter.register('after_generate', () => {
  fs.mkdirSync(hexo.public_dir, { recursive: true });
  const dest = path.join(hexo.public_dir, '_headers');
  fs.writeFileSync(dest, HEADERS);
  hexo.log.info('已写入 public/_headers（分级缓存策略）');
});
