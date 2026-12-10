#!/usr/bin/env node
/**
 * 从外部机器定时触发 exia-blog-hexo 的 Probe workflow（workflow_dispatch）。
 *
 * 为什么需要它：
 *   GitHub Actions 的 schedule cron 在细粒度上丢弃率极高——
 *   实测 `每7分 0-15 * * *` 8 天只跑 17 次（98% 丢弃），`0 * * * *` 也只保证低频。
 *   workflow_dispatch 走 API 触发，不受 schedule 限流。
 *
 * 凭据（只从环境变量读，不落盘、不进命令行历史、不进仓库）：
 *   GH_PROBE_TOKEN  必填。fine-grained token：仅 exia-blog-hexo 仓库，
 *                   Actions → Read and write。90 天有效，到期 regenerate。
 *   GH_REPO         可选。默认 Exia-blip/exia-blog-hexo。
 *
 * 用法：
 *   GH_PROBE_TOKEN=xxx node tools/dispatch-probe.mjs           # 触发一次采样
 *   GH_PROBE_TOKEN=xxx node tools/dispatch-probe.mjs --check   # 只验 token，不触发
 *   node tools/dispatch-probe.mjs --watchdog                   # 只查心跳，不需要 token
 *
 * 触发别的 workflow（外部机器给首页缓存守卫兜底用）：
 *   GH_PROBE_TOKEN=xxx node tools/dispatch-probe.mjs \
 *     --workflow=home-cache-guard.yml --no-inputs
 *   不带 --no-inputs 会给所有 workflow 都塞 inputs.origin，
 *   而没声明该 input 的 workflow 会直接 422，所以必须显式关掉。
 *
 * watchdog（防止「采集端自己也会骗你」）：
 *   probe workflow 每次跑完在 probe 分支写 waline/last-seen.json。
 *   --watchdog 读它，超过 PROBE_STALE_MIN（默认 90 分钟）没更新就报警 + 退出 1。
 *   读心跳走 raw.githubusercontent.com 公开地址，**不依赖 token**——
 *   token 到期/失效时 watchdog 反而最该能叫，这是故意的。
 *   外部机器挂掉时 watchdog 也一起挂，这是同一个单点，无法自证；
 *   要跨机器兜底只能靠第二个独立观察者（另一个 cron 服务 / CF Cron Trigger）。
 *
 * 退出码：0 成功；2 缺凭据；1 调用失败或心跳陈旧。
 *
 * 外部机器 crontab 示例（每 30 分钟，token 放 Secret/环境变量而不是写进脚本）：
 *   SHELL=/bin/bash
 *   PATH=/usr/local/bin:/usr/bin:/bin
 *   GH_PROBE_TOKEN=xxxxxx
 *   GH_REPO=Exia-blip/exia-blog-hexo
 *   *\/30 * * * * cd /opt/exia-blog && node tools/dispatch-probe.mjs >> /var/log/probe-dispatch.log 2>&1
 *
 * 配套：probe.yml 已声明 workflow_dispatch；数据写 probe 分支，不触发 main 部署。
 */
const TOKEN = process.env.GH_PROBE_TOKEN || '';
const REPO = (process.env.GH_REPO || 'Exia-blip/exia-blog-hexo').replace(/^\/+|\/+$/g, '');
const WF_ARG = process.argv.find((a) => a.startsWith('--workflow='));
const WORKFLOW = WF_ARG ? WF_ARG.slice('--workflow='.length).trim() : 'probe.yml';
const NO_INPUTS = process.argv.includes('--no-inputs');
const API = 'https://api.github.com';
const CHECK_ONLY = process.argv.includes('--check');
const WATCHDOG = process.argv.includes('--watchdog');
const STALE_MIN = Number(process.env.PROBE_STALE_MIN || 90);

if (!TOKEN && !WATCHDOG) {
  console.error('缺少 GH_PROBE_TOKEN 环境变量。token 只放外部机器 Secret，别写进文件。');
  process.exit(2);
}

async function call(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'exia-probe-dispatch',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { /* 非 JSON 错误体原样带出 */ }
  return { res, json, text };
}

function fail(method, path, status, json, text) {
  const msg = json.message || text.slice(0, 200) || `HTTP ${status}`;
  console.error(`${method} ${path} -> ${status} ${msg}`);
  if (status === 401) console.error('401: token 无效或已过期，重新生成 fine-grained token。');
  if (status === 403) console.error('403: 权限不足，确认 token 的 Actions 是 Read and write，且仅授权该仓库。');
  if (status === 404) console.error('404: 仓库名/workflow 不存在，或 token 看不到该仓库（检查 GH_REPO）。');
  if (status === 422) console.error('422: ref 不存在或 workflow 未声明 workflow_dispatch。');
}

function stamp() {
  return new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, 'Z');
}

async function watchdog() {
  // raw 公开地址：probe 分支的心跳文件。带 token 也行，但不依赖它——
  // token 过期时 watchdog 必须还能叫，否则最常见的失效模式恰好静默。
  const url = `https://raw.githubusercontent.com/${REPO}/probe/waline/last-seen.json`;
  const headers = { Accept: 'application/json', 'Cache-Control': 'no-cache', 'User-Agent': 'exia-probe-watchdog' };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  let res;
  try {
    res = await fetch(url, { headers });
  } catch (e) {
    console.error(`[${stamp()}] WATCHDOG 网络失败: ${e.message}`);
    process.exit(1);
  }
  if (!res.ok) {
    console.error(`[${stamp()}] WATCHDOG 读心跳失败 HTTP ${res.status}: ${url}`);
    process.exit(1);
  }
  let beat;
  try { beat = await res.json(); } catch (e) {
    console.error(`[${stamp()}] WATCHDOG 心跳不是合法 JSON: ${e.message}`);
    process.exit(1);
  }
  if (!Number.isFinite(beat.ts_ms)) {
    console.error(`[${stamp()}] WATCHDOG 心跳缺 ts_ms 字段`);
    process.exit(1);
  }
  const ageMin = (Date.now() - beat.ts_ms) / 60000;
  const status = beat.failed ? `（上次 ${beat.failed}/${beat.points} 点失败）` : '';
  if (ageMin > STALE_MIN) {
    console.error(`[${stamp()}] ⚠ WATCHDOG 心跳陈旧 ${ageMin.toFixed(1)} 分钟 > ${STALE_MIN} 分钟阈值${status}`);
    console.error(`  上次: ${beat.ts} source=${beat.source || '?'} run_id=${beat.run_id || '?'}`);
    console.error(`  采集链路已停。检查外部机器 cron、token、GitHub Actions 状态。`);
    process.exit(1);
  }
  console.log(`[${stamp()}] WATCHDOG 正常: 心跳 ${ageMin.toFixed(1)} 分钟前，source=${beat.source || '?'}${status}`);
}

try {
  if (WATCHDOG) {
    await watchdog();
    process.exit(0);
  }
  const who = await call('GET', '/user');
  if (!who.res.ok) {
    fail('GET', '/user', who.res.status, who.json, who.text);
    process.exit(1);
  }
  console.log(`[${stamp()}] token 有效: ${who.json.login}`);

  const wfPath = `/repos/${REPO}/actions/workflows/${WORKFLOW}`;
  const wf = await call('GET', wfPath);
  if (!wf.res.ok) {
    fail('GET', wfPath, wf.res.status, wf.json, wf.text);
    process.exit(1);
  }
  console.log(`[${stamp()}] workflow: ${wf.json.name} (id ${wf.json.id}, state ${wf.json.state})`);

  if (CHECK_ONLY) {
    console.log(`[${stamp()}] --check 通过，未触发采样。`);
    process.exit(0);
  }

  // inputs.origin 让这次运行在数据里标成 external-cron。
  // 不带这个标记的话，外部 cron 和我手点 Run workflow 在 jsonl 里长得一模一样
  // （source 都是 workflow_dispatch），一周后算出来的到达率会被手测数据污染。
  // 触发非 probe 的 workflow 时要关掉：多余的 inputs 会让 API 直接 422。
  const dispatchPath = `${wfPath}/dispatches`;
  const payload = { ref: 'main' };
  if (!NO_INPUTS) payload.inputs = { origin: 'external-cron' };
  const out = await call('POST', dispatchPath, payload);
  if (out.res.status !== 204) {
    fail('POST', dispatchPath, out.res.status, out.json, out.text);
    process.exit(1);
  }
  const tag = NO_INPUTS ? '' : ' (origin=external-cron)';
  console.log(`[${stamp()}] 已触发 ${REPO}/${WORKFLOW} @ main${tag} -> HTTP 204`);
} catch (e) {
  console.error('网络或解析失败:', e.message);
  process.exit(1);
}
