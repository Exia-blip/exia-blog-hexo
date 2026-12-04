---
title: 'Cloudflare 往 HTML 塞了个脚本，DOMContentLoaded 再也没触发'
cover: /img/cover-2.jpg
description: 'Cloudflare 会自动往 HTML 注入 Web Analytics 的 beacon.min.js。国内访问时这个域名挂起，module 脚本不完成，DOMContentLoaded 就不触发，主题所有初始化跟着停摆。这篇记录怎么从响应层用 no-transform 阻断注入，以及为什么主题自身还要留三道启动兜底。'
keywords: Cloudflare, DOMContentLoaded, beacon, no-transform, 安知鱼, pjax, Web Analytics
categories:
  - 技术
tags:
  - Cloudflare
  - JavaScript
  - 故障排查
abbrlink: b8e4c6a2
date: 2026-12-04 22:55:00
main_color: '#b85c38'
---

页面看起来正常：HTML 出来了，样式在，文章能读。但目录不展开、播放器不动、控制台打不开、图片不懒加载。打开 DevTools 一看，主题初始化函数根本没执行。

根因不在主题代码里，在 HTML 响应体的最后一跳。

## 一、现象：只有真实浏览器导航才复现

用 `curl` 抓 HTML，干干净净，找不到任何可疑脚本。用浏览器打开同样的 URL，Elements 面板里 HTML 尾部多出一段：

```html
<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js"></script>
```

这是 Cloudflare 的 Web Analytics 注入。它在边缘改写响应体，`curl` 拿到的字节里没有，只有走真实浏览器导航时才出现——因为 CF 会根据请求特征决定是否注入。

问题的关键在于 `type="module"`。模块脚本默认 defer，而且**必须等它加载或失败，DOMContentLoaded 才会触发**。国内访问 `static.cloudflareinsights.com` 经常是连接挂起而不是快速失败，于是 DCL 一直不来。

主题 `main.js` 的初始化挂在 DCL 上：

```js
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", anzhiyuPageInit);
}
```

DCL 不来，什么都跑不起来。

## 二、先查注入源：不在本账号

第一反应是关掉 Cloudflare Web Analytics。但 token 反查不到这个站点——注入源不在当前账号的 Web Analytics 配置里，没法从控制台关。

这条路堵死后换了思路：**不追注入源，从响应层禁止任何改写**。

HTTP 有个现成的指令：`Cache-Control: no-transform`。它要求中间代理不得修改响应体。Cloudflare 遵守这个指令，带上它就不注入 beacon。

## 三、两层阻断：_headers 加中间件

第一层是 `public/_headers`，所有 HTML 目录都带 `no-transform`：

```
/
  Cache-Control: no-cache, no-transform, s-maxage=60

/posts/*
  Cache-Control: no-cache, no-transform, s-maxage=60
```

但这条规则覆盖不到「任意不存在的路径」。404 响应走的是另一套默认头（`no-store`），`_headers` 的路径规则匹配不上。而 404 页面同样会被注入，同样会挂住初始化。

所以第二层放在 `functions/_middleware.js`，按 content-type 兜底：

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

这里有个必须注意的写法：**不能用 `new Response(res.body, res)`**。那样会把 `content-encoding` 剥掉，body 却还是压缩后的字节，浏览器拿到的是一堆乱码。必须显式传 headers。

404 分支单独处理，顺便把软 404 纠成真 404：

```js
function as404(res) {
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store, no-transform');
  return new Response(res.body, { status: 404, statusText: 'Not Found', headers });
}
```

`/404` 和 `/404.html` 是真实存在的静态文件，Pages 会按 200 返回。两个后果：搜索引擎当正常页收录；`200 + max-age=0` 会进边缘缓存，发版后用户还可能看到旧的 404 页。

## 四、副作用：no-transform 也禁掉了 CF 的自动压缩

`no-transform` 不只是不让注入脚本，它把 Cloudflare 的 brotli/gzip 也一起关了。HTML 从压缩后的二十几 KB 变成 82KB 明文直传，回访也一样。

所以中间件还得自己做压缩。`shapeEncoding()` 的逻辑：

1. 只看文本类 content-type；已经有 `content-encoding` 的直接放行。
2. 取 body 字节，`< 512` 不压——gzip 头比省下的字节还大。
3. **先看魔数**判断上游 body 是不是已经是 gzip：

```js
const isGzip = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
const body = isGzip ? bytes : await pipeThroughBytes(bytes, new CompressionStream('gzip'));
```

Pages 静态服务有时给出的 body 已经是 gzip 但头被剥掉了。不看魔数就再压一遍，客户端解一层出来还是乱码。

4. 压缩后删掉源站的 `ETag` / `Last-Modified`，因为字节已经变了，旧校验器会让边缘回 304 发出缓存里的脏正文。
5. `encodeBody: 'manual'` 告诉 runtime「body 已经编码过，别再压」。不加这个，Workers 会照着 `Content-Encoding` 再编码一次。

还有一个反直觉的点：Workers 里 `request` 的 `Accept-Encoding` 恒为 `gzip`，runtime 已经改写过，判断不出真实客户端。所以不看它，文本响应一律 gzip，CF 边缘会给不支持的客户端解掉。

## 五、主题侧的三道兜底

响应层阻断是主修，但不能假设它永远有效——中间代理的行为不由我们完全控制。主题 `main.js` 尾部留了三层启动兜底：

```js
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", anzhiyuPageInit);
  document.addEventListener("readystatechange", () => {
    if (document.readyState === "interactive" && !window.__anzhiyuInited) {
      setTimeout(() => { if (!window.__anzhiyuInited) anzhiyuPageInit(); }, 300);
    }
  });
} else {
  anzhiyuPageInit();
}
setTimeout(() => {
  if (!window.__anzhiyuInited) anzhiyuPageInit();
}, 1500);
```

三道分别是：

| 触发条件 | 动作 |
|---|---|
| 正常 DCL | 立即初始化 |
| DCL 被挂起，但解析已到 interactive | 留 300ms 给后面的 defer 脚本，再启动 |
| 前两条都没触发 | 1500ms 强制兜底 |

`window.__anzhiyuInited` 标记防重复初始化——重复执行会挂两遍事件监听，播放器可能出现两个实例。

300ms 这个数字是权衡：等太久（原来试过 2 秒）用户会明显感到页面「死了一会儿」；太短则后面的 defer 脚本还没注册完就初始化了。

## 六、验证方式

这条问题 `curl` 查不出来，必须用真实浏览器导航。验证时看三件事：

- Response Headers 里 HTML 带 `no-transform`
- Elements 面板 HTML 尾部没有 `beacon.min.js`
- 控制台没有 `Uncaught`，`window.__anzhiyuInited === true`

另外记一个踩过的坑：中间件自己 gzip 的响应，curl 即使加 `--compressed` 也可能拿到未解压字节，中文看起来像乱码。验线上中文内容一律用浏览器读 `document.querySelector('h1').textContent`，别信 curl 的输出。

## 七、结论

这类故障的定位难点在于「页面看起来是好的」——只有交互功能缺失，而且缺的是一整组，很容易误判成主题升级坏了。

排查顺序：

1. 浏览器里确认哪些初始化没跑
2. 对比 curl 和浏览器的 HTML 字节差异
3. 检查 DCL 是否被第三方脚本拖住
4. 从响应头层阻断注入，而不是去找注入源开关

最后一层兜底留着是有价值的。缓存策略、代理行为、脚本加载顺序，任何一环都可能变；让初始化逻辑自己能启动，比依赖环境永远正常更稳。
