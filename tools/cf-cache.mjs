#!/usr/bin/env node
/**
 * Cloudflare zone 缓存的处置工具（本机手动跑；CI 的 cache-purge.yml 调 check / purge）。
 *
 * 用途：解决「文件已从部署里删掉，但 zone 层那份 immutable 副本还在发 200」。
 *
 * 三个子命令：
 *   check            列 token 权限、zone id、现有 Cache Rules，确认能用再动手
 *   purge <url...>   按 URL 精确清（最快、最直接；需要 Cache Purge 权限）
 *   rule             幂等地加一条「/js/pug.js 绕过缓存」的 Cache Rule
 *
 * 凭据（只从环境变量读，不落盘）：
 *   CF_API_TOKEN   必填。Zone:Cache Purge（purge 用）或 Zone:Cache Rules:Edit（rule 用）
 *   CF_ZONE_NAME   可选，默认 hexnote.cv
 *   CF_ZONE_ID     可选，给了就不查 zone
 *
 * 例：
 *   CF_API_TOKEN=xxx node tools/cf-cache.mjs check
 *   CF_API_TOKEN=xxx node tools/cf-cache.mjs purge https://hexnote.cv/js/pug.js
 *   CF_API_TOKEN=xxx node tools/cf-cache.mjs rule
 */
const API = 'https://api.cloudflare.com/client/v4';
const TOKEN = process.env.CF_API_TOKEN;
const ZONE_NAME = process.env.CF_ZONE_NAME || 'hexnote.cv';

if (!TOKEN) {
  console.error('缺少 CF_API_TOKEN 环境变量。');
  process.exit(2);
}

const PHASE = 'http_request_cache_settings';
const ENTRYPOINT = `${API}/zones/%s/rulesets/phases/${PHASE}/entrypoint`;

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const errs = (json.errors || []).map((e) => `${e.code} ${e.message}`).join('; ') || `HTTP ${res.status}`;
    const e = new Error(`${method} ${url} -> ${errs}`);
    e.body = json;
    throw e;
  }
  return json.result;
}

async function zoneId() {
  if (process.env.CF_ZONE_ID) return process.env.CF_ZONE_ID;
  const list = await call('GET', `${API}/zones?name=${encodeURIComponent(ZONE_NAME)}`);
  if (!list.length) throw new Error(`token 看不到 zone ${ZONE_NAME}（权限不足或 zone 不属于此账号）`);
  return list[0].id;
}

async function getRuleset(zid) {
  const url = ENTRYPOINT.replace('%s', zid);
  try {
    return await call('GET', url);
  } catch (e) {
    // 还没有任何 Cache Rule 时这里返回 404 / 找不到 ruleset，属于正常状态
    if (/10000|not found|404/i.test(e.message)) return null;
    throw e;
  }
}

async function check() {
  try {
    const v = await call('GET', `${API}/user/tokens/verify`);
    console.log('token:', v.status);
  } catch (e) {
    console.log('token verify 失败（可能不是 user token，跳过）:', e.message);
  }

  const zid = await zoneId();
  console.log('zone id:', zid);

  const rs = await getRuleset(zid);
  console.log('现有 cache rules:', rs ? rs.rules.length : 0);
  for (const r of rs ? rs.rules : []) {
    console.log(`  - [${r.action}] ${r.description || '(无描述)'}  ${r.expression}`);
  }
  if (!rs || !rs.rules.length) console.log('  (空)');

  try {
    const pages = await call('GET', `${API}/zones/${zid}/pagerules`);
    console.log('现有 page rules:', pages.length);
  } catch (e) {
    console.log('page rules 读取失败:', e.message);
  }
}

const PURGE_BATCH = 30; // purge_cache 单次 URL 上限

async function purge(args) {
  // 三个来源，按优先级：命令行参数 → CF_PURGE_URLS（dispatch 输入）→ CF_DEFAULT_URLS（仓库清单）。
  // 清单来源必须由脚本打印，不能由 workflow 里的 echo 打印：Actions 会把 echo 的命令行本身
  // 回显进日志，grep 时「命令文本」和「实际输出」长得一样（2026-12-16 因此误判过一次）。
  // workflow_dispatch 的 inputs 是单行 input，newline 会被浏览器折成空格，所以换行、
  // 空格、逗号都当分隔符；URL 本身不含这些字符。先按行剥 # 注释再拆。
  const parse = (raw) =>
    raw
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, ''))
      .join(' ')
      .split(/[\s,]+/)
      .map((l) => l.trim())
      .filter((l) => /^https?:\/\//.test(l));

  let urls = args.map((a) => a.trim()).filter(Boolean);
  let source = '命令行参数';

  if (!urls.length && process.env.CF_PURGE_URLS && process.env.CF_PURGE_URLS.trim()) {
    urls = parse(process.env.CF_PURGE_URLS);
    source = 'CF_PURGE_URLS（workflow_dispatch 输入）';
    // 传了内容却没有合法 URL：宁可报错，也不能静默走默认清单让人以为传参生效了
    if (!urls.length) throw new Error('CF_PURGE_URLS 有内容但没有合法 URL，拒绝静默降级到默认清单');
  }
  if (!urls.length && process.env.CF_DEFAULT_URLS) {
    urls = parse(process.env.CF_DEFAULT_URLS);
    source = 'CF_DEFAULT_URLS（tools/purge-targets.txt）';
  }
  if (!urls.length) throw new Error('没有任何 URL：传参、CF_PURGE_URLS 或 CF_DEFAULT_URLS 均可');

  console.log(`清单来源：${source}，共 ${urls.length} 条`);
  const zid = await zoneId();
  for (let s = 0; s < urls.length; s += PURGE_BATCH) {
    const batch = urls.slice(s, s + PURGE_BATCH);
    const r = await call('POST', `${API}/zones/${zid}/purge_cache`, { files: batch });
    console.log(`purge 第 ${s / PURGE_BATCH + 1} 批 ${batch.length} 个，id: ${r.id}`);
    for (const u of batch) console.log('  purged', u);
  }
}

const EXPR = '(http.request.uri.path eq "/js/pug.js") or (http.request.uri.path eq "/js/pug.min.js")';

async function rule() {
  const zid = await zoneId();
  const url = ENTRYPOINT.replace('%s', zid);
  const rs = await getRuleset(zid);
  const rules = rs ? [...rs.rules] : [];

  if (rules.some((r) => r.expression === EXPR)) {
    console.log('规则已存在，无需重复添加：');
    console.log(' ', EXPR);
    return;
  }

  rules.push({
    action: 'set_cache_settings',
    action_parameters: { cache: false },
    expression: EXPR,
    description: 'bypass cache for removed /js/pug.js',
    enabled: true,
  });

  // PUT 是整体替换：必须先把现有规则读出来再一起写回，否则会清掉别人的规则
  const out = await call('PUT', url, { rules });
  console.log(`已写入，当前 ${out.rules.length} 条：`);
  for (const r of out.rules) console.log(`  - [${r.action}] ${r.description || ''}  ${r.expression}`);
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'check') await check();
  else if (cmd === 'purge') await purge(rest);
  else if (cmd === 'rule') await rule();
  else {
    console.log('用法: node tools/cf-cache.mjs <check|purge|rule> [args]');
    process.exit(2);
  }
} catch (e) {
  console.error('失败:', e.message);
  if (e.body) console.error(JSON.stringify(e.body.errors || e.body, null, 2));
  process.exit(1);
}
