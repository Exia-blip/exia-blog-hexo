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
 *
 * 退出码：0 成功；2 缺凭据；1 调用失败。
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
const WORKFLOW = 'probe.yml';
const API = 'https://api.github.com';
const CHECK_ONLY = process.argv.includes('--check');

if (!TOKEN) {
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

try {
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

  const dispatchPath = `${wfPath}/dispatches`;
  const out = await call('POST', dispatchPath, { ref: 'main' });
  if (out.res.status !== 204) {
    fail('POST', dispatchPath, out.res.status, out.json, out.text);
    process.exit(1);
  }
  console.log(`[${stamp()}] 已触发 ${REPO}/${WORKFLOW} @ main -> HTTP 204`);
} catch (e) {
  console.error('网络或解析失败:', e.message);
  process.exit(1);
}
