/**
 * 举报后端：独立存储 + 撤回 + 后台列表。
 *
 * 三条路由：
 *   POST /api/reports          提交举报 -> {id, token, mode}
 *   POST /api/reports/withdraw 撤回举报 {id, token}
 *   GET  /api/reports?key=...  举报列表（后台页用）
 *
 * 存储优先级：
 *   1. REPORTS_KV 绑定存在 -> 写 KV，提交即入库，不经过评论审核队列；
 *      撤回直接删 KV key，带 token 校验，别人撤不掉。
 *   2. 未绑定 KV -> 降级写 Waline 的 /feedback/ path（老行为），
 *      保证功能在 KV 落地前也能用；此模式不支持撤回。
 *
 * 为什么降级而不是直接 500：KV namespace 需要一次性控制台/API 创建，
 * 部署代码与建资源是两步。降级让两步之间不出现功能空窗。
 */
const WALINE = '/api/waline/api/comment';
const FALLBACK_PATH = '/feedback/';
const ADMIN_KEY = 'rpt_189caf515b55c5b26e4f947f0f5916f042d7a93336e268f4';
const PREFIX = 'report:';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

function newId() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

async function readBody(req) {
  try { return await req.json(); } catch { return {}; }
}

/** 写 Waline 作为降级通道，返回 objectId 供列表读取 */
async function writeWaline(record, request) {
  const origin = new URL(request.url).origin;
  const res = await fetch(origin + WALINE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      comment: [
        '【评论举报】',
        '文章：' + (record.url || ''),
        '类型：' + (record.target === 'article' ? '整篇文章' : '单条评论'),
        '对象：' + (record.targetText || ''),
        '原因：' + (record.reason || ''),
        '补充说明：' + (record.detail || '（无）'),
        '举报编号：' + record.id
      ].join('\n'),
      nick: '举报反馈',
      mail: 'report@exia.dpdns.org',
      link: '',
      path: FALLBACK_PATH
    })
  });
  const data = await res.json();
  return data && data.data && data.data.objectId ? data.data.objectId : null;
}

/** 从 Waline 拉降级通道的举报（只取我们写的那批） */
async function listWaline(request) {
  const origin = new URL(request.url).origin;
  const res = await fetch(origin + WALINE + '?path=' + encodeURIComponent(FALLBACK_PATH) + '&pageSize=100');
  const data = await res.json();
  const rows = data && data.data && Array.isArray(data.data.data) ? data.data.data : [];
  return rows
    .filter((c) => /【评论举报】/.test(c.comment || ''))
    .map((c) => ({
      id: (String(c.comment).match(/举报编号：([0-9a-f-]{8,})/) || [])[1] || c.objectId,
      time: c.time,
      url: (String(c.comment).match(/文章：(https?:\/\/\S+)/) || [])[1] || '',
      reason: (String(c.comment).match(/原因：(.+)/) || [])[1] || '',
      detail: (String(c.comment).match(/补充说明：(.+)/) || [])[1] || '',
      mode: 'waline',
      status: 'open'
    }));
}

async function submit(ctx) {
  const body = await readBody(ctx.request);
  if (!body || !body.reason) return json({ errno: 1, errmsg: '缺少举报原因' }, 400);

  const id = newId();
  const token = newId();
  const record = {
    id,
    token,
    target: body.target === 'article' ? 'article' : 'comment',
    targetText: String(body.targetText || '').slice(0, 300),
    url: String(body.url || '').slice(0, 500),
    reason: String(body.reason).slice(0, 50),
    detail: String(body.detail || '').slice(0, 500),
    time: new Date().toISOString(),
    status: 'open'
  };

  const kv = ctx.env && ctx.env.REPORTS_KV;
  if (kv) {
    await kv.put(PREFIX + id, JSON.stringify(record));
    return json({ errno: 0, id, token, mode: 'kv' });
  }

  // 降级：KV 未绑定时仍写 Waline，不带 token（此模式不可撤回）
  const objectId = await writeWaline(record, ctx.request);
  return json({ errno: 0, id, token: null, mode: 'waline', objectId });
}

async function withdraw(ctx) {
  const body = await readBody(ctx.request);
  const id = String((body && body.id) || '');
  const token = String((body && body.token) || '');
  if (!id || !token) return json({ errno: 1, errmsg: '缺少编号或撤回凭证' }, 400);

  const kv = ctx.env && ctx.env.REPORTS_KV;
  if (!kv) {
    return json({ errno: 1, errmsg: '当前举报通道不支持撤回（独立存储未启用）' }, 501);
  }
  const key = PREFIX + id;
  const raw = await kv.get(key);
  if (!raw) return json({ errno: 1, errmsg: '举报不存在或已撤回' }, 404);
  let record;
  try { record = JSON.parse(raw); } catch { return json({ errno: 1, errmsg: '举报记录损坏' }, 500); }
  if (record.token !== token) return json({ errno: 1, errmsg: '撤回凭证不匹配' }, 403);

  await kv.delete(key);
  return json({ errno: 0, id });
}

async function list(ctx) {
  const url = new URL(ctx.request.url);
  if (url.searchParams.get('key') !== ADMIN_KEY) {
    return json({ errno: 1, errmsg: '无权查看' }, 401);
  }
  const kv = ctx.env && ctx.env.REPORTS_KV;
  let rows = [];
  if (kv) {
    const listed = await kv.list({ prefix: PREFIX });
    const keys = (listed && listed.keys) || [];
    rows = await Promise.all(keys.map(async (k) => {
      const raw = await kv.get(k.name);
      try { return JSON.parse(raw); } catch { return null; }
    }));
    rows = rows.filter(Boolean).map((r) => ({ ...r, token: undefined, mode: 'kv' }));
  } else {
    rows = await listWaline(ctx.request);
  }
  rows.sort((a, b) => String(b.time).localeCompare(String(a.time)));
  return json({ errno: 0, count: rows.length, data: rows });
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'OPTIONS') return json({ errno: 0 });

  const url = new URL(request.url);
  const rest = url.pathname.replace(/^\/api\/reports/, '') || '/';

  if (rest === '/' && request.method === 'POST') return submit(context);
  if (rest === '/withdraw' && request.method === 'POST') return withdraw(context);
  if (rest === '/list' && request.method === 'GET') return list(context);
  return json({ errno: 1, errmsg: 'Not found' }, 404);
}
