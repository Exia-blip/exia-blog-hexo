---
title: '把 RSS 转成邮件订阅：一个邮件通讯实验方案'
cover: /img/cover-1.jpg
description: '博客缺的不是文章，是回访的渠道。这篇给一套可执行方案：用 Cloudflare Cron Triggers 定时读 atom.xml，去重后经 Resend 发信。不是做过的事，是准备做的实验。'
keywords: RSS, 邮件订阅, Newsletter, Cloudflare Workers, Resend, Cron
categories:
  - 技术
tags:
  - Cloudflare
  - 部署
  - 架构
abbrlink: 9957f6ad
date: 2026-12-06 20:51:02
main_color: '#3b5a5a'
---

先说清楚性质：**这篇是方案，不是复盘。** 站上已有 @@POST_COUNT@@ 篇，读者看完一篇就走，没有回访机制。邮件是唯一不依赖算法、不依赖读者主动记住域名的渠道。

方案的原则：不加数据库、不加服务器、不引入新的计费组件。用现有的 Worker + Cron Triggers + 一个邮件 API。

## 一、为什么不用现成服务

Buttondown、Substack、Mailchimp 都能做，而且免费额度够用。但：

- 它们要托管内容，本站的内容在 `atom.xml` 里，等于两份
- 订阅者数据在第三方，迁移要走导出流程
- 验证域名 SPF/DKIM 那一步无论如何都要做，省不掉

自己接的好处只有一个：**邮件内容是 RSS 的衍生物，不是另一份内容**。发完就完，不用维护两套。

## 二、整体链路

```
Cron Triggers（每天 08:00）
  → Worker 触发
  → fetch https://exia.dpdns.org/atom.xml
  → 解析 XML，取最近 N 篇
  → 与 KV 里的 last_sent 比对，去重
  → 有新增：调 Resend API 批量发信
  → 写回 KV：last_sent / sent_count / last_run
  → 无新增：直接退出，零 API 调用
```

组件清单：

| 组件 | 用途 | 成本 |
|---|---|---|
| Cloudflare Worker | 定时任务 + 发信逻辑 | 免费层 10 万请求/天 |
| Cron Triggers | 每天触发 | 免费 |
| Workers KV | 存 last_sent、订阅者列表 | 免费层 1GB 读 / 1000 次写/天 |
| Resend | 邮件投递 | 免费层 100 封/天 |

服务器：零。数据库：零。

## 三、Worker 代码骨架

```js
// wrangler.toml
// name = "exia-newsletter"
// [triggers]
// crons = ["0 0 * * *"]   // UTC 00:00 = 北京 08:00
// [[kv_namespaces]]
// binding = "NEWSLETTER"
// id = "<KV_NAMESPACE_ID>"
// [vars]
// SITE_FEED = "https://exia.dpdns.org/atom.xml"
// FROM_EMAIL = "newsletter@exia.dpdns.org"

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDigest(env));
  }
};

async function runDigest(env) {
  const res = await fetch(env.SITE_FEED);
  if (!res.ok) throw new Error(`feed ${res.status}`);

  const xml = await res.text();
  const entries = parseAtom(xml);      // 用 fast-xml-parser，别用正则
  const last = await env.NEWSLETTER.get('last_sent');
  const fresh = entries.filter(e => !last || e.link > last);

  if (fresh.length === 0) return;      // 没有新文章，不调用邮件 API

  const subscribers = await env.NEWSLETTER.get('subscribers', 'json') || [];
  if (subscribers.length === 0) return;

  const html = renderDigest(fresh);    // 纯 HTML，不引外部 CSS
  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: env.FROM_EMAIL,
      to: ['subscribers@exia.dpdns.org'],  // 见第五节：BCC 或批量
      subject: `本站更新：${fresh.length} 篇新文章`,
      html
    })
  });

  if (!resp.ok) throw new Error(`resend ${resp.status} ${await resp.text()}`);

  await env.NEWSLETTER.put('last_sent', fresh[0].link);
  await env.NEWSLETTER.put('sent_count',
    String(Number(await env.NEWSLETTER.get('sent_count') || 0) + 1));
}
```

`parseAtom` 和 `renderDigest` 是骨架里唯二要自己写的函数。用 `fast-xml-parser`，不自己写正则——Atom 的 namespace 和实体转义足够把正则搞崩。

## 四、去重策略

用 `last_sent` 存最后发出的文章链接，下次只取链接「更靠后」的。

`atom.xml` 按发布时间倒序，所以「更靠后」= 在数组里出现在 `last_sent` 之前。第一次没有 `last_sent` 时，**只发最近一篇**，不要一口气把 @@POST_COUNT@@ 篇全发出去——那是骚扰，不是通讯。

补发策略：如果某次失败（Resend 返回 5xx），不要写 `last_sent`，下次 Cron 会重试。幂等靠 KV 的单键写入。

## 五、订阅者存放的两个坑

**坑一：KV 不适合放订阅者列表。**

订阅是低频写、每次发信要全量读。KV 免费层一天 1000 次写够用，但 `get('subscribers', 'json')` 每次发信读一次，没问题。真正的问题是**退订**——退订是写操作，一个用户退订就重写整个数组，并发退订会互相覆盖。

解法：退订也走 Worker，用 `KV` 的原子操作不现实。订阅者超过 100 人之前，用 D1（每天 10 万行写）更稳。低于 100 人，KV 够用，但要在退订接口加一个 mutex（Durable Object 或简单的队列）。

**坑二：邮件列表不能放 `to`。**

所有人收到一封能看到其他人的地址，是隐私事故。Resend 支持单次 API 调用带多个 `to`（每人一封独立邮件），但免费层有速率限制。超过 100 人按月发，要分批。

本站现在的规模：**一个订阅者都没有**。这个坑是设计时要避开的，不是正在踩的。

## 六、DNS 与送达率

发信域名要配 SPF/DKIM/DMARC：

| 记录 | 值 |
|---|---|
| SPF | `v=spf1 include:sendgrid.net ~all`（Resend 用 SendGrid 基础设施，以控制台给的值为准） |
| DKIM | Resend 控制台生成 CNAME，照抄 |
| DMARC | `v=DMARC1; p=none; rua=mailto:dmarc@exia.dpdns.org` |

`p=none` 是观察期，不拒收。等送达率稳定再改 `quarantine`。

`FROM_EMAIL` 用子域 `newsletter@exia.dpdns.org`，不要用主域。主域的信誉不能被发信影响。

## 七、验证清单

上线前跑一遍：

- [ ] Cron 手动触发一次：`wrangler trigger --cron`
- [ ] feed 解析：42 篇里取到最近一篇，不是全量
- [ ] 空跑：没有新文章时不调用 Resend（看 API 用量）
- [ ] 失败重试：故意让 Resend 返回 5xx，`last_sent` 不写
- [ ] 退订：链接口径正确，退订后不再收到信
- [ ] 送达：Gmail / QQ 邮箱 / 163 各收一封，看是否进垃圾箱
- [ ] 邮件里的链接全部指向 `exia.dpdns.org`，不带 pages.dev

## 八、为什么这件事值得做

从 [零成本的真实代价](/posts/7810132d/) 那篇的账看，这套东西的钱的成本是零：Worker 免费、KV 免费、Resend 100 封/天免费。

时间成本不是零。写 Worker、配 DNS、调送达率、处理退订，至少半天。

值不值取决于一件事：**邮件能不能让读者回来第二次。** 站上的文章写完就沉在归档里，读者 bookmark 之后不会主动回来看更新。邮件是唯一能把「你订阅的站更新了」主动送到眼前的渠道。

这是一次实验。跑一个月，看打开率。低于 10% 就停——不是渠道不好，是这个站的内容密度撑不起每周一封。

**本方案未实施。** 上面所有代码是骨架，需要 `TARGET` / `KV_NAMESPACE_ID` / `RESEND_API_KEY` 的实际值才能跑。不写成「已上线」，是因为它还没上线。

技术选型参考 [独立 Worker 什么时候才值得建](/posts/c8f2a70d/)；缓存与 KV 额度的账在 [图片迁 R2 的账](/posts/b4e8d26f/)；站的现状见 [体检报告第一号](/posts/e025847f/)。
