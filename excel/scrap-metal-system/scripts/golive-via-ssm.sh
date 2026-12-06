#!/usr/bin/env bash
# ============================================================
# 9/1 アーカイブを「ローカル Mac から」実行するための入り口
#
#   ./scripts/golive-via-ssm.sh check     # 今の本番の状態を見る（読むだけ）
#   ./scripts/golive-via-ssm.sh prepare   # dispatcher 停止 + SLIP_NO_FLOOR + 再起動
#   ./scripts/golive-via-ssm.sh dry-run   # 何が退避されるか（何も変えない）
#   ./scripts/golive-via-ssm.sh archive   # 本番実行（ローカルで RESET と打つ）
#   ./scripts/golive-via-ssm.sh verify    # 実行後の確認（読むだけ）
#   ./scripts/golive-via-ssm.sh resume    # アーカイブ後に dispatcher を再開する
#   ./scripts/golive-via-ssm.sh capabilities         # 誰がどの capability を持つか見る
#   ./scripts/golive-via-ssm.sh grant-cash <login_code>  # CASH_FUND_MANAGE を付与
#   ./scripts/golive-via-ssm.sh restore-tax-report 2026-08 2   # 退避側の税理士報告を public へ写す
#
# なぜ要るのか:
#   EC2 は SSH が閉じており（SG は 80/443 のみ）、経路は SSM だけ。
#   「SSM に入ってから打つコマンド」を人が手で貼ると、<b>ローカルの Mac で
#   実行してしまう</b>事故が起きる（2026-09-01 に実際に起きた。幸い
#   /opt/scrap-metal も /tmp/golive もローカルには無く、何も壊れなかった）。
#   この入り口は<b>必ず EC2 側で走る</b>ので、どちらで実行したか迷う余地が無い。
# ============================================================
set -euo pipefail
# 本番の識別子は公開リポに置かない：~/.config/recycle-navi/infra.env から読む（正本は recycle-navi-private/infra/infra.env）
INFRA_ENV="${INFRA_ENV:-$HOME/.config/recycle-navi/infra.env}"
if [ -f "$INFRA_ENV" ]; then . "$INFRA_ENV"; fi
INSTANCE="${INSTANCE_ID:?infra.env に INSTANCE_ID が無い（recycle-navi-private/infra/infra.env を ~/.config/recycle-navi/ に置く）}"
REGION=ap-northeast-1
START_NO=100000
HERE="$(cd "$(dirname "$0")" && pwd)"

run_remote() {  # $1 = EC2 上で走らせたいシェル
  local b64 cid status
  b64=$(printf '%s' "$1" | base64 | tr -d '\n')
  cid=$(aws ssm send-command --instance-ids "$INSTANCE" --region "$REGION" \
        --document-name AWS-RunShellScript \
        --parameters "commands=[\"echo $b64 | tr -d '\\n' | base64 -d | bash\"]" \
        --query "Command.CommandId" --output text)
  printf '   (EC2 で実行中 %s' "$cid" >&2
  while :; do
    sleep 5; printf '.' >&2
    status=$(aws ssm get-command-invocation --command-id "$cid" --instance-id "$INSTANCE" \
             --region "$REGION" --query "Status" --output text 2>/dev/null || echo Pending)
    case "$status" in Success|Failed|Cancelled|TimedOut) break ;; esac
  done
  echo ")" >&2
  aws ssm get-command-invocation --command-id "$cid" --instance-id "$INSTANCE" --region "$REGION" \
      --query "StandardOutputContent" --output text
  local err
  err=$(aws ssm get-command-invocation --command-id "$cid" --instance-id "$INSTANCE" --region "$REGION" \
        --query "StandardErrorContent" --output text)
  [ -n "$err" ] && [ "$err" != "None" ] && { echo "--- stderr ---" >&2; echo "$err" >&2; } || true
  [ "$status" = "Success" ] || echo "⚠️  status=$status" >&2
}

DB_PRELUDE='set -a; . /opt/scrap-metal/.env; set +a
export PGHOST=$(echo "$DB_URL" | sed -E "s#jdbc:postgresql://([^:/]+).*#\1#")
export PGPORT=$(echo "$DB_URL" | sed -E "s#.*:([0-9]+)/.*#\1#")
export PGDATABASE=$(echo "$DB_URL" | sed -E "s#.*/([^?]+).*#\1#")
export PGUSER="$DB_USERNAME" PGPASSWORD="$DB_PASSWORD"'

# 手元のスクリプトを EC2 へ置き直す（毎回やる。EC2 再起動で /tmp は消えるため）
push_script() {
  local b64
  b64=$(base64 < "$HERE/reset-for-golive.sh" | tr -d '\n')
  run_remote "mkdir -p /tmp/golive && printf '%s' '$b64' | base64 -d > /tmp/golive/reset-for-golive.sh && chmod +x /tmp/golive/reset-for-golive.sh && echo \"   スクリプト転送: \$(wc -c < /tmp/golive/reset-for-golive.sh) バイト\"" >&2
}

case "${1:-}" in
  check|verify)
    run_remote "$DB_PRELUDE
echo '=== アーカイブ ==='
psql -tA -c \"SELECT '  スキーマ: '||coalesce(string_agg(schema_name,','),'まだ無い') FROM information_schema.schemata WHERE schema_name LIKE 'archive%'\"
psql -tA -c \"SELECT '  退避した表数: '||count(*) FROM pg_tables WHERE schemaname LIKE 'archive%'\"
echo '=== public: 取引履歴（アーカイブ後は 0 になるはず） ==='
psql -tA -c \"SELECT '  伝票='||(SELECT count(*) FROM slips)||'  明細='||(SELECT count(*) FROM slip_items)||'  出納帳='||(SELECT count(*) FROM cash_ledger_entries)\"
echo '=== public: 残すもの ==='
psql -tA -c \"SELECT '  顧客='||(SELECT count(*) FROM customers)||'  品目='||(SELECT count(*) FROM products)||'  操作員='||(SELECT count(*) FROM operators)||'  星印='||(SELECT count(*) FROM favorite_products)\"
psql -tA -c \"SELECT '  三勘定 accounts='||(SELECT count(*) FROM cash_accounts)||'  states='||(SELECT count(*) FROM cash_account_states)\"
psql -tA -c \"SELECT '  顧客の累計 = 退避基線: 食い違い='||count(*) FILTER (WHERE coalesce(total_transactions,0) IS DISTINCT FROM archived_transactions OR coalesce(total_amount,0) IS DISTINCT FROM archived_amount)||'  基線を持つ顧客='||count(*) FILTER (WHERE archived_transactions > 0) FROM customers\"
echo '=== 採番・前提 ==='
psql -tA -c \"SELECT '  次の伝票番号='||(last_value + CASE WHEN is_called THEN 1 ELSE 0 END) FROM slip_no_seq\"
psql -tA -c \"SELECT '  dispatcher paused='||paused FROM price_dispatcher_state WHERE id=1\"
grep -E '^SLIP_NO_FLOOR' /opt/scrap-metal/.env || echo '  SLIP_NO_FLOOR: 未設定'"
    ;;
  prepare)
    echo "== ① 公開価格 dispatcher を止める =="
    run_remote "$DB_PRELUDE
psql -tA -c \"UPDATE price_dispatcher_state SET paused=TRUE, paused_at=now(), paused_by='golive', reason='9/1 アーカイブ' WHERE id=1\"
psql -tA -c \"SELECT '  paused='||paused||'  未投遞='||(SELECT count(*) FROM price_publish_outbox WHERE status IN ('PENDING','INFLIGHT')) FROM price_dispatcher_state WHERE id=1\""
    echo "== ② 採番の下限を入れて再起動 =="
    run_remote "if grep -qE '^SLIP_NO_FLOOR=' /opt/scrap-metal/.env; then
  echo \"  SLIP_NO_FLOOR は既に在る: \$(grep -E '^SLIP_NO_FLOOR=' /opt/scrap-metal/.env)\"
else
  cp /opt/scrap-metal/.env /opt/scrap-metal/.env.pre-golive-\$(date +%Y%m%d-%H%M%S)
  echo 'SLIP_NO_FLOOR=$START_NO' >> /opt/scrap-metal/.env
  echo '  SLIP_NO_FLOOR=$START_NO を追記した（.env は退避済み）'
fi
systemctl restart scrap-metal
sleep 20
echo -n '  ヘルスチェック: '; curl -s -o /dev/null -w '%{http_code}\n' localhost:8080/api/actuator/health"
    ;;
  capabilities)
    run_remote "$DB_PRELUDE
echo '=== 操作員 ==='
psql -tA -c \"SELECT '  '||login_code||'  '||name||'  role='||role||'  active='||active FROM operators ORDER BY id\"
echo '=== 付与済みの capability ==='
psql -tA -c \"SELECT '  '||login_code||'  '||capability||coalesce('  （取消 '||revoked_at::date||'）','  有効') FROM operator_capabilities ORDER BY login_code, capability\"
echo '=== 9/30 の初期基準に必要な CASH_FUND_MANAGE の保有者 ==='
psql -tA -c \"SELECT coalesce(string_agg('  '||login_code, E'\\n'), '  ★ 誰も持っていない — このままでは 9/30 に初期基準を開始できない') FROM operator_capabilities WHERE capability='CASH_FUND_MANAGE' AND revoked_at IS NULL\""
    ;;
  grant-cash)
    # ------------------------------------------------------------
    # 三勘定現金締め（V71）の初期基準は ADMIN <b>かつ</b> CASH_FUND_MANAGE 保持者
    # でないと開始できない。ADMIN は capability を含意しない（契約 PPS-DEC-010）。
    # 付与する画面は無く、実測でも保有者は 0 人だった（2026-09-01）。
    # 初期基準を開けるのは<b>月末だけ</b>なので、当日に気づくと現場で DB を触る羽目になる。
    # 鍵は login_code（operators.id ではない — リセットで id が振り直されても人に付く）。
    # ------------------------------------------------------------
    CODE="${2:-}"
    if [ -z "$CODE" ]; then
      echo "使い方: $0 grant-cash <login_code>" >&2
      echo "  誰が居るかは: $0 capabilities" >&2
      exit 1
    fi
    echo "== ${CODE} に CASH_FUND_MANAGE を付与する =="
    run_remote "$DB_PRELUDE
psql -tA -c \"SELECT CASE WHEN count(*)=0 THEN '  ❌ そんな login_code の操作員は居ない: ${CODE}' ELSE '  対象: '||string_agg(name||'（role='||role||' active='||active||'）', ', ') END FROM operators WHERE login_code='${CODE}'\""
    printf "続行するには「GRANT」と入力: "
    read -r ans
    [ "$ans" = "GRANT" ] || { echo "中止した"; exit 1; }
    run_remote "$DB_PRELUDE
psql -v ON_ERROR_STOP=1 -tA -c \"INSERT INTO operator_capabilities (login_code, capability, note) SELECT '${CODE}', 'CASH_FUND_MANAGE', '2026-09-01 付与: 9/30 の三勘定 初期基準のため' WHERE EXISTS (SELECT 1 FROM operators WHERE login_code='${CODE}') ON CONFLICT (login_code, capability) DO NOTHING\"
psql -tA -c \"SELECT '  付与後: '||login_code||'  '||capability||'  '||granted_at::date FROM operator_capabilities WHERE capability='CASH_FUND_MANAGE' AND revoked_at IS NULL\""
    ;;
  restore-tax-report)
    # ------------------------------------------------------------
    # 退避スキーマに残った税理士報告の 1 版を public へ写す（scripts/restore-tax-report.sql）。
    # 使い方: $0 restore-tax-report 2026-08 2
    # SQL はファイルのまま base64 で運び、置換だけローカルで済ませる（restore-receivables と同じ理由）。
    # ------------------------------------------------------------
    YM="${2:-}"; VER="${3:-}"
    [[ "$YM" =~ ^[0-9]{4}-[0-9]{2}$ && "$VER" =~ ^[0-9]+$ ]] || { echo "使い方: $0 restore-tax-report <YYYY-MM> <version>" >&2; exit 1; }
    ARCHIVE_SCHEMA="${ARCHIVE_SCHEMA:-archive_20260901}"
    # YM / VER と同じ扱い: sed で SQL へそのまま埋め込むので、形を検めてから使う。
    # 白名単は後端 ArchiveSchemaRegistry と同じ ^archive_\d{8}$。
    [[ "$ARCHIVE_SCHEMA" =~ ^archive_[0-9]{8}$ ]] || { echo "❌ ARCHIVE_SCHEMA='$ARCHIVE_SCHEMA' は archive_YYYYMMDD の形ではない（SQL へ埋め込むので拒否する）" >&2; exit 1; }
    SQLFILE="$HERE/restore-tax-report.sql"
    [ -r "$SQLFILE" ] || { echo "❌ $SQLFILE が読めない" >&2; exit 1; }
    echo "== ${ARCHIVE_SCHEMA} の税理士報告 ${YM} v${VER} を public へ写す =="
    run_remote "$DB_PRELUDE
psql -tA -c \"SELECT '  退避側: '||status||' 生成 '||coalesce(generated_at::text,'-')||' 送付 '||coalesce(sent_at::text,'-') FROM ${ARCHIVE_SCHEMA}.monthly_tax_reports WHERE year_month='${YM}' AND version=${VER}\" 2>&1
psql -tA -c \"SELECT '    '||file_type||'  '||file_name||'  '||octet_length(content)||' bytes' FROM ${ARCHIVE_SCHEMA}.monthly_tax_report_files f JOIN ${ARCHIVE_SCHEMA}.monthly_tax_reports r ON r.id=f.report_id WHERE r.year_month='${YM}' AND r.version=${VER} ORDER BY file_type\" 2>&1
psql -tA -c \"SELECT '  public の同月: v'||version||' '||status||' '||coalesce(generated_at::text,'-') FROM monthly_tax_reports WHERE year_month='${YM}' ORDER BY version\" 2>&1"
    printf '続行するには「RESTORE」と入力: '
    read -r ans
    [ "$ans" = "RESTORE" ] || { echo "中止した"; exit 1; }
    SQL_B64=$(sed -e "s/@@ARCHIVE@@/${ARCHIVE_SCHEMA}/g" -e "s/@@YM@@/${YM}/g" -e "s/@@VER@@/${VER}/g" "$SQLFILE" | base64 | tr -d '\n')
    run_remote "$DB_PRELUDE
mkdir -p /tmp/golive
printf '%s' '$SQL_B64' | base64 -d > /tmp/golive/restore-tax-report.sql
psql -v ON_ERROR_STOP=1 -f /tmp/golive/restore-tax-report.sql 2>&1
echo '--- 写した後の public ---'
psql -tA -c \"SELECT '  v'||version||' '||status||' 生成 '||coalesce(generated_at::text,'-')||' レビュー '||coalesce(reviewed_at::text,'-') FROM monthly_tax_reports WHERE year_month='${YM}' ORDER BY version\" 2>&1
psql -tA -c \"SELECT '    '||f.file_type||'  '||octet_length(f.content)||' bytes' FROM monthly_tax_report_files f JOIN monthly_tax_reports r ON r.id=f.report_id WHERE r.year_month='${YM}' AND r.version=${VER} ORDER BY f.file_type\" 2>&1"
    ;;
  resume)
    echo "== 公開価格 dispatcher を再開する =="
    run_remote "$DB_PRELUDE
psql -tA -c \"SELECT '  再開前: paused='||paused||'  未投遞='||(SELECT count(*) FROM price_publish_outbox WHERE status IN ('PENDING','INFLIGHT')) FROM price_dispatcher_state WHERE id=1\"
psql -tA -c \"UPDATE price_dispatcher_state SET paused=FALSE, paused_at=NULL, paused_by=NULL, reason='9/1 アーカイブ完了により再開' WHERE id=1\"
psql -tA -c \"SELECT '  再開後: paused='||paused FROM price_dispatcher_state WHERE id=1\""
    ;;
  dry-run)
    push_script
    run_remote "cd /tmp/golive && SLIP_NO_FLOOR=$START_NO ./reset-for-golive.sh $START_NO --dry-run 2>&1"
    ;;
  archive)
    echo "⚠️  本番の取引履歴を archive_\$(date +%Y%m%d) へ退避し、public を空にする。"
    echo "    データは同じ DB に残る（削除ではない）。直前に pg_dump も取る。"
    printf '続行するには「RESET」と入力: '
    read -r ans
    [ "$ans" = "RESET" ] || { echo "中止した"; exit 1; }
    push_script
    run_remote "cd /tmp/golive && SLIP_NO_FLOOR=$START_NO ./reset-for-golive.sh $START_NO <<< RESET 2>&1"
    ;;
  *)
    sed -n '3,13p' "$0"; exit 1 ;;
esac
