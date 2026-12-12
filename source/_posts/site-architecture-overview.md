---
title: '本站的技术栈与架构总览：五层链路、三个执行面、一张总表'
cover: /img/cover-2.jpg
description: '这是一页总纲：全部文章散落在构建期、边缘、浏览器三个执行面上，这篇把版本号、目录职责、请求链路、模块归属和硬边界收成一张表。以后想改哪块，先在这里定位它属于哪一层、会被谁覆盖、要连带改哪些文件。'
keywords: 博客架构, Hexo, 安知鱼, Cloudflare Pages, 技术栈, 架构总览, 静态站点, 目录结构
categories:
  - 技术
tags:
  - Hexo
  - 部署
  - Cloudflare
abbrlink: a7c3e91b
date: 2026-12-05 00:40:00
updated: 2026-12-05 00:40:00
top_group_index: 8
main_color: '#2f6b78'
---

站上有 @@POST_COUNT@@ 篇文章，写得都不短，但它们是散的：一篇讲 CSS 体积、一篇讲缓存头、一篇讲搜索崩溃。想改点什么的时候，问题从来不是「不知道怎么做」，而是**不知道这个改动会惊动谁**。

这篇是索引，也是边界表。改任何东西之前先在这里定位一次，能省掉一半的返工。

## 一、技术栈：真实版本号

不带「最新版」这种含糊说法，全部是仓库里 `package.json` 和主题目录的实际值。

> **这页的数字是构建期生成的，不是我手写的。** 版本号读 `package.json` / `themes/anzhiyu/package.json` / `.node-version`，文件数与体积扫 `public/` 实际产物，注入时间 `@@BUILD_DATE@@`。源文件里那些用 `@@` 夹起来的记号就是占位符，由 `scripts/events/overview-stats.js` 在 `hexo.on('exit')` 阶段替换，CI 再用 `tools/verify-overview-stats.js` 断言没有残留。
>
> 为什么费这个劲：索引页一旦过期，比没有索引更害人——读者按它核对，发现文档和站点不一致，就再也不会信任何一篇。手写的总纲一周就会烂，机器填的不会。

| 层 | 组件 | 版本 | 备注 |
|---|---|---|---|
| 生成器 | Hexo | @@HEXO_VER@@ | `package.json` 的 `hexo.version` |
| 运行时 | Node | @@NODE_VER@@ | 仓库根 `.node-version`，CI 与本地对齐 |
| 主题 | 安知鱼 anzhiyu | @@THEME_VER@@ | vendor 在 `themes/anzhiyu/`，直接改源码，不走 npm |
| 渲染 | pug / stylus / markdown-it | @@PUG_VER@@ / @@STYLUS_VER@@ / @@MDIT_VER@@ | stylus 走 nib，前缀由 nib 注入 |
| 固定链接 | hexo-abbrlink | @@ABBRLINK_VER@@ | `crc32 + hex`，手填优先 |
| 搜索 | hexo-generator-searchdb | @@SEARCHDB_VER@@ | 主题自带前端，无后端 |
| 离线 | hexo-offline | @@OFFLINE_VER@@ | 生成 Service Worker 与预缓存清单 |
| 追番 | hexo-bilibili-bangumi | @@BANGUMI_VER@@ | 每周 Actions 抓快照 |
| 托管 | Cloudflare Pages | Direct Upload | `wrangler pages deploy`，非 Git 集成 |
| 边缘函数 | Pages Functions | — | `functions/`，随站点一起上传 |
| 评论 | Waline | 3.8.0 | Vercel + Neon，函数区域 sin1 |
| 域名 | `exia.dpdns.org` | — | DigitalPlat 二级域，NS 委派给 Cloudflare |

几个版本之间有硬绑定的：`_config.yml` 的 `url` 必须等于正式域名（canonical、sitemap、RSS 全从它派生）；Node 22 必须与 CI 一致，否则 `CompressionStream`、`structuredClone` 这类 API 的可用性会在两端错开。

## 二、仓库目录：谁生成谁

```text
/
├── _config.yml              站点配置：url、permalink、abbrlink、搜索
├── _config.anzhiyu.yml      主题配置覆盖层（主题默认值在 themes/anzhiyu/_config.yml）
├── source/
│   ├── _posts/*.md          @@POST_COUNT@@ 篇正文，front-matter 里手填 abbrlink
│   ├── _data/*.yml          equipment / album / essay / about —— 页面数据
│   ├── img/                 @@IMG_SRC_SIZE_MB@@MB / @@IMG_SRC_FILES@@ 个文件，构建后进 public/img
│   ├── css/custom.css       覆盖层样式，必须 hexo clean 才重编
│   └── js/friends/index.js  朋友圈页前端（自建，非主题原配）
├── themes/anzhiyu/          主题 vendor，改这里不走 npm
│   ├── layout/              pug 模板
│   ├── source/css|js        主题静态资源
│   └── scripts/helpers/     page_description() 等辅助函数
├── scripts/                 构建钩子，Hexo 自动加载
│   ├── events/asset-version.js        内容哈希改写（挂 exit）
│   ├── events/cloudflare-headers.js   生成 _headers
│   ├── filters/strip-legacy-css-prefix.js  剥 -moz/-ms/-o
│   ├── filters/lazy-fallback.js
│   ├── filters/bangumi-pug-local.js
│   └── generators/fcircle.js          构建期抓 RSS → api/fcircle-data.json
├── functions/               Pages Functions，必须放仓库根
│   ├── _middleware.js       301 / no-transform / 404 / 压缩
│   └── api/fcircle/[[path]].js
├── tools/verify-asset-version.js   CI 闸门
└── public/                  产物：@@SITE_FILES@@ 文件 / @@SITE_SIZE_MB@@MB，不提交
```

一条容易被忽略的事实：`scripts/` 下的文件由 Hexo **自动加载**，不需要在任何地方注册。放进去就生效，删掉就失效，没有配置文件可以查。想知道某个构建期行为从哪来，只能 `find scripts -type f`。

## 三、请求链路：一次访问经过什么

```text
浏览器
  ↓ DNS（Cloudflare NS）
CF 边缘节点
  ├─ 命中缓存 → 直接返回
  └─ 未命中 → Pages 项目
        ↓
     functions/_middleware.js（所有请求都过）
        ├─ host == exia-blog.pages.dev → 301 到正式域
        ├─ /404、/404.html → 纠成 404 + no-store
        ├─ 是 /api/fcircle/* → 交给下一个 Function
        └─ 其余 → context.next() 读静态文件
              ↓
          补 no-transform（HTML）
          按 content-type gzip（no-transform 把 CF 自动压缩一起禁了）
              ↓
          响应回浏览器
```

中间件的顺序不能换：先判 host（跳转优先级最高），再判 404 路径，最后才加头压缩。反过来会把 301 响应的 body 也压一遍，`Response.redirect` 的 body 是空的，压了只是多一层壳。

详细实现和每一行的理由在《[pages.dev 跳自有域名，为什么 _redirects 不管用](/posts/a1c7e93f/)》和《[用 Pages Functions 给静态站加个 API](/posts/3f7c2db5/)》。

## 四、三个执行面：改动落在哪

这是整套架构里最该先建立的心智模型。同一个功能，写在三个地方，代价差一个数量级。

| 执行面 | 什么时候跑 | 边际成本 | 能做什么 | 不能做什么 |
|---|---|---|---|---|
| **构建期**（Hexo 脚本、生成器） | 每次 `hexo generate` | 0，产物是静态文件 | 抓 RSS、算哈希、改 HTML、生成 JSON | 拿不到请求上下文（UA、IP、query） |
| **边缘**（Pages Functions） | 每次未命中缓存的请求 | 冷启动 ~5ms，每请求计费 | 重定向、改头、鉴权、拼接口 | 没有持久化（除非绑 KV/D1）、没有 Cron |
| **浏览器**（主题 JS） | 页面加载后 | 用户流量与 CPU | 交互、懒加载、搜索 | 首屏关键路径，慢一点全站慢 |

本站的取舍是**能搬构建期的一律搬构建期**。三个本该运行时的功能全挪走了：

- 朋友圈数据：构建期抓 RSS 出 JSON，边缘只做形状分发（[7d2b84e1](/posts/7d2b84e1/)）
- 追番列表：每周 Actions 抓一次，只有数据变了才部署（[8b05d7c1](/posts/8b05d7c1/)）
- 相册、装备页：全在 `_data/*.yml`，无接口

留在运行时的只剩两件：域名跳转和响应头处理。它们必须看请求，搬不走。

## 五、模块地图：@@POST_COUNT@@ 篇各管一块

### 5.1 构建期

| 主题 | 文章 | 关键结论 |
|---|---|---|
| 从零搭起来 | [f4bdcb3c](/posts/f4bdcb3c/) | `url` 写错，canonical 全错 |
| 部署模式 | [97875aef](/posts/97875aef/) | Direct Upload 不能后接 Git 集成 |
| URL 稳定性 | [3ef0a883](/posts/3ef0a883/) · [d2e8b5f4](/posts/d2e8b5f4/) | 手填 abbrlink 绕过查重，重复会静默丢文 |
| 内容哈希 | [a3d7f2e1](/posts/a3d7f2e1/) | 四件套缺一不可，改写必须挂 `exit` |
| CSS 体积 | [f82c4d19](/posts/f82c4d19/) | 613KB→485KB，`css_prefix` 是死开关 |
| SW 预缓存 | [8e2d4b7a](/posts/8e2d4b7a/) · [3a9e6f27](/posts/3a9e6f27/) | 预缓存清单会把没人要的资源一起拉 |
| 构建规模 | [58bd1ad9](/posts/58bd1ad9/) | 实测每篇只贵 27ms，三分之二花在写盘 |
| Pug 缓存 | [9d3ac604](/posts/9d3ac604/) | partial 缓存跨页面串了上下文 |
| OG 模板 | [0a6c9f2d](/posts/0a6c9f2d/) | 升级会覆盖，非文章页也带 `article:tag` |
| 主题升级 | [c3d81e6f](/posts/c3d81e6f/) | 1.7.1 的 26 个文件零视觉改动 |

### 5.2 边缘

| 主题 | 文章 | 关键结论 |
|---|---|---|
| 整体账 | [c94f0a62](/posts/c94f0a62/) | 零成本 = 把运行时开销换成构建期开销 |
| 域名 301 | [a1c7e93f](/posts/a1c7e93f/) | `_redirects` 不支持域级，只能中间件 |
| 静态站 API | [3f7c2db5](/posts/3f7c2db5/) | Functions 跟项目同部署，不用单独管 Worker |
| ETag 与条件请求 | [c9f1a3d7](/posts/c9f1a3d7/) | 改写过 body 就必须删掉上游 ETag |
| 响应注入 | [b8e4c6a2](/posts/b8e4c6a2/) | beacon 挂起 → `DOMContentLoaded` 永不触发 |
| 图片存储 | [b4e8d26f](/posts/b4e8d26f/) | 几 MB 的图不值得迁 R2，阈值列好了 |
| 独立 Worker | [c8f2a70d](/posts/c8f2a70d/) | 短链用 KV + `/s/*` 前缀路由 |

### 5.3 浏览器

| 主题 | 文章 | 关键结论 |
|---|---|---|
| 搜索选型 | [1d2237c4](/posts/1d2237c4/) · [5c8a04d1](/posts/5c8a04d1/) | 实验当时 17 篇量到 233KB，Pagefind 更重 |
| 搜索崩溃 | [e7a31b0c](/posts/e7a31b0c/) | `+ * ( )` 任一字符直接抛异常 |
| pjax 后退 | [c6f18a29](/posts/c6f18a29/) | 12 秒定时器把用户弹回上一页 |
| 移动端遮挡 | [2e7b95d1](/posts/2e7b95d1/) | 390px 下右侧按钮压正文 27px |
| 图标云 | [b7e2d94a](/posts/b7e2d94a/) | 120px 是 `rotate(-30deg)` 后的投影装不下 |
| 主色调 | [d94f2a17](/posts/d94f2a17/) | 手填 `main_color`，理由是可预测不是快 |
| 音乐馆 | [7e13a5d4](/posts/7e13a5d4/) | `apiurl` 结尾斜杠不能少 |
| 相册多图 | [4c6b19a2](/posts/4c6b19a2/) | 6 栏 grid 分配 span，换图必须换名 |
| 幽灵入口 | [b5d40c83](/posts/b5d40c83/) | 删了按钮，97 字符的入口还在 |
| 页脚徽标 | [f7b3e1a8](/posts/f7b3e1a8/) | 文案画在 SVG 里，改配置无效 |
| 评论空态 | [e4a9d7c3](/posts/e4a9d7c3/) | `min-height:580` 比容器 564 高 |
| 评论计数 | [c6222cf6](/posts/c6222cf6/) | `id` 写成 `data-path`，请求退化成逗号 |
| 首屏空态 | [9bd91c0c](/posts/9bd91c0c/) | 冷启动 4.76s，静态 HTML 不该写"正在加载" |

### 5.4 外部服务与硬件

| 主题 | 文章 | 关键结论 |
|---|---|---|
| 评论系统 | [2d41b8e6](/posts/2d41b8e6/) | Waline 3.8 + Neon 冷启动要保活 |
| 主力机 | [93cada3b](/posts/93cada3b/) | Z790 MPower 的规格决定内存上限 |
| DDR5 | [9ac7ee97](/posts/9ac7ee97/) | 频率取主板、XMP、CPU 三者最小值 |
| 杂项配置 | [6ebd4c6e](/posts/6ebd4c6e/) | 两台机器的实际配置 |
| 重装系统 | [48681f22](/posts/48681f22/) | 配置能重建才叫备份 |

## 六、十二条硬边界

这些不是配置问题，撞上了只能换方案。写在这里是为了避免重复调研。

1. **`_redirects` 不支持域级重定向。** 写 host 不报错，永远不匹配。
2. **Direct Upload 与 Git 集成互斥。** 后接不了，只能新建项目。
3. **dashboard 拖拽不编译 `functions/`。** 必须 `wrangler pages deploy`，输出里要有 `Uploading Functions bundle`。
4. **直传与 CI 会互相覆盖。** 同一 commit 可能出现两次 Production 部署，产物静默回滚。
5. **`_headers` 同名头是追加不是覆盖。** 用 `/*` 设 Cache-Control 会拼成两条冲突指令。
6. **Zone 的 Browser Cache TTL 只作用于 HTML**，会把源站的 `Cache-Control` 整个重写。
7. **现有 wrangler 令牌无 Zone / Rules / Lists / Cache 权限。** 改 zone 配置只能走控制台。
8. **`after_generate` 阶段文件还在异步落盘。** 后处理一律挂 `hexo.on('exit')`。
9. **`css_prefix` 不生效**，前缀来自 nib，只能用过滤器剥。
10. **`/img/*` 是 7 天缓存**（`/css/*`、`/js/*`、`/vendor/*` 才是一年 immutable）。但**任何图片都当一年处理**：换内容就换文件名，别赌缓存。
11. **`archive_img`、`tag_img`、`category_img` 是死字段。** 只存在于默认值合并表，没有取图逻辑。
12. **Cloudflare ToS 2.2.1(b) 禁止优选 IP。** 实测对本机提升也有限。

## 七、常量表

改配置时按这张表核对，不用翻文件找。

| 项 | 值 |
|---|---|
| 正式域名 | `https://exia.dpdns.org` |
| Pages 项目 | `exia-blog`（Direct Upload，production branch = main） |
| 遗留 host | `exia-blog.pages.dev`（301 到正式域） |
| CF 账号 | `df3b6232a4668484576cb81486c74660` |
| 部署命令 | `npx wrangler pages deploy public --project-name=exia-blog --branch=main --commit-dirty=true` |
| 评论服务 | `https://exia.dpdns.org/api/waline`，由 Pages Functions 反代到 `exia-waline.vercel.app`（`*.vercel.app` 境内 DNS 被污染，不能直连） |
| 固定链接 | `posts/:abbrlink/`（`crc32 + hex`） |
| 产物规模 | @@SITE_FILES@@ 文件 / @@SITE_SIZE_MB@@MB |
| 图片（产物） | @@IMG_FILES@@ 文件 / @@IMG_SIZE_MB@@MB，占产物 @@IMG_SHARE_PCT@@% |
| 图片（源） | @@IMG_SRC_FILES@@ 文件 / @@IMG_SRC_SIZE_MB@@MB |

## 八、改动的四条固定动作

不管是改样式、改模板还是改脚本，收尾都一样：

1. `npx hexo clean && npx hexo generate`（改 `.styl` 或 `custom.css` 时 `clean` 是**必须**的，否则不重编）
2. 校验产物：`find public -type f | wc -l`、关键页面 `grep` 一遍
3. `npx wrangler pages deploy public ...`
4. `git add -A && git commit && git push`

第 1 步的 `clean` 是最常见的翻车点：`hexo generate` 会缓存渲染结果，样式改了但 CSS 没重编译，产物里还是旧规则，然后你会以为是浏览器缓存。

## 九、时效数字的标注口径

站上数字分三类，写法必须不同。这条约定适用于所有文章，包括这篇自己。

| 类型 | 写法 | 例子 |
|---|---|---|
| **当前值** | 用构建期 token，让 `hexo.on('exit')` 每次填真实值 | 篇数 `@@POST_COUNT@@`、产物 `@@SITE_FILES@@` 文件 / `@@SITE_SIZE_MB@@MB`、版本 `@@HEXO_VER@@` |
| **实测快照** | 保留原数字，前面加 `口径锚点（YYYY-MM-DD）`，注明"不是当前值"并指回本文 | 搜索选型那几篇的 14 篇 233KB、体检报告第一号、建站第一周 |
| **策略/事实** | 不写"现在/当前"，写绝对日期或直接陈述状态 | 建站日 2026-12-01、Waline 3.8 是本站部署版本（不是 npm 最新） |

判断标准只有一条：**读者会不会拿这个数字去核对当前站点？** 会，就必须是 token 或带锚点的快照；不会（比如历史叙事里的"当时"），照实写过去时即可。

全站扫描时重点查这些词：`现在`、`当前`、`目前`、`截至`、`最新`、`这几天`、`第一周`、`到今天`。它们后面跟数字或版本号时，逐条按上表归位。2026-12-06 那次扫描修掉了 19 处，主要是早期文章把"当时 14 篇"写成了"本站现在 14 篇"。

## 小结

这套东西的复杂度不在任何单点——Hexo 生成静态页、Pages 发文件、Functions 加层逻辑，每一步都简单。复杂的是**它们之间的耦合点**：一个哈希要四个地方同时正确，一个域名跳转要精确匹配 host，一条缓存头写错位置就会拼成无效指令。

总纲的作用就是把耦合点先列出来。改之前看一眼，比改完排查便宜得多。

这篇只收参与链路的文章。不进链路但写作时天天要用的一页是 [《站长自用的语法速查表》](/posts/a1b2c3d4/)——样式和解析行为的验证都从那页开始。
