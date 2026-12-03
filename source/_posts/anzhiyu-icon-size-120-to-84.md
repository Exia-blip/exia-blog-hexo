---
title: 安知鱼图标云 120px 改 84px：不是升级改的，也不是改一个数字
cover: /img/cover-4.jpg
description: 首页「生活明朗/万物可爱」卡片里的技术栈图标，主题默认 120px 方块把斜向图标带撑得比卡片还高、上下两头同时被裁。改成 84px 铺成图标墙，顺带翻遍三个版本的 skills.css 证明尺寸从来不是升级改的——真正的原因是 rotate(-30deg) 之后的垂直投影装不下。
keywords: 安知鱼, 图标云, skills-tags-group-all, random-banner, 图标尺寸, Hexo 主题, rotate 投影计算
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - CSS
  - 踩坑
abbrlink: b7e2d94a
date: 2026-12-04 00:52:00
updated: 2026-12-04 00:52:00
main_color: '#4a6fa5'
---

首页左上那张「生活明朗 / 万物可爱」的卡片，右边是一面会自己横向滚动的技术栈图标墙。主题给的默认值很激进：**120×120 的方块，圆角 30，图标 60，上边距 7rem**。

在我这张 252px 高的卡里，这条斜向的图标带被撑得比卡片自身还高，上下两边同时有方块被裁，同一时刻只看得到五块，而且大得有点笨。

（本文所有像素值都在 1440px 视口下量的，卡片实测 720×252。）

改到 84px 之后能铺成一面墙，但这不是「把 120 换成 84」就完事——有三个隐式耦合的数字必须一起动，动错一个，双列就撕裂成锯齿。

---

## 先破一个流传的说法

搜「安知鱼 图标变小」「图标尺寸变了」，十个回答里八个会说「1.7.1 升级之后主题把尺寸改小了」。

我把手上能拿到的三个版本都翻了：

```bash
# 1.6.15 和 1.7.0 在 npm 上都能直接下
curl -sL https://registry.npmjs.org/hexo-theme-anzhiyu/-/hexo-theme-anzhiyu-1.6.15.tgz | tar -xz -C old1615
curl -sL https://registry.npmjs.org/hexo-theme-anzhiyu/-/hexo-theme-anzhiyu-1.7.0.tgz  | tar -xz -C old170

# 1.7.1 没发到 npm（latest 还停在 1.7.0），拿本地 themes/ 里那份直接比
diff --strip-trailing-cr old1615/package/source/css/_extra/skills/skills.css \
                         themes/anzhiyu/source/css/_extra/skills/skills.css
```

结果：

| 版本 | `.tags-group-icon` 尺寸 | 圆角 | 图标宽 | 偶数行位移 |
|---|---|---|---|---|
| 1.6.15 | 120×120 | 30px | 60px | -60px |
| 1.7.0 | 120×120 | 30px | 60px | -60px |
| 1.7.1 | 120×120 | 30px | 60px | -60px |

**三个版本一个字都没差。** 1.7.0 到 1.7.1，整个 `source/css/` 里真正改动过的文件只有 3 个（`bilibili-bangumi.css`、`tag/link.css`、`_global/loading.styl`），跟图标云毫无关系。

所以「升级把图标改小了」是错觉。真实原因只有一个：**你的卡片高度比作者的模板布局矮**，120px 那套尺寸在你这里装不下。

> `skills.css` 里的 `.tags-group-icon` 是**唯一**决定方块尺寸的地方，`tags-group-all.pug` 模板里那个 `size="60px"` 属性是无效的（`<img>` 根本没有 `size` 属性），别去那里找。

---

## 为什么 120px 一定被切

关键在 `home_top.styl` 里那两行：

```styl
#random-banner
  height: 76%              // 实测 252px
  overflow: hidden         // 超出的部分直接裁掉，不滚动
  #skills-tags-group-all
    transform: rotate(-30deg)       // 整个图标组倾斜 30°
  #skills-tags-group-all .tags-group-wrapper
    margin-top: 7rem                // 顶部再空 112px
```

`rotate(-30deg)` 之后，一个边长为 `w` 的方块，它在**垂直方向上占的高度**不再是 `w`，而是：

```
垂直投影 = w × (cos 30° + sin 30°) = w × 1.366
```

代入实测：

| 尺寸 | 单块垂直投影 | 上边距 | 第一行底部位置 | 卡片高 252 |
|---|---|---|---|---|
| 120px | 120 × 1.366 ≈ **164** | 112 (7rem) | 112 + 164 = **276** | 超出 24px，**切头** |
| 84px | 84 × 1.366 ≈ **115** | 48 (3rem) | 48 + 115 = **163** | 还剩 89px 给你看第二行 |

这就是全部原因。120 那套参数下，上边距加第一行本身就 276px，比卡片高 24px——哪怕你把图标挪到最顶上，第一行也注定缺一块。

而 84 之后还剩 89px，第二行（下沉 1rem 加自身一半）能露出一大半，视觉上才有「一面墙」的感觉，而不是「几块大的」。

换算成密度更直观：每一对方块在横向占 `w + 16px`，84 时是 100px，120 时是 136px。同样的横向空间里，前者的排布密度是后者的 **1.36 倍**，再加上斜带变细、能多吃进一行，实际可见数量差了将近一倍。这就是为什么改完看着「突然铺满了」，其实只是方块小了。

---

## 四个数字要一起动

这是最容易翻车的地方。`skills.css` 里除了 `width/height`，还有三处是**按宽度算出来的**，但写成了硬编码：

```css
.tags-group-icon { width: 120px; height: 120px; border-radius: 30px; }
.tags-group-icon img { width: 60px; }                                   /* = 宽 × 0.5 */
.tags-group-icon:nth-child(even) { margin-top: 1rem; transform: translate(-60px); }  /* = 宽 × 0.5 */
```

`-60px` 是双列错位的唯一来源：每一对里第二个方块左移半个身位，正好压在第一个的右半边下方，形成斜向双列。

你只改 `width`，这三处不跟着改，会出现：

- **`img` 不改** → 图标还是 60px，在 84px 的方块里几乎撑满，圆角处的留白全没了
- **`translate` 不改** → 还是左移 60px，但方块只有 84 宽，第二列会往右偏 18px，行与行之间错开成锯齿
- **`border-radius` 不改** → 30px 圆角放在 84px 方块上，比例从 1/4 变成 1/2.8，看起来像药丸

按同比例缩到 84（0.7 倍）就是：图标 42、圆角 22、位移 -42。

还有一个容易被忽略的：**`margin-top` 也要改**。它跟尺寸没有比例关系，但它直接吃掉了卡片高度。7rem（112px）是为 120px 方块留的呼吸空间，改成 84 之后如果还留 112px，等于白改——`112 + 115 = 227`，虽然塞得下，但第二行只剩 25px，又回到「只露一行」。

最后是 `.tags-group-icon-pair` 的 `margin-left: 1rem`（16px 间距）。这个可以不动，16px 配 84px 方块比例反而更松快。

---

## 别改主题源码，加前缀覆盖

`skills.css` 是主题的，升级会被覆盖。正确姿势是在 `source/css/custom.css` 里用**更长的选择器**盖掉，锚点选 `#random-banner`：

```css
/* 图标云：主题默认 120px 方块 + 7rem 上边距，在这块 252px 高的卡里
   只露出一行，改成 84px、上边距 3rem，能铺满三行才像图标墙。 */
#random-banner #skills-tags-group-all {
  transform: rotate(-30deg);
  transform-origin: 50% 50%;
  opacity: .95;
}
#random-banner #skills-tags-group-all .tags-group-wrapper {
  margin-top: 3rem;
}
#random-banner #skills-tags-group-all .tags-group-icon {
  width: 84px;
  height: 84px;
  border-radius: 22px;
}
#random-banner #skills-tags-group-all .tags-group-icon img {
  width: 42px;
}
#random-banner #skills-tags-group-all .tags-group-icon-pair .tags-group-icon:nth-child(even) {
  transform: translate(-42px);
}
```

`#random-banner` 这个前缀同时干了三件事：

1. **特异性够**。主题是 `#skills-tags-group-all .tags-group-icon`（1 ID + 1 类），你加上前缀变成 2 ID + 1 类，稳赢，不需要 `!important`。
2. **作用域收窄**。同一个 `#skills-tags-group-all` 组件在**友链页开头**也用了一份（`includes/page/flink.pug`）。不加前缀会连友链页那面图标墙一起改小。
3. **升级安全**。整个块躺在 `custom.css` 里，`git pull` 主题不会碰。

改完必须 `hexo clean`。`custom.css` 是独立 `<link>`，但 `hexo generate` 不会重编它，直接 generate 看不到变化——这个坑我在样式上踩过两次。

---

## 两个附带的坑

**暗色模式图标变黑块。** simple-icons 的 SVG 是纯黑的，主题原本靠 `[data-theme="dark"] ... img { filter: none }` 在暗色下取消滤镜——结果黑图标配深色方块，直接看不见。正确做法是反过来，把反相写回：

```css
#skills-tags-group-all .tags-group-icon img,
[data-theme='dark'] #skills-tags-group-all .tags-group-icon img {
  filter: brightness(0) invert(1);
}
```

第一条管亮色（黑图标 → 白）。第二条跟主题那条同特异性（都是 1 个 ID + 2 个类 + 1 个元素），靠 `custom.css` 后加载赢下来。两条必须成对写，只写第一条在暗色下会被主题的 `filter: none` 盖掉。

**1200px 以下整块不渲染。** `home_top.styl` 末尾有 `+maxWidth1200() { display: none }`，1100px 宽实测 `display: none`。所以这套改动只影响桌面端，手机端不用管，也不会有布局意外。

还有个反向的：图标懒加载。`<img>` 初始是 1px 占位 base64，`data-src` 里才是真图。截图验证时如果直接量，会看到 32 个 img 里只有 10 个 `naturalWidth > 2`——不是图挂了，是没滚到位、lazyload 没触发。

---

## 改完长什么样

同一张卡，只换尺寸参数，其他一律不动（图偏宽，手机上点开放大看）：

![84px 与 120px 并排对比](/img/post/icon-compare.png)

左边是 84：方块小、数量多，斜带只占卡片一半高度，下方还留着大片呼吸空间，十来个 logo 全部能辨认。

右边是 120：同样是这张卡，方块大到一条斜带就撑满整个高度，上下两头同时被裁，能看清的只剩五块。logo 本身没坏，但摆在卡片里像是「放大了的贴纸」，没有墙的密度感。

---

## 一句话总结

这套尺寸的联动关系其实是三个 `w/2` 和一个跟 `w` 无关的 `margin-top`：

```js
const w = 84            // 方块边长
const img = w / 2       // 图标
const radius = w / 4    // 圆角
const offset = -w / 2   // 双列错位
const top = '3rem'      // 上边距，独立调，必须满足 top + w*1.366 < 卡片高
```

最后一个才是真正的约束条件。前四个是「改了一个就得改四个」，最后一个是「改完还得回头验算能不能装下」。
