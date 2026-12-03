---
title: 主题主色调四档实测：colorthief / CDN / API / 手填，最后我选了零成本的
cover: /img/cover-2.jpg
description: 安知鱼的主色调有四条路。我把四条全跑了一遍：colorthief 本地算 65ms、第三方 API 1314ms、CDN 的 ?imageAve 在 Cloudflare Pages 上静默失败只返回原图。结论是手填 main_color，但理由不是快，是可预测。
keywords: 安知鱼, 主色调, colorthief, main_color, imageAve, canvas tainted, crossOrigin
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - CSS
  - 性能
abbrlink: d94f2a17
date: 2026-12-04 01:12:00
updated: 2026-12-04 01:12:00
main_color: '#5b4a7a'
---

安知鱼会给每篇文章算一个主色调，用来染文章页的顶部横幅。配置里 `mainTone.mode` 有四个值可选：`colorthief`、`cdn`、`api`、`both`。

我把四档全跑了一遍，也把每篇文章的 `main_color` 填了。先说一个反直觉的事实：

**我配的是 `colorthief`，但它在我站上一次都没执行过。**

因为只要文章 front-matter 里有 `main_color`，主色调逻辑第一件事就是读它、直接用，后面所有取色分支全部跳过。我翻了构建产物，`postMainColor` 一篇不落：

```
b7e2d94a  postMainColor: '#4a6fa5'
a1c7e93f  postMainColor: '#2f6f92'
c94f0a62  postMainColor: '#2f6b78'
```

所以「我用 colorthief 算主色」这个说法，在我这儿是假的。

但这个自我打脸有意思的地方在于：**四档比完，手填确实是最优解，只是理由不是「快」。**

---

## 四档的真实成本

同一张封面（`cover-4.jpg`，1200×800），四种方式实测：

| 方式 | 耗时 | 请求 | 结果 |
|---|---|---|---|
| `main_color` | **0ms** | 0 | `#4a6fa5`（我写的） |
| `colorthief` | **65ms** | 0 | `#272635`（本地算） |
| `api` | **1314ms** | 1 次跨域 | `#2d3241`（第三方） |
| cdn `?imageAve` | — | 1 次 | **静默失败** |

同一张图，三个能跑的方案给出三个不同颜色。这事儿本身就说明：**主色调没有「正确答案」，只有「你觉得好看的颜色」。**

---

## 第一档：colorthief，65 毫秒，但要自己本地化

它的原理是把 `<img>` 画进 canvas，读像素，跑中位切分量化（MMCQ）取主色。全程浏览器本地算，不发请求。

```js
const colorThief = new ColorThief();
bg.crossOrigin = "Anonymous";
bg.addEventListener("load", () => {
  const rgb = colorThief.getColor(bg);   // [39, 38, 53]
});
```

实测 1200×800 的封面，**65ms**。这个量级完全不影响首屏——要知道它是在 `load` 事件里跑的，那时图已经渲染完了。

### 两个必须先解决的坑

**坑一：CDN 上这个库是 404。**

主题默认 `asset.option.colorthief` 是**被注释掉的**：

```yml
# colorthief:
```

它 fallback 到 cbd/jsdelivr 的默认路径，而 `colorthief@2.6.0` 在那些 CDN 上是 404。表现是控制台一句 `ColorThief is not defined`，然后整块横幅颜色不变——不报错、不 fallback，就是没了。

解法是本地化：

```yml
asset:
  option:
    colorthief: /js/color-thief.umd.min.js
```

文件 6.9KB（jsdelivr 上那份已经是 min 的），放 `source/js/` 下就行。

**坑二：跨域图片会污染 canvas。**

`bg.crossOrigin = "Anonymous"` 这行不是可选的。不设的话，只要图片不在同源，`getColor` 就会抛：

```
SecurityError: Failed to execute 'getImageData' on 'CanvasRenderingContext2D':
The canvas has been tainted by cross-origin data.
```

这是 canvas 的安全模型：任何跨域图片画进画布后，画布就被标记为「被污染」，**不允许再读像素**——否则你就能用 canvas 去读别人网站上的付费图片了。

我实测了两种情况：

| 场景 | 结果 |
|---|---|
| 外链图，不设 `crossOrigin` | `SecurityError`，画布被污染 |
| 外链图，设 `anonymous` | 正常取色 |

注意是 `'anonymous'` 不是 `''`。`''` 在规范里算「匿名」的合法写法，但**部分浏览器把它当成「没设置」**，于是照样污染。1.7.1 修右键复制图片功能时，改的正是这一处（`img.crossOrigin = ""` → `"anonymous"`）。

顺带：**同源图片根本不需要这个属性**。我的封面都在站内，`bg.crossOrigin` 读出来是 `null`，照样能算——因为同源不触发污染。

---

## 第二档：CDN 的 `?imageAve`，在静态托管上是死路

这一档最容易骗人，因为它**不报错**。

原理是给图片 URL 加一个参数，让图床在服务端算好平均色返回 JSON：

```js
fetchPath = path + "?imageAve";
// 期望 {"RGB": "0x2d3241"}
```

`?imageAve` 是**又拍云 / 七牛**这类图床的图片处理参数。问题在于：只有它们认。

Cloudflare Pages 不认。我实测：

```bash
curl -o /dev/null -w "%{http_code} %{content_type} %{size_download}\n" \
  "https://exia.dpdns.org/img/cover-4.jpg?imageAve"
# 200 image/jpeg 188140
```

**返回 200、返回完整原图（188KB 的 JPEG）、就是不返回 JSON。** 因为 Pages 把 query string 当空气，`?imageAve` 和 `?随便写什么` 的响应完全一致。

而 `main.js` 的判断是：

```js
if (response.ok && response.headers.get("content-type")?.includes("application/json")) {
  // 用这个颜色
} else {
  // fallback
}
```

`response.ok` 是 `true`（200），但 `content-type` 是 `image/jpeg` 不是 `application/json`，于是走 else 分支，`--anzhiyu-bar-background` 被设成 `var(--anzhiyu-theme)`——**主题默认色**。

看起来就是「主色调功能没生效」，但控制台一片干净，没有任何错误。这种静默失败比直接报错难查十倍。

**判断方法**：`mode: cdn` 配好后，如果每篇文章的横幅颜色都一样，那就是它根本没工作。

---

## 第三档：API，能用，1.3 秒一次

主题默认值就是这一档（`mode: api`），指向作者部署的 `img2color-go.vercel.app`。

我测了，它活着：

```bash
curl "https://img2color-go.vercel.app/api?img=https://exia.dpdns.org/img/cover-4.jpg"
# {"RGB":"#2d3241"}
# code=200 time=1.314s
```

**1.31 秒**。这个数字意味着：文章页打开后，横幅颜色要等一秒多才变过去——能明显看到颜色「跳一下」。

除了慢，还有三个结构性问题：

1. **依赖别人的服务**。这个 Vercel 项目哪天不续了、被墙了、额度超了，你全站的主色调一起没了，而且同样是不报错、只 fallback。
2. **你要把封面 URL 发给第三方**。博客的每张封面地址都过一遍别人的服务器，虽然不算敏感，但没必要。
3. **跨域请求 + 每次访问都发**。虽然有 fallback 兜底，但浏览器控制台里会多一条跨域请求记录。

`both` 模式是 CDN 优先、失败转 API。在 Pages 上等于**每次都要先失败一次再转 API**，比纯 api 更慢。

---

## 第四档：手填 `main_color`，我最后选的

```yml
main_color: '#4a6fa5'
```

就一行。构建期就确定下来，运行时零成本——没有请求、没有 canvas、没有第三方，也不会因为 `ColorThief is not defined` 而静默挂掉。

它压在优先级最高位，代码里是这么排的：

```js
if (GLOBAL_CONFIG_SITE.postMainColor) {
  // 1. 手填的，直接用
} else if (mode == "colorthief") {
  // 2. 本地算
} else {
  // 3. cdn / api
}
```

选它的真实理由不是快（65ms 也不慢），是**可预测**：

- 颜色跟封面配色是我自己挑的，不是算法从图里抽的一块——`#272635` 这种接近黑的颜色，抽出来染在横幅上很难看
- 图片换了颜色不变，不会因为换张封面整站配色跟着漂
- 不用担心某天 CDN 或 API 挂了，页面颜色突然全变成主题默认色

代价是每篇文章要手动挑一次色。八篇之后我发现规律了：从封面里取一个**中等明度**的颜色，别取最暗的（会糊成一片）也别取最亮的（配白字看不清）。

### 手填的两个坑

**必须 6 位 hex。** `#fff`、`#abc` 这种三位简写不行，代码里 `colorHex()` 只认六位。

**YAML 里必须加引号。**

```yml
main_color: '#4a6fa5'   # 对
main_color: #4a6fa5     # 错：整个值被当注释，字段变 null
```

`#` 是 YAML 的注释符。不加引号，这行等于什么都没写，然后你会疑惑「为什么填了颜色不生效」——它压根没被读进去。

---

## 一个附带的自动调整

不管走哪一档，最后都会过一遍对比度修正：

```js
if (getContrastYIQ(value) === "light") {
  value = LightenDarkenColor(value, -40);   // 太亮，压暗 40
} else {
  value = LightenDarkenColor(value, 40);    // 太暗，提亮 40
}
```

`getContrastYIQ` 用的是 YIQ 亮度公式 `(r×299 + g×587 + b×114) / 1000`，阈值 128 判明暗。太亮就压暗，避免白字看不清；太暗就提亮，避免横幅糊成一坨黑。

注意 `colorthief` 分支和 `api` 分支的处理**不一样**：`colorthief` 两个方向都调（`±40`），而 `main_color` 分支只在 `light` 时压暗，暗色不处理——**你手填的颜色如果是深色，它不会帮你提亮**。

所以手填深色的时候自己看着点，别选那种压在白字下面完全看不清的。

---

## 一句话总结

四档的取舍其实是一句话：**能构建期定下来的，别放到运行时。**

colorthief 是最优雅的运行时方案（65ms、零请求），但前提是你得接受算法抽出来的颜色；CDN 那档在静态托管上根本是死的，而且死得没有声音；API 那档能用但慢 20 倍还要求人。

手填多花三十秒挑色，换掉全部的运行时不确定性。这笔账在我这儿是划算的。
