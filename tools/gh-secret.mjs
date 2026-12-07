#!/usr/bin/env node
/**
 * 用一次性 GitHub PAT 把 Actions secret 写进仓库，以后换 token 一条命令搞定。
 *
 * 为什么需要它：
 *   secrets 只能在 GitHub 网页上手工粘贴，没有 CLI 就得每次点五下；
 *   而且 GitHub 不允许在 workflow 里用自带 GITHUB_TOKEN 改写 secrets（权限模型限制），
 *   所以必须由仓库外的一次性 PAT 来写。这个脚本就是那个「一次性动作」，
 *   写完以后部署链路自己跑，PAT 用完可以立刻删掉。
 *
 * 子命令：
 *   check              验证 PAT、当前仓库、能看到几条 secret（不打印值）
 *   set [NAME]         创建/更新 secret，默认 CF_PURGE_TOKEN
 *   list               列 secret 名和更新时间（不打印值）
 *   delete <NAME>      删除 secret
 *
 * 凭据（只从环境变量读，不落盘、不进命令行历史）：
 *   GH_PAT        必填。classic token 勾 repo；fine-grained 给本仓库 Actions → Secrets: read and write
 *   SECRET_VALUE  set 用。不设则从 stdin 读；再不设则读 CF_API_TOKEN
 *   GH_REPO       可选，owner/repo。默认从 git remote origin 解析
 *
 * 用法：
 *   GH_PAT=xxx node tools/gh-secret.mjs check
 *   GH_PAT=xxx CF_API_TOKEN=yyy node tools/gh-secret.mjs set
 *   cat token.txt | GH_PAT=xxx node tools/gh-secret.mjs set CF_PURGE_TOKEN
 *   GH_PAT=xxx node tools/gh-secret.mjs list
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const nacl = require('tweetnacl');
const sealed = require('tweetnacl-sealedbox-js');

const API = 'https://api.github.com';
const PAT = process.env.GH_PAT || process.env.GH_TOKEN || '';
const DEFAULT_NAME = 'CF_PURGE_TOKEN';

function repo() {
  if (process.env.GH_REPO) return process.env.GH_REPO.replace(/^\/+|\/+$/g, '');
  const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  // https://github.com/owner/repo.git / git@github.com:owner/repo.git
  const m = remote.match(/(?:github\.com[:/])([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (!m) throw new Error(`无法从 origin 解析 owner/repo: ${remote}`);
  return `${m[1]}/${m[2]}`;
}

async function call(method, pathname, body) {
  const res = await fetch(API + pathname, {
    method,
    headers: {
      Authorization: `Bearer ${PAT}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'exia-blog-secret-tool',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { /* 非 JSON 错误体原样带出 */ }
  if (!res.ok) {
    const msg = json.message || text.slice(0, 200) || `HTTP ${res.status}`;
    const e = new Error(`${method} ${pathname} -> ${res.status} ${msg}`);
    e.status = res.status;
    e.scopes = res.headers.get('x-oauth-scopes');
    throw e;
  }
  return { json, headers: res.headers, status: res.status };
}

async function readValue() {
  if (process.env.SECRET_VALUE !== undefined) return process.env.SECRET_VALUE;
  if (process.env.CF_API_TOKEN) return process.env.CF_API_TOKEN;
  // stdin 只在非 TTY 时读，避免交互挂死
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const v = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
    if (v) return v;
  }
  throw new Error('没有可写入的值：设置 SECRET_VALUE / CF_API_TOKEN，或用管道把 token 传进来');
}

async function setSecret(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(`secret 名不合法（只能用字母数字下划线，且不能以数字开头）: ${name}`);
  }
  const value = await readValue();
  if (!value) throw new Error('secret 值为空，拒绝写入');

  const r = repo();
  const { json: key } = await call('GET', `/repos/${r}/actions/secrets/public-key`);
  if (!key.key || !key.key_id) throw new Error('仓库没有返回 public key，检查 PAT 的 Secrets 读权限');

  const publicKey = Buffer.from(key.key, 'base64');
  const encrypted = sealed.seal(Buffer.from(value, 'utf8'), publicKey);
  const encryptedValue = Buffer.from(encrypted).toString('base64');

  const out = await call('PUT', `/repos/${r}/actions/secrets/${encodeURIComponent(name)}`, {
    encrypted_value: encryptedValue,
    key_id: key.key_id,
  });
  const verb = out.status === 201 ? '创建' : '更新';
  console.log(`${verb}成功: ${r} 的 ${name}（${value.length} 字符，值不回显）`);
  console.log('下一步：node tools/gh-secret.mjs list 确认；或看 Cache Purge workflow 是否开始跑。');
}

async function check() {
  const r = repo();
  const me = await call('GET', '/user');
  const sec = await call('GET', `/repos/${r}/actions/secrets`);
  const scopes = me.headers.get('x-oauth-scopes') || '(fine-grained token)';
  console.log('PAT 有效:', me.json.login);
  console.log('repo:', r);
  console.log('scopes:', scopes);
  console.log('可见 secret:', sec.json.total_count ?? (sec.json.secrets || []).length);
  if (scopes.includes('repo') || scopes === '(fine-grained token)') {
    console.log('写权限：待 set 时确认（GitHub 不提供只读探测写入权限的接口）');
  } else {
    console.log('警告：classic token 未见 repo scope，set 可能 403');
  }
}

async function list() {
  const r = repo();
  const { json } = await call('GET', `/repos/${r}/actions/secrets`);
  const rows = json.secrets || [];
  if (!rows.length) { console.log('(空仓库 secret)'); return; }
  for (const s of rows) console.log(`${s.name}\t${s.updated_at || '-'}`);
}

async function del(name) {
  const r = repo();
  await call('DELETE', `/repos/${r}/actions/secrets/${encodeURIComponent(name)}`);
  console.log('已删除:', name);
}

function usage() {
  console.log(`用法:
  GH_PAT=xxx node tools/gh-secret.mjs check
  GH_PAT=xxx CF_API_TOKEN=yyy node tools/gh-secret.mjs set [NAME]
  cat token.txt | GH_PAT=xxx node tools/gh-secret.mjs set ${DEFAULT_NAME}
  GH_PAT=xxx node tools/gh-secret.mjs list
  GH_PAT=xxx node tools/gh-secret.mjs delete <NAME>

默认 NAME: ${DEFAULT_NAME}。值优先 SECRET_VALUE → CF_API_TOKEN → stdin。`);
}

const [cmd, arg] = process.argv.slice(2);
if (!cmd || cmd === '-h' || cmd === '--help') usage();
else if (!PAT) {
  console.error('缺少 GH_PAT 环境变量。classic token 勾 repo，或 fine-grained 给本仓库 Secrets: read and write。');
  process.exit(2);
} else {
  try {
    if (cmd === 'check') await check();
    else if (cmd === 'set') await setSecret(arg || DEFAULT_NAME);
    else if (cmd === 'list') await list();
    else if (cmd === 'delete') {
      if (!arg) throw new Error('delete 需要指定 NAME');
      await del(arg);
    } else throw new Error(`未知子命令: ${cmd}`);
  } catch (e) {
    console.error('失败:', e.message);
    if (e.status === 403) console.error('403 通常是 PAT 权限不足或仓库禁用了 Actions secrets');
    if (e.status === 404) console.error('404 通常是 PAT 看不到该仓库，或 GH_REPO 写错');
    process.exit(1);
  }
}
