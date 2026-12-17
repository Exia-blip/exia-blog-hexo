/**
 * 生成默认分享卡（1200×630）—— 免版权实拍图，不烧任何文字/域名。
 *
 * 历史：
 *   1) 2026-12-08 手绘 SVG 版（深蓝渐变 + 域名文案）→ og-default.jpg
 *   2) 2026-12-17 换域名 hexnote.cv，旧图烧着 exia.dpdns.org，重画一版 → og-default-v2.jpg
 *   3) 2026-12-18 换官方免费实拍图、不再烧域名 → 本版 og-default-v3.jpg
 *
 * 为什么不再自己画字：图上有字（尤其域名）就意味着每次改域名/文案都得重画，
 * 而且 /img/* 是一年 immutable，必须换文件名 + 改引用才生效。换成无字实拍图后，
 * 这张图不再和任何站点文案绑定，域名怎么换都不用再动它。
 *
 * 图源：Unsplash（Unsplash License：免费商用，无需署名）
 *   https://images.unsplash.com/photo-1518770660439-4636190af475
 * 处理：1200×630 裁切 → JPEG q82 mozjpeg。
 *
 * 换图时改 OUTPUT 的文件名，并同步改：
 *   themes/anzhiyu/layout/includes/head/Open_Graph.pug 的 defaultCard
 *   themes/anzhiyu/scripts/helpers/json-ld.js 的 cover 默认值
 *   tools/verify-json-ld.js 的 checkShareImage 旧文件名黑名单
 */
import sharp from 'sharp';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = resolve(ROOT, 'source/img/og-default-v3.jpg');
const SOURCE_URL =
  'https://images.unsplash.com/photo-1518770660439-4636190af475?w=1600&q=85&fm=jpg';

const W = 1200;
const H = 630;

const res = await fetch(SOURCE_URL);
if (!res.ok) throw new Error(`下载图源失败：HTTP ${res.status}`);
const buf = Buffer.from(await res.arrayBuffer());

await sharp(buf)
  .resize(W, H, { fit: 'cover', position: 'attention' })
  .jpeg({ quality: 82, mozjpeg: true })
  .toFile(OUTPUT);

console.log(`[og] 生成 ${OUTPUT}（${W}×${H}）`);
