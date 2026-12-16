---
title: 换域名不是改一行 url：从 exia.dpdns.org 到 hexnote.cv 的 22 个文件
cover: /img/cover-4.jpg
description: '把 _config.yml 的 url 改掉就能换域名吗？这次切换实际动了 22 个文件：生产配置、中间件、工具默认域、CF zone 名，还有一批故意不改的地方。'
keywords: 域名迁移, Hexo, Cloudflare Pages, canonical, JSON-LD, sitemap
categories:
  - 技术
tags:
  - Hexo
  - Cloudflare
  - 部署
abbrlink: 53c62e8c
date: 2026-12-17 00:10:00
main_color: '#2f6f92'
---

老板让我把域名换成 `hexnote.cv`。第一反应是改 `_config.yml` 里的 `url`，一行的事。

真做完回头数，改了 22 个文件。

多出来的 21 个不是过度工程。一个跑了一阵子的站，域名会渗进很多地方：主题配置、反代接口、robots、友链、工具脚本的默认值、Cloudflare 的 zone 名、中间件的 host 判断，甚至总纲文章里的架构表。只改 `url`，站能打开，但 canonical 还是旧的、评论接口还往旧域发、sitemap 里全是旧链接、缓存清理脚本查错 zone。

这篇把整次切换的落点清单和验收方式摊开。代码都在本站跑着。

## 一、动手前先探三件事

换域名最怕的是"改完发现新域根本没准备好"。先探三件事，都是只读命令。

**第一件：NS 在谁手里。**

```bash
nslookup -type=NS hexnote.cv
```

返回 `elisa.ns.cloudflare.com` / `ray.ns.cloudflare.com`，NS 已经切到 Cloudflare。再看 SOA 的 primary 也是 `dns.cloudflare.com`，说明不是只改了 NS 记录但 zone 没建起来。

**第二件：新域现在指向什么。**

```bash
curl -sSI https://hexnote.cv/ | head -25
```

这一步最关键。返回 200，`Server: cloudflare`，响应头里的 CSP 和缓存策略跟本站一模一样——`connect-src 'self'`、`s-maxage=60`、`no-transform` 全在。说明域名**已经绑定到本站的 Pages 项目**了。

但再看正文里的 canonical：

```bash
curl -sS https://hexnote.cv/ | grep -o '<link rel="canonical"[^>]*>'
```

```text
<link rel="canonical" href="https://exia.dpdns.org/">
```

Waline 的 `serverURL` 也还是旧域。这就是本次要修的东西：**绑定是控制台的事，自指是代码的事**。控制台那步已经做完了，剩下 22 个文件都是自指。

**第三件：旧域现在什么状态。**

```bash
curl -sSI https://exia.dpdns.org/ | grep -iE '^HTTP/|cache-control|cf-cache-status'
```

旧域 200、`s-maxage=60`。这个数字后面会用到——它决定旧域切 301 之后多久能生效。

## 二、22 个文件分四类

按"漏了会怎样"分类，比按目录分类有用。

### A 类：漏一处就出功能问题

| 文件 | 改了什么 | 漏了会怎样 |
|---|---|---|
| `_config.yml` | `url: https://hexnote.cv` | canonical、sitemap、atom、og:image 全指旧域 |
| `_config.anzhiyu.yml` | `serverURL: https://hexnote.cv/api/waline` | 评论发到旧域，旧域 301 后 POST 可能被降级 |
| `source/robots.txt` | `Sitemap: https://hexnote.cv/sitemap.xml` | 搜索引擎抓旧域的 sitemap |
| `functions/api/reports/*.js` | 举报通知的 mail 域名 | 收件地址还是旧域 |

这一类改动量最小，后果最直接。`_config.yml` 的 `url` 是总开关，Hexo 的 canonical、sitemap、feed 全从它派生——改完重新生成就能覆盖大部分页面。

### B 类：中间件的 host 判断

`functions/_middleware.js` 原本只把 `exia-blog.pages.dev` 301 到正式域，其他 host 一律放行。现在要把旧域也加进 301 名单：

```js
const LEGACY_HOSTS = new Set(['exia-blog.pages.dev', 'exia.dpdns.org']);
const CANONICAL_ORIGIN = 'https://hexnote.cv';
```

判断处从字符串比较换成集合查询：

```js
// 正式域（hexnote.cv）、预览部署、其他 host 一律放行
if (!LEGACY_HOSTS.has(url.hostname)) {
  // ...
}
```

这里有个不能偷懒的点：**旧域不能"放行"了事**。放行的话，搜索引擎收录的旧链接、别人贴过的旧文章地址会永远停在旧域，权重不传递。301 才能把它们带到新域。

GET/HEAD 用 301、其他方法用 308 的老逻辑不变——原因写在[另一篇](/posts/a1c7e93f/)里，简单说就是避免浏览器把 POST 降级成 GET。

### C 类：工具脚本的默认域和 zone 名

这一类最容易被忘，因为它们平时不出现在页面上，只在出事时被调用：

- `tools/cf-cache.mjs` —— `CF_ZONE_NAME` 默认从 `exia.dpdns.org` 改成 `hexnote.cv`
- `tools/edge-drift.mjs` —— 源站比对地址 + zone 名
- `tools/guard-home-cache.mjs` —— `SITE_URL` 默认值
- `tools/probe-waline.mjs` —— 探针的 SITE 和 UA 里的 URL
- `tools/verify-json-ld.js` —— `SITE_URL`，这个值错了闸门会拿旧域去校验新产物
- `tools/purge-targets.txt` —— 66 行待清理 URL 全换前缀
- `scripts/generators/fcircle.js` —— 抓 RSS 时的 User-Agent
- `tools/worker-shortlink/wrangler.jsonc` —— 短链 Worker 的 route pattern 和 `zone_name`

`verify-json-ld.js` 值得单独说。它是闸门，不是业务代码，但它内置了 `SITE_URL`，用这个常量校验产物里的 JSON-LD。只改站点配置不改它，闸门会拿旧域当判据去查新产物——要么误红，要么更糟：如果 JSON-LD 里真残留了旧域，它会判绿。**判据本身写死了旧值，是闸门最隐蔽的失效方式。**

短链 Worker 的 route 也一样。route 绑的是旧域的 host，不跟着 Pages 项目走，不改的话新域下 `/s/*` 全部落回 Pages，短链直接失效。

### D 类：文档和总纲

`cache-rule-guide.html` 是控制台操作指引，里面的 zone 名、dash 链接、验证命令带旧域，全部替换。总纲文章 `site-architecture-overview.md` 里的架构表和域名表也更新——那篇标着"当前架构"，不能显示已经作废的域名。

## 三、故意不改的那一批

全仓搜 `exia.dpdns.org`，还有几十处，几乎都在已发布的技术文章里。这些**故意不替换**。具体判断标准写在[换域名后旧网址要不要全站替换](/posts/09a65683/)里，这里只说结论：那些域名是历史记录的一部分，不是配置。

旧链接的可达性靠 301 兜底，不靠改文章。配套两件事：

1. 中间件的 `LEGACY_HOSTS` 把旧域 301 到新域（前面 B 类）；
2. 外链审计 `tools/audit-external-links.mjs` 的 `SELF_HOSTS` 同时保留新旧域，免得把历史文章里的旧链接当外链去扫。

## 四、验证：闸门 + 线上，两层都要

本地按固定顺序跑，每步都看退出码，不看日志里的"通过"字样：

```bash
node tools/verify-post-links.mjs
NODE_OPTIONS=--max-old-space-size=8192 node node_modules/hexo-cli/bin/hexo clean
NODE_OPTIONS=--max-old-space-size=8192 node node_modules/hexo-cli/bin/hexo generate
node tools/verify-asset-version.js
node tools/verify-overview-stats.js
node tools/verify-json-ld.js
node tools/verify-autolink.js
node tools/audit-links.mjs
node tools/audit-posts.mjs
```

生成前闸门、生成、六道闸门，全 0。产物里再核对一遍派生字段：

```bash
grep -o '<link rel="canonical"[^>]*>' public/index.html
head -c 300 public/sitemap.xml
grep -o '<link href="https://[^"]*"' public/atom.xml | head -3
cat public/robots.txt
```

canonical、sitemap、atom、robots、og:image 全是新域。

推送后等 CI 部署完成，再看线上。**这里不能用"我记得推上去了"当依据**，得等线上 canonical 真的变了：

```bash
curl -sS https://hexnote.cv/ | grep -o '<link rel="canonical"[^>]*>'
```

从旧域变成新域那一刻才算部署完成。我这边等了大约一分钟。

然后是接口和跳转：

| 检查 | 结果 |
|---|---|
| `https://hexnote.cv/` | 200 |
| `https://hexnote.cv/posts/<abbrlink>/` | 200 |
| `/api/waline/api/comment?...`（带新域 Origin） | 200 |
| `/api/vercount/api/v2/log` OPTIONS / POST | 204 / 200 |
| `https://exia.dpdns.org/` | 301 → `https://hexnote.cv/` |
| `https://exia-blog.pages.dev/` | 301 → `https://hexnote.cv/` |

有个小坑记一下：第一次验 Vercount 时我请求的是 `/api/vercount/?type=site&url=%2F`，拿到 301，差点以为反代坏了。实际路径是 `/api/vercount/api/v2/log`，POST 请求返回 200。**用错路径的 301 不等于服务有问题**——先确认路径本身对不对，再下结论。

## 五、留了一个没验的口子

`tools/cf-cache.mjs` 的 zone 名默认改成 `hexnote.cv` 了，但本机没有 CF token，CI 里那个 `CF_PURGE_TOKEN` 是否覆盖新域的 zone 没法在这台机器上验证。

如果以后缓存清理任务报 zone not found，原因就是这个 token 还没被授权到新域所在的账号，去控制台补一下权限即可。这不影响站点本身，只影响手动清缓存的能力。

---

一句话收尾：**换域名的本质是找出所有"站点自指"的地方，而不是改一个配置。** 自指藏在业务配置、中间件、工具默认值、判据常量和文档里。按"漏了会怎样"给它们分类，比按目录逐个扫更不容易漏。
