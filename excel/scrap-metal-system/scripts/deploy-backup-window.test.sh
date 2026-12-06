#!/bin/bash
# check_backup_window の振る舞いを、時刻を差し替えて確かめる（本番へは何もしない）。
# 使い方: bash scripts/deploy-backup-window.test.sh   → 全部 PASS で exit 0
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
fn=$(sed -n '/^check_backup_window() {/,/^}/p' "$HERE/deploy-backend.sh")
[ -n "$fn" ] || { echo "FAIL: check_backup_window が deploy-backend.sh に無い"; exit 1; }
pass=0; fail=0
run_case() { # name expected_exit hhmm [env...]
  local name="$1" want="$2" hhmm="$3"; shift 3
  local got
  got=$( (
    set -euo pipefail
    eval "$fn"
    STUB_HHMM="$hhmm"
    deploy_jst_hhmm() { printf '%s\n' "$STUB_HHMM"; }
    for kv in "$@"; do export "$kv"; done
    check_backup_window >/dev/null 2>&1
  ); echo $? )
  if [ "$got" = "$want" ]; then pass=$((pass+1)); echo "PASS $name"; else fail=$((fail+1)); echo "FAIL $name (exit=$got want=$want)"; fi
}
run_case "昼間→通る"                        0 "1430"
run_case "深夜 00:30→通る（8 進数で落ちない）" 0 "0030"
run_case "01:57→通る"                       0 "0157"
run_case "01:58→止まる（起動に 1〜2 分かかり 02:00 を逃す）" 1 "0158"
run_case "02:00→止まる"                     1 "0200"
run_case "02:03→止まる（10-27 の実例）"      1 "0203"
run_case "02:09→止まる（8 進数で落ちない）"  1 "0209"
run_case "02:12→止まる"                     1 "0212"
run_case "02:13→通る"                       0 "0213"
run_case "時刻が読めない→止まる"            1 "xx"
run_case "DEPLOY_SKIP_BACKUP_WINDOW=1→通る" 0 "0203" DEPLOY_SKIP_BACKUP_WINDOW=1
run_case "rollback→止めない（事故が先）"     0 "0203" DEPLOY_MODE=rollback
# 構造: 再起動（新版の配信）の直前にもう一度見る。preflight だけだとビルド中に 02:00 を跨ぐ
ssm_line=$(grep -n '^ssm_run "scrap-metal deploy' "$HERE/deploy-backend.sh" | head -1 | cut -d: -f1)
chk_line=$(awk -v end="${ssm_line:-0}" 'NR<end && /^check_backup_window$/{l=NR} END{print l+0}' "$HERE/deploy-backend.sh")
if [ -n "$ssm_line" ] && [ "$chk_line" -gt 0 ]; then pass=$((pass+1)); echo "PASS 再起動の直前にも見る"; else fail=$((fail+1)); echo "FAIL 再起動の直前の check_backup_window が無い"; fi
pre_ok=$(sed -n '/^preflight() {/,/^}/p' "$HERE/deploy-backend.sh" | grep -c '^  check_backup_window$')
if [ "$pre_ok" = 1 ]; then pass=$((pass+1)); echo "PASS preflight でも見る"; else fail=$((fail+1)); echo "FAIL preflight に check_backup_window が無い"; fi
# 構造: 遠端でも切替の直前に見る（SSM の派発とダウンロードの間に時間帯へ入る）。範囲は check_backup_window と同じ
sw_line=$(grep -n 'ln -sfn \\"\\$PWD/releases/' "$HERE/deploy-backend.sh" | head -1 | cut -d: -f1)
rm_line=$(grep -n 'now_hhmm))\\" -ge 158 \] && \[ \\"\\$((10#\\$now_hhmm))\\" -le 212' "$HERE/deploy-backend.sh" | head -1 | cut -d: -f1)
if [ -n "$sw_line" ] && [ -n "$rm_line" ] && [ "$rm_line" -lt "$sw_line" ]; then pass=$((pass+1)); echo "PASS 遠端でも切替の直前に見る"; else fail=$((fail+1)); echo "FAIL 遠端の切替の直前の確認が無い"; fi
# 実際に遠端の断片を時刻を替えて動かす（文字列の組み立てと \$ の逃がしまで確かめる）
remote_case() { # name expected_exit hhmm skip
  local name="$1" want="$2" hhmm="$3" skip="$4" snippet got
  snippet=$(sed -n '/^now_hhmm=/,/^fi$/p' "$HERE/deploy-backend.sh" | sed -e 's/\\"/"/g' -e 's/\\\$/$/g' -e "s/\${DEPLOY_SKIP_BACKUP_WINDOW:-0}/$skip/" -e 's/\${JAR_NAME}/x.jar/')
  snippet="date() { echo $hhmm; }; $snippet"
  got=$( (cd "$(mktemp -d)" && bash -c "$snippet" >/dev/null 2>&1); echo $? )
  if [ "$got" = "$want" ]; then pass=$((pass+1)); echo "PASS 遠端: $name"; else fail=$((fail+1)); echo "FAIL 遠端: $name (exit=$got want=$want)"; fi
}
remote_case "01:57→切替える" 0 0157 0
remote_case "02:09→中止（8 進数で落ちない）" 1 0209 0
remote_case "02:13→切替える" 0 0213 0
remote_case "02:03＋明示の飛ばし→切替える" 0 0203 1
echo "pass=$pass fail=$fail"; [ "$fail" = 0 ]
