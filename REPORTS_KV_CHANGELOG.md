# 评论举报功能 · KV 独立存储变更说明

日期：2026-12-16
涉及提交：`188e883`（举报功能初版）→ `9e1dfdb`（文章级入口 + 撤回）→ `d2b3a31`（管理 key 轮换）→ `fb87047`（KV 绑定落地）

---

## 1. 结论

举报从「写进 Waline 评论队列」改为「写入独立 KV 存储」，提交即入库、不经审核队列，举报人可凭 token 自助撤回。后台页 `/admin/reports/` 输管理 key 查看，已加 `robots.txt` 屏蔽并从 sitemap 剔除。

此前 KV 未绑定时跑降级通道（仍写 Waline `/feedback/`、撤回返回 501）；**本次绑定后降级通道仅作兜底，正常路径全走 KV，撤回已启用**。

---

## 2. 背景

- Waline 前台没有举报接口，服务端才有；初版只能把举报伪装成 `/feedback/` 评论存入后台，混在评论队列里，且无法撤回。
- CI 的 `CLOUDFLARE_API_TOKEN` 权限实测：Pages 项目读 200，但 KV 列表 401、D1 列表 401、R2 列表 403，Pages 项目里也没有现成的 binding 可复用。所以 KV namespace 无法由 CI 自动创建。
- 通过 Cloudflare 控制台（老板 Google 账号快捷登录）手动建 namespace 并绑定，再 push 触发新部署使 binding 进入 Functions 运行时。

---

## 3. 变更清单

### 3.1 基础设施（控制台操作，不进版本库）

| 项 | 值 |
|---|---|
| 账户 ID | `df3b6232a4668484576cb81486c74660` |
| KV namespace | `exia-reports` / `3b9deb51ecb84821887a2fee4518b862` |
| Pages 项目 | `exia-blog` |
| Binding 名 | `REPORTS_KV` |
| 绑定环境 | production + preview 各一条 |
| 生效条件 | 绑定变更后必须重新部署一次 |

### 3.2 应用代码

| 文件 | 作用 |
|---|---|
| `functions/api/reports/[[path]].js` | 三条路由：`POST /api/reports` 提交、`POST /api/reports/withdraw` 撤回、`GET /api/reports/list?key=` 列表。有 KV 写 KV（`mode=kv`，带 id + token），无 KV 降级写 Waline（`mode=waline`，不可撤回）。列表输出剥掉 token。 |
| `source/js/comment-feedback.js` | 文章级「反馈此文」入口 + 每条评论的举报按钮；提交成功后弹窗切换为「编号 + 撤回」区；MutationObserver 兼容 PJAX 重建的评论区，幂等标记防重复注入。 |
| `source/js/reports-admin.js` | 后台页脚本：输 key 拉列表；key 存 `localStorage`（`cf-report-admin-key`），收到 401 时自动清除并提示重新输入。 |
| `source/admin/reports/index.md` | 后台查看页 `/admin/reports/`。 |
| `source/css/custom.css` | 入口按钮、弹窗、成功区、后台页样式，全走 `--anzhiyu-*` 变量，深浅色自动跟随。 |
| `scripts/events/sitemap-prune.js` | prune 阶段加 `PRIVATE_PATH=/^\/admin\//`，后台页不进 sitemap。 |
| `source/robots.txt` | 加 `Disallow: /admin/`。 |
| `tools/setup-reports-kv.mjs` | 一次性建 namespace + 绑定脚本，保留作为换账号/重建入口；注释已记录本次落地状态。 |

### 3.3 管理 key

- 只写死在 Function 一处（前台脚本里同名的变量是未使用的残留，已删除）。
- 已轮换为强随机值，旧 key 立即失效，后台页收到 401 会自动清掉浏览器里缓存的旧 key。
- key 只挡随手访问，不是鉴权系统；不要写进公开文档或提交信息。

---

## 4. 关键设计决策

1. **为什么降级而不是直接报错**：建资源和部署代码是两步，降级让两步之间不出现功能空窗。
2. **撤回凭证用 token 而不是登录态**：举报人可以匿名，撤回只需持有提交时返回的 token；Function 比对 KV 记录里的 token，不匹配返回 403，别人撤不掉。
3. **列表输出剥掉 token**：后台页只需要看内容，不需要拿到别人的撤回凭证。
4. **后台页不写死 key**：key 由站长在页面输入，只存当前浏览器 localStorage，不落地到任何产物。
5. **不复用 CI 部署 token 建 KV**：实测部署 token 没有 KV 权限；换成带 KV 权限的又会丢 Pages 部署权限，两个用途必须物理分开。

---

## 5. 验证记录

| 项 | 结果 |
|---|---|
| Function 逻辑（stub） | 7 项全通：KV 提交 / 列表无 token 泄露 / 错 token 403 / 正确撤回删除 / 错 key 401 / 降级提交 / 降级撤回 501 |
| 前端链路（DOM stub） | 8 项全通：文章入口、评论按钮、弹窗、提交进成功区、撤回按钮、撤回调用、双幂等 |
| 源码与产物闸门 | 八道全绿（内链 / 资产版本 / 总纲数字 / JSON-LD / autolink / 站内死链 / 文章审计 / 首页缓存） |
| CI | `49593256463` Deploy success，`49593489978` Cache Purge success |
| **KV 端到端（线上）** | 提交测试举报返回 `mode=kv` → 拿 id+token 撤回 200 → 后台列表确认记录已清除 → 旧 key 仍 401。测试记录已删，不留脏数据。 |
| 线上冒烟 | `/`、`/admin/reports/`、`/posts/7c2e9a41/`、`/api/reports/list` 全 200 |
| 缓存卫生 | `edge-drift.mjs` 扫描 188 个资源，漂移 0；`/js/reports-admin.js` 裸路径旧字节已清除，线上与本地同为 3319 字节 |

---

## 6. 运维须知

- **换 key**：改 `functions/api/reports/[[path]].js` 顶部的 `ADMIN_KEY` 一处即可，然后 push 触发部署。浏览器里缓存旧 key 的 visited 会在 401 后自动清掉。
- **换 KV namespace**：改控制台 binding 的 `namespace_id`，或修改 `tools/setup-reports-kv.mjs` 里的 `nsTitle` 后重跑（需要有 KV:Edit + Pages:Edit 的 token）；改完必须重新部署。
- **撤回有效期**：token 存在 KV 记录里，只要记录还在就能撤；记录被管理员清掉后返回 404。
- **降级模式识别**：后台列表里 `mode` 显示「Waline 降级」即 binding 没生效，检查控制台绑定 + 是否重新部署。
- **迁移旧降级记录**：降级通道写进 Waline `/feedback/` 的历史举报仍能从后台页读到（列表函数会解析），但不支持自助撤回。

---

## 7. 回滚

1. 控制台删掉 `REPORTS_KV` binding（production + preview），重新部署 → 自动回到 Waline 降级通道，举报仍可用但不可撤回。
2. 若要完全回到初版行为，再 revert `188e883` 之后的提交即可；KV namespace 本身不会自动删除，可留作以后重建用。
