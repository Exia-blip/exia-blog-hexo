/**
 * 生成栏目封面（cover-14 ~ cover-22），统一暗色霓虹矢量风，并补齐各比例变体。
 *
 * 2026-12-18 首版用了 7 张 Unsplash 写实图，色温/题材/风格各异，摆进卡片
 * 反而比原来统一的霓虹 4 张更乱，已废弃重做：同一模板（深蓝紫渐变底 +
 * 紫/青双光晕 + 细网格 + 发光描边图形），每类一个主题图形，技术类出 3 张
 * （终端 / 节点 / 代码符）按文章哈希分流，免得 68 篇技术文首页全是同一张。
 *
 * 每张产出 6 个文件（与 cover-1..4 命名一致）：
 *   cover-N.jpg       1200×800  页面封面原图
 *   cover-N.webp      1200×800  浏览器实际下载版（image-assets 构建期替换）
 *   cover-N.og.jpg    1200×630  og:image（ogSwap 自动改用）
 *   cover-N.16x9.jpg  1200×675  JSON-LD 比例图
 *   cover-N.4x3.jpg   1200×900
 *   cover-N.1x1.jpg   1200×1200
 *
 * 改图重跑：node tools/gen-category-covers.mjs
 * 分类 → 封面映射在 scripts/filters/category-cover.js。
 */
import sharp from 'sharp';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'source/img');

const VARIANTS = [
  { suffix: '', w: 1200, h: 800 },
  { suffix: '.og', w: 1200, h: 630 },
  { suffix: '.16x9', w: 1200, h: 675 },
  { suffix: '.4x3', w: 1200, h: 900 },
  { suffix: '.1x1', w: 1200, h: 1200 },
];

/* ---------- 公共底板 ---------- */

function grid() {
  let s = '';
  for (let x = 60; x < 1200; x += 60) s += `<line x1="${x}" y1="0" x2="${x}" y2="800"/>`;
  for (let y = 60; y < 800; y += 60) s += `<line x1="0" y1="${y}" x2="1200" y2="${y}"/>`;
  return `<g stroke="#ffffff" stroke-opacity=".045" stroke-width="1">${s}</g>`;
}

function frame(inner, glowA = '#7c3aed', glowB = '#06b6d4') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#0a0e22"/>
    <stop offset=".55" stop-color="#141033"/>
    <stop offset="1" stop-color="#0a0f2a"/>
  </linearGradient>
  <radialGradient id="gA" cx=".78" cy=".16" r=".55">
    <stop offset="0" stop-color="${glowA}" stop-opacity=".7"/>
    <stop offset="1" stop-color="${glowA}" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="gB" cx=".12" cy=".94" r=".62">
    <stop offset="0" stop-color="${glowB}" stop-opacity=".5"/>
    <stop offset="1" stop-color="${glowB}" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="st" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#5eead4"/>
    <stop offset=".5" stop-color="#818cf8"/>
    <stop offset="1" stop-color="#c084fc"/>
  </linearGradient>
  <filter id="soft" x="-40%" y="-40%" width="180%" height="180%">
    <feGaussianBlur stdDeviation="18"/>
  </filter>
</defs>
<rect width="1200" height="800" fill="url(#bg)"/>
<rect width="1200" height="800" fill="url(#gA)"/>
<rect width="1200" height="800" fill="url(#gB)"/>
${grid()}
${inner}
</svg>`;
}

/** 图形组：先画一层模糊发光副本，再画本体。 */
function glow(g, blurOpacity = 0.55) {
  return `<g filter="url(#soft)" opacity="${blurOpacity}">${g}</g><g>${g}</g>`;
}

/* ---------- 各栏目图形（坐标基于 1200×800，中心约 600,400）---------- */

function artTerminal() {
  const code = [
    [425, 320, 150, '#22d3ee'],
    [455, 352, 210, '#a78bfa'],
    [455, 384, 120, '#64748b'],
    [425, 416, 90, '#f472b6'],
    [455, 448, 180, '#22d3ee'],
    [455, 480, 140, '#64748b'],
  ];
  const bars = code.map(([x, y, w, c]) => `<rect x="${x}" y="${y}" width="${w}" height="14" rx="7" fill="${c}"/>`).join('');
  return frame(`
  <g>
    <path d="M0 640 Q 220 560 440 628 T 900 610 T 1200 590" fill="none" stroke="#22d3ee" stroke-width="3" opacity=".35"/>
    ${glow(`
    <rect x="390" y="225" width="420" height="310" rx="22" fill="#0e1430" fill-opacity=".86" stroke="url(#st)" stroke-width="5"/>
    `)}
    <line x1="390" y1="285" x2="810" y2="285" stroke="#818cf8" stroke-width="3" opacity=".55"/>
    <circle cx="425" cy="255" r="8" fill="#f472b6"/>
    <circle cx="455" cy="255" r="8" fill="#fbbf24"/>
    <circle cx="485" cy="255" r="8" fill="#2dd4bf"/>
    ${bars}
    <rect x="425" y="508" width="26" height="22" rx="4" fill="#5eead4"/>
  </g>`);
}

function artNodes() {
  const cx = 600, cy = 395, R = 195;
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (i * 60 - 90);
    pts.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
  }
  const edges = pts.map(([x, y], i) => {
    const [nx, ny] = pts[(i + 1) % 6];
    return `<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}"/>
            <line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
  }).join('');
  const nodes = pts.map(([x, y], i) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="20" fill="${i % 2 ? '#22d3ee' : '#a78bfa'}"/>`).join('');
  return frame(`
  <g>
    <circle cx="${cx}" cy="${cy}" r="262" fill="none" stroke="#818cf8" stroke-width="2" stroke-dasharray="3 12" opacity=".5"/>
    <g stroke="url(#st)" stroke-width="4" opacity=".65">${edges}</g>
    ${glow(`<circle cx="${cx}" cy="${cy}" r="52" fill="#141a3e" stroke="url(#st)" stroke-width="6"/>`, 0.4)}
    ${glow(`<g>${nodes}</g>`, 0.5)}
    <circle cx="${cx}" cy="${cy}" r="16" fill="#5eead4"/>
  </g>`);
}

function artBrackets() {
  return frame(`
  <g>
    <circle cx="600" cy="400" r="255" fill="none" stroke="#818cf8" stroke-width="2" stroke-dasharray="3 12" opacity=".5"/>
    ${glow(`
      <g fill="none" stroke="url(#st)" stroke-width="26" stroke-linecap="round" stroke-linejoin="round">
        <path d="M 468 322 L 404 400 L 468 478"/>
        <path d="M 636 300 L 564 500"/>
        <path d="M 732 322 L 796 400 L 732 478"/>
      </g>`, 0.4)}
  </g>`);
}

function gearPath(cx, cy, rOut, rIn, teeth) {
  const pts = [];
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.5;
    const a3 = a0 + step * 0.72;
    pts.push([cx + rOut * Math.cos(a0), cy + rOut * Math.sin(a0)]);
    pts.push([cx + rOut * Math.cos(a1), cy + rOut * Math.sin(a1)]);
    pts.push([cx + rIn * Math.cos(a2), cy + rIn * Math.sin(a2)]);
    pts.push([cx + rIn * Math.cos(a3), cy + rIn * Math.sin(a3)]);
  }
  return 'M' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L ') + ' Z';
}

function artGear() {
  return frame(`
  <g fill="none" stroke="url(#st)" stroke-linejoin="round">
    ${glow(`<path d="${gearPath(555, 370, 172, 138, 10)}" stroke-width="10"/><circle cx="555" cy="370" r="62" stroke-width="10"/>`, 0.4)}
    ${glow(`<path d="${gearPath(742, 512, 104, 80, 8)}" stroke-width="8"/><circle cx="742" cy="512" r="34" stroke-width="8"/>`, 0.35)}
    <circle cx="555" cy="370" r="20" fill="#5eead4" stroke="none"/>
    <circle cx="742" cy="512" r="12" fill="#a78bfa" stroke="none"/>
  </g>`);
}

function artChip() {
  const pins = [];
  for (let i = 0; i < 7; i++) {
    const p = 505 + i * 32;
    pins.push(`<line x1="${p}" y1="255" x2="${p}" y2="207"/>`);
    pins.push(`<line x1="${p}" y1="545" x2="${p}" y2="593"/>`);
    pins.push(`<line x1="455" y1="${p}" x2="407" y2="${p}"/>`);
    pins.push(`<line x1="745" y1="${p}" x2="793" y2="${p}"/>`);
  }
  let dots = '';
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    dots += `<circle cx="${555 + c * 45}" cy="${355 + r * 45}" r="7" fill="#818cf8" opacity=".75"/>`;
  }
  return frame(`
  <g>
    <g stroke="#818cf8" stroke-width="6" stroke-linecap="round" opacity=".7">${pins.join('')}</g>
    ${glow(`<rect x="455" y="255" width="290" height="290" rx="26" fill="#0e1430" stroke="url(#st)" stroke-width="7"/>`, 0.45)}
    <rect x="505" y="305" width="190" height="190" rx="14" fill="none" stroke="url(#st)" stroke-width="4" opacity=".8"/>
    ${dots}
    <rect x="567" y="367" width="66" height="66" rx="10" fill="#22d3ee" opacity=".9"/>
  </g>`);
}

function artServer() {
  const rack = (y) => `
    <rect x="425" y="${y}" width="350" height="82" rx="16" fill="#0e1430" stroke="url(#st)" stroke-width="5"/>
    <circle cx="463" cy="${y + 41}" r="8" fill="#5eead4"/>
    <circle cx="491" cy="${y + 41}" r="8" fill="#a78bfa"/>
    <rect x="530" y="${y + 34}" width="150" height="14" rx="7" fill="#64748b" opacity=".8"/>`;
  return frame(`
  <g>
    ${glow(rack(232) + rack(340) + rack(448), 0.4)}
    <line x1="600" y1="530" x2="600" y2="584" stroke="#818cf8" stroke-width="4" opacity=".7"/>
    <line x1="600" y1="584" x2="500" y2="584" stroke="#818cf8" stroke-width="4" opacity=".7"/>
    <line x1="600" y1="584" x2="700" y2="584" stroke="#818cf8" stroke-width="4" opacity=".7"/>
    <circle cx="500" cy="584" r="9" fill="#22d3ee"/>
    <circle cx="700" cy="584" r="9" fill="#a78bfa"/>
  </g>`);
}

function artBubbles() {
  return frame(`
  <g>
    ${glow(`<path d="M405 285 h250 a32 32 0 0 1 32 32 v86 a32 32 0 0 1 -32 32 h-150 l-54 52 v-52 h-46 a32 32 0 0 1 -32 -32 v-86 a32 32 0 0 1 32 -32 z" fill="#101636" stroke="url(#st)" stroke-width="5"/>`, 0.4)}
    <circle cx="470" cy="360" r="11" fill="#5eead4"/>
    <circle cx="545" cy="360" r="11" fill="#818cf8"/>
    <circle cx="620" cy="360" r="11" fill="#c084fc"/>
    <path d="M575 428 h250 a32 32 0 0 1 32 32 v82 a32 32 0 0 1 -32 32 h-40 l-46 46 v-46 h-164 a32 32 0 0 1 -32 -32 v-82 a32 32 0 0 1 32 -32 z" fill="#0f1432" stroke="url(#st)" stroke-width="5"/>
    <circle cx="645" cy="501" r="11" fill="#818cf8"/>
    <circle cx="720" cy="501" r="11" fill="#c084fc"/>
    <circle cx="795" cy="501" r="11" fill="#5eead4"/>
  </g>`);
}

function artNotes() {
  const lines = [330, 366, 402, 438, 474].map((y, i) => `<line x1="505" y1="${y}" x2="${i % 2 ? 610 : 650}" y2="${y}" stroke="#818cf8" stroke-width="5" opacity=".7"/>`).join('');
  return frame(`
  <g>
    ${glow(`<path d="M430 260 h255 a18 18 0 0 1 18 18 v250 a18 18 0 0 1 -18 18 h-255 a18 18 0 0 1 -18 -18 v-250 a18 18 0 0 1 18 -18 z" fill="#0e1430" stroke="url(#st)" stroke-width="6"/>`, 0.4)}
    <line x1="472" y1="278" x2="472" y2="528" stroke="#818cf8" stroke-width="4" opacity=".55"/>
    ${lines}
    <g transform="rotate(-42 760 450)">
      <rect x="738" y="318" width="42" height="250" rx="20" fill="#101636" stroke="url(#st)" stroke-width="5"/>
      <path d="M744 568 h30 l-15 34 z" fill="#5eead4"/>
    </g>
  </g>`);
}

function artWarn() {
  return frame(`
  <g>
    ${glow(`<path d="M600 205 L 806 566 Q 816 584 795 584 L 405 584 Q 384 584 394 566 Z" fill="#0e1430" fill-opacity=".7" stroke="url(#st)" stroke-width="8" stroke-linejoin="round"/>`, 0.45)}
    <line x1="600" y1="320" x2="600" y2="452" stroke="#c084fc" stroke-width="24" stroke-linecap="round"/>
    <circle cx="600" cy="512" r="15" fill="#5eead4"/>
  </g>`);
}

/* ---------- 输出 ---------- */

const COVERS = [
  // 编号从 14 起：cover-5..13 的旧图（Unsplash 写实版）已在 CDN 以 immutable 缓存，
  // 同路径换内容不会刷新（og:image 是裸路径），所以重做必须换文件名。
  { no: 14, tag: '技术A', art: artTerminal },
  { no: 15, tag: '折腾', art: artGear },
  { no: 16, tag: '硬件', art: artChip },
  { no: 17, tag: '站点', art: artServer },
  { no: 18, tag: '观点', art: artBubbles },
  { no: 19, tag: '记录', art: artNotes },
  { no: 20, tag: '踩坑', art: artWarn },
  { no: 21, tag: '技术B', art: artNodes },
  { no: 22, tag: '技术C', art: artBrackets },
];

const only = process.argv.slice(2).map(Number).filter(Boolean);

for (const c of COVERS) {
  if (only.length && !only.includes(c.no)) continue;
  const svg = Buffer.from(c.art());
  // 2 倍渲染再缩放，避免细线发虚
  const master = await sharp(svg, { density: 192 }).jpeg({ quality: 92 }).toBuffer();
  const meta = await sharp(master).metadata();
  for (const v of VARIANTS) {
    await sharp(master)
      .resize(v.w, v.h, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 80, mozjpeg: true })
      .toFile(`${OUT}/cover-${c.no}${v.suffix}.jpg`);
  }
  await sharp(master)
    .resize(1200, 800, { fit: 'cover', position: 'centre' })
    .webp({ quality: 76 })
    .toFile(`${OUT}/cover-${c.no}.webp`);
  console.log(`[cover] cover-${c.no} ${c.tag} master=${meta.width}x${meta.height}`);
}
