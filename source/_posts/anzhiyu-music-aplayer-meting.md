---
title: 安知鱼音乐馆：APlayer 歌单怎么挂，国内 API 那一跳怎么选
cover: /img/cover-1.jpg
description: "音乐馆导航点进去是有播放器的：首页在放 Cheap Thrills，/music/ 页有完整歌单。但这首歌单是怎么挂上去的、?id= 和 ?server= 从哪来、meting 的 API 为什么不用官方默认，一直没写。这篇把配置链路从头捋一遍。"
keywords: 安知鱼音乐馆, APlayer, Meting, meting_api, 网易云歌单, Hexo 音乐页
categories:
  - 站点
tags:
  - Hexo
  - 安知鱼
  - 前端
abbrlink: 7e13a5d4
date: 2026-12-04 03:00:00
updated: 2026-12-04 03:00:00
main_color: '#425aef'
---

导航里的「音乐馆」不是空栏目：`/music/` 有完整的 APlayer 播放器，首页顶栏也在放歌。但歌单是怎么挂上去的、换歌单要改哪里、为什么国内总转圈，这些从来没写过。这篇补上。

## 一、页面文件只有 6 行

```yaml
# source/music/index.md
---
title: 音乐馆
date: 2026-12-03 02:30:00
type: music
aplayer: true
top_img: false
comments: false
aside: false
---
```

`type: music` 让主题套音乐页模板，`aplayer: true` 触发资源注入。页面本身没有歌单数据——播放器是主题 JS 在浏览器里渲染的。

模板 `themes/anzhiyu/layout/includes/page/music.pug` 只有一个挂载点：

```pug
#anMusic-page
  #anMusicBtnGetSong(title="随机一首，打开异世界的大梦")
  #anMusicRefreshBtn
  #anMusicSwitching
  #anMusic-page-meting
```

真正的歌单塞在 `#anMusic-page-meting` 里。

## 二、默认歌单写死在 utils.js 里

翻主题源码，`getCustomPlayList()` 里有两行常量：

```js
// themes/anzhiyu/source/js/utils.js
const userId = "8152976493";
const userServer = "netease";

if (urlParams.get("id") && urlParams.get("server")) {
  // 用 URL 参数覆盖
} else {
  anMusicPageMeting.innerHTML = `<meting-js id="${userId}" server="${userServer}" type="playlist" ...></meting-js>`;
}
```

所以默认歌单是**网易云 8152976493**，`type="playlist"` 表示整个歌单而不是单曲。首页顶栏那首 Cheap Thrills 就是从这份歌单里出来的。

换歌单不用改代码，直接在 URL 上带参数：

```
/music/?id=<歌单id>&server=<netease|tencent|kugou>
```

`server` 的取值只有这三个，拼错了 Meting 会拿到空列表。注意 `id` 和 `server` **必须同时给**——只给一个，代码会走 else 分支回默认歌单，看起来像「参数没生效」。

我把这两个参数写进了 `source/music/index.md` 的注释里，免得下次自己都忘了。

## 三、坑 1：meting 的 API 不用官方默认

Meting 需要一层 API 把「网易云歌单 id」翻译成真实音频地址。主题默认的 `api.metowise.cn` 之类，国内经常超时；就算能连，返回的音频链接也可能被拦。

站点现在用的是（2027-01-01 起改成同域反代）：

```yaml
# _config.anzhiyu.yml → theme.asset
meting_js: /js/Meting2.min.js
meting_api: /api/meting/?server=:server&type=:type&id=:id&r=:r
```

`api.injahow.cn` 是腾讯云北京节点，国内直连、CORS 全开，音频返回 **302 跳到 126.net 源站**——浏览器拿到的是网易云的音频，不走中间代理。这一跳很关键：如果 API 直接代理音频流，那点流量全压在 API 服务商身上，免费接口迟早挂。

现在浏览器请求的是 `hexnote.cv/api/meting/`，由 `functions/api/meting/[[path]].js` 剥掉前缀转发到 `https://api.injahow.cn/meting/`，302 原样透传（`redirect: 'manual'`），所以上面这一跳没变；变的是浏览器只碰自家域，`connect-src` 可以收成 `'self'`，也不再有跨域预检。`source/json/music.json` 里 150 条 url/cover/lrc 同步换成了 `/api/meting/` 前缀。

上游挂了改反代里的 `UPSTREAM` 即可，不用动前端：

```
https://api.moeyao.cn/meting/?server=:server&type=:type&id=:id
```

换接口时留意 URL 模板的占位符必须保留 `:server` / `:type` / `:id`，Meting 前端靠字符串替换填参。

## 四、坑 2：资源本地化，别让 cdn.cbd.int 卡住首屏

跟 Waline 客户端同样的道理，`Meting2.min.js` 和 `APlayer.min.js` 都放本地：

```
source/js/Meting2.min.js
source/js/APlayer.min.js
source/css/APlayer.min.css
```

`_config.yml` 里有一组配套设置：

```yaml
aplayer:
  meting: true
  asset_inject: false   # 防止 hexo-tag-aplayer 再插一遍 CDN 资源
```

`asset_inject: false` 这条不能漏——否则主题本地注入一套、hexo-tag-aplayer 又从 CDN 插一套，两套 APlayer 样式会打架。

主题的 `aplayerInject.per_page: true` 表示每页都注入播放器资源。首页顶栏那个迷你播放器要用到，所以不能只在 `/music/` 加载。

## 五、坑 3：客户端分页和错误兜底

音乐页有三个额外的交互按钮，都由 `addEventListenerMusic()` 绑定：

| 按钮 | 行为 |
|---|---|
| `#anMusicBtnGetSong` | 随机一首，打开异世界的大梦 |
| `#anMusicRefreshBtn` | 立即刷新最新歌单 |
| `#anMusicSwitching` | 切换歌单 |

播放器初始化时会把音量设成 0.8，并监听 `loadeddata` 换背景图：

```js
metingAplayer.volume(0.8, true);
metingAplayer.on("loadeddata", function () {
  anzhiyu.changeMusicBg();
});
```

背景图是通过抓当前歌曲封面实现的，所以 API 返回的音频元数据里必须有封面字段。音频 302 跳到 126.net 之后元数据丢失，背景就不换——这是判断 API 是否健康的一个信号。

## 六、和追番页的共同思路

音乐馆和追番页在架构上是同一类问题：**数据来自第三方，但页面必须是静态的**。

- 音乐：歌单 id 固定，浏览器请求 Meting API 拿音频链接；
- 追番：数据每周抓一次存进仓库，浏览器零请求。

两者的取舍不同——音乐列表必须实时（歌单会更新），追番进度不需要秒级新鲜。但都遵循一条：**不要让博客的正文渲染依赖第三方接口的响应时间**。

## 结论

音乐馆这套配置其实只有四步：

1. `source/music/index.md` 给 `type: music` + `aplayer: true`；
2. 默认歌单改 `utils.js` 的 `userId`，或用 `/music/?id=&server=` 覆盖；
3. `meting_api` 换成国内可用的中转，音频 302 到源站；
4. 客户端资源本地化，关掉插件的重复注入。

配好后首页顶栏和音乐馆页共用一份歌单，点随机按钮能切歌，换背景靠 `loadeddata` 事件。这套现在跑得很稳，唯一的不确定性还是第三方 API——所以配置注释里留了备用地址。
