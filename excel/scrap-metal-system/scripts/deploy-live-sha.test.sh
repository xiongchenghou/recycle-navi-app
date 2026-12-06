#!/bin/bash
# resolve_live_sha の振る舞いを、使い捨ての git リポで確かめる（本番へは何もしない）。
# 使い方: bash scripts/deploy-live-sha.test.sh   → 全部 PASS で exit 0
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
fn=$(sed -n '/^resolve_live_sha() {/,/^}/p' "$HERE/deploy-backend.sh")
[ -n "$fn" ] || { echo "FAIL: resolve_live_sha が deploy-backend.sh に無い"; exit 1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
git -C "$T" init -q
git -C "$T" -c user.name=t -c user.email=t@t commit -q --allow-empty -m "初始导入：scrap-metal-system main@9cf6b5d93" -m "body"
git -C "$T" -c user.name=t -c user.email=t@t commit -q --allow-empty -m "後続"
IMPORT=$(git -C "$T" rev-parse HEAD~1); HEADSHA=$(git -C "$T" rev-parse --short HEAD)
pass=0; fail=0
run_case() { # name expected_exit expected_out live [env...]
  local name="$1" want="$2" wantout="$3" live="$4"; shift 4
  local out code
  out=$( cd "$T" && (
    set -euo pipefail
    eval "$fn"
    for kv in "$@"; do export "$kv"; done
    resolve_live_sha "$live"
  ) 2>/dev/null ); code=$?
  if [ "$code" = "$want" ] && [ "$out" = "$wantout" ]; then pass=$((pass+1)); echo "PASS $name"
  else fail=$((fail+1)); echo "FAIL $name (exit=$code want=$want out='$out' want='$wantout')"; fi
}
run_case "このリポにある sha→そのまま"          0 "$HEADSHA" "$HEADSHA"
run_case "旧リポの取り込み元 sha→取り込みコミット" 0 "$IMPORT"  "9cf6b5d"
run_case "旧リポの別の sha→止まる"              1 ""         "1234abc"
run_case "別の sha でも明示許可→通る（差分は省略）" 0 ""       "1234abc" DEPLOY_ALLOW_UNKNOWN_LIVE=1
run_case "読めない（空）→空で通る（従来どおり警告）" 0 ""       ""
# 構造: preflight で必ず読み替えてから比べる
n=$(sed -n '/^preflight() {/,/^}/p' "$HERE/deploy-backend.sh" | grep -c 'live_sha=$(resolve_live_sha "$live_sha") || exit 1')
if [ "$n" = 1 ]; then pass=$((pass+1)); echo "PASS preflight で読み替える"; else fail=$((fail+1)); echo "FAIL preflight に resolve_live_sha が無い"; fi
echo "pass=$pass fail=$fail"; [ "$fail" = 0 ]
