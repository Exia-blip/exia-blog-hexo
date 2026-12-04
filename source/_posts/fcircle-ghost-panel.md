---
title: '删了按钮没删代码：朋友圈管理面板是个幽灵入口'
cover: /img/cover-1.jpg
description: 安知鱼主题的朋友圈页右上角有个「设置」按钮，点开是 hexo-circle-of-friends 的官方管理面板，第一次输入的密码会被当成管理密码。本站没有那套后端，只有五个只读接口——这个面板是纯粹的摆设。这篇记录怎么在压缩成单行的官方 JS 上做手术，以及怎么验证删完之后页面没白屏。
keywords: 安知鱼, hexo-circle-of-friends, 朋友圈, 管理面板, 前端, Hexo
categories:
  - 技术
tags:
  - Hexo
  - 前端
  - 踩坑
abbrlink: b5d40c83
date: 2026-12-04 22:00:00
main_color: '#4a5a80'
---

有人给我看一张截图：朋友圈页弹出一个登录框，标题是「友链朋友圈管理面板」，下面一行小字——"首次登录输入的密码将成为你的管理密码"。

这是安知鱼主题自带的朋友圈页面。问题在于，**本站根本没有能接住这个密码的后端**。

## 面板从哪来

这个登录框来自 `hexo-circle-of-friends`——一个给博客做友链文章聚合的开源项目。它的 5.x 版本加了一个前端管理面板，可以配置抓取规则、友链源、屏蔽站点，数据存在 MongoDB 或 SQLite 里。面板的入口是朋友圈页右上角的「设置」按钮，登录方式很特别：**第一次输的密码就是管理密码**，没有预设账号。

官方演示后端 `friends.anheyu.com` 早就挂了，解析到拦截页。主题自带的前端 JS 里写死了这个后端地址，所以直接用官方方案的朋友圈页已经拿不到数据。

本站的解法在[朋友圈 RSS 那篇](/posts/7d2b84e1/)里写过：构建期抓 RSS 生成静态 JSON，再用 Pages Functions 分发。前端则把官方 JS 复制到 `source/js/friends/index.js`，把 `baseURL` 换成本站的 `/api/fcircle/`。

复制的是**整个官方构建产物**。管理面板的组件、按钮、登录逻辑，全都跟着复制过来了。

## 为什么它是摆设

本站的接口在 `functions/api/fcircle/[[path]].js`，只实现了五个路径：

```text
/all          文章列表，支持 rule / start / end
/randompost   随机一篇
/post         按链接取某站文章
/friend       友链列表
/version      版本号
```

全是 `GET`，没有任何写操作。管理面板需要的登录、配置保存、爬虫触发、数据库管理，一个都没有。

在登录框里输密码会发生什么？前端发一个 `fetchManageLogin` 请求到 `/api/fcircle/manage/login`，走 `default` 分支，返回：

```json
{ "message": "unknown action: manage/login" }
```

状态 404。面板不会打开，用户只会看到"什么都没发生"。

更麻烦的是它**看起来是能用的**。访客点开看到一个正经的密码框，会真的以为这是博客的后台，试着输密码。这是个纯粹误导性的入口。

## 在压缩产物上做手术

要删的是这个按钮。打开 `source/js/friends/index.js`，整个文件 492KB，压成**一行**。没有缩进，没有换行，变量名全是 `t` `e` `n` `a` 这种单字母。

第一步永远是备份：

```bash
cp source/js/friends/index.js .tmp/friends-index-backup-20261204.js
md5sum source/js/friends/index.js .tmp/friends-index-backup-20261204.js
# 5b6d43fb835e4a9ad5043ac987bf339e（两边一致）
```

定位靠搜索文案而不是变量名：

```python
s = open('source/js/friends/index.js', encoding='utf-8').read()
i = s.find('cf-setting-btn')
print(s[i-120:i+180])
```

在第三处命中找到了按钮本体：

```js
ii("span",{"class":"cf-setting-btn",onClick:t[0]||(t[0]=e=>mt(a).managePanelShowSwitch())},"设置")
```

96 个字符，整段删掉。

删之前先确认这段在文件里**只出现一次**，删之后做三件事：

```bash
node --check source/js/friends/index.js
python -c "
a=open('.tmp/friends-index-backup-20261204.js',encoding='utf-8').read()
b=open('source/js/friends/index.js',encoding='utf-8').read()
print(a.replace(frag,'',1)==b)   # True
"
```

`node --check` 保证语法没断，逐字节对比保证**只动了这一处**。对压缩产物来说，后一条比前一条更重要——语法错误会立刻白屏，误删别的片段却可能只在某个冷门交互里暴露。

这里还有个 Vue 编译产物的细节：`onClick:t[0]||(t[0]=...)` 里的 `t[0]` 是事件处理器的缓存槽位。删掉它不会让后面的 `t[1]`（`onUpdate:modelValue`）错位——缓存数组允许空洞，索引是硬编码的。

## 验证：先排除假报错

第一版验证用 `python -m http.server` 起本地服务，打开 `/fcircle/`，页面有内容、按钮也没了，但控制台报两个错：

```
Uncaught (in promise) SyntaxError: Unexpected token '<', "<!DOCTYPE "... is not valid JSON
Cannot read properties of undefined (reading 'code')
```

看服务日志就明白了：

```text
GET /api/fcircle/randompost   404
GET /api/fcircle/all?rule=created   404
```

本地文件服务器不执行 Pages Functions，`/api/fcircle/*` 返回的是 404 页面 HTML。前端拿它当 JSON 解析，一个是语法错，一个是数据结构错。**这两个错和我的改动无关**，是验证环境缺了 API 层。

要真正验证，得把 API 补上。我写了一个临时 Node 服务器，静态文件和 Python 那版一样，但对 `/api/fcircle/*` 返回真实的同构 JSON：

```js
if (p.startsWith('/api/fcircle/')) {
  const action = p.replace('/api/fcircle/', '').replace(/\/$/, '') || 'all'
  let body
  if (action === 'all') {
    body = { statistical_data: payload.statistical_data, article_data: payload.article_data }
  } else if (action === 'randompost') {
    const a = payload.article_data[0] || {}
    body = { title: a.title, created: a.created, link: a.link, author: a.author, ... }
  }
  ...
}
```

这里又踩了两个 Windows 路径的坑：`path.join(root, '/fcircle/')` 会因为盘符分隔符不一致被 `startsWith(root)` 判为越界，得用 `path.resolve(root, '.' + p)`；目录路径还得手动补 `index.html`，Python 的 http.server 会自动做这件事，Node 不会。

补完 API 再跑，结果干净：

```json
{
  "title": "朋友圈 | Exia 的博客",
  "rootExists": true,
  "settingClassBtns": 0,
  "settingTextSpans": 0,
  "panelCount": 0,
  "visiblePanels": 0,
  "bodyTextLen": 2440
}
```

页面正常渲染，正文 2440 字，零 `pageerror`，「设置」按钮和管理面板弹窗都不存在。

## 为什么只删按钮，不删组件

管理面板的组件代码还留在那 492KB 里：登录框、配置表格、爬虫状态监控，一行没动。

删它们要顺着 Vue 的组件引用链走：`hx`（登录组件）、`a_`（主面板）、`Rx` `Fx` `Ux` `Yx`（四个标签页）、store 里的十几个 `fetchManage*` action，互相咬合。压缩产物里变量全是单字母，一个误删就可能让整个 App 挂载失败——**为了省下永远不会执行的代码，冒白屏的风险不值**。

没有入口，这些代码就不会被挂载，访客看不到也点不到。留着它们是纯静态的死重量，不是功能问题。

## 收尾

这次改动的本质不是"删一个按钮"，而是**把移植来的前端和自建的后端重新对齐**。官方前端假设后端有登录和配置接口，本站的后端只提供读取——入口留着，就是一个永远打不开的门。

两个可复用的经验：

1. 改压缩产物，先备份、先搜文案、先确认唯一性，改完用逐字节对比锁死改动范围。
2. 验证前端改动时，先确认本地环境有没有把后端那一层也模拟上。404 HTML 被当 JSON 解析产生的报错，很容易被误判成自己改坏了。
