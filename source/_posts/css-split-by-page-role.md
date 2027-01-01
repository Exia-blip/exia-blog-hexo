---
title: '把 485KB 的 index.css 按页面角色拆开：只切一次编译，和三个构建期的坑'
description: '主题把 100 多个 Stylus、CSS 文件一次编成 485KB 的 index.css，首页、关于页、404 页每页全量下载：room 页本站根本不存在，about 的 32KB 只有一页用，中控台的 22.9KB 点了才会出现。做法不是二次编译，而是给每个 @import 打一个保留型注释标记，一次编译后切成原子段再按页面角色重新装配，pjax 由 /js/css-chunks.js 按同一顺序补载。真正花时间的是三个构建期的坑：Hexo 8 没有 before_render、exit 阶段读不到主题配置、exit 钩子顺序在 Linux 上和 Windows 相反。'
keywords: Hexo, CSS 拆分, 按需加载, Stylus, pjax, 构建钩子, 安知鱼
categories:
  - 技术
tags:
  - Hexo
  - CSS
  - pjax
abbrlink: a923bf3c
date: 2027-01-02 01:35:00
updated: 2027-01-02 01:35:00
---

每页都在下载同一份 485KB 的样式表。

把第三方外链搬到本地之后，首页的样式表账单露了出来：`/css/index.css` 一个文件 **485363 字节**（gzip 70KB、br 56KB），首页、文章页、关于页、404 页，每一页全量下载。

它不是什么都没干的样式表。`themes/anzhiyu/source/css/index.styl` 用几十行 `@import` 把 100 多个 Stylus / CSS 文件拼在一起：`_page/*` 是各页面的专属样式，`_extra/*` 是 `home_top`、`console`、`fcircle` 这些组件的样式，`_tags/*` 是文章页的标签胶囊。问题在于这个集合是按主题的**全部功能**取的，而每个页面只用到其中一部分：

| 段 | 编译后大小 | 谁真的在用 |
| --- | --- | --- |
| `_extra/room/room.css` | 58KB | 本站没有 room 页面 |
| `_tags/*` | 54KB | 标签、分类、归档页 |
| `_page/about.styl` | 32KB | 只有 `/about/` |
| `_extra/console/console.css` | 22.9KB | 点开中控台才出现 |
| `commentBarrage`、`clock`、`fix/clock` | 6.7KB | 对应的主题开关本来就是 `false` |

room 那 58KB 现在还在每一页里，而本站压根没有这个页面；两个功能开关是关着的，样式照样编了进来。下面记录怎么把这 485KB 拆成「核心 + 按页面角色装配的分块」，以及三个只在构建期冒出来的坑。

## 一、不二次编译，只切一次编译的产物

最直接的想法是：每个页面单独编一份 Stylus，只 `@import` 用得到的文件。没有这么干，原因有三条：

- `@extend` 是跨文件的，`_page/*` 里对全局类的继承依赖前面的定义顺序；
- `hexo-config()` 在 Stylus 里按主题配置分支，二次编译出来的规则和一次编译不一定一致；
- `index.styl` 的 `@import` 顺序是主题上游维护的，自己维护一份子集，等于每次升级都要跟上游对账。

所以做法反过来：**让主题照原样一次编译，只是在编译前给每个 `@import` 前塞一个注释标记，编译后按标记把产物切开。**

标记用 `/*! ... */` 的保留型注释，压缩器会留它：

```styl
/*!@@CSS_SPLIT:page/homepage@@*/
@import '_page/homepage'
/*!@@CSS_SPLIT:extra/home_top/home_top@@*/
@import '_extra/home_top/home_top.css'
```

`_page/*` 和 `_extra/**/*.css` 这两个通配导入要先摊平成逐文件的 `@import`，否则整组只有一个标记，切不出粒度。注入发生在 `before_generate` 里——包装 Stylus 的 renderer，只对 `index.styl` 动手，不改磁盘文件，也不影响其它 `.styl`：

```js
hexo.extend.filter.register('before_generate', function () {
  const orig = hexo.extend.renderer.get('styl');
  const wrapped = function (data, options) {
    if (data && data.path && path.basename(data.path) === 'index.styl') {
      data.text = injectMarkers(data.text, ...);
    }
    return orig.call(this, data, options);
  };
  hexo.extend.renderer.register('styl', 'css', wrapped);
});
```

第一个坑就在这里：**Hexo 8 没有 `before_render` filter**。最早把注入注册在 `before_render` 上，不报错，也不执行——翻源码，Hexo 8 的 filter 类型里根本没有这个名字。改成包 renderer 才跑起来。

另一个容易看错的地方：`after_render:css` 拿到的 `data.path` 是 `index.styl`（源文件路径），不是 `index.css`。按 `index.css` 去判断，永远进不去分支。

## 二、按页面角色，把段重新装回去

`after_render:css` 里拿到完整的编译产物，按标记切成一段一段（发稿前这次构建切出 66 段），只把核心区间——`normalize` 到 `_layout`，也就是变量、全局、代码高亮、布局——作为 `index.css` 返回给 Hexo；剩下的段按归属收进桶里：

- `page-common`、`page-<role>`：`_page/*` 按页面角色分（home / about / archive / link / music / equipment / 404 / reward）
- `index-tail`：`_mode`、`_third-party`、`_search`，以及 `_extra` 里全站通用的部分
- `extra-<role>`：`extra-home`、`extra-about`、`extra-fcircle`……

真正写盘在 `hexo.on('exit')`：遍历产物里的每个 HTML，按路径算这一页的角色（`/`、`/page/2/` 是 home，`/archives/` 是 archive，`/about/` 是 about，其余是 post；`/en/...` 先剥语言前缀），决定它要哪几个桶。**只写出至少被一个页面引用到的分块**——像 `room`、`album_detail` 这种没有任何页面要的桶直接不落盘，不留死文件。

页面侧只在 `head.pug` 里改了三行：

```pug
link(rel='stylesheet', href=url_for(theme.asset.main_css))
!= '<!--CSS_CHUNKS-->'
script(defer src=url_for('/js/css-chunks.js'))
```

`<!--CSS_CHUNKS-->` 这个占位符，构建期替换成按顺序排好的分块 `<link>`，每一块都带 `?v=<内容哈希>`。哈希必须自己带：分块是 `exit` 阶段才写出来的，`asset-version.js` 扫 HTML 时它们还不存在。

顺序也不能按「核心 → page → tail → extra」想当然地排。原 CSS 里 `_page`、`_tags` 在 `_mode` 前面，`_extra` 的页面专属段在最后，所以每个桶都记下它第一次出现的位置（序号），装配 HTML 和客户端补载都按这个序号排。级联语义与原文件一致。

这一版之后：`index.css` 从 485KB 降到 **168167 字节**；首页装配 278KB（-43%），文章页 295KB（-39%）。

## 三、pjax 换页之后，谁来补分块

首屏的 `<link>` 是构建期写死的。pjax 换页时 `<head>` 不动，只换 `#body-wrap`，所以需要第二个装配器：构建期生成的 `/js/css-chunks.js`（5791 字节，也是 `exit` 时写出来的）。

它做四件事：

1. 监听 `pjax:complete`，用 `location.pathname` 算目标角色，从 `WANT[role]` 取出这一页应有的分块清单；
2. 按序号排序，与首屏同序；
3. 找到 `/css/index.css` 那个 `<link>` 当锚点，按顺序逐块 `insertBefore`，每插一块锚点后移一格——这样补载出来的层叠顺序和首屏一致，而且永远排在 `custom.css` 前面；
4. 已存在的块不重复插，`href` 里的哈希对不上就改掉。

`roleOf` 的归一化不能省：去 origin、去 `?` 和 `#`、去 `index.html`、去 `/en` 前缀。这里修过一个 bug——`/en/` 剥掉语言前缀后残留一个前导 `/`，没干净，结果英文首页和英文关于页被判成 `post`。现在同一个函数在构建端和客户端各算一遍，中英文的装配结果必须一致。

## 四、关掉的功能不进产物，点了才用的点了再下

`exit` 遍历段的时候，`_config.anzhiyu.yml` 里查得到开关的，直接按开关过滤：

| 开关 | 为 false 时整段剔除 |
| --- | --- |
| `nav.clock` | `clock/clock`、`fix/clock` |
| `comment_barrage_config.enable` | `commentBarrage/commentBarrage` |
| `aside.card_weixin.enable` | `aside_weixin` |
| `greetingBox.enable` | `greeting_box` |

`console/console.css`（22.9KB）是另一类：它没被关掉，只是首屏用不到——点开中控台，或者按 Shift+A 才会出现。做法是拆成独立的 `/css/lazy-console.css`，**首屏没有任何页面引用它**。

首屏不下载会带来两个衍生问题：样式没到之前 `#console` 的 DOM 已经在页面里，会以没样式的状态露出来；用户点了之后，得等样式加载完再触发打开动作。处理方式是：

- `head.pug` 在 `centerConsole.enable` 时内联一段 `#console{display:none!important}` 当守卫；
- `css-chunks.js` 在捕获阶段监听点击，命中中控台触发器先拦下事件，加载 `lazy-console.css`，`onload` 或 `onerror` 时移除守卫，再对触发元素补一次 `click()`；Shift+A 不拦事件，只预加载；
- Service Worker 的配置里把 `lazy-console.css` 移出预缓存（`globIgnores`），改用 `CacheFirst` 运行时缓存——第二次离线点开中控台照样有样式。

第二个坑：**`exit` 阶段读不到主题配置**。第一版在 `exit` 里直接读 `hexo.theme.config.centerConsole.enable`，拿到的是 `undefined`，`console` 这一段被当成关闭的功能整段跳过了。主题配置在 generate 阶段加载，到 `exit` 时这个对象已经不可靠。改成在 `after_render:css` 里先把几个开关快照成对象存进闭包，`exit` 只读快照。

第三个坑在 `bucketOf`：`_extra` 的桶名原本统一加 `extra-` 前缀拼出来，结果 `console/console` 映射到 `lazy-console` 之后变成 `extra-lazy-console`，跟「无引用不落盘」的过滤逻辑对不上，文件根本没写出来。改成 `lazy-` 开头的单独成桶，不加前缀。

### 顺带清掉 `_extra` 里剩下的三段

拆完大块之后，`_extra` 里还有三段挂在 `index-tail` 里：

- `greeting_box`（欢迎语）：只有中文首页会渲染 `#greetingBox`，560 字节。并进 `extra-home`，只在首页加载，多付 560 字节换零额外请求；
- `aside_weixin`：本站 `card_weixin.enable` 是 `false`，整段剔除；
- `single_card`：只有 front-matter 里设了 `top_single` 的页面才有 `#single_top`，本站一篇都没有。

后两个改成了**条件分块**：构建期在产物 HTML 里找 `id="card-wechat"` 和 `id="single_top"`，有才引对应分块、才落盘；pjax 之后由 `css-chunks.js` 用 `getElementById` 判断新页面里有没有，有就补载。现在这两块在本站产物里没有生成。

`index-tail.css` 因此从 70KB 到 41.7KB，再降到 **39610 字节**。首页自己的 5 个主题分块合计 245.7KB：

| 分块 | 大小 |
| --- | --- |
| `index.css`（核心） | 168.2KB |
| `page-common.css` | 2.3KB |
| `page-home.css` | 12.3KB |
| `index-tail.css` | 39.6KB |
| `extra-home.css` | 23.3KB |

加上 fontawesome、aos 等，首页一共 13 个样式表、389.8KB，br 60.4KB、gzip 72KB。

## 五、exit 钩子的顺序，只在 Linux 上翻车

本地全绿，推送，CI 的 Verify 步骤红了：410 个页面报 `/js/css-chunks.js` 是裸引用，没有 `?v=`。

原因：`a-css-split.js` 和 `asset-version.js` 都注册在 `hexo.on('exit')`。Windows 本地这两个钩子的先后顺序恰好是拆分先、版本化后，`asset-version` 扫 HTML 时顺手就能把 `css-chunks.js` 的 `?v=` 补上；CI 的 Linux 上顺序相反，`asset-version` 跑的时候 `css-chunks.js` 还没写出来，等拆分器写完，HTML 里留下的已经是裸引用。

修法不是去调注册顺序（跨平台不可依赖），而是让拆分器自己给 `css-chunks.js` 写哈希：装配 HTML 时用一条正则把它的引用统一改写成 `?v=<内容哈希>`，前面有没有 query 都覆盖。落成一条规矩：**`exit` 阶段新写出来的资源，版本化自己带，不指望 `asset-version`。**

## 六、怎么确认没拆坏

- 11 道闸门全绿。核心 `index.css` 168167 字节，各分块加起来与原来 485363 字节的差额，就是删掉的 `room`、`album_detail` 和标记注释本身。
- 无头 Chrome 实测 6 条路由 × 1440 / 768 / 390 三种宽度 × 明暗模式：`scrollWidth - clientWidth` 全是 0，CSS 请求 0 个 4xx，产物里没有标记和占位符残留。
- pjax 实测：首页 → 关于 → 首页，分块按序补载、`data-css-chunk` 不重复、`custom.css` 始终排在分块之后；中英文首页装配一致。
- 首屏实测：中控台那份 22.9KB 的样式请求在首屏网络面板里不存在；点开中控台后才 200，`#console.show` 正常展示；pjax 来回一次不会重复请求。

顺带修了一个拆之前就有的错：关于页一直有个 `SyntaxError`——`about.yml` 把 `selfInfoContentYear` 借来显示 CPU 型号 `i7-14700K`，模板把它直接拼进了 `new CountUp(...)`。改成先 `JSON.stringify` 再 `Number(...)`，并加一个有限正数判断，非数字跳过动画。之前它被淹没在一堆脚本里，这次逐页查控制台才浮出来。

## 最后

把这次的做法压成一句话：

**一次编译、按注释标记切开、按页面角色装配、pjax 按同一顺序补载，没被任何页面引用的分块不落盘。**

真正的难点不在 CSS 里：一次编译只切不重编，是为了不改主题的级联语义；而 `exit` 阶段读不到主题配置、同阶段的钩子顺序不确定、以及「DOM 没渲染就不该付下载成本」这三件事，都是构建链路本身的约束。样式表只是把它们暴露了出来。

拆完之后首页主题自有 CSS 从 485KB 降到 245.7KB，中控台那 22.9KB 直到点开才下载。剩下还能压的，是 Service Worker 的预缓存清单，那是下一次的事了。
