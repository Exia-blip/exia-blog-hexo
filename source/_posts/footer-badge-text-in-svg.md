---
title: '页脚徽标把文案画进了 SVG，改配置根本没用'
cover: /img/cover-2.jpg
description: '安知鱼主题的页脚运行状态徽标，文案是画在图片里的，改 work_description 只会改 alt 和 title。这篇记录怎么从模板和渲染脚本确认这一点，以及如何自绘 130×20 的双状态 SVG 替换掉主题作者的梗图。'
keywords: 安知鱼, SVG, 页脚, 徽标, alt, 缓存
categories:
  - 技术
tags:
  - 安知鱼
  - SVG
  - 前端
abbrlink: f7b3e1a8
date: 2026-12-04 23:15:00
main_color: '#4f7a6a'
---

想把页脚那个「上班摸鱼中」的徽标改成自己的文案，第一反应是改配置：

```yaml
footer:
  runtime:
    work_description: 上班 · 搬砖中，勿扰
```

改完刷新，图还是原来那张。因为这句话根本不显示在图上。

## 一、先读模板，确认图片和文案的关系

`themes/anzhiyu/layout/includes/footer.pug`：

```pug
- let work_img = theme.footer.runtime.work_img
- let work_description = theme.footer.runtime.work_description
if theme.footer.runtime.enable
  #workboard
    if work_img != null
      img(src=`${work_img}`, alt=`${work_description}`, title=`${work_description}`, class="workSituationImg boardsign")
    #runtimeTextTip
```

`work_description` 只出现在 `alt` 和 `title` 里。这两个属性：

- 鼠标悬停时显示 `title`
- 图片加载失败时显示 `alt`

**图上的字是图片本身的一部分**，配置文件改不到。

## 二、再看渲染脚本，还有一处文案

`themes/anzhiyu/layout/includes/third-party/runtime/runtime-js.pug` 按当前小时切换状态：

```js
if (nowHour < 18 && nowHour >= 9) {
  // 上班：不改图片
} else {
  let img = document.querySelector("#workboard .workSituationImg");
  if (img != null) {
    img.src = "#{offduty_img}";
    img.title = "#{offduty_description}";
    img.alt = "#{offduty_description}";
  }
}
currentTimeHtml = `本站已稳定运行 ${dnum} 天<span id='runtime'> ... </span>`;
```

这里有两组文字，很容易混：

| 位置 | 来源 | 是否显示在页面上 |
|---|---|---|
| 徽标图上的字 | SVG 内部 `<text>` | 是 |
| `alt` / `title` | `work_description` / `offduty_description` | 否（悬停或加载失败才显示） |
| 运行时间文案 | `runtime-js.pug` 里的 `currentTimeHtml` | 是 |

「本站已稳定运行」这句是脚本写死的模板字符串，跟 `work_description` 也无关。想改它得改 pug。

## 三、自绘 130×20 的双状态 SVG

主题默认用的是作者的梗图。本站换成自绘，尺寸 130×20，左侧 40px 标签，右侧 90px 状态：

```svg
<svg xmlns="http://www.w3.org/2000/svg" width="130" height="20" role="img" aria-label="上班 搬砖中，勿扰">
  <title>上班 搬砖中，勿扰</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#eaeaea" stop-opacity=".6"/>
    <stop offset="1" stop-color="#ffffff" stop-opacity=".08"/>
  </linearGradient>
  <clipPath id="r"><rect width="130" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="40" height="20" fill="#fcfcfc"/>
    <rect x="40" width="90" height="20" fill="#2f6f92"/>
    <rect width="130" height="20" fill="url(#s)"/>
  </g>
  <g font-family="'Microsoft YaHei','PingFang SC','Segoe UI',sans-serif" font-size="11" text-anchor="middle">
    <text x="20" y="14" fill="#3d3d3d">上班</text>
    <text x="85" y="14" fill="#ffffff">搬砖中，勿扰</text>
  </g>
</svg>
```

几个细节：

- `clipPath` 做 3px 圆角，比给每个 rect 单独加圆角更干净
- `linearGradient` 覆一层从上到下的微光，模拟 shields.io 的质感
- `role="img"` + `<title>` + `aria-label` 保证无障碍读出文案
- 字体栈按 Windows / macOS / 兜底顺序排，中文不会掉字形

下班版 `status-off.svg` 同结构，换配色和文字。

## 四、接线

`_config.anzhiyu.yml`：

```yaml
runtime:
  enable: true
  launch_time: 12/01/2026 22:00:00
  work_img: /img/badge/status-work.svg
  work_description: 上班 · 搬砖中，勿扰
  offduty_img: /img/badge/status-off.svg
  offduty_description: 下班 · 收工，明天见
```

`work_description` 还是要填——虽然它不上图，但悬停提示和无障碍读屏会用。

## 五、缓存这个坑必须提

`/img/*` 在 `_headers` 里是一年 immutable 吗？不是，本站是：

```
/img/*
  Cache-Control: public, max-age=604800
```

**7 天**。对已经访问过的用户，同路径的图片 7 天内永远拿旧文件。所以换图**必须换文件名**，不能覆盖原文件。

这条对全站所有图片都成立，包括友链头像、装备页图片、啤酒墙小图。改内容不改名，等于没改。

## 六、验证

生成后检查产物和 HTML 引用：

```bash
test -f public/img/badge/status-work.svg && echo OK
grep -o '/img/badge/status-[^" ]*' public/index.html | sort -u
```

浏览器里再看三件事：

1. 徽标图显示的是自绘文字
2. 悬停 `title` 显示配置里的描述
3. 9 点前后切换 `offduty_img` 的路径正确

## 七、结论

「改配置没生效」先分三类：

| 类型 | 判断方法 | 例子 |
|---|---|---|
| 配置项是死字段 | 全局 grep 配置项名字，看有没有代码读 | `archive_img`、`tag_img` |
| 配置生效但不显示在这里 | 读模板看值被写进哪个属性 | 本篇的 `work_description` |
| 生效了但被缓存挡住 | 换文件名/带 query 再试 | `/img/` 7 天缓存 |

本篇属于第二类。先读模板再动配置，能省掉一轮无效的试错。
