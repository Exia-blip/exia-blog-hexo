---
title: '同一函数里 comment 慢九倍：探针顺序制造的假结论'
cover: /img/cover-32.jpg
description: '16 天 197 行探针数据里，comment 有 78% 超过 2 秒、中位 5.4 秒，article 一次都没超、中位 578ms。查到最后发现两者根本是同一个 Vercel 函数——慢的那个只是每轮被排在第一个，替整轮扛了冷启动。'
keywords: Waline, Vercel, 冷启动, 探针, TTFB, Keep Alive, 测量偏差
categories:
  - 技术
tags:
  - Cloudflare
  - diagnosis
  - monitoring
abbrlink: af9c8933
date: 2026-12-25 23:15:00
main_color: '#2b3f5e'
---

探针跑了两周，数据摆出来像一个很明确的故障：`/api/comment` 慢得离谱，`/api/article` 快得稳定，同一个 Waline 服务，两个端点差了九倍。连 Keep Alive 都在每两小时 ping comment，还是挡不住。

查完服务端配置，结论反过来：**两个端点共用同一个 Vercel 函数，性能没有差异。慢九倍是探针自己的顺序造出来的。**

## 一、现象

`probe` 分支 `waline/2026-12.jsonl`，2026-12-09 至 12-25 共 197 行、60 条有效 `comment` / `article` / `site` 对照（TTFB，毫秒）：

| 目标 | 最小 | 中位 | P90 | 最大 | >2000ms | >5000ms |
|---|---|---|---|---|---|---|
| `comment` | 558 | **5396** | 6230 | 12171 | **47 / 60（78%）** | 37 / 60 |
| `article` | 487 | **578** | 669 | 742 | 0 / 60 | 0 / 60 |
| `site` | 106 | 269 | 578 | 693 | 0 / 60 | 0 / 60 |

`comment` 的最快值 558ms 和 `article` 的最慢值 742ms 有重叠，但整体分布完全错开。按空闲间隔看更清楚：

| 距上次 comment 的间隔 `gap_s` | 样本数 | TTFB 中位 | 最小 / 最大 |
|---|---|---|---|
| < 10 分钟 | 4 | **711ms** | 558 / 719 |
| 10–30 分钟 | 2 | 1259ms | 793 / 1259 |
| 30–60 分钟 | 3 | 1480ms | 699 / 4882 |
| 1–2 小时 | 2 | 5530ms | 5276 / 5530 |
| 2–4 小时 | 6 | 5492ms | 5204 / 6103 |
| > 4 小时 | 42 | 5350ms | 708 / 12171 |

半小时内是热的，一过 1 小时就跳到 5.3 秒档。典型的 Vercel 函数空闲回收 + 冷启动曲线。

## 二、第一反应错在哪

看到这个分布，最顺的推断是「`/api/comment` 查 Neon 计数，比 `/api/article` 重」或者「两个 API 是两个独立 serverless function，各自冷启动」。

查 `exia-waline` 的 `vercel.json`，两条都站不住：

```json
"builds": [{ "src": "index.cjs", "use": "@vercel/node" }],
"rewrites": [{ "source": "/((?!robots\\.txt$).*)", "destination": "index.cjs" }]
```

整个服务只有一个 `@vercel/node` 函数（`index.cjs` 里包了一层 `@waline/vercel`），除 `robots.txt` 外所有路径都 rewrite 到它。不存在「comment 函数冷、article 函数热」这回事。

## 三、真因：每轮第一个请求替全轮背锅

看 `tools/probe-waline.mjs` 的采集方式：

```js
const TARGETS = [ /* comment, article, site */ ];
const records = TARGETS.map((t) => probe(t, prev.get(t.name)));
```

`probe()` 里是同步的 `execFileSync('curl', ...)`，三个目标严格串行。56 组完整轮次里，**56/56 的到达顺序都是 `comment → article → site`**，`comment` 永远第一个打过去，`article` 永远跟在它后面约 0.5 秒。

于是每轮发生的是：

1. `comment` 撞上已回收的实例，付 5 秒冷启动；
2. 同一个函数实例此时已经热了，`article` 在半秒后进来，只付 578ms；
3. `site` 打的是 Cloudflare 边缘上的静态首页，跟这个函数无关。

三组交叉验证把假说钉死：

| 判据 | 实测 |
|---|---|
| 同轮 `comment > 2s` 且 `article < 2s` | **46 / 56 轮** |
| 同轮两者都 > 2s | **0 / 56 轮** |
| 同轮 `comment / article` TTFB 中位比 | **9.03 倍** |
| 短间隔（<30min）comment 自身 TTFB 中位 | 711–1259ms（和 article 一样热） |

也就是说，把 `comment` 和 `article` 的位置对调，慢九倍的就会变成 `article`。**这不是端点差异，是测量位置差异。**

## 四、Keep Alive 为什么没保住

[Waline 同域反代那篇](/posts/2d41b8e6/) 里那条链路配的是 `keepalive.yml`：名义上 UTC 0–15 点每 2 小时一次、每天 8 次，ping 的正是 `/api/comment?path=/&type=count`。

查最近 14 次实际运行：平均间隔 **8.3 小时**，范围 6.8–11.6 小时，约 2.9 次/天——GitHub 对高频 `schedule` 的丢弃依旧明显，2 小时粒度并没有真的跑满。8.3 小时远超函数保留窗口，所以下一次 ping 几乎必然是冷启动。

这里也有个容易搞错的地方：保活失败**不是因为打错了端点**。它打的端点没错，只是到达频率落在了冷启动区间里。[探针来源归因](/posts/9db9bf9e/) 记录过同一类问题——名义配置和实际到达率必须分开算，否则「我有保活」会冒充「服务是热的」。

## 五、用户侧到底慢不慢

探针打的是直连 `https://exia-waline.vercel.app`。这个域名在境内 DNS 被污染，浏览器不能直连，所以 [上线时改成了同域反代](/posts/2d41b8e6/)：`/api/waline/*` → Vercel，Cloudflare 出口在境外。

冷启动会不会顺着反代传到用户侧？实测同域接口各三次：

| 请求 | TTFB |
|---|---|
| `/api/waline/api/comment?path=/&type=count` 第 1 次（冷） | **1.615s** |
| 同接口第 2 / 3 次（热） | 0.604s / 0.638s |
| `/api/waline/api/article?path=/posts/1b2c3d4e/&type=time` 三次 | 0.575s / 0.626s / 0.624s |

会传过来，但被三层削掉了一截：反代侧 8 秒超时上限保证不会永久转圈；CDN 缓存规则对该路径 `no-store` 保证计数不脏；同域省掉跨域预检。实际用户体验到的是「偶尔一次一两秒」，不是探针里那个 5–12 秒的裸 Vercel 数字。

## 六、怎么改才不会骗自己

这次的教训和 [把猜测变回实验](/posts/21b04079/)、[闸门只查自己关心的维度](/posts/2cf25e7a/) 是同一条：**观测工具本身会制造结论**。

要比较多个端点的真实耗时，顺序不能固定：

1. **随机化目标顺序**，让冷启动均摊到各端点，再比中位数；
2. 或者**每个端点独立起一轮**，每轮之间等够长让它回到冷态，直接比较冷启动耗时；
3. 报告里永远带上 `gap_s` 和同轮顺序——只看 `ttfb_ms` 中位数，会把「轮次里排第几个」误读成「哪个接口慢」。

写回探针脚本之前，这三条先记在这。[连 http:// 都报解析失败](/posts/8baca536/) 那篇给的判据是「先看有没有不可能失败的条目」；这篇补一句：**先看有没有不可能被排序影响的位置**。
