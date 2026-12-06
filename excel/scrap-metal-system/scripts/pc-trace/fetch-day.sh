#!/usr/bin/env bash
# 開単軌跡の当日分を、本番 DB から SSM 経由で取る（EC2 → 一時 S3 → 本機）。使い終わったら S3 側は必ず消す。
# 使い方: scripts/pc-trace/fetch-day.sh YYYY-MM-DD OUT_DIR   → 成功時 OUT_DIR/day.json（失敗時は作らない）
# 🔴 中身は客の資料を原样で含む。DB の接続情報は EC2 上の .env だけが持ち、本機・SSM 引数・出力には出さない。
#
# 退出码:
#   0  成功（day.json あり・S3 に中継物の版が 1 つも残っていない）
#   1  SSM 失敗／タイムアウト／ダウンロード失敗（day.json は作らない）
#   2  引数不正（AWS を呼ばない）
#   6  day.json は取れたが、中継桶（版本管理が有効）に中継物の版が残っている。stderr に WARN（key と件数だけ）
#   7  day.json は取れたが、残った版を確かめられなかった（list-object-versions が失敗）。stderr に WARN
#   ※ 6/7 でも day.json は正しく本機にある。再実行すると桶に別の版が増えるだけなので、再試行しない。
#   ※ 1 の失敗時も版が残っていれば同じ WARN を出す（退出码は 1 のまま）。
# 🔴 版の完全削除（版 ID を指定した delete-object）はここでしない。pc-trace-export/ は生命周期規則 ExpirePcTraceExport（2026-10-24 大王承認・当前 1 日・非当前版 1 日）が約 2 日で消す。
set -euo pipefail

DAY="${1:-}"; OUT_DIR="${2:-}"
[[ "$DAY" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "usage: fetch-day.sh YYYY-MM-DD OUT_DIR" >&2; exit 2; }
[ -n "$OUT_DIR" ] || { echo "usage: fetch-day.sh YYYY-MM-DD OUT_DIR" >&2; exit 2; }

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_FRONT="$HERE/../../frontend/scripts/pc-trace"
export AWS_REGION="${AWS_REGION:-ap-northeast-1}"
# 本番の識別子は公開リポに置かない：~/.config/recycle-navi/infra.env から読む（正本は recycle-navi-private/infra/infra.env）
INFRA_ENV="${INFRA_ENV:-$HOME/.config/recycle-navi/infra.env}"
if [ -f "$INFRA_ENV" ]; then . "$INFRA_ENV"; fi
INSTANCE_ID="${INSTANCE_ID:?infra.env に INSTANCE_ID が無い（recycle-navi-private/infra/infra.env を ~/.config/recycle-navi/ に置く）}"
DEPLOY_BUCKET="${DEPLOY_BUCKET:?infra.env に DEPLOY_BUCKET が無い（recycle-navi-private/infra/infra.env を ~/.config/recycle-navi/ に置く）}"
POLL_SLEEP="${FETCH_POLL_SLEEP:-3}"
POLL_CAP_SEC="${PC_TRACE_POLL_CAP_SEC:-300}"   # 壁時計の上限（既定 5 分）
CANCEL_WAIT="${FETCH_CANCEL_WAIT:-5}"
CMD_ID=""
FINAL=0   # SSM が終端状態を返したら 1

mkdir -p "$OUT_DIR"
RAND="$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
S3_KEY="pc-trace-export/${DAY}-${RAND}.json"
OK=0

# 中継桶は版本管理が有効（2026-10-24 実測）。s3 rm は削除標記を足すだけで、元の版は非現行として残る。
# 残った版（Versions。削除標記は数えない）の数を出す。確かめられなければ空を返す
remaining_versions() {
  local out
  out="$(aws s3api list-object-versions --bucket "$DEPLOY_BUCKET" --prefix "$S3_KEY" \
          --query 'Versions[].Key' --output text 2>/dev/null)" || return 1
  # --prefix は前方一致なので、同じ key の行だけ数える（text 出力は空のとき None）
  printf '%s\n' "$out" | tr '\t' '\n' | grep -cxF "$S3_KEY" || true
}

# 成否を問わず: S3 の中継物を消し、半端なファイルを消す（失敗時は day.json も消す）
cleanup() {
  local rc=$?
  aws s3 rm "s3://${DEPLOY_BUCKET}/${S3_KEY}" --only-show-errors > /dev/null 2>&1 || true
  # 終端を見ないまま抜けた（タイムアウト・Ctrl-C）: 遅れて PUT されないよう取り消し、少し待って再度消す
  if [ -n "$CMD_ID" ] && [ "$FINAL" != 1 ]; then
    aws ssm cancel-command --command-id "$CMD_ID" --instance-ids "$INSTANCE_ID" > /dev/null 2>&1 || true
    sleep "$CANCEL_WAIT"
    aws s3 rm "s3://${DEPLOY_BUCKET}/${S3_KEY}" --only-show-errors > /dev/null 2>&1 || true
  fi
  rm -f "$OUT_DIR/day.json.part" "$OUT_DIR/.poll.err"
  if [ "$OK" != 1 ]; then rm -f "$OUT_DIR/day.json"; fi
  # 版が残っていないかを確かめる（SSM を出す前に落ちた＝何も上げていないときは見ない）
  [ -n "$CMD_ID" ] || exit "$rc"
  local n
  if n="$(remaining_versions)"; then
    if [ "${n:-0}" -gt 0 ]; then
      echo "WARN pc-trace: 中継桶に版が残っている key=${S3_KEY} versions=${n}（s3 rm は削除標記だけ・生命周期規則が約 2 日で消す）" >&2
      [ "$OK" = 1 ] && exit 6
    fi
  else
    echo "WARN pc-trace: 中継桶の残った版を確かめられなかった key=${S3_KEY}（list-object-versions 失敗）" >&2
    [ "$OK" = 1 ] && exit 7
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

echo "== PUT 用の署名付き URL（900 秒）を本機で作る =="
# 凭据は node プロセスの env にだけ渡す（ファイルへは書かない）
CREDS="$(aws configure export-credentials --format env-no-export)"
# bash 3.2 は $( ) の中の case を誤読するので関数に切り出す
presign_put() {
  local k v
  # here-string は bash 3.2 だと一時ファイルを作る（凭据が盤に落ちる）ので pipe で渡す。export はこの subshell 内だけ
  printf '%s\n' "$CREDS" | {
    while IFS='=' read -r k v; do
      case "$k" in
        AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN) export "$k=$v" ;;
      esac
    done
    node "$REPO_FRONT/presignPut.mjs" "$DEPLOY_BUCKET" "$S3_KEY" "$AWS_REGION" 900 PUT
  }
}
PUT_URL="$(presign_put)"
unset CREDS

SQL_BODY="$(cat "$HERE/export-day.sql")"
# EC2 で走らせる中身。set -x を使わず、環境変数の値は表示しない。
# 上げるのは一旦ファイルに書いてから（S3 の PUT は chunked 転送を受けないので Content-Length が要る）。
# 一時ファイルは mktemp（同時に 2 本走っても上書きしない）。cancel-command で trap が走らずに残った
# 前回分（30 分より古い pc-trace-day.* / pc-trace-sql.*）は、次の回の最初に消す。
REMOTE="
command -v psql >/dev/null || { echo 'psql missing' >&2; exit 3; }
find /tmp -maxdepth 1 \( -name 'pc-trace-day.*' -o -name 'pc-trace-sql.*' \) -mmin +30 -delete 2>/dev/null || true
SQLF=\$(mktemp /tmp/pc-trace-sql.XXXXXX)
OUTF=\$(mktemp /tmp/pc-trace-day.XXXXXX)
trap 'rm -f \"\$SQLF\" \"\$OUTF\"' EXIT
cat > \"\$SQLF\" <<'PCTRACE_SQL_EOF'
${SQL_BODY}
PCTRACE_SQL_EOF
set -a; . /opt/scrap-metal/.env 2>/dev/null || { echo '.env load failed' >&2; exit 5; }; set +a
CONN=\"\${DB_URL#jdbc:}\"
PGPASSWORD=\"\$DB_PASSWORD\" psql \"\$CONN\" -U \"\$DB_USERNAME\" -At -v ON_ERROR_STOP=1 -v day=${DAY} -f \"\$SQLF\" > \"\$OUTF\"
[ -s \"\$OUTF\" ] || { echo 'empty export' >&2; exit 4; }
curl -sf -X PUT --upload-file \"\$OUTF\" '${PUT_URL}'
"

echo "== EC2 で書き出して S3 へ PUT（SSM） =="
ENCODED="$(printf '%s' "$REMOTE" | base64 | tr -d '\n')"
CMD_ID="$(aws ssm send-command \
    --instance-ids "$INSTANCE_ID" \
    --document-name AWS-RunShellScript \
    --comment "pc-trace export ${DAY}" \
    --parameters commands="echo $ENCODED | base64 -d | bash -euo pipefail" \
    --query 'Command.CommandId' --output text)"

STATUS=Pending; LAST_ERR=""; GOT_ANY=0; DEADLINE=$((SECONDS + POLL_CAP_SEC))
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  # stderr は別ファイルへ（警告が状態の文字列へ混ざると Success に一致せず偽のタイムアウトになる）
  if STATUS="$(aws ssm get-command-invocation --command-id "$CMD_ID" \
                --instance-id "$INSTANCE_ID" --query 'Status' --output text 2>"$OUT_DIR/.poll.err")"; then
    GOT_ANY=1
  else
    LAST_ERR="$(cat "$OUT_DIR/.poll.err" 2>/dev/null || true)"; STATUS=Pending
  fi
  case "$STATUS" in
    Success) FINAL=1; break ;;
    Failed|Cancelled|TimedOut)
      FINAL=1
      aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" \
          --query 'StandardErrorContent' --output text 2>/dev/null | head -c 300 >&2 || true
      echo >&2
      echo "❌ SSM 失敗: $STATUS" >&2
      exit 1 ;;
  esac
  sleep "$POLL_SLEEP"
done
if [ "$STATUS" != "Success" ]; then
  if [ "$GOT_ANY" = 0 ] && [ -n "$LAST_ERR" ]; then
    echo "❌ SSM の状態を一度も取れなかった: $(printf '%s' "$LAST_ERR" | tr '\n' ' ' | head -c 200)" >&2
  else
    echo "❌ SSM タイムアウト（${POLL_CAP_SEC} 秒）" >&2
  fi
  exit 1
fi

echo "== 本機へ取り込み =="
aws s3 cp "s3://${DEPLOY_BUCKET}/${S3_KEY}" "$OUT_DIR/day.json.part" --only-show-errors
mv "$OUT_DIR/day.json.part" "$OUT_DIR/day.json"
OK=1
echo "✅ $OUT_DIR/day.json（S3 の中継物は終了時に削除し、残った版を確かめる）"
