---
title: 静态站的追番页：每周抓一次，页面 0 请求
cover: /img/cover-4.jpg
description: "导航里有「追番」，421 部番剧全是静态快照。B 站接口有风控、图床偶发返回非图片、分页模板还把整只 pug 编译器搬到了浏览器——一次把三个坑填平，页面加载时不再向外站发任何一个请求。"
keywords: hexo-bilibili-bangumi, 追番页, B站接口, 静态快照, pug 预编译, ORB, cron
categories:
  - 站点
tags:
  - Hexo
  - 部署
  - 前端
abbrlink: 8b05d7c1
date: 2026-12-04 03:10:00
updated: 2026-12-04 03:10:00
main_color: '#425aef'
---

导航里的「追番」不是摆设，里面是 421 部番剧的完整列表。但它和音乐馆不一样：**页面加载时一个外部请求都不发**。数据是一周一次的离线快照，提交进仓库，跟文章一样走 `git push` → 构建 → 部署。

这篇记下为什么这么设计，以及过程中踩的三个坑。

## 一、为什么不实时请求 B 站

`hexo-bilibili-bangumi` 这个插件默认是构建期或客户端去拉 B 站接口。放在静态站上有两个问题：

1. **风控**：B 站对频繁请求有阈值。每个访客打开页面都拉一次，轻则慢、重则封 IP，封的是站主自己的 UID 接口。
2. **性能**：421 部番的元数据不小，实时拉取意味着首屏要等一个不可控的第三方响应。

追番进度这种数据，**一周更新一次完全够用**。所以架构改成：

```
B 站接口  →  GitHub Actions（每周一）  →  bangumis.json 进仓库  →  静态页面
```

浏览器侧零请求，页面加载速度跟纯文本文章一样。

## 二、配置与数据文件

```yaml
# _config.yml
bangumi:
  enable: true
  source: bili
  path: bangumis/index.html
  vmid: 12152915             # B 站 UID
  title: 追番列表
  quote: 追番，一半是深夜，一半是拖延
  show: 1
  lazyload: true             # 421 部全在 DOM 里，隐藏分页的封面不预加载
  pagination: true
  progress: true
  color: "#425AEF"
```

数据由 `npx hexo bangumi -u` 生成。插件写到 `source/_data/bangumis.json`，我另外复制一份到 `source/bangumis.json`（主题组件读的是后者）。两处必须同时更新，否则页面和数据对不上。

当前快照的规模：

| 状态 | 数量 |
|---|---|
| watching | 420 |
| watched | 2 |
| wantWatch | 0 |

## 三、cron：有变化才提交，避免无意义部署

```yaml
# .github/workflows/bangumi.yml
on:
  schedule:
    - cron: '0 20 * * 0'     # 周日 20:00 UTC = 周一 04:00 北京时间
  workflow_dispatch:
  push:
    paths: ['.github/workflows/bangumi.yml']

jobs:
  update:
    steps:
      - run: npx hexo bangumi -u
      - run: |
          if [ -z "$(git status --porcelain -- source/_data/bangumis.json source/bangumis.json)" ]; then
            echo "追番数据无变化，跳过提交"
            exit 0
          fi
          git add source/_data/bangumis.json source/bangumis.json
          git commit -m "chore(bangumi): 自动更新追番数据"
          git push
          gh workflow run deploy.yml --ref main
```

三个细节：

- **`concurrency` 组锁住**，防止两周的任务重叠；
- **`GITHUB_TOKEN` 触发的 push 不会连带触发其他 workflow**，所以最后要显式 `gh workflow run deploy.yml` 调一次部署；
- **`workflow_dispatch` 和「改文件自身也跑」**是留的手动验证入口——接口链路坏了不用等下周。

## 四、坑 1：分页模板把编译器搬到了浏览器

插件的分页依赖客户端 pug 编译模板，模板里硬编码了：

```
https://pugjs.org/js/pug.js
```

国内访问 pugjs.org 经常超时。一旦加载失败，分页脚本里的 `waitForPug` 会**无限轮询**——页面永远停在前 10 条，后面 411 部加载不出来，控制台还没报错。

第一版解法是把外链换成本地 `source/js/pug.js`——不卡死了，但代价是每个打开追番页的人都要在 `<head>` 里同步下载 **892 KB 的编译器**，只为渲染一张 1.9 KB 的卡片模板。这是全站最像「下载编译器再渲染一个静态页」的地方。

最终版在构建期把同一份模板预编译掉：

```js
// scripts/filters/bangumi-pug-local.js
const compiled = pug.compileClient(tpl[1], {
  compileDebug: false,
  filename: 'bangumi-card.pug'
});
boot = '<script data-bgm-pug>' + compiled + '</script>';
str = str.replace(PUG_TAG_RE, '');                       // 移除 892 KB 的 <script src>
str = str.replace(/typeof require !== 'undefined' && require\('pug'\)/g,
                  '!!window.__BGM_PUG_COMPILED__');      // waitForPug 改等预编译结果
```

预编译产物约 6.5 KB，内联进 HTML；`source/js/pug.js` 已从仓库删除。分页行为不变：点击标签、翻到第 2 页之后仍然能渲染完整卡片，只是浏览器不再需要认识 pug。

## 五、坑 2：图床偶发返回非图片，Chrome 直接拦掉

B 站图床偶尔返回 HTML 错误页。Chrome 的 ORB（Opaque Response Blocking）会在渲染前拦掉这种响应，浏览器里表现为**那一格空白**，控制台是 `ERR_BLOCKED_BY_ORB`。

主题的 `post_lazyload` 过滤器会给所有 `<img>` 统一塞 `onerror="/img/cover-2.jpg"`，但那是文章封面图，比例和语义都不对。而且**分页后由客户端 pug 渲染出来的卡片根本没有 onerror**。

解法是在 `<head>` 里挂一个捕获阶段的 error 监听，覆盖服务端输出和动态插入两种情况：

```js
document.addEventListener('error', function (e) {
  var t = e.target;
  if (!t || t.tagName !== 'IMG' || !t.closest('.bangumi-picture')) return;
  if (t.getAttribute('data-bgm-fb')) return;     // 防止递归
  t.setAttribute('data-bgm-fb', '1');
  t.onerror = null;
  t.removeAttribute('onerror');
  t.setAttribute('data-bangumi-src', FB);
  t.setAttribute('data-lazy-src', FB);
  t.removeAttribute('srcset');
  e.stopImmediatePropagation();
  t.src = FB;
}, true);
```

几个不能省的点：

- **必须放 head**，否则首屏图片的错误事件在脚本执行前就已经过去了；
- **`capture: true`**，因为图片的 error 不冒泡；
- **清掉原有的 `onerror`**，否则主题的统一兜底会把封面图又塞回来；
- **打标记防递归**，兜底图万一也失败不能无限重入；
- **去掉 `srcset`**，否则浏览器还会按 srcset 再请求一次坏图。

兜底图是专门画的 `source/img/bangumi-cover.svg`，比例跟番剧封面一致。

## 六、坑 3：两份 JSON 必须同步

`hexo bangumi -u` 写 `source/_data/bangumis.json`，主题组件读 `source/bangumis.json`。一开始我只提交前者，结果页面一直是旧数据，还以为是 cron 没跑。

workflow 里现在两个文件一起检测、一起提交。手动更新时也要：

```bash
npx hexo bangumi -u
cp source/_data/bangumis.json source/bangumis.json
```

## 七、结论

追番页这套的收益很直接：

| 指标 | 实时请求方案 | 每周快照方案 |
|---|---|---|
| 页面加载时的外部请求 | 421 条元数据 + 封面 | **0** |
| 被 B 站风控的概率 | 随访客数线性上升 | 每周 1 次，固定 |
| 数据新鲜度 | 实时 | 最多滞后 7 天 |
| 首屏可用性 | 依赖 B 站 | 跟静态文章一样 |

对一个「看看最近在追什么」的栏目，7 天滞后完全可接受，换来的是零依赖和零延迟。这类思路也能套到其他第三方数据上——**先问这个数据值不值得为它引入一个运行时依赖**，大多数栏目答案是不值得。
