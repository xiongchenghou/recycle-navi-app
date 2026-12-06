#!/usr/bin/env bash
# fetch-day.sh の振る舞いを、PATH 前置の偽 aws / curl で確かめる（本番へは何もしない）。
# 使い方: bash scripts/pc-trace/fetch-day.test.sh   → 全部 PASS で exit 0
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
LOG="$TMP/calls.log"
# 本番の識別子は infra.env から読む方式になった。テストは偽の値で固定し、手元の infra.env も読ませない
export INFRA_ENV=/dev/null INSTANCE_ID=i-test0000 DEPLOY_BUCKET=test-deploy-bucket

# 偽 aws: 呼び出しを記録。FAKE_STATUS / FAKE_CP_FAIL / FAKE_VERSIONS（残った版の数）/ FAKE_LOV_FAIL で挙動を変える
cat > "$TMP/bin/aws" <<'FAKE'
#!/usr/bin/env bash
echo "aws $*" >> "$FAKE_LOG"
case "$1 $2" in
  "configure export-credentials")
    echo "AWS_ACCESS_KEY_ID=AKIAFAKEFAKEFAKE0000"
    echo "AWS_SECRET_ACCESS_KEY=FAKE-SECRET-SENTINEL-xyz"
    echo "AWS_SESSION_TOKEN=FAKE-TOKEN-SENTINEL-abc" ;;
  "ssm send-command") echo "cmd-0001" ;;
  "ssm get-command-invocation")
    case "$*" in
      *StandardErrorContent*) echo "psql missing" ;;
      *Status*) [ "${FAKE_STATUS_WARN:-0}" = 1 ] && echo "warning: fake cli notice" >&2; echo "${FAKE_STATUS:-Success}" ;;
    esac ;;
  "s3 cp")
    [ "${FAKE_CP_FAIL:-0}" = 1 ] && exit 1
    printf '%s' '{"day":"x"}' > "$4" ;;
  "s3 rm") : ;;
  "s3api list-object-versions")
    [ "${FAKE_LOV_FAIL:-0}" = 1 ] && exit 255
    key=""; prev=""
    for a in "$@"; do [ "$prev" = "--prefix" ] && key="$a"; prev="$a"; done
    n="${FAKE_VERSIONS:-0}"
    if [ "$n" = 0 ]; then echo "None"; else
      line=""; for _ in $(seq 1 "$n"); do line="${line:+$line	}$key"; done
      # 前方一致で拾う別の key（同じ接頭辞）は数えないこと
      printf '%s\t%s\n' "$line" "${key}.other"
    fi
    exit 0 ;;
  "ssm cancel-command") : ;;
esac
exit 0
FAKE
# 偽 curl: 何もしない（本物は EC2 側でだけ動く）
printf '#!/usr/bin/env bash\necho "curl $*" >> "$FAKE_LOG"\n' > "$TMP/bin/curl"
chmod +x "$TMP/bin/aws" "$TMP/bin/curl"

pass=0; fail=0
check() { # name cond(0=ok)
  if [ "$2" = 0 ]; then pass=$((pass+1)); echo "PASS $1"; else fail=$((fail+1)); echo "FAIL $1"; fi
}
run() { # env... -- 引数は固定
  : > "$LOG"; rm -rf "$TMP/out"; mkdir -p "$TMP/out"
  env PATH="$TMP/bin:$PATH" FAKE_LOG="$LOG" FETCH_POLL_SLEEP=0 FETCH_CANCEL_WAIT=0 \
      DB_PASSWORD=DBPASS-SENTINEL-123 DB_URL=jdbc:postgresql://secret-host:5432/x \
      "$@" bash "$HERE/fetch-day.sh" 2026-10-22 "$TMP/out" > "$TMP/stdout" 2>&1
  echo $?
}

# 1) 成功
rc=$(run FAKE_STATUS=Success)
check "成功: 退出 0" $([ "$rc" = 0 ]; echo $?)
check "成功: day.json がある" $([ -f "$TMP/out/day.json" ]; echo $?)
check "成功: 内容が取れている" $(grep -q '"day":"x"' "$TMP/out/day.json"; echo $?)
check "成功: s3 rm を呼んだ" $(grep -q '^aws s3 rm ' "$LOG"; echo $?)
check "成功: send-command を呼んだ" $(grep -q '^aws ssm send-command' "$LOG"; echo $?)
check "成功: 半端な .part が残らない" $([ -z "$(ls "$TMP/out" | grep -v '^day.json$')" ]; echo $?)
# 秘密: ログ・出力・SSM に載るコマンド本体（base64 を展開）のどこにも出ない
cmd_b64=$(grep '^aws ssm send-command' "$LOG" | sed -n 's/.*echo \([A-Za-z0-9+\/=]*\) | base64.*/\1/p')
printf '%s' "$cmd_b64" | base64 -d > "$TMP/remote.sh" 2>/dev/null
check "SSM コマンド本体が復元できる" $([ -s "$TMP/remote.sh" ]; echo $?)
check "DB_PASSWORD の値がログ/出力/リモート本体に無い" $(! cat "$LOG" "$TMP/stdout" "$TMP/remote.sh" | grep -q 'DBPASS-SENTINEL-123'; echo $?)
# セッショントークンは署名付き URL の一部として SSM 引数に載る（署名対象なので避けられない）。秘密鍵そのものは載らない
check "AWS 秘密鍵がログ/出力/リモート本体に無い" $(! cat "$LOG" "$TMP/stdout" "$TMP/remote.sh" | grep -q 'FAKE-SECRET-SENTINEL'; echo $?)
check "セッショントークンは URL の中だけ（出力には出ない）" $(! grep -q 'FAKE-TOKEN-SENTINEL' "$TMP/stdout"; echo $?)
check "リモート: psql 無しなら exit 3 で明示的に落ちる" $(grep -q 'psql missing' "$TMP/remote.sh" && grep -q 'exit 3' "$TMP/remote.sh"; echo $?)
check "リモート: set -x を使わない" $(! grep -q 'set -x' "$TMP/remote.sh"; echo $?)
check "リモート: PGPASSWORD は \$DB_PASSWORD 参照" $(grep -q 'PGPASSWORD="\$DB_PASSWORD"' "$TMP/remote.sh"; echo $?)
check "リモート: SQL は mktemp の一時ファイル・最後に消す（固定名を使わない）" $(grep -q 'SQLF=$(mktemp /tmp/pc-trace-sql.XXXXXX)' "$TMP/remote.sh" && grep -q "trap 'rm -f \"\$SQLF\" \"\$OUTF\"' EXIT" "$TMP/remote.sh" && ! grep -q '/tmp/export-day.sql' "$TMP/remote.sh" && grep -q 'FROM pc_trace_events' "$TMP/remote.sh"; echo $?)
check "リモート: 30 分より古い前回の一時ファイルを最初に消す" $(grep -q "find /tmp -maxdepth 1 .*pc-trace-day\.\*.*-mmin +30 -delete" "$TMP/remote.sh"; echo $?)
check "成功: 残った版を list-object-versions で確かめた（自分の key だけ）" $(grep -q "^aws s3api list-object-versions .*--prefix pc-trace-export/2026-10-22-[0-9a-f]*\.json" "$LOG"; echo $?)
check "成功: 版の完全削除（--version-id）はしない" $(! grep -q -- '--version-id' "$LOG" && ! grep -q -- '--version-id' "$HERE/fetch-day.sh"; echo $?)
check "成功（版なし）: WARN を出さない" $(! grep -q '^WARN' "$TMP/stdout"; echo $?)
check "リモート: 署名付き PUT URL に 900 秒" $(grep -q 'X-Amz-Expires=900' "$TMP/remote.sh"; echo $?)

# 2) SSM が Failed
rc=$(run FAKE_STATUS=Failed)
check "Failed: 退出非 0" $([ "$rc" != 0 ]; echo $?)
check "Failed: day.json が無い" $([ ! -e "$TMP/out/day.json" ]; echo $?)
check "Failed: それでも s3 rm を呼ぶ" $(grep -q '^aws s3 rm ' "$LOG"; echo $?)
check "Failed: s3 cp しない" $(! grep -q '^aws s3 cp ' "$LOG"; echo $?)

# 2b) InProgress のまま上限（壁時計 2 秒）
rc=$(run FAKE_STATUS=InProgress PC_TRACE_POLL_CAP_SEC=2 FETCH_POLL_SLEEP=1)
check "タイムアウト: 退出非 0・day.json 無し" $([ "$rc" != 0 ] && [ ! -e "$TMP/out/day.json" ]; echo $?)
check "タイムアウト: cancel-command を呼んだ" $(grep -q '^aws ssm cancel-command' "$LOG"; echo $?)
check "タイムアウト: s3 rm を 2 回呼んだ" $([ "$(grep -c '^aws s3 rm ' "$LOG")" -ge 2 ]; echo $?)
check "成功時は cancel-command しない" $(run FAKE_STATUS=Success >/dev/null; ! grep -q 'cancel-command' "$LOG"; echo $?)

# 2c) 版本管理の桶で版が残る: day.json は残し、WARN（key と件数）を出して退出 6
rc=$(run FAKE_STATUS=Success FAKE_VERSIONS=2)
check "版あり: 退出 6" $([ "$rc" = 6 ]; echo $?)
check "版あり: day.json は消さず残す" $([ -f "$TMP/out/day.json" ] && grep -q '"day":"x"' "$TMP/out/day.json"; echo $?)
check "版あり: WARN に key と件数 2（別の key は数えない）" $(grep -q '^WARN pc-trace: .*key=pc-trace-export/2026-10-22-[0-9a-f]*\.json versions=2' "$TMP/stdout"; echo $?)
check "版あり: WARN は 1 行だけ・中身を出さない" $([ "$(grep -c '^WARN' "$TMP/stdout")" = 1 ] && ! grep -q 'day":"x' "$TMP/stdout"; echo $?)
check "版あり: s3 rm の後で確かめる" $(awk '/^aws s3 rm /{r=NR} /^aws s3api list-object-versions/{l=NR} END{exit !(r && l && r < l)}' "$LOG"; echo $?)
check "版あり: 取り込み（s3 cp）の後で確かめる" $(awk '/^aws s3 cp /{c=NR} /^aws s3api list-object-versions/{l=NR} END{exit !(c && l && c < l)}' "$LOG"; echo $?)

# 2d) 版を確かめられない（権限など）: day.json は残し、退出 7
rc=$(run FAKE_STATUS=Success FAKE_LOV_FAIL=1)
check "確認不能: 退出 7・day.json あり・WARN あり" $([ "$rc" = 7 ] && [ -f "$TMP/out/day.json" ] && grep -q '^WARN pc-trace: .*確かめられなかった' "$TMP/stdout"; echo $?)

# 2e) SSM 失敗＋版が残る: 退出は 1 のまま（day.json 無し）、WARN は出す
rc=$(run FAKE_STATUS=Failed FAKE_VERSIONS=1)
check "失敗＋版あり: 退出 1・day.json 無し・WARN あり" $([ "$rc" = 1 ] && [ ! -e "$TMP/out/day.json" ] && grep -q '^WARN pc-trace: .*versions=1' "$TMP/stdout"; echo $?)

# 3) ダウンロード失敗
rc=$(run FAKE_STATUS=Success FAKE_CP_FAIL=1)
check "cp 失敗: 退出非 0・day.json 無し・s3 rm あり" $([ "$rc" != 0 ] && [ ! -e "$TMP/out/day.json" ] && grep -q '^aws s3 rm ' "$LOG"; echo $?)

# 5) 状態取得で CLI が stderr に警告を出しても Success と読む（偽のタイムアウトにしない）
rc=$(run FAKE_STATUS=Success FAKE_STATUS_WARN=1 PC_TRACE_POLL_CAP_SEC=2)
check "stderr 警告つき Success: 退出 0・day.json あり" $([ "$rc" = 0 ] && [ -f "$TMP/out/day.json" ]; echo $?)
check "stderr 警告つき Success: 作業ファイルが残らない" $([ -z "$(ls -A "$TMP/out" | grep -v '^day.json$')" ]; echo $?)

# 4) 引数不正
: > "$LOG"
env PATH="$TMP/bin:$PATH" FAKE_LOG="$LOG" bash "$HERE/fetch-day.sh" "bad;day" "$TMP/out" >/dev/null 2>&1
check "日付の形式が不正: 退出非 0・AWS を呼ばない" $([ $? != 0 ] && [ ! -s "$LOG" ]; echo $?)

echo "pass=$pass fail=$fail"; [ "$fail" = 0 ]
