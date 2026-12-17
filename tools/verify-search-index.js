/**
 * 发布前闸门：search.xml 必须是被瘦身后的索引。
 *
 * scripts/events/a-search-index-trim.js 在 exit 阶段把每条 <content> 截成
 * 约 260 字纯文本。这个钩子静默没跑（脚本改名 / 报错 / 顺序变化）时，搜索
 * 照样能用，只是那份文件又变回 1.4MB 全量正文——闸门要拦住这种回退。
 *
 * 判据：
 *   1) 文件存在且体积 < 300KB（瘦身后约 95KB，全量约 1.4MB）
 *   2) <content> 条数 = public/posts 下的文章目录数
 *   3) 每条 content 长度 <= 300，且不含 HTML 标签痕迹（<p>/<figure>/<a class=）
 */
const fs = require('fs');
const path = require('path');
const { selftest, seal } = require('./lib/gate');

const GATE = 'verify-search-index';
const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const FILE = path.join(PUB, 'search.xml');
const MAX_SIZE = 300 * 1024;
const MAX_ENTRY = 300;

function inspect(xml, postCount) {
  const out = [];
  if (!xml || !xml.includes('<search>')) return ['search.xml 不存在或没有 <search> 根'];
  const entries = (xml.match(/<entry>/g) || []).length;
  if (entries !== postCount) out.push(`entry 数 ${entries} ≠ 文章数 ${postCount}`);
  const contents = [...xml.matchAll(/<content><!\[CDATA\[([\s\S]*?)\]\]><\/content>/g)].map((m) => m[1]);
  if (contents.length !== entries) out.push(`content 块 ${contents.length} ≠ entry 数 ${entries}`);
  for (const c of contents) {
    if (c.length > MAX_ENTRY) {
      out.push(`存在未截断的 content（${c.length} 字 > ${MAX_ENTRY}）`);
      break;
    }
    if (/<(?:p|figure|table|div|h[1-6])\b|class="/i.test(c)) {
      out.push('content 里仍有 HTML 标签（应已是纯文本）');
      break;
    }
  }
  return out;
}

const postCount = fs.existsSync(path.join(PUB, 'posts'))
  ? fs.readdirSync(path.join(PUB, 'posts'), { withFileTypes: true }).filter((e) => e.isDirectory()).length
  : 0;

selftest(GATE, [
  [
    '完好样本必须 0 问题',
    () => inspect('<search><entry><content><![CDATA[一段纯文本摘要]]></content></entry></search>', 1).length === 0,
  ],
  [
    '未截断的长 content 必须报',
    () => {
      const long = '字'.repeat(MAX_ENTRY + 1);
      return inspect(`<search><entry><content><![CDATA[${long}]]></content></entry></search>`, 1).some((m) => m.includes('未截断'));
    },
  ],
  [
    'content 含 HTML 必须报',
    () =>
      inspect('<search><entry><content><![CDATA[<p>正文</p>]]></content></entry></search>', 1).some((m) =>
        m.includes('HTML')
      ),
  ],
  [
    'entry 数对不上必须报',
    () => inspect('<search><entry><content><![CDATA[短]]></content></entry></search>', 2).some((m) => m.includes('≠')),
  ],
]);

if (!fs.existsSync(FILE)) {
  seal(GATE, false, 'public/search.xml 不存在');
}

const xml = fs.readFileSync(FILE, 'utf8');
const size = Buffer.byteLength(xml);
const problems = inspect(xml, postCount);
if (size >= MAX_SIZE) problems.push(`体积 ${(size / 1024).toFixed(0)}KB ≥ ${MAX_SIZE / 1024}KB（截断钩子没跑？）`);

if (problems.length) {
  console.error(`[${GATE}] 失败：\n  - ${problems.join('\n  - ')}`);
  process.exitCode = 1;
} else {
  seal(GATE, true, `search.xml ${(size / 1024).toFixed(0)}KB / ${postCount} 条，content 已截断为纯文本`);
}
