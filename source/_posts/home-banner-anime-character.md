---
title: '首页 banner 换成动漫人物图：人物靠右是构图，手机裁切是另一回事'
cover: /img/cover-31.jpg
description: '首页 banner 换到第三版，第一次上动漫人物。标题是页面居中的，人物一进画面就往标题上压；手机竖屏 cover 居中只露出中间 36%，人直接裁没。外加一条老规矩：/img 一年 immutable，换图必须换文件名。'
keywords: Hexo, 安知鱼, 首页 banner, 动漫, 图片优化, CSS, 缓存, 踩坑
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - CSS
  - 踩坑
abbrlink: 74ed6264
date: 2026-12-19 22:35:00
main_color: '#3f52b8'
---

首页 banner 换到第三版，第一次上动漫人物。前两版都是风景，随便裁都好看；人物一进画面，两件平时不用想的事立刻变成硬约束：**页面标题在正中**，**手机竖屏只显示中间那一截**。再加一条老规矩：图换了，文件名必须跟着换。

## 一、标题居中，人物就不能放中间

首页的 `#site-info` 是绝对定位垂直居中，标题「Exia 的博客」横跨画面 41%–59% 的位置。第一批让 ImageGen 出了三张人物（白发卫衣、雨夜机能、水手服月亮），人物全都落在画面中间 55%–85%——直接上就是标题压脸。

没急着部署，先用 sharp 把图按线上的真实视口裁出来：截图环境 1440×900，banner 高 `86vh = 774`，16:9 的图按宽缩到 1920 后纵向截中间 774px。再叠上和 `_config.anzhiyu.yml` 里一模一样的渐变罩层、同一套字号的标题，合成 mock 图来看：

```js
const base = await sharp(src).resize(1920, 1080, { fit: 'cover', position: 'centre' }).png().toBuffer();
const view = await sharp(base).extract({ left: 0, top: 153, width: 1920, height: 774 }).png().toBuffer();
const comp = await sharp(view).composite([{ input: Buffer.from(svgWithTitle) }]).png().toBuffer();
await sharp(comp).resize(1280).jpeg({ quality: 82 }).toFile('mock.jpg');
```

一个 sharp 的小坑：`composite` 在管道里排在 `resize` 之后，写 `sharp(view).composite([...]).resize(1280)` 会报 `Image to composite must have same dimensions or smaller`——合成和缩放得分两步。

mock 出来一眼就能否掉三张。改 prompt，把构图写死：「人物位于画面最右，脸约在宽度的 84% 处，左侧 65% 不得出现人物」。第二批出了两张，水手服少女那张人物实际落在 74% 左右，标题整块压在左侧的星空和月亮上，不用调字位置就能读。就是它了：源 2688×1536，`cover` 到 1920×1080，`jpg` q86 约 354KB，`webp` q80 约 182KB。

## 二、换图必须换名

`/img/*` 在 CDN 上是一年 immutable，`custom.css` 里引用的 `/img/banner-v2.webp` 又是裸路径、不带 `?v=` 哈希。同名覆盖的结果是源站换了、用户和边缘节点还在吃旧字节。所以新文件叫 `banner-v3.webp` / `banner-v3.jpg`，旧的两个直接删。

引用一共 **25 个文件、37 处**：

| 位置 | 处数 |
|---|---|
| `_config.anzhiyu.yml`（`index_img` / `default_top_img` / 各页背景） | 5 |
| `_config.yml`（`top_img`） | 1 |
| `source/_data/{album,equipment,essay}{,_en}.yml` | 6 个文件 / 14 处 |
| `source/**` 与 `source/en/**` 的 front-matter（album / categories / tags / link / privacy） | 17 个文件 / 17 处 |
| `source/css/custom.css`（非首页页头的兜底背景） | 1 |

写了个十几行的 node 脚本全库扫（跳过 `node_modules`、`public`、`.tmp`、`.workbuddy`），把 `banner-v2` 整个字符串换成 `banner-v3`。构建缓存的 `db.json` 里也有一份，顺带换了；`source/_posts` 没有引用，历史文章里提到的旧路径是当时的叙述，不动。

## 三、手机竖屏：cover 居中只给你看中间 36%

人物在 74%，桌面 16:9 裁切没问题，手机就出事了。390×844 的屏，header 高 600px，图按高缩放后宽 1066.7px，水平多出 676.7px；`cover` 居中等于左右各砍一半，只露出 31.7%–68.3%——人物正好在裁掉的那部分里。

`background-position: 74% center !important` 把裁切重心右移。位置比例 `p` 时，可见区间是 `p×0.608 … p×0.608+0.392`；`p = 0.74` 算出来 46.9%–83.5%，脸落在屏幕正中。

```css
@media screen and (max-width: 768px) {
  #page-header.full_page,
  #page-header.not-home-page {
    background-position: 74% center !important;
  }
}
```

首页的图是 `index_img` 那整串内联样式写进去的：`background: linear-gradient(...), url(...) center / cover no-repeat`，`center` 在 shorthand 里；非首页的 `#page-header.not-home-page` 走 `custom.css` 的规则。内联样式没有 `!important`，外部一条 `background-position !important` 两条都能压住。分类页和标签页同样验证过：竖屏下人物完整、标题不压脸。

## 四、动态取色跟着换，闸门不用改

首页的取色种子是构建期 `config_site.pug` 从 `index_img` 里正则抽 `url(...)` 写进 `GLOBAL_CONFIG_SITE.toneSrc` 的，换图自动跟着走。新图取色：亮色 `#566fac`、暗色 `#a3bdf9`（上一版 `#646bab` / `#afb9f8`，同一个蓝紫系）。

`tools/verify-dynamic-color.js` 里首页的期望值本来就是从 `_config.anzhiyu.yml` 的 `index_img` 现取，不用改断言；11 道闸门全绿，输出「首页 → /img/banner-v3.webp」。

## 五、一个 git 小插曲

提交时随手 `git add -A`，把工作区里两份没跟踪的草稿（`*.miora`、`hexo-memory-optimization-en.md`）一起收进去了。还没推，`git reset --soft HEAD~1` 撤回提交、`git restore --staged` 把两份草稿拿出来，重新只提交 banner 相关的 29 个文件。教训就是 `git add -A` 之后先看 `git status`。

## 六、实测

| 项 | 值 |
|---|---|
| 新图 | `banner-v3.webp` 182KB / `banner-v3.jpg` 354KB，1920×1080 |
| 引用替换 | 25 个文件、37 处（不含 db.json） |
| 取色 | 亮 `#566fac` / 暗 `#a3bdf9` |
| 桌面 1440×900 | header 774px，可见图纵向 14%–86% |
| 手机 390×844 | header 600px，`p=0.74` 可见横向 46.9%–83.5%，人物在正中 |
| 提交 | `49422c5` |

另外一个顺带的发现：旧地址 `/img/banner-v2.webp` 上线后仍返回 200——边缘缓存的 immutable 对象，全站已经没有引用，本机也没有 CF token，没去 purge。

最后补一句上一篇的账：《给安知鱼装 AOS 和动态主题色》里写的「开了 `dynamic_color`，`mainTone.enable` 必须关掉」是错的，已改。那是当天下午踩完手机端文章标题看不见的坑之后推翻的：`mainTone.enable` 是 `head.styl` 的编译开关，必须保持 `true`（关掉会让移动端文章顶部图从「图 + 纯色条」变成整屏铺图，白标题压亮图），旧脚本改由 `config.pug` 注入 `mainTone: undefined` 关掉。
