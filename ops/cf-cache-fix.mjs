/**
 * 一次性运维脚本：在 GitHub Actions 里用仓库已有的 CLOUDFLARE_API_TOKEN
 * 去改 exia.dpdns.org 的缓存策略。
 *
 * 每一步都单独 try/catch，失败也继续往下走——目的是把「这个 token 到底有哪些权限」
 * 完整记录下来，结果写到 ops/cf-result.txt 再由 workflow 提交回仓库。
 */
import fs from 'node:fs';

const ZONE = process.env.CF_ZONE || '16c860c04272ecf4b6686befedaa6a2e';
const TOKEN = process.env.CF_TOKEN;
const API = 'https://api.cloudflare.com/client/v4';
const OUT = 'ops/cf-result.txt';

const lines = [];
const log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x, null, 1))).join(' ');
  console.log(s);
  lines.push(s);
};

async function cf(p, opts = {}) {
  const res = await fetch(API + p, {
    ...opts,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {})
    }
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 300) };
  }
  return { status: res.status, body };
}

log(`=== ${new Date().toISOString()} ===`);
log(`token: ${TOKEN ? `存在 (len=${TOKEN.length}, 前缀=${TOKEN.slice(0, 6)}...)` : '缺失'}`);
log(`zone: ${ZONE}`);

// 1. token 自身信息：能读出来说明 token 有效，并显示它的权限范围
{
  const r = await cf('/user/tokens/verify');
  log('\n[1] /user/tokens/verify ->', r.status, r.body.success ? r.body.result : r.body.errors);
}

// 2. zone 是否可见
{
  const r = await cf(`/zones/${ZONE}`);
  log('\n[2] GET /zones/{id} ->', r.status, r.body.success ? r.body.result.name : r.body.errors);
}

// 3. Browser Cache TTL 现状
let ttlBefore = null;
{
  const r = await cf(`/zones/${ZONE}/settings/browser_cache_ttl`);
  log('\n[3] GET browser_cache_ttl ->', r.status, r.body.success ? r.body.result.value : r.body.errors);
  if (r.body.success) ttlBefore = r.body.result.value;
}

// 4. Cache Rules entrypoint
let ruleset = null;
{
  const r = await cf(`/zones/${ZONE}/rulesets/phases/http_request_cache_settings/entrypoint`);
  if (r.body.success) {
    ruleset = r.body.result;
    log(`\n[4] GET cache rules -> ${r.status}, id=${ruleset.id}, rules=${ruleset.rules.length}`);
    for (const rule of ruleset.rules) {
      const ap = rule.action_parameters || {};
      log(`    - ${rule.description || '(no desc)'} enabled=${rule.enabled}`);
      log(`      edge_ttl=${JSON.stringify(ap.edge_ttl)} browser_ttl=${JSON.stringify(ap.browser_ttl)}`);
    }
  } else {
    log('\n[4] GET cache rules ->', r.status, r.body.errors);
  }
}

// 5. 改 Browser Cache TTL：0 = Respect Existing Headers
{
  const want = 0;
  if (ttlBefore === null) {
    log('\n[5] 跳过：读不到当前值');
  } else if (ttlBefore === want) {
    log('\n[5] 已是 Respect Existing Headers，跳过');
  } else {
    const r = await cf(`/zones/${ZONE}/settings/browser_cache_ttl`, {
      method: 'PATCH',
      body: JSON.stringify({ value: want })
    });
    log(`\n[5] PATCH browser_cache_ttl ${ttlBefore} -> ${want} =>`, r.status, r.body.success ? 'OK' : r.body.errors);
  }
}

// 6. 改 Cache Rule 里的 edge/browser TTL override
{
  if (!ruleset) {
    log('\n[6] 跳过：没有 ruleset 或读不到');
  } else {
    let changed = false;
    const rules = ruleset.rules.map((rule) => {
      const ap = { ...(rule.action_parameters || {}) };
      let touched = false;
      if (ap.browser_ttl && ap.browser_ttl.mode !== 'respect_origin') {
        ap.browser_ttl = { mode: 'respect_origin' };
        touched = true;
      }
      if (ap.edge_ttl && ap.edge_ttl.mode !== 'respect_origin') {
        ap.edge_ttl = { mode: 'respect_origin' };
        touched = true;
      }
      if (touched) changed = true;
      return { ...rule, action_parameters: ap };
    });

    if (!changed) {
      log('\n[6] 规则里没有 TTK override，跳过');
    } else {
      const r = await cf(`/zones/${ZONE}/rulesets/${ruleset.id}`, {
        method: 'PUT',
        body: JSON.stringify({ rules })
      });
      log('\n[6] PUT ruleset =>', r.status, r.body.success ? 'OK' : r.body.errors);
      if (r.body.success) {
        for (const rule of r.body.result.rules) {
          const ap = rule.action_parameters || {};
          log(`    - ${rule.description || '(no desc)'} edge=${JSON.stringify(ap.edge_ttl)} browser=${JSON.stringify(ap.browser_ttl)}`);
        }
      }
    }
  }
}

// 7. Purge Everything
{
  const r = await cf(`/zones/${ZONE}/purge_cache`, {
    method: 'POST',
    body: JSON.stringify({ purge_everything: true })
  });
  log('\n[7] Purge Everything =>', r.status, r.body.success ? 'OK' : r.body.errors);
}

// 8. 线上实测（等边缘生效）
{
  await new Promise((r) => setTimeout(r, 15000));
  const targets = [
    ['HTML', 'https://exia.dpdns.org/'],
    ['CSS', 'https://exia.dpdns.org/css/index.css'],
    ['IMG', 'https://exia.dpdns.org/img/avatar.jpg']
  ];
  log('\n[8] 线上响应头');
  for (const [name, url] of targets) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        }
      });
      log(
        `    ${name} ${res.status} cache-control=${res.headers.get('cache-control')} cf-cache-status=${res.headers.get('cf-cache-status')}`
      );
    } catch (e) {
      log(`    ${name} fetch 失败: ${e.message}`);
    }
  }
}

fs.writeFileSync(OUT, lines.join('\n') + '\n');
log(`\n结果已写入 ${OUT}`);
