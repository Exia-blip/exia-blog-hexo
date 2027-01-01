# Exia 的博客

Hexo 8.1.2 + 安知鱼 AnZhiYu 1.7.1（主题 vendor 进仓库并直接定制），中文为主、英文并行，部署在 Cloudflare Pages（Direct Upload）。

| 项 | 值 |
| --- | --- |
| 正式站点 | https://hexnote.cv |
| 源码 | https://github.com/Exia-blip/exia-blog-hexo（`main`） |
| 构建 | `npx hexo generate` → `public/` |
| 部署 | push `main` → GitHub Actions → `wrangler pages deploy public` |
| Node | 22（见 `.node-version`） |

旧域（`exia-blog.pages.dev`、`exia.dpdns.org`、`www.hexnote.cv`）由 `functions/_middleware.js` 统一 301 到正式域。

---

## 快速开始

```bash
npm ci             # 首次安装；主题已 vendor，不需要拉 npm 主题包
npm run server     # http://localhost:4000，改文件即时刷新
npm run clean      # 清 public/ 与 db.json（改样式/配置/封面映射后必跑）
npm run build      # hexo generate
```

新增文章：

```bash
npx hexo new "文章标题"      # source/_posts/<slug>.md
```

- `abbrlink` 用 slug 的 crc32（8 位 hex），**手填前必查重**：重复会静默丢一篇。URL 形如 `/posts/f4bdcb3c/`，改标题不影响链接。
- 英文稿：同样 `abbrlink` + front-matter `lang: en`，与中文稿互为译稿；英文页路径走 `i18n_url()`。
- 站内链接只写 `/posts/<abbrlink>/` 或真实页面路径；文章内链接在生成前由 `verify-post-links.mjs` 校验。
- 图片放 `source/img/`，引用写 `/img/xxx.jpg`（构建期自动换同名 webp + 挂 `?v=<hash>`）。**`/img/*` 一年 immutable，换图必须换新文件名**。
- 封面通常不手填，由 `scripts/filters/category-cover.js` 按分类/abbrlink 哈希映射到 `cover-32..40`（动漫人物版，每图另有 `.webp` / `.og.jpg` / `.16x9.jpg` / `.4x3.jpg` / `.1x1.jpg` 派生）；显式 `cover:` 仅用于 4 篇指定文章。改映射后必须删 `db.json` 再 generate。

发版前的完整闸门与验收命令见 **[DEPLOY.md](DEPLOY.md)**，最短版本：

```bash
node tools/verify-post-links.mjs
rm -f db.json && rm -rf public
node node_modules/hexo-cli/bin/hexo generate
# 再跑 10 道产物闸门，清单见 DEPLOY.md §2 / deploy.yml
```

生成 OOM 时用 `NODE_OPTIONS=--max-old-space-size=8192 node node_modules/hexo-cli/bin/hexo generate`；验退出码别走管道（`node x.js >/dev/null 2>&1; echo $?`）。

---

## 目录结构

```
_config.yml              站点配置（url、permalink、markdown 渲染器、i18n、feed、sitemap）
_config.anzhiyu.yml      主题配置（导航、外观、功能开关、Waline、dynamic_color）——优先于主题自带配置
hexo-offline.config.cjs  PWA Service Worker 配置
.node-version            Node 22

themes/anzhiyu/          安知鱼 1.7.1 主题本体（vendor，直接改这里）
source/_posts/           文章（中文 + lang: en 英文稿）
source/en/               英文功能页数据与译文页面
source/_data/            主题数据（link/essay/album/equipment/creativity/fcircle，含 *_en.yml）
source/{about,album,categories,essay,fcircle,link,music,privacy,tags,equipment}/  功能页
source/img/              图片资源（封面 cover-N、banner-v3、siteicon、nav、tech、links）
source/css/custom.css    自定义样式覆盖（含首页 banner 尺寸与裁切重心）
source/js/               本地化与自研脚本（dynamic-color、aos-init、vercount、waline、dark.js、color-thief）

scripts/events/          构建期后处理（exit 阶段注入，避免被异步写盘覆盖）
  asset-version.js       CSS/JS 引用挂 ?v=<内容哈希>
  image-assets.js        图片换 webp + 挂 ?v=<hash> + onerror
  cloudflare-headers.js  写 public/_headers（裸路径一年 immutable，HTML s-maxage=60）
  a-search-index-trim.js search.xml 截 260 字纯文本（a- 开头保证先跑）
  sitemap-prune.js       sitemap 白名单补 /bangumis/、/comments/
  overview-stats.js      总纲页 @@TOKEN@@ 构建期注入真实数字
  probe-stats.js         探针数据注入 @@PROBE_*@@ 占位符
scripts/generators/      i18n 首页/归档/分类/标签/页面/文章/搜索索引 + 英文生成页 + fcircle
scripts/filters/         abbrlink 永久链接、分类封面、本地化 pug、 stripping 旧 CSS 前缀、fuzzyLink 关闭
scripts/helpers/         i18n_t / i18n_text / i18n_obj / i18n_data / i18n_url
scripts/lib/             i18n 纯函数

functions/_middleware.js 边缘路由：旧域 301、UNPUBLISHED_PATHS 404、GONE_COVER 410、剥离 ETag/Last-Modified
functions/api/           同域 Pages Functions 反代：waline / vercount / fcircle / reports
tools/                   构建闸门、链接巡检、缓存与凭据工具、探针管线（lib/gate.js 为闸门公共底座）
.github/workflows/       deploy / cache-purge / home-cache-guard / keepalive / probe / probe-cf-kv / bangumi
```

---

## 关键机制

**多语言**：`_config.yml` 的 `i18n:` 为唯一配置源。所有语言相关 partial 必须 `{cache:false}`（cache:true 会跨语言串页）；英文站列表回落为「译稿 + 无译稿中文原稿」按 abbrlink 去重。功能页数据走 `source/_data/<name>_en.yml` 与 `i18n_data(name)`；英文番剧简介在 `source/en/bangumis.json`。`Query.sort()` 返回新 Query，不原地排序。

**AOS + 动态主题色**：AOS 2.3.4 本地化（`source/js/third-party/aos/`、`aos-init.js` 运行时挂 `data-aos`，首屏/移动端/reduced-motion 不挂，动画结束摘除属性，pjax 后 `refreshHard()`）。`source/js/dynamic-color.js` 取头图种子色 → OKLCH 色板（WCAG 4.5:1 兜底）→ 写 7 个主题变量，亮/暗自动切换。`mainTone.enable` **必须保持 `true`**，它是 `head.styl` 移动端文章顶部图编译开关；旧取色脚本由 `config.pug` 注入 `mainTone: undefined` 关闭。

**缓存与边缘**：`_headers` 给 `/img`、`/css`、`/js` 裸路径一年 immutable，HTML 为 `public,max-age=0,no-transform,s-maxage=60`（`no-transform` 防 CF beacon 国内挂死）。middleware 重算 ETag 回 304，源站 ETag/Last-Modified 必须剥。middleware 跑在 zone 缓存之后，已缓存资源代码层拦不住——旧资源要 410 + purge，且**先部署 middleware 再 purge**，顺序反了会把旧副本重新锁进缓存。删除/下架文章时同步把路径加进 `UNPUBLISHED_PATHS`；Direct Upload 不会自行清理旧资产。

**服务与统计**：Waline（`Exia-blip/exia-waline` + Neon sin1，服务端 1.43.9）与 Vercount 均走 `functions/api/` 同域反代，避免 `.vercel.app` 境内 DNS 污染。DOM id 仍为 `busuanzi_value_*`。本地搜索走 `search.xml`，不依赖 Algolia。

**探针**：`probe` 分支 `waline/YYYY-MM.jsonl` 存采样，`probe-waline.mjs` 写心跳，`probe-report.mjs` → `probe-stats.json` → 文章占位符；`schedule.cron` 为 5 字段。按 >120s 切轮次，按 `comment → article → site` 固定顺序执行（第一个请求替整轮扛 Vercel 冷启动，写分析时别把冷启动偏差算到业务差异上）。

---

## 部署与 CI

push 到 `main` → `deploy.yml`：源码闸门 → `npx hexo generate` → 10 道产物闸门（全绿才发）→ `cloudflare/wrangler-action@v4` 直传 `exia-blog` 项目。

| 工作流 | 触发 | 作用 |
| --- | --- | --- |
| `deploy.yml` | push `main` / 手动 | 构建、闸门、直传 Pages |
| `cache-purge.yml` | Deploy 成功后 `workflow_run` / 手动 | 清裸路径旧缓存，含 token scope 检查与首页新鲜度自愈 |
| `home-cache-guard.yml` | 每小时整点 | 守卫首页 HTML 缓存策略 |
| `keepalive.yml` | 每 2 小时 | Waline 保活 |
| `probe.yml` | 每天 | 探针采样，数据写 `probe` 分支 |
| `bangumi.yml` | 每周 | 追番数据 |
| `probe-cf-kv.yml` | 手动 | KV 探测 |

Secrets（只列名字与用途，不含值）：`CLOUDFLARE_API_TOKEN`（仅 Pages 部署权限，无 zone 权限）、`CLOUDFLARE_ACCOUNT_ID`、`CF_PURGE_TOKEN`（独立，zone `hexnote.cv` 的 Cache Purge + Zone Read，仅供 purge 与首页守卫使用）。两枚 token 物理分开是故意的，不要合并。凭据盘点与轮转记录见 **[CACHE_PURGE_TOKEN.md](CACHE_PURGE_TOKEN.md)**。

本地应急直传：`npm run deploy`（需本机 `npx wrangler login`），**别和 CI 同时发**，双通道会互相覆盖。Direct Upload 与 Git 集成不能在同一项目原地互改，不要在控制台给 `exia-blog` 连 Git。

---

## 主题 vendor 与升级

npm 上的 `hexo-theme-anzhiyu` 停在 **1.7.0**（新版只发 GitHub Release），所以不从 npm 装主题。`themes/anzhiyu/` 等于 GitHub tag `1.7.1`（已删 `.git`），`package.json` 无主题依赖，`npm ci` 不会拉取主题包。历史上 `git+https://` 依赖被 npm 规范化成 `git+ssh://`，CF CI 无 SSH key 导致 `npm ci` 必挂，vendor 同时解决了这个问题。

主题内已直接改动（覆盖升级前先备份整目录，再逐项补回）：

- `layout/includes/additional-js.pug`：`dark.js` 改本地 `/js/dark.js`
- `layout/includes/head/pwa.pug`：Service Worker 注册交回 `hexo-offline`
- `layout/includes/config.pug` / `head/pug`：注入 `GLOBAL_CONFIG` 完整字段与 `mainTone: undefined`
- `layout/includes/head/head.styl`：`mainTone.enable` 编译分支（移动端文章顶部图）
- `scripts/filters/bangumi-pug-local.js`：预编译追番模板，勿恢复 `source/js/pug.js`

升级步骤：

```bash
git clone --depth 1 -b <目标tag> https://github.com/anzhiyu-c/hexo-theme-anzhiyu.git /tmp/anzhiyu-new
# 备份 themes/anzhiyu 后删掉 /tmp/anzhiyu-new/.git，整体覆盖
# 对比新旧 themes/anzhiyu/_config.yml，把新增配置键补进根目录 _config.anzhiyu.yml
```

**渲染器**：`hexo-renderer-markdown-it`（+ `markdown-it-footnote` / `markdown-it-task-lists` / `markdown-it-mathjax3`）替代 `marked`，解决 marked v12 移除脚注与多行公式转义问题；LaTeX 构建期渲染，主题 `mathjax` 关闭。Mermaid 用 `{% mermaid %}` 标签，不是代码块。

---

## 版本更新说明

仓库不打 semver tag，以**日期 + commit** 标识更新；Hexo / 主题版本见 `package.json` 与 `themes/anzhiyu/_config.yml`（当前基线：Hexo 8.1.2 + 安知鱼 1.7.1，正式域 `https://hexnote.cv`）。

日期按 `Asia/Shanghai`（与 CHANGELOG 一致），括号时为 GitHub Actions 显示的 UTC 时间——跨零点时两边日期会差一天。

| 日期 | 时间 | 提交 | 更新内容 |
| --- | --- | --- | --- |
| 2027-01-02 | 03:25 | `fa6c46b` | fancybox / swiper 改按需加载：fancybox 133.4KB（gzip 40.8KB）不再全站引入，首次点击灯箱图片才拉取并绑定；swiper 仅存在即刻轮播的页面按需拉取（非首页省 18.1KB）；`apple-icon-180.png` 压缩 56.5→20.9KB；SW 预缓存 932.8KB。CDP 实测：文章页首访 0 灯箱请求、点击后灯箱正常打开，首页轮播按需拉取并初始化，0 异常 |
| 2027-01-02 | 02:55 | `cd14bb9` | `/service-worker.js` 补 `max-age=0, must-revalidate`（原来落进 zone 默认缓存，边缘 7 天发旧 SW）；`workbox-*.js` immutable；purge 清单补 SW URL；裸 CDP 离线 E2E 通过（断网刷新首页 0 异常） |
| 2027-01-02 | 02:30 | `c4c7ca8` | SW 预缓存清单改为 exit 阶段按 `public/` 最终状态重建（修复 CSS 分块 / `site-*.js` 进不了预缓存的离线回归，本地 111 条 vs CI 89 条的清单漂移一并根治）；预缓存收敛为壳 120 条 947.7KB，waline/swiper/fancybox/APlayer 等大件改 CacheFirst；顺带修 images 运行时缓存正则匹配不到带 `?v=` URL 的 bug |
| 2027-01-02 | 01:25 | `68f5bed` | `_extra` 三段主题样式按需化：`aside_weixin`（开关关闭）与 `single_card`（无 `single_top`）不进产物，`greeting_box` 并入 `extra-home` 仅首页加载；`index-tail` 41.7→39.6KB，首页主题 CSS 245.7KB，桌面/平板/手机横向溢出均为 0 |
| 2027-01-02 | 00:22 | `b29aa26` | 清理 room 死残留（图片 / 模板 / 样式 / 410），`console` / `commentBarrage` / `clock` 样式按需化（`index-tail` 70→41.7KB，中控台 22KB 点开才加载）；顺带修关于页 CountUp 插值报错 |
| 2027-01-01 | 03:17 | `85b5791` | 485KB `index.css` 按页面角色拆成 19 个按需分块（首页 485→278KB，-43%；文章页 -39%）；一次编译精确分段、级联顺序不变，pjax 补载由 `/js/css-chunks.js` 负责 |
| 2027-01-01 | 02:50 | `906f2c8` | 朋友圈 152.6KB 内联 CSS 拆到 `/css/friends.css`（JS 492→338KB），改动态 `import()` + `__createFriendsApp` 工厂兼容 pjax；asset-version/闸门补动态 import 的 `?v=` |
| 2027-01-01 | 02:45 | `efadb6b` | 全站内联脚本外置：共享块抽成 11 个 `/js/site-*.js`（按语言分版、逐字节校验、每块保持原位置），410 页内联净减约 8.8MB |
| 2027-01-01 | 02:05 | `26f30ac` | 追番 422 张封面本地化：`i0.hdslb.com` → `/img/bangumis/<id>.webp`（419 文件 7.8MB，原图约 2%）；修插件模板 `https:` 拼接对相对路径拼出死链的 bug；清 sw-rules 过时规则 |
| 2027-01-01 | 01:15 | `da4562c` | 文章页标签改主题色胶囊（新增 `--anzhiyu-on-theme` 明暗自适应文字色）；追番封面加扫光骨架屏（`data-bgm-loaded` 收尾） |
| 2027-01-01 | 00:52 | `810dffb` | 修 Meting 歌单 JSON 中 459 处绝对上游地址（含 `\/` 转义），音乐页不再直连 `api.injahow.cn`、CSP 违规清零 |
| 2027-01-01 | 00:39 | `664f0d8` | Meting 音乐接口与 AI 摘要接口同域反代（`/api/meting`、`/api/tianli`）；`music.json` 150 条 URL 换前缀；CSP `connect-src` 收成 `'self'` |
| 2027-01-01 | 00:23 | `8a026b6` | 补齐 `sharejs` 图标字体（`/css/third-party/fonts/iconfont.*`），消掉文章页分享按钮 404 |
| 2027-01-01 | 00:10 | `761af7a` | Waline 默认表情包（89 张 weibo png + info.json）落到本地；友链朋友圈管理面板 logo 与默认头像本地化 |
| 2026-12-31 | 00:57 | `7c22edd` | 第二批 CDN 资源自托管（pace/waterfall/accesskey/countup/sharejs/typed/flickr/mermaid/图标字体）+ 追番星级/房间/关于页图片本地化；移除 cbd preconnect 与 CSP 白名单 |
| 2026-12-30 | 23:45 | `fc78e04` | 六个关键 CDN 资源自托管 + qrcode 本地化；封面/banner 压图 4.18→3.46MB；文章页标题 balance、meta 精简、移动段距；Waline GET 重试 |
| 2026-12-30 | 23:01 | `c860924` | 刷新 `probe-stats.json` 至 251 行（12-02→12-30），两篇探针旧文补时间限定；台账 `9d405c6` |
| 2026-12-29 | 01:04 | `fe9ec32` | 新文《按钮套在链接里，onclick 把跳转拦掉了：首页「更多推荐」的一次实点排查》 |

完整变更明细（含背景、增删项与验证结果）见 **[CHANGELOG.md](CHANGELOG.md)**；影响旧文写法的改动另记在 `source/_data/revisions.yml`。

---

## 文档索引

- [CHANGELOG.md](CHANGELOG.md) — 仓库文档与工程配置变更记录
- [OLD_CONTENT_POLICY.md](OLD_CONTENT_POLICY.md) — 旧版本与旧内容处置规则（分流矩阵、下游同步 SOP、取证命令）
- [DEPLOY.md](DEPLOY.md) — 部署链路、闸门清单、发文章 SOP、验收命令、排障对照
- [CACHE_PURGE_TOKEN.md](CACHE_PURGE_TOKEN.md) — purge 凭据轮转、CI 流程、token 盘点
- [REPORTS_KV_CHANGELOG.md](REPORTS_KV_CHANGELOG.md) — 举报存储 KV 变更记录
- `source/_data/revisions.yml` — 变更台账（只收「按旧文做会做错」的五类，每条带 commit）
