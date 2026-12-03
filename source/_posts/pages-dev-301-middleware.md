---
title: pages.dev 跳自有域名，为什么 _redirects 不管用
cover: /img/cover-3.jpg
description: Cloudflare Pages 的 _redirects 只认路径不认 host。照官方示例把 pages.dev 整站 301 到自己的域名，部署日志一片绿，访问却纹丝不动。这篇把原因、验证方法和 Functions 中间件写法一次讲清。
keywords: Cloudflare Pages, _redirects, 301重定向, Pages Functions, middleware, 自定义域名, domain-level redirect
categories:
  - 技术
tags:
  - Cloudflare
  - 部署
  - 踩坑
abbrlink: a1c7e93f
date: 2026-12-04 01:10:00
updated: 2026-12-04 01:10:00
top_group_index: 7
main_color: '#2f6f92'
---

给博客绑了自定义域名之后，第一件想做的事通常是把 `xxx.pages.dev` 整站 301 到自己的域名：搜索引擎只收一个版本，外链权重不分散，别人从预览链接点进来也能落到正式站。

听起来是两行配置的事。事实上绝大多数人会卡在同一个地方。

## 现象

在仓库根目录放一个 `_redirects`：

```text
https://exia-blog.pages.dev/*  https://exia.dpdns.org/:splat  301
```

推上去，部署成功，日志里没有任何警告。然后：

```bash
curl -sI https://exia-blog.pages.dev/ | head -5
```

```text
HTTP/2 200
content-type: text/html; charset=utf-8
cache-control: public, max-age=0, must-revalidate
```

没有 `location` 头，没有 301，还是 200。换个路径、加 `?a=1`、清缓存、换浏览器，全都一样。

## 原因：`_redirects` 的第一段被当作路径

Pages 的 `_redirects` 语法是：

```text
源  目标  状态码
```

其中**源只能是路径**，比如 `/old/*`、`/blog/:slug`。它没有 host 的概念 —— 因为一个 Pages 项目可能挂在 `xxx.pages.dev`、某个 Pages 自定义域、以及一堆 `<hash>.xxx.pages.dev` 预览域上，规则表在边缘节点是**按路径索引**的，请求进来时 host 早就被摘掉了。

所以 `https://exia-blog.pages.dev/*` 这一整串会被当成一个以 `https://` 开头的路径前缀。而真实请求的路径是 `/`、`/posts/xxx/`，永远不可能匹配。**它不报错，只是永远不命中。**

这一点官方文档写得很含糊（只说 "domain-level redirects are not supported"），实测最直接的证据是：同样的规则改成 `/*` 就立刻生效 —— 因为那一版是真的写了路径。

```text
/*  https://exia.dpdns.org/:splat  301
```

但这行有个新问题：它会把**预览部署**也一起跳走。你推一个分支想看 `<hash>.exia-blog.pages.dev` 的效果，结果被弹回正式站，预览功能等于废了。而 `_redirects` 又没法写「只匹配生产 host」——回到同一个死结。

## 两条能走的路

| 方案 | 规则写在哪 | 需要什么权限 | 跟仓库走吗 |
|---|---|---|---|
| Bulk Redirects | Cloudflare 账号的规则列表 | 账号级 API token：`Bulk URL Redirects: Edit` + `Filter Lists: Edit` | 否 |
| Pages Functions `_middleware.js` | 仓库 `functions/` 目录 | 无额外权限，跟 `wrangler pages deploy` 一起上传 | 是 |

Bulk Redirects 是「正规」的域级重定向方案，能精确匹配 host，控制台点几下就行。但它有两个现实问题：规则漂在账号里，不在 Git 里，换个人接手根本不知道有这条规则；而且如果你用 CI 部署，token 通常只给了 Pages 权限，调 Bulk Redirects 接口会直接 `Authentication error`。

对个人博客来说，Functions 中间件更划算：规则是代码，跟着 commit 走，能 review，能回滚。

## 实现

在仓库根目录（**不是** `public/`，wrangler 只认命令执行处的 `functions/`）建一个文件：

```text
functions/
└── _middleware.js
```

```js
// functions/_middleware.js
const LEGACY_HOST = 'exia-blog.pages.dev';
const CANONICAL_ORIGIN = 'https://exia.dpdns.org';

export async function onRequest(context) {
  const url = new URL(context.request.url);

  // 只精确匹配生产 host。预览部署、新域名、将来的其他 host 一律放行
  if (url.hostname !== LEGACY_HOST) {
    return context.next();
  }

  const target = CANONICAL_ORIGIN + url.pathname + url.search;

  // GET/HEAD 用 301（可缓存、传权重）；
  // 其他方法用 308，避免浏览器把 POST 降级成 GET 把请求体丢掉
  const method = context.request.method;
  const status = method === 'GET' || method === 'HEAD' ? 301 : 308;

  return Response.redirect(target, status);
}
```

三个细节值得单独说。

**一、`url.hostname !== LEGACY_HOST` 必须是全等，不能写 `endsWith('.pages.dev')`。**
预览部署的域名是 `d5707e26.exia-blog.pages.dev` 这种子域，用后缀判断会把预览一起跳走 —— 和 `_redirects` 里写 `/*` 是同一个错误，只是换了层实现。

**二、`pathname + search` 要一起带过去。**
只跳 origin 的话，`/posts/a1c7e93f/?from=weibo` 会变成首页，外链全废。

**三、301 vs 308。**
`Response.redirect()` 对非 GET 请求用 301，浏览器会把方法改成 GET —— 如果你的 Pages 项目后面还挂了表单提交或 Webhook，那一跳就把 body 丢了。308 保留方法和 body，语义上才是真正「永久重定向」。

## 验证

部署完先别急着在浏览器里点，浏览器会缓存 301，改错了很难察觉。用 curl：

```bash
# 生产 host：应该有 location，301
curl -sI https://exia-blog.pages.dev/posts/a1c7e93f/?from=x | head -6

# 正式域名：应该 200，且没有 location
curl -sI https://exia.dpdns.org/ | head -3

# 预览部署：应该 200，不跳
curl -sI https://d5707e26.exia-blog.pages.dev/ | head -3
```

期望输出：

```text
HTTP/2 301
location: https://exia.dpdns.org/posts/a1c7e93f/?from=x
```

```text
HTTP/2 200
（无 location）
```

第三条最容易忘。每次部署后顺手 curl 一次预览域名，能确认中间件没误伤。

## 三个后遗症

**1. 301 是「永久」，调试期用 302。**
浏览器对 301 的缓存没有过期时间，某些版本连清缓存都不一定干净。调规则的时候把 `status` 临时写成 302，确认逻辑对了再换回 301。

**2. 中间件接管之后，`_headers` 里的规则不一定还符合预期。**
`_headers` 是在静态资源响应上加头，中间件返回的 `Response` 是新建的，头要自己带。这个项目里中间件不只是做跳转，还给所有 HTML 补了 `no-transform`（防 Cloudflare 往页面里注 beacon 脚本），两者是在同一个函数里按顺序处理的 —— 一旦你把跳转逻辑拆到另一个中间件，注意别把 `Cache-Control` 弄丢。

**3. 改了 body 编码，ETag 就失效了。**
这是我在这套中间件上踩得最深的一个坑：因为要接管压缩（`no-transform` 会连 Cloudflare 的 br/gzip 一起禁掉），中间件会自己 gzip 一遍 body，但源站返回的 `ETag` / `Last-Modified` 还是按原始字节算的。客户端带着 `If-None-Match` 回来，静态服务回 304，边缘就把**旧正文**继续发给你 —— 表现是「代码改了，线上一直是老样子」。处理办法是在中间件里删掉 `ETag` 和 `Last-Modified`，并且把带条件头的请求剥干净再回源。

如果你的中间件只做跳转，这段可以完全不管；但只要碰了 `body`，就必须一起处理。

## 小结

- `_redirects` 是路径级规则，第一段写 host 会被当成路径，**静默失效**
- `/*` 能跳，但会连预览部署一起跳
- 域级重定向只有两条路：账号级 Bulk Redirects，或者 Pages Functions 中间件
- 中间件里精确匹配 host，别用后缀；带 `pathname + search`；非 GET 用 308
- 301 会被浏览器永久缓存，调试期用 302

整站不到 20 行代码，但省掉的是「改了域名权重还在旧地址上」这种半年后才会发现的问题。
