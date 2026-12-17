---
title: pages.dev 跳自有域名，为什么 _redirects 不管用
cover: /img/cover-3.jpg
description: Cloudflare Pages 的 _redirects 只认路径不认 host。照官方示例把 pages.dev 整站 301 到自己的域名，部署日志一片绿，访问却纹丝不动。这篇把定位过程、Bulk Redirects 的权限死胡同、Functions 中间件的完整实现，以及中间件接管后连带踩到的 no-transform / ETag / 软 404 坑一次讲清。
keywords: Cloudflare Pages, _redirects, 301重定向, Pages Functions, middleware, Bulk Redirects, 自定义域名, domain-level redirect
categories:
  - 技术
tags:
  - Cloudflare
  - 部署
  - 踩坑
series: Cloudflare 部署
abbrlink: a1c7e93f
date: 2026-12-04 01:10:00
updated: 2026-12-04 02:50:00
top_group_index: 7
main_color: '#2f6f92'
---

给博客绑了自定义域名之后，第一件想做的事通常是把 `xxx.pages.dev` 整站 301 到自己的域名：搜索引擎只收一个版本，外链权重不分散，别人从预览链接点进来也能落到正式站。

听起来是两行配置的事。事实上绝大多数人会卡在同一个地方，而且**部署日志一片绿，没有任何警告**。

这篇是把整个定位过程、三条方案的取舍、最终中间件的完整代码，以及中间件接管之后连带踩到的坑全部摊开的版本。代码都在本站跑着，可以直接抄。

## 一、现象：写了规则，什么都没发生

在仓库根目录放一个 `_redirects`：

```text
https://exia-blog.pages.dev/*  https://exia.dpdns.org/:splat  301
```

推上去，构建成功，部署成功。然后：

```bash
curl -sI https://exia-blog.pages.dev/ | head -5
```

```text
HTTP/2 200
content-type: text/html; charset=utf-8
cache-control: public, max-age=0, must-revalidate
```

没有 `location` 头，没有 301，还是 200。换个路径、加 `?a=1`、清缓存、换浏览器，全都一样。

这时候最容易怀疑的是「规则放错目录了」或者「CDN 缓存没刷」。都不是。

## 二、定位：`_redirects` 的第一段被当作路径

Pages 的 `_redirects` 语法是：

```text
源  目标  状态码
```

其中**源只能是路径**，比如 `/old/*`、`/blog/:slug`。它没有 host 的概念 —— 因为一个 Pages 项目可能同时挂在 `xxx.pages.dev`、若干个自定义域、以及一堆 `<hash>.xxx.pages.dev` 预览域上。规则表在边缘节点是**按路径索引**的，请求进来时 host 早就被摘掉了。

所以 `https://exia-blog.pages.dev/*` 这一整串会被当成一个以 `https:` 开头的路径前缀。而真实请求的路径是 `/`、`/posts/xxx/`，永远不可能匹配。

官方文档的表格里写着 "Domain-level redirects ❌"，但只有这一句，没有解释，也没有报错。**它不报错，只是永远不命中。**

最直接的验证办法是改成真正的路径规则：

```text
/*  https://exia.dpdns.org/:splat  301
```

这一版立刻生效。但它有更麻烦的新问题：它会把**预览部署**也一起跳走。你推一个分支想看 `<hash>.exia-blog.pages.dev` 上的效果，结果被弹回正式站，预览功能等于废了。而 `_redirects` 又没法写「只匹配生产 host」—— 回到同一个死结。

这就是整件事的关键矛盾：**域级重定向必须能读 host，而 `_redirects` 读不到 host。**

## 三、两条能走的路

| 方案 | 规则写在哪 | 需要什么权限 | 跟仓库走吗 | 预览部署 |
|---|---|---|---|---|
| Bulk Redirects | Cloudflare 账号的规则列表 | 账号级 token：`Bulk URL Redirects: Edit` + `Account Filter Lists: Edit` | 否 | 可控 |
| Pages Functions `_middleware.js` | 仓库 `functions/` 目录 | 无额外权限，跟着 `wrangler pages deploy` 上传 | 是 | 可控 |
| 客户端 meta/JS 跳转 | HTML 里 | 无 | 是 | 软跳转，SEO 差 |

Bulk Redirects 是「正规」的域级重定向方案，能精确匹配 host，控制台点几下就行。但它有两个现实问题：规则漂在账号里，不在 Git 里，换个人接手根本不知道有这条规则；而且 CI 部署用的 token 通常只有 Pages 权限，调 Bulk Redirects 接口会直接 `Authentication error` —— 本站的 wrangler OAuth 令牌（只对 workers/d1/kv 授权）就是这种情况。

对个人博客来说，Functions 中间件更划算：规则是代码，跟着 commit 走，能 review，能回滚，还不用额外授权。

## 四、备选方案：Bulk Redirects 的完整流程

虽然最终没采用，但这条路的 API 流程值得留档。以后如果项目改成 Git 集成、或者拿到了 zone-scoped token，可以直接照做。

**权限要求**（Account 级，不是 Zone 级）：

- Account → Bulk URL Redirects → Edit
- Account → Account Filter Lists → Edit

**第 1 步，建 list**，记下返回的 `list_id`：

```bash
curl "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/rules/lists" \
  -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  --data '{"name":"pagesdev_to_custom","description":"pages.dev -> exia.dpdns.org","kind":"redirect"}'
```

**第 2 步，加条目**（异步，返回 `operation_id`，可用 `GET /rules/lists/bulk_operations/{id}` 查状态）：

```bash
curl "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/rules/lists/$LIST_ID/items" \
  -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  --data '[{"redirect":{"source_url":"exia-blog.pages.dev/","target_url":"https://exia.dpdns.org/","status_code":301,"preserve_query_string":true,"subpath_matching":true,"preserve_path_suffix":true,"include_subdomains":false}}]'
```

这里的 `include_subdomains` **必须为 false**。预览部署地址是 `<hash>.exia-blog.pages.dev` 这类子域，开了会把所有预览部署一起跳走。这和 `_redirects` 写 `/*` 是同一个错误，只是换了层实现。

**第 3 步，建账号级规则**，挂在 `http_request_redirect` phase 的 entry point ruleset 上：

```bash
curl "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/rulesets" \
  -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  --data '{"name":"pagesdev redirect","kind":"root","phase":"http_request_redirect","rules":[{"ref":"enable_pagesdev_to_custom","expression":"http.request.full_uri in $pagesdev_to_custom","description":"pages.dev -> exia.dpdns.org","action":"redirect","action_parameters":{"from_list":{"name":"pagesdev_to_custom","key":"http.request.full_uri"}}}]}'
```

注意：如果 `http_request_redirect` phase 的 entry point 已存在，要改用 `PUT /accounts/{id}/rulesets/{ruleset_id}` 追加规则，不要重复 POST。

顺带纠正一个我早期踩过的误判：**Bulk Redirects 不是按 zone 生效的**。规则建在账号级 `http_request_redirect` phase 的 entry point ruleset 上，因此能够匹配 pages.dev 的流量。我最初判断「做不了」是错的，真正卡住的是 token 权限，不是作用域。

不想给 token 的话，控制台等价操作：Bulk Redirects 页 → Create Bulk Redirect List → 加一条 Source `exia-blog.pages.dev/`、Target `https://exia.dpdns.org/`、Status `301` → Edit parameters 勾 `Preserve query string` / `Preserve path suffix` / `Subpath matching`，**不勾** `Include subdomains` → Continue to Redirect Rules → 选该 list → Save and Deploy。

## 五、最终方案：Functions 中间件

在仓库根目录（**不是** `public/`，wrangler 只认命令执行处的 `functions/`）建文件：

```text
functions/
└── _middleware.js
```

官方文档的原话：「When deploying a project using Wrangler, if a `functions` folder exists **where the command is run**, that `functions` folder will be uploaded with the project.」所以 `functions/` 放仓库根目录，在根目录执行 `wrangler pages deploy public` 即生效。

最小可用版本：

```js
const LEGACY_HOST = 'exia-blog.pages.dev';
const CANONICAL_ORIGIN = 'https://exia.dpdns.org';

export async function onRequest(context) {
  const url = new URL(context.request.url);

  // 只精确匹配生产 host。预览部署、新域名、其他 host 一律放行
  if (url.hostname !== LEGACY_HOST) return context.next();

  const target = CANONICAL_ORIGIN + url.pathname + url.search;
  const method = context.request.method;
  // GET/HEAD 用 301；其他方法用 308，避免 POST 降级成 GET 丢 body
  const status = method === 'GET' || method === 'HEAD' ? 301 : 308;
  return Response.redirect(target, status);
}
```

三个细节值得单独说。

**一、`url.hostname !== LEGACY_HOST` 必须是全等，不能写 `endsWith('.pages.dev')`。** 预览部署域名是 `<hash>.exia-blog.pages.dev` 这种子域，用后缀判断会把预览一起跳走 —— 和 `_redirects` 里写 `/*` 是同一个错误，只是换了层实现。

**二、`pathname + search` 要一起带过去。** 只跳 origin 的话，`/posts/a1c7e93f/?from=weibo` 会变成首页，外链全废。

**三、301 vs 308。** `Response.redirect()` 对非 GET 请求用 301，浏览器会把方法改成 GET —— 如果 Pages 项目后面挂了表单提交或 Webhook，那一跳就把 body 丢了。308 保留方法和 body，语义上才是真正「永久重定向」。

## 六、中间件会长大：no-transform、软 404、编码与 ETag

本站的 `_middleware.js` 写稿时有 152 行（2026-12-06 复测 172 行），跳转只占最后 8 行。其余全是「既然接管了所有响应，就顺手解决掉」的问题。这一段是这篇文最值钱的部分，因为每一条都是线上真踩出来的。

### 6.1 为什么要给 HTML 加 `no-transform`

Cloudflare 会往 HTML 里注入 `static.cloudflareinsights.com/beacon.min.js`（`type=module`）。国内这个域名会挂起，`defer/module` 脚本不完成 → `DOMContentLoaded` 永不触发 → 安知鱼主题的所有初始化（播放器、目录、中控台、懒加载）全不执行。表现是「页面出来了，但什么都不能点」。

响应带 `no-transform` 时 CF 不改写响应体，就不会注入。

`_headers` 里写了 HTML 的 `no-transform`，但有一条漏网：**任意不存在的路径返回的 404 响应**走的是默认 `no-store`，路径规则覆盖不到。所以中间件按 content-type 再兜一层：

```js
function noTransform(res) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('text/html')) return res;
  const cc = res.headers.get('cache-control') || '';
  if (cc.includes('no-transform')) return res;

  const headers = new Headers(res.headers);
  headers.set('Cache-Control', cc ? `${cc}, no-transform` : 'no-cache, no-transform');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
```

注意这里不能用 `new Response(res.body, res)` 的简写 —— 那样会把 `content-encoding` 剥掉，body 却仍是压缩后的字节，浏览器拿到一堆乱码。必须显式带 headers。

### 6.2 软 404 要纠正成真 404

`/404` 和 `/404.html` 是真实存在的静态文件，Pages 会按 200 返回（clean URL 把 `.html` 抹掉了）。后果有两个：搜索引擎把软 404 当正常页收录；`200 + max-age=0` 会进边缘缓存，发版后用户还可能看到旧的 404 页。

```js
const NOT_FOUND_PATHS = new Set(['/404', '/404.html']);

function as404(res) {
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store, no-transform');
  return new Response(res.body, { status: 404, statusText: 'Not Found', headers });
}
```

### 6.3 `no-transform` 把 CF 的自动压缩也禁掉了

这是连锁反应：`no-transform` 一加，CF 的 br/gzip 自动压缩跟着失效，HTML 从压缩后的约 25KB 变成 82KB 明文直传。只能在 Workers 里自己压。

这里有两个坑：

**坑一：Workers 里 `request` 的 `Accept-Encoding` 恒为 `"gzip"`**（runtime 已经改写过，判断不出真实客户端）。所以不能看它，文本响应一律 gzip —— CF 边缘会给不支持的客户端解掉。

**坑二：上游 body 有时已经是 gzip 但头被剥掉**。所以先看魔数再决定「只补头」还是「真压缩」：

```js
const GZIP_MAGIC = [0x1f, 0x8b];
const isGzip = bytes.length > 2 && bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1];
const body = isGzip ? bytes : await pipeThroughBytes(bytes, new CompressionStream('gzip'));
headers.set('Content-Encoding', 'gzip');

return new Response(body, {
  status: res.status, statusText: res.statusText, headers,
  encodeBody: 'manual',  // Workers 专有：告诉 runtime 别再压一遍
});
```

不加 `encodeBody: 'manual'`，runtime 会照着 `Content-Encoding` 再编码一次，客户端解一层出来还是乱码。

### 6.4 ETag 失效：改了代码，线上一直是老样子

这是在这套中间件上踩得最深的一个坑。中间件改写了 body 的编码，源站的 `ETag` / `Last-Modified` 还是按原始字节算的。客户端带着 `If-None-Match` 回来，静态服务回 304，边缘就把**旧正文**继续发给你 —— 表现是「代码改了，线上一直是老样子」，而且日志里什么异常都没有。

处理办法是两边都动手：

```js
// 响应侧：删掉不再代表最终字节的校验头
headers.delete('ETag');
headers.delete('Last-Modified');

// 请求侧：带条件头的请求剥掉再回源
async function fetchStatic(context) {
  const headers = new Headers(context.request.headers);
  if (!headers.has('if-none-match') && !headers.has('if-modified-since')) return context.next();
  headers.delete('if-none-match');
  headers.delete('if-modified-since');
  try {
    return await context.next(new Request(context.request.url, {
      method: context.request.method, headers,
    }));
  } catch {
    return context.next();
  }
}
```

如果你的中间件只做跳转，这段完全可以不管；但只要碰了 `body`，就必须一起处理。

### 6.5 合并文章留下的旧 URL

本站把两篇 DDR5 文章合并后，旧 URL 不能断（RSS 存档、搜索索引、别人贴的链接都可能指向它）。用同一份中间件顺手做精确映射：

```js
const MOVED_POSTS = {
  '/posts/e5a71b3c/': '/posts/9ac7ee97/',
  '/posts/e5a71b3c': '/posts/9ac7ee97/',
};

// 非 legacy host 分支开头
const moved = MOVED_POSTS[url.pathname];
if (moved) return Response.redirect(CANONICAL_ORIGIN + moved, 301);
```

**只做精确路径匹配，不做前缀匹配**，避免误伤正常的 `/posts/` 页面。两个变体都要写 —— 有人带尾斜杠有人不带，浏览器和搜索引擎都会用。

顺带一句：**不要用 `_redirects` 做这件事**。Hexo 会跳过 `_` 开头的文件，那份文件根本不会进 `public/`，写了等于没写。

## 七、验证矩阵

部署完先别急着在浏览器里点 —— 浏览器会缓存 301，改错了很难察觉。用 curl 一次性验完：

```bash
# 1. 生产 host 根路径：301 + location
curl -sI https://exia-blog.pages.dev/ | head -4

# 2. 生产 host 带 path 和 query：301 且两者都保留
curl -sI 'https://exia-blog.pages.dev/posts/a1c7e93f/?utm_source=x&a=1' | head -4

# 3. 正式域名：200，无 location（防循环）
curl -sI https://exia.dpdns.org/ | head -3

# 4. 正式域名真实文章：200
curl -sI https://exia.dpdns.org/posts/9ac7ee97/ | head -3

# 5. 预览部署：200 放行，未被误跳
curl -sI https://<hash>.exia-blog.pages.dev/ | head -3

# 6. 合并文章的旧 URL：301 到新 URL
curl -sI https://exia.dpdns.org/posts/e5a71b3c/ | head -4

# 7. 不存在的路径：404（软 404 纠正未被破坏）
curl -sI https://exia.dpdns.org/nope-xyz | head -3
```

期望结果：

| 请求 | 期望 |
|---|---|
| `pages.dev/` | `301`，`location: https://exia.dpdns.org/` |
| `pages.dev/posts/.../?x=1` | `301`，path 与 query 原样保留 |
| `exia.dpdns.org/` | `200`，无 `location` |
| 真实文章 | `200` |
| 预览部署 | `200`，不跳 |
| 合并旧 URL | `301` → `/posts/9ac7ee97/` |
| 不存在路径 | `404` |

第 5 条最容易忘。每次部署后顺手 curl 一次预览域名，能确认中间件没误伤。

## 八、七个后遗症

**1. 301 是「永久」，调试期用 302。** 浏览器对 301 的缓存没有过期时间，某些版本连清缓存都不一定干净。调规则时把 `status` 临时写成 302，确认逻辑对了再换回 301。

**2. dashboard 拖拽上传会静默丢掉整个 `functions/`。** 本站是 Direct Upload 项目，在 Cloudflare 控制台往里拖 `public/` 确实能更新静态文件，但**不编译 `functions/`** —— 301 和 `/api/fcircle` 会一起静默失效，页面还能开，只是跳转和接口全 404。唯一可靠的部署方式是：

```bash
npx wrangler pages deploy public --project-name=exia-blog --branch=main --commit-dirty=true
```

输出里必须有 `✨ Uploading Functions bundle` 这一行，才是 functions 真上传了的实证。

**3. 本地直传和 CI 会打架。** wrangler 直传后，如果 CI 用旧 commit 又部署一次，产物会被静默回滚（响应头突然变回旧值）。线上出现「明明改了却没生效」时，先确认生产部署对应哪个 commit，再怀疑配置。

**4. `_headers` 里不要写 `/*` 的 Cache-Control。** CF 对同名头是**追加**不是覆盖，`/*` 的规则会和路径规则拼成重复指令。按目录写。

**5. 中间件返回的 `Response` 不继承 `_headers`。** `_headers` 是在静态资源响应上加头，中间件里 `Response.redirect()` / `new Response()` 都是新建的，头要自己带。本站把跳转、no-transform、404、编码处理放在同一个函数里按顺序执行，就是为了不丢这些头。

**6. 改了 body 编码，ETag 必须删。** 见 6.4。只做跳转不会遇到，碰 body 一定会遇到。

**7. 「页面自己跳回上一页」不是 301 的锅。** 我排查过一个后退异常，最后定位到是 pjax 的弱网兜底定时器在 `popstate` 触发时误把用户送回上次点击的地址。诊断手法：用 CDP `Network.requestWillBeSent` 抓 `initiator.type=script`，如果跳转发自脚本而不是 `Response.redirect`，就该去查前端而不是中间件。

## 小结

- `_redirects` 是路径级规则，第一段写 host 会被当成路径，**静默失效**
- `/*` 能跳，但会连预览部署一起跳，等于没有预览环境
- 域级重定向只有两条路：账号级 Bulk Redirects（要 token、规则不在 Git 里），或者 Pages Functions 中间件（零授权、跟 commit 走）
- 中间件里精确匹配 host，别用后缀；带 `pathname + search`；非 GET 用 308
- 只要碰了 body，就要一起处理 `no-transform`、魔数判断编码、`encodeBody: 'manual'`、删 ETag/Last-Modified、剥条件请求头
- 301 会被浏览器永久缓存，调试期用 302
- 部署必须用 `wrangler pages deploy`，输出里要看到 `Uploading Functions bundle`

整站跳转逻辑不到 20 行，但省掉的是「改了域名权重还在旧地址上」这种半年后才会发现的问题。而中间件一旦接管所有响应，顺手解决的就不止是跳转 —— 本站的 no-transform、软 404、软压缩三个问题都是搭这班车一起修掉的。

跳过去的自有域用的是免费二级域，它在公共后缀列表里会让性能工具把两个样式表重复报成第三方请求，那笔账写在 [《免费域名的隐藏代价：公共后缀列表会渗进工具报表》](/posts/3ef9f176/)；本篇管的是 host 精确匹配，那篇管的是域名归属怎么被工具重新分组。
