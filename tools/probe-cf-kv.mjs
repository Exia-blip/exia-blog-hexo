/**
 * 探测 CI 的 CLOUDFLARE_API_TOKEN 是否能建 KV namespace + 绑定 Pages 项目。
 * 只读探测，不创建任何资源。缺权限时退出码 0（notice），不把 CI 弄红。
 */
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const project = 'exia-blog';
const base = 'https://api.cloudflare.com/client/v4';

async function api(path, init = {}) {
  const res = await fetch(base + path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  let body;
  try { body = await res.json(); } catch { body = { raw: String(res.status) }; }
  return { status: res.status, body };
}

if (!token || !account) {
  console.log('RESULT=NO_CREDENTIALS');
  process.exit(0);
}

const kv = await api(`/accounts/${account}/storage/kv/namespaces?per_page=5`);
console.log('KV_LIST_HTTP=' + kv.status);
console.log('KV_LIST_OK=' + (kv.body && kv.body.success));
if (kv.body && kv.body.errors) console.log('KV_ERRORS=' + JSON.stringify(kv.body.errors.slice(0, 2)));

const proj = await api(`/accounts/${account}/pages/projects/${project}`);
console.log('PROJECT_HTTP=' + proj.status);
console.log('PROJECT_OK=' + (proj.body && proj.body.success));
if (proj.body && proj.body.errors) console.log('PROJECT_ERRORS=' + JSON.stringify(proj.body.errors.slice(0, 2)));
// 项目里可能已有 KV binding —— 有 namespace_id 就能直接复用，不必新建
const cfg = proj.body && proj.body.result && proj.body.result.deployment_configs;
console.log('PROJECT_BINDINGS=' + JSON.stringify(cfg || {}));

// 备用存储通道探测（D1 / R2）：若 KV 无权限但 D1/R2 有，可换存储实现
const d1 = await api(`/accounts/${account}/d1/database`);
console.log('D1_LIST_HTTP=' + d1.status);
const r2 = await api(`/accounts/${account}/r2/buckets`);
console.log('R2_LIST_HTTP=' + r2.status);

const canCreate = kv.status === 200 && kv.body && kv.body.success === true;
const canBind = proj.status === 200 && proj.body && proj.body.success === true;
console.log('RESULT=' + (canCreate && canBind ? 'READY' : 'BLOCKED'));
