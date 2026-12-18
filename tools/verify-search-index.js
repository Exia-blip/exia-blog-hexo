/**
 * 发布前闸门：search.xml 必须是被瘦身后的索引，且按语言拆分（默认 /search.xml、其它 /<lang>/search.xml）。
 *
 * scripts/events/a-search-index-trim.js 在 exit 阶段把每条 <content> 截成
 * 约 260 字纯文本。这个钩子静默没跑（脚本改名 / 报错 / 顺序变化）时，搜索
 * 照样能用，只是那份文件又变回 1.4MB 全量正文——闸门要拦住这种回退。
 *
 * 英文站采用回落策略：译稿（lang: en）+ 没有译稿的默认语言原稿。所以
 * /en/search.xml 的条目 = 英文译稿数 + 无译稿的默认语言原稿数，且 URL 可以是
 * 不带 /en/ 前缀的默认语言文章（必须真实存在对应的 /posts/<abbrlink>/ 页面）。
 *
 * 判据（每个语言一份索引都要过）：
 *   1) 文件存在且体积 < 300KB（瘦身后约 95KB，全量约 1.4MB）
 *   2) <entry> 条数 = 该语言站点的文章集合大小（从 source/_posts 推导，含回落）
 *   3) 每条 content 长度 <= 300，且不含 HTML 标签痕迹（<p>/<figure>/<a class=）
 *   4) 每条 <url> 以该语言前缀开头；其它语言索引里不带前缀的必须是存在的默认语言文章页
 */
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { selftest, seal } = require('./lib/gate');

const GATE = 'verify-search-index';
const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const FILE = path.join(PUB, 'search.xml');
const MAX_SIZE = 300 * 1024;
const MAX_ENTRY = 300;

function inspect(xml, expectedCount, urlPrefix = '', opts = {}) {
  const out = [];
  if (!xml || !xml.includes('<search>')) return ['search.xml 不存在或没有 <search> 根'];
  const entries = (xml.match(/<entry>/g) || []).length;
  if (entries !== expectedCount) out.push(`entry 数 ${entries} ≠ 文章数 ${expectedCount}`);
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
  const seen = new Set();
  for (const u of urls) {
    if (!u.startsWith('/')) {
      out.push(`<url> 缺前导斜杠：${u}`);
      break;
    }
    if (seen.has(u)) {
      out.push(`<url> 重复：${u}`);
      break;
    }
    seen.add(u);
    if (urlPrefix) {
      if (!u.startsWith(urlPrefix)) {
        // 其它语言索引允许回落列出默认语言原稿，但链接必须是真实存在的默认语言页面
        const ok = typeof opts.fallbackOk === 'function' && opts.fallbackOk(u);
        if (!ok) {
          out.push(`<url> 前缀不对（应为 ${urlPrefix} 或存在的默认语言文章页）：${u}`);
          break;
        }
      }
    } else if (u.startsWith('/en/')) {
      out.push(`默认语言索引混入其它语言文章：${u}`);
      break;
    }
  }
  return out;
}

/** 从 source/_posts 推导每个语言站点应索引的文章数（含英文站回落） */
function expectedCounts() {
  const cfg = yaml.load(fs.readFileSync(path.join(ROOT, '_config.yml'), 'utf8')) || {};
  const raw = cfg.i18n || {};
  const languages = Array.isArray(raw.languages) ? raw.languages.map(String) : [];
  const defaultLang = String(cfg.language || languages[0] || 'zh-CN');
  const others = raw.enable && languages.length >= 2 && languages[0] === defaultLang ? languages.slice(1) : [];
  const srcDir = path.join(ROOT, cfg.source_dir || 'source', cfg.post_dir || '_posts');
  const posts = [];
  if (fs.existsSync(srcDir)) {
    for (const f of fs.readdirSync(srcDir)) {
      if (!/\.(md|markdown)$/i.test(f)) continue;
      const s = fs.readFileSync(path.join(srcDir, f), 'utf8');
      const m = s.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) continue;
      let fm;
      try {
        fm = yaml.load(m[1]) || {};
      } catch (e) {
        continue;
      }
      if (fm.published === false || fm.draft === true) continue;
      const rawLang = fm.lang != null ? String(fm.lang) : '';
      const lang = others.includes(rawLang) ? rawLang : defaultLang;
      const key = fm.abbrlink != null ? String(fm.abbrlink) : 'file:' + f;
      posts.push({ lang, key });
    }
  }
  const counts = {};
  const defaults = posts.filter((p) => p.lang === defaultLang);
  counts[defaultLang] = defaults.length;
  const defaultKeys = new Set(defaults.map((p) => p.key));
  for (const lang of others) {
    const own = posts.filter((p) => p.lang === lang);
    // 有对应默认语言原稿的译稿替代原稿；孤立译稿照样计入
    const replaced = new Set(own.filter((p) => defaultKeys.has(p.key)).map((p) => p.key));
    counts[lang] = own.length + defaults.filter((p) => !replaced.has(p.key)).length;
  }
  return { counts, defaultLang };
}

// 其它语言索引里允许的回落 URL：默认语言文章页真实存在即可
function fallbackPageExists(u) {
  const clean = u.replace(/^\/+/, '').split(/[?#]/)[0];
  if (!clean) return false;
  return fs.existsSync(path.join(PUB, clean, 'index.html'));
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
    '英文索引里不存在的默认语言路径必须报',
    () => inspect('<search><entry><url>/posts/a/</url><content><![CDATA[短]]></content></entry></search>', 1, '/en/').some((m) => m.includes('前缀不对')),
  ],
  [
    '英文索引回落原稿（存在默认语言页）通过判据',
    () =>
      inspect('<search><entry><url>/posts/a/</url><content><![CDATA[短]]></content></entry></search>', 1, '/en/', {
        fallbackOk: (u) => u === '/posts/a/',
      }).length === 0,
  ],
  [
    '重复 url 必须报',
    () =>
      inspect(
        '<search><entry><url>/posts/a/</url><content><![CDATA[短]]></content></entry><entry><url>/posts/a/</url><content><![CDATA[短]]></content></entry></search>',
        2,
        '/'
      ).some((m) => m.includes('重复')),
  ],
  [
    '默认索引混入英文文章必须报',
    () => inspect('<search><entry><url>/en/posts/a/</url><content><![CDATA[短]]></content></entry></search>', 1, '').some((m) => m.includes('混入其它语言')),
  ],
]);

// 目标：默认语言根索引 + public/<lang>/posts 存在的其它语言索引
const exp = expectedCounts();
const targets = [{ file: FILE, prefix: '', lang: exp.defaultLang, label: 'search.xml' }];
if (fs.existsSync(PUB)) {
  for (const e of fs.readdirSync(PUB, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const postsDir = path.join(PUB, e.name, 'posts');
    if (fs.existsSync(postsDir)) {
      targets.push({
        file: path.join(PUB, e.name, 'search.xml'),
        prefix: `/${e.name}/`,
        lang: e.name,
        label: `${e.name}/search.xml`,
      });
    }
  }
}

const problems = [];
const summary = [];
for (const t of targets) {
  const expected = exp.counts[t.lang];
  if (expected == null) {
    problems.push(`${t.label}: 无法从 _config.yml 推导语言 ${t.lang} 的文章数`);
    continue;
  }
  if (!fs.existsSync(t.file)) {
    problems.push(`${t.label} 不存在（该语言有 ${expected} 篇文章）`);
    continue;
  }
  const xml = fs.readFileSync(t.file, 'utf8');
  const size = Buffer.byteLength(xml);
  const opts = t.prefix ? { fallbackOk: fallbackPageExists } : {};
  const p = inspect(xml, expected, t.prefix, opts).map((m) => `${t.label}: ${m}`);
  if (size >= MAX_SIZE) p.push(`${t.label}: 体积 ${(size / 1024).toFixed(0)}KB ≥ ${MAX_SIZE / 1024}KB（截断钩子没跑？）`);
  problems.push(...p);
  summary.push(`${t.label}(${expected} 条)`);
}

if (problems.length) {
  console.error(`[${GATE}] 失败：\n  - ${problems.join('\n  - ')}`);
  process.exitCode = 1;
} else {
  seal(GATE, true, `search 索引 ${targets.length} 份全部通过：${summary.join('、')}，content 已截断`);
}
