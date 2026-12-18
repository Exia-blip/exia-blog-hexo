# Exia 的博客

Hexo 8 + [安知鱼 AnZhiYu](https://github.com/anzhiyu-c/hexo-theme-anzhiyu) 1.7.1，部署在 Cloudflare Pages。

- 站点：https://exia-blog.pages.dev
- 源码：https://github.com/Exia-blip/exia-blog-hexo（`main`）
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

### 主题里改过的两处（升级覆盖后要手动补回）

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `layout/includes/additional-js.pug` | `dark.js` 从 `npm.elemecdn.com` 改为 `/js/dark.js` | elemecdn 已不稳定，本地化后深色模式粒子背景不依赖外部 CDN |
| `layout/includes/head/pwa.pug` | Service Worker 注册交回 `hexo-offline` 自动注入 | 主题原版把注册整段注释了 |

---

## 功能开关现状

安知鱼文档列的功能，本站的实际状态如下（改开关都在 `_config.anzhiyu.yml`）。

**已开启且验证过渲染**

| 功能 | 配置键 | 备注 |
| --- | --- | --- |
| Pjax 页面懒加载 | `pjax.enable` | 默认就开 |
| 图片懒加载 | `lazyload.enable` | 默认就开 |
| 代码高亮 | `highlight_theme: mac` + `hexo highlight.wrap: true` | `wrap: false` 时主题拿不到 `figure.highlight` 结构，代码会全灰 |
| 暗色模式 | `darkmode.enable` | 含自动跟随系统 |
| 脚注语法 | `_config.yml` 的 `markdown.plugins: markdown-it-footnote` | marked 从 v12 起删了脚注，所以换了渲染器 |
| LaTeX 公式 | `markdown-it-mathjax3`（构建时渲染） | 主题 `mathjax` 关掉，避免前端再拉 1MB JS |
| Mermaid 流程图 | `mermaid.enable` + 用 `{% mermaid %}` 标签 | 写成 ```mermaid 代码块不会渲染 |
| 本地搜索 | `local_search.enable` | 走 `search.xml`，不依赖 Algolia |
| 字数统计 | `wordcount.enable` | 文章页显示字数/阅读时长 |
| 页面访问统计 | `busuanzi` 三项全开 | 免费无需注册 |
| 主色调随封面变化 | `mainTone.enable` + `mode: colorthief` | 前端算色，同源图无跨域问题；`api` 模式依赖第三方接口，已弃用 |
| 右键菜单 | `rightClickMenu.enable` | |
| 快捷键 | `shortcutKey.enable` | 首页按 `shift + ?` 看面板 |
| 全局中控台 | `centerConsole.enable` | |
| 阅读模式 | `readmode: true` | |
| 图片大图查看 | `fancybox: true` | |
| 瀑布流说说 | `/essay/` + `source/_data/essay.yml` | |
| 瀑布流相册 | `/album/` + `/album/daily/` + `source/_data/album.yml` | |
| 友链 | `/link/` + `source/_data/link.yml` | |
| 隐私协议弹窗 | `agreementPopup.enable` + `/privacy/` | 只在首页首次访问弹 |
| PWA / Service Worker | `pwa.enable` + `hexo-offline.config.cjs` | 图标在 `source/img/siteicon/`，HTML 走 network-first 不会看到旧页面 |
| 文章 AI 摘要 | `post_head_ai_description.mode: local` | local 模式是**自己写摘要**，不是真调模型，见下 |
| 音乐球 | `nav_music.enable` + `CDN.option.meting_api` | 接口 `api.injahow.cn`（腾讯云北京），歌单 `8152976493`；APlayer/Meting 已本地化到 `source/js`、`source/css` |
| 顶栏应用列表 | `nav.enable` + `nav.menu` | 站名左边九宫格，分「本站 / 订阅」两组，图标在 `source/img/nav/` |
| 欢迎语弹窗 | `greetingBox.enable` + 全天候 `list` | 0–23 点全覆盖，缺段会顶出小白条 |
| 标签卖萌 | `diytitle.enable` | 切走标签页改标题文案 |
| 深色模式粒子 | `universe.enable` | 仅暗色下 canvas 粒子 |
| 文章顶部波浪 | `dynamicEffect.postTopWave` | |
| 双栏文章 | `article_double_row: true` | |
| 分享按钮 | `sharejs.enable` | 文章底部 + ptool |
| 无障碍快捷键 | `accesskey.enable` | 首页 `shift + ?` |

**需要你补凭据才能开**

| 功能 | 缺什么 |
| --- | --- |
| 评论（Waline / Twikoo / Artalk） | 服务端地址，Waline 可一键部署到 Vercel |
| 评论（giscus） | GitHub 仓库是公开的 + 去 giscus.app 拿 `repo_id` / `category_id` |
| Algolia / DocSearch | AppID、API Key、索引名 |
| 百度 / Google / Cloudflare / CNZZ / Clarity 统计 | 各自的站点 ID |
| Google AdSense | `client` 发布商 ID |
| 聊天（Chatra / Tidio / Crisp） | 各自的站点 key |
| Tianli GPT 真 AI 摘要 | 付费 key；不用的话 `mode: local` 自己写摘要即可 |
| 打赏二维码 `reward` | 自己的收款码图片，放 `source/img/` 后改 `QR_code` 路径 |
| 51.LA 统计 / 灵雀监控 | `ck`、`LingQueMonitorID`，且要在 51.LA 后台开数据挂件 |
| Umami 统计 | 自建实例 + `websiteId` + API token |
| 留言弹幕 `comment_barrage_config` | 需要 Twikoo 的 accessToken 和博主邮箱 md5 |
| 网站验证 `site_verification` | Google / 百度 / Bing 的验证码，占位代码已注释掉，不会输出假 meta |

**看过后没开的**

| 功能 | 为什么 |
| --- | --- |
| 气泡升起 `bubble` | 它从 `npm.elemecdn.com` 拉 `bubble.js`（国内 CDN 挂了就整页发灰），且实测会把整页压成半透明 |
| 友链顶部 banner `linkPageTop` | 默认 76% 高度，友链不到二十个时下半截全空，比原来难看 |
| 缩略图后缀 `pageThumbnailSuffix` | 本站图片本地托管，没有图片处理服务，加后缀直接 404 |

**AI 摘要的 local 模式怎么用**

在文章 front-matter 写 `ai:`，值是 1~N 条摘要文案，英文逗号分隔，刷新时随机取一条：

```yaml
ai: "第一条摘要。,第二条摘要。,第三条摘要。"
```

写 `ai: true` 会直接把 "true" 显示出来（踩过）。

---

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
_config.yml              站点配置（标题、URL、permalink、markdown 渲染器、highlight）
_config.anzhiyu.yml      主题配置（导航、外观、功能开关）——优先级高于主题自带配置
hexo-offline.config.cjs  PWA Service Worker 配置（hexo-offline 只读这个文件）
themes/anzhiyu/          安知鱼主题本体（vendor，不要在 npm 里装）
source/_posts/           文章
source/_data/            主题数据（creativity.yml 图标云、essay.yml 说说、album.yml 相册、link.yml 友链）
source/img/              图片资源（含本地技术图标 tech/、PWA 图标 siteicon/）
source/js/               本地化的第三方脚本（color-thief、dark.js）
source/{essay,album,link,privacy}/  说说 / 相册 / 友链 / 隐私说明页
source/css/custom.css    自定义样式（覆盖主题：图标云、脚注、公式、mermaid）
.github/workflows/deploy.yml  push 到 main 自动构建并发布到 Cloudflare Pages
```

**渲染器说明**：`hexo-renderer-marked` 已换成 `hexo-renderer-markdown-it`
（+ `markdown-it-footnote` / `markdown-it-task-lists` / `markdown-it-mathjax3`）。
原因：marked v12 之后移除脚注语法，而主题文档把脚注列为支持项；顺带解决多行公式被转义成 `\` 和 `<br>` 的问题。

## 已知取舍

- 首页 `home_top.banner` 推荐卡片指向 `1b2c3d4e`（《你好，世界》），换置顶文章要同步改 `link`。
- 主题自带的 `type: about` 作者页依赖 `source/_data/about.yml`，本站没启用，关于页走普通文章模板。
- 评论系统内置但未接（缺服务端）；本地搜索走 `search.xml`。
- 静态资源大部分走 `cdn.cbd.int`（主题默认）。其中 `colorthief` 在该 CDN 上是 404、`mathjax@4.0.0` 也是 404，
  已分别在本地和 `mathjax@3.2.2` 上修正，见 `CDN.option`。

---

## 部署

> 完整链路、闸门清单、发布 SOP、验收命令与排障对照见 **[DEPLOY.md](DEPLOY.md)**（2026-12-18 整理，照它做）。

### 方式 A：push 自动部署（现在用的就是这个）

推到 `main` 就跑：`.github/workflows/deploy.yml` → `npm ci` → `npx hexo generate` → `wrangler pages deploy public`，直接更新现有的 `exia-blog` 项目。

- Secrets 已配好：`CLOUDFLARE_API_TOKEN`（权限 `Account` / `Cloudflare Pages` / `Edit`）、`CLOUDFLARE_ACCOUNT_ID`
- 有 concurrency，同分支连续推送只保留最新一次部署
- 也可以在 Actions 页面点 **Run workflow** 手动跑一次
- 想看日志：仓库 Actions → Deploy to Cloudflare Pages

### 方式 B：本地一条命令发布（应急用）

```bash
npm run deploy
```

等价于 `hexo clean && hexo generate && npx wrangler pages deploy public --project-name=exia-blog --branch=main`。需要本机 `npx wrangler login` 过一次（已登录）。

> 平时不用跑这一步，push 已经自动发了；CI 挂了再用它兜底，别两边同时发。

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
