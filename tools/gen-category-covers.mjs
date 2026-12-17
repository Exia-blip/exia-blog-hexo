/**
 * 生成 7 张栏目封面（cover-5 ~ cover-11），并补齐各比例变体。
 *
 * 背景：2026-12-18 审计发现 107 篇文章的封面只在 4 张图里轮换，社交分享
 * 出去都是重复的通用图。按主分类出 7 张：技术 / 折腾 / 硬件 / 站点 / 观点 / 记录 / 踩坑。
 *
 * 图源：Unsplash（Unsplash License：免费商用，无需署名）。
 * 每张产出 6 个文件（与 cover-1..4 的命名约定一致）：
 *   cover-N.jpg       1200×800  页面封面原图
 *   cover-N.webp      1200×800  浏览器实际下载版（image-assets 构建期替换）
 *   cover-N.og.jpg    1200×630  og:image（ogSwap 自动改用）
 *   cover-N.16x9.jpg  1200×675  JSON-LD 比例图
 *   cover-N.4x3.jpg   1200×900
 *   cover-N.1x1.jpg   1200×1200
 *
 * 换图时改下面的 COVERS 映射，重跑本脚本即可；分类 → 封面号在
 * scripts/filters/category-cover.js 里维护。
 */
import sharp from 'sharp';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'source/img');

const COVERS = [
  { no: 5, tag: '技术', id: '1461749280684-dccba630e2f6' }, // 屏幕上的代码
  { no: 6, tag: '折腾', id: '1498050108023-c5249f4df085' }, // 桌面 / 笔记本工作区
  { no: 7, tag: '硬件', id: '1591799264318-7e6ef8ddb7ea' }, // Ryzen CPU
  { no: 8, tag: '站点', id: '1544197150-b99a580bb7a8' }, // 机柜网线
  { no: 9, tag: '观点', id: '1495020689067-958852a7765e' }, // 读报 / 评论
  { no: 10, tag: '记录', id: '1517842645767-c639042777db' }, // 笔记本与钢笔
  { no: 11, tag: '踩坑', id: '1558494949-ef010cbdcc31' }, // 抽象电路纹路
];

const VARIANTS = [
  { suffix: '', w: 1200, h: 800 },
  { suffix: '.og', w: 1200, h: 630 },
  { suffix: '.16x9', w: 1200, h: 675 },
  { suffix: '.4x3', w: 1200, h: 900 },
  { suffix: '.1x1', w: 1200, h: 1200 },
];

for (const c of COVERS) {
  const url = `https://images.unsplash.com/photo-${c.id}?w=2400&q=88&fm=jpg`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${c.tag} 图源失败：HTTP ${res.status}`);
  const src = Buffer.from(await res.arrayBuffer());

  for (const v of VARIANTS) {
    const base = `cover-${c.no}${v.suffix}`;
    await sharp(src)
      .resize(v.w, v.h, { fit: 'cover', position: 'attention' })
      .jpeg({ quality: 78, mozjpeg: true })
      .toFile(`${OUT}/${base}.jpg`);
    console.log(`[cover] ${base}.jpg ${v.w}x${v.h}`);
  }
  await sharp(src)
    .resize(1200, 800, { fit: 'cover', position: 'attention' })
    .webp({ quality: 72 })
    .toFile(`${OUT}/cover-${c.no}.webp`);
  console.log(`[cover] cover-${c.no}.webp 1200x800 (${c.tag})`);
}
