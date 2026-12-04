---
title: '在 Pages Functions 里手撸 ETag 和条件请求'
cover: /img/cover-2.jpg
description: '给响应做了 gzip 之后，源站的 ETag 就不再代表最终字节。不处理条件请求，边缘会拿旧 ETag 校验出 304，继续发缓存里的旧正文——表现为改了代码线上一直不生效。这篇记录压缩魔数判断、encodeBody manual、304 剥头与 404 纠偏的完整链路。'
keywords: Cloudflare Pages, Pages Functions, ETag, gzip, 304, encodeBody, Workers
categories:
  - 技术
tags:
  - Cloudflare
  - HTTP
  - 故障排查
abbrlink: c9f1a3d7
date: 2026-12-04 23:00:00
main_color: '#4a6fa8'
---

静态站点的缓存通常不需要动脑子：文件名带 hash，响应头给 immutable，剩下的交给 CDN。但当你在 Pages Functions 里**改写响应体**之后，这套默认逻辑就会开始骗你。

本站的中间件做了四件事：pages.dev 的 301、HTML 补 `no-transform`、软 404 纠偏、文本响应 gzip。后面两件都改了 body，于是带出一串 HTTP 语义问题。

## 一、问题：ETag 描述的是哪一个 body？

源站静态文件有自己的 ETag，描述的是未压缩的原始字节。中间件把 body gzip 之后，最终发出去的字节完全不同，但直接透传响应头的话，ETag 还是那个旧值。

后果分两层：

- 浏览器下次带 `If-None-Match: <旧 ETag>` 来，静态服务比对原始字节没变，回 304。
- CF 边缘拿到 304，继续用它缓存里的旧正文——而那份正文可能是上一次部署前的版本。

表现就是：**明明部署成功了，线上代码一直是旧的**。

同理 `Last-Modified` 也要删。注释里写得很直白：

```js
// 我们改了 body 的编码，源站的 ETag/Last-Modified 不再代表最终字节。
// 留着它们会让 CF 边缘拿旧 ETag 校验出 304，继续发缓存里的旧（脏）正文。
headers.delete('ETag');
headers.delete('Last-Modified');
```

## 二、入口处的条件请求也要剥

光删响应头不够。请求侧如果带着条件头进来，`context.next()` 拿到的就是 304，而 304 是没有 body 的——中间件根本没东西可压。

`fetchStatic()` 在回源前把条件头剥掉：

```js
async function fetchStatic(context) {
  const req = context.request;
  const headers = new Headers(req.headers);
  if (!headers.has('if-none-match') && !headers.has('if-modified-since')) return context.next();
  headers.delete('if-none-match');
  headers.delete('if-modified-since');
  try {
    return await context.next(new Request(req.url, { method: req.method, headers }));
  } catch {
    return context.next();
  }
}
```

带条件头的请求强制走一次完整 200，拿回真实字节再压缩。代价是失去 304 的带宽节省，换的是正确性——对一个访问量不大的个人站，这个交易很划算。

`try/catch` 的 fallback 是为了防止某些环境下重建 `Request` 失败，退回原始请求总比整站 500 好。

## 三、gzip：别信 Accept-Encoding

Workers runtime 会把 request 的 `Accept-Encoding` 改写成 `gzip`。你判断不出真实客户端支持什么，所以这个头在 Workers 里没有参考价值。

中间件的策略是**文本响应一律自己 gzip**，CF 边缘负责给不支持的客户端解掉。

判断哪些响应要压：

```js
const COMPRESSIBLE = /^(?:text\/|application\/(?:json|javascript|xml|xhtml\+xml))/i;

const h = res.headers;
if (h.get('content-encoding')) return res;
if (!res.body || res.status === 204 || res.status === 304) return res;
if (!COMPRESSIBLE.test(h.get('content-type') || '')) return res;
```

已经有 `content-encoding` 的放行，204/304 没有 body，二进制资源跳过。

`Content-Length` 必须删——压缩后长度变了：

```js
headers.delete('Content-Length');
```

`Vary` 要补 `Accept-Encoding`，否则边缘可能把一个客户端的压缩版本发给另一个客户端：

```js
const vary = headers.get('Vary');
if (!vary) headers.set('Vary', 'Accept-Encoding');
else if (!/accept-encoding/i.test(vary)) headers.set('Vary', `${vary}, Accept-Encoding`);
```

## 四、魔数判断：上游可能已经压过了

Pages 静态服务有时给出的 body 已经是 gzip 字节，但 `content-encoding` 头被剥掉。这时候再压一遍，客户端解一层还是乱码。

所以看魔数：

```js
const GZIP_MAGIC = [0x1f, 0x8b];
const bytes = new Uint8Array(await res.arrayBuffer());
const isGzip = bytes.length > 2 && bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1];
const body = isGzip ? bytes : await pipeThroughBytes(bytes, new CompressionStream('gzip'));
headers.set('Content-Encoding', 'gzip');
```

`pipeThroughBytes` 把 `CompressionStream` 的输出流再读回字节：

```js
async function pipeThroughBytes(bytes, stream) {
  const body = new Response(bytes).body.pipeThrough(stream);
  return new Uint8Array(await new Response(body).arrayBuffer());
}
```

小文件不值得压：

```js
if (bytes.length < 512) {
  return new Response(bytes, { status: res.status, statusText: res.statusText, headers });
}
```

gzip 头本身十几字节，加上压缩表，太小的文件压完反而更大。

## 五、encodeBody: 'manual'

这是 Workers 专有字段，最容易漏：

```js
return new Response(body, {
  status: res.status,
  statusText: res.statusText,
  headers,
  encodeBody: 'manual',
});
```

加上它，runtime 才知道 body 已经是编码后的字节，不要再压一次。不加的话，它照着 `Content-Encoding: gzip` 再编码一遍，客户端解开一层还是压缩字节——浏览器显示乱码或 JS 直接语法错误。

同一个坑在 `noTransform()` 里也存在，只是方向相反：

```js
// 不能用 new Response(res.body, res) —— 那样会把 content-encoding 剥掉，
// body 却仍是压缩后的字节，浏览器拿到的就是一堆乱码。必须显式带 headers。
return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
```

两处都强调「body 和 header 必须一起改」，不能只改一边。

## 六、软 404 纠偏

`/404` 和 `/404.html` 是真实存在的静态文件，Pages 会按 200 返回（clean URL 把 `.html` 抹掉）。两个后果：

1. 软 404 会被搜索引擎当正常页收录；
2. `200 + max-age=0` 会进边缘缓存，发版后用户还可能看到旧的 404 页。

中间件统一纠成真 404：

```js
const NOT_FOUND_PATHS = new Set(['/404', '/404.html']);
function as404(res) {
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store, no-transform');
  return new Response(res.body, { status: 404, statusText: 'Not Found', headers });
}
```

`no-store` 很关键——404 页面绝不能进缓存，否则修好之后用户还会看到旧的。

## 七、301 与 308 的选择

pages.dev 跳正式域名时，方法不同状态码不同：

```js
const status = method === 'GET' || method === 'HEAD' ? 301 : 308;
```

GET/HEAD 用 301，可缓存、传权重；其他方法用 308，避免浏览器把 POST 降级成 GET。

还有一个必须精确匹配的细节：

```js
// 只精确匹配生产 host。预览部署是 <hash>.exia-blog.pages.dev 这类子域，
// 一旦用 endsWith('.pages.dev') 之类的前缀判断，以后想看新版效果就没入口了。
if (url.hostname !== LEGACY_HOST) { ... }
```

用后缀匹配会把预览部署也跳走，等于自断后路。

## 八、验证时的坑

curl 验证这条链路有两个陷阱：

- 中间件自己 gzip 的响应，curl 即使加 `--compressed` 也可能拿到未解压字节，中文看起来像乱码。验中文内容用浏览器读 DOM，别信 curl 输出。
- 裸 URL 会命中旧的边缘缓存，带 `?v=<hash>` 的才是新文件。判断部署是否生效，先看 HTML 里实际引用的地址。

## 九、结论

在边缘改写响应体，看似只是加几行中间件，实际上把缓存校验、内容编码、状态码三套 HTTP 语义都牵动了。最小的一致性检查：

| 改了什么 | 必须同步处理 |
|---|---|
| body 编码 | `Content-Encoding` / `Content-Length` / `Vary` / `encodeBody` |
| body 字节 | `ETag` / `Last-Modified` |
| 请求条件头 | 剥 `If-None-Match` / `If-Modified-Since` |
| 404 状态 | `no-store` + 真 404 |
| host 跳转 | 精确匹配 + 301/308 区分 |

少一行不一定马上报错，更常见的表现是「有时候是旧的」——这种问题排查起来比重度故障还费时间。
