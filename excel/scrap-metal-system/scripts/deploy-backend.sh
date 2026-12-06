#!/usr/bin/env bash
# ============================================================
# 后端版本化部署脚本(可即时回滚) — 経路は SSM。SSH は使えない
#
# 用法:
#   ./scripts/deploy-backend.sh              # 构建 + 部署当前 HEAD
#   ./scripts/deploy-backend.sh rollback     # 回滚到 .prev_release 记录的上一版本
#   DEPLOY_SKIP_TESTS=revert|emergency DEPLOY_SKIP_TESTS_REASON='…' ./scripts/deploy-backend.sh
#                                            # 一次性不跑测试（只限撤回・紧急修复。见「部署」節）
#
# ⚠️ なぜ SSH ではないのか(この注釈を消さないこと):
#   本番 EC2 のセキュリティグループは 80/443 しか開いておらず、22 番は許可元ゼロ。
#   ssh/scp はネットワーク層で届かないので、叩いても TCP タイムアウトを待つだけになる。
#   EC2 Instance Connect で公開鍵を送っても同じ理由で無駄。
#   事故のときに一番押したいのが rollback なので、そこで数分溶かさないよう
#   経路を SSM に一本化してある。
#
# 前提:
#   - AWS は IAM Identity Center(SSO)。長期アクセスキーは失効済み
#       aws sso login --profile jinwa-admin
#   - EC2 のインスタンスプロファイルに AmazonSSMManagedInstanceCore が付いていること
#   - JAR の転送は S3 の署名付き URL を中継する(EC2 側に S3 権限を足さずに済む)
#   - 切替は releases/ 配下の実体へ symlink を張り替えるだけ。切替直前の実体パスは
#     EC2 の /opt/scrap-metal/.prev_release に記録され、rollback はそれを戻す
# ============================================================
set -euo pipefail

export AWS_PROFILE="${AWS_PROFILE:-jinwa-admin}"
export AWS_REGION="${AWS_REGION:-ap-northeast-1}"
# 本番の識別子（インスタンス ID・バケット名など）は公開リポに置かない。
# 各自の Mac の ~/.config/recycle-navi/infra.env から読む（正本は私有リポ recycle-navi-private の infra/infra.env）
INFRA_ENV="${INFRA_ENV:-$HOME/.config/recycle-navi/infra.env}"
if [ -f "$INFRA_ENV" ]; then . "$INFRA_ENV"; fi
INSTANCE_ID="${INSTANCE_ID:?infra.env に INSTANCE_ID が無い（recycle-navi-private/infra/infra.env を ~/.config/recycle-navi/ に置く）}"
SERVICE="${SERVICE:-scrap-metal}"
REMOTE_DIR=/opt/scrap-metal
# 中継バケット。2026-08-01 の実施はこれを使った。組織側で変わったら環境変数で上書きする
DEPLOY_BUCKET="${DEPLOY_BUCKET:?infra.env に DEPLOY_BUCKET が無い（recycle-navi-private/infra/infra.env を ~/.config/recycle-navi/ に置く）}"
DEPLOY_PREFIX="${DEPLOY_PREFIX:-deploy}"
HEALTH_URL="${HEALTH_URL:-https://api.recycle-navi.co.jp/api/actuator/health}"
KEEP_RELEASES=5

# Java 21 を釘で留める。
# `java` は 21 でも Maven は JAVA_HOME 未設定だと別の JDK を拾いに行く
# (2026-08-08 の実測: Homebrew の JDK 25 を掴み、Lombok 1.18.36 が
#  「TypeTag :: UNKNOWN」で即死した)。デプロイの入口で環境差を消しておく —
# ここを人の shell 設定に任せると、その人の Mac でだけ通る手順書になる。
if [ -z "${JAVA_HOME:-}" ] && [ -x /usr/libexec/java_home ]; then
  JAVA_HOME="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
  export JAVA_HOME
fi
if [ -z "${JAVA_HOME:-}" ]; then
  echo "❌ Java 21 が見つからない。JAVA_HOME を明示して再実行すること" >&2
  exit 1
fi
echo "== JDK: $("$JAVA_HOME/bin/java" -version 2>&1 | head -1) =="

cd "$(dirname "$0")/../backend"

# ---------- 共通 ----------

# 🔴 本番の根盤（/）の空きが少ないまま配るのを止める（2026-10-08 02:00 の事故）。
#   毎晩 02:00 のバックアップが根盤 20GB を満杯にし、health が DOWN になり、SSM が一切動かなくなった。
#   空きが足りない状態で配ると jar を置けない／起動できない／入って直せない。
#   しきい値: 既定 3GB（DEPLOY_MIN_FREE_KB で変更）。SSM が答えない・数字が読めないときは<b>止める</b>（fail-closed）。
#   緊急で外すなら DEPLOY_SKIP_DISK_CHECK=1。
check_disk_free() {
  [ "${DEPLOY_SKIP_DISK_CHECK:-0}" = "1" ] && { echo "⚠️ 根盤の空きの検査を明示的に飛ばした" >&2; return 0; }
  local min_kb="${DEPLOY_MIN_FREE_KB:-3145728}" out free_kb warn_only=0
  # 🔴 rollback は事故のときに最初に押すもの。盤が満杯でも SSM が答えなくても<b>拦さない</b>（警告だけ）
  [ "${DEPLOY_MODE:-}" = "rollback" ] && warn_only=1
  # / と /opt/scrap-metal（別の盤に載っていれば）の小さいほうを見る。SSM は 30 秒で諦める（盤満杯だと答えない）
  out=$(ssm_run "disk free" "df --output=avail -k / /opt/scrap-metal | tail -n +2" 10 2>/dev/null || true)
  free_kb=$(printf '%s\n' "$out" | tr -dc '0-9\n' | grep -E '^[0-9]+$' | sort -n | head -1) || true
  if [ -z "$free_kb" ]; then
    echo "❌ 本番の根盤の空きを読めなかった（SSM が答えない／根盤が満杯の疑い）。" >&2
    echo "   → EC2 コンソールの Get system log に No space left on device が無いか見ること（DEPLOY_SKIP_DISK_CHECK=1 で外せる）" >&2
    [ "$warn_only" = "1" ] && { echo "   （rollback なので警告だけ。続行する）" >&2; return 0; }
    echo "   配らない。" >&2
    exit 1
  fi
  if [ "$free_kb" -lt "$min_kb" ]; then
    echo "❌ 本番の根盤の空きが少ない: $((free_kb / 1024))MB（しきい値 $((min_kb / 1024))MB）。" >&2
    echo "   → /opt/scrap-metal/backups や journal を整理するか、根盤を拡張してから出すこと" >&2
    [ "$warn_only" = "1" ] && { echo "   （rollback なので警告だけ。続行する）" >&2; return 0; }
    echo "   配らない。" >&2
    exit 1
  fi
  echo "== 本番の根盤の空き: $((free_kb / 1024))MB（しきい値 $((min_kb / 1024))MB）=="
}

deploy_jst_hhmm() { TZ=Asia/Tokyo date +%H%M; }

# 🔴 定時バックアップ（02:00 開始・約 10 分＋S3 複製）の最中に再起動しない。
#   2026-10-27 02:03 の配布が pg_dump を殺し、その夜の控えが無いまま誰も気づかなかった（2026-11-06 大王 運維卡）。
#   起動に 1〜2 分かかるので 01:58 から止める（02:00 に起きていないと @Scheduled はその夜の分を飛ばす）。
#   緊急で外すなら DEPLOY_SKIP_BACKUP_WINDOW=1。rollback は事故が先なので止めない。
check_backup_window() {
  [ "${DEPLOY_SKIP_BACKUP_WINDOW:-0}" = "1" ] && { echo "⚠️ バックアップ時間帯の検査を明示的に飛ばした" >&2; return 0; }
  local hhmm
  hhmm=$(deploy_jst_hhmm)
  case "$hhmm" in
    [0-9][0-9][0-9][0-9]) ;;
    *) echo "❌ 時刻を読めなかった（${hhmm}）。配らない。" >&2; exit 1 ;;
  esac
  if [ "$((10#$hhmm))" -ge 158 ] && [ "$((10#$hhmm))" -le 212 ]; then
    if [ "${DEPLOY_MODE:-}" = "rollback" ]; then
      echo "⚠️ 定時バックアップの時間帯（JST ${hhmm}）。rollback なので続行するが、今夜の控えを後で確かめること" >&2
      return 0
    fi
    echo "❌ 定時バックアップの時間帯（JST 01:58〜02:12）。再起動すると pg_dump が死ぬ。02:13 以降に出すこと（JST ${hhmm}）" >&2
    echo "   どうしても出すなら DEPLOY_SKIP_BACKUP_WINDOW=1（その夜の控えは手で取り直す）" >&2
    exit 1
  fi
}

# SSO セッションと SSM Agent の生存を先に確かめる。
# 事故対応中に「無言で待たされる」のが一番損なので、届かないなら即座に言う
# 公開リポジトリへの移行（2026-12）: 本番 jar の sha がこのリポに無いとき、
# 旧私有リポ main@<sha> から取り込んだ「初始导入」コミットに読み替える。
# 標準出力: 比較に使う sha（不明で DEPLOY_ALLOW_UNKNOWN_LIVE=1 のときは空）。戻り値 1 = 止める
resolve_live_sha() {
  local live="$1" imported
  [ -n "$live" ] || return 0
  if git cat-file -e "${live}^{commit}" 2>/dev/null; then printf '%s\n' "$live"; return 0; fi
  imported=$(git log --format=%H --grep="main@${live:0:7}" -n1 2>/dev/null || true)
  if [ -n "$imported" ]; then
    echo "ℹ️ 本番 jar ${live} は旧リポ時代の版。取り込みコミット $(git rev-parse --short "$imported") と同じ中身として比べる" >&2
    printf '%s\n' "$imported"; return 0
  fi
  echo "❌ 本番 jar ${live} はこのリポに無い（旧リポ時代の版で、取り込み元とも一致しない）。差分と迁移の有無を確かめられない。" >&2
  echo "   → 旧リポで main 先端を一度出してから切り替える。中身を自分で確かめた場合だけ DEPLOY_ALLOW_UNKNOWN_LIVE=1 で再実行" >&2
  [ "${DEPLOY_ALLOW_UNKNOWN_LIVE:-0}" = 1 ]
}

preflight() {
  aws sts get-caller-identity > /dev/null 2>&1 || {
    echo "❌ AWS 未ログイン。先に: aws sso login --profile $AWS_PROFILE" >&2
    exit 1
  }
  local ping
  ping=$(aws ssm describe-instance-information \
           --filters "Key=InstanceIds,Values=$INSTANCE_ID" \
           --query 'InstanceInformationList[0].PingStatus' --output text 2>/dev/null || echo None)
  [ "$ping" = "Online" ] || {
    echo "❌ SSM Agent が Online ではない(${ping})。EC2 コンソールで状態を見ること" >&2
    exit 1
  }

  # ⓪ 根盤の空きとバックアップの時間帯（DEPLOY_SKIP_PREFLIGHT の影響を受けない・配る前に必ず見る）
  check_backup_window
  check_disk_free

  # ------------------------------------------------------------------
  # 2026-08-14 に本番で 2 回起きた事故を、ここで機械的に止める。
  # どちらも「気をつける」で防げず、実際に起きた:
  #   ① 作業区に他窓の未完成が残ったまま出て、20 ファイル + Flyway V42 を巻き込んだ
  #      → 移行は適用した瞬間に取り消せない。相手は V43 を書き直すしかなくなった
  #   ② 未 push の HEAD から出て、本番のソースが GitHub に存在しない状態になった
  #      （別の窓が main から出したとき、その後端を 20 分外した）
  # 複数窓が同じ作業区を共有しているので、人の注意力に預けてはいけない。
  # 緊急時は DEPLOY_SKIP_PREFLIGHT=1 で外せる。⚠️ rollback も先頭で preflight を通る（作業区の汚れ・HEAD が先端でない場合は止まる）。
  #   ＝事故のときに作業区が汚れていたら DEPLOY_SKIP_PREFLIGHT=1 を付ける。根盤の空きの検査だけは rollback では警告で済む（DEPLOY_MODE=rollback）。
  # ------------------------------------------------------------------
  [ "${DEPLOY_SKIP_PREFLIGHT:-0}" = "1" ] && { echo "⚠️ preflight を明示的に飛ばした"; return 0; }

  # ① 作業区が汚れていたら止める。**出す物を自分で選んでいない**状態だから
  local dirty
  dirty=$(git status --porcelain | head -30)
  if [ -n "$dirty" ]; then
    echo "❌ 作業区に未コミットがある。このまま出すと他窓の途中の作業を巻き込む:" >&2
    echo "$dirty" | sed 's/^/     /' >&2
    echo "   → 自分のファイルだけ名指しで commit するか、stash してから出すこと" >&2
    echo "   （どうしても出すなら DEPLOY_SKIP_PREFLIGHT=1）" >&2
    exit 1
  fi

  # ② HEAD が origin に無いなら止める。本番のソースが GitHub から復元できなくなる
  git fetch origin --quiet 2>/dev/null || true
  if ! git merge-base --is-ancestor HEAD origin/main 2>/dev/null; then
    echo "❌ HEAD が origin/main に含まれていない。先に push すること。" >&2
    echo "   これを飛ばすと『本番で動いているコードが GitHub に無い』状態になる" >&2
    echo "   HEAD=$(git rev-parse --short HEAD) / origin/main=$(git rev-parse --short origin/main 2>/dev/null || echo none)" >&2
    exit 1
  fi

  # ②-b 🔴 HEAD が origin/main の「先端」かどうかまで見る。
  #     ② は祖先でも通る —— そして<b>祖先を出すのは他窓の配布を巻き戻すこと</b>。
  #     2026-09-20 09:04 に実際にやった: 08:56 に別窓が #213/#214 を出した直後、
  #     こちらは数分前に読んだ自分の HEAD（その祖先）を出し、
  #     「係員を呼ぶを全系統から消す」(裁定 71-7) を本番から<b>消し戻した</b>。
  #     ② は「GitHub に在るか」しか見ておらず、祖先は在るので黙って通っていた。
  #     ⚠️ 直前に読んだ origin/main も古くなる。だから<b>この瞬間に</b> fetch して比べる。
  if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main 2>/dev/null || echo x)" ]; then
    echo "❌ HEAD が origin/main の先端ではない。出すと他窓の配布を巻き戻す。" >&2
    echo "   HEAD=$(git rev-parse --short HEAD) / origin/main=$(git rev-parse --short origin/main)" >&2
    echo "   先端にだけ入っている物（これが本番から消える）:" >&2
    git log --oneline HEAD..origin/main 2>/dev/null | sed 's/^/     /' >&2
    echo "   → git fetch origin && git reset --hard origin/main してから出し直すこと" >&2
    echo "   （本当に古い版へ戻したいなら rollback を使う。それが戻すための道）" >&2
    exit 1
  fi

  # ③ 本番でいま動いている実体を読み、そこから HEAD までに何を出すのかを見せる。
  #    「何を出すか」を人が見ないまま出るのが事故の共通形なので、必ず表示する
  local live_sha range migs
  live_sha=$(ssm_run "read live jar" "readlink -f ${REMOTE_DIR}/app.jar" 2>/dev/null \
               | sed -n 's/.*-\([0-9a-f]\{7,\}\)\.jar$/\1/p' | tr -d '\r\n' || true)
  live_sha=$(resolve_live_sha "$live_sha") || exit 1
  if [ -n "$live_sha" ] && git cat-file -e "${live_sha}^{commit}" 2>/dev/null; then
    range=$(git log --oneline "${live_sha}..HEAD" 2>/dev/null || true)
    echo "== この便で本番へ入るもの（本番 ${live_sha} → HEAD $(git rev-parse --short HEAD)）=="
    if [ -z "$range" ]; then
      echo "   （コミット差分なし）"
    else
      echo "$range" | sed 's/^/   /'
    fi
    # ④ Flyway 移行は取り消せない。含まれるなら明示的な意思表示を要求する
    migs=$(git diff --name-only "${live_sha}..HEAD" -- '*/db/migration/V*.sql' 2>/dev/null || true)
    if [ -n "$migs" ]; then
      echo "🔴 この便には **Flyway 移行** が含まれる（適用したら取り消せない）:" >&2
      echo "$migs" | sed 's|.*/||' | sed 's/^/     /' >&2
      [ "${DEPLOY_WITH_MIGRATION:-0}" = "1" ] || {
        echo "   → 中身を確認したうえで DEPLOY_WITH_MIGRATION=1 を付けて再実行すること" >&2
        exit 1
      }
      echo "   （DEPLOY_WITH_MIGRATION=1 が指定されている。続行する）" >&2
    fi
  else
    echo "⚠️ 本番の現行 jar から commit sha を特定できなかった（live='${live_sha}'）。" >&2
    echo "   差分の提示を省略する — 出す内容は自分で確かめること" >&2
  fi
}

# SSM でリモート実行し、終わるまで待って標準出力を返す。
# send-command は非同期。待たずに次へ進むと「切り替えたつもり」で終わる。
# スクリプトは base64 に包んで渡す —— --parameters のショートハンドはカンマで
# 分割されるため、署名付き URL をそのまま埋めると壊れる
ssm_run() {
  local label="$1" script="$2" max_polls="${3:-100}" cmd_id status encoded
  encoded=$(printf '%s' "$script" | base64 | tr -d '\n')

  cmd_id=$(aws ssm send-command \
      --instance-ids "$INSTANCE_ID" \
      --document-name AWS-RunShellScript \
      --comment "$label" \
      --parameters commands="echo $encoded | base64 -d | bash -euo pipefail" \
      --query 'Command.CommandId' --output text)

  status=Pending
  for _ in $(seq 1 "$max_polls"); do
    status=$(aws ssm get-command-invocation --command-id "$cmd_id" \
               --instance-id "$INSTANCE_ID" --query 'Status' --output text 2>/dev/null || echo Pending)
    case "$status" in
      Success) break ;;
      Failed|Cancelled|TimedOut)
        aws ssm get-command-invocation --command-id "$cmd_id" --instance-id "$INSTANCE_ID" \
            --query 'StandardErrorContent' --output text >&2
        echo "❌ SSM 失敗(${label}): $status" >&2
        return 1 ;;
    esac
    sleep 3
  done
  [ "$status" = "Success" ] || { echo "❌ SSM タイムアウト(${label})" >&2; return 1; }

  aws ssm get-command-invocation --command-id "$cmd_id" --instance-id "$INSTANCE_ID" \
      --query 'StandardOutputContent' --output text
}

# 外形の健康確認。再起動直後は 502 が返るので少し粘る
wait_health() {
  for _ in $(seq 1 30); do
    if curl -sf --max-time 5 "$HEALTH_URL" > /dev/null; then return 0; fi
    sleep 3
  done
  return 1
}

# ---------- 回滚(事故時に最初に叩く。だから先頭に置く) ----------

if [ "${1:-}" = "rollback" ]; then
  DEPLOY_MODE=rollback
  preflight
  echo "== 回滚: .prev_release に記録された JAR へ symlink を戻す =="
  ssm_run "scrap-metal rollback" "
cd $REMOTE_DIR
prev=\$(cat .prev_release 2>/dev/null || true)
if [ -z \"\$prev\" ] || [ ! -f \"\$prev\" ]; then
  echo \"戻し先が無い(.prev_release='\$prev')。releases/ の中身:\"
  ls -t releases/*.jar 2>/dev/null | head -5
  exit 1
fi
cur=\$(readlink -f app.jar 2>/dev/null || true)
if [ \"\$cur\" = \"\$prev\" ]; then
  echo \"すでに \$prev。symlink はそのまま、再起動だけ行う\"
else
  ln -sfn \"\$prev\" app.jar
fi
sudo systemctl restart $SERVICE
echo \"現在の app.jar: \$(readlink -f app.jar)\"
"
  if wait_health; then
    echo "✅ 回滚完了(.prev_release は書き換えない — 二度叩いても同じ版に戻るだけ)"
    echo "   さらに前へ戻すときは releases/ を見て .prev_release を手で書き換えること"
  else
    echo "❌ 回滚したがヘルスチェックが通らない。sudo journalctl -u $SERVICE -n 100 を見る" >&2
    exit 1
  fi
  exit 0
fi

# ---------- 部署 ----------

preflight

HASH=$(git rev-parse --short HEAD)
STAMP=$(date +%Y%m%d-%H%M%S)

# ⓪' 一次性「不跑测试」开关（2026-12-07 裁定 351・方案 v3 2-2a。2-2 落地后整段删除）
#   不带开关 = 和以前一样，打包时跑全量测试。
#   只给两种场合用，值必须是其中一个，并写明理由：
#     DEPLOY_SKIP_TESTS=revert    冻结时已定的撤回（该提交的 5 项必检先在 GitHub 上全绿）
#     DEPLOY_SKIP_TESTS=emergency 题 3 的紧急修复（A 审过；GitHub 恢复后补跑全套并报告）
#     DEPLOY_SKIP_TESTS_REASON='一句话理由（PR 号等）'   ← 必填
#   用了会在 jar 名里留「-notest-」（EC2 releases/ 上永久可见），并打印一行写进发布记录。
SKIP_TESTS="${DEPLOY_SKIP_TESTS:-}"
NOTEST_TAG=""
if [ -n "$SKIP_TESTS" ]; then
  case "$SKIP_TESTS" in
    revert|emergency) ;;
    *) echo "❌ DEPLOY_SKIP_TESTS は revert か emergency だけ（今: '${SKIP_TESTS}'）" >&2; exit 1 ;;
  esac
  [ -n "${DEPLOY_SKIP_TESTS_REASON:-}" ] || { echo "❌ DEPLOY_SKIP_TESTS を使うときは DEPLOY_SKIP_TESTS_REASON（理由）が必須" >&2; exit 1; }
  NOTEST_TAG="notest-"
fi
JAR_NAME="app-${STAMP}-${NOTEST_TAG}${HASH}.jar"
S3_KEY="${DEPLOY_PREFIX}/${JAR_NAME}"

if [ -n "$SKIP_TESTS" ]; then
  echo "⚠️ == 构建 ${JAR_NAME}(测试跳过・一次性开关 ${SKIP_TESTS}) =="
  echo "📝 发布记录用: skip-tests=${SKIP_TESTS} sha=$(git rev-parse HEAD) jar=${JAR_NAME} reason=${DEPLOY_SKIP_TESTS_REASON}"
  mvn -q clean package -DskipTests
else
  echo "== 构建 ${JAR_NAME}(测试不跳过) =="
  mvn -q clean package
fi
LOCAL_JAR=$(ls target/scrap-metal-backend-*.jar | head -1)

# md5 コマンドは macOS と Linux で違う
if command -v md5 > /dev/null 2>&1; then
  LOCAL_MD5=$(md5 -q "$LOCAL_JAR")
else
  LOCAL_MD5=$(md5sum "$LOCAL_JAR" | cut -d' ' -f1)
fi

echo "== S3 に中継(署名付き URL、1 時間有効) =="
aws s3 cp "$LOCAL_JAR" "s3://${DEPLOY_BUCKET}/${S3_KEY}" --only-show-errors
# 途中で落ちても中継ファイルを残さない
trap 'aws s3 rm "s3://'"${DEPLOY_BUCKET}"'/'"${S3_KEY}"'" --only-show-errors > /dev/null 2>&1 || true' EXIT
URL=$(aws s3 presign "s3://${DEPLOY_BUCKET}/${S3_KEY}" --expires-in 3600)

# ビルド中に時間帯へ入ることがあるので、再起動の直前にもう一度見る
check_backup_window
echo "== EC2 に取得させ、symlink を張り替えて再起動 =="
ssm_run "scrap-metal deploy ${JAR_NAME}" "
cd $REMOTE_DIR
mkdir -p releases
curl -fsS -o \"releases/${JAR_NAME}\" '${URL}'
got=\$(md5sum \"releases/${JAR_NAME}\" | cut -d' ' -f1)
if [ \"\$got\" != \"${LOCAL_MD5}\" ]; then
  rm -f \"releases/${JAR_NAME}\"
  echo \"md5 不一致(期待 ${LOCAL_MD5} / 実際 \$got)。切替えずに中止\"
  exit 1
fi
chmod 644 \"releases/${JAR_NAME}\"
# 🔴 ダウンロードに時間がかかっても再起動を時間帯へ落とさない（これが最後の確認。門の範囲は check_backup_window と同じ）
now_hhmm=\$(TZ=Asia/Tokyo date +%H%M)
if [ \"${DEPLOY_SKIP_BACKUP_WINDOW:-0}\" != \"1\" ] && [ \"\$((10#\$now_hhmm))\" -ge 158 ] && [ \"\$((10#\$now_hhmm))\" -le 212 ]; then
  echo \"定時バックアップの時間帯（JST \$now_hhmm）。切替えずに中止。02:13 以降に出し直すこと\"
  rm -f \"releases/${JAR_NAME}\"
  exit 1
fi
# 切替の前に「今動いている実体」を控える —— これが rollback の戻し先になる
readlink -f app.jar > .prev_release 2>/dev/null || true
ln -sfn \"\$PWD/releases/${JAR_NAME}\" app.jar
sudo systemctl restart $SERVICE
# 古い版を掃除。ただし .prev_release が指す実体だけは残す(戻し先を消さない)
keep=\$(cat .prev_release 2>/dev/null || true)
ls -t releases/app-*.jar | tail -n +$((KEEP_RELEASES + 1)) | while read -r old; do
  if [ \"\$PWD/\$old\" != \"\$keep\" ]; then rm -f \"\$old\"; fi
done
echo \"現在の app.jar: \$(readlink -f app.jar)\"
echo \"rollback 先: \$(cat .prev_release 2>/dev/null || echo none)\"
"

echo "== 健康检查 =="
if wait_health; then
  echo "✅ 部署成功: $JAR_NAME"
else
  echo "⚠️ 健康检查失败。すぐに: ./scripts/deploy-backend.sh rollback" >&2
  exit 1
fi
