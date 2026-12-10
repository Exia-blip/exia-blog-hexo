#!/usr/bin/env bash
# 本机仓库卫生：清悬空对象、对齐只读分支、可选重建产物。
#
# 为什么需要：
#   1. 本地 probe 分支会停在旧快照上（曾经落后 origin/probe 7 个提交），
#      查数据时看到的是几天前的样子，而且看不出自己看的是旧的。
#   2. 远端删掉的分支（dependabot 之类）不 fetch --prune 就会一直留在本地引用里。
#   3. git 的松散/悬空对象默认只 prune 两周前的，长期不 gc 会慢慢堆积。
#   4. public/db.json 是产物与缓存，源改多了以后重建一次最好，但没人会记得手动清。
#
# 安全性：
#   · 不碰 main（它是工作分支，绝不 force）
#   · 只对齐「有 upstream 且零独有提交」的分支；有独有提交的一律保留
#   · 当前检出分支不做 force（git 本身也不允许）
#   · 不删 node_modules、不碰仓库外任何目录
#   · --dry-run 只打印，什么都不做
#
# 用法：
#   bash tools/prune-local.sh                  # 只做 git 卫生（安全，随时可跑）
#   bash tools/prune-local.sh --clean          # 再加 hexo clean
#   bash tools/prune-local.sh --clean --build  # 清完再全量重建
#   bash tools/prune-local.sh --dry-run        # 预演
#
# 想定时：Windows 计划任务每周跑一次 `--clean --build` 即可，例如
#   schtasks /create /tn "exia-prune" /sc weekly /d SUN /st 03:00 ^
#     /tr "C:\Program Files\Git\bin\bash.exe -lc 'cd /c/Users/Exia/WorkBuddy/2026-12-01-22-03-53 && bash tools/prune-local.sh --clean --build'"
set -euo pipefail

DRY=0
DO_CLEAN=0
DO_BUILD=0

for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --clean) DO_CLEAN=1 ;;
    --build) DO_BUILD=1; DO_CLEAN=1 ;;
    -h|--help) sed -n '2,26p' "$0"; exit 0 ;;
    *) echo "未知参数: $a" >&2; exit 2 ;;
  esac
done

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

run() {
  if [[ "$DRY" == "1" ]]; then
    echo "  [dry] $*"
  else
    "$@"
  fi
}

echo "仓库：$REPO"
echo

echo "1) 拉远端，清掉已删除分支的本地引用"
run git fetch --prune origin
echo

echo "2) 本地只读分支对齐 upstream（跳过 main 与当前分支）"
CURRENT="$(git rev-parse --abbrev-ref HEAD)"
while IFS= read -r b; do
  [[ "$b" == "main" ]] && { echo "  · main 是工作分支，跳过"; continue; }
  [[ "$b" == "$CURRENT" ]] && { echo "  · $b 是当前检出分支，跳过"; continue; }
  upstream="$(git rev-parse --abbrev-ref "$b@{upstream}" 2>/dev/null || true)"
  if [[ -z "$upstream" ]]; then
    echo "  · $b 没有 upstream，跳过"
    continue
  fi
  ahead="$(git rev-list --count "$upstream..$b")"
  behind="$(git rev-list --count "$b..$upstream")"
  if [[ "$ahead" != "0" ]]; then
    echo "  · $b 有 $ahead 个独有提交 → 保留（可能是本地工作）"
  elif [[ "$behind" != "0" ]]; then
    echo "  · $b 落后 $upstream $behind 个提交，且无独有提交 → 对齐"
    run git branch -f "$b" "$upstream"
  else
    echo "  · $b 已最新"
  fi
done < <(git for-each-ref --format='%(refname:short)' refs/heads/)
echo

echo "3) 回收悬空/松散对象"
before="$(git count-objects -v | awk '/^count:/{print $2}')"
loose_before="$(git count-objects -v | awk '/^size:/{print $2}')"
run git gc --prune=now
after="$(git count-objects -v | awk '/^count:/{print $2}')"
loose_after="$(git count-objects -v | awk '/^size:/{print $2}')"
echo "  松散对象 ${before:-?} 个 / ${loose_before:-?} KB → ${after:-?} 个 / ${loose_after:-?} KB"
echo

if [[ "$DO_CLEAN" == "1" ]]; then
  echo "4) hexo clean（删 public/ 与 db.json）"
  run node node_modules/hexo-cli/bin/hexo clean
  echo
fi

if [[ "$DO_BUILD" == "1" ]]; then
  echo "5) 全量重建"
  if [[ "$DRY" == "1" ]]; then
    echo "  [dry] hexo generate"
  else
    NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}" node node_modules/hexo-cli/bin/hexo generate
  fi
  echo
fi

echo "完成。"
if [[ "$DRY" == "0" && "$DO_BUILD" == "0" && "$DO_CLEAN" == "1" ]]; then
  echo "注意：已清但未重建，跑一次 hexo generate 才有产物。"
fi
