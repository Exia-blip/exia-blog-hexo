---
title: 首页评论数为什么全是零：一个 id 和一个 data-path 的区别
cover: /img/cover-1.jpg
description: '每张卡片下面都显示「0 条评论」，转圈几秒后还是 0。真正的请求长这样：/api/comment?type=count&url=,,,,,,,,,——九个逗号。一个属性名写错，配上一个把 null 变成空串的序列化规则，就造出了一个服务端会认真回答的无效查询。'
keywords: Waline, 评论数, 安知鱼主题, pug, getAttribute, 前端 bug
categories:
  - 技术
tags:
  - 前端
  - 主题
  - 排查
abbrlink: c6222cf6
date: 2026-12-05 23:10:00
main_color: '#3a4a62'
---

## 一、先说现象

首页每张文章卡片右下角有个评论数。那天我打开首页，发现十张卡片全是「0 条评论」。

零评论的站，这个显示是对的，所以一开始我没在意。真正让我停下来的是第二次：我给一篇文章手工加了两条测试评论，刷新首页，那张卡片下面还是 0。

再看仔细一点，还有第三层：有些列表页（卡片数不是十张的那些），数字不是 0，而是一直转圈，转到你怀疑人生。

三种表现，一个原因。这篇把链路拆开。

## 二、抓到请求

打开 Network，筛 `count`，看到这么一条：

```
GET /api/comment?type=count&url=,,,,,,,,,
```

九个逗号，没有别的。

这个形状太好认了。它不可能是人写出来的，只能是程序拼的——而且拼的是一个长度 10 的数组，里面每个元素都是空字符串。`Array.prototype.join(',')` 干的就是这件事：十个空串用逗号连起来，正好九个逗号。

于是下一个问题很明确：为什么是十个空串。

## 三、先搞清这条接口在干什么

Waline 的 `type=count` 接口支持一次查多篇文章的评论数：`url` 参数用逗号分隔多个页面路径，返回一个同序数组。

```
GET /api/comment?type=count&url=/posts/aaa/,/posts/bbb/,/posts/ccc/
→ {"errno":0,"data":[0,0,0]}
```

首页要显示十张卡片的评论数，一次请求查十个，是很合理的做法。所以主题里这段逻辑本身没毛病——问题在于那十个 key 是怎么来的。

## 四、根因：写的人写 `id`，读的人读 `data-path`

主题里两段代码，相隔两个文件：

**渲染（pug）**

```pug
when 'Waline'
  +countBlockInIndex
    a(href=url_for(link) + '#post-comment')
      span.waline-comment-count(id=url_for(link))
        i.anzhiyufont.anzhiyu-icon-spinner.anzhiyu-spin
```

**取数（前端脚本）**

```js
const eleGroup = document.querySelectorAll('#recent-posts .waline-comment-count')
const keyArray = Array.from(eleGroup).map(i => i.getAttribute('data-path'))
const res = await fetch(`${serverURL}/api/comment?type=count&url=${keyArray}`)
```

一个把路径写进了 `id`，一个从 `data-path` 读。`getAttribute('data-path')` 在一个只有 `id` 的元素上返回 `null`，**不抛异常、不打警告、返回一个货真价实的 null**。

十个卡片，十个 null。

## 五、三个静默环节叠在一起

这 bug 能活到我发现，靠的是三件事一起兜着：

**环节一：属性名不在类型系统里。**

`getAttribute` 返回 `string | null`，你写 `data-path` 还是 `data-phtah` 都一样，编译器不会管。就算整个项目用 TypeScript 重写，这一行照样编译通过。

**环节二：`Array.toString` 把 `null` 变成空串。**

这条是真正让 bug 隐形的。`[null, null].join(',')` 得到 `','`，不是 `'null,null'`。规范里写得清楚：`null` 和 `undefined` 在 join 里当作空字符串处理。

于是十个 null 拼出来的不是一眼可疑的 `null,null,null...`，而是一串逗号——**语法上完全合法的 query string**。

**环节三：服务端对空 key 认真作答。**

我拿这串逗号直接打了一遍线上接口：

```
curl ".../api/comment?type=count&url=,,,,,,,,,"
→ {"errno":0,"errmsg":"","data":[0,0,0,0,0,0,0,0,0,0]}
```

HTTP 200，errno 0，十个 0。不是 400，不是 422，不是「参数错误」。它把这十个空 key 当成十篇没有评论的文章，老老实实回了十个零。

三个环节任何一个不成立，这 bug 都活不过一次刷新：抛异常你能看到、`'null,null'` 你能起疑、服务端拒绝你能立刻定位。凑齐了才变成现在这样——**一切正常，只是答案是假的**。

## 六、第二层：数组不等长的时候会抛

如果故事只到这里，症状无非是"数字永远是 0"，还算收敛。但代码是这么写的：

```js
result.data.forEach((count, index) => {
  eleGroup[index].textContent = count
})
```

没有长度检查。

服务端对 N 个空 key 回 N 个元素。所以当页面上的卡片数量**不等于** 10 的时候，`data.length` 和 `eleGroup.length` 就对不上：

- 卡片少于 10 张（比如分类页、标签页）：`forEach` 走到第 11 个，`eleGroup[10]` 是 `undefined`，读 `.textContent` 直接 `TypeError: Cannot read properties of undefined`；
- 这个异常被外层的 `try/catch` 接住，打成一行 `console.error`，然后什么都不做。

结果就是：前几张卡片拿到 0 正常显示，剩下的**永远停在转圈图标**，因为赋值那一步根本没走到。

这才是"有些页面一直转圈"的来源。同一个 bug，两种症状，取决于当前页有几张卡。

## 七、修：改一个属性名

```diff
- span.waline-comment-count(id=url_for(link))
+ span.waline-comment-count(data-path=url_for(link))
```

JS 一个字没动。因为契约本来就是 `data-path`，前端脚本是对的，错的只是渲染端。

顺带核对了一遍同一主题里另外三个评论后端的分支：

| 后端 | 渲染端 | 读的属性 |
|---|---|---|
| Valine | `span.valine-comment-count(data-xid=...)` | `data-xid` |
| Waline | `span.waline-comment-count(id=...)` | **`data-path`** |
| Twikoo | `a.twikoo-count`（无属性，类名直接当 key） | — |
| Artalk | `span.artalk-count(data-page-key=...)` | `data-page-key` |

四个分支，四个不同的属性名——这是各自对接各自 SDK 的正常结果。异常的是：**文章详情页里那处 Waline 计数用的是 `data-path`，只有首页卡片这一处写成了 `id`**。

所以这不是设计缺陷，是一次复制粘贴时的手滑：写这行的时候大概想着「路径放 id 里也能取到」，而读的那一端从来没打算去 `id` 里取。

## 八、怎么确认真的修好了

改完不要只看页面，看三样东西：

**一、产物里属性对不对**

```bash
grep -o 'data-path="/posts/' public/index.html | wc -l
```

这个数应该等于首页卡片数（本站是 10）。如果是 0，说明模板没生效或者构建没重跑。

**二、请求形状对不对**

Network 里的那条请求应该长这样：

```
/api/comment?type=count&url=/posts/8a6b51f4/,/posts/769fe37d/,/posts/c8f2a70d/,...
```

逗号之间有内容。判断标准很简单：**逗号数应该比卡片数少一个，且每个逗号两边都不是空的**。

**三、返回值对不对**

给一篇文章真加一条评论，刷新，那张卡片的数字应该变成 1。这一步不能省——前两步都对、但返回数组和 DOM 顺序错位的坑也存在过。

## 九、三条能搬走的

**一、静默的 200 比 500 危险。**

500 会有人修，200 会被当成"功能正常"。本项目里这个 bug 存在的时间，正好等于"我一直以为评论数显示 0 是因为真没有评论"的时间。凡是"查询类"接口，返回空结果和返回错误应该长得不一样——这条对写接口的人也成立。

**二、`getAttribute` 是没有护栏的边界。**

DOM 属性和 JS 变量之间没有类型检查，这一层只能靠约定。约定写在两处的时候（渲染端一处、取数端一处），就一定会漂。要么把属性名抽成常量，要么在取数端加一句兜底：

```js
const keys = Array.from(eleGroup).map(i => i.getAttribute('data-path'))
if (keys.some(k => !k)) {
  console.warn('waline count: 有卡片缺 data-path，跳过计数请求')
  return
}
```

一行 warn，能把六小时的排查变成六秒。

**三、数组长度不等的时候，先怀疑数据源。**

`forEach` 里直接下标访问，是这个 bug 的第二层。改成 `eleGroup[index] && (...)` 只是遮住症状；真正的判断是「为什么服务端回了 11 个而我只有 10 个元素」——答案就在那九个逗号里。

## 小结

一个属性名，三个静默环节，两种症状。

值得记下来的不是"`id` 应该改成 `data-path`"，而是**为什么这么简单的错误能活这么久**：因为它每一层都不报错。前端拿到 null 不报错，序列化成逗号不报错，服务端回零也不报错。整条链路上没有任何一处会说"这里不对"。

排查这类问题的方法也就一条：别信页面显示的结果，去看实际发出的请求。**请求形状不对，页面显示再正常也是假的。**

同类的另一个静默 bug 在首屏：《[4.76 秒的加载态](/posts/9bd91c0c/)》——那个错的不是请求，是静态 HTML 里写的第一个字节。
