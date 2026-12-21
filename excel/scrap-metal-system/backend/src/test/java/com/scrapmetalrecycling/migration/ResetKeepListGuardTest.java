package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 9/1 リセットの KEEP 漏れを機械で止める。
 *
 * <h2>なぜ要るのか</h2>
 * <p>{@code reset-for-golive.sh} は「KEEP リストの<b>補集合</b>」を TRUNCATE する。
 * 将来テーブルが増えても取りこぼさない良い設計だが、裏返すと
 * <b>新しい表は既定で消える側に入る</b>。V44 で 29 表を足したので、
 * KEEP に入れ忘れれば「稳定 ID・対応・publication・欠番の理由・Outbox の生バイト・
 * 回執」が上線初日に全部消える。しかも消えたことは<b>その後の発布が失敗して初めて</b>分かる。</p>
 *
 * <p>人が 2 箇所（スクリプトと一覧表）を手で同期する運用に賭けない。
 * 移行ファイルから表名を読み、KEEP か<b>明示的な ephemeral</b> のどちらかに
 * 必ず載っていることを断言する。</p>
 */
@DisplayName("9/1 リセット: 公開価格の durable 表が KEEP から漏れていない")
class ResetKeepListGuardTest {

    /** surefire はモジュールの basedir（= backend/）で走る */
    private static final Path MODULE_DIR = Path.of("").toAbsolutePath();
    private static final Path RESET_SCRIPT =
            MODULE_DIR.getParent().resolve("scripts/reset-for-golive.sh");
    private static final Path TABLE_LIST_DOC =
            MODULE_DIR.getParent().resolve("docs/RESET-TABLE-LIST.md");

    /**
     * <b>意図的に消える側</b>の表。増やすときは「消えても二度と戻らないものではない」
     * ことを説明できなければならない。
     */
    private static final Set<String> INTENTIONALLY_EPHEMERAL = Set.of(
            // 未使用の grant。15 分で失効する使い捨てなので、消えてよい。
            // 消費済みの再送束縛は excel_price_grants_consumed 側に durable で残る。
            "excel_price_grants",

            // デモの種まきの境目（V237〔仮番〕）。DEMO_MODE の機械でしか行が立たず、本番では常に 0 行。
            // 上線の初期化で消えても何も失わない（デモ機で種をまき直せば作り直される）。
            "demo_seed_watermarks",

            // ── 取引履歴そのもの（アーカイブへ退避してから public を空にする） ──
            // 2026-09-01 の大王裁定で「削除」ではなく「アーカイブして隠す」に変わったので、
            // ここに載っていても<b>データが失われるわけではない</b>（archive_YYYYMMDD に残る）。
            // 意味するのは「上線初日の public には要らない」だけ。
            // slip_photos は伝票の物証（磅秤の読み・荷台・秤量票）。伝票と 1 対 1 の
            // 従属物なので、伝票がアーカイブへ退避するなら写真も一緒に退避する。
            // 上線初日の public に前の商売の写真が残っているほうがおかしい。
            "slips", "slip_items", "slip_audit_log", "slip_print_snapshots", "slip_photos",
            "slip_drafts", "slip_no_reservations",
            // 売鉄記録の検収訂正（V204 仮番・裁定 258）: 当社の計量の写し・確認済の印・仕切書の合計。
            // どれも伝票（slips）に従属するので、伝票と一緒に退避する。
            "sale_record_baselines", "sale_record_checks", "sale_statements",
            // V205〔仮番〕売鉄記録の入金の請求の鍵（二重送信の控え）。入金に従属し、伝票ごと消すなら一緒に消えてよい。
            "sale_payment_requests",
            // V207〔仮番〕仕切書の原本（FAX の走査・写真・PDF）と、取り込んだ時の伝票への結び。伝票に従属する証拠なので、
            // 伝票が archive_YYYYMMDD へ退避するなら一緒に退避する（slip_photos と同じ理屈）。
            // 行の DELETE／中身の UPDATE は trigger が止めるが、TRUNCATE は止めていない＝リセットは通る。
            "sale_statement_originals", "sale_statement_original_slips",
            // V208〔仮番〕売上明細書の版の写し（買主へ見せた数字）と、その版を作った時の伝票への結び。原本と同じく伝票に従属する控えで、
            // 伝票が退避するなら一緒に退避する。行の UPDATE／DELETE は trigger が止めるが、TRUNCATE は止めていない＝リセットは通る。
            "sale_statement_documents", "sale_statement_document_slips",
            // V140 結算の下書き。日結の作業中の一時保存で、正式な日結は daily_cash_counts にしか無い。
            "cash_settlement_drafts",
            // V176 秤の「↓」取り入れ記録。伝票の重量がどこから来たかの控えで、伝票に従属する
            // （伝票と同じく archive_YYYYMMDD へ退避してから public を空にする）。
            "scale_takes",
            // 秤の履歴（裁定 229〔仮番〕）: 秤の事実の控えで、KEEP から指されていない（外部キーなし）。上線リセットは伝票ごと消す作業なので一緒に消えてよい
            "scale_history_events",
            // 重量の動き（大王 12-21）: 1 年で消える控え（外部キーなし）。リセットでは scale_history_events と一緒に消えてよい
            "scale_history_curves",
            "scale_history_spans",
            // 同じ控えの付き物（V198・V199 仮番）。代理の番号と件数、保存期限、消した記録。
            "scale_history_agents", "scale_history_agent_counts", "scale_history_settings", "scale_history_purges",
            // V231〔仮番〕読数ごとの秤の上の車のナンバー。scale_history_events に ON DELETE CASCADE で従属する控えなので、読数と一緒に消えてよい
            "scale_history_plates",
            // V236〔仮番〕Excel 売鉄記録の受け取り（裁定 307）。届いた送信・行の版・行の今の状態・本の登録・伝票へ設定した記録。
            // Excel の表が正本で送り直せば戻り、設定の記録は伝票に従属するので、伝票と一緒に消えてよい。会社名→買主の対応は KEEP 側。
            "excel_sale_workbooks", "excel_sale_snapshots", "excel_sale_rows", "excel_sale_row_heads", "excel_sale_applies",
            // V184（仮番）別収費用の伝票ごとの行。伝票に従属する（伝票と同じく archive_YYYYMMDD へ退避してから空にする）。
            // 種類のマスタ off_slip_charge_types は KEEP 側。
            "slip_off_charges",
            "cash_ledger_entries", "cash_audit_log", "cash_deposits", "cash_expenses",
            // V81 の冪等受領証。日々の現金取引に従属する監査履歴なので、元取引と同じく
            // archive_YYYYMMDD へ全行退避してから public を空にする。
            "cash_business_command_receipts",
            "daily_cash_counts",
            // V122 手で決めた「今日の開始残高」。daily_cash_counts と同じ日々の現金記録の側（Q-20260926-16）
            "daily_cash_openings",
            // V163 STEP 1「印紙代を取り出しました」。決算の前の作業の印で、決算した日は daily_cash_counts の行へ写してある
            "daily_cash_stamp_outs",
            // V125 法人客の社名を国税庁で点検した控え（BOARD #55/#61 ④）。国税庁から取り直せる点検の結果で、
            // 顧客マスタには何も書いていない（読むだけの一覧）。消えても次のジョブが貯め直す
            "company_name_reviews",
            "purchase_payables", "purchase_payments", "purchase_payment_allocations",
            "purchase_payment_reconciliations",
            "invoices", "payments", "payment_allocations", "collection_logs",
            "customer_prepaid_balances", "customer_events", "customer_billing_rules",
            "shipments", "shipment_items", "shipment_adjustments", "shipment_photos",
            "outbound_shipments", "outbound_shipment_items",
            "inventory_snapshots", "inventory_snapshot_items", "inventory_transactions",
            "monthly_tax_reports", "monthly_tax_report_files",
            "print_logs", "print_tasks",

            // ── 毎日/定期に取り直すので、持ち越す意味が無いもの ──
            "market_prices", "competitor_prices", "competitor_daily_report_log",
            "copper_prices", "price_alerts",

            // ── 日々の詳細同期ログ。統一監査 vba_write_events は KEEP する ──
            "vba_sync_logs", "vba_channel_heartbeat", "sync_health_snapshots",

            // Excel v4 の変更行・消した水位（V214 仮番）。伝票と一緒に消える側 ——
            // リセット後の Excel は全件を取り直す
            "sync_changes", "sync_change_purges",

            // 起動時に DataInitializer が 16 件を入れ直す
            "expense_categories",

            // 移行ファイルには CREATE が無い旧表（KNOWN_NOT_IN_MIGRATIONS 参照）。
            // V1 以前からある旧出納帳で、現行は cash_ledger_entries が本体。
            "cash_ledger",

            // ── V71 三勘定現金締め: 運用で増える履歴側 ──
            // 勘定の定義・採番カーソル・移行監査（seed の 4 表）は KEEP。
            // ここは日々の記帳で増えるもので、アーカイブへ退避してから public を空にする。
            "cash_events", "cash_postings", "cash_event_denomination_lines",
            "cash_transfers", "cash_control_periods",
            "cash_custody_handover_actions",
            "cash_count_sessions", "cash_count_attempts",
            "cash_count_denomination_lines", "cash_count_session_actions",
            "cash_close_versions", "cash_close_envelope_verifications",
            "cash_variance_cases", "cash_variance_case_actions", "cash_variance_settlements",
            "cash_action_approvals",
            // V72 金庫の実査。点検セッション・期間・イベントを NOT NULL で参照するので、
            // 本体を退避するならこれも一緒に退避しないと外部キーで TRUNCATE が止まる。
            "cash_spot_counts",
            "restricted_cash_envelopes", "restricted_cash_envelope_actions",

            // seed だが中身は旧 daily_cash_counts の写しで、NOT NULL 参照を持つ。
            // 本体を退避するので写しも一緒に退避する（残すと外部キーで TRUNCATE が止まる）。
            "cash_legacy_close_snapshots", "cash_legacy_total_repairs",

            // ── V74 身分証写し: 消えてよい 2 表 ──
            // 3 分で EXPIRED になる作業行。エージェントが引き取って画像を返した時点で
            // 役目が終わり、残っていても「その日どの依頼が流れたか」の診断にしかならない。
            // 画像の実体と監査（customer_id_documents / customer_id_document_audit）は KEEP 側。
            "customer_id_scan_jobs",
            // V128: 送出作業行と凍結PDFは取引の退避と一緒にarchiveへ残す。
            // publicから再送しない。printed_at/帳簿/署名の正本は変更しない。
            "slip_agent_print_jobs",
            // 単一行の生存痕跡。次のポーリング（既定 5 秒）で書き直される。
            // 消えている間はエージェント欄がオフライン表示になるだけで、手動アップロードは通る。
            "scanner_agent_heartbeat",

            // V83: 失敗試行は最長 1 時間で掃除する短期保護。上線リセットで旧環境の
            // IP/操作員にかかった 15 分ロックを新環境へ持ち越す意味はない。
            "auth_login_attempts",
            // ── V80 来場車両の識別: 消えてよい 6 表 ──
            // ここは「今日カメラが何を見たか」であって、業務の記録ではない。
            // 消えると失うのは当日の作業位カード・待機看板の中身だけで、
            // 「この車はこの客」という学習の成果は KEEP 側（vehicles /
            // vehicle_customer_links / vehicle_exemplars）に残る。
            // 保持期間そのものが場内 14 日・門外 7 日なので、リセットで消えるのは
            // 運用上「少し早く掃除が走った」以上の意味を持たない。
            //
            // 単一行の生存痕跡。次のハートビート（15 秒）で書き直される。
            "yard_agent_heartbeat",
            // 作業位に車が停まった 1 件と、その画像（BYTEA）。
            // frames は events への FK CASCADE なので、events を消せば道連れになる。
            "yard_vehicle_events", "yard_vehicle_event_frames",
            // 待機区の広角スナップと、そこに写っていた車 1 台ずつ。
            // sightings は snapshots への FK CASCADE。
            "yard_waiting_snapshots", "yard_vehicle_sightings",
            // 「いま場内に居る車」の見かけ上の追跡。営業終了で全部 EXPIRED になる類。
            "yard_vehicle_tracks",
            // V93: カウンターの 1 回の接客。書きかけの申告内容もここに居るので、
            // 消えて困るものは何も無い（受け取れば主档へ移る・受け取らなければ捨てる）。
            // 端末の登録簿 counter_devices は逆に KEEP —— 消えると全 iPad が使えなくなる。
            "counter_sessions",
            // V156: OCR 端末の画面の録画。48 時間で自ら消える一時物（証件の内容が映るので残さない）
            "counter_screen_chunks",
            // V156: 上の録画を回放した控え。上線リセットでは録画（テストの客）ごと消えるので、
            // 見た控えだけ残しても指す先が無い。リセット後の回放から記録し直す。
            "counter_screen_replay_audit",
            // V159: OCR 平板の使用統計（頁・釦・欄の機械の語だけ）。受付と同じ運営の作業記録で、
            // 上線リセットで消えてよい（統計はリセット後の営業から積み直す）。KEEP から指されてもいない。
            "counter_ux_events",
            // V190（仮番）: 明細待ちスロットの抽選と、PC が録っている途中の合計。どちらも受付（counter_sessions）に
            // 従属する来場の記録で、上線リセットで受付ごと消えてよい。設定 counter_slot_settings・counter_slot_bands は KEEP。
            "counter_slot_draws",
            "counter_slot_draft_totals",
            // V170: PC 開単の操作の軌跡（客の資料を原样で持つ・ADMIN だけが読む・90 日で自ら消える）と、
            // その開関の単一行。どちらも運営の作業記録で、上線リセットで消えてよい（営業開始後から積み直す）。
            // KEEP から指されてもいない（外部キーなし）。
            "pc_trace_events", "pc_trace_settings",
            // V195（仮番）: 電話で探した監査（誰・いつ・どの画面だけ・90 日で自ら消える）。運営の作業記録で、
            // 上線リセットで消えてよい（営業開始後から積み直す）。KEEP から指されてもいない（外部キーなし）。
            "phone_search_audit",
            // V224（仮番）: 本人確認書を「探して選ぶ」で探した監査（誰・いつ・条件の種類・件数・90 日で自ら消える）。
            // 運営の作業記録で、上線リセットで消えてよい。KEEP から指されてもいない（外部キーなし）。
            "honnin_search_audit",
            // V166: 固定端末の 6 桁コード（10 分・1 回きり）。使い捨てで、消えれば管理者がもう一度出すだけ。
            // 登録簿 registered_terminals（KEEP）を指すだけで、KEEP から指されてはいない。
            "terminal_enroll_codes",
            // V212（仮番）: 店舗アプリのモジュールの租約（誰が印刷を動かしているか・45 秒で切れる）。
            // 消えても次の心跳で取り直すだけ。登録簿 registered_terminals（KEEP）を指すだけで、KEEP から指されてはいない。
            "store_agent_module_leases",
            // V134: 外場（FIELD）の端末と共有作業。班次ごとの作業記録と端末の鍵で、
            // 班次（counter_shifts・KEEP）から外部キーで参照するだけ ── 消えても班次は残る。
            // 上線リセットで消えれば外場端末は班次コードでもう一度入り直す（鍵は再発行される）。
            // 本番の営業記録（伝票・出納帳）はこれらに依存しない。残す表からこれらを指す外部キーは無い。
            "field_terminals", "sw_principals", "sw_device_bindings", "shared_work_call_counters",
            "shared_works", "shared_work_lines", "shared_work_readings", "shared_work_requests",
            "shared_work_recorded_sources", "shared_work_field_part", "shared_work_core_bindings",
            "shared_work_binding_heads", "shared_work_core_targets", "shared_work_adoptions",
            "shared_work_adoption_sources", "shared_work_pending_revisions", "shared_work_mutations",
            "shared_work_events", "shared_work_pc_tab_registrations",
            // V162: 外場メモ・内場→外場の戻し・初回印刷の控え。どれも共有作業（上の表）にぶら下がる作業記録で、
            // 作業と一緒に消えてよい。印刷の控えは伝票番号を写しで持つだけで slips を外部キーで指さない（伝票は KEEP のまま）。
            "shared_work_field_remarks", "shared_work_field_returns", "shared_work_print_finals",
            // V182〔仮番〕: 外場の来場と、その標签から作った 1 枚目の伝票の結び（作廃で来場を終わらせる手がかり）。
            // 共有作業にぶら下がる作業記録で作業と一緒に消えてよい。slips（KEEP）を指すだけで、KEEP から指されてはいない。
            "shared_work_slip_links",
            // V206〔仮番〕: 外場に見せる客の名（PC のタブの名の写し・電話住所なし）。共有作業にぶら下がり作業と一緒に消えてよい。
            "shared_work_customer_labels",
            // V133: 一時計量票（正式な伝票ではない計量の紙）。伝票・受付と同じ「運営の作業記録」で、
            // 上線リセットで消えてよい（正式番号・現金・台帳に何も影響しない）。KEEP から外部キーで指されてもいない。
            "temp_weigh_slips",
            // V136: 明細の確認（販売＝確認＋署名・買取＝確認）と「PC が閉じるまで iPad に残す」印。
            // counter_sessions にだけぶら下がる接客の作業記録（本人確認の法定列ではない）なので、
            // 受付と一緒に消えてよい。KEEP から指されてもいない。
            "counter_detail_confirmations",
            // V216〔仮番〕: 顔照合の結果の控え（裁定 271〔仮番〕）。何も指さず KEEP からも指されない一回ごとの記録で、
            // 上線リセットで消えてよい。開関と告示 counter_face_settings・基準の顔 customer_faces・
            // 拒否名簿 customer_face_opt_outs は KEEP（拒否が消えると断った客をまた照合してしまう）。
            "counter_face_checks",
            // V217〔仮番〕C の探した結果（24 時間で消す・画像なし）。顔庫 customer_face_index は KEEP
            // （消すと AWS 側の face が孤児になる＝行を消すのは CounterFaceIndexService が DeleteFaces してからだけ）。
            "counter_face_searches",
            // V223〔仮番〕朝の価格差の Slack を 1 日 1 通にする控え（裁定 306）。competitor_daily_report_log と同じく
            // 消えても翌朝また判定し直すだけ。何も指さず KEEP からも指されない。
            "retention_alert_log");

    /**
     * <b>この守衛の既知の死角</b>: 移行ファイルの CREATE TABLE から表を起こしているので、
     * 「DB には在るが移行では作られていない表」は見えない。2026-09-01 に本番ミラーで
     * 実測した結果、該当は次の 2 つだけだった（どちらも扱いは決まっている）。
     * <ul>
     *   <li>{@code cash_ledger} … V1 以前からある旧出納帳。退避+消去の側（実測 1,448 行）</li>
     *   <li>{@code flyway_schema_history} … Flyway が自分で作る。KEEP 側</li>
     * </ul>
     * 新しくこの種の表が増えたら、ここへ理由つきで足すこと。
     */
    private static final Set<String> KNOWN_NOT_IN_MIGRATIONS =
            Set.of("cash_ledger", "flyway_schema_history");

    private String resetScript() throws IOException {
        assertThat(RESET_SCRIPT).as("リセットスクリプト: " + RESET_SCRIPT).exists();
        return Files.readString(RESET_SCRIPT, StandardCharsets.UTF_8);
    }

    private static final Path MIGRATION_DIR =
            MODULE_DIR.resolve("src/main/resources/db/migration");

    /** 全移行ファイルの中身を1本に繋いで返す */
    private String allMigrations() throws IOException {
        assertThat(MIGRATION_DIR).as("移行ディレクトリ: " + MIGRATION_DIR).exists();
        StringBuilder sb = new StringBuilder();
        try (Stream<Path> files = Files.list(MIGRATION_DIR)) {
            for (Path f : files.filter(f -> f.getFileName().toString().endsWith(".sql")).toList()) {
                sb.append(Files.readString(f, StandardCharsets.UTF_8)).append('\n');
            }
        }
        return sb.toString();
    }

    /**
     * <b>いま実在する</b>表の名前をすべて拾う。
     *
     * <p>2026-09-01 まではここが V44 一枚しか読んでおらず、V45〜V70 で生えた表
     * （商品の実物写真・商品間の価格連動・競合品目の対応・価格中心の投影状態…）が
     * まるごと検査の外に落ちていた。補集合方式は「載っていない表は消える」なので、
     * <b>検査していない＝消える</b>。全ファイルを読むように直した。</p>
     *
     * <p>CREATE されたあと DROP された表（V16 の現場計量三表、V19 の daily_stats）は
     * 本番に存在しないので差し引く。</p>
     */
    private Set<String> liveTables() throws IOException {
        String sql = allMigrations();
        Set<String> tables = new LinkedHashSet<>();
        Matcher c = Pattern.compile("(?i)CREATE TABLE (?:IF NOT EXISTS )?([a-z0-9_]+)").matcher(sql);
        while (c.find()) tables.add(c.group(1).toLowerCase());
        assertThat(tables).as("移行が表を1つも作っていないのは異常").isNotEmpty();

        Matcher d = Pattern.compile("(?i)DROP TABLE (?:IF EXISTS )?([a-z0-9_]+)").matcher(sql);
        while (d.find()) tables.remove(d.group(1).toLowerCase());
        return tables;
    }

    private Set<String> keepList() throws IOException {
        Matcher m = Pattern.compile("^KEEP=\"(.*)\"$", Pattern.MULTILINE).matcher(resetScript());
        assertThat(m.find()).as("KEEP= の行が読めること").isTrue();
        Set<String> keep = new LinkedHashSet<>();
        for (String raw : m.group(1).split(",")) {
            keep.add(raw.trim().replace("'", ""));
        }
        return keep;
    }

    @Test
    @DisplayName("実在する表はすべて KEEP か「意図的に消える」のどちらかに載っている（全移行を走査）")
    void everyNewTableIsClassified() throws IOException {
        Set<String> keep = keepList();
        Set<String> unclassified = new LinkedHashSet<>();
        for (String table : liveTables()) {
            if (!keep.contains(table) && !INTENTIONALLY_EPHEMERAL.contains(table)) {
                unclassified.add(table);
            }
        }
        assertThat(unclassified)
                .as("KEEP に入れ忘れた表（リセットの補集合方式なので<b>既定で消える</b>）。"
                        + "残すなら KEEP へ、消してよいなら INTENTIONALLY_EPHEMERAL へ理由つきで足すこと")
                .isEmpty();
    }

    @Test
    @DisplayName("「消えると二度と戻らない」表は必ず KEEP に居る（名指しで固定する）")
    void criticalTablesAreExplicitlyKept() throws IOException {
        Set<String> keep = keepList();
        List<String> mustKeep = List.of(
                "slip_source_identities",              // Published order numbers must never be reused.
                "price_history",                       // 受控 60 の正式な改価監査（Codex 審査 #8。
                                                       //  V44 以降は相場観測ではなく監査。全改価経路が書く）
                "product_tax_material_audit",         // 品目の税務材質既定を誰がなぜ変えたか。再生成できない
                "public_price_items",                  // 固定 18 項の身元
                "controlled_products",                 // 受控 60 の名簿
                "public_price_mapping_versions",       // 業務確認済みの対応
                "public_price_mappings",
                "public_price_publications",           // 不可変な発布履歴
                "public_price_publication_items",      // 凍結された 18 項
                "publication_revision_counter",        // 巻き戻すと番号を再利用してしまう
                "publication_revision_reservations",   // 欠番とその理由
                "price_publish_outbox",                // 生バイトの正本
                "price_publish_delivery_attempts",     // 応答喪失後の replay 受理の根拠
                "price_publish_receipts",              // 回滚目標の根拠
                "price_publish_error_receipts",        // 相手が何をどう拒んだか（対帳の材料）
                "website_active_state_current",        // 官网基線の現在値（到着順ではなく observedAt）
                "excel_price_grants_consumed",         // 再送の只読束縛
                "excel_import_batches",
                "operator_capabilities",               // 消すと上線後に誰も発布できない
                "auth_token_epoch",                    // 世代を戻すと旧トークンが復活する
                "emergency_lockdown",                  // 緊急ロックの単一行。消えると状態が読めず全要求が 503
                "emergency_lockdown_events",           // 緊急ロックを押した／解いた監査。再生成できない
                "emergency_recovery_codes",            // 金庫の紙の回復コードと対。消すと紙が無効になる
                "customer_contacts",                  // 顧客台帳の連絡先。再生成できない
                "customer_contact_audit",             // 連絡先変更と名刺確認の監査
                "notification_deliveries",            // 送達済み事実と防重複鍵。消すと同じ通知を再送し得る
                "vba_write_events");                  // Excel緊急書込みの統一監査。再生成できない
        assertThat(keep).as("この重要表のどれかが KEEP から落ちたら上線初日に事故になる")
                .containsAll(mustKeep);
    }

    @Test
    @DisplayName("未使用 grant は KEEP に入れない（ephemeral のまま保つ）")
    void unusedGrantsStayEphemeral() throws IOException {
        assertThat(keepList())
                .as("15 分で失効する使い捨ての verifier を durable にしてはいけない")
                .doesNotContain("excel_price_grants");
    }

    @Test
    @DisplayName("リセット事務の中で JWT 世代を上げている（旧トークンを失効させる）")
    void resetInvalidatesOldTokens() throws IOException {
        String script = resetScript();
        assertThat(script)
                .as("上線の瞬間にログイン中のセッションを一斉に切るため。"
                        + "（2026-09-01 に operators を KEEP へ移したので『id 振り直しで"
                        + "sub=1 が別人になる』という当初の理由は消えたが、"
                        + "上線時に古いセッションを残さない意味は残る）")
                .contains("UPDATE auth_token_epoch")
                .contains("epoch = epoch + 1");
        // TRUNCATE より後、COMMIT より前であること
        int truncate = script.indexOf("EXECUTE stmt;");
        int epoch = script.indexOf("UPDATE auth_token_epoch");
        int commit = script.indexOf("COMMIT;");
        assertThat(epoch).as("削除の後に置く").isGreaterThan(truncate);
        assertThat(epoch).as("同じ事務の中に置く（別事務だと片方だけ効く）").isLessThan(commit);
    }

    /**
     * V79（2026-09-06）: 顧客の累計は 0 に潰さず、退避分の基線（archived_*）へ結転する。
     *
     * <p>2026-09-01 の便はここで {@code UPDATE customers SET total_transactions = 0 ...} を
     * 無条件に撃ち、9,353 人中 9,076 人が「初めて来た人」に化けた（老客の 8 割に緑の「初回」）。
     * この用例は「その行が二度と戻らないこと」と「結転関数を退避の後・COMMIT の前に呼ぶこと」を固定する。</p>
     */
    @Test
    @DisplayName("V79: 顧客の累計は 0 に潰さず退避基線へ結転する（9,076 人を「初回」に化かした行が無いこと）")
    void resetCarriesCustomerTotalsIntoArchivedBaseline() throws IOException {
        String script = resetScript();
        assertThat(script)
                .as("結転関数を呼び、total_* を基線そのものに揃える")
                .contains("SELECT recompute_customer_archived_baseline();")
                .contains("total_transactions  = archived_transactions")
                .contains("last_transaction_at = archived_last_transaction_at");
        assertThat(script)
                .as("無条件の 0 潰しが残っている（2026-09-01 の事故そのもの）")
                .doesNotContain("SET total_transactions = 0, total_amount = 0, last_transaction_at = NULL");
        assertThat(script)
                .as("V79 未適用の DB ではデータに触れる前に名指しで止まる")
                .contains("to_regprocedure('recompute_customer_archived_baseline()')");
        // 関数を呼ぶのは TRUNCATE より後（退避スキーマが在る状態）、COMMIT より前（同じ事務）
        int truncate = script.indexOf("EXECUTE stmt;");
        int carry = script.indexOf("SELECT recompute_customer_archived_baseline();");
        int commit = script.indexOf("COMMIT;");
        assertThat(carry).as("退避の後に置く").isGreaterThan(truncate);
        assertThat(carry).as("同じ事務の中に置く").isLessThan(commit);
        // 前置門はデータに触れる前
        int gate = script.indexOf("to_regprocedure('recompute_customer_archived_baseline()')");
        assertThat(gate).as("門が書かれていること").isGreaterThan(0);
        assertThat(gate).as("消す前に落とさないと、気づいた時には手遅れ").isLessThan(truncate);
        // 検証段は「非ゼロ = 0」ではなく「累計 = 基線」を見る（結転後は非ゼロが正しい）
        assertThat(script)
                .doesNotContain("集計列が非ゼロの行")
                .contains("累計 = 退避基線");
    }

    @Test
    @DisplayName("dispatcher の前置検査がデータを消す<b>前</b>に置かれている")
    void dispatcherGateRunsBeforeDeletion() throws IOException {
        String script = resetScript();
        assertThat(script).contains("price_dispatcher_state");
        int gate = script.indexOf("公開価格 dispatcher の前提が満たされていない");
        int deletion = script.indexOf("EXECUTE stmt;");
        assertThat(gate).as("検査が書かれていること").isGreaterThan(0);
        assertThat(gate).as("消す前に落とさないと、気づいた時には手遅れ").isLessThan(deletion);
    }

    @Test
    @DisplayName("アーカイブが TRUNCATE より前に走り、行数を突き合わせている")
    void archiveRunsBeforeTruncateAndVerifiesRowCount() throws IOException {
        String script = resetScript();
        int schema   = script.indexOf("CREATE SCHEMA $ARCHIVE_SCHEMA");
        int copy     = script.indexOf("CREATE TABLE %I.%I AS TABLE public.%I");
        int verify   = script.indexOf("アーカイブの行数が合わない");
        int truncate = script.indexOf("EXECUTE stmt;");
        assertThat(schema).as("アーカイブ先スキーマを作っていること").isGreaterThan(0);
        assertThat(copy).as("退避対象を丸ごと写していること").isGreaterThan(schema);
        assertThat(verify)
                .as("<b>写した行数を突き合わせて、合わなければ例外で巻き戻すこと</b>。"
                        + "「退避したつもりで消した」が起きる余地を残さない")
                .isGreaterThan(copy);
        assertThat(truncate).as("退避してから消す（順序が逆なら全部失う）").isGreaterThan(verify);
    }

    @Test
    @DisplayName("外部キーの向き検査が、データに触れる前に走る")
    void foreignKeyDirectionGateRunsBeforeAnyWrite() throws IOException {
        String script = resetScript();
        int gate    = script.indexOf("残す表が、消す表を参照している");
        int archive = script.indexOf("CREATE SCHEMA $ARCHIVE_SCHEMA");
        assertThat(gate)
                .as("残す表が消す表を参照していると TRUNCATE は構造上止まる（両方空でも）。"
                        + "本番で撃った瞬間に気づくのでは遅いので、先に機械で見る")
                .isGreaterThan(0);
        assertThat(gate).as("データに触れる前に落とすこと").isLessThan(archive);
    }

    @Test
    @DisplayName("KEEP と『意図的に消える』が重複していない（どちらとも読める表を作らない）")
    void keepAndEphemeralDoNotOverlap() throws IOException {
        Set<String> both = new LinkedHashSet<>(keepList());
        both.retainAll(INTENTIONALLY_EPHEMERAL);
        assertThat(both).as("同じ表が両方に載っていると、意図がどちらか読めなくなる").isEmpty();
    }

    @Test
    @DisplayName("『意図的に消える』に実在しない表が混ざっていない（綴り間違いを検出）")
    void ephemeralListHasNoGhosts() throws IOException {
        Set<String> ghosts = new LinkedHashSet<>(INTENTIONALLY_EPHEMERAL);
        ghosts.removeAll(liveTables());
        ghosts.removeAll(KNOWN_NOT_IN_MIGRATIONS);
        assertThat(ghosts)
                .as("移行のどこにも作られていない表名。綴り間違いなら直す。"
                        + "本当に消えた表なら、この一覧からも外す")
                .isEmpty();
    }

    @Test
    @DisplayName("一覧表（RESET-TABLE-LIST.md）も公開価格の表を載せている")
    void tableListDocumentMentionsTheNewTables() throws IOException {
        assertThat(TABLE_LIST_DOC).exists();
        String doc = Files.readString(TABLE_LIST_DOC, StandardCharsets.UTF_8);
        for (String table : List.of("public_price_publications", "price_publish_outbox",
                "operator_capabilities", "auth_token_epoch", "excel_price_grants",
                // 2026-09-01 に KEEP へ足した分（V45〜V70 の取りこぼし）
                "product_website_images", "product_price_relations",
                "competitor_product_mappings", "operators",
                // V74 身分証写し。画像の実体と監査は「消えると二度と戻らない」側
                "customer_id_documents", "customer_id_document_audit",
                // V80 来場車両。学習の成果（この車はこの客）は消えると二度と戻らない側
                "vehicles", "vehicle_customer_links", "vehicle_exemplars",
                "customer_portraits",
                // 本次の核验・正式伝票の凍結・差替監査は短期受付ではない。消えても再生成できない。
                "counter_visit_verifications", "slip_visit_verifications", "slip_visit_verification_audit",
                // V166 固定端末の登録簿。消えると全端末が登録し直し
                "registered_terminals", "terminal_registration_settings",
                // V223〔仮番〕引き留め（裁定 306）。店員の判断と聞き取りの記録で再生成できない
                "retention_watch_customers", "retention_candidate_reviews", "retention_contacts", "retention_absence_episodes",
                "competitor_quote_reports",
                // V228〔仮番〕価格のお知らせの同意（裁定 306 第③便）。客本人の同意・断り・店員の停止の記録で再生成できない
                "price_notify_consents", "price_notify_consent_events")) {
            assertThat(doc).as("この表が唯一の事実源なので、KEEP と両方に足すこと: " + table)
                    .contains(table);
        }
    }
}
