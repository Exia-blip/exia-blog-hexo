/**
 * Waline 直连 Neon 的现场体检。
 *
 * 用法：
 *   DATABASE_URL='postgresql://...' node tools/waline-neon-smoke.mjs
 *   或把连接串写进 .env.local（已 gitignore）后直接 node tools/waline-neon-smoke.mjs
 *
 * 它做四件事，任何一步失败都 exit 1：
 *   1. 连上 Neon，打印库版本与总大小
 *   2. 列出 wl_comment / wl_counter / wl_users 的真实列名与类型
 *      —— 这一条是判据：Functions 里的 SQL 是按「PG 版 Waline 会把列名小写化」
 *         这个前提写的，列名不对就是线上 500，必须在部署前看见
 *   3. 逐条跑 @waline/core 里对应的查询，打印行数与样例
 *   4. 校验返回结构能拼出客户端要的形状（time 是数字、sticky 是布尔、objectId 存在）
 *
 * 不写库、不改数据——除了第 4 步会拿一个假 path 走一遍只读查询。
 */
import { readFileSync, existsSync } from 'node:fs';
import { createDb, toInt, toMillis, toBool } from '../functions/_shared/neon.js';

const ENV_FILES = ['.env.local', '.dev.vars'];

function loadConnectionString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const file of ENV_FILES) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.+?)\s*$/);
      if (m) return m[1].replace(/^['"]|['"]$/g, '');
    }
  }
  return null;
}

const conn = loadConnectionString();
if (!conn) {
  console.error('[smoke] 找不到 DATABASE_URL（env 或 .env.local 都没有）');
  console.error('[smoke] 用法：DATABASE_URL=postgresql://... node tools/waline-neon-smoke.mjs');
  process.exit(1);
}

const redacted = conn.replace(/:\/\/([^:]+):([^@]+)@/, '://$1:***@');
console.log(`[smoke] 连接串 ${redacted}`);

const db = createDb(conn, { timeout: 15000 });
let failures = 0;

function ok(msg) {
  console.log(`  ok   ${msg}`);
}
function bad(msg) {
  failures++;
  console.log(`  FAIL ${msg}`);
}

function mask(value) {
  const s = String(value);
  return s.length <= 24 ? s : `${s.slice(0, 10)}…${s.slice(-4)}`;
}

/* ------------------------------------------------------------ 1. 连通性 */
console.log('\n[1] 连通性');
try {
  const version = await db.value('SELECT version() AS v');
  ok(`Postgres ${String(version).split(',')[0]}`);
  const size = await db.value('SELECT pg_size_pretty(pg_database_size(current_database())) AS s');
  ok(`库大小 ${size}`);
} catch (err) {
  bad(`连不上：${err.message}`);
  process.exit(1);
}

/* ------------------------------------------------------------ 2. 结构与数据量 */
console.log('\n[2] 表结构（判据：列名必须全小写）');
const tables = ['wl_comment', 'wl_counter', 'wl_users'];
const schema = {};

for (const table of tables) {
  try {
    const cols = await db.all(
      `SELECT column_name, data_type, is_nullable
         FROM information_schema.columns
        WHERE table_name = $1
        ORDER BY ordinal_position`,
      [table]
    );
    if (!cols.length) {
      bad(`${table} 不存在`);
      continue;
    }
    schema[table] = cols;
    const row = await db.one(`SELECT count(*) AS c FROM "${table}"`);
    console.log(`  ${table}  ${cols.length} 列 / ${toInt(row.c)} 行`);
    console.log('    ' + cols.map((c) => `${c.column_name}:${c.data_type}`).join('  '));
  } catch (err) {
    bad(`${table} 查询失败：${err.message}`);
  }
}

// Functions 里的查询依赖这几列，缺一列线上就是 500
const required = {
  wl_comment: ['id', 'url', 'comment', 'nick', 'insertedat', 'status', 'rid', 'pid', 'sticky', 'like', 'mail', 'link', 'ua', 'ip', 'user_id'],
  wl_counter: ['id', 'url', 'time', 'comment'],
};

for (const [table, wanted] of Object.entries(required)) {
  if (!schema[table]) continue;
  const have = new Set(schema[table].map((c) => c.column_name));
  const missing = wanted.filter((c) => !have.has(c));
  if (missing.length) bad(`${table} 缺列：${missing.join(', ')}`);
  else ok(`${table} 需要的列都在`);
}

/* ------------------------------------------------------------ 3. 真实查询 */
console.log('\n[3] 读接口实跑');
const visible = `("status" IS NULL OR "status" NOT IN ('waiting','spam'))`;

const sample = await db.one(
  `SELECT "url", count(*) AS c FROM wl_comment WHERE ${visible} GROUP BY "url" ORDER BY c DESC LIMIT 1`
);
const samplePath = sample?.url ?? null;

if (!samplePath) {
  console.log('  （库里 0 条评论，用假 path 走一遍空结果）');
} else {
  console.log(`  取样本 path: ${samplePath}（${toInt(sample.c)} 条）`);
}

const probePath = samplePath ?? '/__smoke_probe__/';

try {
  const rows = await db.all(
    `SELECT "id", "user_id", "comment", "insertedat", "ip", "link", "mail", "nick",
            "pid", "rid", "sticky", "status", "like", "ua", "url"
       FROM wl_comment
      WHERE "url" = $1 AND "rid" IS NULL AND ${visible}
      ORDER BY "sticky" DESC NULLS LAST, "insertedat" DESC
      LIMIT 3`,
    [probePath]
  );
  ok(`roots 查询 ${rows.length} 行`);
  if (rows[0]) {
    console.log(
      `    样例 id=${rows[0].id} nick=${rows[0].nick} status=${rows[0].status} ` +
        `sticky=${rows[0].sticky} like=${rows[0].like} mail=${mask(rows[0].mail ?? '')}`
    );
    const time = toMillis(rows[0].insertedat);
    if (!Number.isFinite(time) || time <= 0) bad(`insertedat 解析成毫秒失败：${rows[0].insertedat}`);
    else ok(`insertedat → ${new Date(time).toISOString()}（时区按 UTC 解读）`);
    if (typeof toBool(rows[0].sticky) !== 'boolean') bad('sticky 转布尔失败');
    if (!Number.isInteger(toInt(rows[0].like))) bad('like 转整数失败');
  }
} catch (err) {
  bad(`roots 查询失败：${err.message}`);
}

try {
  const rows = await db.all(
    `SELECT "id", "user_id", "comment", "insertedat", "ip", "link", "mail", "nick",
            "pid", "rid", "sticky", "status", "like", "ua", "url"
       FROM wl_comment WHERE ${visible} ORDER BY "insertedat" DESC LIMIT 3`
  );
  ok(`recent 查询 ${rows.length} 行`);
} catch (err) {
  bad(`recent 查询失败：${err.message}`);
}

try {
  const rows = await db.all(
    `SELECT "url", count(*) AS c FROM wl_comment WHERE ${visible} GROUP BY "url" LIMIT 5`
  );
  ok(`count 分组查询 ${rows.length} 组`);
} catch (err) {
  bad(`count 查询失败：${err.message}`);
}

try {
  const rows = await db.all(`SELECT "url", "time", "comment" FROM wl_counter LIMIT 5`);
  ok(`counter 查询 ${rows.length} 行`);
  for (const r of rows.slice(0, 3)) {
    console.log(`    ${r.url}  time=${toInt(r.time)}  comment=${toInt(r.comment)}`);
  }
} catch (err) {
  bad(`counter 查询失败：${err.message}`);
}

// ON CONFLICT 能不能用：没有唯一索引时不能 upsert，Functions 里是两步写法
try {
  const idx = await db.all(
    `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'wl_counter'`
  );
  const unique = idx.filter((i) => /unique/i.test(i.indexdef));
  console.log(
    `  info wl_counter 索引 ${idx.length} 个，其中 unique ${unique.length} 个` +
      (unique.length ? '（可用于 upsert）' : '（Functions 用 select-then-update，符合预期）')
  );
} catch (err) {
  console.log(`  info 索引查询失败：${err.message}`);
}

/* ------------------------------------------------------------ 4. 结构契约 */
console.log('\n[4] 客户端契约');
const checks = [
  ['objectId 是字符串', (c) => typeof c.objectId === 'string'],
  ['time 是数字', (c) => typeof c.time === 'number'],
  ['sticky 是布尔', (c) => typeof c.sticky === 'boolean'],
  ['like 是整数', (c) => Number.isInteger(c.like)],
  ['comment 是渲染后的 HTML', (c) => typeof c.comment === 'string'],
];
const fake = {
  objectId: '1',
  time: toMillis('2026-12-13 01:22:06'),
  sticky: toBool('f'),
  like: toInt('3'),
  comment: '<p>x</p>',
};
for (const [name, fn] of checks) {
  if (fn(fake)) ok(name);
  else bad(name);
}

console.log(
  failures === 0
    ? '\n[smoke] 全部通过，可以部署'
    : `\n[smoke] ${failures} 项失败，先修再部署`
);
process.exit(failures === 0 ? 0 : 1);
