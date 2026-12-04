---
title: '独立 Worker 什么时候才值得建：Pages Functions 缺的三样东西'
cover: /img/cover-1.jpg
description: '上一篇的结论是全用 Pages Functions，不单独建 Worker。但有三件事 Functions 真的做不到：改一行代码要重传整站、没有 Cron Triggers、拿不到独立子域。这篇按这三条线划决策边界，并给出一个真做了的短链 Worker——KV 存储、Bearer 鉴权、302 跳转，含完整代码与 wrangler 配置。'
keywords: Cloudflare Workers, Pages Functions, KV, Cron Triggers, 短链, wrangler, 边缘计算
categories:
  - 技术
tags:
  - Cloudflare
  - 部署
abbrlink: c8f2a70d
date: 2026-12-05 01:10:00
updated: 2026-12-05 01:10:00
main_color: '#f6821f'
---

前一篇写 Pages Functions 的时候，结论是「够用，不用单独建 Worker」。那句话到现在还成立，但只对**请求处理**这类需求成立。

flag 里说的是「用 Cloudflare Workers 做点小工具」。真去做了才发现，问题不在于能不能写，而在于**什么情况下必须从 Functions 里搬出去**。这条线画不清楚，最后就是两个地方都放代码，谁也说不清某段逻辑该在哪。

这篇把线画出来，然后按这条线做了一个。

## 一、三个真差异

Functions 和 Worker 跑的是同一个 runtime，API 一样、`Response` 一样、冷启动一样。差异全在「怎么挂到网上去」。

| 维度 | Pages Functions | 独立 Worker |
|---|---|---|
| 部署方式 | 跟 Pages 项目一起上传 | `wrangler deploy` 单独发 |
| 部署粒度 | 240 个文件全量 | 只有脚本本身，秒级 |
| 触发入口 | 只能是 Pages 项目的路径 | 可绑自有域、子域、多 zone 路由 |
| 定时任务 | **不支持** | `triggers.crons` |
| 绑定配置 | dashboard（Direct Upload 项目） | `wrangler.jsonc` 声明式 |
| 中间件语义 | `_middleware.js` 对所有请求生效 | 只在 route 命中时触发 |
| 跨项目复用 | 绑死在这个 Pages 项目 | 任意前端都能调 |
| 本地调试 | `wrangler pages dev` | `wrangler dev`（更快，支持远程绑定） |

看着差不多，实际用起来差别集中在三处。

### 1.1 改一行要重传整站

Functions 的部署单位是「整个 Pages 项目」。改 `_middleware.js` 里一个字符串，`wrangler pages deploy public` 会把 240 个文件重新上传一遍（增量上传会跳过未变的，但仍要建立清单、走完整个部署流程，还要等 Functions bundle 编译）。

实测一次完整部署十几秒。不算慢，但**它把一个本该是「保存即生效」的动作变成了「发一次版」**。短链这种会频繁调逻辑的东西放在里面，试错成本被放大了。

独立 Worker 的 `wrangler deploy` 只传脚本，通常 2~3 秒，且不影响站点版本 —— 这最后一点更重要：**改短链不会让博客产生一个新的 Production 部署**。

### 1.2 没有 Cron Triggers

Pages Functions 官方不支持定时触发，没有 `[triggers] crons`。要定时只有两条路：

- GitHub Actions 的 `schedule`（本站追番数据走的就是这条）
- Cloudflare 控制台建一个 Worker 专门干这事

选第一条的原因是它在仓库里、可 review、可手动触发重跑。但如果任务本身需要访问 KV/D1 的私有数据，或者不希望在仓库里塞 token，那就得用第二条。

### 1.3 拿不到独立子域

Functions 的路径空间属于 Pages 项目：`exia.dpdns.org/api/xxx`。想让接口和站点分域（比如 `api.exia.dpdns.org`、`img.exia.dpdns.org`），Functions 做不到 —— 它只能跟随 Pages 项目绑定的域名。

独立 Worker 可以挂任意 route：同一个 zone 下的 `s.exia.dpdns.org/*` 直接指过去，或者 `exia.dpdns.org/s/*` 只把这一段前缀路由给 Worker，其余仍走 Pages。

**这一条决定了短链该放哪。** 短链要的是「尽量短」，`exia.dpdns.org/s/a7f2k9` 比 `exia.dpdns.org/api/fcircle/...` 好看太多，而 `s/*` 这条前缀路由只能由 Worker 接管。

## 二、按这条线做的东西：短链

需求很具体：

- 形如 `https://exia.dpdns.org/s/a7f2k9` 跳到任意长 URL
- 短码可读、不易撞、不能顺序可猜
- 只有我能创建，匿名只能跳转
- 零数据库成本

存储选 KV：读多写少、最终一致可接受（创建后几秒内全局可见，够用）。

### 2.1 代码

```js
// tools/worker-shortlink/src/worker.js
const ALPHABET = '23456789abcdefghijkmnpqrstuvwxyz'; // 去掉 0/1/l/o 等易混字符
const CODE_LEN = 6;
const CODE_RE = /^[a-z0-9-]{3,24}$/;

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LEN));
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });
}

function authorized(request, env) {
  const h = request.headers.get('Authorization') || '';
  // 定长比较，避免把 token 长度暴露在时序上
  const got = h.replace(/^Bearer\s+/i, '');
  const want = env.ADMIN_TOKEN || '';
  if (!want || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

function normalize(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.href;
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        },
      });
    }

    // POST /api/link  { "url": "https://..." }
    if (path === '/api/link' && request.method === 'POST') {
      if (!authorized(request, env)) return json({ message: 'unauthorized' }, 401);

      let body;
      try {
        body = await request.json();
      } catch {
        return json({ message: 'invalid json' }, 400);
      }

      const target = normalize(body.url);
      if (!target) return json({ message: 'invalid url' }, 400);

      // 撞码重试。6 位 base32 空间是 32^6 ≈ 10 亿，实际撞的概率忽略不计，
      // 但 kv.put 是覆盖语义，撞上会静默改掉别人的链接，所以必须读一次确认。
      let code = null;
      for (let i = 0; i < 5; i++) {
        const candidate = body.code && CODE_RE.test(body.code) ? body.code : newCode();
        const exists = await env.LINKS.get(candidate);
        if (!exists) {
          code = candidate;
          break;
        }
        if (body.code) return json({ message: 'code taken' }, 409); // 手填的码不重试
      }
      if (!code) return json({ message: 'code collision' }, 409);

      await env.LINKS.put(code, JSON.stringify({ url: target, created: new Date().toISOString() }));
      return json({ code, short: `https://${url.host}/s/${code}`, url: target }, 201);
    }

    // GET /api/link/<code>  → 元数据（不跳转，给我自己看）
    if (path.startsWith('/api/link/') && request.method === 'GET') {
      if (!authorized(request, env)) return json({ message: 'unauthorized' }, 401);
      const code = path.slice('/api/link/'.length);
      const raw = await env.LINKS.get(code);
      if (!raw) return json({ message: 'not found' }, 404);
      return json({ code, ...JSON.parse(raw) });
    }

    // GET /s/<code> → 302
    const m = path.match(/^\/s\/([a-z0-9-]{3,24})$/);
    if (m && (request.method === 'GET' || request.method === 'HEAD')) {
      const raw = await env.LINKS.get(m[1]);
      if (!raw) return new Response('短链不存在', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

      const { url: target } = JSON.parse(raw);
      // 只有缓存 302 的响应才能让边缘扛住重复访问；no-store 让每次点击都回源。
      // 这里选 no-store：短链要能改目标，缓存住了改不动。
      return new Response(null, {
        status: 302,
        headers: { Location: target, 'Cache-Control': 'no-store' },
      });
    }

    return new Response('shortlink worker\n', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  },
};
```

几个刻意的选择：

- **短码字符集去掉 `0 1 l o i`**。肉眼抄写时这几个最容易错，短链经常是手抄的。
- **`kv.put` 前先 `get` 一次**。KV 的 `put` 是覆盖，撞码会静默改掉已有链接，没有报错。
- **302 带 `no-store`**。浏览器会把 301 永久缓存，目标改了也追不回来。
- **鉴权用定长比较**。字符串 `===` 的短路会泄露长度信息，虽然短链不值钱，但这是零成本的正确做法。

### 2.2 配置

```jsonc
// tools/worker-shortlink/wrangler.jsonc
{
  "name": "shortlink",
  "main": "src/worker.js",
  "compatibility_date": "2026-11-01",
  "routes": [
    { "pattern": "exia.dpdns.org/s/*", "zone_name": "exia.dpdns.org" },
    { "pattern": "exia.dpdns.org/api/link*", "zone_name": "exia.dpdns.org" }
  ],
  "kv_namespaces": [
    { "binding": "LINKS", "id": "<wrangler kv namespace create 输出的 id>" }
  ]
}
```

路由用**路径前缀**而不是子域，原因是：

1. 用 `s.exia.dpdns.org` 要多一个 DNS 记录和一张证书，短链还会长一截；
2. `exia.dpdns.org/s/*` 只接管这一段，其余路径继续走 Pages —— 同一个 zone 里 Worker 路由优先于 Pages，但只对命中的 pattern 生效，不会抢整站。

`/api/link*` 必须一起挂上，否则创建接口会被 Pages 拿去当静态路径处理，返回 404。

### 2.3 部署与验证

```bash
npx wrangler kv namespace create LINKS
# 把输出的 id 填进 wrangler.jsonc

npx wrangler secret put ADMIN_TOKEN --config tools/worker-shortlink/wrangler.jsonc
npx wrangler deploy --config tools/worker-shortlink/wrangler.jsonc
```

验证四件事，缺一件就说明挂错了：

```bash
# 1. 创建（带 token）
curl -s -X POST https://exia.dpdns.org/api/link \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://exia.dpdns.org/posts/a7c3e91b/"}'
# 期望 201 + {"code":"...","short":"https://exia.dpdns.org/s/..."}

# 2. 跳转
curl -sI https://exia.dpdns.org/s/<code> | head -3
# 期望 302 + Location

# 3. 未授权
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://exia.dpdns.org/api/link -d '{}'
# 期望 401

# 4. 不存在的码
curl -s -o /dev/null -w "%{http_code}\n" https://exia.dpdns.org/s/zzzzzz
# 期望 404，而不是博客的 404 页面 —— 说明请求确实被 Worker 接走了
```

第 4 条是最有价值的检查。如果返回的是博客那个花哨的 404 页，说明 route 没生效，请求还在走 Pages。

上线前用 mock KV 在本地跑过一轮行为测试，18 项全过：创建（201）、短码格式、`short` 字段拼装、302 的 `Location`、`no-store`、无 token 与错 token 都返 401、`javascript:` 与乱写 URL 返 400、手填码重复返 409 且原链接不被覆盖、元数据读取、不存在返 404、OPTIONS 返 204。逻辑层面的坑基本都能在这一层暴露，不必等部署完再试。

## 三、三个考虑过但没做的

「能写」和「该写」是两件事。这几个都不划算。

### 3.1 动态 OG 图

给每篇文章生成 1200×630 的分享图，标题和主色画进去。技术上用 `satori` + `resvg-wasm` 在 Worker 里出 SVG 转 PNG，是标准方案。

没做的原因：**构建期出图更便宜**。文章一共 40 篇，构建时生成 40 张 PNG 放进 `public/og/`，零运行时开销、零冷启动、不占 Worker 配额。动态生成唯一的优势是「文章随时加、图随时有」，而本站每次加文章本来就要重新构建。

`resvg-wasm` 有 1MB 左右，冷启动要多加载一个 wasm 模块，首字节会慢。为了一个一年变不了几次的图，不值得。

### 3.2 图片缩放

R2 + Workers 做 `?w=800` 的按需缩放，是 Cloudflare Images 的替代方案。

没做的原因写在《图片迁 R2 的账》里：**图总共 3.8MB，没有一张超过 400KB**。没有缩放需求，谈何缩放服务。

### 3.3 访问计数

想用 KV 记每篇文章的阅读量，替掉 busuanzi（它在国内经常挂）。

KV 免费层写额度是**每天 1000 次**。一次访问一次写，1000 次就是天花板，随便被爬一遍就打穿。要用就只能上 D1（每天 10 万行写）或者 Analytics Engine（按数据点计费，额度大得多，但不能随意查询）。这两条都比「什么也不做」贵得多。

## 四、Worker 不该干的事

反过来记一条：**别把静态站该干的事搬到 Worker 里**。

- 别用 Worker 渲染 HTML。每次请求都要跑模板，冷启动、CPU 时间、缓存全部要重新考虑，而静态文件是零成本。
- 别用 Worker 做重定向表。几十条以内的路径跳转，`functions/_middleware.js` 里一个对象就够，还能跟站点一起 review。
- 别为了「架构上更现代」把现有的 Functions 拆出去。本站的 `_middleware.js` 掌握着 301、404 纠正、no-transform、gzip 四件事，它们全都需要看到**所有**请求，搬到 Worker 反而要在 route 上重新养一遍全域匹配。

## 小结

判断标准收敛成一句话：

> **当需求是「多一个请求入口」时用 Worker；当需求是「给现有站点加一层逻辑」时用 Functions。**

短链是前者 —— 它要一段独立前缀、要独立部署节奏、将来可能还要 Cron 清理过期链接。域名跳转是后者 —— 它必须看住整站每一个请求。

两条 flag 到这里都补完了。剩下的不是「还能做什么」，是「现有的别搞坏」。
