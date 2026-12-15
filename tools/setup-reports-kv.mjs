/**
 * 一次性：建 REPORTS_KV namespace + 绑定到 Pages 项目 exia-blog。
 *
 * 状态：已于 2026-12-16 通过 Cloudflare 控制台落地。
 *   namespace `exia-reports` 已建，Pages 项目 `exia-blog` 的
 *   production + preview 均已绑定变量 `REPORTS_KV`。
 *   绑定变更后需重新部署一次才会进入 Functions 运行时。
 *
 * 为什么 CI 做不了：CI 的 CLOUDFLARE_API_TOKEN 有 Pages 读写，但没有
 * Workers KV Storage 权限（实测 KV 401 / D1 401 / R2 403）。
 * 本脚本保留作为换账号或重建时的可重复入口。
 *
 * 用法（在能拿到该 token 的机器上跑一次）：
 *   CLOUDFLARE_API_TOKEN=<有 KV Edit + Pages Edit 的 token> \
 *   CLOUDFLARE_ACCOUNT_ID=<account id> \
 *   node tools/setup-reports-kv.mjs
 *
 * 幂等：同名 namespace 已存在则复用，不会建第二份。
 */
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const project = 'exia-blog';
const nsTitle = 'exia-reports';
const binding = 'REPORTS_KV';
const base = 'https://api.cloudflare.com/client/v4';

if (!token || !account) {
  console.error('缺少 CLOUDFLARE_API_TOKEN 或 CLOUDFLARE_ACCOUNT_ID');
  process.exit(1);
}

async function api(path, init = {}) {
  const res = await fetch(base + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  let body;
  try { body = await res.json(); } catch { body = { raw: String(res.status) }; }
  return { status: res.status, body };
}

// 1. 找同名 namespace
const listed = await api(`/accounts/${account}/storage/kv/namespaces?per_page=100`);
if (!listed.body || listed.body.success !== true) {
  console.error('列 namespace 失败:', listed.status, JSON.stringify((listed.body && listed.body.errors) || listed.body).slice(0, 400));
  process.exit(2);
}
let ns = (listed.body.result || []).find((n) => n.title === nsTitle);

// 2. 没有就建
if (!ns) {
  const created = await api(`/accounts/${account}/storage/kv/namespaces`, {
    method: 'POST',
    body: JSON.stringify({ title: nsTitle }),
  });
  if (!created.body || created.body.success !== true) {
    console.error('建 namespace 失败:', created.status, JSON.stringify((created.body && created.body.errors) || created.body).slice(0, 400));
    process.exit(3);
  }
  ns = created.body.result;
  console.log('已建 namespace:', ns.id);
} else {
  console.log('复用 namespace:', ns.id);
}

// 3. 绑定到 Pages 项目（production + preview）
const patched = await api(`/accounts/${account}/pages/projects/${project}`, {
  method: 'PATCH',
  body: JSON.stringify({
    deployment_configs: {
      production: { kv_namespaces: { [binding]: { namespace_id: ns.id } } },
      preview: { kv_namespaces: { [binding]: { namespace_id: ns.id } } },
    },
  }),
});
if (!patched.body || patched.body.success !== true) {
  console.error('绑定失败:', patched.status, JSON.stringify((patched.body && patched.body.errors) || patched.body).slice(0, 400));
  process.exit(4);
}
console.log('绑定完成:', binding, '->', ns.id);
console.log('下一步：重新部署一次（push 或 workflow_dispatch），binding 才会进入 Functions 运行时。');
