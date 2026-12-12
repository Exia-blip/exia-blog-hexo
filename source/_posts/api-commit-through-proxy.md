---
title: git push 被代理挡住，我改用 API 把三个文件塞进了 main
cover: /img/cover-4.jpg
description: '代理对 github.com 的 CONNECT 持续 502，但 api.github.com 正常。从凭据管理器取 token，用 blob/tree/commit/ref 四步 API 直接建提交，绕开 git 协议。记下 Node https 不走 http_proxy 的坑、API 返回体没有 data 包裹层，以及这条通道留下的同树不同 SHA 后遗症。'
keywords: git push, GitHub API, CONNECT 隧道, 代理, blob tree commit
categories:
  - 技术
tags:
  - 部署
  - CI
  - 方法论
abbrlink: e8a1b2c3
date: 2026-12-13 00:10:00
main_color: '#2a2a3a'
---

三篇文章写好了，闸门全绿，`git push` 连续五次报同一个错：

```
fatal: unable to access 'https://github.com/Exia-blip/exia-blog-hexo.git/':
CONNECT tunnel failed, response 502
```

不是凭据错，不是仓库权限错。是本机代理对 `github.com` 的上游隧道断了。

## 一、先分辨是本地配置还是上游故障

别急着重试。先测两个域名：

```bash
curl -sS -o /dev/null -w "%{http_code}\n" https://github.com       # 000，CONNECT 502
curl -sS -o /dev/null -w "%{http_code}\n" https://api.github.com   # 200
```

结论很清楚：git 协议走的 `github.com:443` CONNECT 被挡，HTTPS API 走的 `api.github.com:443` 正常。直连也试过，`github.com:443` 超时 21 秒。

代理端口会变（这次从 `61426` 换到 `64516`），但换端口没用——上游对那个主机就是不通。

## 二、token 不用重新申请

本机的 git 凭据管理器里已经存了可用的 token，没必要再走一遍申请流程：

```bash
git credential fill <<EOF
protocol=https
host=github.com

EOF
```

输出里的 `password=` 就是 token。用仓库 API 查权限，确认有 `push: true`：

```bash
curl -H "Authorization: Bearer $TOKEN" \
  https://api.github.com/repos/OWNER/REPO \
  | jq '.permissions'
```

这一步不能省。token 存在不代表有写权限，先确认再动手，免得建到一半才发现 403。

## 三、Node 的 https 不走 http_proxy

第一个坑：设置了 `https_proxy` 环境变量，Node 的 `https.request` **不会**自动走代理。它直连，然后超时。

得手动建 CONNECT 隧道：

```js
const http = require('http');
const https = require('https');
const tls = require('tls');

const proxy = new URL(process.env.https_proxy);
const connectReq = http.request({
  hostname: proxy.hostname,
  port: proxy.port,
  method: 'CONNECT',
  path: 'api.github.com:443',
});

connectReq.on('connect', (res, socket) => {
  const secure = tls.connect({ socket, servername: 'api.github.com' }, () => {
    https.request({
      hostname: 'api.github.com',
      path,
      method,
      headers,
      createConnection: () => secure,
      agent: false,
    }, onResponse).end();
  });
});
```

三个关键点：`CONNECT` 拿到裸 socket、`tls.connect` 时要传 `servername`（SNI，否则证书校验失败）、`https.request` 用 `createConnection` 复用这个 TLS socket 并关掉 `agent`。

## 四、API 返回体没有 data 包裹

第二个坑更小但更隐蔽。我的脚本一开始这么写：

```js
const ref = await api('GET', '/git/ref/heads/main');
const sha = ref.data.object.sha;   // TypeError: Cannot read properties of undefined
```

GitHub REST API 返回的**就是对象本身**，不是 `{ data: ... }` 结构。直接 `ref.object.sha`。这类错误一眼就能看出是包装层猜错了，不是接口不通——`undefined` 说明响应到了，只是取值的层级不对。

## 五、四步建一个提交

git push 是一个原子动作，API 要拆成四步：

```
1. POST /git/blobs        三个文件各建一个 blob（base64 内容）  → blob sha
2. POST /git/trees        以 main 当前 tree 为 base_tree，加三条 tree entry → 新 tree sha
3. POST /git/commits      message + 新 tree + parents:[当前 main HEAD] → commit sha
4. PATCH /git/refs/heads/main  { sha: 新 commit, force: false } → ref 更新
```

第 2 步的 `base_tree` 是关键：给一个已有 tree 的 sha，API 会在此基础上叠加变更，不用手工重建整棵目录树。第 4 步的 `force: false` 是保险——如果这一步之前有人推了新提交，ref 更新会被拒，不会静默覆盖别人的工作。

blob 内容用文件真实字节：

```js
content: fs.readFileSync(path).toString('base64'),
encoding: 'base64',
```

`mode` 用 `100644`，`type` 用 `blob`。

## 六、留下的后遗症

提交成功，远端 ref 指向 `5eafdc3`，Deploy 和 Cache Purge 都触发了，三篇线上 200。

但本地 `git status` 显示 `ahead 1, behind 1`。原因是这条 API 通道建的 commit，和本地那条 `c20886b`，**树完全一样**（都是 `a14b1f40`），commit 对象却不同——作者时间戳、提交顺序、父提交的写法都不一致，SHA 自然对不上。

Git 判断分叉看的是 commit 图，不是树内容。两个 commit 指向同一棵树 Git 照样判分叉。

这个后遗症的处理写在[《两棵树一模一样，Git 却说我们分叉了》](/posts/f93d4e51/)。下一次代理再断，要不要用这条通道，先权衡这个清理成本。

代理故障期间先分清 `github.com` 和 `api.github.com` 谁断了，这条判据在[总纲](/posts/91bbdc4e/)的部署章节能直接复用。token 权限的边界另见[《我给了它 Actions 读写权限，它把我的部署关掉了》](/posts/f1509579/)。
