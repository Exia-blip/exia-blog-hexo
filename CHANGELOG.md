# Changelog

记录仓库文档与工程配置的实质性变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，日期按 `Asia/Shanghai`。

---

## [2027-01-02] — fancybox / swiper 按需加载 + 图标压缩

对应提交：见 git log（本轮）。

### Changed

- **fancybox 改按需加载**：不再全站引入 101.8KB JS + 31.6KB CSS（gzip 合计 40.8KB）。`head/config.pug` 新增 `GLOBAL_CONFIG.lightboxAssets` 下发地址；`utils.js` 的 `loadLightbox` 改为装一个 capture 相位的 click 监听，首次点击灯箱图片时才拉取资源、`Fancybox.bind` 后补一次点击打开；加载失败退化为直接打开原图。`head.pug` 的 CSS 链接与 `additional-js.pug` 的 script 标签移除。
- **swiper 改按需加载**：139KB JS 原本就只在首页由 `bbTimeList.pug` 引入，18.1KB CSS 原本全站加载；现在改为 `GLOBAL_CONFIG.swiperAssets` 下发地址，`utils.js` 的 `initIndexEssay` 检测到 `#bbTimeList` 才拉取 js+css 并初始化（pjax 进首页同样走这里）。非首页省 18.1KB。
- **`apple-icon-180.png` 压缩**：56.5→20.9KB（-63%）。180×180 无透明通道，sharp 调色板量化（quality 88 + dither 1.0）视觉无损；同文件被 4 个 link 标签引用故不改名，URL 已加入 purge 清单（`/img/*` immutable）。
- SW 预缓存清单同步：`css/third-party/swiper.min.css` 加入 RUNTIME_ONLY（按需大件），预缓存 119 条 / 932.8KB。

### 坑

- `hexo generate` 的日志**不能管道截断**（`| grep | head`）：head 提前关管道触发 SIGPIPE，会把 exit 阶段的 `asset-version` / `overview-stats` 钩子打断，产物缺 `?v=` 与 token 替换、闸门连锁假红。日志落盘后再 grep。
- 本地静态测试服务器必须回 `Content-Type`：动态 `import()` 强制校验 MIME，无类型头会报 "Failed to fetch dynamically imported module"——是测试环境假象，不是站点 bug（waline 懒加载即此路径）。

### Verification

- 11 道闸门全绿；`node --check` 通过；SW 预缓存里 swiper/fancybox 均已移出。
- CDP 实测（本地起服 + 无头 Chrome）：文章页首访 fancybox 请求 0，点击正文图片后资源按需拉取且 `.fancybox__container` 打开；首页按需拉取 swiper js+css 并完成初始化、样式生效；文章页 swiper/fancybox 请求 0；console 异常 0、失败请求 0。

---

## [2027-01-02] — SW 预缓存清单重建 + 离线回归修复

对应提交：`c4c7ca8`。

### 背景

hexo-offline 5 在 `after_generate`（priority 100）用 route 列表生成 Service Worker，早于本仓库所有 `hexo.on('exit')` 后处理：`a-css-split` 的分块 CSS、`css-chunks.js`、`a-site-init-extract` 的 `site-*.js` 都写在其后，永远进不了预缓存。且 route → 临时目录的复制结果不稳定（实测本地 111 条、CI 89 条）。后果：断网打开缓存过的页面会缺分块样式，`GLOBAL_CONFIG` 未定义。

### Changed

- 新增 `scripts/lib/sw-manifest.js` + `scripts/events/sw-precache.js`：构建收尾按 `public/` 最终目录状态全量重算 `precacheAndRoute` 清单并回写 SW，revision 用文件内容 md5。幂等；`a-css-split` / `a-site-init-extract` 写盘完成后显式调用一次（exit 监听器注册顺序跨平台不可靠，靠「两个写盘方都调用」保证最后一步完整），`sw-precache.js` 自身的 exit 监听器兜底。
- 预缓存收敛为「任意页面离线可渲染的壳」：120 条 / 947.7KB（原 111 条 / 1.31MB）。CSS 分块按角色 union 全量预缓存；`waline.js`(178KB)、`swiper`(139KB)、`fancybox`(136KB)、`APlayer`(71KB)、`sharejs`、`qrcode`、朋友圈三件套、`login-logo.svg`、ai_abstract/people/comment_barrage/algolia 等大件或单页件进 `RUNTIME_ONLY` 名单，走 CacheFirst。
- 字体只预缓存两个 iconfont 家族的 woff/woff2（42KB），eot/ttf/svg 格式走运行时。
- `hexo-offline.config.cjs` 新增 `/js/`、`/css/` 的 CacheFirst（缓存键含 `?v=` 内容哈希，新部署自然产生新条目）与字体规则。

### Fixed

- images 运行时缓存正则以 `$` 结尾，带 `?v=` 的 URL 永远匹配不上——图片 CacheFirst 实际从未生效，改为 `(?:\?|$)`。
- `/service-worker.js` 无专属缓存头，落进 zone 对 `.js` 的默认缓存（`max-age=14400, s-maxage=604800`），边缘副本 Age 526113 仍发 89 条旧清单——部署后 SW 最长 7 天不换新。补 `max-age=0, must-revalidate`（`cd14bb9`），边缘转为逐请求回源校验；`workbox-*.js` 哈希命名给 immutable；`service-worker.js` 加入 `tools/purge-targets.txt` 兜底。
- 预缓存清单跨构建不可复现的问题随重建根治：同一产物两次构建 SW 逐字节一致（md5 实测相同）。

### Verification

- 11 道闸门全绿；清单回读校验 120 条、revision 与磁盘内容全量一致、must-have（css-chunks.js / site-*.js / 全部分块 CSS / woff 字体）齐、denylist 全无；`node --check` 通过；两次构建 SW md5 相同。
- 线上抽检：`/service-worker.js` 120 条、CacheFirst 规则生效、`cf-cache-status: REVALIDATED`。
- 裸 CDP 离线 E2E（真实 Chrome）：在线首访装 SW → `Network.emulateNetworkConditions` 断网 → 刷新首页——15 个样式表、4 个分块 link、`GLOBAL_CONFIG` 已定义、页面高度正常、0 个 JS 异常；仅 3 个 API 请求失败（vercount 统计、waline 评论数），属断网预期。

---

## [2027-01-02] — aside_weixin / single_card / greeting_box 按需化

对应提交：`68f5bed`、`8a968fa`、`f8ddfc7`。

### 背景

`index-tail.css` 里还留着 `_extra` 的主题样式：`aside_weixin`（微信卡片）、`greeting_box`（首页欢迎语）、`single_card`（页面置顶卡片）。前两项对应 DOM 在本站不存在或仅在中文首页出现，`single_card` 需要页面 front-matter 设 `top_single` 才会渲染。

### Changed

- `scripts/events/a-css-split.js` 读取主题开关快照：`aside.card_weixin.enable: false` 时 `aside_weixin` 整段不进产物；`greetingBox.enable` 关闭时同样剔除。
- `greeting_box` 归入 `extra-home` 分块，随首页装配；中文首页渲染 `#greetingBox`，英文首页无此 DOM（仅多付 560B，不额外增加请求）。
- `aside_weixin`、`single_card` 改为构建期 DOM 条件分块：产物页面出现 `#card-wechat` / `#single_top` 才引用对应分块，否则不落盘；pjax 换页后由 `/js/css-chunks.js` 按新页面 DOM 补载，并用 `ORD`（原始级联首现序号）排序保证层叠顺序。

### Fixed

- `/js/css-chunks.js` 改由 `a-css-split.js` 在装配 HTML 时自行写入内容哈希（`CLIENT_JS_RE`），不再依赖 `asset-version.js` 的 exit 钩子执行顺序。此前 Windows 本地目录顺序恰好让 asset-version 后跑而通过，CI（Linux）下顺序相反导致 410 个页面留下裸引用、Verify 步骤失败（`f8ddfc7`）。

### 数据

- `index-tail.css` 41719 → 39610 字节；首页主题自有 CSS 245.7KB（`index.css` 168.2KB + `page-common` 2.3KB + `page-home` 12.3KB + `index-tail` 39.6KB + `extra-home` 23.3KB）。
- 首页全部 13 个样式表合计 389.8KB（br 60.4KB / gzip 71.6KB）。
- 无头 Chrome：6 条路由 × 1440/768/390 宽度 × 明暗模式，横向溢出与 body 溢出均为 0，CSS 请求 0 失败。

---

## [2027-01-02] — room 死残留清理 + console/commentBarrage/clock 按需化

对应提交：`b29aa26`。

### 背景

上一轮拆分 `index.css` 时发现主题自带 room 页面（3D 房间）本站并不存在，但 `room.css` 58KB 被全站加载。继续排查发现还有几处同源残留：`source/img/room/` 三张电视画面（71KB，在第二批 CDN 自托管时下载）仍部署到线上、`page.pug` 的 `when 'room'` 分支与 `room.pug`/`room.css` 主题死文件、拆分器与产物 `/js/css-chunks.js` 里的 `room` 角色映射。同时全站 `index-tail.css` 还在加载 `console/console.css` 22.9KB、`commentBarrage` 3.4KB、`clock` 3.1KB 与 `fix/clock` 164B，其中后两项对应的主题开关本就关闭。

### Removed

- 删除 `source/img/room/{tv-black.jpg,tv-red.jpg,tv-screen.gif}`、`themes/anzhiyu/layout/includes/page/room.pug`、`themes/anzhiyu/source/css/_extra/room/room.css`，以及 `themes/anzhiyu/layout/page.pug` 的 `when 'room'` 分支（共减 3189 行）。
- 删除 `scripts/events/a-css-split.js` 中全部 room 映射，产物 `/js/css-chunks.js` 不再输出 `"room"` 死角色。
- `functions/_middleware.js` 增加 `GONE_ROOM = /^\/img\/room\//` 判 410 + `no-store`；按固定顺序先部署 middleware，再在控制台按前缀 `hexnote.cv/img/room/` 精确 purge。

### Changed

- `scripts/events/a-css-split.js` 按主题配置剔除关闭功能的样式：`nav.clock: false` → `clock/clock` + `fix/clock`；`comment_barrage_config.enable: false` → `commentBarrage/commentBarrage`。开关快照在 `after_render:css` 采集（`hexo.theme.config` 在 `exit` 阶段不可靠），为 `lazy-*` 保留独立桶名不加 `extra-` 前缀。
- `console/console.css` 拆为独立的 `/css/lazy-console.css`（21927 字节，自带内容哈希），首屏零 `<link>`；`themes/anzhiyu/layout/includes/head.pug` 注入 1 条 `#console{display:none!important}` 守卫样式，`/js/css-chunks.js` 在点击中控台入口或 Shift+A 时按需加载 CSS，加载完成（或失败）后移除守卫并重放点击，pjax 后不重复请求。
- `hexo-offline.config.cjs` 将 `lazy-console.css` 移出 SW 预缓存，改为 CacheFirst 按需缓存，离线二次打开中控台仍可用。
- `index-tail.css` 从 70069 降至 41719 字节（-28350）；首页装配从 278KB 降至约 255KB。

### Fixed

- 验收时顺带发现关于页原有语法错误：`source/_data/about.yml` 把 `selfInfoContentYear` 借用来显示 CPU 型号 `i7-14700K`，而 `about.pug` 把它当数字直接拼进 `new CountUp(...)`，导致 `/about/` 与 pjax 进关于页均报 `SyntaxError`。改为 `Number(!{JSON.stringify(...)})` 并加有限正数守卫，非数字文本跳过动画、正常显示。

### Verification

- 11 道闸门全绿；无头 Chrome / CDP 实测中英文首页、文章、关于、朋友圈：首屏零 `lazy-console.css` 请求、守卫生效、`#console` `display:none`、零横向溢出、CSS 零 4xx；点击中控台后 CSS 200、守卫移除、`#console.show` 正常展示；pjax 到关于页后守卫不复现且不重复请求；关于页与 pjax 的 `SyntaxError` 全部消失。
- 线上抽检：首页 200、`lazy-console.css` 200（21927 字节）、三张 `img/room/*` 全部 410、`/css/index-tail.css` 新哈希 200。

---

## [2027-01-01] — index.css 按页面角色拆分

对应提交：`85b5791`（代码）、见 README 版本表（文档）。

### 背景

主题 `themes/anzhiyu/source/css/index.styl` 把 100+ 个 Stylus/CSS 文件一次编成 485KB 的 `/css/index.css`（gzip 70KB / br 56KB），每页全量下载。其中 `room.css` 58KB 对应的 room 页本站并不存在，`about.styl` 编译后 32KB、`_tags/*` 54KB 在首页/功能页也用不到。

### Changed

- 新增 `scripts/events/a-css-split.js`：在 `before_generate` 包装 `styl` renderer，给 `index.styl` 的每个 `@import` 注入保留型注释标记，并把 `_page/*` 与 `_extra` 通配导入展开成逐文件导入；仅切分**同一次编译**的产物（67 个原子段），不二次编译，避免 `@extend` / `hexo-config` 条件产生偏差。
- 按原层叠顺序装配 19 个按需分块：`index.css`（核心 168KB，normalize → `_layout`）、`page-common.css`、`page-<role>.css`、`index-tail.css`（`_mode` / `_third-party` / `_search` / `_extra` 全站通用）、`extra-<role>.css`。首页装配 278KB（-43%），文章页 295KB（-39%）；未被引用的 `room` / `album_detail` 分块不落盘。
- `themes/anzhiyu/layout/includes/head.pug` 增加 `<!--CSS_CHUNKS-->` 占位点与 `/js/css-chunks.js`；构建期 exit 钩子按页面路径角色插入对应 `<link>` 并自带 `?v=<内容哈希>`，先于 `asset-version.js` 执行。
- `/js/css-chunks.js` 由构建期生成，监听 `pjax:complete` 按目标 URL 补载缺失分块，并按 `want` 顺序锚定前一块插入，保证 pjax 后的层叠顺序与首屏一致，且始终位于 `custom.css` 之前。
- 把 nib 遗留前缀剥离逻辑抽到 `scripts/lib/strip-legacy-css.js` 供 `scripts/filters/strip-legacy-css-prefix.js` 与拆分钩子共用：原顺序下 `a-` 钩子先于前缀过滤器执行，若切分前不剥离，exit 写盘会把未剥离前缀的核心 CSS 覆盖回 255KB。

### Verification

- 11 道闸门全绿；`index.css` 核心 168167 字节，分块总和与原 485363 字节产物吻合（差额为未生成的 room/album_detail 与标记注释）。
- 无头 Chrome / CDP 实测中英文首页、关于、朋友圈、友链、音乐、标签、404、文章页：CSS 分块 0 个 4xx、无 `@@CSS_SPLIT` / `CSS_CHUNKS` 残留；暗色模式 `data-theme="dark"` 生效；pjax 首页 → 关于 → 首页补载顺序正确。

---

## [2027-01-01] — 朋友圈 CSS 外置 + 动态 import

对应提交：`906f2c8`（代码）、见 README 版本表（文档）。

### 背景

`source/js/friends/index.js`（492KB）此前**并非全站加载**，只有 `/fcircle/` 与 `/en/fcircle/` 两页引用；真正的问题在朋友圈页自身：Vue3 + Element Plus 的样式以 `e.innerHTML="..."` 在运行时注入了 152.6KB CSS，与业务 JS 挤在同一个 492KB 文件里串行下载、解析。

### Changed

- 抽出运行时注入的 152.6KB CSS 到 `source/css/friends.css`（逐字节核对一致，含 `@charset` 头），由 `fcircle.pug` 用 `<link rel="stylesheet">` 引用；JS 从 492KB 降到 338KB（-31%），样式与脚本并行下载并独立缓存。
- `fcircle.pug` 改为内联 `<script data-pjax>` 动态 `import('/js/friends/index.js')`，bundle 暴露 `window.__createFriendsApp` 工厂函数。Pjax 替换 `#body-wrap` 时会移走新页面的 `<script>` 标签但执行内联脚本，且 `import()` 命中模块缓存后模块体不再重跑——每次调用工厂建全新 Vue app，等价于原版 pjax 重执行整份脚本的语义，同时避免重复下载/解析。
- `scripts/events/asset-version.js` 与 `tools/verify-asset-version.js` 同步覆盖动态 `import('/js/...')` 的 `?v=<hash>` 版本化与裸引用检查（附自检正反例），避免 `/js/*` 一年 immutable 锁住旧代码。
- `hexo-offline.config.cjs` 的 `globIgnores` 补 `**/friends.css`，不让单页专用大样式进入全站 SW 预缓存。

### Verification

- 11 道闸门全绿。
- 无头 Chrome 实测：中英文朋友圈页 CSS/JS 均 200，Vue 挂载成功；pjax 首页 → 朋友圈 → 首页 → 朋友圈往返后仍正常挂载（`rootChildren:1`）；首页不请求 friends 资源。

---

## [2027-01-01] — 全站内联脚本外置

对应提交：见 README 版本表。

### Added

- `scripts/events/a-site-init-extract.js`：构建末期（exit 阶段）把逐字重复的全站内联脚本抽成 11 个外置文件并替换页面引用。每块保持原位置不动（`site-guard` 在 main.js 前、`site-pjax` 依赖前面的 pjax.min.js、运行时间/mermaid 依赖执行点的 DOM 进度，都不能整体前置合并）；按语言分组逐字节校验，以出现次数最多的变体为准，404 / tags/CI 等少数结构不同的页该组自动保留内联。提取器自带内容哈希写 `?v=`，不依赖与 asset-version 的加载顺序。
- 产物：`site-config(-en)` GLOBAL_CONFIG（i18n 文案分语言）、`site-store` saveToLocal、`site-guard` reload-guard、`site-console` 控制台打印消除、`site-runtime(-en)` 运行时间、`site-mermaid` mermaid 检测、`site-change(-en)` changeContent、`site-pjax` pjax 初始化（zh/en 逐字节相同，单文件）。

### Changed

- 410 个 HTML 的内联脚本净减约 8.8MB（首页 24.6KB → 约 10KB：页面特有的 `GLOBAL_CONFIG_SITE`（pjax 按 `#config-diff` 跨页替换）、lazy-fallback（要尽早启动轮询）、SW 注册（仅首页）、waline/打字机等保留内联）。
- `tools/verify-dynamic-color.js` 接线检查感知外置形态：页面引用 `site-config.js?v=` 时 `dynamicColor` / `aos.selectors` / `mainTone: undefined` 的检查转移到文件内容，引用本身必须带 `?v=`；自检加外置形态正反例 4 条。

### Verification

- 11 道闸门全绿。
- 无头 Chrome 实测：首页/文章页/英文首页/404 全局对象全部就位（GLOBAL_CONFIG、saveToLocal、meting_api、visitorMail、pjax）、控制台打印消除生效、打字机激活、懒加载正常、动态主题色 token 正常（首页 `#556fac` / 文章 `#626bad`）；`pjax.loadUrl` 跳转后 refreshFn 正常；英文站拿到英文文案版（Running for…）。

---

## [2027-01-01] — 追番 422 张封面本地化

对应提交：见 README 版本表。

### Added

- `source/img/bangumis/`：419 张番剧封面（按首个使用它的番剧 season id 命名 `.webp`，3 组重复封面共享文件）+ `rate_star_2x.png`（评分星星 sprite，由 `bangumi-pug-local.js` 在产物里替换 jsdelivr 地址）。原图来自 `i0.hdslb.com`，单张约 0.2–1.5MB PNG/JPG（页面显示宽仅 110px）；sharp 统一压成宽 240px webp q78，全部合计 7.8MB（平均 19KB/张，约为原图体积的 2%）。

### Changed

- `source/_data/bangumis.json`、`source/bangumis.json`、`source/en/bangumis.json`（插件 SSR 数据 / 中文分页 fetch / 英文分页 fetch + 英文页构建源）共 422 处 `cover` 从 `https://i0.hdslb.com/...` 改为 `/img/bangumis/<id>.webp`，产物 HTML 里 `data-lazy-src` 会由 image-assets 自动补 `?v=`。
- `bangumi-pug-local.js` 修掉一个本地化后才暴露的插件 bug：卡片模板把 src 拼成 `('https:' + item.cover.replace(/^https:/, ''))`，对 `https://` 封面是恒等回环，对站内相对路径却拼出 `https:/img/...` 单斜杠死链——客户端渲染的 422 张卡 load 事件前就整体 error，全部落进兜底占位图。预编译产物里改为直接用 `item.cover`，并加一道产物级 `https:(\/img\/bangumis\/)` 修复兜底（第一版正则误写成 `https:\/(\/img\/...)`，`https:\/` 已吃掉斜杠导致永远匹配不到单斜杠串，clean 构建后才暴露）。
- `themes/anzhiyu/sw-rules.js`：删掉过时的 `i0.hdslb.com` SW 跳过规则（第一处本就被第二处重复赋值覆盖，属死代码；第二处保留 meting.qjqq.cn）。

### Verification

- 11 道闸门全绿（`hexo clean` + 全量 generate 后）。
- 无头 Chrome 实测 `/bangumis/` 与 `/en/bangumis/`：可见 10 张全部真实 webp（`naturalWidth=240`、无 `data-bgm-fb` 兜底标记、`data-bgm-loaded=1` 骨架屏收尾），翻页后同样；全程 hdslb / jsdelivr / elemecdn 外域请求 0。
- 抽查 `/img/bangumis/28228775.webp` 等 200 + `image/webp`。

---

## [2027-01-01] — 文章页标签胶囊跟随主题色 + 番剧封面骨架屏

对应提交：`da4562c`。

### Changed

- **文章页头部标签改胶囊**（`source/css/custom.css`、`source/js/dynamic-color.js`）：`#post-firstinfo` 里的标签原来是纯白文字 + `opacity: .8`，压在头图上辨识度弱，和前面「原创 / 分类」两个圆角块也不成组。改成 `border-radius: 999px`、高 26px 的实心胶囊，底色取 `--anzhiyu-theme`（动态主题色），悬停切 `--anzhiyu-theme-deep` 并抬 1px。
- **新增 `--anzhiyu-on-theme` 文字色 token**（`dynamic-color.js`，同时加进 `TOKEN_KEYS` 随无种子页清除）：压在实心主题色上的文字色随明暗模式切换——亮色主色是深色调（OKLCH L≈.55）配白字，暗色主色是浅色调（L≈.80）配近黑 `#14131a`，两边都落在色板已有的 4.5:1 对比度兜底内。没有种子（脚本未跑 / 无头图页）时亮色回退主题默认蓝 + 白字，暗色用一条 `[data-theme='dark']` 规则回退近黑字（此时主题默认主色是深黄 `#f2b94b`，白字压不住）。移动端保持主题原行为（隐藏）。
- **追番页封面骨架屏**（`source/css/custom.css`、`scripts/filters/bangumi-pug-local.js`）：B 站图床封面出来慢时格子是一片纯色。懒加载占位是 1×1 透明 gif，所以在 `.bangumi-picture` 底下铺一层 `::before` 横向扫光（底色 `--bangumi-surface-strong` 浅 `#eef3f8` / 深 `#29313d`），真实封面（`img` z-index 1）画上去自然盖住。`bangumi-pug-local.js` 的 head 捕获脚本新增 `load` 监听：图片 `naturalWidth ≥ 2`（排除 1×1 占位 gif）给 `.bangumi-picture` 打 `data-bgm-loaded="1"`，扫光停掉并淡出；封面失败走原兜底图时也同步打标。客户端分页插入的卡片同样适用。
- 选择器带 `#page #article-container`：插件样式是后注入的 `<style>`，与 custom.css 同级会被压掉。`prefers-reduced-motion: reduce` 时只留静态底色不闪。

### Verification

- 11 道闸门全绿（`hexo clean` + 全量 generate 后）。
- 无头 Chrome 实测 `/posts/8c9b77f9/`：4 个标签胶囊宽 294px、末项右边界 466px 远小于头区 1396px；亮色 `#626bad` + 白字、暗色 `#aeb9f8` + `rgb(20,19,26)`；悬停 `--anzhiyu-theme-deep` + `translateY(-1px)`；暗色清空 token 回退 `#f2b94b` + 近黑字；移动端 `display:none`。
- 实测 `/bangumis/`：422 张卡片中可见 10 张均 `data-bgm-loaded="1"`、扫光 `animation:none; opacity:0`；强制退回占位时扫光 `bgm-skeleton-shimmer` 恢复（底色 `rgb(238,243,248)`），换回真实封面后 2.5s 内重新收尾；点「下一页」客户端渲染的 10 张卡片也全部打标。

---

## [2027-01-01] — Meting 与 AI 摘要接口同域反代

对应提交：`664f0d8`（接口反代与前端换前缀）、`6aac1dd` + `810dffb`（歌单 JSON 绝对地址改写）。

### Added

- `functions/api/meting/[[path]].js`：`/api/meting/*` → `https://api.injahow.cn/meting/*`。`redirect: 'manual'` 原样透传 302（音频/封面跳 126.net 源站这一跳不变），统一 `no-store` 避免边缘缓存把带时效的签名 URL 继续发出去；上游 8s 超时回 504 JSON。
- `functions/api/tianli/[[path]].js`：`/api/tianli/*` → `https://summary.tianli0.top/*`。摘要是 POST + JSON body、靠 Referer/key 鉴权，请求头原样透传（只删 CF 生成的那几个），朗读音频 `/audio` 是 GET；10s 超时。

### Changed

- `_config.anzhiyu.yml` 的 `CDN.option.meting_api` 从 `https://api.injahow.cn/meting/?...` 改为 `/api/meting/?...`（`additional-js.pug` 每个页面注入的 `window.meting_api` 随之全站换掉 411 处）；`source/json/music.json` 的 150 条 url/cover/lrc 同步换前缀。
- `themes/anzhiyu/source/js/anzhiyu/ai_abstract.js` 两处写死的 `https://summary.tianli0.top/`（POST 摘要）与 `/audio?...`（GET 朗读）改为 `/api/tianli/`、`/api/tianli/audio?...`。本站 `post_head_ai_description.mode: local` 平时不请求该域，但切到 `tianli` 或开 `switchBtn` 后也不会再被 CSP 拦掉。
- `scripts/events/cloudflare-headers.js` 的 CSP `connect-src` 从 `'self' https://api.injahow.cn https://img2color-go.vercel.app` 收成 `connect-src 'self'`。`img2color-go.vercel.app` 只在 `posts/d94f2a17` 的旧配置示例正文里出现，本站动态主题色走 `dynamic-color.js`，无实际请求。

### Changed（文档同步）

- `source/_posts/anzhiyu-music-aplayer-meting.md` 的「坑 1」把「站点现在用的是 `meting_api: https://api.injahow.cn/...`」改成同域反代写法并说明 302 透传没变；`source/_data/revisions.yml` 补一条 `机制误判` 台账。

### Fixed

- **歌单 JSON 里的绝对上游地址**：`type=playlist` 上游返回 153 首歌、459 处 `https://api.injahow.cn/meting/?...` 的 `url`/`pic`/`lrc`。只改前端 `meting_api` 不够——APlayer 会照着这些地址直连，被 `connect-src 'self'` 拦掉歌词/封面（控制台报 CSP 违规）。反代对 JSON 响应体做改写，把这些地址换成 `/api/meting/`。第一版正则按普通 `https://` 写，一处都没匹配到：上游把 JSON 里的斜杠转义成了 `\/`，改成每个 `/` 允许可选转义反斜杠后 459/459 命中（`810dffb`）。

### Verification

- 11 道闸门全绿；线上 `/api/meting/?type=lrc` 200 返回歌词、`type=url|pic` 302 到 126.net 且 `no-store`；`/api/tianli/` POST 拿到上游真实 JSON（`正文长度过短`）、OPTIONS 204，证明转发通。
- 无头 Chrome 复检 `/music/`：直连 `api.injahow.cn` 0 次、CSP 违规 0、4xx/失败请求 0，浏览器只剩 `p3/m701.music.126.net` 的封面与音频（img/media 白名单内）。线上 CSP `connect-src 'self'`，`window.meting_api` 为 `/api/meting/?...`，`/json/music.json` 150 条全为同域前缀。
- 全站关键 URL 全 200，旧资源 410、旧域 301、Waline / Vercount / fcircle 反代正常；HTML/CSS/图片/API 缓存头符合分级策略。

## [2027-01-01] — Waline 表情包与友链朋友圈图片本地化

对应提交：`761af7a`（表情包 + 朋友圈图片）、`8a026b6`（sharejs 图标字体）。

### Changed

- **Waline 默认表情包收回本地**：客户端内置 `//unpkg.com/@waline/emojis@1.1.0/weibo`，而 CSP `connect-src` 只放行 `'self'` 与两个接口域，拉 `info.json` 会被直接拦掉。整包（`info.json` + 89 张 png，约 275KB，附原包 GPL-3.0 `LICENSE`）落到 `source/img/emojis/weibo/`，`_config.anzhiyu.yml` 的 `waline.option.emoji` 设为 `[/img/emojis/weibo]`。`reaction` 未显式开启，维持原行为（不显示反应图标，故未下 tieba 的 6 张图）。
- **友链朋友圈两处外链本地化**（`source/js/friends/index.js`）：管理面板 logo `npm.elemecdn.com/anzhiyu-theme-static@1.1.2/img/friends-login-logo.svg` → `/img/friends/login-logo.svg`（44KB）；头像加载失败兜底 `sdn.geekzu.org/avatar/57d8…`（302 到 gravatar）→ `/img/friends/default-avatar.jpg`（2.7KB）。

### Fixed

- **分享按钮图标 404**：上一轮本地化 `sharejs` 只带了 JS+CSS，`share.min.css` 里 `@font-face` 引用的 `../fonts/iconfont.{eot,woff,ttf,svg}` 没落盘，文章页实际请求 `/css/third-party/fonts/iconfont.woff|ttf` 404。从原包 `butterfly-extsrc@1.1.3/sharejs/dist/fonts/` 补齐四件套到 `source/css/third-party/fonts/`（字节数与原包一致），保持原 dist 的 `css/` + `fonts/` 相对布局，不改 CSS。

### Verification

- 11 道闸门全绿；无头 Chrome 实点文章页评论区表情按钮：`info.json` 与 89 张表情图全部从 `/img/emojis/weibo/` 200 加载，`unpkg` 请求 0 次；页面 404/失败请求清零，分享图标字体正常加载。
- 全站产物扫描（HTML 属性 + CSS `url()`）无本地引用指向不存在的文件。

## [2026-12-31] — 第二批 CDN 外链自托管与 CSP 收紧

对应提交：`7c22edd`（`perf: 第二批 CDN 外链自托管，页面请求不再依赖 cbd/cdnjs/elemecdn`）。

### Changed

- **`CDN.option` 再自托管 11 项**：`pace_js`、`waterfall`、`accesskey_js`、`countup_js`、`sharejs`（JS+CSS）、`typed`、`flickr_justified_gallery`（JS+CSS）、`mermaid`、`ali_iconfont_css`（`anzhiyufont` 的 woff2/woff/ttf/eot 与 CSS 同放 `source/css/third-party/iconfont/`）。`third_party_provider` 仍保留 `cbd` 只是给未启用的默认项兜底，页面已不再从 `cdn.cbd.int` 拉任何脚本/样式/字体。
- **模板里写死的图片也收回本地**：追番星级图 `rate_star_2x.png`（`scripts/filters/bangumi-pug-local.js` 在产物里把 `cdn.jsdelivr.net/npm/hexo-bilibili-bangumi@*/lib/img/rate_star_2x.png` 换成 `/img/bangumis/rate_star_2x.png`）、console 提示 `tinggge.gif`、房间页 `tv-screen.gif`/`tv-red.jpg`/`tv-black.jpg`、关于页进度条 `loading-bar.png`。
- **断掉 cbd 依赖**：`head/preconnect.pug` 不再为 `third_party_provider=cbd` 发 `preconnect`；`scripts/events/cloudflare-headers.js` 的 CSP 白名单移除 `cdn.cbd.int`（`script-src`/`style-src`/`font-src`/`connect-src`）。
- **mermaid 补丁**：`mermaid.min.js` 模板字符串里有一行 31 个短横线，命中 `hexo-front-matter` 的「正文中 `---` 分隔符」规则导致整文件被当 YAML 解析、拷贝失败；替换成等号（仅影响错误提示文案）后正常落盘。

### Verification

- 11 道闸门全绿；构建产物 HTML/CSS 外部资源引用只剩 `i0.hdslb.com` 的追番封面（422 张，内容图床，另行评估），首页外链脚本/样式/字体为 0。

## [2026-12-30] — 资源自托管、封面压图与文章页排版优化

对应提交：`fc78e04`（`perf: 关键 CDN 资源自托管、封面/banner 压图、文章页排版与 Waline 请求重试`）。

### Changed

- **六个关键 CDN 资源自托管**（`_config.anzhiyu.yml` 的 `CDN.option` 覆盖 + 文件落到 `source/js/third-party/`、`source/css/third-party/`）：`lazyload`（vanilla-lazyload 19.1.3）、`pjax`（0.2.8）、`fancybox`（@fancyapps/ui 6.1.6 JS+CSS）、`snackbar`（node-snackbar 0.1.16 JS+CSS）、`instantpage`（instant.page 5.2.0）、`pace_default_css`（progress_bar 1.1.10）；另把模板里写死外链的 `qrcode.min.js`（qrcodejs 1.0.0）改到本地 `/js/third-party/qrcode/`。首页 `cdn.cbd.int` 外链从 18 处降到 4 处（剩余 `pace_js`、`waterfall`、`accesskey_js`、`ali_iconfont_css`，非本次范围）。
- **封面与 banner 压图**（20 个文件，4.18MB → 3.46MB）：`cover-32..40` 的 `.webp` 重压 quality 72（如 cover-39 148→118KB、cover-32 91→72KB）、`.jpg` quality 78、`.og.jpg` quality 80；`banner-v3.webp` 182→140KB、`banner-v3.jpg` 354→222KB。页面里 `.webp` 引用带 `?v=<内容哈希>` 自动换键；og/json-ld 走裸 `.jpg` URL 需部署后显式 purge。
- **文章页排版**：`themes/anzhiyu/layout/includes/header/post-info.pug` 同名日不再重复渲染「更新于」；字数与阅读时长合并为图标 + 数值的紧凑写法（`1.9k 字 · 7分钟`）；`source/css/custom.css` 桌面端标题加 `text-wrap: balance` + `max-width: 18em`，移动端正文段落 `margin-bottom: 1.25em; line-height: 1.85`。

### Added

- `source/js/waline-retry.js`（挂 `additional-js.pug`，早于评论脚本加载）：只拦截同源 `/api/waline` 的 GET 请求，网络错误或 408/502/503/504 时 700ms 后重试一次；不重试 POST（评论提交不自动重发），不改其他域名。用于消除 Vercel 冷启动时首屏评论数/阅读量偶发 `Failed to fetch` 停在 spinner 的问题。

### Verification

- 11 道闸门全绿；本地渲染核对：桌面标题两行均衡、移动端标题保持两行、`post-meta` 无重复日期、移动端段落 20px/29.6px；`?v=` 哈希随内容更新（`verify-asset-version` 通过）。

## [2026-12-30] — 刷新探针统计与旧文时间限定

对应提交：`c860924`（`chore(probe): 刷新 12 月探针统计到 251 行，旧文补时间限定`）、`9d405c6`（`docs(probe): 台账补记 12-30 统计刷新后的旧文时间限定`）。

### Changed

- `source/_data/probe-stats.json`：从 `origin/probe:waline/2026-12.jsonl`（251 行）用 `node tools/probe-report.mjs --file` 重算。统计窗口由 12-02~12-09（47 行 / 7.1 天）变为 **12-02 → 12-30（251 行 / 27.7 天）**；`schedule` 组从 0 变为 66 轮（间隔中位 22961s、保留率 16%、comment TTFB 5411ms）；`external-cron` 仍只有 1 轮假数据；无来源 12 行（5%）、失败 27 行。
- `source/_posts/probe-source-attribution.md`、`source/_posts/probe-arrival-compare.md`：旧文里手写的「32 行 / 7 天」「0 轮 / 空表」加上「发稿时（2026-12-10）」时间限定，并补 12-30 刷新注记；未改写原文结论。
- `source/_data/revisions.yml`：补两条 `口径失准` 台账（`probe-source-attribution`、`probe-arrival-compare`）。

### Verification

- 11 道闸门全绿；注入后的表格 token 与产物一致，旧文时间限定已落地。
- 顺带确认 `Home Cache Guard` 最新 run `52703308864` 已 success，12-28 的两次红已自行恢复。

## [2026-12-29] — 首页按钮实点排查新文与提交时间补记

对应提交：`e8f9d8a`（`docs: README 版本表与 CHANGELOG 补 12-28 精确提交时间`）、`fe9ec32`（`新文：按钮套在链接里，onclick 把跳转拦掉了——首页「更多推荐」实点排查`）。12-28 条目下 `0ac5c79` / `e7605b2` / `d0b7d3b` / `2fef461` 的本地提交时间也在 12-29 凌晨，统一按 UTC 归在 12-28 条目。

### Changed

- `README.md` 版本表与 `CHANGELOG.md` 补记 12-28 提交的精确时间（`Asia/Shanghai` 与 GitHub UTC 双标注，附跨零点口径说明）。
- 探针到期提醒 prompt 末尾精简为「推送成功。」；触发时间 2027-03-02 09:00 +08:00 与轮换步骤不变。
- IAB 手动触发 `e8f9d8a` 的 Deploy（`52343007891`）成功，后续自动 Cache Purge（`52343180447`）成功。

### Added

- 新文 `source/_posts/onclick-inside-anchor-todaycard.md`（abbrlink `d3b9e473`，封面 `cover-39`）：以无头 Chrome 实点还原首页「更多推荐」按钮的行为——内联 `onclick` 用 `stopPropagation()` + `preventDefault()` 拦掉父级 `a#todayCard` 跳转、改调 `hideTodayCard()` 展开 6 张置顶卡；附修复后的 `top.pug` 与 i18n 同步。

### Verification

- 11 道闸门全绿；文章页 / `sitemap.xml` / `search.xml` / `atom.xml` / 首页收录与 `og:image` 正常；线上关键 URL、旧资源 410、反代与旧域 301 体检通过。

## [2026-12-28] — 首页按钮修复、英文追番同步与交付新文

对应提交（时间按 `Asia/Shanghai`，括号为 GitHub Actions 显示的 UTC）：`d7c496d`（12-28 00:22 / 12-27 16:22Z）、`0ac5c79`（12-29 00:38 / 12-28 16:38Z）、`e7605b2`（12-29 00:44 / 12-28 16:44Z）、`d0b7d3b`（12-29 00:49 / 12-28 16:49Z）、`2fef461`（12-29 00:53 / 12-28 16:53Z）。

### Changed

- `themes/anzhiyu/layout/includes/top/top.pug`：删掉首页「更多推荐」上的 `onclick`（原行为是拦掉父级跳转、淡出今日推荐卡），点击改为冒泡到 `a#todayCard` 真进总纲页 `/posts/a7c3e91b/`；`_config.yml` i18n 映射同步把「更多推荐」改为「查看总纲」。
- `source/en/bangumis.json`：同步中文源 `source/_data/bangumis.json` 新增条目，修复 CI `verify-bangumi-i18n` 持续失败。
- `README.md` 版本更新表刷新最近 3 条；`d0b7d3b` 同步 README 版本表与 CHANGELOG 至 12-28 现状，并修正旧版「`CHANGELOG.md:19`」过时行号说法。

### Added

- 新文 `source/_posts/gates-and-delivery-in-detail.md`（abbrlink `41332246`）：把 11 道闸门、CI 六步与闸门管不到的交付三件写成可执行命令与实测数字。

### Verification

- 11 道闸门全绿；无头 Chrome 实点按钮验证跳转总纲页与中英文文案；线上关键 URL、旧资源 410、反代与旧域 301 全部正常。
- 首页守卫本地 `--check`：边缘与源站均 16 条文章链接、一致。`Cache Purge #52339929533` 的 `Verify home freshness` 曾失败；`d0b7d3b` 触发的 `Deploy #52340691793` 与 `Cache Purge #130`（`52340901757`）全部成功，`Verify home freshness` 通过，CI 红已消。

## [2026-12-27] — DEPLOY.md 下游同步与旧内容处置规则

对应提交：`6a8e07b`（`docs: 同步 DEPLOY.md 6 行旧版残留；新增旧内容处置规则`）。

### Changed

- `DEPLOY.md` 6 行旧版残留同步到现行状态：`21` / `78` / `91` 行的闸门数改为 11 道（1 源码 + 10 产物），`81` 行封面改为 `cover-32..40` 并补 `GONE_COVER` 410 说明，`145` / `146` 行验收命令换成 `cover-32` / `cover-32.og.jpg`。
- `README.md` 文档索引补 `OLD_CONTENT_POLICY.md`，版本更新说明刷新最近 3 条。

### Added

- 新增 `OLD_CONTENT_POLICY.md`：把本次旧内容处置规则固化为可执行文档——唯一判据「照着做会不会做错」、按对象分流矩阵（文档 / 文章 / URL / 静态资源）、三条禁止做法、下游同步 SOP、取证命令与本次执行记录。

### Verification

- 旧版特征词复扫 `*.md`：除 `CHANGELOG.md`、`OLD_CONTENT_POLICY.md`、`DEPLOY.md`、`README.md` 中说明旧域 301、对账与扫描规则的有意引用外，0 命中。

## [2026-12-26] — 新增 CHANGELOG 与版本更新说明

对应提交：`4ae2580`（`docs: 新增 CHANGELOG 记录 README 重写，补文档索引`）及本次提交；新增 `CHANGELOG.md`，README 文档索引同步。

- README 增加「版本更新说明」章节：以日期 + commit 标识版本（不打 semver tag），列出最近三条更新并链接到本文件。

## [2026-12-26] — README 全量重写

对应提交：`0464fdd`（`docs: 重写 README，同步当前站点、架构、闸门与 CI 现状`）；改动文件：`README.md`（103 增 / 180 删，153 行）。

### 背景

旧版 README 停留在换域与功能接入之前，多处与线上真实状态冲突：站点仍写 `exia-blog.pages.dev`、评论与统计标注「未接」、封面编号 `cover-23..31`、闸门写 7 道、功能开关表大半失效，且「已知取舍」小节重复出现两次。

### Changed

- **项目概览**：正式域统一为 `https://hexnote.cv`，标明 Hexo 8.1.2 + 安知鱼 1.7.1（vendor）、Direct Upload、Node 22、旧域由 `functions/_middleware.js` 301。
- **快速开始**：补齐 `npm ci` / `server` / `clean` / `build`、crc32 abbrlink 查重、英文稿 `lang: en`、站内链接校验、图片换名规则、`cover-32..40` 自动映射与最短闸门链。
- **目录结构**：覆盖 `scripts/events/` 7 个 exit 后处理、`scripts/generators|filters|helpers|lib`、`functions/_middleware.js`、`functions/api/` 四组同域反代、`tools/` 与 7 条工作流。
- **部署与 CI**：1 道源码闸门 + 10 道产物闸门；列出 7 条工作流用途与 3 个 Secrets 的权限分工（部署 token 无 zone 权限、purge token 独立）。
- **主题 vendor 与升级**：更新为当前主题内 5 处实改清单，替代旧版「改过两处」的说法。
- **文档索引**：汇总 `DEPLOY.md`、`CACHE_PURGE_TOKEN.md`、`REPORTS_KV_CHANGELOG.md`、`source/_data/revisions.yml`。

### Added

- **关键机制**章节：多语言（`{cache:false}`、`Query.sort()` 返回新 Query）、AOS + 动态主题色（`mainTone.enable` 必须为 `true`）、immutable 缓存与「先部署 middleware 再 purge」、Waline/Vercount 同域反代、探针固定顺序造成的冷启动偏差。
- 说明 Direct Upload 不清理旧资产、下架文章须同步 `UNPUBLISHED_PATHS`，以及 Direct Upload 与 Git 集成不能原地互改。

### Removed

- 过时的功能开关大表（含「需要补凭据才能开」「看过后没开的」）与 `AI 摘要 local 模式` 说明，实际配置以 `_config.anzhiyu.yml` 为准。
- 重复的「已知取舍」小节、「上线后要改的地方」模板提示、完整的 Git 集成迁移步骤（保留一句约束说明）。

### Verification

- README 内 5 个文档链接与 12 处路径引用逐条核对，无失效链接（仅保留 `<name>_en.yml` 占位与已删除的 `source/js/pug.js` 文字说明）。
- 提交 `0464fdd` 已推送到 `main`；本次仅文档变更，不触及构建产物与线上资源。

## [2026-12-25] — 探针冷启动偏差分析发布

对应提交：`0a890d8`；新增文章 `source/_posts/probe-order-cold-start-bias.md`（abbrlink `af9c8933`，封面 `cover-32`）。

- 用 12 月 197 行探针数据证明 `comment` 慢约九倍来自固定 `comment → article → site` 串行顺序下的 Vercel 冷启动，而非端点差异；11 道闸门全绿，探针脚本本身未改。
