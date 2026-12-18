/**
 * 发布前闸门：search.xml 必须是被瘦身后的索引，且按语言拆分（默认 /search.xml、其它 /<lang>/search.xml）。
 *
 * scripts/events/a-search-index-trim.js 在 exit 阶段把每条 <content> 截成
 * 约 260 字纯文本。这个钩子静默没跑（脚本改名 / 报错 / 顺序变化）时，搜索
 * 照样能用，只是那份文件又变回 1.4MB 全量正文——闸门要拦住这种回退。
 *
 * 判据（每个语言一份索引都要过）：
 *   1) 文件存在且体积 < 300KB（瘦身后约 95KB，全量约 1.4MB）
 *   2) <content> 条数 = public/<lang>/posts 下的文章目录数
 *   3) 每条 content 长度 <= 300，且不含 HTML 标签痕迹（<p>/<figure>/<a class=）
 *   4) 每条 <url> 以该语言前缀开头（默认 "/"，其它 "/<lang>/"），不混入别语言文章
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

function inspect(xml, postCount, urlPrefix = '') {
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
  const urls = [...xml.matchAll(/<url>([^<]*)<\/url>/g)].map((m) => m[1]);
  for (const u of urls) {
    if (!u.startsWith('/')) {
      out.push(`<url> 缺前导斜杠：${u}`);
      break;
    }
    if (urlPrefix && !u.startsWith(urlPrefix)) {
      out.push(`<url> 前缀不对（应为 ${urlPrefix}）：${u}`);
      break;
    }
  }
  if (!urlPrefix && urls.some((u) => u.startsWith('/en/'))) {
    out.push(`默认语言索引混入其它语言文章：${urls.find((u) => u.startsWith('/en/'))}`);
  }
  return out;
}

function postCountOf(dir) {
  return fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).length
    : 0;
}

// 目标：默认语言根索引 + public/<lang>/posts 存在的其它语言索引
const targets = [{ file: FILE, dir: path.join(PUB, 'posts'), prefix: '', label: 'search.xml' }];
if (fs.existsSync(PUB)) {
  for (const e of fs.readdirSync(PUB, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const postsDir = path.join(PUB, e.name, 'posts');
    if (fs.existsSync(postsDir)) {
      targets.push({
        file: path.join(PUB, e.name, 'search.xml'),
        dir: postsDir,
        prefix: `/${e.name}/`,
        label: `${e.name}/search.xml`,
      });
    }
  }
}

selftest(GATE, [
  [
    '完好样本必须 0 问题',
    () => inspect('<search><entry><url>/posts/a/</url><content><![CDATA[一段纯文本摘要]]></content></entry></search>', 1, '/').length === 0,
  ],
  [
    '未截断的长 content 必须报',
    () => {
      const long = '字'.repeat(MAX_ENTRY + 1);
      return inspect(`<search><entry><url>/posts/a/</url><content><![CDATA[${long}]]></content></entry></search>`, 1, '/').some((m) => m.includes('未截断'));
    },
  ],
  [
    'content 含 HTML 必须报',
    () =>
      inspect('<search><entry><url>/posts/a/</url><content><![CDATA[<p>正文</p>]]></content></entry></search>', 1, '/').some((m) =>
        m.includes('HTML')
      ),
  ],
  [
    'entry 数对不上必须报',
    () => inspect('<search><entry><url>/posts/a/</url><content><![CDATA[短]]></content></entry></search>', 2, '/').some((m) => m.includes('≠')),
  ],
  [
    'url 缺前导斜杠必须报',
    () => inspect('<search><entry><url>en/posts/a/</url><content><![CDATA[短]]></content></entry></search>', 1, '').some((m) => m.includes('前导斜杠')),
  ],
  [
    '英文索引里混入默认语言路径必须报',
    () => inspect('<search><entry><url>/posts/a/</url><content><![CDATA[短]]></content></entry></search>', 1, '/en/').some((m) => m.includes('前缀不对')),
  ],
  [
    '默认索引混入英文文章必须报',
    () => inspect('<search><entry><url>/en/posts/a/</url><content><![CDATA[短]]></content></entry></search>', 1, '').some((m) => m.includes('混入其它语言')),
  ],
]);

const problems = [];
for (const t of targets) {
  const count = postCountOf(t.dir);
  if (!fs.existsSync(t.file)) {
    problems.push(`${t.label} 不存在（该语言有 ${count} 篇文章）`);
    continue;
  }
  const xml = fs.readFileSync(t.file, 'utf8');
  const size = Buffer.byteLength(xml);
  const p = inspect(xml, count, t.prefix).map((m) => `${t.label}: ${m}`);
  if (size >= MAX_SIZE) p.push(`${t.label}: 体积 ${(size / 1024).toFixed(0)}KB ≥ ${MAX_SIZE / 1024}KB（截断钩子没跑？）`);
  problems.push(...p);
}

if (problems.length) {
  console.error(`[${GATE}] 失败：\n  - ${problems.join('\n  - ')}`);
  process.exitCode = 1;
} else {
  seal(GATE, true, `search 索引 ${targets.length} 份全部通过：${targets.map((t) => `${t.label}(${postCountOf(t.dir)} 条)`).join('、')}，content 已截断`);
}
