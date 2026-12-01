# Exia 的博客

Hexo 8 + [安知鱼 AnZhiYu](https://github.com/anzhiyu-c/hexo-theme-anzhiyu) 1.7.0，部署在 Cloudflare Pages。

- 站点：https://exia-blog.pages.dev
- 源码：Hexo Markdown，`main` 分支
- 构建：`npx hexo generate` → `public/`

---

## 本地开发

```bash
npm install          # 首次
npm run server       # http://localhost:4000，改文件即时刷新
npm run build        # 生成静态文件到 public/
npm run clean        # 清掉 public/ 和缓存（换主题/改配置后建议跑一次）
```

Node 版本见 `.node-version`（22）。

## 写文章

```bash
npx hexo new "文章标题"          # 生成 source/_posts/文章标题.md
npx hexo new page "页面名"        # 生成 source/页面名/index.md
```

front-matter 必填 `title`，`abbrlink` 会自动生成（URL 形如 `/posts/f4bdcb3c/`，标题改了链接也不会变）。

图片放 `source/img/`，引用写 `/img/xxx.jpg`。

## 目录结构

```
_config.yml              站点配置（标题、URL、permalink、插件）
_config.anzhiyu.yml      主题配置（导航、外观、功能开关）
source/_posts/           文章
source/_data/            主题数据（creativity.yml 首页技术栈图标）
source/img/              图片资源（含本地技术图标 tech/）
source/css/custom.css    自定义样式（覆盖主题）
.github/workflows/       推送到 main 自动部署 Cloudflare Pages
```

---

## 部署

### 方式 A：Cloudflare Pages 对接 GitHub（推荐，一次配置长期自动）

1. 把仓库推到 GitHub。
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git → 选仓库。
3. 构建设置：
   - Framework preset：`None`
   - Build command：`npm ci && npx hexo generate`
   - Build output directory：`public`
   - 环境变量：`NODE_VERSION=22`
4. 保存部署。之后每次 `git push` 到 `main` 都会自动构建发布。

### 方式 B：GitHub Actions 直接推（仓库里已配好）

`.github/workflows/deploy.yml` 会在 push 到 `main` 时构建并 `wrangler pages deploy`。

需要在 GitHub 仓库 Secrets 里加两项：

| Secret | 取值 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare → My Profile → API Tokens，权限 `Cloudflare Pages:Edit` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Dashboard 右侧 Account ID |

两种方式选一个即可，不要同时开，否则每次 push 会重复部署。

### 方式 C：本地手动发布

```bash
npm run build
npx wrangler pages deploy public --project-name=exia-blog --branch=main
```

---

## 上线后要改的地方

- `_config.yml` → `url`：换成正式域名（现在写的是 `https://exia-blog.pages.dev`）。
- `_config.anzhiyu.yml` → `social`：解除 `Github` 那行注释，把 `yourname` 换成自己的用户名。
- `_config.anzhiyu.yml` → `avatar` / `index_img` / `default_top_img`：换成自己的图（放 `source/img/`）。
- 域名绑定：Cloudflare Pages → Custom domains。

## 已知取舍

- 首页 `home_top.banner` 推荐卡片指向 `1b2c3d4e`（《你好，世界》），换置顶文章要同步改 `link`。
- 主题自带的 `type: about` 作者页依赖 `source/_data/about.yml`，本站没启用，关于页走普通文章模板。
- 评论、搜索、统计默认关闭；搜索用的是本地 `search.xml`（`hexo-generator-searchdb`）。
