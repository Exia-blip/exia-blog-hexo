---
title: '一个博客的体检报告：第一号'
cover: /img/cover-1.jpg
description: '死链、缓存头、体积、安全头、CI 时长——给站做一次全面检查，把结果留成系列第一篇。这不是优化记录，是体检记录：只报告数字和判定，不动手改。'
keywords: 体检, 死链, 缓存头, 安全头, 体积, Lighthouse
categories:
  - 记录
tags:
  - 性能
  - 部署
  - 方法论
abbrlink: e025847f
date: 2026-12-06 20:51:01
main_color: '#4a5a3a'
---

这个站每做完一轮改动就做一次实测，但结果散落在各篇文章里。从这篇开始留成系列：**只体检，不治疗**。报告数字和判定，改动另开一篇。

编号第一号，检查日期 2026-12-06。

## 一、体积

> **口径锚点（2026-12-06 21:20）**：下面这组是当时实测的快照，不是当前值。快照之后的文章增长、装备页换图、字段调整都不在这组数字里。当前值看[架构总览](/posts/a7c3e91b/)——那页是构建期注入的，不会过期。

| 项 | 值 |
|---|---|
| 产物文件 | 300 |
| 总大小 | 21MB |
| HTML | 127 |
| 图片（webp/jpg/png/svg） | 132 |

构建期注入器报的口径：`56 篇 / 299 文件 / 19.3MB，图片 133 文件 4.5MB（23%）`。

两处数字略有差异——一个来自 `find`，一个来自 Hexo 的产物扫描。差 1 个文件，不影响判定。图片占 23%，没有失控。

**判定：正常。** 56 篇正文，平均每篇产物约 190KB（正文页 103KB + 标签/归档/搜索索引分摊约 90KB）。

## 二、缓存头

线上 HTML 实际响应：

```
Cache-Control: no-cache, no-transform, s-maxage=60
cf-cache-status: EXPIRED
```

`no-transform` 在——这是阻断 Cloudflare 往 HTML 注入 `beacon.min.js` 的关键。没有它，国内网络会卡在 CDN 脚本上，`DOMContentLoaded` 永久挂起。

资源分级：

| 路径 | 策略 |
|---|---|
| `/img/*`、`/anzhiyu/*` | 7 天 |
| `/css/*`、`/js/*`、`/vendor/*` | 一年 immutable |
| HTML | no-cache + s-maxage=60 |

配套的是 asset-version 四件套：资源 URL 带 `?v=<hash>`、`_headers` 分级缓存、hexo-offline 忽略 `^v$`、CI 断言。缺一件，改了 CSS 用户就看不到。

**判定：正常。** 但有个持续风险：`/img/*` 是 7 天缓存，换图必须换文件名。装备页那 25 张产品图全是新文件名，没踩这个坑。

## 三、安全头

线上实测：

| 头 | 值 |
|---|---|
| Strict-Transport-Security | `max-age=31536000; includeSubDomains` |
| X-Frame-Options | `SAMEORIGIN` |
| X-Content-Type-Options | `nosniff` |
| Referrer-Policy | `strict-origin-when-cross-origin` |
| Permissions-Policy | `geolocation=(), camera=(), microphone=()` |
| Content-Security-Policy | `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.cbd.int ...` |

CSP 里保留了 `'unsafe-inline'` 和 `'unsafe-eval'`——主题内联脚本太多，收紧会白屏。这是已知妥协，不是遗漏。

**判定：正常，有已知例外。** 例外写在这里，免得下次体检当成新问题。

## 四、死链与重定向

抽查九个入口：

| 路径 | 状态 |
|---|---|
| `/`、`/archives/`、`/tags/`、`/categories/` | 200 |
| `/equipment/`、`/fcircle/`、`/music/` | 200 |
| `/atom.xml` | 200 |
| `/rss.xml` | 301 → `/atom.xml` |

`200 + text/html` 在这站不等于「文件存在」——CF Pages 把所有路径兜成首页。所以验死链不能只看状态码，要看 `content-type`。抽查的八个 200 都返回正确类型。

`_redirects` 的动态规则到第 100 条止（实测，见 [第 101 条开始静默失效](/posts/df2fa4a2/)），本站实际用的动态规则远少于 100。

**判定：正常。**

## 五、CI 与构建

| 项 | 值 |
|---|---|
| Actions 总墙钟 | 40s（缓存命中）/ 58s（未命中） |
| 本地 clean | 35.41s（沙箱删除护栏干扰，不可信） |
| 本地 generate | 19.34s |
| 两个 verify | 0.62s |
| 构建边际成本 | 16.10s 固定 + 27.3ms/篇 |

CI 的 40 秒构成：环境 3s + node_modules 缓存恢复 4s + install 0s + build 17s + verify 0s + publish 12s。

publish 那 12s 是 wrangler 固定开销——1 个文件的空站点实测也要 15.5s（上传 0.85s，其余是 Worker 编译、API 往返、等部署就绪）。压不下去。

**判定：正常。** 到 10 秒以内需要换架构，不在这份报告的范围内。

## 六、CI 闸门

- `verify-asset-version.js`：断言 `?v=<hash>` 没有漏挂
- `verify-overview-stats.js`：断言总纲数字无 token 残留、与产物一致

全站 `@@[A-Z0-9_]*@@` 扫描：**零残留**。

abbrlink 唯一性：用 `awk '/^---$/{c++;next} c==1 && /^abbrlink:/'` 校验 front-matter（直接 `grep` 会抓到正文代码块里的示例行，误报重复）。

**判定：正常。**

## 七、待观察项的复核

这五条当时不是故障，是留给下次体检的。第二号出来后逐条对了一遍，**原判断保留，后面是复核结论**：

1. **Waline 冷启动**——原记「保活 ping 每 7 分钟一次，但冷启动仍在」。复核：**这条后来自己推翻了自己**。保活把要测的冷启动消灭了，探针一开始采到的全是热响应。8 天后保活任务 `*/7` 只跑了 17 次，才重新露出冷启动。推理链见[《我架了个探针去测冷启动，探针自己把冷启动消灭了》](/posts/9b67fb4f/)和[《cron 写了每 7 分钟跑一次，8 天只跑了 17 次》](/posts/ac617f6d/)。**已定性：观测者效应，不是 Waline 的性能问题。**
2. **busuanzi**——原记「TTFB 0.7~5.1s，波动大，UI 已改成 `—`」。复核：波动是第三方服务的固有属性，UI 兜底已落地，没有再动。**已定性：接受波动，不做优化。**
3. **`/music/` 偶发 aplayer null**——原记「4 次加载 1 次，根因未定位，不记作已修」。复核：12-05 已把四处 `document.querySelector('meting-js').aplayer` 改成走 `getMusicAplayer()` 判空，代码仍在用；但当时确实没定位根因，那条"不记作已修"的谨慎是对的。**已定性：防御性判空已落地，根因仍未定位，不再等它。**
4. **归档页密度**——原记「56 篇挤在「十二月 2026」一组，要改就改展示层」。复核：展示层也没改，是真实日期，改了反而失真。**已定性：不改。**
5. **CF Web Analytics**——原记「需控制台开权限，未接」。复核：不需要接了——注入源不在当前账号，已用 `no-transform` 从响应层挡掉 beacon，国内不再卡 `DOMContentLoaded`。见[《Cloudflare 往 HTML 塞了个脚本，DOMContentLoaded 再也没触发》](/posts/b8e4c6a2/)——本站在 `public/_headers` 和 middleware 都做了 `no-transform`。**已定性：不接，注入已被阻断。**

## 八、结论

**六项正常，一项有已知例外，五项待观察，零项需要立即处理。**（这是 12-06 的原判；五条的后续定性见上。）

体检报告的价值不在于「一切正常」这句话，在于下次跑同一套检查时，有这份基线可以比。哪个数字变了，一眼能看出来。

下一号什么时候出，看下次改动量。这份报告本身也会进站，届时的文件数会变——那是正常的，基线要跟着漂。**第二号已经出了**：[《一个博客的体检报告：第二号》](/posts/eb56dbb5/)查的是内容层与性能层，其中三次"改了却没效果"的记录比本号的正常项更值得读。
