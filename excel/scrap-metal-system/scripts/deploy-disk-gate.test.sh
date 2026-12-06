#!/bin/bash
# check_disk_free の振る舞いを、ssm_run を差し替えて確かめる（本番へは何もしない）。
# 使い方: bash scripts/deploy-disk-gate.test.sh   → 全部 PASS で exit 0
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
fn=$(sed -n '/^check_disk_free() {/,/^}/p' "$HERE/deploy-backend.sh")
[ -n "$fn" ] || { echo "FAIL: check_disk_free が deploy-backend.sh に無い"; exit 1; }
pass=0; fail=0
run_case() { # name expected_exit ssm_output [env...]
  local name="$1" want="$2" out="$3"; shift 3
  local got
  got=$( (
    set -euo pipefail   # 本番の deploy-backend.sh と同じ（set -u だけだと pipefail 由来の静かな exit を見逃す）
    eval "$fn"
    STUB_OUT="$out"
    ssm_run() { [ "$STUB_OUT" = "__FAIL__" ] && return 1; printf '%s\n' "$STUB_OUT"; }
    for kv in "$@"; do export "$kv"; done
    check_disk_free >/dev/null 2>&1
  ); echo $? )
  if [ "$got" = "$want" ]; then pass=$((pass+1)); echo "PASS $name"; else fail=$((fail+1)); echo "FAIL $name (exit=$got want=$want)"; fi
}
run_case "十分空いている(28GB)→通る"            0 "29360128"
run_case "ちょうどしきい値→通る"                0 "3145728"
run_case "しきい値未満(2GB)→止まる"             1 "2097152"
run_case "満杯(348KB)→止まる"                   1 "348"
run_case "SSM が失敗→止まる(fail-closed)"       1 "__FAIL__"
run_case "数字が読めない→止まる"                1 "no space left"
run_case "DEPLOY_SKIP_DISK_CHECK=1→通る"        0 "348" DEPLOY_SKIP_DISK_CHECK=1
run_case "DEPLOY_MIN_FREE_KB で緩める→通る"     0 "500000" DEPLOY_MIN_FREE_KB=100000
run_case "2 つの盤: 小さいほうで判定(28GB と 1GB)→止まる" 1 $'29360128\n1048576'
run_case "2 つの盤: どちらも十分→通る"           0 $'29360128\n20000000'
run_case "rollback＋盤満杯→止めない(警告だけ)"   0 "348" DEPLOY_MODE=rollback
run_case "rollback＋SSM 失敗→止めない"           0 "__FAIL__" DEPLOY_MODE=rollback
run_case "rollback＋数字が読めない→止めない"     0 "no space left" DEPLOY_MODE=rollback
# 構造: rollback 分岐は preflight より<b>前</b>に DEPLOY_MODE=rollback を立てる（立て忘れると事故中の rollback が根盤検査で拦される）
mode_line=$(grep -n '^  DEPLOY_MODE=rollback' "$HERE/deploy-backend.sh" | head -1 | cut -d: -f1)
pre_line=$(awk '/^if \[ "\$\{1:-\}" = "rollback" \]; then/{f=1;next} f&&/^  preflight/{print NR; exit}' "$HERE/deploy-backend.sh")
if [ -n "$mode_line" ] && [ -n "$pre_line" ] && [ "$mode_line" -lt "$pre_line" ]; then pass=$((pass+1)); echo "PASS rollback 分岐は preflight の前に DEPLOY_MODE を立てる"; else fail=$((fail+1)); echo "FAIL rollback 分岐の DEPLOY_MODE 順序 (mode=$mode_line pre=$pre_line)"; fi
echo "pass=$pass fail=$fail"; [ "$fail" = 0 ]
