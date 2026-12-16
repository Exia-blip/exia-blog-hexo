#!/usr/bin/env bash
# 外部机器一键部署 probe 的 cron 链路。幂等，重复跑不会叠加 crontab 行。
#
# 解决四个真实的失败点（--check 全过也照样会踩）：
#   1. cd 的目录不存在 / 仓库没克隆  → 脚本先检查并给出明确错误
#   2. cron 的 PATH 极窄，node 找不到 → 用 command -v node 的绝对路径写死进 crontab
#   3. crontab 里的 token 占位符没人注入 → 独立 env 文件 chmod 600，由脚本 source
#   4. 日志无限增长撑爆盘 → 自动装 logrotate 配置（每天轮转、留 7 份、压缩）
#
# 用法（外部 Linux 机器上）：
#   git clone https://github.com/Exia-blip/exia-blog-hexo.git /opt/exia-blog
#   cd /opt/exia-blog && bash tools/install-probe-cron.sh
#   # 提示出现后，把 token 粘进 /etc/exia-probe.env
#   bash tools/install-probe-cron.sh --verify   # 手动跑一次完整命令，判据是本次退出码 0 + 本轮新增日志含 204
#
# 选项：
#   --print     只打印要写的文件内容，不动系统
#   --verify    只跑一次完整命令验证，不改动 crontab/env/logrotate
#   --uninstall 移除本脚本装的 crontab 行（env 文件和日志保留，防误删凭据）
#   --reset     清场后重装。这是「别留旧缓存」的正解：
#                 · crontab 备份到 /var/backups/exia-crontab.<ts>.bak
#                 · 删掉**所有**含 dispatch-probe.mjs 的行（旧版本 tag 可能不同，只认 tag 会漏）
#                 · 删旧 logrotate 配置、把旧日志改名保留（--purge-log 才真删）
#                 · 仓库 fetch + reset --hard origin/main —— 旧 clone 才是最隐蔽的旧缓存，
#                   它会让 cron 一直跑几个月前的老脚本，数据里少字段就是这么来的
#   --force     配合 --reset：仓库有未提交改动时也允许 reset --hard
#   --purge-log 配合 --reset：日志直接删掉，不留备份
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${PROBE_ENV_FILE:-/etc/exia-probe.env}"
LOG_FILE="${PROBE_LOG_FILE:-/var/log/probe-dispatch.log}"
CRON_TAG="# exia-probe-cron"          # 只做标记，必须拼在命令**末尾**
NODE_BIN="$(command -v node || true)"
MINUTES="${PROBE_CRON_MINUTES:-30}"    # 默认每 30 分钟；先挂通可设 60
OFFSET="${PROBE_CRON_OFFSET:-7}"       # 起始分钟，避开整点和半点的调度洪峰

die() { echo "ERROR: $*" >&2; exit 1; }

# 完整命令：cron 和 --verify 跑的是同一个东西，避免"手动过、cron 挂"的分叉。
# token 从 env 文件 source，不写进 crontab、不进命令行、不进仓库。
#
# 注意 CRON_TAG 的位置：它只能拼在**最后**，作为 sh 的行尾注释。
# 拼在时间字段和命令之间会让整条命令变成注释——`sh -c '# tag && cd ...'`
# 直接 0 退出、什么都不做。这是最难发现的一类失败：crontab -l 看着正常，
# 系统日志里也没有报错，只是永远没有效果。
build_cmd() {
  printf '%s' "cd $(printf '%q' "$REPO_DIR") && set -a && . $(printf '%q' "$ENV_FILE") && set +a && $(printf '%q' "$NODE_BIN")"
}

# 采样行 + 守夜行。守夜不依赖 token（读 raw 公开地址），
# 所以 token 过期时它反而还能叫出来。
cron_lines() {
  printf '%s-%s/%s * * * * %s tools/dispatch-probe.mjs >> %s 2>&1 %s\n' \
    "$OFFSET" 59 "$MINUTES" "$(build_cmd)" "$(printf '%q' "$LOG_FILE")" "$CRON_TAG"
  printf '%s * * * * %s tools/dispatch-probe.mjs --watchdog >> %s 2>&1 %s\n' \
    "$((OFFSET + 5))" "$(build_cmd)" "$(printf '%q' "$LOG_FILE")" "$CRON_TAG"
  # 第三行：首页缓存守卫的兜底触发。GitHub 自己的 schedule 只保证低频，
  # 整点被丢弃时这里补一次；守卫本身在 CI 里做检测+purge+复验，外部机器只负责叫醒它。
  # 每 2 小时一次，分钟错开到 OFFSET+11，避开整点与采样。
  printf '%s */2 * * * %s tools/dispatch-probe.mjs --workflow=home-cache-guard.yml --no-inputs >> %s 2>&1 %s\n' \
    "$((OFFSET + 11))" "$(build_cmd)" "$(printf '%q' "$LOG_FILE")" "$CRON_TAG"
}

print_plan() {
  echo "=== /etc/exia-probe.env（chmod 600）==="
  cat <<EOF
GH_PROBE_TOKEN=PASTE_TOKEN_HERE
GH_REPO=Exia-blip/exia-blog-hexo
PROBE_STALE_MIN=90
EOF
  echo
  echo "=== /etc/logrotate.d/exia-probe ==="
  cat <<EOF
$LOG_FILE {
    daily
    rotate 7
    compress
    delaycompress
    missingok
    notifempty
    copytruncate
    su root root
}
EOF
  echo
  echo "=== crontab -e 追加（node: ${NODE_BIN:-<未找到>}）==="
  if [[ -z "$NODE_BIN" ]]; then
    echo "# node 不在当前 PATH 里。先 command -v node 拿绝对路径，替换下面 <NODE_PATH>"
    NODE_BIN="<NODE_PATH>"
  fi
  cron_lines
  echo
  echo "=== 时间点说明 ==="
  echo "采样：每小时的第 $OFFSET 和 $((OFFSET + MINUTES)) 分（$OFFSET-59/$MINUTES），避开 0/30 分的调度洪峰"
  echo "守夜：每小时的第 $((OFFSET + 5)) 分，错开采样 5 分钟，检查心跳是否超过 \${PROBE_STALE_MIN:-90} 分钟没更新"
  echo "守卫：每 2 小时的第 $((OFFSET + 11)) 分，触发 home-cache-guard（首页旧缓存检测 + 清理 + 复验）"
}

verify() {
  [[ -n "$NODE_BIN" ]] || die "node 不在 PATH 里，先装 Node 或设 NODE_BIN 绝对路径"
  [[ -f "$REPO_DIR/tools/dispatch-probe.mjs" ]] || die "找不到 $REPO_DIR/tools/dispatch-probe.mjs，仓库克隆了吗？"
  [[ -r "$ENV_FILE" ]] || die "env 文件不可读：$ENV_FILE（先跑不带 --verify 的安装）"
  [[ -d "$(dirname "$LOG_FILE")" ]] || die "日志目录不存在：$(dirname "$LOG_FILE")"
  [[ -w "$(dirname "$LOG_FILE")" ]] || die "日志目录不可写：$(dirname "$LOG_FILE")"

  # 显式加载 env 检查 token，避免把值打出来
  set -a; . "$ENV_FILE"; set +a
  [[ -n "${GH_PROBE_TOKEN:-}" ]] || die "$ENV_FILE 里 GH_PROBE_TOKEN 为空"

  echo "--- 环境"
  echo "date: $(date -u +%FT%TZ)"
  echo "node: $NODE_BIN"
  echo "env:  $ENV_FILE (mode $(stat -c %a "$ENV_FILE" 2>/dev/null || echo '?'))"
  echo "log:  $LOG_FILE"
  echo "---"

  # 关键在于**原样执行 crontab 那一条**，不是"功能等价的前台跑法"。
  # 前台跑会漏掉重定向这一层：日志目录不可写 / logrotate 改了权限 /
  # 磁盘满，都只在重定向处失败，而前台那次照样 204。这就是"手动过、cron 挂"的分叉。
  # 注意别用 `cron_lines | head -1`：head 提前关管道会让 cron_lines 吃 SIGPIPE，
  # 在 set -o pipefail 下整个脚本 141 退出。整串取回来再切第一行。
  local all cmd rc before added
  all="$(cron_lines)"
  cmd="${all%%$'\n'*}"
  cmd="$(printf '%s' "$cmd" | sed 's/^[^ ]* [^ ]* [^ ]* [^ ]* [^ ]* //')"
  echo "--- 原样执行 crontab 第 1 行："
  echo "\$ $cmd"

  # 日志是 >> 追加的。记录本轮开始前的字节数，后面只验新增部分。
  # 绝不能 tail -20 | grep 'HTTP 204'：上次成功的 204 会一直躺在尾部，
  # 本轮 token 过期/网络失败时照样命中，于是把断掉的链路报成「通过」——
  # 和 2026-12-16 把 echo 命令行回显当执行结果是同一类误判。
  before=0
  if [[ -f "$LOG_FILE" ]]; then
    before=$(wc -c < "$LOG_FILE" | tr -d '[:space:]')
  fi

  sh -c "$cmd" && rc=0 || rc=$?
  echo "--- 退出码 $rc"

  echo "--- $LOG_FILE 最后 5 行："
  tail -5 "$LOG_FILE" 2>/dev/null || echo "(日志文件不存在)"

  # 主判据是本次执行的退出码，不是日志里搜到的字符串。
  # rc 非 0 说明 dispatch-probe 自己判失败并 exit 1（非 204 就走 fail）。
  if [[ "$rc" -ne 0 ]]; then
    echo "--- 失败：本次 crontab 命令退出码 $rc（非 0），cron 链路没跑通" >&2
    exit 1
  fi

  # rc=0 只说明命令走到最后一行；再确认本轮新增日志里有服务端回的 204。
  # 只读 before 之后的字节，旧记录不算数。
  added=''
  if [[ -f "$LOG_FILE" ]]; then
    added=$(tail -c "+$((before + 1))" "$LOG_FILE" 2>/dev/null || true)
  fi
  if printf '%s' "$added" | grep -q 'HTTP 204'; then
    echo "--- 通过：本次退出码 0，且本轮新增日志含 HTTP 204"
  else
    echo "--- 失败：退出码 0，但本轮新增日志里没有 HTTP 204" >&2
    exit 1
  fi

  # 守卫行单独验：把 --no-inputs 换成 --check，只确认 workflow 名与权限可达，
  # 不真触发 CI（否则每跑一次 --verify 就多一个 run，把到达率数据搅浑）。
  local all3 gl gc
  all3="$(cron_lines)"
  gl="$(printf '%s\n' "$all3" | sed -n '3p')"
  gc="$(printf '%s' "$gl" | sed 's/^[^ ]* [^ ]* [^ ]* [^ ]* [^ ]* //; s/--no-inputs/--check/')"
  echo "--- 校验守卫行（换成 --check，不真触发）："
  echo "\$ $gc"
  sh -c "$gc" || { echo "--- 失败：守卫行不可达（workflow 名或权限不对）" >&2; exit 1; }
}

uninstall() {
  if command -v crontab >/dev/null 2>&1; then
    crontab -l 2>/dev/null | grep -vF "$CRON_TAG" | grep -vF "dispatch-probe.mjs" | crontab - || true
  fi
  echo "已移除 crontab 行。env 文件 $ENV_FILE 和日志 $LOG_FILE 保留（凭据不自动删）。"
}

# 旧 clone 是本项目里最隐蔽的一类「旧缓存」：
# crontab 行指向的脚本文件本身在磁盘上不会变，git pull 之前它一直是几个月前的版本，
# 于是「cron 在跑」和「代码是最新的」两件事被悄悄解耦了。数据里早期 12 行缺
# source/origin 字段就是这种状态留下的，事后无法归因。
sync_repo() {
  if ! git -C "$REPO_DIR" rev-parse --git-dir >/dev/null 2>&1; then
    echo "· REPO_DIR 不是 git 仓库，跳过同步：$REPO_DIR"
    return 0
  fi
  if [[ -n "$(git -C "$REPO_DIR" status --porcelain 2>/dev/null || true)" ]]; then
    if [[ "$FORCE" != "1" ]]; then
      die "仓库有未提交改动，拒绝 reset --hard。确认可丢弃后加 --force 重跑"
    fi
    echo "· 仓库有本地改动，--force 已授权，继续覆盖"
  fi
  git -C "$REPO_DIR" fetch --prune origin >/dev/null 2>&1 || die "git fetch 失败（网络或凭据），未做任何清理"
  git -C "$REPO_DIR" reset --hard origin/main >/dev/null
  echo "· 仓库已同步：$(git -C "$REPO_DIR" log -1 --format='%h %s')"
}

clean_state() {
  local ts bak
  ts="$(date +%Y%m%d%H%M%S)"

  # crontab：整份先备份，再删掉**任何**与本项目相关的行。
  # 只按 tag 删会漏——旧版本可能用别的 tag 甚至没 tag，那些行照样在后台跑，
  # 而 crontab -l 看上去「正常」，只是效果永远不对。
  if command -v crontab >/dev/null 2>&1; then
    bak="/var/backups/exia-crontab.$ts.bak"
    mkdir -p /var/backups 2>/dev/null || bak="./exia-crontab.$ts.bak"
    if crontab -l >"$bak" 2>/dev/null; then
      echo "· 已备份 crontab：$bak"
    else
      rm -f "$bak"
      echo "· 当前没有 crontab，跳过备份"
    fi
    crontab -l 2>/dev/null | grep -vF 'dispatch-probe.mjs' | grep -vF 'exia-probe-cron' | crontab - || true
    echo "· 已删除所有含 dispatch-probe.mjs 的 crontab 行"
  fi

  # 旧 logrotate 若指向另一个日志路径，会和新装的那份叠着轮转
  if [[ -f /etc/logrotate.d/exia-probe ]]; then
    rm -f /etc/logrotate.d/exia-probe
    echo "· 已删除旧 logrotate 配置"
  fi

  # 日志：默认改名保留（证据别丢），--purge-log 才真删
  if [[ -f "$LOG_FILE" ]]; then
    if [[ "$PURGE_LOG" == "1" ]]; then
      rm -f "$LOG_FILE" && echo "· 已删除旧日志：$LOG_FILE"
    else
      mv "$LOG_FILE" "$LOG_FILE.$ts" && echo "· 旧日志改名保留：$LOG_FILE.$ts"
    fi
  fi
}

RESET=0
FORCE=0
PURGE_LOG=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --print) print_plan; exit 0 ;;
    --verify) verify; exit 0 ;;
    --uninstall) uninstall; exit 0 ;;
    --reset) RESET=1; shift ;;
    --force) FORCE=1; shift ;;
    --purge-log) PURGE_LOG=1; shift ;;
    -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
    *) die "未知参数: $1" ;;
  esac
done

if [[ "$RESET" == "1" ]]; then
  echo "=== --reset：清旧 crontab / logrotate / 日志 / 旧 clone ==="
  sync_repo
  clean_state
  echo "（若上面显示安装脚本本身被更新，再跑一次 --reset 让新逻辑生效）"
  echo
fi

[[ -n "$NODE_BIN" ]] || die "node 不在 PATH 里，先装 Node 或显式设 NODE_BIN=/绝对路径/node"
[[ -f "$REPO_DIR/tools/dispatch-probe.mjs" ]] || die "找不到 dispatch-probe.mjs，仓库克隆了吗？当前 REPO_DIR=$REPO_DIR"
command -v crontab >/dev/null 2>&1 || die "没有 crontab 命令，这台机器装了 cron 吗？"

# env 文件：不存在就生成模板，权限 600。token 由老板手填，脚本不回显、不猜。
if [[ ! -f "$ENV_FILE" ]]; then
  cat > "$ENV_FILE" <<EOF
# exia probe 的外部机器凭据。只放这一个 token，别加别的 scope。
# 生成于 $(date -u +%FT%TZ)，90 天有效，到期 2027-03-09。
GH_PROBE_TOKEN=PASTE_TOKEN_HERE
GH_REPO=Exia-blip/exia-blog-hexo
PROBE_STALE_MIN=90
EOF
  echo "已创建 env 模板：$ENV_FILE"
fi
chmod 600 "$ENV_FILE"
chown root:root "$ENV_FILE" 2>/dev/null || true

if grep -q 'PASTE_TOKEN_HERE' "$ENV_FILE" || ! grep -qE '^GH_PROBE_TOKEN=.+' "$ENV_FILE"; then
  echo "⚠ 请先把 token 粘进 $ENV_FILE 的 GH_PROBE_TOKEN= 后面，再跑 --verify。"
  echo "  token 在当前 GitHub 浏览器页面，只显示一次。"
fi

# logrotate：只装一次，避免重复追加
LR=/etc/logrotate.d/exia-probe
if [[ ! -f "$LR" ]]; then
  cat > "$LR" <<EOF
$LOG_FILE {
    daily
    rotate 7
    compress
    delaycompress
    missingok
    notifempty
    copytruncate
    su root root
}
EOF
  echo "已装 logrotate 配置：$LR（每天轮转，留 7 份）"
fi

# crontab：先删旧的同一行再追加，保证幂等
NEW_LINES="$(cron_lines)"
if command -v crontab >/dev/null 2>&1; then
  OLD="$(crontab -l 2>/dev/null || true)"
  FILTERED="$(printf '%s\n' "$OLD" | grep -vF "$CRON_TAG" | grep -vF "dispatch-probe.mjs" || true)"
  # 去掉末尾空行
  FILTERED="$(printf '%s' "$FILTERED" | sed '/^$/d')"
  {
    [[ -n "$FILTERED" ]] && printf '%s\n' "$FILTERED"
    printf '%s\n' "$NEW_LINES"
  } | crontab -
fi

echo "已安装 crontab（采样每 $MINUTES 分钟 + 每小时守夜 + 每 2 小时首页守卫兜底）："
crontab -l 2>/dev/null | grep -F "$CRON_TAG" || echo "$NEW_LINES"
echo ""
echo "下一步："
echo "  1. 把 token 粘进 $ENV_FILE（chmod 600 已设好）"
echo "  2. bash tools/install-probe-cron.sh --verify   # 退出码 0 + 本轮新增日志含 204，旧日志不算"
echo "  3. node tools/dispatch-probe.mjs --watchdog    # 验证心跳判活"
