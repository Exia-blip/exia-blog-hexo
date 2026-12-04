---
title: '图片迁 R2 的账：几 MB 的图值不值得动，什么量级才该动'
cover: /img/cover-3.jpg
description: 'R2 出站免费，看起来是把图片挪出去的最佳理由。但真算一遍：图片总共不到 4MB、占产物四分之一，迁走省不下带宽也省不下构建。这篇把 R2 的免费额度、迁移要动的八个地方、三个隐藏的坑，以及「什么量级才该迁」的阈值一起算清，结论是现在不迁。'
keywords: Cloudflare R2, 图床, 对象存储, 静态站图片, hexo-offline, 预缓存, 自定义域, 出站流量
categories:
  - 技术
tags:
  - Cloudflare
  - 部署
  - 性能
abbrlink: b4e8d26f
date: 2026-12-05 00:55:00
updated: 2026-12-05 00:55:00
main_color: '#2f6b78'
---

站点刚搭起来的时候立过一条 flag：图片早晚要挪到 R2。理由听起来很硬——Pages 的仓库体积有限制、构建次数有限制、图片和代码混在一起不干净。

flag 挂了很久没动。这次认真算了一遍账，结论是**不迁**，并把触发条件写下来。省得下次又从头想一遍。

## 一、先把家底量清楚

不量化就没法判断。实际数字：

| 项 | 值 |
|---|---|
| `public/` 总产物体积 | @@SITE_SIZE_MB@@MB |
| `public/` 文件数 | @@SITE_FILES@@ |
| `public/img/` 体积 | @@IMG_SIZE_MB@@MB |
| `public/img/` 文件数 | @@IMG_FILES@@ |
| 图片占总体积 | @@IMG_SHARE_PCT@@% |
| 源文件 `source/img/` 体积 | @@IMG_SRC_SIZE_MB@@MB / @@IMG_SRC_FILES@@ 个 |
| 最大的单个文件 | `@@MAX_IMG_NAME@@` @@MAX_IMG_KB@@KB |
| 中位数 | 40KB 上下（手点一遍目录就能看出量级） |

看这个分布就知道问题在哪：**没有一张图超过 @@MAX_IMG_KB@@KB，中位数在 40KB 上下**。剩下四分之三的体积是 `index.css`（485KB）、主题 JS、字体和 HTML。

也就是说，把图片全迁走，产物从 @@SITE_SIZE_MB@@MB 降到 @@IMG_FREE_MB@@MB，降幅 @@IMG_SHARE_PCT@@%。而 Pages 对单个项目的大小限制是 25000 个文件、单文件 25MB —— 现在 @@SITE_FILES@@ 个文件，用掉不到 1%。

## 二、R2 的账：免费额度确实大方，但解决的不是我的问题

先把额度列清楚，这是唯一值得称道的部分。

| 项 | 免费额度 | 超出单价 |
|---|---|---|
| 存储 | 10GB / 月 | $0.015 / GB·月 |
| Class A（写、列举） | 100 万次 / 月 | $4.50 / 百万 |
| Class B（读） | 1000 万次 / 月 | $0.36 / 百万 |
| **出站流量** | **不计费** | **$0** |

出站免费是 R2 对着 S3 打的牌：S3 存这点图一年不到一分钱，但每个月被拉 100GB 就是 9 美元。对图片站来说这是决定性差异。

但我的图不是被大量外部引用的。它们只出现在自己的页面上，而页面本身就托管在 Pages —— **Pages 的带宽也是不计费的**。同一个页面里的图片，走 Pages 还是走 R2，带宽成本都是 0。

所以 R2 省下的不是钱。那它能省什么？

- **省构建产物体积**：@@SITE_SIZE_MB@@MB → @@IMG_FREE_MB@@MB。部署上传会快一点，但当前上传本来就是十几秒的量级。
- **省仓库体积**：@@IMG_SRC_SIZE_MB@@MB。`git clone` 快那么一点。
- **给构建次数让路**：Pages 免费层 500 次/月。换图要重新构建、重新部署，而图片放 R2 可以单独换。这一条有实际价值——但本站一个月部署不到 30 次。
- **图片处理能力**：R2 + Workers 可以做缩放、格式转换、签名 URL。这一条是真需求，但要有访问量才值得。

结论已经有点明显了：**这是个「做得到但没必要」的迁移**。

## 三、迁移要动的八个地方

真正让我放弃的不是收益小，是改动面太宽。图片路径在这个仓库里散在八个地方，漏一个就是线上裂图。

### 3.1 front-matter 的 `cover`

40 篇正文，每篇一行 `cover: /img/cover-2.jpg`。批量替换脚本能处理，但要排除掉已经被引用的外部 URL。

### 3.2 正文里的 Markdown 图片

格式有三种混着用：`![](/img/x.png)`、`<img src="/img/x.png">`、以及带 `{: width="500"}` 的。正则要么写得足够宽，要么逐篇人工看。

### 3.3 四个 `_data/*.yml`

`equipment.yml` 25 件装备的图、`album.yml` 每条相册 1~4 张、`about.yml` 的技能图标、`essay.yml` 里偶尔嵌的图。这些不是 Markdown，替换后 YAML 缩进和引号都要重新核对。

### 3.4 主题配置覆盖层

`_config.anzhiyu.yml` 里的 `banner`、`avatar`、`error_img`、`flink` 默认封面、`footer` 徽标路径，加起来十几处。而且**主题默认值里还有一批死字段指向 `source/img/`**（`friend_404.gif` 这种），删了源文件靠覆盖层兜着。

### 3.5 `source/css/custom.css` 里的 `url()`

自定义样式里有几处背景图直接用相对路径引用 `/img/`。改成绝对 URL 没问题，但**这些 URL 不再随站点部署更新**——同源时换图能靠重新部署覆盖，跨域后缓存规则是 R2 那边的。

### 3.6 `_headers` 的 `/img/*` 规则失效

现在这条规则管着图片的缓存头：

```text
/img/*
  Cache-Control: public, max-age=604800
```

图片搬到 `img.exia.dpdns.org` 之后，`_headers` 完全管不到了。缓存策略要挪到 Zone 的 Cache Rules（免费版 10 条够用），或者干脆不要自定义域、用 R2 的公开 r2.dev 域名 —— 但 r2.dev 是**限速的、官方明说不适合生产**。

### 3.7 Service Worker 预缓存清单

这条最阴。`hexo-offline` 会把 `public/` 下的静态资源写进 SW 的预缓存列表，图片在里面。图片换域名后：

- 如果 SW 仍然缓存它们，`cache.addAll` 会因为跨域（即使是 CORS 通过）在某些浏览器上报错，整批预缓存失败；
- 如果把它们排除，那 SW 的离线能力就少了一块，且清单生成逻辑要改。

`hexo-offline` 的 `ignore` 配置支持 glob，能用，但要顺手确认 `ignoreURLParametersMatching` 里的 `?v=` 规则没被破坏 —— 这两件事在同一个配置对象里。

### 3.8 相册页的画墙

`fjGallery` 计算布局要读图片的真实尺寸。跨域图片在 `naturalWidth` 上没问题，但如果加了 `crossorigin` 又没配 CORS 头，图片会加载失败、整面墙塌成一列。R2 的公开桶默认带 `Access-Control-Allow-Origin: *`，只要不用签名 URL 就没事 —— 但这属于「一不小心就踩」的类型。

## 四、还有一件更麻烦的事：缓存键

同源图片现在是这个规则：**换图必须换文件名**，因为 `/img/*` 有 7 天缓存（`/css/*`、`/js/*` 是一年 immutable）。

迁到 R2 之后这条不会变好，只会更硬：

- R2 对象 key 就是 URL，覆盖同名 key 后 CDN 边缘不会立刻失效；
- 想立刻生效要调 Purge API —— 而当前 wrangler 的 OAuth 令牌**没有 Purge 权限**，只能去控制台点；
- 所以还是得换名。换名意味着引用它的每一个地方都要同步改 —— 回到第三节的八个位置。

一句话：**R2 不解决缓存语义，只把「换文件名」这件事变得更强制**。

## 五、如果真要迁，脚本长这样

写在这里备查。真要做的时候不用重新设计。

```js
// tools/migrate-img-to-r2.mjs
// 用法：node tools/migrate-img-to-r2.mjs --dry
import { readdir, stat, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const SRC = 'source/img';
const BUCKET = 'exia-blog-img';
const PUBLIC_BASE = 'https://img.exia.dpdns.org';
const DRY = process.argv.includes('--dry');

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = await walk(SRC);
let total = 0;

for (const f of files) {
  const buf = await readFile(f);
  const rel = path.relative(SRC, f).split(path.sep).join('/');
  // 内容哈希做 key：同内容同 key，天然幂等；换图就换 key，不用管 CDN 缓存
  const key = `img/${createHash('sha256').update(buf).digest('hex').slice(0, 8)}/${rel}`;
  total += buf.length;

  if (DRY) {
    console.log(`${(buf.length / 1024).toFixed(0)}KB  ${f}  ->  ${key}`);
    continue;
  }

  // 逐条调用 wrangler，避免引入 AWS SDK 依赖
  const { execFileSync } = await import('node:child_process');
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `${BUCKET}/${key}`,
    '--file', f, '--content-type', guessType(f)], { stdio: 'inherit' });
}

console.log(`\n共 ${files.length} 个文件 / ${(total / 1024 / 1024).toFixed(2)}MB`);
console.log(`公网前缀：${PUBLIC_BASE}`);

function guessType(f) {
  const ext = path.extname(f).toLowerCase();
  return { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
           '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif' }[ext]
    || 'application/octet-stream';
}
```

`--dry` 先跑一遍看清单和总量，再真跑。key 里带内容哈希的好处是**迁移本身幂等**：同一张图重复上传不会产生新对象，改名也不会让旧对象变脏（要清理另说）。

上传完之后还要做一轮引用替换，这才是体力活：把所有 `/img/xxx` 换成 `${PUBLIC_BASE}/${key}`。写个脚本没问题，问题是**换完之后没人能一眼验证有没有漏**。可行的验证方式是构建后扫 `public/`，把所有 `<img src>` 和 `url()` 抓出来，检查每一个都返回 200。

## 六、阈值：什么量级才该迁

定几条硬线，撞上就不犹豫。

| 触发条件 | 当前值 | 阈值 | 是否触发 |
|---|---|---|---|
| 图片总体积 | @@IMG_SIZE_MB@@MB | > 500MB | 否 |
| 单文件最大 | @@MAX_IMG_KB@@KB | > 3MB（Pages 单文件限制 25MB） | 否 |
| 产物文件数 | @@SITE_FILES@@ | > 5000（Pages 上限 25000） | 否 |
| 月部署次数 | < 30 | > 300（免费层 500） | 否 |
| 需要图片处理（缩放/转格式/水印） | 无 | 有 | 否 |
| 图片被外部站点热链 | 无 | 有 | 否 |
| 单张图需要独立更新而不重发站点 | 无 | 有 | 否 |

七条全部为否。所以现在迁，收益只存在于「架构更干净」这种自我感动里。

真正的分界线是**第五、六、七条**。一旦开始有大量实拍照片（相册会一直长大）、或者图片被别处引用、或者需要按尺寸出多版本，那就是必须迁 —— 因为那时候 Pages 的「重新部署才能换图」会变成日常阻塞。

## 七、所以现在的做法

维持现状，但把两件事先做对：

1. **图片全部走 `/img/`，路径不带 hash，靠「换内容必须换文件名」**。这条已经在做，页脚徽标、相册照片都遵守。
2. **给未来的迁移留好接口**：所有图片引用只写 `/img/...` 这一种形式，不写 `https://exia.dpdns.org/img/...` 的绝对地址。哪天换域名，只要替换前缀，不用逐篇判断。

第二条看着无关紧要，其实决定了未来半小时能不能迁完。现在 @@IMG_SRC_FILES@@ 个文件全是相对根路径，一个 `sed` 就能全换。如果当初混着写了绝对 URL，那就得先做一遍归一化。

flag 算是补上了：**结论是不迁，条件是列好的**。

## 小结

R2 是个好东西，出站免费是真正的优势。但「能省带宽」这条对 Pages 用户不成立——Pages 本来就不收带宽费。

真正值得为 R2 迁移的理由只有三个：体积大到影响构建、需要动态图片处理、需要图片独立于站点生命周期更新。三个都不沾的时候，多一层跨域、多一套缓存规则、多一个需要维护的域名，换来的只是仓库瘦 @@IMG_SRC_SIZE_MB@@MB。

这笔账不划算。
