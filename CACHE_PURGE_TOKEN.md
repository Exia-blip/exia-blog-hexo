# Cache Purge 凭据轮转与 CI 流程说明

> 日期：2026-12-23｜对应提交：`7c2c46c`（注释同步）+ 本文档提交｜影响文件：`.github/workflows/cache-purge.yml`、`tools/cf-cache.mjs`、`tools/purge-targets.txt`

---

## 1. 为什么轮转

换域 `exia.dpdns.org` → `hexnote.cv` 之后，旧的 zone 级 `CF_PURGE_TOKEN` 没跟着换：

- 旧 token 的 zone 策略绑的是旧域；`cache-purge.yml` 的启用注释也还写着「范围限 exia.dpdns.org」。
- 结果 `Cache Purge` 连续失败（#113 起一路红）。`Deploy` 本身是绿的，所以站点访问正常，问题只在「边缘裸路径旧副本没人清」。
- 边缘滞留 5~7 个裸路径旧副本，Age 约 6 天：例如裸路径 `/css/custom.css` 还是 31378B，最新产物是 39009B。页面实际引用的是带 `?v=<hash>` 的 URL，已与本地一致，所以这不是显示故障，但自动 purge 不修的话每次部署都会红。

## 2. 这次改了什么

| 位置 | 改动 | 状态 |
|---|---|---|
| CF 用户 API 令牌 | 新建/轮转 `CF_PURGE_TOKEN-hexnote`（值尾号 `09a9`），权限：Zone → Cache Purge → Purge + Zone → Zone → Read，策略限 `hexnote.cv`（zone id `052d4f90d9092caa5e2b3a5c324ef59d`），无过期时间 | 已生效 |
| CF 用户 API 令牌 | 删除旧 `CF_PURGE_TOKEN`（尾号 `22a0`），令牌数 8 → 7 | 已删除 |
| GitHub Secret | 仓库 `CF_PURGE_TOKEN` 换成新值（第一次 2FA 后实际没保存，页签显示仍为 2 weeks ago；在 CF 轮转出新值后重新提交，显示 `Secret updated.`） | 已更新 |
| 边缘缓存 | 用新 token 跑 `node tools/edge-drift.mjs --purge` 清 7 个漂移 URL；复验 248/248 一致、0 漂移 | 已清零 |
| `.github/workflows/cache-purge.yml:18` | 启用说明「范围限 exia.dpdns.org」→「范围限 hexnote.cv」（`7c2c46c`） | 已推送 |
| `tools/purge-targets.txt:1` | 头注释「（zone: dpdns.org）」→「（zone: hexnote.cv）」 | 本次修正 |
| `tools/cf-cache.mjs:3` | 文件头「本机手动跑，不进 CI」→「本机手动跑；CI 的 cache-purge.yml 调 check / purge」 | 本次修正 |
| `.github/workflows/probe.yml:72` | `SITE: https://exia.dpdns.org` → `https://hexnote.cv`（`534a7bb`，前一次体检时修） | 已推送 |

验证运行记录：

| 运行 | 结果 | 说明 |
|---|---|---|
| Cache Purge #114 | failure | 旧 Secret 已失效（#113 之后最后一次红） |
| Cache Purge #115 | **success** | head `7c2c46c`，由 Deploy #244 成功后 `workflow_run` 自动触发 |
| Home Cache Guard #36 | success | 每小时整点任务，共用同一枚 `CF_PURGE_TOKEN` |

## 3. purge 的 CI 流程

### 触发源

1. **自动**：push 到 `main` → `deploy.yml`（Deploy to Cloudflare Pages）跑完且 `conclusion == 'success'` → `workflow_run` 触发 `cache-purge.yml`。
2. **手动**：Actions → Cache Purge → Run workflow，可填 `urls` 输入（每行一个）；留空则用 `tools/purge-targets.txt`。

`concurrency.group = cache-purge`、`cancel-in-progress: false`：同一时刻只跑一条，不取消在跑的。

### 步骤（按 `cache-purge.yml` 行号）

| 步骤 | 条件 | 做什么 |
|---|---|---|
| 触发条件 | job 级 `if` | 手动触发直接跑；自动触发只在 Deploy 成功时跑（Deploy 失败不 purge） |
| Checkout + Setup Node | 总是 | `.node-version`（22） |
| Detect purge token | 总是 | 读 `secrets.CF_PURGE_TOKEN` 判空，写 `steps.tok.outputs.present`（secrets 不能直接进 `if` 当布尔） |
| Skip notice | `present != 'true'` | 写 `::notice` 并跳过后续，**不变红** |
| Check token scope | `present == 'true'` | `node tools/cf-cache.mjs check`；失败把 CF 原始错误写 `::error` annotation 并 `exit`（日志要仓库权限，annotation 走 check-runs API 未认证也能读） |
| Purge | `present == 'true'` | 传 `CF_API_TOKEN`、`CF_PURGE_URLS`（`inputs.urls`）；输入为空时把 `tools/purge-targets.txt` 读进 `CF_DEFAULT_URLS`；`node tools/cf-cache.mjs purge`（内部 30 个/批 POST `purge_cache`，来源行由脚本打印） |
| Verify home freshness | `present == 'true'` | `node tools/guard-home-cache.mjs`：边缘首页 vs 源站首页的文章链接集合 diff；陈旧则自愈再清一次，仍不对 `exit 1` 让 workflow 变红 |

### 关键设计

- **必须先部署再清**：purge 挂在 Deploy 之后而不是塞进 Deploy，顺序反了会把部署前的旧内容重新拉回边缘锁一年。
- **两枚 token 物理分开**：部署用 `CLOUDFLARE_API_TOKEN` 只有 `帐户.Cloudflare Pages` 权限，没有 zone 权限；purge 用独立的 `CF_PURGE_TOKEN`（仅 zone 读 + 清缓存）。合并要么扩权要么失效。
- **同一枚 purge token 还被 `home-cache-guard.yml` 使用**：每小时整点 `0 * * * *` 跑一次首页守卫；退出码 2（陈旧但没 token）降级为 `::warning` 不红，退出码 1（有 token 清了仍陈旧）才红。
- **脚本兜底**：`CF_PURGE_URLS` 有内容但没有合法 URL 时直接报错，拒绝静默降级到默认清单；三个来源（命令行参数 → `CF_PURGE_URLS` → `CF_DEFAULT_URLS`）都为空也报错。

## 4. 凭据盘点（其他 token 有没有没轮转）

### CF 用户 API 令牌（7 个，2026-12-23 01:45 CST 查）

| 令牌 | 值尾号 | 权限 | 上次使用 | 已创建 | 结论 |
|---|---|---|---|---|---|
| `CF_PURGE_TOKEN-hexnote` | `09a9` | 区域×2 + 清除缓存（zone `hexnote.cv`） | 7 分钟前 | 29 分钟前 | ✅ 本次轮转，新值 |
| `github-actions-exia-blog-hexo` | `ba42` | 帐户.Cloudflare Pages | 7 分钟前 | 21 天前 | ✅ 对应 `CLOUDFLARE_API_TOKEN`，换域时新建，权限已是最小集，无需轮转 |
| `Cloudflare Agent Token - 2026-12-23` | `c7ff` | 用户.用户详细信息 + 区域.DNS 设置 等 26 项（全只读）；无过期时间；允许所有 IP | 1 分钟前 | 44 秒前 | ⚠️ 由 CF 控制台内置 **Ask AI（Cloudflare Agent / Agent Lee）** 自动签发并持有。2026-12-23 轮转旧 `2026-11-17`（`6945`→`b457`）后，打开 Ask AI 时 Agent 自动删旧建新（`b457` 已从列表消失），**单靠轮转无法撤销授权**；要撤销须在 Ask AI → 设置 → 关掉 `API token active` 再删此令牌 |
| `inkstone build token` | — | 区域.电子邮件路由规则 + 区域.Workers 等 +23 | 3 个月前 | 3 个月前 | 平台构建 token，非本站 Direct Upload 链路 |
| `cf-navs build token` | — | 同上 +23 | 4 个月前 | 4 个月前 | 同上 |
| `rin build token` | — | 区域.Workers 路由 + 用户.成员资格 +18 | 1 年前 | 1 年前 | 同上，闲置 1 年 |
| `Workers 构建 - 2025-03-19 23:50` | — | 区域.Workers 路由 + 用户.成员资格 +9 | 从未使用（—） | 1 年前 | 同上，可删 |

### GitHub 仓库 Secrets（3 个）

| Secret | Last updated | 结论 |
|---|---|---|
| `CF_PURGE_TOKEN` | 10 分钟前（本次） | ✅ 已轮转 |
| `CLOUDFLARE_ACCOUNT_ID` | 3 周前 | 账号 ID，非凭据 |
| `CLOUDFLARE_API_TOKEN` | 3 周前 | 对应上面 `github-actions-exia-blog-hexo`（21 天前建），与换域同周期，无 zone 权限，无需再轮转 |

### 仓库外 / 源码扫描

- `GH_PROBE_TOKEN`：外部 cron 机上的 fine-grained PAT（仅 `exia-blog-hexo` 仓库，workflow dispatch），2027-03-09 到期；不在仓库 secrets，本机扫不到值，到期前轮转（已约 2027-03-02 提醒）。
- 全仓库源码 grep 令牌形态（`cfut_` / `github_pat_` / `ghp_` / `Bearer <长串>` 等）：**0 条硬编码**（`source/js/waline.js` 里的 giphy key 是 Waline 前端内置的公开 key，不属本站凭据）。
- 无 `.env` / `.dev.vars`；`.wrangler/` 只有空 `state/`、`tmp/` 目录，无 oauth 配置。
- 其他环境变量引用：`tools/dispatch-probe.mjs` 要 `GH_PROBE_TOKEN`（上述）；`tools/install-probe-cron.sh` 里是 `PASTE_TOKEN_HERE` 占位符。

### 需要老板决定的两件事

1. `Cloudflare Agent Token - 2026-12-23`（`c7ff`）：不是本机客户端，是 Cloudflare 控制台右上角「询问 AI」（Cloudflare Agent / Agent Lee）自动创建的令牌。2026-12-23 轮转旧 `2026-11-17`（`6945`→`b457`）后再次打开 Ask AI，Agent 自动删掉 `b457` 并新建 `c7ff`（创建 1 分钟前、上次使用 44 秒前），Ask AI 设置里 `API token active` 仍勾选。仓库/CI/本地配置 0 引用；**要真正撤销需先关 `API token active` 开关，再删 `c7ff`**，只删令牌/只轮转都会被 Agent 自动补发。
2. 4 个 build token（inkstone / cf-navs / rin / Workers 构建）：云平台为 Git 集成构建自动生成，本站是 Direct Upload 用不到。确认没有对应项目后可以清掉，留着也不影响本站。

## 5. 文件索引

| 文件 | 作用 |
|---|---|
| `.github/workflows/cache-purge.yml` | 部署后自动 + 手动触发 purge，含 token 探活与 scope 检查 |
| `.github/workflows/home-cache-guard.yml` | 每小时整点首页缓存守卫，共用 `CF_PURGE_TOKEN` |
| `tools/cf-cache.mjs` | `check` / `purge` / `rule` 三个子命令，30 个/批 |
| `tools/purge-targets.txt` | 默认 purge 清单（2026-12-07 快照） |
| `tools/edge-drift.mjs` | 边缘漂移审计；`--purge` 用同一 token 清理漂移资源 |
| `tools/guard-home-cache.mjs` | 首页新鲜度守卫，内容 diff 判陈旧并自愈 |
