/**
 * 探针数据注入：把 tools/probe-report.mjs 算出的统计值填进文章占位符
 *
 * 为什么不让文章直接写数字：
 *   探针数据每天都在变，而文章是静态的。手写一次等于给未来的自己埋一条
 *   「页面上的表已经三个月没更新」的记录——这正是 revisions.yml 那五条
 *   结论变更的来源。所以表里的每个格都是 token，构建时按当前数据填。
 *
 * 与 overview-stats.js 的关系：
 *   两个脚本用同一个 @@KEY@@ 语法，靠文件名顺序决定先后（overview < probe，
 *   字母序 o < p，所以本脚本后跑）。overview-stats.js 里对 PROBE_ 前缀做了
 *   白名单跳过，否则它会先报一轮「残留未知 token」的假警告。
 *   本脚本只替换 PROBE_ 前缀，其它 token 一律原样保留，互相不越界。
 *
 * 为什么挂在 exit 而不是 after_generate：
 *   同 asset-version.js —— after_generate 触发时路由文件还在异步落盘，
 *   改完会被覆盖。exit 之后 public/ 已定型。
 *
 * 数据缺失与过期：
 *   - probe-stats.json 不存在 → 只 warn，不中断构建（文章照发，token 残留由
 *     verify-overview-stats.js 的全站扫 @@ 兜底报错）
 *   - generated 超过 14 天 → warn「表已过期」，不 fail。数据更新是人的动作，
 *     不该让 CI 因为「今天没人跑脚本」变红。
 */
const fs = require('fs');
const path = require('path');

const STALE_DAYS = 14;
const TOKEN_RE = /@@(PROBE_[A-Z0-9_]+)@@/g;

function walk(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    // .xml 必须一起扫：atom.xml 有 content:encoded 全文，search.xml 有全部
    // 文章的原始正文，token 会原样躺在里面。只扫 .html 会让订阅者和站内搜索
    // 直接看到 @@PROBE_WINDOW_START@@ 这种字符串。
    else if (e.name.endsWith('.html') || e.name.endsWith('.xml')) out.push(full);
  }
  return out;
}

function inject() {
  const dataPath = path.join(hexo.base_dir, 'source', '_data', 'probe-stats.json');

  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  } catch (e) {
    hexo.log.warn(`[probe-stats] 读不到 source/_data/probe-stats.json（${e.message}）`);
    hexo.log.warn('[probe-stats] 先跑 node tools/probe-report.mjs 生成统计');
    return;
  }

  const tokens = payload.tokens || {};
  if (!Object.keys(tokens).length) {
    hexo.log.warn('[probe-stats] probe-stats.json 里没有 tokens，跳过注入');
    return;
  }

  // 过期检查：只告警。表过期不等于构建失败，但要在日志里显眼
  const ageDays = (Date.now() - Date.parse(payload.generated)) / 86400000;
  if (Number.isFinite(ageDays) && ageDays > STALE_DAYS) {
    hexo.log.warn(
      `[probe-stats] 统计已过期 ${Math.round(ageDays)} 天（阈值 ${STALE_DAYS}），` +
        '文章里的表停留在旧数据上，重跑 node tools/probe-report.mjs'
    );
  }

  let hits = 0;
  let unknown = new Set();
  const touched = [];

  for (const file of walk(hexo.public_dir)) {
    let before;
    try {
      before = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (!before.includes('@@PROBE_')) continue;

    let local = 0;
    const after = before.replace(TOKEN_RE, (whole, key) => {
      if (!(key in tokens)) {
        unknown.add(key);
        return whole;
      }
      local++;
      return String(tokens[key]);
    });

    if (!local) continue;
    fs.writeFileSync(file, after);
    hits += local;
    touched.push(`${path.relative(hexo.public_dir, file).replace(/\\/g, '/')}×${local}`);
  }

  if (!hits) {
    hexo.log.warn('[probe-stats] 一处 PROBE token 都没替换，检查文章里的占位符拼写');
    return;
  }

  hexo.log.info(`[probe-stats] 注入 ${hits} 处，涉及 ${touched.length} 个页面：${touched.join(' ')}`);
  hexo.log.info(
    `[probe-stats] 口径：${payload.rows_total} 行 / 无来源 ${payload.rows_unattributed} 行 / ` +
      `数据截至 ${String(payload.generated).slice(0, 10)}`
  );

  if (unknown.size) {
    hexo.log.warn(`[probe-stats] 残留未知 PROBE token：${[...unknown].join(' ')}`);
  }
}

// 同 overview-stats.js：nextTick 保证在所有同步 exit 监听器之后执行
hexo.on('exit', () => process.nextTick(inject));
