# 9/1 リセット 対象一覧

> ## ⚠️ 2026-09-01 大王裁定: 「削除」ではなく「**アーカイブして隠す**」
>
> 取引履歴は消さない。同じ DB の **`archive_YYYYMMDD` スキーマへ丸ごと退避**してから
> `public` を空にする。画面・API・統計は `public` しか見ないので業務上は消えたのと同じ
> （＝綺麗に開業できる）が、**データは1行も失われない**。税務調査・過去照会には
> `SELECT ... FROM archive_20260901.slips` で答えられる。
> 帳簿保存法（7年）に対して pg_dump ファイル1個だけに賭けない、という判断。
> pg_dump も従来どおり取る（DB ごと壊れたときの保険として二重に持つ）。
>
> スクリプトは **退避 → 行数突き合わせ → TRUNCATE** を1トランザクションで行い、
> 1件でも数が合わなければ例外を投げて全部巻き戻す。

本番実測 2026-08-05 / 全 58 テーブル（+ V44 で 29 テーブル追加）。
**⚠️ 行数は 2026-08-05 時点。以後ほぼ1か月ぶん増えているので、実際の数は実行時に
スクリプトが自分で数えて表示する（`--dry-run` で確認できる）。**
この表が唯一の事実源 — スクリプトは「残すリストの補集合」を退避+消去するので、将来テーブルが
増えても取りこぼさないが、**残したいものが増えたらここと KEEP の両方に足すこと**。

> ⚠️ 裏返すと、**新しい表は既定で「消える側」に入る**。
> `ResetKeepListGuardTest` が「KEEP か、明示的な ephemeral か」のどちらかに
> 載っていることを機械で強制する（人が 2 箇所を手で同期する運用に賭けない）。
>
> **2026-09-01 に、その守衛自体が V44 一枚しか読んでいなかったことが判明した。**
> V45〜V70 で生えた表（商品の実物写真・商品間の価格連動・競合品目の対応・
> 価格中心の投影状態・操作員の人事档案）が丸ごと検査の外に落ち、既定で消える側に
> 座っていた。守衛を**全移行ファイル走査**に直し、下の「追加で残す（V45〜V70）」を足した。

## ● 残す — 12 テーブル / 9,351 行

| テーブル | 本番行数 | 残す理由 |
|---|---:|---|
| `customers` | 8,985 | 顧客台帳（オーナー指示）。累計取引額・件数・最終取引日は **退避分の基線（`archived_*`、V79）へ結転する** — 0/NULL に戻すと老客が全員「初回」になる（2026-09-01 に実際に起き、9,076 人が誤標。下の「累計の結転」節） |
| `customer_former_identities` | 82 | 統合先の旧名・旧車号。旧車号の遡及検索が読む |
| `customer_merges` | 82 | 顧客統合（名寄せ 52行→9社）の監査。customers を残すなら統合の記録も残す |
| `operator_ui_prefs` | 0 | 操作員ごとの画面の好み（V153）。操作員を残すので好みも残す |
| `counter_screen_settings` | 1 | OCR 画面録画の開関と容量の予約（V156・単一行）。管理者が決めた設定なので残す |
| `customer_deletion_audit` | 0 | 顧客を消した控え（誰が・いつ・どこから・誰を・V148）。消した顧客は戻らないので控えまで消すと二度と分からない |
| `counter_intake_unattached_reviews` | 0 | 証件の挂け漏れを「別の方」と判断した控え（V154）。受付と預かりは残すので、消すと同じ受付がまた判断待ちに出る |
| `registered_terminals` | 0 | 固定端末の登録簿（OCR の受付端末・外場の DT3・V166）。消えると全端末が登録し直しになり、`counter_devices`（残す）からも指されている |
| `business_monthly_targets` | 0 | 月の仕入目標（V174 仮番・日報メールの進み %）。管理者が決めた数字で、消えると日報が「目標 未設定」に戻る |
| `excel_sale_ledger_imports` | 0 | 売鉄記録 Excel の取込（V175 仮番）。大王の台帳から一度きりで入れた本物の販売記録。消えると月報の販売が「未取込」に戻る |
| `excel_sale_ledger_rows` | 0 | 同上の行（imports に CASCADE） |
| `store_agent_settings` | 0 | 店舗アプリ 1 台ごとのモジュールの入切と設定（V212 仮番）。`registered_terminals`（残す）を指す。消えると全 PC が設定し直しになる |
| `store_agent_secrets` | 0 | 店舗アプリの暗証番号の暗号文（V212 仮番・裁定①）。消えると相機の暗証番号を入れ直すことになる |
| `product_merges` | 0 | 商品の統合（並入）の記録（V213 仮番・2026-11-16）。誤った商品の行・価格履歴・お気に入りの写しを持ち、変更記録の「元に戻す」が使う。統合先の商品（残す）を指す |
| `product_merge_items` | 0 | 同上の明細・在庫の行ごとの元の値（merges に CASCADE）。伝票が退避して行が無くなっても、元に戻すは無い行を飛ばす |
| `terminal_registration_settings` | 1 | 「未登録の端末を通さない」の切替（V166・単一行）。管理者が決めた設定なので残す |
| `product_selector_templates` | 0 | 商品選択の模板（V201 仮番・裁定 201・全店共用）。行は消さず回収箱は deleted_at |
| `product_selector_template_versions` | 0 | 模板の全部の版（追記のみ・DB が UPDATE/DELETE/TRUNCATE を拒む）。消える側に入れるとリセットが止まる |
| `product_selector_template_events` | 0 | 模板の記録（誰が・いつ・何を）。同上 |
| `scale_settings` | 1 | 秤の自動読取の開関（小秤・大秤）と切り下げ単位（V176・単一行）。管理者が決めた設定なので残す |
| `counter_perk_categories` | 3 | 5 万以上の特典の分類（V181・初期 3 行）。管理者が決めたマスタなので残す |
| `counter_perks` | 0 | 5 万以上の特典の品（写真・名前の声つき）。管理者が登録したマスタで、消えると特典の盆が空になる |
| `counter_perk_settings` | 1 | 特典の開場動画の選択（単一行）。管理者が決めた設定なので残す |
| `counter_print_settings` | 1 | 受付（買取）の伝票を刷る時機（署名後／確認後・V230 仮番・単一行）。管理者が決めた設定なので残す |
| `counter_print_settings_history` | 0 | 刷る時機を誰がいつ何から何へ変えたかの記録。設定とセットで残す |
| `counter_signature_revisions` | 0 | 署名後・印刷前に客が資料を直したときの前の署名と申告の控え（V155）。受付と一緒に消す |
| `customer_merge_batches` | 0 | 重複客户工作台の実行記録（誰が・何組・控え表の接尾辞）。customer_merges とセットで残す |
| `products` | 66 | 品目マスタと単価（オーナー指示）。消すと初期56件・コード内既定単価に戻り、現に使っている単価が失われる |
| `expense_account_aliases` | 50 | 経費科目の別名。同上 |
| `flyway_schema_history` | 29 | 消すとマイグレーションが全部再実行される |
| `expense_accounts` | 27 | 経費受控科目。マイグレーションの中で INSERT され、再投入経路が無い |
| `product_categories` | 13 | 品目の分類。products が参照しているので一緒に残す |
| `common_remarks` | 11 | 常用備考。シード経路が無い |
| `price_alert_configs` | 4 | 建値アラートの閾値。V1 でシード、再投入経路なし |
| `company_settings` | 1 | 会社名・スローガン・**ロゴ 32,570字/印章 88,514字**（オーナー指示）。再初期化は既定値だけで画像は入らない |
| `scanner_agent_config` | 1 | V84 の会社共通スキャナー設定（DPI・控え印刷色・配布version）。消すと代理PCの適用状態と画面表示が食い違う |
| `notification_settings` | 1 | 通知設定（メール/LINE）。シード経路が無い |
| `notification_deliveries` | 0 | V90 の送達済み事実・失敗履歴・防重複鍵。消すと同じ業務イベントを再送し得るため保持する |


## ● 追加で残す（V44 公開価格の主源化 / **未デプロイ**）— 28 テーブル

リセット時点ではまだ本番に無い表もあるが、KEEP は「補集合を消す」方式なので
**先に載せておいても無害**（存在しない表は TRUNCATE 対象にならない）。

| テーブル | 残す理由 |
|---|---|
| `price_history` | ⚠ **2026-08-02 の「相場3表は消す」からこの表だけ外した**（Codex 審査 #8）。V44 以降は相場観測ではなく**受控 60 の正式な改価監査**（単品・一括・Excel 取込の全経路が書く不可変履歴）。競合価格・市場価格は従来どおり消える |
| `public_price_items` | 固定 18 項の身元（契約の定数）。消すと再投入経路が移行しかない |
| `controlled_products` | 受控 60 の名簿。業務確認の結果そのもの |
| `controlled_price_state` | 受控 60 の全体価格版本。巻き戻すと Excel 取込の CAS が壊れる |
| `public_price_mapping_versions` / `public_price_mappings` | 60→18 の対応。**大王が確認した内容**で、推測で作り直せない |
| `public_price_candidates` / `public_price_candidate_items` | 候補と preview が指す先。消すと過去の preview 監査が読めない |
| `public_price_previews` | 誰がいつ何を見て確認したかの監査 |
| `public_price_publications` / `public_price_publication_items` | **不可変な発布履歴と凍結 18 項**。回滚の目標もここから選ぶ |
| `publication_revision_counter` | 巻き戻すと**払い出し済みの番号を再利用**してしまう |
| `publication_revision_reservations` | 欠番とその理由。消すと「説明できない番号」になり監査として無意味 |
| `publication_head` | single-flight の位置 |
| `price_publish_outbox` | **生バイトの正本**。再直列化では復元できない |
| `price_publish_delivery_attempts` | 応答喪失後に replay 回執を受理できる根拠。消すと正当な再送を拒むしかなくなる |
| `price_publish_error_receipts` | 非 200 の生バイトと構造化 error-v2。**相手が何とどう食い違ったか**が読めないと対帳できない |
| `price_publish_receipts` | 官网が実際に激活した証拠。**回滚目標を選べる根拠がこれしかない** |
| `price_shadow_receipts` / `price_shadow_state` | 影子の連番は跨リセットで持続する（契約 §4） |
| `website_active_state_snapshots` | 官网基線の観測履歴。対帳の材料 |
| `website_active_state_current` | 正式発布が使う**現在の基線**（到着順ではなく observedAt で単調に維持） |
| `excel_emergency_mode` / `excel_emergency_audit` / `excel_emergency_reminders` | 紧急モードの状態と監査。`excel_grant_epoch` を巻き戻すと旧 grant が復活する |
| `excel_price_grants_consumed` | 消費済み grant の**只読再送束縛**。消すと同じ code で二度目の取込が通る |
| `excel_import_batches` / `excel_import_batch_items` | 完了した取込の監査（生セル値つき） |
| `operator_capabilities` | `PRICE_PUBLISH` の付与。**消すと上線後に誰も発布できない**。鍵は `login_code`（`operators` は TRUNCATE で id が振り直されるため） |
| `auth_token_epoch` | JWT の世代。**巻き戻すと失効させた旧トークンが復活する** |
| `emergency_lockdown` / `emergency_lockdown_events` / `emergency_recovery_codes` | 緊急ロック（V219〔仮番〕）の単一行の状態と、押した／解いた監査、特別アカウントの紙の回復コード（hash）。**状態行が消えると全要求が 503**。ロック中のリセットでロックは解けない。回復コードを消すと金庫の紙が無効になる |
| `operator_login_events` / `operator_change_events` / `operator_former_names` | 操作員管理（V222〔仮番〕・裁定 305）のログイン記録・変更の記録・旧い名前。再生成できない監査。ログイン記録が消えると全端末が「新しい端末」になり Slack へ一斉に飛ぶ |
| `price_dispatcher_state` | 停止の事実。消すと「止めたはず」を検証できない |

## ● 追加で残す（V45〜V70 の取りこぼし / 2026-09-01 大王裁定）— 11 テーブル

8/5 にこの一覧を書いた時点では存在しなかった表。補集合方式なので**既定で消える側**に
座っていた。大王の「顧客情報と商品情報以外の、注文関連の履歴データを退避する」という
指示に照らすと、以下は退避してはいけない側。

| テーブル | 残す理由 |
|---|---|
| `operators` | **操作員 7 名。取引履歴ではなく人の名簿**。かつ `product_price_relations` が `NOT NULL REFERENCES operators(id)` で参照しているため、消すと TRUNCATE が外部キーで止まる（CASCADE を付けない方針なので、事故ではなくエラーになる）。**パスワード・PIN は現状のまま据え置き**（大王裁定 2026-09-01）。以前ここに書いてあった「全員が既定パスワードで作り直され、初回ログインで変更を強制される」はもう起きない |
| `operator_profiles` | 操作員の人事档案（V50）。`operators` を残すので `operator_id` も繋がったまま |
| `product_website_images` | 官网に載せている商品の実物写真（V68、BYTEA 実体）。**大王の「商品情報は残す」に含まれる**。消すと1枚ずつ上げ直すしかない |
| `product_price_relations` | 商品間の価格連動（「この品目はあの品目の何掛け」という業務設定、V55）。同上 |
| `product_price_relation_audit` | ↑ の変更監査。設定を残すなら誰がいつ変えたかも残す |
| `competitor_product_mappings` | 同業他社の品目とうちの品目の対応（V65）。**大王が1件ずつ確認した結果**で、推測では作り直せない。競合の価格そのもの（`competitor_prices`）は毎日取り直すので従来どおり退避+消去 |
| `website_price_center_item_status` | 品目ごとの官网投影状態（V53/V54/V67）。消すと画面が全品目「未同期」に見え、一巡し直すまで正しい状態に戻らない。**官网側の表示価格そのものには影響しない** |
| `website_price_center_product_status` | 同上（商品レベル） |
| `website_price_center_sync_state` | 同上（同期全体の状態） |
| `website_price_center_audit` | 同上（監査） |
| `favorite_products` | お気に入り品目（星印）。**取引履歴ではなく使い勝手の設定**で、参照先の `operators` も `products` も残る。消す理由が「`operators` を TRUNCATE するから」だけだったので、その前提が消えた以上そのまま残す（消すと上線初日に全員が星を付け直すことになる） |

## ● 追加で残す（V74 身分証写し / 2026-09-03）— 2 テーブル

| テーブル | 残す理由 |
|---|---|
| `customer_id_documents` | 顧客の身分証（運転免許証）写しの画像そのもの（BYTEA）。**顧客情報の一部**で、古物営業法の本人確認記録。消すと客一人ずつ免許証を出し直してもらう以外に戻す手が無い（`product_website_images` と同じ扱い） |
| `customer_id_document_audit` | 誰がいつ写しを**見た**・消したかの監査。閲覧の記録は本体より長く要るので、本体を残す以上こちらも残す（`customer_events` は退避側なので、そちらは監査に使えない） |

## ● 追加で残す（V77 預かり / 2026-09-04）— 1 テーブル

| テーブル | 残す理由 |
|---|---|
| `customer_id_document_intake` | 顧客がまだ決まっていない身分証写しの**預かり**。中身は `customer_id_documents` と同じ画像の実体で、失うと客一人ずつ出し直してもらう以外に戻す手が無い。⚠️ **「顧客に紐付いていない一時的な行だから消してよい」に見えるが違う** —— 計画 §2.5 が「成約せず帰った客の画像は預かりに残す（次回来たとき紐付け）」と裁定しているので、数分で終わる `customer_id_scan_jobs` とは寿命がまったく違う。リセットは KEEP の**補集合**を TRUNCATE するので、黙っていると消える側に入る |

## ● 追加で残す（V85 顧客連絡先 / 2026-09-08）— 2 テーブル

| テーブル | 残す理由 |
|---|---|
| `customer_contacts` | 顧客ごとの担当者名・電話番号・主担当・確認済み名刺の出所。顧客台帳の一部で、取引履歴を退避しても引き続き使う |
| `customer_contact_audit` | 連絡先の追加・変更・削除と名刺OCR確認の前後スナップショット。変更理由を後から追える唯一の記録 |

## ● 追加で残す（V98 会社しらべ / 2026-09-16）— 3 テーブル

| テーブル | 残す理由 |
|---|---|
| `lookup_devices` | 会社しらべ（独立フロント）の登録端末。令牌のハッシュだけを持つ。消すと老板娘の全端末が再登録になる |
| `lookup_activation_codes` | 端末登録の一次性コード（15分・1回限り・ハッシュのみ）。使用済み行は「いつ誰がどの端末を登録したか」の記録 |
| `lookup_keep_items` | 会社しらべの「ひかえ」（後で客に聞く行）。全端末で共有する 1 つの帳面で、取引履歴ではなく作業中のメモ |
| `lookup_device_events` | 会社しらべの端末の履歴（いつ・どこから・何を調べたか）。**端末を消しても残す**（device_id は SET NULL・名前は控え）。1 日の上限 300 回なので量は増えない |

## ● 追加で残す（V87 税務材質分類 / 2026-09-08）— 1 テーブル

| テーブル | 残す理由 |
|---|---|
| `product_tax_material_audit` | 品目の税務材質既定を誰が、いつ、どの理由で変更したかを残す監査。品目マスタを KEEP する以上、判断根拠も一緒に残す |

## ● 追加で残す（V88 Excel緊急書込み監査 / 2026-09-08）— 1 テーブル

| テーブル | 残す理由 |
|---|---|
| `vba_write_events` | Webを日常主系统に切り替えた後も受け入れたExcel/VBA書込みの統一監査。操作、参照番号、結果、受付時刻は元取引だけから復元できない |


> V128（#430・規則A仮番号）の `slip_agent_print_jobs` は伝票に従属する送出控え。
> 伝票とともに退避してpublicを空にする（自動再送しない）。PDF快照・printed_at・帳簿・署名の正本とは別。
> 現在商用中の本番でresetを実行する許可を追加するものではない。

> ⚠️ 同じ V74 の `customer_id_scan_jobs`（3 分で失効する作業行）と
> `scanner_agent_heartbeat`（単一行の生存痕跡）は**退避+消去**する。どちらも
> 復元する対象が無く、後者は次のポーリングが書き直す。
> `customer_id_documents.scan_job_id` に**外部キーは張っていない** ——
> 張ると「残す表が消す表を参照」になり、下の向き検査で止まる。

## ● 追加で残す（V80 来場車両の識別 / 2026-09-04）— 4 テーブル

| テーブル | 残す理由 |
|---|---|
| `vehicles` | 「この見た目の車」1 台ぶんの識別特徴。**作り直せない** —— 中身はカメラが何か月もかけて溜めた外観の署名で、リセットしても客が持ってきてくれるわけではない。消すと同じ客が次に来ても初回扱いに戻り、事務員はまた「誰ですか」と聞くことになる（この機能が解こうとしている痛点そのもの） |
| `vehicle_customer_links` | 「この車はこの客」という結び付き。**人が画面で 1 件ずつ確認して積み上げた成果**で、系が勝手に復元する手立ては無い。一車多客の M:N（家族・法人で車を共有する） |
| `vehicle_exemplars` | 車ごとの見本写真（BYTEA・1 台 6 枚まで）。次に来た車と照らし合わせる材料。昼・夕・夜・雨で分けて溜めるので、消すと**季節と時間帯をひととおり集め直すまで精度が戻らない** |
| `customer_portraits` | 顧客の登録写真（BYTEA・1 人 3 枚まで）。同意を得て窓口で撮ったもので、**撮り直すには客に頼むしかない**（`customer_id_documents` と同じ性質）。⚠️ `customers.photo` の旧データとは別物 —— あちらは 9,254 人中 11 人しか持っていない |
| `postal_addresses` | 日本郵便の郵便番号データ 124,496 行（V112・便4）。業務データではなく、消しても `PostalAddressImporter` が次の起動で入れ直す。**それでも残す** —— リセット後に再起動するまでの間、住所の選択が黙って空になり、画面には「見つかりません」としか出ないので原因に誰も気づけない |
| `counter_session_slips` | 受付 ↔ 伝票の結び付き（V124・続き伝票）。署名（`counter_signatures`・KEEP）が「どの伝票のための署名か」を持つ記録なので、署名と同じ側に残す。外部キーは張らない |

> ⚠️ 同じ V80 の `yard_*` 6 表（作業位イベント・その画像・待機スナップ・
> そこに写っていた車・追跡）は**退避+消去**する。あれは「今日カメラが何を見たか」
> であって業務の記録ではなく、保持期間そのものが場内 14 日・門外 7 日。
> リセットで消えても「掃除が少し早く走った」以上の意味を持たない。
>
> 🔴 **残す 4 表は、消える 6 表を 1 つも参照しない。**
> `vehicle_exemplars.source_event_key`（どのイベントから採った見本か）は
> **わざと外部キーを張っていない** —— 張ると「残す表が消す表を参照」になり、
> 下の向き検査で止まる。V74 の `customer_id_documents.scan_job_id` と同じ作法。

## ● 追加で残す（V71 三勘定現金締め / 2026-09-01 合流時に発見）— 5 テーブル

V71（`three_account_cash_closing_after_v70`）は **2026-08-31 深夜に本番稼働**し、
`cash_*` 系 25 テーブルを追加した。当窓はこの一覧を V70 時点で書いていたため、
**25 表すべてが既定で「消える側」に座っていた**。本番実測で分類し直した結果:

| テーブル | 本番行数 | 残す理由 |
|---|---:|---|
| `cash_accounts` | 3 | **三勘定の定義そのもの**（`SAFE_RESERVE` / `PURCHASE_DRAWER` / `PETTY_CASH`。CHECK 制約で他の値は作れない）。移行が INSERT で植えた seed で、`DataInitializer` は一切触らない（実測 0 命中）＝**消すと再生経路がゼロ**。現金締めが丸ごと動かなくなる |
| `cash_account_states` | 3 | 勘定ごとの `last_event_seq` / `version` / 現保管者。**採番カーソルを巻き戻さないために残す**（`publication_revision_counter` と同じ理由）。履歴側 `cash_events` は退避するので、新しい事象は続きの番号から始まる |
| `cash_restricted_custody_state` | 1 | 同じく singleton の採番カーソル |
| `cash_schema_migration_audit` | 1 | V60 移行が「何行を・どのハッシュで」変換したかの事実。移行は一度きりなので消したら二度と作れない |
| `cash_custody_handovers` | 0 | **空表だが残す**。本来は履歴側だが `cash_account_states.pending_custody_handover_id` が参照しており、残す表が消す表を参照していると TRUNCATE が外部キーで止まる。参照される側を寄せた（残しても空表が1つ増えるだけ） |

残る 20 表（`cash_events` / `cash_postings` / `cash_count_*` / `cash_variance_*` /
`restricted_cash_envelope*` 等）は**運用で増える履歴**で、本番実測はすべて 0 行
（V71 稼働直後のため）。従来どおり退避+消去する。

> ⚠️ `cash_legacy_close_snapshots`（3行）/ `cash_legacy_total_repairs`（0行）は
> seed だが**退避側**に置く。中身は旧 `daily_cash_counts` の写しで、両表とも
> `NOT NULL REFERENCES daily_cash_counts(id)` を持つ。本体を退避するのに写しだけ
> `public` に残すと外部キーで TRUNCATE が止まり、かつ本体の無い写しが宙に浮く。
> アーカイブへ一緒に移せば参照関係ごと保存される（消滅ではない）。

> ### 外部キーの向きは機械で見る
> この便で **2 回**踏んだ（`product_price_relations → operators`、
> `cash_account_states → cash_custody_handovers`）。TRUNCATE は**構造上**の制約で
> 止まる —— 両方が空でもエラーになる。スクリプトは**データに触れる前**に
> 「残す表が消す表を参照していないか」を検査して落とす。
> KEEP を1つ足すたびに人が参照を辿る運用に賭けない。

> ⚠️ 逆に `daily_stats`・`competitor_daily_report_log` は**意図的に退避+消去**する ——
> 前者は伝票からの派生集計（そもそも V19 で DROP 済み）、後者は日次レポートの送信ログで、
> どちらも再生成できる。

## ✗ 追加で消す（V44）— 1 テーブル

| テーブル | 中身 |
|---|---|
| `excel_price_grants` | **未使用**の一次性 grant（verifier hash のみ）。15 分で失効する使い捨てなので消えてよい。消費済みの束縛は `excel_price_grants_consumed` 側に durable で残る |
| `demo_seed_watermarks` | デモの種まきの境目（V237〔仮番〕）。DEMO_MODE の機械でしか行が立たず、本番では常に 0 行。消えても失うものは無い |

## リセット前の追加前提（V44）

1. **公開価格 dispatcher を停止**し、`price_publish_outbox` の `PENDING`/`INFLIGHT` が **0 件**であること。
   スクリプトが**データを消す前に**検査して落とす（`paused` は表に残るので後から検証できる）。
   ```sql
   UPDATE price_dispatcher_state SET paused = TRUE, paused_at = now(),
          paused_by = '<誰>', reason = '9/1 リセット' WHERE id = 1;
   ```
2. 削除と**同じ事務の中で** `auth_token_epoch.epoch` を +1 する（スクリプトが自動で行う）。
   `operators` は `TRUNCATE ... RESTART IDENTITY` されるので、上げないと
   **リセット前に発行された `sub=1` のトークンがリセット後の別人として通る**。
3. リセット後、`revision` カウンタが巻き戻っていないこと・欠番の理由が残っていること・
   `operator_capabilities` が残っていることを目視する（ローカル予行で実測済み）。

## ✗ アーカイブへ退避して public から消す — 45 テーブル / 約 134,700 行

**消えるのは `public` からだけ。全行が `archive_YYYYMMDD` に残る。**
（8/5 実測から `operators` 7 行と `favorite_products` 106 行を「残す」側へ移した）

| テーブル | 本番行数 | 中身 |
|---|---:|---|
| `slip_items` | 74,851 | 伝票明細 |
| `slips` | 35,450 | 伝票本体 |
| `slip_audit_log` | 10,942 | 伝票の操作監査 |
| `cash_ledger_entries` | 10,203 | 出納帳 |
| `cash_business_command_receipts` | 要実測 | V81 の冪等受領証。元の現金取引と同じく全行をアーカイブへ退避し、上線後の public は空にする |
| `cash_ledger` | 1,448 | 出納帳（旧テーブル） |
| `inventory_transactions` | 932 | 在庫移動 |
| `vba_sync_logs` | 351 | VBA同期の詳細ログ。日常取引と一緒にアーカイブする。切替後の恒久監査は KEEP 側の `vba_write_events` に残す |
| `outbound_shipment_items` | 132 | 出庫明細 |
| `outbound_shipments` | 117 | 出庫 |
| `competitor_prices` | 80 | 競合価格（毎日取得し直す） |
| `market_prices` | 49 | 相場価格（毎日取得し直す） |
| `monthly_tax_report_files` | 48 | 税理士報告のCSV実体 — 同上 |
| `price_alerts` | 44 | 建値変動アラート |
| `expense_categories` | 16 | 経費分類 — **再起動で 16 件が自動で戻る** |
| `monthly_tax_reports` | 8 | 税理士報告の生成履歴 — **48ファイルはローカルへ書き出し済み（大王決定）** |
| `sync_health_snapshots` | 7 | 同期健全性の夜間スナップショット |
| `print_logs` | 6 | 印刷結果ログ |
| `slip_print_snapshots` | 6 | 印刷スナップショット |
| `cash_deposits` | 5 | 入金 |
| `cash_audit_log` | 3 | 現金の操作監査 |
| `inventory_snapshot_items` | 3 | 在庫スナップショット明細 |
| `inventory_snapshots` | 3 | 在庫スナップショット |
| `cash_expenses` | 2 | 経費 |
| `daily_cash_counts` | 1 | 点鈔記録 |
| `print_tasks` | 1 | 印刷失敗タスク |
| `purchase_payables` | 1 | 買掛金 |
| `shipment_items` | 1 | 出荷明細 |
| `shipments` | 1 | 出荷 |
| `slip_drafts` | 1 | サーバ側の下書き |
| `collection_logs` | 0 | 督促履歴 |
| `copper_prices` | 0 | 銅価（旧テーブル） |
| `customer_billing_rules` | 0 | 請求ルール |
| `customer_events` | 0 | 顧客イベント |
| `customer_prepaid_balances` | 0 | 前払残高 |
| `invoices` | 0 | 請求書 ＋ 顧客詳細の請求書番号メモ |
| `payment_allocations` | 0 | 入金消込 |
| `payments` | 0 | 入金 |
| `purchase_payment_allocations` | 0 | 買掛の充当 |
| `purchase_payments` | 0 | 買掛の支払 |
| `purchase_payment_reconciliations` | 要実測 | 振込支払と銀行明細の照合履歴。元支払と同じアーカイブへ退避する |
| `shipment_adjustments` | 0 | 出荷調整 |
| `shipment_photos` | 0 | 出荷写真 |
| `slip_no_reservations` | 0 | 採番の予約 |
| `sync_changes` | 0 | Excel v4 の変更行（V214 仮番・触発器が書く・30 日で消す）。リセット後の Excel は全件を取り直す |
| `sync_change_purges` | 0 | 上の古い行を消した水位（V214 仮番） |
| `slip_photos` | 0 | 伝票の写真（V73。伝票と一緒にアーカイブへ退避する — 上線初日の public に前の商売の物証は要らない） |
| `vba_channel_heartbeat` | 0 | VBA生存痕跡 |

分類と理由は全テーブルにあり（未記載ゼロ）。
`ResetKeepListGuardTest` が**全移行ファイルを走査**して、実在する表がすべて
KEEP か「意図的に消える」のどちらかに載っていることを機械で強制する。

## 累計の結転（V79・2026-09-06 追加）

2026-09-01 の便は `UPDATE customers SET total_transactions = 0, total_amount = 0, last_transaction_at = NULL;`
を無条件に撃った。データは `archive_20260901` に無傷で残ったが、「何回目の客か」「累計いくら」「最終取引はいつか」は
顧客表にしか無かったので、9,353 人中 9,076 人が「初めて来た人」に化けた（本番実測 2026-09-06: 退避後に来た
279 人中 229 人（82%）に緑の「初回」）。

V79 以降の `reset-for-golive.sh` は 0 に潰さない:

1. 前置門: `to_regprocedure('recompute_customer_archived_baseline()')` が無ければ（V79 未適用）データに触れる前に止まる
2. 退避 → TRUNCATE の後、`SELECT recompute_customer_archived_baseline();` が **全 `archive_YYYYMMDD` から絶対値で**
   `customers.archived_*` を書く（幂等。統合済み旧行は `merged_into_customer_id` を辿って統合先へ）
3. `total_* = archived_*`（public は空なので基線そのもの）
4. 検証段は「非ゼロ = 0」ではなく「累計 = 基線」と「基線を持つ顧客 > 0」を見る（結転の空振りを 0 件に化かさない）

守衛: `ResetKeepListGuardTest.resetCarriesCustomerTotalsIntoArchivedBaseline`（無条件の 0 潰しが戻ったら赤）。

## ● 追加で残す（法人快速署名の核验・V129 候補）— 3 テーブル

| テーブル | 残す理由 |
|---|---|
| `counter_visit_verifications` | 本次の会社と受領者を実際に確認した事実、資料参照、確認人・記録人・時刻。過去画像から再生成できず、顧客統合で帰属を付け替えない。消去不可。 |
| `slip_visit_verifications` | 正式伝票に凍結した核验資料と受付出所。短期受付を掃除した後も保存・再保存の根拠であり、取引退避後も KEEP。消去不可。 |
| `slip_visit_verification_audit` | 操作員が明示差替した以前の証拠、差替受付、実操作員・時刻。現在の控えだけでは復元できない監査で、取引退避後も KEEP。消去不可。 |

## ● 追加で残す（価格に敏感な客の引き留め・V223〔仮番〕・裁定 306）— 4 テーブル

| テーブル | 残す理由 |
|---|---|
| `retention_watch_customers` | 店員が付けた「価格に敏感」の札（誰がいつ付けた・外した）。人の判断で、再生成できない。 |
| `retention_candidate_reviews` | システムの候補への店員の答え。消すと「いいえ」と答えた客がまた候補に出る。 |
| `retention_contacts` | 引き留めの連絡の記録。効果（連絡した後に来たか）の集計の元。 |
| `retention_absence_episodes` | 「離れそうな方」に入った日の記録。「戻ってきた」（入って 30 日以内に来た）の数の元。過去の日付では作り直せない。 |
| `competitor_quote_reports` | 客から聞いた相手の店頭価格（官网価と別の事実）。再取得できない。 |
| `price_notify_consents` | 価格のお知らせ（SMS）の同意（V228〔仮番〕・裁定 306 第③便）。客本人が iPad で ON/OFF にした・店員が止めた事実。消すと断った客にまた聞いてしまう。 |
| `price_notify_consent_events` | 同意の変更の記録（いつ・どの端末・どの受付・どの文言・誰が止めた）。同意の証拠で再生成できない。 |

## ● 追加で残す（競合先の比較する／しない・V233〔仮番〕・大王 2026-12-03）— 1 テーブル

| テーブル | 残す理由 |
|---|---|
| `competitor_settings` | 管理者が選んだ「比べる競合先」。消えると外した社がまた取りに行かれ、比価表・日報に戻ってくる。 |

## ● 追加で残す（看车牌の読み取りモデル・V234〔仮番〕・大王 2026-12-05）— 1 テーブル

| テーブル | 残す理由 |
|---|---|
| `yard_plate_reader_config` | 管理者が選んだ「看车牌」・F8 の読み取りモデルと、誰がいつ切り替えたか。消えると設定ファイルの既定へ黙って戻る。 |

## ● 追加で残す（Excel 売鉄記録の買主の対応・V236〔仮番〕・裁定 307）— 1 テーブル

| テーブル | 残す理由 |
|---|---|
| `excel_buyer_aliases` | Excel の会社名 → 買主。人が画面で一度だけ結んだ対応。消すと全社が「買主が分からない」に戻る。 |

同じ移行の `excel_sale_workbooks` / `excel_sale_snapshots` / `excel_sale_rows` / `excel_sale_row_heads` / `excel_sale_applies` は**消える側**（Excel の表が正本で送り直せば戻る・設定の記録は伝票に従属）。

`retention_alert_log`（朝の Slack を 1 日 1 通にする控え）は**消える側**（`competitor_daily_report_log` と同じ）。
