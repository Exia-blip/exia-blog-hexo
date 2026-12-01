# Exia 的博客

Hexo 8 + [安知鱼 AnZhiYu](https://github.com/anzhiyu-c/hexo-theme-anzhiyu) 1.7.1，部署在 Cloudflare Pages。

- 站点：https://exia-blog.pages.dev
- 源码：Hexo Markdown，`main` 分支
- 构建：`npx hexo generate` → `public/`

## 主题版本说明

npm 上的 `hexo-theme-anzhiyu` 停在 **1.7.0** 不再更新（作者新版本只发 GitHub Release），所以**不从 npm 装主题**。

主题已 vendor 进仓库：`themes/anzhiyu/`（等于 GitHub tag `1.7.1`，已删掉 `.git`）。
`package.json` 里没有 `hexo-theme-anzhiyu` 依赖，`npm ci` 不会再去拉任何主题包。

好处：不会误装回 npm 的 1.7.0，构建也少一次 git clone。

升级主题（手动覆盖）：

```bash
# 1. 拉新版到临时目录（把 1.7.2 换成目标 tag）
git clone --depth 1 -b 1.7.2 https://github.com/anzhiyu-c/hexo-theme-anzhiyu.git /tmp/anzhiyu-new

# 2. 删掉临时目录里的 .git，整体覆盖到 themes/anzhiyu
```

覆盖后对比新旧 `themes/anzhiyu/_config.yml`，把新增的配置键补进根目录 `_config.anzhiyu.yml`
（根目录这份的优先级高于主题自带那份，不会被覆盖）。

> 之前用 git 依赖时留下的坑：npm 会把 `git+https://...` 规范化成 `github:` 简写，
> 锁文件里解析成 `git+ssh://git@github.com/...`，Cloudflare 上没有 SSH key，`npm ci` 必挂。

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
_config.anzhiyu.yml      主题配置（导航、外观、功能开关）——优先级高于主题自带配置
themes/anzhiyu/          安知鱼主题本体（vendor，不要在 npm 里装）
source/_posts/           文章
source/_data/            主题数据（creativity.yml 首页技术栈图标）
source/img/              图片资源（含本地技术图标 tech/）
source/css/custom.css    自定义样式（覆盖主题）
.github/workflows/       推送到 main 自动部署 Cloudflare Pages
```

---

## 部署

### 方式 A：本地一条命令发布（现在用的就是这个）

```bash
npm run deploy
```

等价于 `hexo clean && hexo generate && npx wrangler pages deploy public --project-name=exia-blog --branch=main`，推到现有的 `exia-blog` 项目。需要本机 `npx wrangler login` 过一次（已登录）。

### 方式 B：GitHub Actions 自动推（推荐，一次配置长期自动）

`.github/workflows/deploy.yml` 会在 push 到 `main` 时构建并 `wrangler pages deploy` 到 `exia-blog`。

**注意：现有的 `exia-blog` 是 Direct Upload 项目，Cloudflare 不允许改成 Git 集成。**
所以想用 Dashboard 的「Connect to Git」，必须新建一个项目（名字不能重复，比如 `exia-blog-git`），
新建后站点域名会变成 `<新名字>.pages.dev`，记得同步改 `_config.yml` 的 `url`。

走 Actions 就不用新建项目，推到同一个 `exia-blog` 即可。需要在 GitHub 仓库 Secrets 加两项：

| Secret | 取值 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | My Profile → API Tokens → Create Token → Custom token，权限 `Account` / `Cloudflare Pages` / `Edit` |
| `CLOUDFLARE_ACCOUNT_ID` | Workers & Pages 概览页右侧的 Account ID |

两种方式选一个即可，不要同时开，否则每次 push 会重复部署两次。

### 方式 C：如果一定要 Git 集成（Dashboard 全自动构建）

1. 仓库先推到 GitHub。
2. Workers & Pages → Create application → Pages → Connect to Git → 授权 GitHub，**只勾这一个仓库**。
3. 填项目名（不能是 `exia-blog`，会重名）→ 构建设置：

   | 字段 | 值 |
   | --- | --- |
   | Framework preset | `None` |
   | Build command | `npm ci && npx hexo generate` |
   | Build output directory | `public` |
   | Root directory | 留空 |

4. Node 版本不用管：v3 构建镜像默认就是 Node 22，仓库根目录的 `.node-version`（内容 `22`）也会被自动读取。**不需要**再设 `NODE_VERSION`。
5. 删掉或停用 `.github/workflows/deploy.yml`，避免和 Git 集成重复部署。

### 关于 Node 版本（补充）

Cloudflare Pages v3 构建镜像预装 Node **22.23.4**，优先级：`NODE_VERSION` 环境变量 > 仓库里的 `.node-version` / `.nvmrc` > 默认版本。根目录已有 `.node-version`，什么都不用配。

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
