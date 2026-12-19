---
title: '给安知鱼装 AOS 和动态主题色：脚本没跑，是因为配置里少了个 enable'
cover: /img/cover-30.jpg
description: 'reimu 的文档搬到安知鱼只能抄一半。AOS 不写模板、运行时给首屏之外的元素打属性；动态主题色没用 50KB 的 Material Color Utilities，自己写了百行 OKLCH 色板。真正卡住的是三处静默失败：配置注入漏了 enable、AOS 导出是对象不是函数、无头 Chrome 默认开着 reduced-motion。'
keywords: Hexo, 安知鱼, AOS, 动态主题色, Material You, OKLCH, 主题改造, CSS 变量
categories:
  - 技术
tags:
  - Hexo
  - 主题
  - CSS
  - 踩坑
abbrlink: 56746cd9
date: 2026-12-19 01:30:00
main_color: '#1e6a78'
---

照着一份 reimu 主题的定制文档，给站点的安知鱼主题加了两个东西：AOS 滚动进场动画，和跟着头图走的 Material You 动态主题色。一个主题的配置结构搬到另一个主题上，能直接抄的只有一半。剩下的半截里，真正花时间的是三处**一行报错都没有**的静默失败。

## 一、先对照：哪些能抄，哪些不能

| 文档里的定制项 | 安知鱼现状 | 结论 |
|---|---|---|
| `internal_theme` 主题色 token | 有 `theme_color.main`，全局 CSS 变量 `--anzhiyu-main` 等 | 已有，不动 |
| `material_theme` 头图取色 | 有 `mainTone`，但只在文章页跑、只取 `getColor()` 的主色 ±40 明暗、只写 `--anzhiyu-main` 一个变量 | 重写 |
| AOS 滚动动画 | 没有 | 新加 |
| 字体 / 菜单图标 / 加载图标 / 锚点 | 安知鱼自带 `font`、`preloader`、`anchor`、菜单图标 | 已有，不动 |

动态主题色这一项不是从零开始。主题自带的 `mainTone` 读 `#post-top-bg` 的图，`getColor()` 拿一个主色，按亮度调 ±40 直接塞进 `--anzhiyu-main`。首页那张 `index_img` 的 banner 它压根不碰（非文章页走 `bg?.src` 为空的分支）。这次要的是全站、整套色板。

## 二、AOS：不往模板里写 data-aos

aos@2.3.4 本地化，不进 CDN：`source/js/third-party/aos/aos.js`（14KB）和 `source/css/third-party/aos/aos.css`（26KB）。初始化单独写了个 `source/js/aos-init.js`，四条规则：

**1. 属性由脚本运行时打，不写在 pug 里。** aos.css 里有 `[data-aos] { opacity: 0 }`，属性写死在模板里、JS 又被拦或报错，内容就永久隐身了。现在 JS 不跑，页面里没有任何 `[data-aos]`，最坏情况只是没动画（fail-open）。

**2. 首屏不挂。** 页面坐标 `top < 一屏高` 的元素直接跳过——不参与 LCP，也不会先看一眼再闪一下。

**3. 播完就摘属性。** AOS 的 `.aos-animate` 会把 `transform` 钉成 `translateZ(0)`，选择器权重 (0,3,0)，压得住卡片 hover 的上浮。所以每个元素在 `transitionend` 里把 `data-aos`、`data-aos-delay`、`data-aos-duration` 和 `aos-init`/`aos-animate` 全摘掉，把样式控制权还给主题。

**4. 禁用条件收在打属性之前。** 宽度 ≤768px 或 `prefers-reduced-motion: reduce` 时一个属性都不打，而不是交给 AOS 的 `disable` 参数；PJAX 换页后重新打标再 `AOS.refreshHard()`。

选择器表放在 `_config.anzhiyu.yml` 的 `dynamicEffect.aos.selectors`：首页卡片、侧栏卡片、归档条目、友链条目、标签云，五条。aos.css 是阻塞加载的，否则 `data-aos` 先到、样式后到会先闪一下原始位置。

## 三、动态主题色：自己写 OKLCH 色板

流程五步：

1. **种子**：front-matter 的 `main_color` 优先；其次 `#post-top-bg` 的 `src`；再其次构建期注入的 `GLOBAL_CONFIG_SITE.toneSrc`。首页的 `index_img` 是整条 CSS `background` 串，`config_site.pug` 里正则抽 `url(...)` 拿到 `/img/banner.webp`。
2. **取色**：`color-thief` 的 `getPalette(img, 8, 10)`，跳过近黑近白（OKLCH L>0.92 或 <0.1）和近灰（C<0.04），得分 = 色度 × (1 − 序号×0.06)，占比高的权重更大。
3. **色板**：亮色主色从 L=0.55 起步、暗色从 L=0.80；色度夹在 `min_chroma 0.10` 和 `max_chroma 0.24` 之间（暗色再打 0.86 / 0.84 折）；对比度不到 4.5:1（对白底或 `#18171d`）就按 0.02 步进往安全方向走；超色域时二分降 chroma 保住色相，直接 clamp 三个通道会偏色发灰。
4. **写变量**：`--anzhiyu-main`、`--anzhiyu-theme`、`--anzhiyu-theme-deep`、`--anzhiyu-theme-op`（14%）、`--anzhiyu-theme-op-deep`（87%）、`--anzhiyu-lighttext`，共 6 个。
5. **同步**：亮/暗切换走 `MutationObserver` 盯 `html[data-theme]`，按钮、右键菜单、系统自动三条路最后都落在这个属性上；`pjax:complete` 重算；无头图或取色失败就 `removeProperty` 回到主题默认蓝 `#425aef`。

没搬 Material Color Utilities：完整的 HCT + quantize 要 50KB 左右，这里只需要「保住色相 + 选对亮度档位」，OKLCH 几十行够了。

一个互斥约束：开了 `dynamic_color`，旧脚本的 `mainTone` 就不能再跑，两套都写 `--anzhiyu-main` 会互相覆盖。注意**不能把 `mainTone.enable` 改成 false**——它是 `head.styl` 的编译开关，关掉会让移动端文章顶部图退化成整屏铺图（白标题压亮图）。正确做法是 YAML 保持 `true`，`config.pug` 在 `dynamic_color.enable` 时注入 `mainTone: undefined` 关掉旧脚本。color-thief 是复用的，`additional-js.pug` 的加载条件补成 `mainTone.mode === "colorthief" || dynamic_color.enable`。

## 四、三处静默失败

### 1. GLOBAL_CONFIG 里少了一个 enable

`config.pug` 里注入配置是手拼 `JSON.stringify` 的对象：

```js
dynamicColor = JSON.stringify({
  min_chroma: theme.dynamic_color.min_chroma,
  max_chroma: theme.dynamic_color.max_chroma,
})
```

YAML 里明明写了 `enable: true`，可注入进去的对象里没有这个字段。脚本第一行 `if (!cfg || !cfg.enable) return;` 直接退出——页面不报错、控制台不飘红、颜色一动不动。拿 CDP 把 `GLOBAL_CONFIG` dump 出来才看见对象里缺字段。AOS 那段一样漏了，两个一起补。

### 2. AOS 的全局导出是对象，不是函数

初始化守卫一开始写的 `typeof window.AOS !== 'function'`。aos.js 压缩后 `AOS=t`，`t` 是个 `{ init, refresh, refreshHard, ... }` 对象，判断永远不成立，整段脚本静默 return。改成 `window.AOS && typeof window.AOS.init === 'function'`。

### 3. 无头 Chrome 默认开着 reduced-motion

验收脚本里所有页面 `[data-aos]` 数量都是 0：选择器对、属性没打。查了三轮才回头看见自己写的 `disabled()`——`prefers-reduced-motion: reduce` 时不挂，而无头 Chrome 默认就是 `reduce`。设计上没错，是测试环境不满足前提。CDP 里显式设回 `no-preference`：

```js
Emulation.setEmulatedMedia({ features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
```

数字立刻对上。

顺带一条：`GLOBAL_CONFIG` 是 head 里顶层 `const` 声明的，不挂 `window`。脚本里得写 `typeof GLOBAL_CONFIG !== 'undefined' ? GLOBAL_CONFIG : window.GLOBAL_CONFIG`，只写 `window.GLOBAL_CONFIG` 拿不到。

## 五、实测（无头 Chrome，1440×1000）

| 页面 | 种子 | 亮色主色 | 暗色主色 | AOS |
|---|---|---|---|---|
| 首页 `/` | `/img/banner-v3.webp`（当晚换图后重测） | `#566fac` | `#a3bdf9` | 滚动后 9 个元素挂上，首屏第一张卡片 0 |
| 文章 `/posts/a7c3e91b/` | `main_color: '#2f6b78'` | `#007f94` | `#74cde1` | 本页选择器未命中，0 |
| `/about/` | 无头图 | `#425aef`（默认） | — | 0 |
| 390px 宽 | — | `#566fac` | — | 0 |
| `reduced-motion` | — | — | — | 0 |

顺带查出一件事：`source/_posts` 下所有 md（含 2 篇英文稿）都手填了 `main_color`。也就是说文章页的主色眼下全是 `main_color` 经色板重算的结果——封面取色那条路，目前只有首页和普通页的页头图在跑。想让它对文章生效，把 `main_color` 删掉就行。

## 六、闸门 verify-dynamic-color

运行时 JS 的闸门管不了行为，只管「接线全不全」，但仍然是 353 页一张一张看：

- 7 条自检：好样本零缺失、无 `?v=` 拦、缺 `aos.css` 拦、缺 `toneSrc` 拦、缺 `dynamicColor` 拦、取值能读出、空串读成空串；
- 配置层：`dynamic_color.enable` 为 true、`mainTone.enable` 必须为 true 且 HTML 里注入成 `mainTone: undefined`、`aos.selectors` 非空、CDN 的三个键都在；
- 产物层：4 个产物文件在 `public`，HTML 引用全部带内容哈希；
- 页面层：每页查 `GLOBAL_CONFIG` 两个对象和 `toneSrc` 字段，且至少 80% 的页面有种子来源，首页的 `toneSrc` 必须正好是 `_config.anzhiyu.yml` 里 `index_img` 抽出来的那个 `url(...)`。

当前输出：`358 页接线齐全，345 页有主题色种子来源，首页 → /img/banner-v3.webp`。

## 七、已知取舍

- **取色是异步的**：头图 load 完才写变量，首屏会从默认蓝「跳」到主题色，几百毫秒。把种子按路径缓存进 `localStorage`、head 里内联脚本提前应用，是实现零闪烁的正路，二期再做。
- **AOS 只挂列表和侧栏块**，文章正文不挂。读长文时左右飘没意义。
