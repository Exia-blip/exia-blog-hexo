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
#   bash tools/install-probe-cron.sh --verify   # 手动跑一次完整命令，确认真的 204
#
# 选项：
#   --verify   只跑一次完整命令验证，不改动 crontab/env/logrotate
#   --uninstall 移除本脚本装的 crontab 行（env 文件和日志保留，防误删凭据）
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${PROBE_ENV_FILE:-/etc/exia-probe.env}"
LOG_FILE="${PROBE_LOG_FILE:-/var/log/probe-dispatch.log}"
CRON_TAG="# exia-probe-cron (managed by tools/install-probe-cron.sh)"
NODE_BIN="$(command -v node || true)"
MINUTES="${PROBE_CRON_MINUTES:-30}"   # 默认每 30 分钟；先挂通可设 60

die() { echo "ERROR: $*" >&2; exit 1; }

# 完整命令：cron 和 --verify 跑的是同一个东西，避免"手动过、cron 挂"的分叉。
# token 从 env 文件 source，不写进 crontab、不进命令行、不进仓库。
build_cmd() {
  printf '%s' "cd $(printf '%q' "$REPO_DIR") && set -a && . $(printf '%q' "$ENV_FILE") && set +a && $(printf '%q' "$NODE_BIN") tools/dispatch-probe.mjs >> $(printf '%q' "$LOG_FILE") 2>&1"
}

verify() {
  [[ -n "$NODE_BIN" ]] || die "node 不在 PATH 里，先装 Node 或设 NODE_BIN 绝对路径"
  [[ -f "$REPO_DIR/tools/dispatch-probe.mjs" ]] || die "找不到 $REPO_DIR/tools/dispatch-probe.mjs，仓库克隆了吗？"
  [[ -r "$ENV_FILE" ]] || die "env 文件不可读：$ENV_FILE（先跑不带 --verify 的安装）"

  # 显式加载 env 检查 token，避免把值打出来
  set -a; . "$ENV_FILE"; set +a
  [[ -n "${GH_PROBE_TOKEN:-}" ]] || die "$ENV_FILE 里 GH_PROBE_TOKEN 为空"

  echo "--- 手动执行完整命令（与 crontab 完全一致）"
  echo "date: $(date -u +%FT%TZ)"
  echo "node: $NODE_BIN"
  echo "env:  $ENV_FILE (mode $(stat -c %a "$ENV_FILE" 2>/dev/null || echo '?'))"
  echo "log:  $LOG_FILE"
  echo "---"
  # 不走 build_cmd 的重定向，让 204 结果直接可见
  cd "$REPO_DIR"
  "$NODE_BIN" tools/dispatch-probe.mjs
  echo "--- 若上面是 HTTP 204，cron 链路即已跑通"
  echo "--- 最近 10 行日志："
  tail -10 "$LOG_FILE" 2>/dev/null || echo "(日志还没有，验证跑的是前台，下次 cron 才会写)"
}

uninstall() {
  if command -v crontab >/dev/null 2>&1; then
    crontab -l 2>/dev/null | grep -vF "$CRON_TAG" | grep -vF "exia-probe.mjs" | crontab - || true
  fi
  echo "已移除 crontab 行。env 文件 $ENV_FILE 和日志 $LOG_FILE 保留（凭据不自动删）。"
}

case "${1:-}" in
  --verify) verify; exit 0 ;;
  --uninstall) uninstall; exit 0 ;;
  -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
  "") ;;
  *) die "未知参数: $1" ;;
esac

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
NEW_LINE="*/$MINUTES * * * * $CRON_TAG $(build_cmd)"
if command -v crontab >/dev/null 2>&1; then
  OLD="$(crontab -l 2>/dev/null || true)"
  FILTERED="$(printf '%s\n' "$OLD" | grep -vF "$CRON_TAG" | grep -vF "dispatch-probe.mjs" || true)"
  # 去掉末尾空行
  FILTERED="$(printf '%s' "$FILTERED" | sed '/^$/d')"
  {
    [[ -n "$FILTERED" ]] && printf '%s\n' "$FILTERED"
    printf '%s\n' "$NEW_LINE"
  } | crontab -
fi

echo "已安装 crontab（每 $MINUTES 分钟）："
crontab -l 2>/dev/null | grep -F "$CRON_TAG" || echo "$NEW_LINE"
echo ""
echo "下一步："
echo "  1. 把 token 粘进 $ENV_FILE（chmod 600 已设好）"
echo "  2. bash tools/install-probe-cron.sh --verify   # 看是否 HTTP 204"
echo "  3. node tools/dispatch-probe.mjs --watchdog    # 验证心跳判活"
