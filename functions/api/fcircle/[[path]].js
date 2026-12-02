/**
 * 朋友圈后端接口（兼容 hexo-circle-of-friends）
 *
 * 前端用的是安知鱼主题那张 Vue 页面，它请求的是后端 API：
 *   GET /all?rule=created|updated&start=&end=
 *   GET /randompost
 *   GET /post?num=&link=
 *   GET /friend
 *   GET /version
 *
 * 官方演示后端 friends.anheyu.com 已不可用（DNS 解析到拦截页），
 * 而现成的 Rust + Python + MongoDB 后端对一台博客太重。
 * 所以：数据由 scripts/generators/fcircle.js 在构建期抓 RSS 生成静态 JSON，
 * 这里只做「静态 JSON → 接口形状」的分发，零数据库、零定时任务。
 *
 * 数据文件：/api/fcircle-data.json（由 Hexo generator 产出）
 */
const DATA_PATH = '/api/fcircle-data.json';

// 浏览器端 max-age=0：构建结果一更新，刷新就能拿到，不用等 5 分钟缓存过期
// （之前 max-age=300 时改完数据刷新还是旧的，很容易被当成「没修好」）。
// 边缘仍然缓存 300s 扛流量，回源几乎不发生。
function json(body, status = 200, maxAge = 300) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status === 200 && maxAge > 0 ? `public, max-age=0, s-maxage=${maxAge}` : 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    },
  });
}

async function loadData(context, origin) {
  const assets = context.env && context.env.ASSETS;
  if (!assets) return null;
  try {
    const res = await assets.fetch(new URL(DATA_PATH, origin).href);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function slice(list, start, end) {
  const s = Math.max(0, parseInt(start, 10) || 0);
  const e = end === null || end === undefined || end === '' ? -1 : parseInt(end, 10);
  if (Number.isNaN(e) || e < 0) return list.slice(s);
  return list.slice(s, e + 1);
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      },
    });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ message: 'method not allowed' }, 405, 0);
  }

  const url = new URL(request.url);
  const action = url.pathname.replace(/^\/api\/fcircle\/?/, '').replace(/\/$/, '') || 'all';
  const q = url.searchParams;
  const origin = url.origin;

  // 数据缺失时宁可给空结构，也不要让前端白屏报错
  const data = (await loadData(context, origin)) || {
    statistical_data: { friends_num: 0, active_num: 0, error_num: 0, article_num: 0, last_updated_time: '' },
    article_data: [],
    friend_data: [],
  };

  const articles = Array.isArray(data.article_data) ? data.article_data.slice() : [];

  switch (action) {
    case 'all': {
      const rule = q.get('rule') === 'updated' ? 'updated' : 'created';
      articles.sort((a, b) => String(b[rule] || b.created || '').localeCompare(String(a[rule] || a.created || '')));
      const page = slice(articles, q.get('start'), q.get('end'));
      return json({
        statistical_data: { ...data.statistical_data, article_num: articles.length },
        article_data: page,
      });
    }

    case 'randompost': {
      if (!articles.length) return json({ message: 'not found' }, 200);
      const one = articles[Math.floor(Math.random() * articles.length)];
      return json({
        title: one.title,
        created: one.created,
        updated: one.updated || one.created,
        link: one.link,
        author: one.author,
        avatar: one.avatar,
        rule: 'feed',
        createdAt: data.statistical_data.last_updated_time || '',
      }, 200, 0);
    }

    case 'post': {
      const link = q.get('link') || '';
      const num = parseInt(q.get('num'), 10);
      const list = link
        ? articles.filter((a) => a.link && a.link.startsWith(link.replace(/\/$/, '')))
        : articles;
      if (!list.length) return json({ message: 'not found' }, 200);
      const hit = list[0];
      return json({
        statistical_data: {
          name: hit.author,
          link: link || (hit.link ? new URL(hit.link).origin : ''),
          avatar: hit.avatar,
          article_num: list.length,
        },
        article_data: Number.isFinite(num) && num > 0 ? list.slice(0, num) : list,
      });
    }

    case 'friend': {
      return json(Array.isArray(data.friend_data) ? data.friend_data : []);
    }

    case 'version': {
      return json({ version: 'static-1.0' }, 200, 3600);
    }

    default:
      return json({ message: `unknown action: ${action}` }, 404, 0);
  }
}
