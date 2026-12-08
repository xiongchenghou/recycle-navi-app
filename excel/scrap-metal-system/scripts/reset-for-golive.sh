#!/usr/bin/env bash
# ============================================================
# Web 正式運用の開始にあたり、取引履歴をアーカイブへ退避して public から隠す
#
# 大王裁定 2026-09-01: 「削除」ではなく<b>アーカイブして隠す</b>。
# 取引履歴は同じ DB の archive_YYYYMMDD スキーマへ丸ごと移す。画面・API・統計は
# public しか見ないので業務上は消えたのと同じだが、データは1行も失われない
# （帳簿保存法 7 年に対して、pg_dump ファイル1個だけに賭けない）。
#
#   ./scripts/reset-for-golive.sh 100000            # 本番（確認プロンプトあり）
#   ./scripts/reset-for-golive.sh 100000 --dry-run  # 何が消えるかだけ見る
#   ./scripts/reset-for-golive.sh 100000 --local    # ローカル(本番ミラー)で予行
#
# 何を public に残すか（＝アーカイブへ移さないもの）:
#   - customers … 8,900件超の顧客台帳。オーナー指示
#   - products / product_categories とその周辺 … 品目マスタ。オーナー指示
#   - operators … 操作員 7 名。<b>大王裁定 2026-09-01 で残す側へ移した</b>。
#     取引履歴ではなく人の名簿であり、かつ product_price_relations が
#     NOT NULL REFERENCES operators(id) で参照しているため、消すと TRUNCATE が
#     外部キーで止まる（CASCADE を付けない方針なので事故ではなくエラーになる）。
#     パスワード・PIN は<b>現状のまま据え置き</b>（大王裁定）。
#   - flyway_schema_history … 消すと次回起動でマイグレーションが全部再実行される
#   それ以外は「一覧を書き並べる」のではなく<b>除外リストの補集合</b>を退避+TRUNCATE する。
#   将来テーブルが増えても取りこぼさないため。逆に残したいものが増えたら KEEP に足す。
#   （KEEP 漏れは ResetKeepListGuardTest が全移行ファイルを走査して機械で止める）
#
# 何が消えないか（消したように見えて戻ってくるもの）:
#   経費分類（expense_categories）は DataInitializer が「空なら初期値を入れる」ため、
#   次回起動で 16 件が自動で戻る。空のままにはならない。
#   品目・分類・会社設定・<b>操作員</b>は KEEP に入っているので、そもそも空にならない
#   ＝ DataInitializer の埋め戻しも発火しない。
#   ⚠️ 操作員を KEEP へ移したので、<b>パスワードも PIN も現状のまま</b>。
#   「上線時に全員リセットされる」という以前の前提はもう成り立たない（大王裁定）。
#   ただし JWT の世代は +1 するので、ログイン中のセッションは一度だけ切れる
#   （同じパスワードで入り直せばよい）。
#
# なぜ CASCADE を使わないか:
#   CASCADE は「消し忘れたテーブル」を黙って巻き込む。customers を参照している
#   invoices / customer_events / customer_billing_rules を消し忘れた場合、
#   CASCADE 付きなら customers ごと消えかねない。付けなければ PostgreSQL が
#   エラーで止まる — 事故の代わりにエラーが出るほうが遥かに良い。
# ============================================================
set -euo pipefail

START_NO=""
DRY_RUN=false
LOCAL=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --local)   LOCAL=true ;;
    *)         START_NO="$arg" ;;
  esac
done

if ! [[ "$START_NO" =~ ^[0-9]+$ ]] || [ "$START_NO" -lt 1 ]; then
  echo "使い方: $0 <開始伝票番号> [--dry-run] [--local]" >&2
  echo "  例: $0 100000              # 本番に実行" >&2
  echo "      $0 100000 --dry-run    # 何が消えるかだけ見る" >&2
  echo "      $0 100000 --local --dry-run  # ローカルで予行" >&2
  exit 1
fi

if [ "$LOCAL" = true ]; then
  PGHOST=localhost; PGPORT=5432; PGUSER=postgres
  # 予行のときは複製した DB を指せるようにしておく。ローカルの scrapmetaldb は
  # 他の作業セッションと共用しているので、そこを消すと巻き添えになる。
  PGDATABASE="${RESET_DB:-scrapmetaldb}"
  export PGPASSWORD=postgres
  LABEL="ローカル(本番ミラー)"
else
  ENVFILE=/opt/scrap-metal/.env
  [ -r "$ENVFILE" ] || { echo "❌ ${ENVFILE} が読めない。EC2 上で実行しているか確認" >&2; exit 1; }
  set -a; . "$ENVFILE"; set +a
  PGHOST=$(echo "$DB_URL" | sed -E 's#jdbc:postgresql://([^:/]+).*#\1#')
  PGPORT=$(echo "$DB_URL" | sed -E 's#.*:([0-9]+)/.*#\1#')
  PGDATABASE=$(echo "$DB_URL" | sed -E 's#.*/([^?]+).*#\1#')
  PGUSER="$DB_USERNAME"; export PGPASSWORD="$DB_PASSWORD"
  LABEL="本番"
fi
export PGHOST PGPORT PGUSER PGDATABASE

psql -tA -v ON_ERROR_STOP=1 -c 'SELECT 1' > /dev/null || { echo "❌ DB に繋がらない" >&2; exit 1; }

# 採番の下限（app.slip.no-floor / SLIP_NO_FLOOR）が開始番号と一致しているか。
# 後端は「伝票が0件になった状態で末尾を物理削除したとき」だけこの値まで序列を戻す。
#   未設定(0) → 戻す先が判らないので序列に触れない。消した番号は欠番のまま残る。
#   値がズレている → 番号帯そのものがそこへ移動する（旧 38850 固定と同じ事故）。
# リセット後に気づいても手遅れ（誰も覚えていない）ので、データを消す前にここで落とす。
# 本番の .env は上で source 済みなので、値があればそのまま見える。
if [ "${SLIP_NO_FLOOR:-}" != "$START_NO" ]; then
  echo "❌ SLIP_NO_FLOOR が開始番号と一致していない（現在: '${SLIP_NO_FLOOR:-未設定}' / 必要: '$START_NO'）" >&2
  if [ "$LABEL" = "本番" ]; then
    echo "   $ENVFILE に次の1行を足し、バックエンドを再起動してから、このスクリプトをやり直すこと:" >&2
    echo "     SLIP_NO_FLOOR=${START_NO}" >&2
    [ "$DRY_RUN" = true ] || exit 1
  else
    echo "   （ローカル予行のため続行する。本番では中断する）" >&2
  fi
fi

# 残すもの。「消すと初期状態に戻る」ものは消してよいが、
# 「消すと二度と戻らない」ものは残す — それは初期化ではなく破壊だから。
#   customers                … 顧客台帳。オーナー指示で唯一残す業務データ
#   flyway_schema_history    … 消すとマイグレーションが全部再実行される
#   expense_accounts /
#   expense_account_aliases  … 経費の受控科目(V11)。**マイグレーションの中で INSERT され、
#                              DataInitializer は入れ直さない**。flyway_schema_history を
#                              残す以上 Flyway も再実行されないので、消すと恒久的に空になり
#                              経費入力そのものが使えなくなる
#   price_alert_configs      … 同上（V1 でシード、再投入経路なし）
#   notification_settings /
#   common_remarks           … どちらもシード経路が無い設定。消しても自動では戻らない
#   products /
#   product_categories       … 品目マスタと単価表。オーナー指示で残す。
#                              消すと DataInitializer が「初期シード56件・コード内の既定単価」を
#                              入れ直すだけで、現に使っている品目と単価は戻らない
#                              （本番は66件。単価を全部打ち直すことになる）。
#                              品目は分類を参照しているので product_categories も一緒に残す
# 操作員・会社設定・経費分類は DataInitializer が空なら入れ直すので、ここには入れない。
# 相場の観測記録（競合価格・市場価格）は日々積み上がる実績なので消す —
# 「商品価格表」＝ products の単価であって、相場の履歴ではない。
# （相場3表の削除はオーナー確認済み 2026-08-02: 「不要，可以删除」）
#   price_history            … ⚠ 2026-08-02 の「相場3表は消す」から<b>この表だけ外した</b>
#                              （Codex 審査 #8）。V44 以降、この表は相場の観測ではなく
#                              <b>受控 60 の正式な改価監査</b>（単品・一括・Excel 取込の全経路が
#                              writeControlledPriceHistory で書く不可変履歴）。公開価格の
#                              「なぜこの値になったか」を後から争える唯一の記録なので残す。
#                              競合価格・市場価格の 2 表は従来どおり消える
#   expense_ledger_opening   … 経費一覧の繰越の起点（V142・税理士 CSV）。業務設定なので残す（消すと経費繰越が Web の累計に戻る）
#   company_settings         … 会社名・スローガン・**ロゴ画像・印章画像**。DataInitializer は
#                              「空なら入れ直す」が、入れ直すのは<b>コード内の既定値だけ</b>で
#                              画像は含まれない（initializeCompanySettings に logoImage /
#                              stampImage の指定が無い）。本番実測(2026-08-04): ロゴ 32,570字 /
#                              印章 88,514字 / 社名「仁和商事(株)」/ スローガン
#                              「日本最もすごいスクラップ屋さんだよね！」— 全て既定値と違う。
#                              消すと伝票の印刷面から会社の顔が消え、二度と自動では戻らない
#   customer_merges /
#   customer_former_identities … 顧客統合(名寄せ)の監査と旧識別情報。customers を残す以上、
#                              その顧客が「どう統合されたか」も残さないと辻褄が合わない。
#                              旧車号の遡及検索(CustomerService.resolveFormerIdentityHits)が
#                              読む表でもある。43行ずつしかない
#   customer_identity_exclusions … P0 B「別の方」の記録（この証件の人はその旧い客ではない）。
#                              customers を残す以上、消すと同じ人が来るたびにまた聞かれる（学習の成果）
#   operator_ui_prefs … 操作員ごとの画面の好み（V153）。操作員（operators）を残すので好みも残す。
#   counter_screen_settings … OCR 画面録画の開関と容量の予約（V156・単一行）。管理者が決めた設定なので残す。
#   counter_voice_cue_settings … OCR 音声案内の句ごとの開関（V165）。管理者が決めた設定なので残す（消すと切った句が全部鳴り出す）。
#   counter_voice_set … OCR の声の人（案内・スロット日英・V188 仮番）。管理者が決めた設定なので残す。
#   counter_voice_familiar_settings / counter_voice_familiar_overrides / counter_voice_page_seen … OCR の熟練モード（V186 仮番）。管理者の門槛・店員と管理者が決めた人ごとの固定・客がもう聞いた案内の版なので残す（customers を残す以上、消すと熟客に急に全部鳴り出す）。
#   counter_slot_settings … 明細待ちスロットの開関・軽トラの kg（V190 仮番・単一行）。counter_slot_bands … 金額の段ごとの率（同）。管理者が決めた設定なので残す。抽選（counter_slot_draws）と草稿合計（counter_slot_draft_totals）は受付に従属するので消える側。
#   counter_perk_categories / counter_perks / counter_perk_settings … 5 万以上の特典の分類・品（写真・名前の声）・開場動画（V181）。管理者が登録したマスタと設定なので残す（消すと特典の盆が空になる）。
#   counter_print_settings / counter_print_settings_history … 受付（買取）の伝票を刷る時機（署名後／確認後・V230 仮番・単一行）と変更の記録。管理者が決めた設定なので残す（消すと既定の「署名後」へ戻り、誰がいつ変えたかも消える）。
#   id_name_cleanup_20261027 … 証件氏名の掃除（V183 仮番）で改める前の値。戻すための唯一の控え（customers・写しを残す以上、残す）
#   excel_sale_ledger_imports / excel_sale_ledger_rows … 売鉄記録 Excel の取込（V175 仮番）。大王の台帳から一度きりで入れた本物の販売記録（消すと月報の販売が「未取込」に戻る）。
#   excel_buyer_aliases … Excel の会社名 → 買主の対応（V236 仮番・裁定 307）。人が画面で一度だけ結んだもの（消すと全社が「買主が分からない」に戻る）。受け取った行・送信・設定の記録（excel_sale_*）は伝票に従属するので消える側。
#   product_selector_templates / _versions / _events … 商品選択の模板（V201 仮番・裁定 201）。全店共用の並びと全部の版・誰が何をしたか。
#                              版と記録は DB が TRUNCATE を拒む（追記のみ）ので、消える側に入れるとリセットそのものが止まる。
#   business_monthly_targets   … 月の仕入目標（V174 仮番）。管理者が決めた数字なので残す（消すと日報が「目標 未設定」に戻る）。
#   counter_intake_unattached_reviews … 証件の挂け漏れを操作員が「別の方」と判断した控え（V154・大王 2026-10-12）。
#                              受付と証件の預かりを残す以上、消すと同じ受付がデータ健康にまた出て、また判断させる
#   customer_deletion_audit … 顧客を消した控え（誰が・いつ・どこから・誰を・V148）。消した顧客は
#                              もう戻らないので、控えまで消すと「誰がいつ消したか」が二度と分からない
#   ── 公開価格の主源（V42）──
#   ここは「消すと二度と戻らない」の代表格。稳定 ID・対応・publication・revision の
#   予約と欠番・Outbox の生バイト・投遞試行・回執・完了した Excel 取込・
#   消費済み grant の最小再送束縛・モード監査は<b>全部 durable</b>（契約 PPS-DEC-010）。
#   - 消すと revision の連続性が失われ、官网の active revision と辻褄が合わなくなる
#   - 欠番の理由が消えると「説明できない番号」が残る（監査として無意味になる）
#   - 回執を消すと回滚の目標を選べなくなる（「官网で生きた版」の根拠がそれしかない）
#   - operator_capabilities は login_code 鍵。operators は TRUNCATE されるが、
#     権限そのものは人に付いているので残す（消すと上線後に誰も発布できない）
#   - pin_policy は<b>会社の安全方針</b>（どの画面を PIN で守るか・無操作で施錠する秒数・
#     PIN の寿命）。消すと上線初日に保護がゼロの状態で開くことになるので残す。
#   ⚠️ 未使用の grant（excel_price_grants）は<b>意図的に KEEP に入れない</b> ——
#      ephemeral なので消えてよい。消費済みの束縛（excel_price_grants_consumed）だけ残す。
#   ── V45〜V70 で増えた分（2026-09-01 に追加。大王裁定）──
#   この一覧は 2026-08-05 に V44 時点で書かれたまま止まっており、本番が V70 まで
#   進む間に生えた表が<b>既定で消える側に落ちていた</b>。補集合方式の代償なので、
#   気づいた分をここで拾う（見落としの再発は ResetKeepListGuardTest が全移行走査で止める）。
#   - product_website_images（V68） … 官网に載せている商品の実物写真。BYTEA 実体。
#     消すと上げ直すしかない。大王の「商品情報は残す」に含まれる
#   - product_price_relations / _audit（V55） … 商品間の価格連動（この品目はあの品目の
#     何掛け、という業務設定）とその監査。同上。
#     ⚠️ この2表が operators を NOT NULL 参照しているので、operators も KEEP に居ないと
#     TRUNCATE が外部キーで止まる（CASCADE を付けない方針＝事故ではなくエラーになる）
#   - competitor_product_mappings（V65） … 同業他社の品目とうちの品目の対応。
#     <b>大王が1件ずつ確認した結果</b>で、推測では作り直せない。
#     競合の価格そのもの（competitor_prices）は毎日取り直すので従来どおり退避+消去
#   - website_price_center_{item_status,product_status,sync_state,audit}（V53/V54/V67）
#     … 品目ごとに「今どこまで官网へ投影済みか」。消すと画面が全品目「未同期」に見え、
#     一巡し直すまで正しい状態に戻らない（官网側の表示価格そのものには影響しない）
#   - operator_profiles（V50） … 操作員の人事档案。operators を残すので id も繋がる
#   - favorite_products … お気に入り品目（星印）。<b>取引履歴ではなく使い勝手の設定</b>で、
#     参照先の operators も products も KEEP に居る。消す理由が「operators を
#     TRUNCATE するから」だけだったので、その前提が消えた以上そのまま残す
#     （消すと上線初日に全員が星を付け直すことになる）
#   ── V71 三勘定現金締め（2026-08-31 深夜に本番稼働。当窓は 09-01 に合流して把握）──
#   ⚠️ この 25 表は<b>移行が INSERT で植えた seed</b>と<b>運用で増える履歴</b>が混在する。
#   seed 側は DataInitializer が一切触らない（実測 0 命中）ので、消すと
#   <b>Flyway は適用済み移行を二度と流さない＝再生経路がゼロ</b>になる。
#   - cash_accounts … 三勘定の定義そのもの（SAFE_RESERVE / PURCHASE_DRAWER /
#     PETTY_CASH の 3 行。CHECK 制約で他の値を作れない）。消すと勘定が無くなり
#     現金締めが丸ごと動かなくなる
#   - cash_account_states … 勘定ごとの last_event_seq / version / 現保管者。
#     <b>seq を巻き戻さないために残す</b>（publication_revision_counter と同じ理由 ——
#     払い出し済みの番号を再利用しない）。履歴側 cash_events は退避するので、
#     新しい事象は続きの番号から始まる
#   - cash_restricted_custody_state … 同じく singleton の採番カーソル
#   - cash_schema_migration_audit … V60 移行が「何行を・どのハッシュで」変換したかの
#     事実。移行は一度きりなので消したら二度と作れない
#   - cash_custody_handovers … <b>本番 0 行の空表だが KEEP に置く</b>。保管者の引き継ぎ
#     記録で本来は履歴側だが、上の cash_account_states が pending_custody_handover_id
#     で参照している。<b>残す表が消す表を参照していると TRUNCATE が外部キーで止まる</b>
#     ので、参照される側もこちらへ寄せる（残しても空表が1つ増えるだけ）。
#     子の cash_custody_handover_actions は退避側のままでよい —— 参照の向きが
#     「消す側 → 残す側」なので TRUNCATE を妨げない
#   ⚠️ cash_legacy_close_snapshots / cash_legacy_total_repairs は<b>退避側</b>に置く ——
#      seed だが中身は<b>旧 daily_cash_counts の写し</b>で、両表とも
#      NOT NULL REFERENCES daily_cash_counts(id) を持つ。本体を退避するのに写しだけ
#      public に残すと外部キーで TRUNCATE が止まり、かつ本体の無い写しが宙に浮く。
#      アーカイブへ一緒に移せば参照関係ごと保存される（消滅ではない）。
#   ⚠️ 逆に daily_stats・competitor_daily_report_log は<b>意図的に退避+消去</b>する ——
#      前者は伝票からの派生集計、後者は日次レポートの送信ログで、どちらも再生成できる。
#   ── V73 身分証（運転免許証）写し ──
#   - customer_id_documents … 写しの画像そのもの（BYTEA）。<b>顧客情報の一部</b>で、
#     消せば古物営業法の本人確認記録が失われ、客一人ずつ免許証を出し直してもらう以外に
#     戻す手が無い。画像を持つ表としては product_website_images と同じ扱い
#   - customer_id_document_intake … 顧客がまだ決まっていない写しの預かり（V77）。
#      画像の実体は customer_id_documents と同じで、失うと客一人ずつ出し直してもらう以外に無い。
#      「一時的な行だから消してよい」に見えるが、§2.5 が「成約せず帰った客の画像は
#      預かりに残す（次回来たとき紐付け）」と裁定しているので一時表ではない。
#   - counter_visit_verifications / slip_visit_verifications / slip_visit_verification_audit (V129候補)
#     本次に実際に確認した事実・正式単の凍結控え・差替前の監査証拠。再生成できず、
#     受付/取引を退避しても商用核验の帰属と操作員の責任は消してはいけないので KEEP。
#   - customer_id_document_audit … 誰がいつ写しを見た・消したかの監査。
#     <b>閲覧の記録は本体より長く要る</b>ので、本体を残す以上こちらも残す
#   ⚠️ customer_id_scan_jobs / scanner_agent_heartbeat は<b>退避+消去</b>する ——
#      前者は 3 分で失効する一時的な作業行、後者は単一行の生存痕跡で次のポーリングが
#      書き直す。どちらも消えても復元する対象が無い。
#      なお customer_id_documents.scan_job_id に<b>外部キーは張っていない</b> ——
#      張ると「残す表が消す表を参照」になり、下の向き検査で止まる。
#   - postal_addresses（V112・便4）… <b>KEEP</b>。日本郵便の郵便番号データ 124,496 行。
#      業務データではないので消しても失われる物は無く、PostalAddressImporter が
#      <b>次の起動で入れ直す</b>。それでも KEEP にするのは、リセット後に後端を
#      再起動するまでの間、住所の選択が<b>黙って空になる</b>から ——
#      画面には「見つかりません」としか出ず、原因が郵便番号データの不在だと誰も気づけない。
#      消す理由が無く、残す理由が在る側。
#   - id_document_ocr_provider（V92・単一行）… <b>KEEP</b>。会社が選んだ読み取りエンジン
#      （anthropic / google）は業務データではなく設定。scanner_agent_config と同じ扱いで、
#      リセットで既定へ戻すと「切り替えたはずなのに元に戻っている」になる。
#      ⚠️ 表を空にすると初期行ごと消える —— サービスは既定へ倒して読み取り自体は続けるが、
#      画面は「設定が読めません」を出す。消してよい理由が無い。
#   - counter_signature_revisions（V155・#853）… <b>KEEP</b>。署名後に客が資料を直して無効にした署名の控え
#      （署名画像・署名した申告・同意の時刻と文案版）。counter_signatures と同じく本人確認の法定の証拠なので消さない。
#   - scale_settings（V176・単一行）… <b>KEEP</b>。秤の自動読取の開関と切り下げ単位。管理者が決めた設定で、
#      表を空にすると初期行ごと消え、開関が読めなくなる。scale_takes（取り入れ記録）は伝票に従属するので消える側。
#   - emergency_lockdown / emergency_lockdown_events（V219〔仮番〕・緊急ロック）… <b>KEEP</b>。単一行の状態表は
#     消えると状態が読めず全要求が 503 になる。ロック中にリセットしてもロックは解けない（解くのは特別アカウントだけ）。
#     押した／解いた記録は再生成できない監査。emergency_recovery_codes は大王が金庫に入れた紙と対で、消すと紙が無効になる
#   - operator_login_events / operator_change_events / operator_former_names（V222〔仮番〕・操作員管理 305）… <b>KEEP</b>。
#     誰がいつどの端末で入ったか・誰が誰を停止／役割変更したか・旧い名前は再生成できない監査（operators も KEEP）。
#     ログイン記録が消えると全端末が「新しい端末」に見え、Slack へ一斉に知らせが飛ぶ。量は保持期間の掃除が抑える
#   - retention_watch_customers / retention_candidate_reviews / retention_contacts / competitor_quote_reports
#     / retention_absence_episodes（「離れそうな方」に入った記録＝「戻ってきた」の数の元）
#     （V223〔仮番〕・裁定 306 引き留め）… <b>KEEP</b>。店員が付けた札・候補への答え（「いいえ」を消すとまた候補に出る）・
#     連絡の記録・客から聞いた相手の店頭価格。人が積んだ記録で再生成できない。retention_alert_log（朝の Slack の
#     1 日 1 通の控え）は消える側 —— competitor_daily_report_log と同じく翌朝また判定し直すだけ。
#   - price_notify_consents / price_notify_consent_events（V228〔仮番〕・裁定 306 第③便）… <b>KEEP</b>。
#     客本人の同意・断り・店員の停止の記録。消すと断った客にまた聞いてしまい、同意の証拠も消える。
#   - off_slip_charge_types（V184）… <b>KEEP</b>。別収費用（ゴミ代など）の種類と既定単価。管理者が決めたマスタで、
#      products と同じく残す。slip_off_charges（伝票ごとの行）は伝票に従属するので消える側（伝票と一緒に退避）。
KEEP="'slip_source_identities','customers','flyway_schema_history','expense_accounts','expense_account_aliases','price_alert_configs','notification_settings','notification_deliveries','common_remarks','products','product_categories','price_history','product_tax_material_audit','company_settings','scanner_agent_config','id_document_ocr_provider','customer_merges','customer_former_identities','customer_identity_exclusions','public_price_items','controlled_products','controlled_price_state','public_price_mapping_versions','public_price_mappings','public_price_candidates','public_price_candidate_items','public_price_previews','public_price_publications','public_price_publication_items','publication_revision_counter','publication_revision_reservations','publication_head','price_publish_outbox','price_publish_delivery_attempts','price_publish_receipts','price_publish_error_receipts','price_shadow_receipts','price_shadow_state','website_active_state_snapshots','website_active_state_current','excel_emergency_mode','excel_emergency_audit','excel_emergency_reminders','excel_price_grants_consumed','excel_import_batches','excel_import_batch_items','operator_capabilities','pin_policy','auth_token_epoch','emergency_lockdown','emergency_lockdown_events','emergency_recovery_codes','operator_login_events','operator_change_events','operator_former_names','price_dispatcher_state','operators','operator_profiles','product_website_images','product_price_relations','product_price_relation_audit','competitor_product_mappings','website_price_center_item_status','website_price_center_product_status','website_price_center_sync_state','website_price_center_audit','favorite_products','cash_accounts','cash_account_states','cash_restricted_custody_state','cash_schema_migration_audit','cash_custody_handovers','customer_id_documents','customer_id_document_audit','customer_id_document_intake','customer_contacts','customer_contact_audit','vba_write_events','vehicles','vehicle_customer_links','vehicle_exemplars','customer_portraits','counter_devices','counter_shifts','counter_device_audit','counter_signatures','counter_signature_revisions','lookup_devices','lookup_activation_codes','lookup_keep_items','lookup_device_events','slip_legal_ledger','ledger_print_archives','postal_addresses','slip_legal_ledger_changes','counter_session_slips','counter_visit_verifications','slip_visit_verifications','slip_visit_verification_audit','expense_ledger_opening','customer_merge_batches','customer_deletion_audit','operator_ui_prefs','counter_screen_settings','counter_voice_cue_settings','counter_voice_familiar_settings','counter_voice_familiar_overrides','counter_voice_page_seen','counter_voice_set','counter_slot_settings','counter_slot_bands','counter_intake_unattached_reviews','registered_terminals','terminal_registration_settings','store_agent_settings','store_agent_secrets','business_monthly_targets','scale_settings','excel_sale_ledger_imports','excel_sale_ledger_rows','counter_perk_categories','counter_perks','counter_perk_settings','id_name_cleanup_20261027','off_slip_charge_types','product_selector_templates','product_selector_template_versions','product_selector_template_events','product_merges','product_merge_items','counter_face_settings','customer_faces','customer_face_opt_outs','customer_face_index','retention_watch_customers','retention_candidate_reviews','retention_contacts','competitor_quote_reports','retention_absence_episodes','price_notify_consents','price_notify_consent_events','counter_print_settings','counter_print_settings_history','competitor_settings','yard_plate_reader_config','excel_buyer_aliases'"

# ============================================================
# 公開価格 dispatcher の前置検査（契約 PPS-DEC-010 / admin-and-excel-workflows.md §8）
#
# リセットの最中に Outbox の投遞が走ると、官网には旧番号帯の publication が飛び、
# こちら側の履歴は消えている、という辻褄の合わない状態になる。
# 「止めたはず」を人の記憶に賭けないため、<b>表に残った停止の事実</b>と
# pending/inflight が 0 であることをデータを消す前に確かめる。
# ============================================================
# --- ① まず「表が本当に無い」のか「DB に触れない」のかを分ける（Codex 復審 P1-04）---
#
# 以前はここが `2>/dev/null || echo "missing|0"` で、**接続失敗・権限不足・SQL エラーを
# すべて『表が無い』に折り畳んで検査を飛ばしていた**。DB が一時的に落ちている間に
# 走らせると、dispatcher が止まっている証拠を一度も得ないまま TRUNCATE まで進む。
# 「確かめられなかった」を「確かめた、問題なし」に化かすのが一番危ない壊れ方なので、
# **確証を持って『表が無い』と言えるとき以外は必ず止める**。
if ! REGCLASS=$(psql -tA -v ON_ERROR_STOP=1 -c \
      "SELECT coalesce(to_regclass('public.price_dispatcher_state')::text,'-')
           || '|' || coalesce(to_regclass('public.price_publish_outbox')::text,'-')" 2>&1); then
  echo "❌ dispatcher 前置検査のための問い合わせ自体が失敗した（接続・権限・SQL のいずれか）" >&2
  echo "   psql: ${REGCLASS}" >&2
  echo "   ——『表が無い』とは区別できないので、ここで停止する。" >&2
  exit 1
fi
STATE_REL="${REGCLASS%%|*}"
OUTBOX_REL="${REGCLASS##*|}"

if [ "$STATE_REL" = "-" ] && [ "$OUTBOX_REL" = "-" ]; then
  # 両方とも確証を持って存在しない = 公開価格の移行がまだ流れていない
  echo "ℹ️  公開価格の表がまだ無い（V44 未適用と確認済み）。dispatcher 検査はスキップする"
elif [ "$STATE_REL" = "-" ] || [ "$OUTBOX_REL" = "-" ]; then
  echo "❌ 公開価格の表が中途半端にしか無い（state=${STATE_REL} / outbox=${OUTBOX_REL}）" >&2
  echo "   移行が途中で失敗した可能性がある。手当てするまでリセットしない。" >&2
  exit 1
else
  # --- ② 表はある。ここから先は「読めなかった」も失格 ---
  if ! DISPATCH=$(psql -tA -v ON_ERROR_STOP=1 -c \
        "SELECT (SELECT paused FROM price_dispatcher_state WHERE id = 1)::text
             || '|' || (SELECT count(*) FROM price_publish_outbox
                         WHERE status IN ('PENDING','INFLIGHT'))" 2>&1); then
    echo "❌ dispatcher の状態を読めなかった（表は在るのに問い合わせが失敗した）" >&2
    echo "   psql: ${DISPATCH}" >&2
    exit 1
  fi
  DISPATCH_PAUSED="${DISPATCH%%|*}"
  DISPATCH_BACKLOG="${DISPATCH##*|}"

  # 空文字 = price_dispatcher_state に id=1 の行が無い（初期化されていない）
  if [ -z "$DISPATCH_PAUSED" ] || [ "$DISPATCH_PAUSED" = "" ]; then
    echo "❌ price_dispatcher_state に id=1 の行が無い。停止の事実を確認できない" >&2
    exit 1
  fi
  # 注意: boolean::text は t/f ではなく true/false を返す（t/f は psql の表示形式）。
  # ここを t で比較していて、止めてあるのに常に ❌ になる穴を実測で踏んだ。
  if [ "$DISPATCH_PAUSED" != "true" ] || [ "$DISPATCH_BACKLOG" != "0" ]; then
    echo "❌ 公開価格 dispatcher の前提が満たされていない（paused=${DISPATCH_PAUSED} / 未投遞=${DISPATCH_BACKLOG}）" >&2
    echo "   リセットの前に停止し、Outbox を捌ききること:" >&2
    echo "     UPDATE price_dispatcher_state SET paused = TRUE, paused_at = now()," >&2
    echo "            paused_by = '<誰>', reason = '9/1 リセット' WHERE id = 1;" >&2
    echo "   未投遞が残っている場合は、投遞しきるか、対帳して終結させてから再実行する。" >&2
    [ "$DRY_RUN" = true ] || exit 1
  else
    echo "✅ 公開価格 dispatcher は停止済み・未投遞 0 件"
  fi
fi

# ============================================================
# アーカイブ先スキーマ（大王裁定 2026-09-01: 消すのではなく退避して隠す）
#
# 名前は日付だけで決める。同じ日に二度走らせると CREATE SCHEMA が失敗して
# トランザクションごと巻き戻る＝<b>一度取ったアーカイブを上書きできない</b>。
# これは不便ではなく保護。最悪の壊れ方は「2回目の実行が、空になった public を
# 退避して1回目の中身を潰す」なので、DB 側で起こり得なくしておく。
#
# 存在確認が<b>失敗した</b>ときに「無い」へ折り畳まないのは dispatcher 検査と同じ理由
# （Codex 復審 P1-04）。確かめられなかったを、確かめた・問題なしに化かさない。
# ============================================================
ARCHIVE_SCHEMA="archive_$(date +%Y%m%d)"
if ! ARCHIVE_EXISTS=$(psql -tA -v ON_ERROR_STOP=1 -c \
      "SELECT count(*) FROM information_schema.schemata WHERE schema_name='$ARCHIVE_SCHEMA'" 2>&1); then
  echo "❌ アーカイブ先スキーマの存在確認に失敗した（接続・権限・SQL のいずれか）" >&2
  echo "   psql: ${ARCHIVE_EXISTS}" >&2
  exit 1
fi
if [ "$ARCHIVE_EXISTS" != "0" ]; then
  echo "❌ アーカイブ先 ${ARCHIVE_SCHEMA} が既に在る（今日すでに1回走らせている）" >&2
  echo "   まず中身を見ること:  SELECT count(*) FROM ${ARCHIVE_SCHEMA}.slips;" >&2
  echo "   取り直すと決めたなら、人の手で DROP SCHEMA ${ARCHIVE_SCHEMA} CASCADE; を撃ってから再実行する。" >&2
  exit 1
fi

# ============================================================
# 累計の結転に要る関数の存在確認（V79・2026-09-06 追加）
#
# この便から、顧客の累計は 0 に潰すのではなく退避分の基線（customers.archived_*）へ
# 結転する。結転は V79 が定義した recompute_customer_archived_baseline() が行う。
# V79 未適用の DB で走らせると事務の途中で「関数が無い」で落ち、トランザクションごと
# 巻き戻る — それ自体は安全だが、運用者には「退避に失敗した」と見える。
# 版の食い違いは<b>データに触れる前に</b>名指しで止める。
# ============================================================
if ! BASELINE_FN=$(psql -tA -v ON_ERROR_STOP=1 -c \
      "SELECT to_regprocedure('recompute_customer_archived_baseline()') IS NOT NULL" 2>&1); then
  echo "❌ 結転関数の存在確認に失敗した（接続・権限・SQL のいずれか）" >&2
  echo "   psql: ${BASELINE_FN}" >&2
  exit 1
fi
if [ "$BASELINE_FN" != "t" ]; then
  echo "❌ recompute_customer_archived_baseline() が無い（Flyway V79 未適用）" >&2
  echo "   先に V79 を含む後端を配布してから再実行する。この関数無しに走らせると顧客の累計を結転できず、" >&2
  echo "   2026-09-01 と同じく老客が全員「初回」に化ける。" >&2
  exit 1
fi

# ============================================================
# 外部キーの向き検査（2026-09-01 追加。この便で 2 回踏んだ）
#
# TRUNCATE は<b>構造上</b>の制約で止まる —— 残す表が消す表を参照していると、
# 両方が空でもエラーになる（同じ文で一緒に TRUNCATE する以外に道がない）。
# CASCADE は付けない方針なので、事故ではなくエラーになるのは良いこと。
# ただしそれが分かるのが「本番で TRUNCATE を撃った瞬間」では遅い。
# KEEP を1つ足すたびに人が参照を辿る運用に賭けず、<b>データに触れる前に</b>機械で見る。
#
# 実際にこの便で見つかった 2 件:
#   - product_price_relations（残す）→ operators（当初は消す予定だった）
#   - cash_account_states（残す）→ cash_custody_handovers（当初は消す予定だった）
# どちらも「参照される側も KEEP へ寄せる」で解いた。
# ============================================================
if ! FK_CONFLICT=$(psql -tA -v ON_ERROR_STOP=1 -c \
      "SELECT coalesce(string_agg(src.relname||' → '||tgt.relname, ', '), '')
         FROM pg_constraint c
         JOIN pg_class src ON src.oid = c.conrelid
         JOIN pg_class tgt ON tgt.oid = c.confrelid
         JOIN pg_namespace n ON n.oid = src.relnamespace AND n.nspname = 'public'
        WHERE c.contype = 'f'
          AND src.relname IN ($KEEP)
          AND tgt.relname NOT IN ($KEEP)" 2>&1); then
  echo "❌ 外部キーの向き検査に失敗した（接続・権限・SQL のいずれか）" >&2
  echo "   psql: ${FK_CONFLICT}" >&2
  exit 1
fi
if [ -n "$FK_CONFLICT" ]; then
  echo "❌ 残す表が、消す表を参照している: ${FK_CONFLICT}" >&2
  echo "   このまま走らせても TRUNCATE が外部キーで止まる（事務ごと巻き戻るのでデータは無事だが、" >&2
  echo "   上線当日にここで詰まる）。参照される側も KEEP に足してから再実行すること。" >&2
  exit 1
fi
echo "✅ 外部キーの向き: 残す表が消す表を参照している箇所は無い"

# ============================================================
# 未決済の取引の検査（2026-09-01 追加。この便で実際に取りこぼした）
#
# アーカイブは「表ごと丸ごと退避」なので、<b>まだ終わっていない取引</b>まで
# 一緒に持って行く。9/1 の本番でまさにそれが起きた:
#   ・未入金の売鉄 16 件 ¥25,356,027（うち 2 件 ¥10,150,965 は 3 か月延滞）
#   ・8月の税理士報告が未送付のまま、8月の伝票 2,204 枚が archive 側へ
# 消えるのは<b>債権債務そのものではなく追跡手段</b>だが、画面から見えなくなると
# 期日が来ても催促は飛ばず、入金されても消込できない。
#
# 止めるのではなく<b>見せて意思表示を求める</b>（DEPLOY_WITH_MIGRATION と同じ形）。
# 退避してよい場合もある（終わった月の報告など）ので、判断は人に残す。
# ============================================================
# -c で渡す（heredoc だと引数に SQL が出ず、故障注入テストの偽 psql が
# この検査を識別できない ＝ 検査そのものをテストで守れなくなる）
if ! OPEN_ITEMS=$(psql -tA -v ON_ERROR_STOP=1 -c \
      "SELECT '  未入金の売鉄: ' || count(*) || ' 件  ¥' || coalesce(sum(final_amount),0)
         FROM shipments WHERE status = 'awaiting_payment' HAVING count(*) > 0
       UNION ALL
       SELECT '  未払の買掛金: ' || count(*) || ' 件  ¥' || coalesce(sum(amount - coalesce(paid_amount,0)),0)
         FROM purchase_payables
        WHERE amount > coalesce(paid_amount,0) AND coalesce(status,'') <> 'CANCELLED'
        HAVING count(*) > 0
       UNION ALL
       SELECT '  未送付の税理士報告: ' || string_agg(DISTINCT year_month, ', ')
         FROM monthly_tax_reports WHERE coalesce(status,'') <> 'SENT' HAVING count(*) > 0" 2>&1); then
  echo "❌ 未決済取引の検査に失敗した（接続・権限・SQL のいずれか）" >&2
  echo "   psql: ${OPEN_ITEMS}" >&2
  exit 1
fi
if [ -n "$OPEN_ITEMS" ]; then
  echo "⚠️  まだ終わっていない取引がある（退避すると画面から追えなくなる）:"
  echo "$OPEN_ITEMS"
  if [ "${ARCHIVE_WITH_OPEN_ITEMS:-}" != "1" ]; then
    echo "   これらを承知のうえで退避するなら、意思表示として付けて再実行する:" >&2
    echo "     ARCHIVE_WITH_OPEN_ITEMS=1 $0 $*" >&2
    echo "   退避したくないものがある場合は、先に消込・送付を済ませること。" >&2
    echo "   （退避後でも scripts/restore-receivables.sql で売掛だけ戻せるが、" >&2
    echo "     出荷番号の採番が進む前＝当日のうちに気づく必要がある）" >&2
    [ "$DRY_RUN" = true ] || exit 1
  else
    echo "   ARCHIVE_WITH_OPEN_ITEMS=1 が指定されている。承知のうえとみなして続行する。"
  fi
else
  echo "✅ 未決済の取引は無い（未入金の売鉄・未払の買掛金・未送付の税理士報告）"
fi

echo "== 対象: $LABEL ($PGHOST/$PGDATABASE) =="
echo "== 開始伝票番号: $START_NO =="
echo "== アーカイブ先: スキーマ $ARCHIVE_SCHEMA（同じ DB の中。消さずに隠す） =="
echo
echo "-- アーカイブへ退避して public から消えるもの（行数の多い順・0行は省略） --"
psql -tA -v ON_ERROR_STOP=1 <<SQL | sort -t'|' -k2 -rn | awk -F'|' '$2>0 {printf "   %-32s %10s\n", $1, $2}'
SELECT string_agg(format('SELECT %L t, count(*)::text c FROM %I', tablename, tablename), ' UNION ALL ')
FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ($KEEP) \gexec
SQL
echo
echo "-- 残るもの --"
psql -tA -v ON_ERROR_STOP=1 -c "SELECT '   customers  '||count(*)||' 件（取引実績の集計列は 0 に戻す）' FROM customers"

if [ "$DRY_RUN" = true ]; then
  echo; echo "（--dry-run のため、ここで終了。何も変更していない）"; exit 0
fi

if [ "$LABEL" = "本番" ]; then
  echo
  echo "⚠️  本番の取引履歴を ${ARCHIVE_SCHEMA} へ退避し、public から消す。"
  echo "    データは同じ DB に残るので、後から SQL で読める（削除ではない）。"
  echo "    それとは別に、直前に pg_dump も取る（DB ごと壊れたときの保険）。"
  printf '続行するには「RESET」と入力: '
  read -r ans
  [ "$ans" = "RESET" ] || { echo "中止した"; exit 1; }
fi

STAMP=$(date +%Y%m%d-%H%M%S)
DUMP="/tmp/pre-golive-reset-${STAMP}.dump"
echo
echo "== バックアップ: $DUMP =="
pg_dump -Fc -f "$DUMP"
ls -lh "$DUMP" | awk '{print "   " $5, $9}'

echo "== アーカイブ + 消去（1トランザクション。途中で失敗したら何も起きない） =="
psql -v ON_ERROR_STOP=1 -q <<SQL
BEGIN;

-- ============================================================
-- ① 消す前に、同じ DB の別スキーマへ丸ごと退避する（大王裁定 2026-09-01）
--
-- 「削除」ではなく「アーカイブして隠す」が指示。画面・API・統計は public スキーマしか
-- 見ないので、ここへ移した時点で業務上は<b>存在しないのと同じ</b>（＝綺麗に開業できる）。
-- 一方でデータは1行も失われず、同じ DB の中に残るので、税務調査や過去の照会には
-- SQL 一本で答えられる。帳簿保存法（7年）に対して pg_dump ファイル1個に賭けない。
--
-- CREATE TABLE ... AS TABLE は<b>データと列だけ</b>を写す（索引・制約・既定値は写らない）。
-- アーカイブは読むためのものなので、それでよい。むしろ制約が付いていないほうが、
-- public 側を TRUNCATE しても参照で引っかからない。
--
-- 行数をその場で突き合わせ、1件でも合わなければ例外を投げて<b>全部巻き戻す</b>。
-- 「退避したつもりで消した」が起きる余地を残さない。
-- ============================================================
CREATE SCHEMA $ARCHIVE_SCHEMA;
COMMENT ON SCHEMA $ARCHIVE_SCHEMA IS
  '9/1 商用開始にあたり public から退避した取引履歴（顧客・品目マスタは public に残置）';

DO \$\$
DECLARE r record; src bigint; dst bigint; n int := 0; rows bigint := 0;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables
            WHERE schemaname='public' AND tablename NOT IN ($KEEP)
            ORDER BY tablename
  LOOP
    EXECUTE format('CREATE TABLE %I.%I AS TABLE public.%I',
                   '$ARCHIVE_SCHEMA', r.tablename, r.tablename);
    EXECUTE format('SELECT count(*) FROM public.%I', r.tablename) INTO src;
    EXECUTE format('SELECT count(*) FROM %I.%I', '$ARCHIVE_SCHEMA', r.tablename) INTO dst;
    IF src <> dst THEN
      RAISE EXCEPTION 'アーカイブの行数が合わない: % (public=% / archive=%)', r.tablename, src, dst;
    END IF;
    n := n + 1; rows := rows + src;
  END LOOP;
  RAISE NOTICE 'アーカイブ: % 表 / % 行 → スキーマ %', n, rows, '$ARCHIVE_SCHEMA';
END \$\$;

-- ② 退避が済んだので public 側を空にする。
-- 除外リストの補集合を1文の TRUNCATE にまとめる。
-- CASCADE は付けない（消し忘れがあればここで止まってほしい）。
DO \$\$
DECLARE stmt text;
BEGIN
  SELECT 'TRUNCATE TABLE ' || string_agg(quote_ident(tablename), ', ') || ' RESTART IDENTITY'
    INTO stmt
    FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ($KEEP);
  RAISE NOTICE '%', stmt;
  EXECUTE stmt;
END \$\$;

-- 発行済み JWT を一斉に無効化する（V42）。
--
-- operators は上の TRUNCATE ... RESTART IDENTITY で id が 1 から振り直され、
-- DataInitializer が rika / ryui / makoto を作り直す。JWT の subject は operator_id なので、
-- <b>リセット前に発行された sub=1 のトークンは、リセット後の別人として通ってしまう</b>。
-- JWT_SECRET は回さないし、失効の仕掛けも無かった（C0 実測）。世代を 1 つ上げれば
-- 発行済みトークンは全部 401 になる（クレームを持たない旧トークンも世代 1 扱いなので一緒に死ぬ）。
--
-- 【復審 003 P1-06 で解消】以前は認証フィルタが世代を 30 秒キャッシュしていたので、
-- ここで世代を上げても、複数バックエンドの<b>どのインスタンスがまだ古い世代を
-- キャッシュしているか</b>を運用者が把握し、流量を摘んでから上げる必要があった。
-- いまはフィルタが毎リクエスト DB を読みに行く（キャッシュを外した）ので、
-- この UPDATE が COMMIT した瞬間から、全インスタンス・全リクエストが即座に新しい
-- 世代を見る。摘流量や個別インスタンスの再起動タイミングを気にする必要はない。
UPDATE auth_token_epoch
   SET epoch = epoch + 1, updated_at = now(), reason = '9/1 リセット'
 WHERE id = 1;

-- 顧客の累計を「0 に潰す」のではなく「退避分の基線へ結転」する（V79）。
--
-- 🔴 2026-09-01 の便はここで無条件に 0 を書いた。データは退避先に無傷で残ったが、
--    「何回目の客か」「累計いくら」「最終取引はいつか」は顧客表にしか無かったので、
--    9,353 人中 9,076 人が「初めて来た人」に化けた。老客の 8 割に緑の「初回」が付いた
--    （2026-09-06 本番実測: 退避後に来た 279 人中 229 人・284 枚）。数字は消すのではなく移す。
--
-- recompute_customer_archived_baseline() は archive_YYYYMMDD 全部から<b>絶対値</b>で
-- customers.archived_* を書く（上で作ったばかりのスキーマも拾う）。何度呼んでも同じ値。
-- public は直前に TRUNCATE 済みなので、total_* = 基線そのもの。
SELECT recompute_customer_archived_baseline();
UPDATE customers SET total_transactions  = archived_transactions,
                     total_amount        = archived_amount,
                     last_transaction_at = archived_last_transaction_at;

-- 伝票番号の起点。RESTART WITH は「次の nextval がこの値を返す」状態にする
-- （setval を続けて撃つ必要はない。むしろ MINVALUE より下を渡すことになり失敗する）。
--
-- MINVALUE も同じ値にしておく。恒久対応（app.slip.no-floor）が入った後は、
-- 後端は伝票0件のとき setval(seq, <下限>, false) しか撃たない＝この下限を割らないので、
-- MINVALUE は通常運転では発火しない。それでも残すのは、将来「MAX から巻き戻す」処理が
-- もう1つ増えたときに旧番号帯へ黙って落ちるのを DB 側で止めるため。
-- 上の SLIP_NO_FLOOR 検査（データを消す前に落とす）との二重防御になっている。
-- 注意: MINVALUE が発火すると setval が失敗し、トランザクションごと abort するので
-- 物理削除は 500 になる。これは最後の砦であって、日常の防護ではない。
ALTER SEQUENCE slip_no_seq MINVALUE $START_NO START WITH $START_NO RESTART WITH $START_NO;

COMMIT;
SQL

echo
echo "== 検証 =="
psql -tA -v ON_ERROR_STOP=1 <<SQL
-- ① public 側: 退避対象だった表が本当に空になったか。
--    <b>KEEP の補集合をそのまま検査する</b>。以前はここが customers / flyway_schema_history
--    だけを除いていたので、KEEP に載っている表（品目・会社設定・公開価格の主源…）が
--    まとめて「行が残っている」と報告され、検証として機能していなかった。
SELECT CASE WHEN count(*) = 0
            THEN '   ✅ public: 退避対象の表はすべて 0 件'
            ELSE '   ❌ public: 消えていない表がある → ' || string_agg(t||'='||c, ', ') END
FROM (
  SELECT tablename t, (xpath('/row/c/text()',
         query_to_xml(format('SELECT count(*) c FROM %I', tablename), false, true, '')))[1]::text::int c
  FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ($KEEP)
) s WHERE c > 0;

-- ② アーカイブ側: 何表・何行を退避したか（0行の表も表数には数える）
SELECT '   ✅ アーカイブ ${ARCHIVE_SCHEMA}: ' || count(*) || ' 表 / ' || coalesce(sum(c),0) || ' 行を退避（同じ DB 内・SQL で読める）'
FROM (
  SELECT (xpath('/row/c/text()',
         query_to_xml(format('SELECT count(*) c FROM %I.%I', schemaname, tablename), false, true, '')))[1]::text::bigint c
  FROM pg_tables WHERE schemaname = '${ARCHIVE_SCHEMA}'
) s;
SQL
# ③ 顧客の累計は基線へ結転できているか（V79）。
#    以前は「累計が 0 でない顧客が 0 人か」を見ていたが、結転後は 0 でないのが正しい。
#    見るべきは「total_* が基線と一致しているか」と「基線を持つ顧客が居るか」。
#    後者が 0 なら結転が空振りしている（退避に成立伝票が 1 枚も無い、という珍しい場合を除く）。
psql -tA -v ON_ERROR_STOP=1 -c "SELECT CASE WHEN count(*) = 0 THEN '   ✅ customers: 累計 = 退避基線（結転できている）' ELSE '   ❌ customers: 累計と基線が食い違う顧客 '||count(*)||' 件' END FROM customers WHERE coalesce(total_transactions,0) IS DISTINCT FROM archived_transactions OR coalesce(total_amount,0) IS DISTINCT FROM archived_amount OR last_transaction_at IS DISTINCT FROM archived_last_transaction_at"
BASELINE_ROWS=$(psql -tA -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM customers WHERE archived_transactions > 0")
ARCHIVED_SETTLED=$(psql -tA -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM ${ARCHIVE_SCHEMA}.slips WHERE customer_id IS NOT NULL AND coalesce(status,'SAVED') NOT IN ('VOID','SAVED')")
echo "   customers: 基線を持つ顧客 ${BASELINE_ROWS} 人（退避した成立伝票 ${ARCHIVED_SETTLED} 枚）"
if [ "$ARCHIVED_SETTLED" != "0" ] && [ "$BASELINE_ROWS" = "0" ]; then
  echo "❌ 退避に成立伝票が在るのに基線を持つ顧客が 0 人 — 結転が空振りしている（COMMIT 済み。関数の NOTICE を見ること）" >&2
  exit 1
fi
psql -tA -v ON_ERROR_STOP=1 -c "SELECT '   次に発行される伝票番号: '||(last_value + CASE WHEN is_called THEN 1 ELSE 0 END) FROM slip_no_seq"

cat <<'NEXT'

== この後にやること ==
   1. バックエンドを再起動する
        sudo systemctl restart scrap-metal
        ⚠️ 以前と違い、<b>品目・操作員・会社設定は KEEP に入っているので空にならない</b>
        ＝ DataInitializer の「空なら初期値」も発火しない（現に使っている単価・
        ロゴ・印章・操作員アカウントがそのまま生き残る）。
        再シードで戻るのは expense_categories（経費分類 16 件）だけ。
   2. ★★ 前端をデプロイして全端末の古い下書きを無効化する。
        <b>この作業だけはリセットを実行する前に済ませておくのが望ましい</b>
        （リセット後に誰かが古いタブで保存する余地を残さないため）。
        （frontend/src/utils/draftStorage.ts の `const DRAFT_EPOCH`）

        ⚠️ <b>毎回 +1 すること</b>。ここには以前「初回は触らなくてよい」と書いてあったが、
        それは「DRAFT_EPOCH 導入前に保存された下書き（epoch を持たない）」だけを
        想定した書き方で、<b>導入後に積もった分を勘定に入れていなかった</b>。
        2026-09-01 の実際: 定数は 8/7 に導入され、そこから 3 週間ぶんの epoch=1 が
        各端末に積もっていた。アーカイブで slips.id が 1 から振り直された以上、
        それらの savedSlipId は新しい伝票を指しうる（このとき 1 → 2 へ上げた）。
        判定は frontend/src/utils/draftStorage.test.ts が固定している
        （旧世代 0 と直前世代 1 の両方を弾き、現行世代は読めること）。

        理由: 伝票タブの下書きには savedSlipId / savedSlipVersion —— つまり
        <b>サーバ上の伝票への参照</b>がそのまま入る。RESTART IDENTITY で slips.id が
        1 から振り直されるので、古い下書きの savedSlipId=1 は<b>リセット後に切った
        最初の伝票</b>を指す。その状態で保存を押すと PUT /slips/1 が飛び、
        <b>新しい伝票を上書きする</b>。
        楽観ロック(V17)は助けにならない —— 保存しただけの伝票は version=0、
        新しい伝票も直後は version=0 で<b>一致してしまう</b>。しかも version=0 が
        最も普通の状態なので稀なケースではない。

        DRAFT_EPOCH を上げておけば、世代の合わない下書きは読み込み時に自動で捨てられる。
        「全端末でブラウザのサイトデータを消す」でも守れるが、1 台でも忘れると
        新しい伝票が黙って消える。人の記憶に賭けないこと。
        （ガードは frontend/src/utils/draftStorage.test.ts が固定している）

        ★ <b>PIN は今回いっさい変わらない</b> —— operators を KEEP へ移した（大王裁定
        2026-09-01）ので、設定済みの PIN はそのまま生き続ける。以前ここに書いてあった
        「全員 PIN 未設定に戻る」はもう起きない。
        以下は仕組みの説明として残す:
        <b>PIN についてブラウザに残る状態は無い</b>（V51 以降）。
        いったん「24〜72 時間は聞かない」免除方式にしたが、大王の本意は実時間の
        保護だったので<b>免除ごと廃止</b>した。受保護画面へ入るたびに毎回聞き、
        通った事実はメモリにしか置かない（タブを閉じれば消える）。
        つまり operators の id が振り直されても<b>引き継がれる状態が存在しない</b> ——
        ここで世代を上げる作業は要らない。
        pin_policy（どの画面を守るか等の会社方針）も operators 本体も KEEP なので、
        会社方針・個人の PIN ともに<b>そのまま残る</b>。
   3. 各自ログインし直す（<b>パスワードは今までのまま</b>。JWT 世代を +1 したので
      ログイン中のセッションだけが一度切れる。パスワード変更もPIN再設定も要らない）
   4. 伝票を1枚起票し、番号が指定どおりに始まっているか目視する
   5. 採番の折り返し確認（W2 の受け入れ試験。ADMIN で実施）:
        その1枚を作廃 → 物理削除 → もう1枚起票し、<b>同じ番号が再び出る</b>ことを見る。
        違う番号（特に 38851）が出たら SLIP_NO_FLOOR が効いていない。後端のログに
        「伝票が0件で app.slip.no-floor も未設定」の警告が出ていないか確認すること。
   6. ★Excel 連携を切る（正式運用日は Excel のデータがもう入って来ない前提）

        ⚠️ **監視を黙らせるだけでは受付は閉じない。** 2026-08-07 に確認:
        SYNC_HEALTH_VBA_ENABLED は SyncHealthService の中でしか使われておらず、
        <b>アラートを止めるだけ</b>。伝票の受付口を守っているのは別物で、
        JwtAuthFilter の `app.auth.vba-api-key`（X-Vba-Key ヘッダーと完全一致）。
        **未設定なら VBA チャネル全体が閉じる（fail-closed）**。

        つまり鍵を消さずにリセットすると、誰かが古いブックを開いた瞬間に
        <b>旧番号帯（4.9万/23万）の伝票が、100000 から振り直した新しい台帳へ流れ込む</b>。
        番号帯が二重になり、欠番検査も採番も破綻する。「もう使わない前提」を
        人の記憶に賭けないこと。

        $ENVFILE を次のようにして、もう一度再起動する:
          VBA_API_KEY=                       ← 空にする（受付を閉じる。これが本体）
          SYNC_HEALTH_VBA_ENABLED=false
          SYNC_HEALTH_GAP_FLOOR=0

        閉じたことの確認: X-Vba-Key 無しで VBA 端点を叩いて 403 が返ること。
        Excel 側を再開する必要が出たら、鍵を戻して再起動すれば復活する（不可逆ではない）。
        前者を入れないと、翌営業日から毎朝ラグが 60 分を超えて ALERT になり、
        「Excel 側の伝票番号と突き合わせてください」というメール+LINE が
        1日4〜5通飛び続ける（存在しない Excel を毎日探させることになる）。
        後者は番号を振り直したので旧番号帯向けの起点を捨てる。残っていると
        欠番検査が窓の全番号を落として恒久的に緑になる。
        切替後、同期健全性の画面が「Excel 連携は使用していません」を出すことを目視する。
   7. バックアップは当面消さないこと（上のパスに置いてある）
   8. ★アーカイブが読めることを一度だけ確かめる（これが今回の肝）:
        SELECT count(*) FROM archive_YYYYMMDD.slips;        -- 退避した伝票
        SELECT count(*) FROM archive_YYYYMMDD.slip_items;   -- 退避した明細
        画面には出ないが、税務調査・過去照会にはここから答えられる。
        <b>アーカイブのスキーマは業務では触らない</b>（読むだけ。書き戻さない）。
        将来もう一度リセットする日が来たら、別の日付で新しいスキーマが増えるだけで、
        古いアーカイブは残る。
NEXT
