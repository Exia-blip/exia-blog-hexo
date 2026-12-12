/**
 * Neon 的 HTTP 查询通道（Pages Functions 里唯一能用的形态）。
 *
 * 为什么不用 `@neondatabase/serverless` 的 `neon()`：
 *   它整包带上 WebSocket / ws 的那条分支，Functions 打包会去解析 node 内置模块。
 *   我们只走 HTTP，一条 POST 就够，没必要引 100KB 依赖。
 *
 * 为什么不用 `pg` / TCP：Workers 运行时没有 net socket，Pages Functions 同理。
 *
 * 协议（Neon serverless HTTP）：
 *   POST https://<连接串里的 host>/sql
 *   headers: Neon-Connection-String: <完整连接串>
 *            Neon-Raw-Text-Output: true   → 所有值按字符串返回，类型不会在 JSON 里被猜错
 *            Neon-Array-Output: true      → rows 是数组数组，配合 fields 自己映射成对象
 *   body: { query, params }
 *
 * Raw-Text 的代价：数字回来是 "0" 不是 0，布尔是 "t"/"f"，时间戳是 ISO 串。
 * 所以这里统一出口都过一遍 mapRow()，在业务层不用再关心。
 */

const DEFAULT_TIMEOUT_MS = 6000;

export function createDb(connectionString, options = {}) {
  if (!connectionString) throw new Error('DATABASE_URL is not configured');

  const parsed = new URL(connectionString);
  const endpoint = `https://${parsed.host}/sql`;
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;

  async function raw(query, params = []) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Neon-Connection-String': connectionString,
        'Neon-Raw-Text-Output': 'true',
        'Neon-Array-Output': 'true',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, params }),
      signal: AbortSignal.timeout(timeout),
    });

    const text = await res.text();
    if (!res.ok) {
      // Neon 的报错体是纯文本，带上状态码一起抛，日志里能直接看出是 SQL 错还是鉴权错
      throw new Error(`neon ${res.status}: ${text.slice(0, 300)}`);
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`neon returned non-JSON: ${text.slice(0, 200)}`);
    }

    const names = (payload.fields || []).map((f) => f.name);
    const rows = payload.rows || [];
    return rows.map((row) => {
      const obj = {};
      for (let i = 0; i < names.length; i++) obj[names[i]] = row[i];
      return obj;
    });
  }

  return {
    raw,
    /** 取多行 */
    all: (query, params) => raw(query, params),
    /** 取第一行，没有就 null */
    async one(query, params) {
      const rows = await raw(query, params);
      return rows[0] ?? null;
    },
    /** 取第一行第一列，没有就 null */
    async value(query, params) {
      const row = await this.one(query, params);
      if (!row) return null;
      return Object.values(row)[0];
    },
  };
}

/** Postgres 的 bigint 走 Raw-Text 回来是字符串；客户端拿它跟数字比会出错 */
export function toInt(value, fallback = 0) {
  if (value === null || value === undefined) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

/** timestamp 回来是 '2026-12-13 01:22:06' 或 ISO 串；统一成毫秒 */
export function toMillis(value) {
  if (!value) return 0;
  // Postgres 的 timestamp（无时区）不带 T/Z，JS 会按本地时区解释。
  // 库里的值来自 Waline 的 now()，落库时就是 UTC 无时区，这里按 UTC 读。
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : 0;
}

/** 't'/'f' → true/false；'1'/'0' → true/false；其它原样 Boolean */
export function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (value === null || value === undefined) return false;
  return value === 't' || value === 'true' || value === '1' || value === 1;
}
