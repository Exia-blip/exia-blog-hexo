'use strict';

/**
 * 重建 service-worker.js 的 precacheAndRoute 清单。
 *
 * 为什么要在 exit 阶段重建：
 *   hexo-offline 5 在 after_generate（priority 100）用 route 列表生成 SW，
 *   早于本仓库所有 hexo.on('exit') 后处理。a-css-split 的分块 CSS、
 *   css-chunks.js、a-site-init-extract 的 site-*.js 都写在其后，永远进不了
 *   预缓存；且 route→临时目录的复制在不同平台/并发下结果不一致（实测本地
 *   111 条、CI 89 条），清单本身不可复现。
 *
 * 做法：构建收尾时按 public/ 的最终目录状态全量重算清单并回写 SW。
 *   - 预缓存集合 = 任意页面离线可渲染的壳：全部 css/*.css 分块（按角色
 *     union，保证 pjax 离线换页可用）+ site-*.js + 全站核心 JS + 小图标
 *     + 两个 iconfont 的 woff/woff2。
 *   - RUNTIME_ONLY 名单里的单页/按需大件不预缓存，由 hexo-offline.config.cjs
 *     的 runtimeCaching（CacheFirst）在线访问后缓存。
 *   - revision 用文件内容 md5，与 workbox 语义一致（URL 带 __WB_REVISION__）。
 *
 * 调用约定：本函数幂等，重复调用以最后一次为准。a-css-split 与
 * a-site-init-extract 在各自写盘完成后显式调用一次——exit 监听器的注册
 * 顺序跨平台不可靠（Windows/Linux 目录序不同），靠「两个写盘方都在收尾时
 * 调用」保证无论谁先谁后，最后一次调用时全部文件已就位。
 * 新增 exit 阶段写 js/css/svg/ico/字体的钩子时，必须同样在收尾处调用本函数。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MARKER = 'precacheAndRoute([';

// 不进预缓存的大件/单页件：在线访问后由 runtimeCaching CacheFirst 兜底。
// 预缓存只保证「壳」，这些资源离线缺失时页面核心功能不受影响。
const RUNTIME_ONLY = new Set([
  // 评论区：评论容器存在时才动态注入
  'js/waline.js',
  // 首页即刻轮播：utils.js 检测到 #bbTimeList 才按需拉取
  'js/third-party/swiper/swiper.min.js',
  'css/third-party/swiper.min.css',
  // 灯箱：utils.js 首次点击灯箱图片才按需拉取（HTML 里恒为 0 引用）
  'js/third-party/fancybox/fancybox.umd.js',
  'css/third-party/fancybox/fancybox.css',
  // 音乐组件：离线缺失时播放器不可用，页面其余功能正常
  'js/APlayer.min.js',
  'css/APlayer.min.css',
  // 文章分享
  'js/third-party/sharejs/social-share.min.js',
  'css/third-party/sharejs/share.min.css',
  // 打赏二维码（点击才用）
  'js/third-party/qrcode/qrcode.min.js',
  // 相册瀑布流
  'js/third-party/flickr-gallery/fjGallery.min.js',
  'css/third-party/flickr-gallery/fjGallery.css',
  // 关于页打字机 / 数字动画
  'js/third-party/typed/typed.umd.js',
  'js/third-party/countup/countup.js',
  // 单页功能脚本
  'js/anzhiyu/ai_abstract.js',
  'js/anzhiyu/people.js',
  'js/anzhiyu/comment_barrage.js',
  'js/anzhiyu/random_friends_post.js',
  'js/reports-admin.js',
  // 未启用的 algolia
  'js/search/algolia.js',
  // 朋友圈单页三件套
  'js/friends/index.js',
  'css/friends.css',
  'img/friends/login-logo.svg',
  // 中控台按需样式（lazy-console 由 css-chunks.js 按需加载）
  'css/lazy-console.css',
  // 死路由：主题 var.styl 被 Hexo 当独立页面编译出的空文件
  'css/var.css',
  // sharejs iconfont 的 svg 格式字体（现代浏览器只会命中 woff/woff2）
  'css/third-party/fonts/iconfont.svg',
]);

// 字体只预缓存 woff/woff2（现代浏览器的实际命中格式），eot/ttf/svg 格式走运行时
const FONT_RE = /\.(?:woff2?|woff)$/i;
const ASSET_RE = /\.(?:js|css|svg|ico)$/i;
// workbox 自己的生成物与 source map，绝不预缓存
const GENERATED_RE = /^(?:service-worker\.js|sw\.js|workbox-[0-9a-f]+\.js)(?:\.map)?$/;

function md5(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

function walkFiles(dir, base = '', out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const rel = base ? base + '/' + e.name : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, rel, out);
    else out.push(rel);
  }
  return out;
}

/**
 * 从 public 目录重算预缓存清单，回写 service-worker.js。
 * @returns {{count: number, bytes: number, skippedRuntime: number} | null}
 */
function rebuildSwPrecache(hexo) {
  const pub = hexo.public_dir;
  const swPath = path.join(pub, 'service-worker.js');
  if (!fs.existsSync(swPath)) {
    hexo.log.warn('[sw-precache] public/service-worker.js 不存在（hexo-offline 未生成或非 generate 命令），跳过');
    return null;
  }

  // 预缓存体积上限与 hexo-offline.config.cjs 保持一致
  let maxSize = 600 * 1024;
  try {
    const cfg = require(path.join(hexo.base_dir, 'hexo-offline.config.cjs'));
    if (cfg && typeof cfg.maximumFileSizeToCacheInBytes === 'number') maxSize = cfg.maximumFileSizeToCacheInBytes;
  } catch {
    /* 配置缺失时用默认值 */
  }

  const entries = [];
  let skippedRuntime = 0;
  let skippedSize = 0;
  for (const rel of walkFiles(pub)) {
    if (GENERATED_RE.test(rel) || rel.endsWith('.map')) continue;
    const isAsset = ASSET_RE.test(rel);
    const isFont = FONT_RE.test(rel);
    if (!isAsset && !isFont) continue;
    if (RUNTIME_ONLY.has(rel)) {
      skippedRuntime++;
      continue;
    }
    if (isFont && !rel.startsWith('css/')) continue; // 字体只收 /css/ 下两个 iconfont 家族
    const full = path.join(pub, rel);
    const buf = fs.readFileSync(full);
    if (buf.length > maxSize) {
      skippedSize++;
      continue;
    }
    entries.push({ url: rel, revision: md5(buf), bytes: buf.length });
  }
  entries.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  if (!entries.length) throw new Error('[sw-precache] 清单为空，拒绝写入');

  // 回写。workbox 生成的 SW 是单行压缩产物，precacheAndRoute([...]) 是裸代码：
  // 数组元素内没有方括号，以「第一个 ]」收口，其后可能跟第二个参数
  // （ignoreURLParametersMatching），也可能是右括号。
  const manifest = entries.map((e) => `{url:"${e.url}",revision:"${e.revision}"}`).join(',');
  let sw = fs.readFileSync(swPath, 'utf8');
  const start = sw.indexOf(MARKER);
  if (start < 0) throw new Error('[sw-precache] service-worker.js 里找不到 ' + MARKER + '，格式可能已变，拒绝盲改');
  const from = start + MARKER.length;
  const end = sw.indexOf(']', from);
  if (end < 0) throw new Error('[sw-precache] precacheAndRoute 数组未闭合');
  const after = sw[end + 1];
  if (after !== ',' && after !== ')') {
    throw new Error('[sw-precache] 数组收口后是意外字符 ' + JSON.stringify(after) + '，拒绝盲改');
  }
  if (sw.indexOf(MARKER, end) !== -1) throw new Error('[sw-precache] 发现多处 precacheAndRoute，拒绝盲改');

  sw = sw.slice(0, from) + manifest + sw.slice(end);
  fs.writeFileSync(swPath, sw);

  // 回读校验：条目数一致（按 revision:" 出现次数），且 URL 都在计划内
  const verify = fs.readFileSync(swPath, 'utf8');
  const vs = verify.indexOf(MARKER);
  const ve = verify.indexOf(']', vs + MARKER.length);
  const slice = verify.slice(vs + MARKER.length, ve);
  const revCount = slice.split('revision:"').length - 1;
  if (revCount !== entries.length) throw new Error(`[sw-precache] 回读条目数不符：${revCount} != ${entries.length}`);
  const urls = [...slice.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]);
  for (const u of urls) {
    if (!entries.some((e) => e.url === u)) throw new Error('[sw-precache] 回读出现计划外条目：' + u);
  }

  const bytes = entries.reduce((s, e) => s + e.bytes, 0);
  hexo.log.info(
    `[sw-precache] 预缓存清单重建：${entries.length} 条 / ${(bytes / 1024).toFixed(1)}KB` +
      `（runtime-only ${skippedRuntime} 个，超限跳过 ${skippedSize} 个）`
  );
  return { count: entries.length, bytes, skippedRuntime };
}

module.exports = { rebuildSwPrecache };
