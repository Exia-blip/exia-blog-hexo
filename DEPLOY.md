# 部署链路手册（照这个做）

> 适用仓库：`Exia-blip/exia-blog-hexo`（`main`）｜产物直传 Cloudflare Pages 项目 `exia-blog`｜正式域 `https://hexnote.cv`
> 本文只写当前线上真实在跑的方式（Direct Upload + GitHub Actions）。所有数字取自本仓库脚本与工作流，改脚本时同步改这里。

---

## 1. 一条命令的总览

```
git push origin main
   │
   ▼
GitHub Actions: .github/workflows/deploy.yml（Deploy to Cloudflare Pages）
   ├─ Checkout
   ├─ Setup Node          ← .node-version（22）
   ├─ Restore node_modules ← actions/cache，key 绑 package-lock.json
   ├─ Install deps         ← npm ci（仅缓存未命中）
   ├─ Verify source        ← node tools/verify-post-links.mjs（源码内链，生成前拦）
   ├─ Build                ← npx hexo generate → public/
   ├─ Verify               ← 10 道产物闸门（加源码闸门共 11 道，任一失败即中止，不发布）
   └─ Publish              ← cloudflare/wrangler-action@v4
                             pages deploy public --project-name=exia-blog --branch=main
   │
   ▼
Cloudflare Pages（exia-blog）→ https://hexnote.cv
   └─ 部署完成后：cache-purge.yml（可选，见 §4）
```

同分支连续推送用 `concurrency`（`pages-deploy-${{ github.ref }}`）只保留最新一次；也可以到 Actions 页面 **Run workflow** 手动触发一次部署。

**为什么是 Direct Upload 而不是 Git 集成**：Git 集成与 Direct Upload 不能在同一个项目上原地互改，要换就得新建项目。现有 `exia-blog` 是 Direct Upload 项目，别在控制台给它"连接 Git"。

---

## 2. 发版前必跑的闸门（顺序固定）

```bash
# 1) 写/改文章后，generate 之前先跑源码闸门：正文里所有 /posts/<8位hex>/ 必须在已发布文章的 abbrlink 库里
node tools/verify-post-links.mjs

# 2) 全量重建（改过 .styl / custom.css / 封面映射 / 配置，必须删 db.json）
rm -f db.json && rm -rf public
node node_modules/hexo-cli/bin/hexo generate

# 3) 产物闸门（与 CI 的 Verify 步骤相同）
node tools/verify-asset-version.js
node tools/verify-overview-stats.js
node tools/verify-json-ld.js
node tools/verify-autolink.js
node tools/verify-revisions.js
node tools/verify-search-index.js
node tools/audit-links.mjs
```

| 闸门 | 拦什么 |
| --- | --- |
| `verify-post-links.mjs` | 正文里猜的 abbrlink、占位符 `???`、草稿目标 |
| `verify-asset-version.js` | CSS/JS/图片引用漏挂 `?v=<内容哈希>`（immutable 缓存会发旧字节） |
| `verify-overview-stats.js` | 总纲页 `@@TOKEN@@` 残留、数字与产物不一致 |
| `verify-json-ld.js` | 每篇恰好 2 块 JSON-LD、og:image / twitter:image 不指旧图/旧域、`cover-N.og.jpg` 映射对 |
| `verify-autolink.js` | markdown-it linkify 把 `1.2.0.Ca` / `main.py` 之类误转成外链 |
| `verify-revisions.js` | `source/_data/revisions.yml` 字段合法、commit 是真实 SHA、文章存在 |
| `verify-search-index.js` | `search.xml` 条数/体积上限（当前全量约 95KB、107 条） |
| `audit-links.mjs` | 产物里所有站内 href 是否对应真实页面 |

> 注意：验证退出码别走管道（`node x.js | head` 的 `$?` 是 `head` 的）。用 `node x.js >/dev/null 2>&1; echo $?`。
> 生成 OOM 时用 `NODE_OPTIONS=--max-old-space-size=8192 node node_modules/hexo-cli/bin/hexo generate`；崩溃退出码 127 不是"命令不存在"。

---

## 3. 写一篇文章的标准流程

1. 在 `source/_posts/<slug>.md` 新建，front-matter：`title`、`date`、`categories`、`series`（可选）、`description`（feed/搜索摘要来源）、`cover`（可省，按分类自动映射）。
2. `abbrlink` 用 slug 的 crc32（hex 8 位）：`node -e "const z=require('zlib');console.log((z.crc32(Buffer.from('<slug>'))>>>0).toString(16).padStart(8,'0'))"`；加文前 `grep -rn "<abbrlink>" source/` 确认不撞车（重复会被静默丢一篇）。
3. 若文章属于某系列，把 slug 加进 `themes/anzhiyu/scripts/helpers/series-nav.js` 的 `SERIES` 数组（顺序即上/下篇顺序，写死）。
4. 站内链接只写 `/posts/<abbrlink>/` 或真实页面路径；写完跑 `node tools/verify-post-links.mjs`。
5. 按 §2 顺序生成 + 跑 11 道闸门（1 道源码 + 10 道产物），全 0 再提交。
6. `git add` 文章 + `series-nav.js` → `git commit` → `git push origin HEAD`，等 CI 部署（见 §6 验收）。

**封面规则**：栏目封面为 `source/img/cover-32..40`（动漫人物版），`scripts/filters/category-cover.js` 按分类/abbrlink 哈希自动映射；`cover-5..31` 已进 CDN 且文件已删，勿复用编号，`functions/_middleware.js` 的 `GONE_COVER` 对这些旧路径判 410。`/img/*` 一年 immutable，**换图必须换新文件名**，不能用同路径覆盖。og 图是 `cover-N.og.jpg`，裁切安全区 y∈[85,715]，图形不能超出。

**改过 before_post_render 输出的字段（如 cover 映射）后必须删 `db.json` 再 generate**，否则 Hexo 复用缓存里的旧值，产物仍指旧文件。

---

## 4. 工作流与 Secrets

| 工作流 | 触发 | 作用 |
| --- | --- | --- |
| `deploy.yml` | push `main` / 手动 | 构建 → 11 道闸门 → `wrangler pages deploy` |
| `cache-purge.yml` | `workflow_run` Deploy 完成 | 用 `CF_PURGE_TOKEN` 清 `/css /js /img` 等裸路径旧缓存；secret 未配则跳过不变红 |
| `home-cache-guard.yml` | 定时 | 守卫首页 HTML 缓存策略不被改坏 |
| `probe.yml` / `keepalive.yml` | 定时 | 探测与保活（数据写 `probe` 分支，与部署无关） |
| `bangumi.yml` | 定时/手动 | 追番数据 |
| `probe-cf-kv.yml` | 手动 | KV 探测 |

**Secrets（名字，不含值）**

| Secret | 用途 | 权限要求 |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | `wrangler pages deploy` | 最小权限：仅 Pages 部署，**无 zone 权限** |
| `CLOUDFLARE_ACCOUNT_ID` | wrangler 账号定位 | — |
| `CF_PURGE_TOKEN` | `cache-purge.yml` 清边缘缓存 | 需 zone Cache Purge 权限，**仅挂在 purge 工作流**，别并回部署 token |
| `GH_PROBE_TOKEN` | 外部探测 dispatch 用 | 只读/触发权限，按需 |

**两枚 token 分开**是故意的：部署 token 无 zone 权限，purge 需要 zone 权限；合并后要么扩权要么失效。不要为了省事改回单 token。

---

## 5. Direct Upload 的四个特性（踩过才知道）

1. **不会删旧资产**：文章 `published: false` 或删文件后，线上旧 URL 仍 200 返回旧全文（按 URL purge 也无效——边缘 MISS 回源，Pages 从自己 asset 层继续吐旧 HTML）。解法：`functions/_middleware.js` 的 `UNPUBLISHED_PATHS` 判 404 + `no-store`。**删文章/下架文章必须同步把路径加进这个集合**。
2. **边缘缓存跑在 Functions 之前**：边缘已有缓存对象时整个 middleware 不执行（裸路径 HIT 200，加 `?x=` 才进 Function）。所以拦截逻辑只对 MISS 生效；已缓存内容必须等缓存过期或显式 purge。
3. **immutable 资源同路径不刷新**：`/img/*`、`/css/*`、`/js/*` 一年 immutable。图片/封面换名；CSS/JS 由 `asset-version.js` 挂 `?v=<hash>` 自动换 URL。
4. **HTML 缓存 60 秒**：`Cache-Control: public, max-age=0, no-transform, s-maxage=60`。验收时刚部署完可能读到旧副本，确认用 `?cb=<随机数>`。

**域名与 301**：`functions/_middleware.js` 里 `LEGACY_HOSTS = ['exia-blog.pages.dev', 'exia.dpdns.org', 'www.hexnote.cv']`，非正式域统一 301 到 `CANONICAL_ORIGIN = 'https://hexnote.cv'`（保留路径与查询串）。`_redirects` 不支持 host 级跳转，按 host 跳只能走 middleware。

**自定义域显示「活动」不等于路由已下发**：DNS 对、控制台全绿、线上仍空 body 404（`content-length: 0`）时，**再触发一次部署**（空 commit 或 Run workflow），不要删了重加重绑。部署窗口内也会有几十秒瞬时空 body 404，形态一样，先看是不是刚 push。

---

## 6. 部署后验收（照抄）

```bash
# 等部署完成（轮询新内容出现即算上线）
for i in $(seq 1 45); do
  code=$(curl -s -o /tmp/post.html -w '%{http_code}' --max-time 10 "https://hexnote.cv/posts/<abbrlink>/?cb=$RANDOM")
  if [ "$code" = 200 ] && grep -q '<标题关键词>' /tmp/post.html; then echo "LIVE after $i tries"; break; fi
  sleep 8
done

# 文章页元数据
grep -o '<title>[^<]*' /tmp/post.html | head -1
grep -o 'og:image" content="[^"]*"' /tmp/post.html

# 收录面（search/atom 遇旧副本加 ?cb= 再拉一次）
curl -s "https://hexnote.cv/sitemap.xml?cb=$RANDOM" | grep -c <abbrlink>
curl -s "https://hexnote.cv/search.xml?cb=$RANDOM"  | grep -c <abbrlink>
curl -s "https://hexnote.cv/atom.xml?cb=$RANDOM"    | grep -c <abbrlink>
curl -s "https://hexnote.cv/?cb=$RANDOM"            | grep -c <abbrlink>

# 新封面/og 图是否 200（按需）
curl -s -o /dev/null -w '%{http_code}\n' https://hexnote.cv/img/cover-32.jpg
curl -s -o /dev/null -w '%{http_code}\n' https://hexnote.cv/img/cover-32.og.jpg
```

验收合格线：文章页 200 且标题/og:image 正确；sitemap、search.xml、atom.xml、首页四处都含新 abbrlink；本次新增/替换的资源 URL 全 200；页面无已删除的旧封面/旧图编号引用。

---

## 7. 应急与回滚

| 场景 | 做法 |
| --- | --- |
| 内容有问题要回退 | `git revert <commit>` → push，走正常 CI；不要直接在线上手改 |
| CI 红了 | 看 Actions 日志定位是哪道闸门；闸门红就修源码/产物，别绕过或删用例 |
| CI 卡住/想跳过排队重发 | Actions → Deploy to Cloudflare Pages → **Run workflow** |
| 本地应急直传 | `npm run deploy`（= clean + generate + wrangler 直传；需本机 `npx wrangler login`）。**别和 CI 同时发**，双通道会互相覆盖 |
| 裸路径旧字节不更新 | `node tools/cf-cache.mjs purge` 或走 `cache-purge.yml`（需 `CF_PURGE_TOKEN`） |
| 文章下架仍可访问 | 路径加进 `functions/_middleware.js` 的 `UNPUBLISHED_PATHS`（+ 提交 push） |
| 某旧域没跳转 | 看 `LEGACY_HOSTS` 是否含该 hostname，middleware 只对精确匹配生效 |
| 构建 OOM | `NODE_OPTIONS=--max-old-space-size=8192 node node_modules/hexo-cli/bin/hexo generate` |

---

## 8. 常见报错对照

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `verify-asset-version` / `verify-json-ld` 双红，报旧封面 404 | 改了 `before_post_render` 的 cover 映射但没删 `db.json` | `rm -f db.json && rm -rf public` 重新 generate |
| 闸门输出 `checked===0` 却"通过" | 自检用例被删空 | 恢复用例数组，闸门对空用例判死 |
| 线上刚部署却看到旧 HTML | 边缘 `s-maxage=60` | 加 `?cb=` |
| 刚部署完瞬时空 body 404 | 切 asset 层窗口 | 等 30–60 秒；持续则再触发一次部署 |
| `npx hexo` 退出码 127 | 生成 OOM 崩溃的退出码 | 加 `NODE_OPTIONS` 后重跑 |
| `git+ssh://` `npm ci` 失败 | lockfile 里 git 依赖被规范化成 ssh | 避免 git 依赖；主题已 vendor 在 `themes/anzhiyu/` |
| `search.xml` 首次拉取不含新文 | 边缘旧副本 | `?cb=` 再拉；确认本地 `public/search.xml` 已含新文 |
