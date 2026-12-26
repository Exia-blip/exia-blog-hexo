# 旧内容处置规则

> 适用仓库：`Exia-blip/exia-blog-hexo`｜首次成文：2026-12-27｜触发事件：README 全量重写（`0464fdd`）后的旧版清理与下游同步。
> 本文只写「旧版本、旧内容怎么处理」的执行规则；各层文档的分工见 [README.md](README.md)，文章结论翻案见 `source/_data/revisions.yml`，边缘缓存清理见 [CACHE_PURGE_TOKEN.md](CACHE_PURGE_TOKEN.md)。

---

## 1. 唯一判据

处理任何旧内容前只问一句：**如果照着这段旧内容执行，会不会把事情做错？**

| 回答 | 处置 | 例子 |
| --- | --- | --- |
| 会 | **留对账，不留旧步骤** | 旧域 `exia-blog.pages.dev`、评论/统计「未接」、`cover-23..31`、7 道闸门 |
| 不会，但还有用 | **迁移到对应落点** | 部署方式约束、功能开关取舍、`ai: local` 用法 |
| 两头都不占 | **直接删，不迁移不记档** | 重复的「已知取舍」、模板占位提示 |

「会做错」的判定范围包括：指向已 410 的资源、引用已失效的服务、跳过现行闸门、按旧部署方式操作导致双通道互覆盖。

---

## 2. 按对象分流的处置矩阵

| 对象 | 处置动作 | 取证 / 留痕 | 本站实例 |
| --- | --- | --- | --- |
| 仓库入口文档（README） | 整份覆盖，**不另存旧文件副本** | git 历史 + CHANGELOG「背景」对账表 | `0464fdd` 删 180 行，旧版见 `git show 0464fdd^:README.md` |
| 文档里作废的说法 | 删除正文，在 CHANGELOG 记「旧版写 X / 实际是 Y」 | CHANGELOG 按日期归档 | 域名、封面编号、闸门数六处冲突 |
| 文档里仍有效的旧段落 | 迁到配置注释或专项文档，不塞回 README | 目标文件注释写明来源 | `Direct Upload 与 Git 集成不能原地互改` 留在 README 一句约束 |
| 其他文档里的旧版引用 | **逐条同步**，把下游手册对齐现行脚本 | CHANGELOG 补「下游同步」 | `DEPLOY.md` 6 行（21/78/81/91/145/146） |
| 文章里的旧结论 | **不删文、不改 URL**；就地改正文 + `updated:`，并在 `revisions.yml` 记翻案 | 五类错误 + 真实 commit | `revisions.yml` 现有条目 |
| 文章 URL / 旧域名 | 301 到规范地址，不动已发布文章的 abbrlink | `functions/_middleware.js` `LEGACY_HOSTS` | `exia-blog.pages.dev` / `exia.dpdns.org` / `www.hexnote.cv` → `https://hexnote.cv` |
| 下架 / 删除的文章 | `UNPUBLISHED_PATHS` 判 404 + `no-store` | middleware 集合 | Direct Upload 不删旧 asset，purge 清不掉 Pages asset 层 |
| 删掉的图片 / 封面 | `GONE_COVER` 判 410 + 清边缘缓存 | **先部署 middleware，再 purge** | `cover-23..31` 54/54 URL 410；`/js/pug.js` 410 |
| 换内容的静态资源 | 换新文件名 + `?v=<hash>`，不动裸路径 | `asset-version.js` + `_headers` | `/img/*`、`/css/*`、`/js/*` 一年 immutable |

---

## 3. 明文禁止的三种做法

1. **不留 `README-old.md` / `docs/README-<日期>.md`**。两份真相来源会把校对成本转嫁给每个读者；git 已经是只读存档，CHANGELOG 负责补「为什么作废」。
2. **不打无意义版本 tag**。个人博客仓库没有对外 API 与兼容承诺，用「日期 + commit」标识即可（见 README「版本更新说明」）。
3. **不把旧说法留在操作手册里当「历史参考」**。`DEPLOY.md` 这类「照它做」的文档，任何一行旧说法都可能被当成现行步骤执行。

---

## 4. 下游同步 SOP

重写入口文档之后，**必须再扫一遍引用它的下游文档**，否则旧内容只是从入口挪到了更权威的位置。

```bash
# 1. 从被删掉的旧内容里抽特征词（不要凭印象想）
#    本次抽的是：cover-23 / cover-31 / 23..31 / 7 道 / 七道 / 不蒜子 / 未接

# 2. 扫全库 Markdown，找出所有命中
grep -nE 'cover-23|cover-31|23\.\.31|7 道|七道|不蒜子|未接' *.md

# 3. 逐条判定：有意保留的对账引用 vs 需要同步的残留
#    本次：CHANGELOG.md:19 为有意保留；DEPLOY.md 6 行为待同步残留

# 4. 同步后复扫，除对账引用外应 0 命中
```

同步顺序固定：

1. **先改下游手册**（对照现行源码与配置：`deploy.yml`、`scripts/filters/category-cover.js`、`functions/_middleware.js`）。
2. **再复扫全库**，确认除 CHANGELOG 对账段外 0 命中。
3. **最后在 CHANGELOG 补一条「下游同步」**，写清改了哪些行与对应 commit。

**边缘资源顺序单独约束**：涉及旧资源消失时，先部署 middleware 拦截，再 purge 边缘缓存；顺序反了会把 purge 前的旧副本重新锁进一年 immutable 缓存。

---

## 5. 查旧版与取证

```bash
# 看旧版全文（只读，不建副本）
git show <新版本提交>^:README.md

# 看改动量，填进 CHANGELOG 的 Verification
git show --stat --oneline <新版本提交>

# 查某个说法在哪个 commit 被推翻
git log -S '<旧说法关键词>' --oneline -- README.md DEPLOY.md
```

CHANGELOG 里记录 commit 号即可，不复制旧版全文；`revisions.yml` 每条必须带真实 SHA 和可核对的原文句子。

---

## 6. 本次执行记录

| 日期 | commit | 动作 |
| --- | --- | --- |
| 2026-12-26 | `0464fdd` | README 全量重写（103 增 / 180 删），旧版按三类分流 |
| 2026-12-26 | `4ae2580` | 新增 `CHANGELOG.md`，按「背景 / Changed / Added / Removed / Verification」留对账 |
| 2026-12-26 | `5ede6b0` | README 增加「版本更新说明」入口 |
| 2026-12-27 | `d78314a` | 文章《README 重写之后，被删掉的 180 行去哪了》记录现场与方法 |
| 2026-12-27 | `6a8e07b` | `DEPLOY.md` 6 行下游同步；本规则文档成文 |
