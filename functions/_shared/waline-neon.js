/**
 * Waline 的读接口在 Pages Functions 里直连 Neon。
 *
 * 切分原则：**只接管读**。
 *   - 读（评论列表 / 评论数 / 最新评论 / 阅读量读取）→ 本地直连 Neon，一次 HTTPS 到 sin1，50–150ms
 *   - 写（发表 / 编辑 / 删除 / 登录 / 上传）→ 仍回落到 Vercel 那份 Waline 服务端
 *
 * 为什么不把写也搬过来：
 *   写要用的东西全在 Waline 里——Bearer token 校验、user 表关联、审核与 spam 判定、
 *   邮件通知、Akismet。重写这些是把「一个能在 1.5s 内出结果的慢接口」换成
 *   「一个可能悄悄丢评论或绕过审核的自制后端」，不划算。写是低频动作，
 *   用户点一次「提交」等 2 秒可以接受；读是每次打开文章都发生，必须快。
 *
 * 返回结构严格对齐 @waline/core 1.43.9 的 formatComment / counter handler，
 * 判据来自包内源码（node_modules/@waline/core/dist）与线上真实响应基线，不是猜的：
 *   GET  comment?path=&page=&pageSize=&sortBy=  → {page,totalPages,pageSize,count,data[]}
 *   GET  comment?type=count&url=a,b             → [n,n]
 *   GET  comment?type=recent&count=n            → [comment]
 *   GET  article?path=a,b&type=time,comment     → [{time,comment}]
 *   POST article {path,type,action}             → [{time:n}]
 */

import MarkdownIt from 'markdown-it';
import { createDb, toInt, toMillis, toBool } from './neon.js';

const APPROVED = ["waiting", "spam"];

// 与 Waline 服务端一致：不解析内联 HTML（比它默认更严），自动识别裸链接
const md = new MarkdownIt({ html: false, linkify: true, breaks: false });

const LIST_FIELDS = `"id", "user_id", "comment", "insertedat", "ip", "link", "mail",
  "nick", "pid", "rid", "sticky", "status", "like", "ua", "url"`;

function str(value) {
  return value === null || value === undefined ? undefined : String(value);
}

/** 与 Waline 的默认头像策略对齐：邮箱小写去掉首尾空格后取 md5 */
function avatarOf(mail) {
  if (!mail) return undefined;
  const hash = md5(String(mail).trim().toLowerCase());
  return `https://cravatar.cn/avatar/${hash}?d=mp&s=64`;
}

function formatComment(row, { admin = false, parent } = {}) {
  const out = {
    objectId: str(row.id),
    nick: row.nick,
    comment: md.render(String(row.comment ?? '')),
    // 客户端用 time 排序/显示，不是 insertedAt
    time: toMillis(row.insertedat),
    status: row.status,
    like: toInt(row.like),
    url: row.url,
    sticky: toBool(row.sticky),
    ua: row.ua ?? '',
    user_id: str(row.user_id),
    pid: str(row.pid),
    rid: str(row.rid),
    avatar: avatarOf(row.mail),
    link: row.link ?? undefined,
  };

  if (admin) {
    out.mail = row.mail ?? undefined;
    out.ip = row.ip ?? undefined;
  }

  if (parent) {
    out.reply_user = {
      nick: parent.nick,
      link: parent.link ?? undefined,
      avatar: parent.avatar,
    };
  }

  return out;
}

/** 只保留 JSON 里真的该出现的键：undefined 会被 JSON.stringify 丢掉，不影响；null 得留着 */
function compact(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function sortClause(sortBy) {
  switch (sortBy) {
    case 'insertedAt_asc':
      return `"sticky" DESC NULLS LAST, "insertedat" ASC`;
    case 'like_desc':
      return `"sticky" DESC NULLS LAST, "like" DESC NULLS LAST, "insertedat" DESC`;
    case 'insertedAt_desc':
    default:
      return `"sticky" DESC NULLS LAST, "insertedat" DESC`;
  }
}

function positiveInt(value, fallback, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return max ? Math.min(n, max) : n;
}

export function createWalineReader(env) {
  const db = createDb(env.DATABASE_URL);

  return {
    async listComments(search) {
      const path = search.get('path');
      if (!path) return { errno: 1, errmsg: 'path is required' };

      const page = positiveInt(search.get('page'), 1);
      const pageSize = positiveInt(search.get('pageSize'), 10, 100);
      const sortBy = search.get('sortBy') || 'insertedAt_desc';
      if (!['insertedAt_desc', 'insertedAt_asc', 'like_desc'].includes(sortBy)) {
        return { errno: 1, errmsg: `sortBy is invalid: ${sortBy}` };
      }

      const visible = `("status" IS NULL OR "status" NOT IN ('waiting','spam'))`;

      const [totalRow, roots, rootCountRow] = await Promise.all([
        db.one(`SELECT count(*) AS c FROM wl_comment WHERE "url" = $1 AND ${visible}`, [path]),
        db.all(
          `SELECT ${LIST_FIELDS} FROM wl_comment
             WHERE "url" = $1 AND "rid" IS NULL AND ${visible}
             ORDER BY ${sortClause(sortBy)}
             LIMIT $2 OFFSET $3`,
          [path, pageSize, Math.max((page - 1) * pageSize, 0)]
        ),
        db.one(
          `SELECT count(*) AS c FROM wl_comment
             WHERE "url" = $1 AND "rid" IS NULL AND ${visible}`,
          [path]
        ),
      ]);

      const ids = roots.map((r) => r.id);
      const children = ids.length
        ? await db.all(
            `SELECT ${LIST_FIELDS} FROM wl_comment
               WHERE "rid" = ANY($1::bigint[]) AND ${visible}
               ORDER BY "insertedat" ASC`,
            [ids]
          )
        : [];

      const rootItems = roots.map((r) => formatComment(r));
      const childItems = children.map((c) => formatComment(c));

      const byId = new Map();
      for (const item of rootItems) byId.set(item.objectId, item);
      for (const item of childItems) byId.set(item.objectId, item);

      // 父子关系：child.pid 指向被回复的那条，可能在同一批 children 里
      for (const item of childItems) {
        const parent = item.pid ? byId.get(item.pid) : undefined;
        if (parent) {
          item.reply_user = { nick: parent.nick, link: parent.link, avatar: parent.avatar };
        }
      }

      for (const root of rootItems) {
        root.children = childItems.filter((c) => c.rid === root.objectId).map(compact);
      }

      const total = toInt(totalRow?.c);
      const rootCount = toInt(rootCountRow?.c);

      return {
        errno: 0,
        errmsg: '',
        data: {
          page,
          totalPages: Math.ceil(rootCount / pageSize),
          pageSize,
          count: total,
          data: rootItems.map(compact),
        },
      };
    },

    async countComments(search) {
      const urls = (search.get('url') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const visible = `("status" IS NULL OR "status" NOT IN ('waiting','spam'))`;

      if (!urls.length) {
        const row = await db.one(`SELECT count(*) AS c FROM wl_comment WHERE ${visible}`);
        return { errno: 0, errmsg: '', data: [toInt(row?.c)] };
      }

      const rows = await db.all(
        `SELECT "url", count(*) AS c FROM wl_comment
           WHERE "url" = ANY($1::text[]) AND ${visible}
           GROUP BY "url"`,
        [urls]
      );
      const map = new Map(rows.map((r) => [r.url, toInt(r.c)]));
      return { errno: 0, errmsg: '', data: urls.map((u) => map.get(u) ?? 0) };
    },

    async recentComments(search) {
      const count = positiveInt(search.get('count'), 10, 50);
      const visible = `("status" IS NULL OR "status" NOT IN ('waiting','spam'))`;
      const rows = await db.all(
        `SELECT ${LIST_FIELDS} FROM wl_comment
           WHERE ${visible}
           ORDER BY "insertedat" DESC
           LIMIT $1`,
        [count]
      );
      return { errno: 0, errmsg: '', data: rows.map((r) => compact(formatComment(r))) };
    },

    async getCounter(search) {
      const paths = (search.get('path') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const types = (search.get('type') || 'time')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (!types.length) types.push('time');
      if (!paths.length) return { errno: 0, errmsg: '', data: [] };

      const allowed = new Set(['time', 'comment']);
      for (const t of types) {
        if (!allowed.has(t)) return { errno: 1, errmsg: `type is invalid: ${t}` };
      }

      const rows = await db.all(
        `SELECT "url", "time", "comment" FROM wl_counter WHERE "url" = ANY($1::text[])`,
        [paths]
      );
      const byUrl = new Map(rows.map((r) => [r.url, r]));

      const data = paths.map((p) => {
        const row = byUrl.get(p);
        const values = {};
        for (const t of types) values[t] = toInt(row?.[t]);
        return values;
      });

      return { errno: 0, errmsg: '', data };
    },

    async incCounter(payload) {
      const path = payload?.path;
      const type = payload?.type || 'time';
      const action = payload?.action || 'inc';
      if (!path) return { errno: 1, errmsg: 'path is required' };
      if (!['time', 'comment'].includes(type)) return { errno: 1, errmsg: `type is invalid: ${type}` };
      if (!['inc', 'desc'].includes(action)) return { errno: 1, errmsg: `action is invalid: ${action}` };

      const existing = await db.one(
        `SELECT "id", "${type}" AS v FROM wl_counter WHERE "url" = $1 ORDER BY "id" LIMIT 1`,
        [path]
      );

      const delta = action === 'desc' ? -1 : 1;

      if (!existing) {
        if (delta < 0) return { errno: 0, errmsg: '', data: [{ [type]: 0 }] };
        const inserted = await db.one(
          `INSERT INTO wl_counter ("url", "${type}", "createdat", "updatedat")
             VALUES ($1, 1, now(), now())
             RETURNING "id", "${type}" AS v`,
          [path]
        );
        return { errno: 0, errmsg: '', data: [{ [type]: toInt(inserted?.v) }] };
      }

      const updated = await db.one(
        `UPDATE wl_counter
            SET "${type}" = GREATEST(COALESCE("${type}", 0) + $2, 0), "updatedat" = now()
          WHERE "id" = $1
          RETURNING "${type}" AS v`,
        [existing.id, delta]
      );

      return { errno: 0, errmsg: '', data: [{ [type]: toInt(updated?.v) }] };
    },
  };
}

/* ---------------------------------------------------------------- md5
 * WebCrypto 不支持 MD5，头像又要 md5(mail)。这里是一个最小实现，
 * 只用于拼头像 URL，不参与任何安全判断。
 * 导出只为让 tools/waline-neon-smoke.mjs 能对已知向量做一次校验。
 */
export function md5(input) {
  const bytes = new TextEncoder().encode(String(input));
  const len = bytes.length;
  const bitLen = len * 8;
  const withPad = new Uint8Array((((len + 8) >> 6) + 1) << 6);
  withPad.set(bytes);
  withPad[len] = 0x80;
  const view = new DataView(withPad.buffer);
  view.setUint32(withPad.length - 8, bitLen >>> 0, true);
  view.setUint32(withPad.length - 4, Math.floor(bitLen / 0x100000000), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9,
    14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15,
    21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000);

  const m = new Uint32Array(16);
  for (let offset = 0; offset < withPad.length; offset += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(offset + i * 4, true);

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F;
      let g;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const tmp = D;
      D = C;
      C = B;
      const sum = (A + F + K[i] + m[g]) >>> 0;
      B = (B + ((sum << S[i]) | (sum >>> (32 - S[i])))) >>> 0;
      A = tmp;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const hex = (n) =>
    [0, 8, 16, 24].map((s) => ((n >>> s) & 0xff).toString(16).padStart(2, '0')).join('');
  return hex(a0) + hex(b0) + hex(c0) + hex(d0);
}
