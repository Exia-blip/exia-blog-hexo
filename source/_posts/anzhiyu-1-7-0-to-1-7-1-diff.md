---
title: 安知鱼 1.7.0 升 1.7.1：26 个文件逐个 diff，没有一处改视觉
cover: /img/cover-1.jpg
description: 把 npm 上的 1.7.0 和自己 vendor 的 1.7.1 全量对比，26 个文件有差异，但没有一行是视觉改版——全是 i18n 补全、五处边界崩溃修复、一个新统计功能。附升级后必须做的三件事。
keywords: 安知鱼, 1.7.1, 主题升级, Hexo, diff, 版本对比, Umami, pjax 内存泄漏
categories:
  - 技术
tags:
  - Hexo
  - 安知鱼
  - 主题升级
  - 踩坑
abbrlink: c3d81e6f
date: 2026-12-04 01:05:00
updated: 2026-12-04 01:05:00
main_color: '#7a4a5c'
---

网上关于 1.7.1 的说法基本是两种：一种说「升级后图标变小了」，一种说「升级完什么都没变」。

我把两个版本全量 diff 了一遍，结论是：**26 个文件有差异，但没有一行改动会影响视觉。** 1.7.1 是一次纯粹的健壮性修复 + 国际化补全，唯一的新功能是 Umami 统计卡片。

这个结论值得写清楚，因为「升级后页面没变」会让人怀疑升级失败，而实际上你该看到的变化都在控制台和边界条件里。

---

## 怎么对比才不是自欺欺人

两个要点，缺一个结论就是错的。

**第一，基准要用 vendor 时的原样，不能用现在的主题目录。**

我的 `themes/anzhiyu/` 已经被改了几十处（排序控件、404 按钮、OG 模板、空评论卡片……），直接和 1.7.0 比，diff 出来的全是自己写的代码。正确做法是把 vendor 那一次 commit 里的原样导出来：

```bash
git archive 7a03a78 themes/anzhiyu | tar -x -C .tmp/t171
```

**第二，必须加 `--strip-trailing-cr`。**

我第一次 diff 没加，`diff -rq` 报了 100 多个文件「differ」，几乎整个主题都不同。原因是主题仓库和 npm 包的换行符不一样（CRLF vs LF），Git 在 Windows 上还会自动转换。

```bash
# 错的：100+ 文件全 differ
diff -rq .tmp/anz170/package .tmp/t171/themes/anzhiyu

# 对的：只剩 26 个
diff -rq --strip-trailing-cr .tmp/anz170/package .tmp/t171/themes/anzhiyu
```

不加这个参数，你会得出「1.7.1 大改」的错误结论——这也是很多「升级体验」文章不靠谱的原因。

---

## 26 个文件，按性质分四类

| 类别 | 文件数 | 代表 |
|---|---|---|
| 新功能 | 2 | `_config.yml`、`about.pug`（Umami 统计） |
| 国际化 | 14 | 3 个语言包 + 11 个模板 |
| 边界与安全修复 | 6 | `utils.js`、`people.js`、`gallery.js`、`link.js`、`algolia.js`、`right_click_menu.js` |
| 样式微调 | 2 | `bilibili-bangumi.css`、`tag/link.css` |
| 其他 | 2 | `sw-rules.js`、`package.json`（版本号） |

按差异行数排前几名：`about.pug` 198 行、`artalk.pug` 101 行、`right_click_menu.js` 89 行、三个语言包各 86 行、`sw-rules.js` 70 行。

---

## 唯一的新功能：Umami 统计

`_config.yml` 末尾多了一段：

```yml
umami:
  enable: false
  apiHost:        # 如 https://analytics.example.com
  websiteId:
  token:          # 后台 Settings -> API Keys 生成
```

对应 `about.pug` 里那张「站点统计」卡片多了一个数据源。原来只能接 51LA（`theme.LA`），现在可以在 `51la` 和 `Umami` 之间选，模板里用一个变量决定显示哪个：

```pug
- let statisticSource = theme.LA.enable ? '51la' : 'Umami'
- let statisticLink = theme.LA.enable ? 'https://invite.51.la/1NzKqTeb?target=V6' : (theme.umami.apiHost || '#')
```

不配这两个就是 `enable: false`，关于页少一张卡，其他什么都不影响。**这是升级后唯一需要你动手的配置项。**

---

## 国际化：136 → 213 处

这是改动面最大的一块，也是最没存在感的。模板里写死的中文全换成了 `_p()` 调用：

```pug
//- 1.7.0
.nav-button.only-home#travellings_button(title='随机前往一个开往项目网站')
span.newPost 最新

//- 1.7.1
.nav-button.only-home#travellings_button(title=_p('nav.travelling'))
span.newPost=_p('post.new')
```

语言包新增三组：`shortcut`（快捷键面板）、`flink`（友链页）、`console`（中控台），加上 `footer.back_to_top`、`footer.friend_links`、`footer.refresh_friends`、`footer.cc_license`、`post.new`、`post.unread` 这些零散 key。

**对用中文站的人，升级完看不到任何变化。** 但如果你的语言文件是自定义的（不是直接抄主题的 `languages/zh-CN.yml`），升级后这些位置会直接显示原始 key，比如导航栏冒出个 `nav.travelling`。这是升级 1.7.1 最常见的翻车方式。

修法就一条：把主题 1.7.1 的 `languages/zh-CN.yml` 拿来，跟你自己的逐 key 合并。

---

## 六处边界与安全修复

这些才是 1.7.1 真正值钱的部分。共同点：**只在特定条件下触发，平时看不见，一旦触发就是整块功能挂掉。**

### 1. 分页跳转：分页元素为空时抛错

```js
// 1.7.0
lastPageNumber = Number(pageNumbers[pageNumbers.length - 1].innerHTML),

// 1.7.1
var lastPageNumber = 1;
if (pageNumbers && pageNumbers.length > 0) {
  pageNumbers.forEach(function (el) {
    var num = Number(el.textContent);
    if (!isNaN(num) && num > lastPageNumber) lastPageNumber = num;
  });
}
```

原来直接取最后一个分页按钮的 `innerHTML`。**当页面上没有分页元素时（只有一页、或者分类页文章很少），`pageNumbers[-1]` 是 `undefined`，`.innerHTML` 直接抛 TypeError**，后面整个按键监听函数就死了，翻页快捷键跟着失效。

新版不但加了空判断，还改成**遍历取最大值**——因为分页控件在中间页时不一定显示末页页码，取「最后一个」拿到的可能是 `5`，而不是真正的总页数 `20`。

### 2. 关于页的 canvas 只增不减

```js
// 1.7.1 新增
var isbindPjax = false;

function cleanupPeopleCanvas() {
  window.removeEventListener("resize", resize);
  gsap.ticker.remove(render);
  crowd.forEach(function (e) {
    if (e.walk) e.walk.kill();
  });
  crowd.length = 0;
  availablePeeps.length = 0;
}
```

关于页那个「小人走动」的 canvas，1.7.0 里进一次就 `gsap.ticker.add(render)` 一次，**从不移除**。配合 pjax 无刷新跳转，进出关于页五次就有五个 render 循环同时跑，每个都在推进自己那批小人——内存和处理器的消耗是线性叠加的，表现出来就是「关于页越逛越卡，刷新一下又好了」。

### 3. 画廊标签：语言包缺 key 就整块炸

```js
// 1.7.0
<span>${data[languages[0]].load_more}</span>

// 1.7.1
const i18nData = (data && languages && languages[0] && data[languages[0]]) || {};
const loadMoreText = i18nData.load_more || "Load More";
<span>${loadMoreText}</span>
```

`data[languages[0]]` 是硬取值。语言包没有 `gallery` 段的自定义语言（繁体、英文老版本都可能缺），这里直接 `Cannot read properties of undefined`，整个画廊标签渲染失败。

### 4. 友链卡片：站内图片只认一个开关

```js
// 1.7.0：只认 imgUrl == "true"
if (imgUrl == "true") { InsideStation = true }

// 1.7.1
const isRelativePath = link.startsWith("/") && !link.startsWith("//");
const isExplicitInside = imgUrl === "true";
```

写友链时如果头像用站内路径（`/img/links/x.png`），1.7.0 下会被当成外链处理，拼成 `https://友链域名/img/links/x.png`，404。

新版加了相对路径判断，注意那个 `!link.startsWith("//")`——**协议相对 URL（`//cdn.example.com/x.png`）也以 `/` 开头，但它是外链**，漏了这个判断会把 CDN 图片错误地本地化。

### 5. Algolia 搜索：三处 XSS 加固

`algolia.js` 加了 20 行，核心是一个不自造轮子的转义函数：

```js
const escapeHtml = str => {
  if (!str) return "";
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
};
```

用 `textContent` 塞进去、`innerHTML` 读出来，浏览器自己会把 `<` `>` `&` `"` 转成实体——比手写正则替换靠谱，也不会漏掉冷门字符。

三处接入点：

- **搜索结果链接校验协议**：`/^(https?:\/\/|\/)/i.test(rawLink) ? ... : escapeHtml("/" + rawLink)`。不匹配的一律强制加 `/` 前缀变相对路径，堵掉 `javascript:` 伪协议。
- **搜索词回显转义**：`hits_empty.replace(/\$\{query}/, escapeHtml(data.query))`。搜「没找到 xxx」这条文案里会原样插入你的关键词，不转义就是个反射型 XSS。
- **标题特殊处理**：`result.title.value` 里带 Algolia 给的 `<mark>` 高亮标签，**这个不能转义**，否则高亮变字面量。所以标题只做空值兜底，其余保持原样。

### 6. 右键复制图片：`crossOrigin = ""` 改成 `"anonymous"`

```js
// 1.7.0
img.crossOrigin = "";

// 1.7.1
img.crossOrigin = "anonymous";
```

这个区别很要命。`""` 在规范里是「匿名」的合法写法之一，但**部分浏览器把它当成「没设置」**，于是跨域图片画进 canvas 后画布被标记为 tainted，`toBlob()` 抛 SecurityError，复制图片功能直接失效。

顺带还修了三处：

- `toBlob` 质量从 `0.75` 提到 `1`（复制原图不该二次压缩）
- `writeClipImg` 改成 `async` + `try/catch/finally`，失败时给「请尝试右键另存为图片」而不是静默失败
- 去掉 `setTimeout(..., "10000")` 这个硬等十秒的并发锁，换成 `downloadimging` 标志位 + 「正在处理中」提示

原来那个 `setTimeout` 写法还有个隐患：它是**延时十秒后才执行**复制，期间连点五次就会排队复制五次，聊天窗里刷出五张图。

---

## 另外：Artalk 评论组件被重写了

101 行改动，从「一次性全量加载」改成「按需加载 + 计数分离」：

- `theme.comments.lazyload` 真正生效，评论不进视口就不加载
- `list-loaded` 事件里给评论图片挂 lightbox
- 评论数单独走一个轻量请求（`getCount`），不为了显示「3 条评论」把整个组件拉下来

用 Waline 的话这段与你无关，用 Artalk 的话这是升级 1.7.1 最值得的理由。

---

## 两处样式改动，都很小

`bilibili-bangumi.css` 加了 36 行，修追番页封面尺寸不一致：

```css
.bangumi-picture {
  width: 110px !important;
  height: 155px !important;
  border-radius: 8px;
}
```

原来不同数据源的封面比例不一样，同一面墙上有的是 3:4 有的是 1:1，参差不齐。

`tag/link.css` 把友链卡片的 favicon 定成 36×36 + `object-fit: contain`，之前跟着图片原始尺寸走，小图标糊、大图标撑变形。

---

## 一个藏在 SW 白名单里的修复

`sw-rules.js` 表面看 70 行改动，其实大部分是代码格式化（引号统一、补分号）。真正有内容的只有一处：

```js
// 1.7.1 末尾新增
module.exports.skipRequest = request =>
  request.url.startsWith("https://i0.hdslb.com") ||
  request.url.startsWith("https://meting.qjqq.cn");
```

注释写得很直白：**解决音乐进度条拖动跳回问题**。

A-player 是通过 Meting API（`meting.qjqq.cn`）拿音频的。Service Worker 把这个请求也缓存了，拖动进度条时浏览器发 Range 请求，SW 返回的是缓存的完整文件，播放器拿到不匹配的响应就把进度跳回去。加进 `skipRequest`、不走缓存，问题消失。

顺带一提：这个文件里 `module.exports.skipRequest` **被赋值了两次**，第二次覆盖第一次。1.7.0 也是这样，不影响结果但是个能看出来的笔误——按 CommonJS 的规则，只有最后一行的函数生效。

---

## 升级后必须做的三件事

1. **合并语言包**。拿主题 1.7.1 的 `languages/zh-CN.yml` 和你自己的逐 key 比对，否则导航栏、中控台、页脚会出现 `nav.travelling`、`console.music` 这种裸 key。
2. **决定 Umami 要不要开**。不开就是少一张统计卡，没有副作用；要开就填 `apiHost` / `websiteId` / `token` 三项。
3. **清 Service Worker 缓存**。`sw-rules.js` 改了，但客户端已经装上的旧 SW 不会自己更新。最省事的做法是部署时给 SW 文件名或版本号加个 hash，或者让访问者强刷一次。

至于「图标变小了」——那是自己的卡片高度问题，跟升级无关。我把三个版本的 `skills.css` 逐字节比过，`width: 120px` 从 1.6.15 到 1.7.1 一个字都没动过，细节写在另一篇里。

---

## 一句话总结

1.7.1 是一次「看起来没升级、实际修了六个雷」的版本。判断它有没有生效，别看页面长相，去看那三件需要你动手的事做完没有。
