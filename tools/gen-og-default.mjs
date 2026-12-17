/**
 * 生成默认分享卡（1200×630）。
 *
 * 为什么要脚本化：这张图上的域名是烧进像素的，改域名必须重画；而 /img/* 是
 * 一年 immutable，同文件名换内容线上一年不刷新——所以每次内容变更都必须
 * 同时改文件名（OUTPUT 常量）和两处引用（Open_Graph.pug / json-ld.js）。
 *
 * 用 sharp 把 SVG 渲染成 jpg。Windows 上 Microsoft YaHei 可用，中文不糊。
 * 设计沿用 2026-12-08 那版的深蓝渐变 + 网格 + 右下角代码括号，只换域名文案。
 */
import sharp from 'sharp';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// 换内容时改这里，同时改 Open_Graph.pug 和 json-ld.js 的 defaultCard / cover
const OUTPUT = resolve(ROOT, 'source/img/og-default-v2.jpg');

const W = 1200;
const H = 630;
const DOMAIN = 'HEXNOTE.CV';

const grid = Array.from({ length: 17 }, (_, i) =>
  `<line x1="${i * 75}" y1="0" x2="${i * 75}" y2="${H}" stroke="#ffffff" stroke-opacity="0.045"/>`
).join('') + Array.from({ length: 9 }, (_, i) =>
  `<line x1="0" y1="${i * 75}" x2="${W}" y2="${i * 75}" stroke="#ffffff" stroke-opacity="0.045"/>`
).join('');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0b1020"/>
      <stop offset="0.55" stop-color="#111a35"/>
      <stop offset="1" stop-color="#121b46"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.82" cy="0.3" r="0.55">
      <stop offset="0" stop-color="#425aef" stop-opacity="0.32"/>
      <stop offset="1" stop-color="#425aef" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  ${grid}
  <text x="70" y="98" font-size="21" letter-spacing="4" fill="#e0a35e" font-family="Consolas, Menlo, monospace">${DOMAIN}</text>
  <text x="66" y="205" font-size="84" font-weight="700" fill="#f5f7ff" font-family="Microsoft YaHei, PingFang SC, sans-serif">Exia 的博客</text>
  <rect x="70" y="238" width="52" height="5" rx="2.5" fill="#425aef"/>
  <text x="70" y="305" font-size="31" fill="#c3cee8" font-family="Microsoft YaHei, PingFang SC, sans-serif">Hexo 自建 · Cloudflare 部署 · 硬件与踩坑</text>
  <text x="70" y="355" font-size="31" fill="#c3cee8" font-family="Microsoft YaHei, PingFang SC, sans-serif">写完都是自己动手跑过的</text>
  <g font-size="21" font-family="Microsoft YaHei, PingFang SC, sans-serif">
    <rect x="70" y="410" width="76" height="42" rx="9" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.18"/>
    <text x="88" y="438" fill="#dbe3f5">技术</text>
    <rect x="158" y="410" width="76" height="42" rx="9" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.18"/>
    <text x="176" y="438" fill="#dbe3f5">折腾</text>
    <rect x="246" y="410" width="76" height="42" rx="9" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.18"/>
    <text x="264" y="438" fill="#dbe3f5">生活</text>
  </g>
  <text x="900" y="470" font-size="150" font-weight="700" fill="#425aef" fill-opacity="0.85" font-family="Consolas, Menlo, monospace">&lt;/&gt;</text>
</svg>`;

await sharp(Buffer.from(svg)).jpeg({ quality: 88, mozjpeg: true }).toFile(OUTPUT);
console.log(`[og] 生成 ${OUTPUT}`);
