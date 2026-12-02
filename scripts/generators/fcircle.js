/**
 * 友链朋友圈（fcircle）数据生成器
 *
 * 背景：安知鱼主题的 fcircle 页依赖 hexo-circle-of-friends 后端（/all、/randompost）。
 * 官方示例后端 friends.anheyu.com 已不可用（DNS 被劫持到拦截页），自己跑一套
 * Rust + Python + MongoDB 成本过高，所以这里在构建期把友链的 RSS 抓下来，
 * 生成一份与后端 /all 同构的静态 JSON，再由 functions/api/fcircle/[[path]].js
 * 按接口路径分发。
 *
 * 数据源：source/_data/link.yml（站内友链），可用 source/_data/fcircle.yml 追加
 * 非友链的订阅源（字段 name / link / avatar / feed）。
 *
 * 抓取失败不阻塞构建：任何站点异常只记 error，最后用 .fcircle-cache.json 兜底。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const CACHE_TTL = 30 * 60 * 1000;      // 缓存 30 分钟，避免本地反复 generate 重复抓
const FETCH_TIMEOUT = 8000;            // 单站超时
const PER_SITE_POSTS = 4;              // 每站取最近几篇（6 篇会让单一来源霸屏首屏）
const FEED_PATHS = ['atom.xml', 'rss2.xml', 'feed', 'index.xml', 'rss.xml', 'feed.xml', 'atom'];

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(str) {
  if (!str) return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, code) => {
      if (code[0] === '#') {
        const n = code[1] === 'x' || code[1] === 'X'
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return ENTITY[code] !== undefined ? ENTITY[code] : m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]) : '';
}

function attrTag(block, name, attr) {
  const m = block.match(new RegExp(`<${name}\\b[^>]*\\b${attr}\\s*=\\s*["']([^"']+)["'][^>]*>`, 'i'));
  return m ? decode(m[1]) : '';
}

function toDate(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function absolutize(href, base) {
  if (!href) return '';
  try { return new URL(href, base).href; } catch { return href; }
}

// 头像既可能是本站相对路径（/img/links/hexo.png），也可能是外链。
// 站内路径必须原样保留 —— 拼到友链域名上必然 404（踩过：卡片头像全成灰底占位）。
function resolveAsset(src, base) {
  if (!src) return '';
  if (src.startsWith('/') || /^(?:https?:)?\/\//i.test(src) || src.startsWith('data:')) return src;
  return absolutize(src, base);
}

function parseFeed(xml, siteUrl) {
  const isAtom = /<feed[\s>]/i.test(xml);
  const blocks = isAtom
    ? xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || []
    : xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];

  const posts = [];
  for (const b of blocks) {
    const title = tag(b, 'title');
    // Atom 用 <link href="">，RSS 用 <link>文本</link>
    const href = isAtom ? attrTag(b, 'link', 'href') : tag(b, 'link');
    const date = toDate(tag(b, 'published') || tag(b, 'updated') || tag(b, 'pubDate') || tag(b, 'dc:date'));
    const link = absolutize(href, siteUrl);
    if (!title || !link || !/^https?:/i.test(link)) continue;
    posts.push({ title, link, created: date, updated: date });
  }
  return posts;
}

async function tryFetch(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ExiaBlogFcircle/1.0; +https://exia.dpdns.org)',
        Accept: 'application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
      },
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 2000))) return null;
    return text;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function grabSite(site) {
  // 有显式 feed 就只试它，否则按常见路径挨个试
  const candidates = site.feed
    ? [site.feed]
    : FEED_PATHS.map((p) => new URL(p, site.link).href);

  for (const url of candidates) {
    const xml = await tryFetch(url);
    if (!xml) continue;
    const posts = parseFeed(xml, site.link);
    if (posts.length) return posts.slice(0, PER_SITE_POSTS);
  }
  return null;
}

// 头像：显式配置优先；否则从首页 <link rel="icon"> 里捞，再退到 /favicon.ico。
// 目的只是让 fcircle.yml 里不用手填头像（大多数站的 /favicon.ico 是假 200，得校验 content-type）。
function pickHttp(href, base) {
  if (!href) return '';
  try {
    const u = new URL(href, base);
    return /^https?:$/.test(u.protocol) ? u.href : '';
  } catch { return ''; }
}

async function fetchIcon(site) {
  const headers = { 'User-Agent': 'Mozilla/5.0 (compatible; ExiaBlogFcircle/1.0)', Accept: 'text/html,*/*' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(site.link, { signal: ctl.signal, redirect: 'follow', headers });
    if (res.ok) {
      const html = (await res.text()).slice(0, 40000);
      const links = html.match(/<link\b[^>]*>/gi) || [];
      let best = '';
      for (const tag of links) {
        if (!/rel\s*=\s*["']?[^"'>]*icon/i.test(tag)) continue;
        const href = (tag.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
        const cand = pickHttp(href, res.url || site.link);
        if (!cand || /\.svg(\?|$)/i.test(cand)) continue;   // img 标签放 svg 有时不渲染，跳过
        if (/apple-touch|180|192|512/.test(tag + cand)) return cand;
        if (!best) best = cand;
      }
      if (best) return best;
    }
  } catch { /* 忽略，走 favicon 回退 */ } finally {
    clearTimeout(timer);
  }

  const fallback = pickHttp('/favicon.ico', site.link);
  if (!fallback) return '';
  const ctl2 = new AbortController();
  const t2 = setTimeout(() => ctl2.abort(), 6000);
  try {
    const res = await fetch(fallback, { method: 'GET', signal: ctl2.signal, redirect: 'follow', headers });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && /^image\//i.test(ct)) return fallback;
  } catch { /* ignore */ } finally {
    clearTimeout(t2);
  }
  return '';
}

function collectSites(hexo) {
  const data = hexo.locals.get('data') || {};
  const sites = [];
  const seen = new Set();

  const push = (s) => {
    if (!s || !s.link) return;
    let host;
    try { host = new URL(s.link).hostname.replace(/^www\./, ''); } catch { return; }
    if (seen.has(host)) return;
    seen.add(host);
    sites.push(s);
  };

  for (const group of data.link || []) {
    for (const item of (group && group.link_list) || []) push(item);
  }
  for (const extra of data.fcircle || []) push(extra);

  return sites;
}

function emptyPayload(note) {
  return {
    statistical_data: {
      friends_num: 0, active_num: 0, error_num: 0, article_num: 0,
      last_updated_time: '',
    },
    article_data: [],
    _note: note || '',
  };
}

async function buildPayload(hexo) {
  const sites = collectSites(hexo);
  if (!sites.length) return emptyPayload('no friend links configured');

  // 先抓 feed，抓到了才去解析头像 —— 挂掉的站没必要多请求一次
  const results = await Promise.all(sites.map(async (s) => {
    const posts = await grabSite(s);
    if (!posts || !posts.length) return { site: s, posts: null, avatar: '' };
    const avatar = s.avatar ? resolveAsset(s.avatar, s.link) : await fetchIcon(s);
    return { site: s, posts, avatar };
  }));

  const articles = [];
  const friends = [];
  let active = 0;
  let errors = 0;
  for (const { site, posts, avatar } of results) {
    const author = site.name || new URL(site.link).hostname;
    friends.push({ name: author, link: site.link, avatar, error: !posts || !posts.length });
    if (!posts || !posts.length) { errors++; continue; }
    active++;
    for (const p of posts) {
      articles.push({
        title: p.title,
        created: p.created,
        updated: p.updated,
        link: p.link,
        author,
        avatar,
        summary: '',
        floor: 0,
      });
    }
  }

  // 按日期倒序，无日期的排后面
  articles.sort((a, b) => (b.created || '').localeCompare(a.created || ''));
  articles.forEach((a, i) => { a.floor = i + 1; });

  const p = (n) => String(n).padStart(2, '0');
  const now = new Date();
  return {
    statistical_data: {
      friends_num: sites.length,
      active_num: active,
      error_num: errors,
      article_num: articles.length,
      last_updated_time: `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`,
    },
    article_data: articles,
    friend_data: friends,
  };
}

hexo.extend.generator.register('fcircle', async function () {
  const cacheFile = path.join(hexo.base_dir, '.fcircle-cache.json');
  let payload = null;

  try {
    const st = fs.statSync(cacheFile);
    if (Date.now() - st.mtimeMs < CACHE_TTL) {
      payload = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      hexo.log.info('[fcircle] 使用缓存：%d 篇文章', (payload.article_data || []).length);
    }
  } catch { /* 无缓存，正常抓 */ }

  if (!payload) {
    payload = await buildPayload(hexo);
    try {
      fs.writeFileSync(cacheFile, JSON.stringify(payload));
    } catch { /* 只读环境忽略 */ }
    hexo.log.info(
      '[fcircle] 抓取完成：友链 %d / 活跃 %d / 失败 %d / 文章 %d',
      payload.statistical_data.friends_num,
      payload.statistical_data.active_num,
      payload.statistical_data.error_num,
      payload.statistical_data.article_num
    );
  }

  return [{ path: 'api/fcircle-data.json', data: JSON.stringify(payload) }];
});
