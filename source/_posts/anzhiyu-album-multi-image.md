---
title: 安知鱼相册页：一条说说挂多张图，主题的三列布局为什么撑不住
cover: /img/cover-3.jpg
description: "素材统一挪到 img/album/ 之后，一条说说和一条相册都能挂多张图。但主题自带的 album.css 是按「三列 + 空占位块」排的，多图会挤成一行小方块；画墙模式又会出现末行一大一小。这篇记下 6 栏 grid 的分配规则、rowHeight 的容差算法，以及换照片为什么必须换文件名。"
keywords: 安知鱼相册, album.yml, 多图排版, fjGallery, rowHeight, Cloudflare 缓存, Hexo 相册
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - CSS
  - 相册
abbrlink: 4c6b19a2
date: 2026-12-04 02:50:00
updated: 2026-12-04 02:50:00
main_color: '#6b4a7a'
---

闲言碎语里写过一句：「素材统一挪到 `img/album/` 下，现在一条说说和一条相册都能挂多张图。」那句话只说了结论，没说调排版时踩的坑。这篇补上。

## 一、相册数据在 album.yml，页面文件几乎是空的

`/album/` 的 `source/album/index.md` 只有 5 行 front-matter，正文是空的。真正的内容在 `source/_data/album.yml`：

```yaml
- class_name: 日常
  path_name: /album/daily/
  cover: /img/album/daily/001-desk-night.webp
  type: 1                      # 1 = 时间线瀑布流；2 = 灯箱画墙
  album_list:
    - content: 加班到十一点，桌面上就这三样。
      date: 2026-12-01 23:10:00
      address: 书房
      from: Exia
      image:
        - /img/album/daily/001-desk-night.webp
        - /img/album/daily/002-desk-lamp.webp
        - /img/album/daily/003-desk-coffee.webp
```

两个关键点：

- **`path_name` 必须和 `source/album/<目录>/index.md` 的目录名一致**，详情页 `/album/daily/` 才找得到。
- **`image` 是数组，1~4 张**。主题默认只给 1 张留了像样位置，多张得自己改 CSS——这就是下面要解决的问题。

素材统一放 `source/img/album/<相册>/`，编号递增。别把图片直接丢 `source/album/` 下，那样详情页路径和静态资源路径会混在一起。

## 二、坑 1：主题的 album.css 在 index.css 里，不是「没引入」

排查时第一反应是「主题的相册样式没加载」，找了半天没找到独立的 `album.css`。它在 `themes/anzhiyu/source/css/` 里，编译后**并进了 `public/css/index.css`**。

主题原来给 `.album-container-img` 的规则是：

```css
display: flex;
justify-content: space-around;
```

然后靠往 DOM 里塞几个 `.album-content-noimg` 空 div 凑 1/4 宽，把一张图撑成四列布局。这个做法对「一条说说一张图」够用，但挂 3 张图时会变成一行三个小方块，加 4 张更挤——因为空占位块还在抢宽度。

**改之前先看产物里 `.album-container-img` 的实际 flex 定义**，不要凭印象写覆盖规则。

## 三、改成 6 栏 grid，按图片张数分配

思路是把容器改成 6 栏网格，每张图按数量占不同的栏数：

| 张数 | 排版 | 每图占栏 | 宽高比 |
|---|---|---|---|
| 1 | 通栏 | 6 | 4:3 |
| 2 | 并排 | 3 | 1:1 |
| 3 | 首图通栏 + 下两张并排 | 6 / 3 / 3 | 4:3 / 1:1 / 1:1 |
| 4 | 2×2 | 3 | 1:1 |

CSS 的关键是用 `:nth-last-of-type(n):first-child ~ a` 这一族选择器区分情况：

```css
#album_detail .album-container-img {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 8px;
}
#album_detail .album-container-img > a { grid-column: span 3; }

/* 空占位块在网格里会占格，必须隐藏 */
#album_detail .album-container-img .album-content-noimg { display: none; }

/* 只有一张：通栏 */
#album_detail .album-container-img > a:only-of-type { grid-column: span 6; }

/* 三张：第一张通栏，后两张各半 */
#album_detail .album-container-img > a:nth-last-of-type(3):first-child { grid-column: span 6; }

/* 四张：全部各半 */
#album_detail .album-container-img > a:nth-last-of-type(4):first-child,
#album_detail .album-container-img > a:nth-last-of-type(4):first-child ~ a { grid-column: span 3; }
```

`nth-last-of-type(3):first-child` 这个组合的意思是「一共 3 个 `a`，且它自己是第一个」——只匹配三图布局的首图，不会误伤四图布局。这比用 `:nth-child(3n+1)` 可靠，因为 DOM 里还夹着主题塞的空 div。

图片本身用 `aspect-ratio` 锁比例、`object-fit: cover` 裁切，不要写死 `height`——否则窄屏上会变形。

列表项我改成两列（`width: 49%`），单图详情页才有足够宽度。

## 四、坑 2：画墙模式末行一大一小

`type: 2` 走的是 flickr-justified-gallery，主题只给图片写了 `max-width:100%`。这意味着**自然宽度小于格子的图不会被拉满**——我用裁切出来的细节帧做素材时，末行就出现一张大一张小、行高参差。

补一条：

```css
#album_detail .fj-gallery-item img {
  display: block;
  width: 100%;
  height: auto;
}
```

## 五、坑 3：rowHeight 不是填多少就排多少

画墙模式的 `rowHeight` 会被 `rowHeightTolerance`（默认 0.25）微调，用来凑满一行。我那批硬件图统一是 **1200×734，比例 1.635**，容器约 **1050px**：

| rowHeight | 一行几张 | 计算 | 结果 |
|---|---|---|---|
| 240 | 3 张 | 3 × 1.635 × 240 ≈ 1177px | 超过 1050px，但仍在 240±25% 容差内，三张挤一行、第四张掉下去 |
| 300 | 2 张 | 2 × 1.635 × 300 = 981px | 三张需 1470px 超出容差，强制一行两张；六张正好 3×2 |

所以配置里写的是 `rowHeight: 300`——不是为了「图更大」，是为了**让 6 张图排成整齐的 3 行 × 2 列**。调这个值之前先算 `图片宽度 ÷ 图片高度 × rowHeight × 列数`，看是否落在容器宽度附近。

`limit: 8` 是每批加载张数，`lazyload: true` 滚动到底补下一批，`btnLazyload: false` 不显示手动按钮。我只有 6 张，`limit` 设大一点反而一屏铺完。

## 六、坑 4：换真照片必须换文件名

这条最重要，也最容易忘。

`/img/` 在 `public/_headers` 里走的是**一年 immutable**：

```
/img/*
  Cache-Control: public, max-age=31536000, immutable
```

同路径换内容，客户端和 CF 边缘**永远拿旧图**，刷新没用、清浏览器缓存也只是客户端那一层。所以：

- 用 AI 占位的图换实拍时，**改文件名**（如 `001-desk-night.webp` → `001-desk-night-real.webp`），同步改 `album.yml`；
- 不要「同名覆盖」，那等于没改。

页脚的 runtime 徽标同理（`source/img/badge/status-*.svg`），而且它的「上班/下班」文案是**画在 SVG 里的**，不是 `work_description` 配置——只改 description 图上还是原字。

## 七、说说页和相册页共用一套图

`source/_data/essay.yml` 的 `image` 也是数组，1~4 张，排版规则跟相册详情页同一套（都在 `custom.css` 的「说说」段）。所以同一批素材可以同时挂在说说和相册里：

```yaml
# essay.yml
- content: 相册先用手头的图重排了一版。
  date: 2026-12-03 05:30:00
  image:
    - /img/album/daily/001-desk-night.webp
    - /img/album/daily/004-wallpaper.webp
```

注意 `top_background` 这类主题字段是死字段——归档/标签/分类页想单独设顶部图，只能改各自 `source/<page>/index.md` 的 `top_img`。相册页的 `top_background` 在 `album.yml` 里，是主题相册组件自己读的，两者不要混。

## 结论

相册页这套改下来，其实是三条：

1. **数据**全在 `album.yml`，页面 md 保持空壳；
2. **排版**用 6 栏 grid 按张数分配，别指望主题那套「flex + 空占位块」能撑住多图；
3. **缓存**决定素材策略——换图必须换文件名。

改完记得 `hexo clean && hexo generate`：`source/css/custom.css` 是独立的 `<link>`，不 clean 的话 generate 不会重编，你看到的还是旧 CSS。这条我踩过两次。
