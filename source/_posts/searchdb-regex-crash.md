---
title: '一个 + 让搜索框变空白：searchdb 的第四种崩法'
cover: /img/cover-3.jpg
description: 输入加号、星号或左括号，安知鱼主题的本地搜索结果区会直接空白且零提示。根因不在搜索索引，而在高亮阶段把用户输入原样塞进 new RegExp。这篇拆开整条异常链，顺带修掉替换串吞字符、空输入全库命中、空态 HTML 注入三个连带的坑。
keywords: 站内搜索, searchdb, 正则, RegExp, Hexo, 安知鱼, 高亮
categories:
  - 技术
tags:
  - Hexo
  - 搜索
  - 踩坑
abbrlink: e7a31b0c
date: 2026-12-04 21:30:00
main_color: '#3d5a80'
---

这篇文章是[站内搜索选型](/posts/1d2237c4/)那篇的续集。那篇里我写过一句"输入一个加号就能让搜索结果区直接空白"，当时只是把它当成选型的扣分项列出来，没有展开。今天把它挖到底，结果发现**一个加号背后串着四个独立的坑**，其中一个还是货真价实的 HTML 注入。

## 现象：结果区空白，控制台才看得到异常

打开搜索框，输入 `+`，结果区什么都不剩——不是"找不到"，是彻底的空白，连空态提示都没有。

在 DevTools 里能看到异常：

```
Uncaught Invalid regular expression: /+/: Nothing to repeat
```

奇怪的是输入普通中文关键词一切正常。差别在哪？得从搜索的执行顺序看。

## 异常链：清空发生在抛错之前

安知鱼的本地搜索脚本 `themes/anzhiyu/source/js/search/local-search.js` 里，输入事件的处理流程是这样的：

```js
$input.addEventListener("input", function () {
  const keywords = this.value.trim().toLowerCase().split(/[\s]+/);
  ...
  $resultContent.innerHTML = "";          // ① 先清空结果区
  dataObj.then(data => {
    data.forEach(data => {
      ...
      if (isMatch) {
        keywords.forEach(keyword => {
          const regS = new RegExp(keyword, "gi");   // ② 这里抛错
          ...
        });
      }
    });
    $resultContent.innerHTML = str;        // ③ 永远到不了
  });
});
```

三步的顺序决定了症状：

1. **① 先清空**：每次输入都把结果区抹掉，准备重绘。
2. **② 后抛错**：只有命中了文章才会走进高亮循环，`new RegExp(keyword)` 这时才执行。
3. **③ 永远到不了**：异常在 Promise 回调里抛出，`str` 拼到一半，赋值语句根本没执行。

所以用户看到的是"清空了但没重绘"——空白。**为什么单字符才崩**也解释通了：`+` 在正则里是量词，单独出现语法非法；但如果用户搜的是一个长词，`indexOf` 先在标题或正文里找匹配，找不到就不会进入高亮循环，反而侥幸不崩。我自己测的时候，`+` 命中了 21 篇文章（代码和正则示例里到处都是加号），所以必崩。

修第一行很简单：

```js
const escapeSearchRegExp = string => string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const regS = new RegExp(escapeSearchRegExp(keyword), "gi");
```

但这只是最表面的一层。

## 第二层：`$&` 被替换串吃掉了

就算正则不抛错，`String.replace` 的**第二个参数**还有一套自己的语法。原来的代码是：

```js
matchContent = matchContent.replace(regS, '<span class="search-keyword">' + keyword + "</span>");
```

如果用户搜的是 `$&`，替换串里就会出现 `<span ...>$&</span>`。而 `$&` 在 `replace` 里是"匹配到的子串"的占位符，不是字面量——结果是高亮标签里塞进了原文匹配项，而不是用户输的 `$&`。搜 `$'` 更离谱，会把匹配位置之后的整段文本插进去。

修法是把替换串换成函数，函数返回值**不做任何模式解析**：

```js
const mark = '<span class="search-keyword">' + escapeSearchHTML(keyword) + "</span>";
matchContent = matchContent.replace(regS, () => mark);
dataTitle = dataTitle.replace(regS, () => mark);
```

一个箭头函数，把两类特殊字符的问题一次性隔开。

## 第三层：空输入把每篇文章都判成命中

原代码这一行看着无害：

```js
const keywords = this.value.trim().toLowerCase().split(/[\s]+/);
if (keywords[0] !== "") ...
if (keywords.length <= 0) return;
```

但 `"".split(/\s+/)` 返回的是 `[""]`，不是空数组。所以：

- `keywords.length <= 0` 永远是 `false`，那道防线形同虚设；
- `dataTitle.indexOf("")` 恒等于 `0`，每篇文章都被判成命中；
- `new RegExp("", "gi")` 是合法的，它会在**每个字符的间隙**都插一对高亮标签。

用户只是把输入框里的内容删干净，浏览器就要为全库文章生成几十万个 `<span>`。我的索引才 233KB 尚且能扛，文章上到几百篇就是一次卡死。

加一道真正的早退：

```js
const query = this.value.trim().toLowerCase();
$resultContent.innerHTML = "";
if (!query) {
  $loadingStatus.innerHTML = "";
  return;
}
const keywords = query.split(/[\s]+/);
```

顺手把清空动作挪到早退判断之前——否则清空输入框后，上一次的搜索结果会一直挂在页面上。

## 第四层：空态提示里的 HTML 注入

前三层修完跑验证，8 组关键词里只剩一组没过：输入 `<b>x</b>`。

搜索本身没问题——索引里没有这个字符串，正常走空态。但空态提示是这么拼的：

```js
GLOBAL_CONFIG.localSearch.languages.hits_empty.replace(/\$\{query}/, this.value.trim())
```

`hits_empty` 的模板是 `找不到您查询的内容：${query}`，`replace` 的结果被直接塞进 `innerHTML`。于是用户输入的 `<b>` 变成了真的标签。这次只是加粗，下次换成 `<img src=x onerror=...>` 就是可执行脚本。

本地搜索的输入只有自己能看到，但"只有自己能看到"不是放行注入的理由——分享搜索结果链接、浏览器同步历史、甚至只是复制粘贴时被钓鱼页面诱导输入，都够把这条变成真实入口。

修法和第二层共用一个工具：

```js
const escapeSearchHTML = string =>
  string.replace(/[&<>"']/g, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
```

替换串里的关键词、空态里的 query，都过一遍。

## 验证：8 组关键词，一次跑完

改完不能靠肉眼——这类 bug 的特征就是"普通输入看不出问题"。我用 Puppeteer 打开真实页面，逐组输入并检查四个指标：页面异常、命中数、高亮数、有没有注入标签。

| 输入 | 命中 | 高亮 | pageerror | 说明 |
|---|---:|---:|---|---|
| `超频` | 4 | 7 | 0 | 正常中文，对照组 |
| `+` | 21 | 38 | 0 | 原崩点，现在正常高亮 |
| `*` | 12 | 25 | 0 | 量词字符 |
| `(` | 19 | 34 | 0 | 分组括号，原崩点 |
| `$&` | 8 | 12 | 0 | 替换串占位符 |
| `[` | 14 | 18 | 0 | 字符类起始符 |
| `<b>x</b>` | 0 | 0 | 0 | 空态，标签被转义显示 |
| 三个空格 | 0 | 0 | 0 | 早退，不触碰索引 |

**8/8 通过，零 `pageerror`**。

有个细节值得记：最后一轮验证之前，我第一版只修了正则转义，没修空态注入，`<b>x</b>` 那组就红了。它不是崩在搜索阶段，而是崩在"没搜到"之后的提示渲染——**失败路径往往比成功路径更容易漏测**。

## 为什么不用 try/catch 兜住

一个省事的写法是给 `new RegExp` 套 `try/catch`，捕获后跳过高亮，结果照常显示。我没这么做。

原因很实际：`catch` 会吞掉所有异常，包括将来索引结构变化、关键词规范化改动带来的新错误。搜索结果还能显示，但高亮静默失效，没人会发现问题——这比空白更糟。把输入正确转义，是让非法输入变成**合法的字面量匹配**，语义没变，异常也没了。

## 收尾

四处修改落在同一个文件里，总共不到 20 行：

1. 正则元字符转义 → 解决 `+ * ( [` 崩溃；
2. 函数式替换 → 解决 `$&` 被吞；
3. 空输入早退 → 解决全库误命中与 span 爆炸；
4. 空态 query 转义 → 解决 HTML 注入。

主题升级时这处会被覆盖回去——安知鱼的 `local-search.js` 是从主题 vendor 目录直接来的。真要升级，先把这四个改动点记下来，升级后逐个 diff。

本地搜索的性价比依然成立：零成本、离线可用、233KB 索引。但它需要你真的去试那些"正常用户不会输"的字符，否则崩了都不知道。
