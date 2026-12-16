---
title: 换域名后，旧文章里的旧网址要不要全站替换
cover: /img/cover-1.jpg
description: '全仓 sed 一遍最省事，也最容易把历史记录改失真。域名切换时配置里的旧域必须清零，文章正文里的旧域反而要留着——分界线在哪，怎么验证自己没搞反。'
keywords: 域名迁移, 301重定向, 内容迁移, 判据, 外链审计
categories:
  - 技术
tags:
  - 方法论
  - 部署
abbrlink: 09a65683
date: 2026-12-17 00:20:00
main_color: '#3b4252'
---

换完域名，全仓搜一遍旧域名，看到几十处残留，手会痒。

`sed -i 's/old.com/new.com/g' $(grep -rl old.com .)` 一条命令搞定，看着干净。但这次我故意没这么做，而且事后验证了"没全换"是对的。

这篇讲那条分界线画在哪，以及怎么知道自己是故意不换、而不是忘了换。

## 一、两种"旧域"，命运相反

同样一串 `exia.dpdns.org`，出现在不同地方，处理方式完全相反。

**运行时会读的，必须清零。** `_config.yml` 的 `url`、主题的 `serverURL`、`robots.txt`、中间件的 host 集合、工具脚本的默认域和 zone 名、短链 Worker 的 route——这些代码会执行，读到的旧值会变成真实的错误行为：canonical 指错、评论发错、缓存清错 zone、短链失效。完整的落点清单在[换域名不是改一行 url](/posts/53c62e8c/)里。

**文章正文里的，保留。** 它们不是配置，是记录和示例。

区分方法很简单：**问一句"这个值会被程序读吗"**。会，就改；不会，就不动。

## 二、为什么文章里的旧域不能改

三条理由，每条都是具体的。

**第一，论点依赖旧域。** 站上那篇讲公共后缀列表的文章，核心结论是"因为 `dpdns.org` 在 PSL 里，所以 `exia.dpdns.org` 才是可注册域"。把它替换成 `hexnote.cv`，这句话变成"因为 dpdns.org 在 PSL 里，所以 hexnote.cv 是可注册域"——逻辑直接断了。

**第二，命令示例是历史事实。** 技术文章里的 `curl https://exia.dpdns.org/...` 是当时排查时真的跑过的地址，连同输出一起记录。改写地址等于伪造实验记录。

**第三，改了反而增加维护负担。** 假设真全站替换了，下次再换域名怎么办？再来一次全仓 sed，然后把已经失真的历史继续失真下去。

## 三、那旧链接的访问怎么办

靠 301，不靠改文本。

`functions/_middleware.js` 里：

```js
const LEGACY_HOSTS = new Set(['exia-blog.pages.dev', 'exia.dpdns.org']);
const CANONICAL_ORIGIN = 'https://hexnote.cv';

// ...
if (!LEGACY_HOSTS.has(url.hostname)) {
  // 新域正常服务
} else {
  const status = method === 'GET' || method === 'HEAD' ? 301 : 308;
  return Response.redirect(CANONICAL_ORIGIN + path + url.search, status);
}
```

搜索引擎收录的旧 URL、别人收藏的旧链接、文章里写过的旧地址，全部自动落到新域。权重传递，访客不丢。

**GET/HEAD 用 301、其他方法用 308** 是硬要求。301 会被浏览器把 POST 改成 GET，评论提交、举报这类请求打到旧域就废了。308 保留方法。这套逻辑的完整由来在[pages.dev 跳自有域名](/posts/a1c7e93f/)那篇里。

边缘缓存要留意：旧域首页带 `s-maxage=60`，切 301 后最多一分钟生效。验的时候别因为第一次还是 200 就以为中间件没部署。

## 四、配套：让审计工具认识两个域名

全站巡检里有个外链审计 `tools/audit-external-links.mjs`，会扫产物里所有外部链接。它的 `SELF_HOSTS` 必须同时列新旧域：

```js
const SELF_HOSTS = new Set([
  'hexnote.cv',
  // 旧域保留：历史文章里还有指向它的绝对链接，301 后仍是自家地址
  'exia.dpdns.org',
  'exia-blog.pages.dev',
]);
```

只写新域会怎样？审计把文章里的旧域绝对链接当外链，发起跨站请求，拿到 301 后再跟到新域。不会报死链，但结果里多一堆噪音，而且"外链数"这个指标突然虚高，以后真有外链劣化时反而不容易看出来。

**判断"自家"的标准是归属，不是当前域名。** 旧域 301 到新域之后，它还在我们控制之下，就是自家。

## 五、怎么验证自己没搞反

两个反向检查，缺一不可。

**检查一：运行时配置里搜不到旧域。**

```bash
grep -rn 'exia\.dpdns\.org' \
  _config.yml _config.anzhiyu.yml \
  functions/ tools/ scripts/ \
  source/robots.txt source/_data/ source/link/
```

应该只剩两处有意的引用：中间件的 `LEGACY_HOSTS` 和审计工具的 `SELF_HOSTS`。出现在别处就是漏改。

**检查二：文章正文里还能搜到旧域。**

```bash
grep -rl 'exia\.dpdns\.org' source/_posts/*.md | wc -l
```

如果变成 0，说明手滑全替换了。历史记录没了。

**再加一层线上验收**：旧域 301、新域 200、接口全通。这三件事同时成立，才说明"改配置的改对了，不改文章的也没碍事"。

```bash
curl -sSI https://exia.dpdns.org/ | grep -iE '^HTTP/|^location:'
# HTTP/1.1 301 Moved Permanently
# Location: https://hexnote.cv/

curl -s -o /dev/null -w '%{http_code}\n' https://hexnote.cv/
# 200
```

## 六、一句话规则

**代码里的旧域是 bug，文章里的旧域是史料。**

前者要清零，后者要保留，中间靠 301 连接。分界线不是"这个字符串是不是旧域名"，而是"它会不会被程序执行"。
