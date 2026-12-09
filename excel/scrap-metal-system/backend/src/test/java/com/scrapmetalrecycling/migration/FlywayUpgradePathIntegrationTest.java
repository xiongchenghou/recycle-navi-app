package com.scrapmetalrecycling.migration;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationVersion;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Flyway の移行連鎖を<b>実 PostgreSQL</b>で流す（Codex 審査 #1 の残欠）。
 *
 * <h2>なぜこのテストが要るのか</h2>
 * <p>@SpringBootTest の統合テストは毎回 clean-room（V1→最新）を暗黙に流している。
 * だが<b>本番はそうではない</b> —— 本番は既に動いている DB の上に新しい移行を足す。
 * V44 は products への回填（integration_id / canonical_code / row_version）を含むので、
 * 「空の DB で通る」と「データが載った DB で通る」は<b>別の主張</b>。</p>
 *
 * <p>さらに、この分支は長らく V42 と V44 しか持っておらず、
 * <b>V42→V43→V44 という実際の連鎖を最終分支の上で証明できていなかった</b>
 * （V43 は main 側にあった）。main を合流した今、その連鎖を本物のファイルで流す。
 * V43 をこちらで書き写して通すのは「同じ番号の別物」を作る行為で、証明にならない。</p>
 *
 * <p>ここは Spring を立てない素の Flyway なので {@code DataInitializer} の埋め戻しは
 * 走らない —— 移行そのものの性質だけを見る。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("Flyway: clean-room / 升級 / 失敗・再起動（実 DB）")
class FlywayUpgradePathIntegrationTest {

    /**
     * この分支が到達すべき最終版。
     *
     * <p><b>マイグレーションを 1 本足したらここも上げる。</b>
     * 上げ忘れるとこのテストが落ちるので、「足したのに気づかれない」ことは起きない
     * — 落ちること自体が仕様。</p>
     */
    // V128 = #433 伝票の代理印刷キュー（本番適用済み）。V129 = #442 商品ごとの固定控除 kg（main #468 で確定）。
    private static final int LATEST = 238;  // V238 = counter_perk_settings.display_mode（特典の表示 新版／旧版／関・大王 2026-12-09〔仮番〕）。 V237 = company_settings.legal_ledger_footer・report_brand_name＋demo_seed_watermarks（演示套件・会社名をコードから外す〔仮番〕）。 V236 = excel_sale_* / excel_buyer_aliases（Excel 売鉄記録の受け取りと照合・裁定 307〔仮番〕）。 V235 = scale_history_plates に source・look_taken_at（看车牌・F8 の結果を大秤の記録へ結ぶ・大王 2026-12-05 問答卡〔仮番〕）。 V234 = yard_plate_reader_config（「看车牌」・F8 のナンバー読み取りモデルを会社設定で選ぶ・Haiku／Sonnet・大王 2026-12-05 問答卡〔仮番〕）。 V233 = competitor_settings（競合先の比較する／しない・大王 2026-12-03 問答卡〔仮番〕）。 V232 = slip_legal_ledger.counterparty_company_phone（法人の会社電話・大王 2026-11-27「两个都印」〔仮番〕・規則 A で合流時に V231→V232 へ振替（#1856/#1858 の V231 が先に合流））。 V231 = scale_history_plates（大秤の読数ごとに秤の上の車のナンバーを文字で残す・大王 2026-11-24 問答卡〔仮番〕・規則 A で合流時に V228→V229→V230→V231 へ振替）。 V230 = counter_print_settings / counter_print_settings_history（受付・買取の伝票を刷る時機＝署名後／確認後・既定 SIGNED・管理者が変える・変更の記録〔仮番〕・規則 A で合流時に V228→V229→V230 へ振替（#1853 の V229 が先に合流））。 V229 = counter_face_settings.lookup_camera_side（受付「顔で探す」の取景の輪をカメラの側へ・AUTO/LEFT/RIGHT/TOP・既定 AUTO〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V227 = counter_face_settings.lookup_align_seconds（受付「顔で探す」の待ち秒数・既定 20・10〜60〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V226 = counter_perk_settings.pick_timeout_sec（特典の盆で待つ秒数を後台の下拉で選ぶ・既定 10 秒・〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V225 = counter_perk_settings.open_video に看板娘 K を足し既定へ（〔仮番〕・規則 A で合流時に V222→V223→V224→V225 へ振替）。 V224 = honnin_search_audit（本人確認書を探して選ぶの監査・条件の種類と件数だけ・規則 A で合流時に V223→V224 へ振替）。 V223 = 価格に敏感な客の引き留め 第①便（札・候補の答え・店頭価格の補録・連絡・朝の Slack の控え・裁定 306〔仮番〕・規則 A で合流時に V222→V223 へ振替）。 V222 = operators.token_epoch ほか・ログインの記録・変更の記録・旧い名前（操作員管理の改版・裁定 305〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V221 = operator_capabilities へ admin の EMERGENCY_LOCK（緊急ロックの特別アカウント・裁定 300〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V220 = counter_ux_events の事象 API・server_ms・http_status（受付 iPad の接口の待ち時間・無感監視 第 4 歩・裁定 302〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V219 = emergency_lockdown / emergency_lockdown_events（緊急ロック・特別アカウントが全員のログインを止める〔仮番〕・規則 A で合流時に V218→V219 へ振替）。 V218 = price_history.old_sale_price / new_sale_price（売値の調価履歴・大王 2026-11-20 問答卡③〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V217 = counter_face_search（受付「顔で客を探す」C・顔庫 customer_face_index＋探した結果 counter_face_searches〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V216 = counter_face_check（受付 iPad 前面カメラの顔照合・隠形版 v5〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V215 = slips.excel_provisional_no / excel_device_id / excel_provisional_conflict（Excel v4 の仮番・〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V214 = sync_changes / sync_change_purges（Excel v4 双方向同期・〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V213 = product_merges / product_merge_items（商品の統合と元に戻す・〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。 V212 = store_agent_devices（店舗アプリ 第 1 期・用途 STORE・設定／暗証番号／租約の 3 表・〔仮番〕・規則 A で合流時に V210→V211→V212 へ振替）。 V211 = customers / counter_sessions の口コミのお願いの回数・時刻＋company_settings.google_review_url（裁定 280〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。V210 = payment_allocations.kind（入金不足を振込手数料として締める行・売鉄記録 裁定 261③〔仮番〕・規則 A で合流時に V228→V229 へ振替（#1849 の V228 が先に合流））。V209 = scale_takes.take_mode
    // V228 = price_notify_consents / price_notify_consent_events（価格のお知らせ（SMS）の同意 第③便・裁定 306〔仮番〕・規則 A で合流時に V226→V228 へ振替）。 V227 = counter_face_settings.lookup_align_seconds（受付「顔で探す」の待ち秒数・既定 20・10〜60〔仮番〕・規則 A で合流時に確定）。 V226 = counter_perk_settings.pick_timeout_sec（特典の盆で待つ秒数を後台の下拉で選ぶ・既定 10 秒・〔仮番〕・規則 A で合流時に確定）。 V225 = counter_perk_settings.open_video に看板娘 K を足し既定へ（〔仮番〕・規則 A で合流時に V222→V223→V224→V225 へ振替）。 V224 = honnin_search_audit（本人確認書を探して選ぶの監査・条件の種類と件数だけ・規則 A で合流時に V223→V224 へ振替）。 V223 = 価格に敏感な客の引き留め 第①便（札・候補の答え・店頭価格の補録・連絡・朝の Slack の控え・裁定 306〔仮番〕・規則 A で合流時に V222→V223 へ振替）。 V222 = operators.token_epoch ほか・ログインの記録・変更の記録・旧い名前（操作員管理の改版・裁定 305〔仮番〕・規則 A で合流時に確定）。 V221 = operator_capabilities へ admin の EMERGENCY_LOCK（緊急ロックの特別アカウント・裁定 300〔仮番〕・規則 A で合流時に確定）。 V220 = counter_ux_events の事象 API・server_ms・http_status（受付 iPad の接口の待ち時間・無感監視 第 4 歩・裁定 302〔仮番〕・規則 A で合流時に確定）。 V219 = emergency_lockdown / emergency_lockdown_events（緊急ロック・特別アカウントが全員のログインを止める〔仮番〕・規則 A で合流時に V218→V219 へ振替）。 V218 = price_history.old_sale_price / new_sale_price（売値の調価履歴・大王 2026-11-20 問答卡③〔仮番〕・規則 A で合流時に確定）。 V217 = counter_face_search（受付「顔で客を探す」C・顔庫 customer_face_index＋探した結果 counter_face_searches〔仮番〕・規則 A で合流時に確定）。 V216 = counter_face_check（受付 iPad 前面カメラの顔照合・隠形版 v5〔仮番〕・規則 A で合流時に確定）。 V215 = slips.excel_provisional_no / excel_device_id / excel_provisional_conflict（Excel v4 の仮番・〔仮番〕・規則 A で合流時に確定）。 V214 = sync_changes / sync_change_purges（Excel v4 双方向同期・〔仮番〕・規則 A で合流時に確定）。 V213 = product_merges / product_merge_items（商品の統合と元に戻す・〔仮番〕・規則 A で合流時に確定）。 V212 = store_agent_devices（店舗アプリ 第 1 期・用途 STORE・設定／暗証番号／租約の 3 表・〔仮番〕・規則 A で合流時に V210→V211→V212 へ振替）。 V211 = customers / counter_sessions の口コミのお願いの回数・時刻＋company_settings.google_review_url（裁定 280〔仮番〕・規則 A で合流時に確定）。V210 = payment_allocations.kind（入金不足を振込手数料として締める行・売鉄記録 裁定 261③〔仮番〕・規則 A で合流時に確定）。V209 = scale_takes.take_mode

    /**
     * この分支に実在する版番号を昇順で。
     *
     * <p><b>連番だと決めつけない。</b> 版番号は全窓口で 1 本の資源なので、並行窓口が
     * 先に取った番号はこの分支に<b>存在しない</b>（今なら V60）。
     * {@code rangeClosed(1, LATEST)} で期待値を作ると、その穴を「移行が抜けている」と
     * 誤検出して落ちる —— 穴は正常な状態であって欠陥ではない。
     * 欠番そのものの正しさ（誰が予約しているかを文書に明記したか）は
     * {@code MigrationVersionRegistryTest} が別に見ている。</p>
     */
    private static List<Integer> versionsOnClasspath() {
        try {
            var resolver = new org.springframework.core.io.support.PathMatchingResourcePatternResolver();
            return java.util.Arrays.stream(resolver.getResources("classpath:db/migration/V*__*.sql"))
                    .map(org.springframework.core.io.Resource::getFilename)
                    .filter(java.util.Objects::nonNull)
                    .map(name -> Integer.parseInt(name.substring(1, name.indexOf("__"))))
                    .distinct()
                    .sorted()
                    .toList();
        } catch (java.io.IOException e) {
            throw new IllegalStateException("移行ファイルを読めない", e);
        }
    }

    /** {@code from} 以降の実在する版番号（適用順の期待値）。 */
    private static List<Integer> versionsFrom(int from) {
        return versionsOnClasspath().stream().filter(v -> v >= from).toList();
    }

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            new PostgreSQLContainer<>("postgres:15-alpine")
                    .withDatabaseName("flywaydb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    private DataSource dataSourceFor(String database) throws SQLException {
        SimpleDriverDataSource admin = new SimpleDriverDataSource(
                new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        new JdbcTemplate(admin).execute("CREATE DATABASE " + database);
        String url = POSTGRES.getJdbcUrl().replace("/flywaydb", "/" + database);
        return new SimpleDriverDataSource(new org.postgresql.Driver(), url,
                POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    private Flyway flyway(DataSource ds, String target) {
        var config = Flyway.configure().dataSource(ds).locations("classpath:db/migration");
        if (target != null) {
            config.target(MigrationVersion.fromVersion(target));
        }
        return config.load();
    }

    private int currentVersion(JdbcTemplate jdbc) {
        return jdbc.queryForObject(
                "SELECT max(version::int) FROM flyway_schema_history WHERE success", Integer.class);
    }

    /** 成功した移行を適用順（installed_rank）に並べた版番号。 */
    private List<Integer> appliedInOrder(JdbcTemplate jdbc) {
        return jdbc.queryForList(
                "SELECT version::int FROM flyway_schema_history "
                        + "WHERE success AND version IS NOT NULL ORDER BY installed_rank",
                Integer.class);
    }

    @Test
    @DisplayName("V132: 取引住所とchoiceは旧伝票を補完せず、JSONを完全に回読できる")
    void transactionProfileMigrationPreservesHistoricalNullsAndChoice() throws SQLException {
        DataSource ds = dataSourceFor("transactionprofile");
        flyway(ds, "131").migrate();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        Long id = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name) "
                + "VALUES(199132,TIMESTAMP '2026-10-03 12:00:00','架空名') RETURNING id", Long.class);
        flyway(ds, null).migrate();
        assertThat(jdbc.queryForMap("SELECT transaction_address,transaction_profile_choice FROM slips WHERE id=?", id))
                .containsEntry("transaction_address", null).containsEntry("transaction_profile_choice", null);
        String choice = "{\"choiceRev\":\"c1\",\"name\":{\"source\":\"REGISTERED\",\"value\":\"架空名\"},"
                + "\"address\":{\"source\":\"CUSTOM\",\"value\":\"本次住所\"}}";
        jdbc.update("UPDATE slips SET transaction_address=?,transaction_profile_choice=? WHERE id=?", "本次住所", choice, id);
        assertThat(jdbc.queryForMap("SELECT transaction_address,transaction_profile_choice FROM slips WHERE id=?", id))
                .containsEntry("transaction_address", "本次住所").containsEntry("transaction_profile_choice", choice);
        assertThatThrownBy(() -> jdbc.update("UPDATE slips SET transaction_profile_choice='[]' WHERE id=?", id))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    // ────────────────────────────── ① clean-room ──────────────────────────────

    @Test
    @DisplayName("clean-room: 空の DB に V1→最新が一度も失敗せず通り、連鎖に 42→43→44 が本当に含まれる")
    void cleanRoomMigrationReachesLatest() throws SQLException {
        DataSource ds = dataSourceFor("cleanroom");
        MigrateResult result = flyway(ds, null).migrate();

        assertThat(result.success).isTrue();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        assertThat(currentVersion(jdbc)).as("最終版").isEqualTo(LATEST);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM flyway_schema_history WHERE NOT success", Integer.class))
                .isZero();

        // Codex の指摘の核心: 「V42 と V44 だけ」ではなく実際の連鎖であること
        List<Integer> applied = appliedInOrder(jdbc);
        assertThat(applied).as("V43 を飛ばしていない").contains(42, 43, 44);
        assertThat(applied.indexOf(42)).isLessThan(applied.indexOf(43));
        assertThat(applied.indexOf(43)).isLessThan(applied.indexOf(44));
        assertThat(applied).as("実在する移行が 1 本残らず、ファイル名の順に適用される")
                .containsExactlyElementsOf(versionsOnClasspath());

        assertThat(jdbc.queryForObject("SELECT count(*) FROM public_price_items", Integer.class))
                .as("固定 18 項の身元が入る").isEqualTo(18);
        assertThat(jdbc.queryForList(
                "SELECT column_name FROM information_schema.columns "
                        + "WHERE table_schema='public' AND table_name='company_settings' "
                        + "AND column_name IN ('default_nav_order_json','default_mobile_nav_order_json') "
                        + "ORDER BY column_name",
                String.class))
                .as("V82 は PC と手機の全社既定を別列で持つ")
                .containsExactly("default_mobile_nav_order_json", "default_nav_order_json");
        assertProductPriceCenterExtension(jdbc);
    }

    @Test
    @DisplayName("V128→候補: 既存商品・伝票明細は不変、固定控除は0で初期化し範囲外を拒む")
    void upgradeFromV128PreservesSnapshotsAndEnforcesDefaultWeightDeduction() throws SQLException {
        DataSource ds = dataSourceFor("upgrade_from_128_deduction");
        assertThat(flyway(ds, "128").migrate().success).isTrue();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        assertThat(currentVersion(jdbc)).isEqualTo(128);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM information_schema.columns "
                + "WHERE table_name='products' AND column_name='default_weight_deduction'", Integer.class))
                .as("新列の無い既存 DB から開始する").isZero();

        Long productId = jdbc.queryForObject("INSERT INTO products "
                        + "(name,unit_price,dust_rate,unit,category,is_active) "
                        + "VALUES ('控除升級・既存商品',250,5,'kg','鉄類',TRUE) RETURNING id", Long.class);
        Long slipId = jdbc.queryForObject("INSERT INTO slips "
                        + "(slip_no,transaction_date,customer_name,total_net_weight,total_amount,tax_amount) "
                        + "VALUES (900128,'2026-09-30 10:00:00','合成升級試験',88,22000,2000) RETURNING id", Long.class);
        jdbc.update("INSERT INTO slip_items (slip_id,line_no,product_id,product_name,gross_weight,"
                        + "empty_weight,dust_rate,dust_deduction,weight_deduction,net_weight,unit_price,amount) "
                        + "VALUES (?,1,?,'控除升級・当時の商品名',100,0,5,5,7,88,250,22000)", slipId, productId);
        List<String> productsBefore = jdbc.queryForList(
                "SELECT (to_jsonb(p)-'default_weight_deduction')::text FROM products p ORDER BY id", String.class);
        List<Map<String, Object>> slipsBefore = jdbc.queryForList("SELECT * FROM slips ORDER BY id");
        List<Map<String, Object>> itemsBefore = jdbc.queryForList("SELECT * FROM slip_items ORDER BY id");

        MigrateResult result = flyway(ds, "129").migrate();
        assertThat(result.success).isTrue();
        assertThat(result.migrationsExecuted).isEqualTo(1);
        assertThat(currentVersion(jdbc)).isEqualTo(129);
        assertThat(jdbc.queryForList(
                "SELECT (to_jsonb(p)-'default_weight_deduction')::text FROM products p ORDER BY id", String.class))
                .as("新列以外の商品データ・身元は一字も変えない").isEqualTo(productsBefore);
        assertThat(jdbc.queryForList("SELECT * FROM slips ORDER BY id")).isEqualTo(slipsBefore);
        assertThat(jdbc.queryForList("SELECT * FROM slip_items ORDER BY id")).isEqualTo(itemsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM products WHERE default_weight_deduction<>0 "
                + "OR default_weight_deduction IS NULL", Integer.class)).isZero();

        for (String legal : List.of("0", "10.25", "99999")) {
            jdbc.update("UPDATE products SET default_weight_deduction=? WHERE id=?", new BigDecimal(legal), productId);
            assertThat(jdbc.queryForObject("SELECT default_weight_deduction FROM products WHERE id=?",
                    BigDecimal.class, productId)).isEqualByComparingTo(legal);
        }
        for (String illegal : List.of("-0.01", "100000")) {
            assertThatThrownBy(() -> jdbc.update("UPDATE products SET default_weight_deduction=? WHERE id=?",
                    new BigDecimal(illegal), productId)).hasMessageContaining("ck_products_default_weight_deduction");
        }
        assertThatThrownBy(() -> jdbc.update("UPDATE products SET default_weight_deduction=NULL WHERE id=?", productId))
                .hasMessageContaining("default_weight_deduction");
        assertThat(jdbc.queryForObject("SELECT default_weight_deduction FROM products WHERE id=?",
                BigDecimal.class, productId)).isEqualByComparingTo("99999");
        assertThat(jdbc.queryForList("SELECT * FROM slip_items ORDER BY id"))
                .as("商品控除を変えても過去の7kg控除・正味88kg・金額22000円は不変").isEqualTo(itemsBefore);
        assertThat(flyway(ds, "129").migrate().migrationsExecuted).as("V129 の再起動時に再実行しない").isZero();
        assertThat(flyway(ds, null).migrate().success).isTrue();
        assertThat(currentVersion(jdbc)).isEqualTo(LATEST);
        assertThat(jdbc.queryForObject("SELECT price_tax_mode FROM slip_items WHERE slip_id=?", String.class, slipId)).isEqualTo("EXCL");
        assertThat(jdbc.queryForObject("SELECT weight_deduction FROM slip_items WHERE slip_id=?", BigDecimal.class, slipId)).isEqualByComparingTo("7");
        assertThat(jdbc.queryForObject("SELECT total_amount FROM slips WHERE id=?", BigDecimal.class, slipId)).isEqualByComparingTo("22000");
        assertThat(flyway(ds, null).migrate().migrationsExecuted).as("最終組合せの再起動でも再実行しない").isZero();
    }

    @Test
    @DisplayName("V176→V177: 売りの控除 % は鉄類だけ 1・他は 0、既存の商品データと伝票は不変、範囲外を拒む")
    void upgradeFromV176SeedsSaleDeductionRateForIronOnly() throws SQLException {
        DataSource ds = dataSourceFor("upgrade_from_176_sale_deduction");
        assertThat(flyway(ds, "176").migrate().success).isTrue();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM information_schema.columns "
                + "WHERE table_name='products' AND column_name='sale_deduction_rate'", Integer.class))
                .as("新列の無い既存 DB から開始する").isZero();
        Long ironCategory = jdbc.queryForObject("INSERT INTO product_categories (name) VALUES ('鉄類') "
                + "ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id", Long.class);
        Long byName = jdbc.queryForObject("INSERT INTO products (name,unit_price,dust_rate,unit,category,is_active) "
                + "VALUES ('売控除・鉄（分類名）',43,5,'kg','鉄類',TRUE) RETURNING id", Long.class);
        Long byId = jdbc.queryForObject("INSERT INTO products (name,unit_price,dust_rate,unit,category,category_id,is_active) "
                + "VALUES ('売控除・鉄（分類 id）',43,5,'kg',NULL,?,TRUE) RETURNING id", Long.class, ironCategory);
        Long other = jdbc.queryForObject("INSERT INTO products (name,unit_price,dust_rate,unit,category,is_active) "
                + "VALUES ('売控除・アルミ',200,0,'kg','アルミ',TRUE) RETURNING id", Long.class);
        List<String> productsBefore = jdbc.queryForList(
                "SELECT (to_jsonb(p)-'sale_deduction_rate')::text FROM products p ORDER BY id", String.class);
        List<Map<String, Object>> itemsBefore = jdbc.queryForList("SELECT * FROM slip_items ORDER BY id");

        MigrateResult result = flyway(ds, "177").migrate();
        assertThat(result.success).isTrue();
        assertThat(result.migrationsExecuted).isEqualTo(1);
        assertThat(jdbc.queryForList(
                "SELECT (to_jsonb(p)-'sale_deduction_rate')::text FROM products p ORDER BY id", String.class))
                .as("新列以外の商品データ（ダスト率 5% を含む）は一字も変えない").isEqualTo(productsBefore);
        assertThat(jdbc.queryForList("SELECT * FROM slip_items ORDER BY id")).isEqualTo(itemsBefore);
        for (Long iron : List.of(byName, byId)) {
            assertThat(jdbc.queryForObject("SELECT sale_deduction_rate FROM products WHERE id=?", BigDecimal.class, iron))
                    .as("鉄類（分類名でも分類 id でも）は 1%").isEqualByComparingTo("1");
        }
        assertThat(jdbc.queryForObject("SELECT sale_deduction_rate FROM products WHERE id=?", BigDecimal.class, other))
                .as("鉄類以外は控除なし").isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM products WHERE sale_deduction_rate IS NULL", Integer.class)).isZero();
        for (String illegal : List.of("-0.01", "100.01")) {
            assertThatThrownBy(() -> jdbc.update("UPDATE products SET sale_deduction_rate=? WHERE id=?",
                    new BigDecimal(illegal), other)).hasMessageContaining("ck_products_sale_deduction_rate");
        }
        assertThat(flyway(ds, "177").migrate().migrationsExecuted).as("V177 の再起動時に再実行しない").isZero();
        assertThat(flyway(ds, null).migrate().success).isTrue();
        assertThat(currentVersion(jdbc)).isEqualTo(LATEST);
    }

    // ───────────────────── ② V41 の既存 DB を最新まで上げる ─────────────────────

    @Test
    @DisplayName("升級: V41 の生きた DB に V42→…→最新を順に流す")
    void upgradeFromV41AppliesWholeChain() throws SQLException {
        DataSource ds = dataSourceFor("upgrade_from_41");
        assertThat(flyway(ds, "41").migrate().success).isTrue();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        assertThat(currentVersion(jdbc)).isEqualTo(41);

        // V44 適用前は身元の列がまだ無い
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM information_schema.columns "
                        + "WHERE table_name = 'products' AND column_name = 'integration_id'",
                Integer.class)).isZero();

        // 生きたデータ（V44 の回填対象）
        jdbc.update("INSERT INTO products (name, unit_price) VALUES ('升級試験・銅', 1200)");
        jdbc.update("INSERT INTO products (name, unit_price) VALUES ('升級試験・真鍮', 800)");

        MigrateResult result = flyway(ds, null).migrate();
        assertThat(result.success).isTrue();
        assertThat(result.migrationsExecuted).as("V42 以降すべて").isEqualTo(versionsFrom(42).size());
        assertThat(currentVersion(jdbc)).isEqualTo(LATEST);

        List<Integer> applied = appliedInOrder(jdbc);
        assertThat(applied.subList(applied.size() - versionsFrom(42).size(), applied.size()))
                .as("適用順は 42→43→44→…")
                .containsExactlyElementsOf(versionsFrom(42));

        assertBackfilledIdentity(jdbc);
        assertProductPriceCenterExtension(jdbc);
        assertThat(jdbc.queryForObject(
                "SELECT unit_price FROM products WHERE name = '升級試験・銅'", BigDecimal.class))
                .as("既存の価格には触らない").isEqualByComparingTo("1200");
    }

    // ─────────────── ③ V42・V43 まで入った DB に V44→最新を足す ───────────────

    @Test
    @DisplayName("升級: 本番相当（V43 済み）の DB に V44→最新が順に適用される")
    void upgradeFromV43AppliesThroughLatest() throws SQLException {
        DataSource ds = dataSourceFor("upgrade_from_43");
        assertThat(flyway(ds, "43").migrate().success).isTrue();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        assertThat(currentVersion(jdbc)).isEqualTo(43);
        assertThat(appliedInOrder(jdbc)).contains(42, 43);

        jdbc.update("INSERT INTO products (name, unit_price) VALUES ('本番相当・鉄', 30)");

        MigrateResult result = flyway(ds, null).migrate();
        assertThat(result.success).isTrue();
        assertThat(result.migrationsExecuted).as("残りは V44 以降").isEqualTo(versionsFrom(44).size());
        assertThat(currentVersion(jdbc)).isEqualTo(LATEST);
        assertBackfilledIdentity(jdbc);
        assertProductPriceCenterExtension(jdbc);

        // 升級後の DB でトリガーが生きている（アプリの 3 経路に依存しない採番）
        jdbc.update("INSERT INTO products (name, unit_price) VALUES ('升級後の新商品', 500)");
        assertThat(jdbc.queryForObject(
                "SELECT integration_id IS NOT NULL AND canonical_code IS NOT NULL "
                        + "FROM products WHERE name = '升級後の新商品'", Boolean.class)).isTrue();
        assertThatThrownBy(() ->
                jdbc.update("UPDATE products SET integration_id = gen_random_uuid() "
                        + "WHERE name = '升級後の新商品'"))
                .as("不変の身元は書き換えられない").hasMessageContaining("不変");
    }

    @Test
    @DisplayName("升級: 本番相当64商品を持つV52 DBは18项选择和确认映射を同時に作る")
    void upgradeFromV52SeedsVerifiedCutoverWithoutChangingBusinessData() throws SQLException {
        DataSource ds = dataSourceFor("upgrade_from_52_products");
        assertThat(flyway(ds, "52").migrate().success).isTrue();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        assertThat(currentVersion(jdbc)).isEqualTo(52);

        jdbc.update("INSERT INTO products (id,name,unit_price,unit,is_active) "
                + "SELECT n,'本番相当商品-' || n,100,'kg',TRUE FROM generate_series(1,64) n");
        // id を明示して入れると連番は進まない。本番はアプリ経由で作られているので
        // 連番と max(id) は揃っている（2026-08-29 実測: last_value=1046=max(id)）。
        // 揃えておかないと「以後どの移行も products に 1 行も足せない」という
        // <b>本番には存在しない制約</b>をこの試験だけが課してしまう。
        jdbc.queryForObject("SELECT setval('products_id_seq', 64)", Long.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM products", Integer.class)).isEqualTo(64);

        MigrateResult result = flyway(ds, null).migrate();
        assertThat(result.success).isTrue();
        assertThat(result.migrationsExecuted).isEqualTo(versionsFrom(53).size());
        assertThat(currentVersion(jdbc)).isEqualTo(LATEST);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM products", Integer.class))
                .as("既存 64 に V63 の基板2品目が加わる").isEqualTo(66);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM products WHERE unit_price=100 AND is_active", Integer.class))
                .as("既存の商品価格と内部状態を変えない").isEqualTo(64);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM products WHERE website_public_active", Integer.class))
                .as("旧官网と一致する18项だけを初期選択（V63 の基板は公開OFFで入る）").isEqualTo(18);
        assertThat(jdbc.queryForList(
                "SELECT name,unit_price,website_public_active,website_display_name_ja,"
                        + "website_category,website_sort_order FROM products "
                        + "WHERE name IN ('基板A','基板B') ORDER BY name"))
                .as("V63: 官网の公開価格と同額・別名と分類は官网の表記・公開はまだ OFF")
                .containsExactly(
                        Map.of("name", "基板A", "unit_price", new BigDecimal("800.00"),
                                "website_public_active", false,
                                "website_display_name_ja", "基板A（パソコン・通信基板）",
                                "website_category", "基板類", "website_sort_order", 5),
                        Map.of("name", "基板B", "unit_price", new BigDecimal("500.00"),
                                "website_public_active", false,
                                "website_display_name_ja", "基板B（家電・電源基板）",
                                "website_category", "基板類", "website_sort_order", 6));
        assertThat(jdbc.queryForList(
                "SELECT canonical_code,website_sort_order FROM products "
                        + "WHERE website_public_active ORDER BY website_sort_order"))
                .containsExactly(
                        Map.of("canonical_code", "prod-00001", "website_sort_order", 0),
                        Map.of("canonical_code", "prod-00047", "website_sort_order", 1),
                        Map.of("canonical_code", "prod-00020", "website_sort_order", 2),
                        Map.of("canonical_code", "prod-00031", "website_sort_order", 3),
                        Map.of("canonical_code", "prod-00034", "website_sort_order", 4),
                        Map.of("canonical_code", "prod-00053", "website_sort_order", 8),
                        Map.of("canonical_code", "prod-00026", "website_sort_order", 9),
                        Map.of("canonical_code", "prod-00027", "website_sort_order", 10),
                        Map.of("canonical_code", "prod-00041", "website_sort_order", 11),
                        Map.of("canonical_code", "prod-00055", "website_sort_order", 12),
                        Map.of("canonical_code", "prod-00032", "website_sort_order", 13),
                        Map.of("canonical_code", "prod-00018", "website_sort_order", 14),
                        Map.of("canonical_code", "prod-00045", "website_sort_order", 15),
                        Map.of("canonical_code", "prod-00050", "website_sort_order", 16),
                        Map.of("canonical_code", "prod-00037", "website_sort_order", 17),
                        Map.of("canonical_code", "prod-00013", "website_sort_order", 18),
                        Map.of("canonical_code", "prod-00010", "website_sort_order", 19),
                        Map.of("canonical_code", "prod-00011", "website_sort_order", 20));

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM public_price_mapping_versions "
                        + "WHERE mapping_version='legacy-website-prod-20260827' AND status='CONFIRMED'",
                Integer.class)).isOne();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM public_price_mappings m "
                        + "JOIN public_price_mapping_versions v ON v.id=m.mapping_version_id "
                        + "JOIN products p ON p.id=m.product_id "
                        + "WHERE v.mapping_version='legacy-website-prod-20260827' "
                        + "AND m.selection_rule='SINGLE' AND p.is_active AND p.unit_price>0",
                Integer.class)).as("18/18 映射可用").isEqualTo(18);
        assertThat(jdbc.queryForObject(
                "SELECT count(DISTINCT product_id) FROM public_price_mappings", Integer.class))
                .as("一个旧官网项只对应一个内部商品，且内部商品不重复").isEqualTo(18);
    }

    @Test
    @DisplayName("升級: V58の一般通知宛先を維持し、V59の税理士専用宛先は未設定のまま追加する")
    void upgradeFromV58DoesNotBackfillDedicatedRecipient() throws SQLException {
        DataSource ds = dataSourceFor("upgrade_from_58_tax_recipient");
        assertThat(flyway(ds, "58").migrate().success).isTrue();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        jdbc.update("INSERT INTO notification_settings (email_enabled, email_to) VALUES (TRUE, ?)",
                "admin@example.test");

        MigrateResult result = flyway(ds, null).migrate();

        assertThat(result.success).isTrue();
        assertThat(result.migrationsExecuted).isEqualTo(versionsFrom(59).size());
        assertThat(currentVersion(jdbc)).isEqualTo(LATEST);
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT email_to, tax_report_email_to FROM notification_settings LIMIT 1");
        assertThat(row)
                .containsEntry("email_to", "admin@example.test")
                .containsEntry("tax_report_email_to", null);
        assertThat(jdbc.queryForObject(
                "SELECT is_nullable = 'YES' FROM information_schema.columns "
                        + "WHERE table_name = 'notification_settings' "
                        + "AND column_name = 'tax_report_email_to'", Boolean.class)).isTrue();
    }

    // ──────────────── ④ 失敗・再起動・重複起動 ────────────────

    @Test
    @DisplayName("再起動: 同じ移行集合を何度流しても新規適用はゼロで、checksum 検証も通る")
    void repeatedStartupIsNoOpAndValidates() throws SQLException {
        DataSource ds = dataSourceFor("restart_repeat");
        assertThat(flyway(ds, null).migrate().success).isTrue();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        int rowsAfterFirst = jdbc.queryForObject(
                "SELECT count(*) FROM flyway_schema_history", Integer.class);
        int itemsAfterFirst = jdbc.queryForObject(
                "SELECT count(*) FROM public_price_items", Integer.class);

        // 起動 2 回目・3 回目（本番の再起動に相当）
        for (int i = 0; i < 2; i++) {
            MigrateResult again = flyway(ds, null).migrate();
            assertThat(again.success).isTrue();
            assertThat(again.migrationsExecuted).as("再起動で新たに流れる移行は無い").isZero();
        }

        assertThat(jdbc.queryForObject("SELECT count(*) FROM flyway_schema_history", Integer.class))
                .isEqualTo(rowsAfterFirst);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public_price_items", Integer.class))
                .as("固定 18 項が二重に入らない").isEqualTo(itemsAfterFirst).isEqualTo(18);

        // checksum 検証（適用済みファイルを書き換えていないこと）
        flyway(ds, null).validate();
    }

    @Test
    @DisplayName("失敗: V44 が落ちても版は 43 のまま進まず、障害を除けば再起動で最新に到達する")
    void failedMigrationDoesNotAdvanceAndRecoversOnRetry() throws SQLException {
        DataSource ds = dataSourceFor("fail_then_recover");
        assertThat(flyway(ds, "43").migrate().success).isTrue();
        JdbcTemplate jdbc = new JdbcTemplate(ds);

        // V44 が作るテーブルを先に奪っておく → V44 の CREATE TABLE が必ず落ちる
        jdbc.execute("CREATE TABLE public_price_items (blocker int)");

        assertThatThrownBy(() -> flyway(ds, null).migrate())
                .as("失敗は握り潰さず表に出る").isInstanceOf(Exception.class);

        assertThat(currentVersion(jdbc))
                .as("失敗した移行で版が上がってしまわない").isEqualTo(43);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM information_schema.columns "
                        + "WHERE table_name = 'products' AND column_name = 'integration_id'",
                Integer.class))
                .as("半分だけ適用された状態を残さない（DDL はトランザクション内）").isZero();

        // 障害を除いて再起動
        jdbc.execute("DROP TABLE public_price_items");
        // 失敗行が残っていれば掃除してから（PostgreSQL は DDL がロールバックされるので
        // 通常は残らないが、残る構成でも再起動で回復できることを示す）
        jdbc.update("DELETE FROM flyway_schema_history WHERE NOT success");

        MigrateResult retry = flyway(ds, null).migrate();
        assertThat(retry.success).isTrue();
        assertThat(currentVersion(jdbc)).isEqualTo(LATEST);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public_price_items", Integer.class))
                .isEqualTo(18);
        assertProductPriceCenterExtension(jdbc);
    }

    // ────────────────────────────── 共通の断言 ──────────────────────────────

    private void assertBackfilledIdentity(JdbcTemplate jdbc) {
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM products WHERE integration_id IS NULL", Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM products WHERE canonical_code IS NULL", Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT count(DISTINCT integration_id) FROM products", Integer.class))
                .isEqualTo(jdbc.queryForObject("SELECT count(*) FROM products", Integer.class));
        // canonical_code は id 由来（名前からは作らない）
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM products WHERE canonical_code <> 'prod-' || lpad(id::text, 5, '0')",
                Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM products WHERE row_version <> 0", Integer.class))
                .as("升級直後の行バージョンは 0 から").isZero();
    }

    private void assertProductPriceCenterExtension(JdbcTemplate jdbc) {
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM information_schema.columns WHERE table_name='products' "
                        + "AND column_name IN ('website_display_name_ja','website_category','website_sort_order')",
                Integer.class)).as("V54 の商品级官网表示字段").isEqualTo(3);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM information_schema.tables WHERE table_name='website_price_center_product_status'",
                Integer.class)).as("V54 的商品级官网状态缓存").isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM information_schema.tables WHERE table_name='product_price_relations'",
                Integer.class)).as("V55 的关联价格规则表").isEqualTo(1);
    }

    @Test
    void salePriceTaxMigrationPreservesExistingRawPricesAndDefaultsBothTablesToExclusive() throws SQLException {
        DataSource ds = dataSourceFor("sale_mode_upgrade");
        flyway(ds,"128").migrate();
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        Long slip = jdbc.queryForObject("INSERT INTO slips (slip_no,transaction_date,customer_name,operator_name,total_amount,tax_amount) VALUES (999301,CURRENT_TIMESTAMP,'テスト','テスト',550,50) RETURNING id",Long.class);
        jdbc.update("INSERT INTO slip_items (slip_id,line_no,product_name,unit_price,net_weight,amount) VALUES (?,1,'テスト',550,1,550)",slip);
        Long shipment = jdbc.queryForObject("INSERT INTO shipments (shipment_no,shipment_date,customer_name) VALUES ('S-TEST-129',CURRENT_TIMESTAMP,'テスト') RETURNING id",Long.class);
        jdbc.update("INSERT INTO shipment_items (shipment_id,line_no,product_name,agreed_unit_price,our_weight,net_weight,line_amount) VALUES (?,1,'テスト',550,1,1,550)",shipment);
        flyway(ds,null).migrate();
        assertThat(appliedInOrder(jdbc)).as("販売行単価税区分の V130 が成功している").contains(130);
        assertThat(currentVersion(jdbc)).as("後続の移行も含めて最新まで到達する").isEqualTo(LATEST);
        assertThat(jdbc.queryForObject("SELECT price_tax_mode FROM shipment_items WHERE shipment_id=?",String.class,shipment)).isEqualTo("EXCL");
        assertThat(jdbc.queryForObject("SELECT agreed_unit_price FROM shipment_items WHERE shipment_id=?",BigDecimal.class,shipment)).isEqualByComparingTo("550");
        assertThat(jdbc.queryForObject("SELECT price_tax_mode FROM slip_items WHERE slip_id=?",String.class,slip)).isEqualTo("EXCL");
        assertThat(jdbc.queryForObject("SELECT unit_price FROM slip_items WHERE slip_id=?",BigDecimal.class,slip)).isEqualByComparingTo("550");
        assertThat(jdbc.queryForObject("SELECT column_default FROM information_schema.columns WHERE table_schema='public' AND table_name='shipment_items' AND column_name='price_tax_mode'",String.class)).contains("EXCL");
        assertThatThrownBy(() -> jdbc.update("UPDATE slip_items SET price_tax_mode='BAD' WHERE slip_id=?",slip)).hasMessageContaining("check constraint");
        assertThatThrownBy(() -> jdbc.update("UPDATE slip_items SET price_tax_mode=NULL WHERE slip_id=?",slip)).hasMessageContaining("not-null constraint");
    }


    // Formal-classpath source candidate: synthetic V133 (main) -> V134 (FIELD), not a production copy.
    // ⚠️ 目標を V134 に固定する（null=最新 にしない）。後続の移行（V135 以降）が classpath に在る日は
    //    最新まで走ると 2 件以上になり、FIELD の便そのものとは無関係に赤くなる（#582 で実際に起きた）。
    private void migrateFieldSchema(DataSource ds) {
        assertThat(flyway(ds, "134").migrate().migrationsExecuted).isEqualTo(1);
    }

    private java.util.UUID insertCandidateShift(JdbcTemplate jdbc, String code, String mode, String purpose) {
        var id = java.util.UUID.randomUUID();
        if (purpose == null) {
            jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) "
                    + "VALUES(?,?,?,'synthetic operator',7001,TIMESTAMP '2026-10-04 12:00:00')", id, mode, code);
        } else {
            jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at,purpose) "
                    + "VALUES(?,?,?,'synthetic operator',7001,TIMESTAMP '2026-10-04 12:00:00',?)", id, mode, code, purpose);
        }
        return id;
    }

    @Test
    @DisplayName("FIELD V134: preserve synthetic V133 OCR/slip snapshots and Flyway history")
    void fieldSchemaPreservesOcrAndFlywayHistory() throws Exception {
        var ds = dataSourceFor("fieldcandidatepreservation");
        flyway(ds, "133").migrate();
        var jdbc = new JdbcTemplate(ds);
        var shift = insertCandidateShift(jdbc, "700001", "LIVE", null);
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_name,transaction_address,transaction_profile_choice) "
                + "VALUES(199136,TIMESTAMP '2026-10-04 12:00:00','synthetic customer','synthetic address',?)",
                "{\"choiceRev\":\"c1\",\"name\":{\"source\":\"REGISTERED\",\"value\":\"synthetic customer\"}}");
        Long customer = jdbc.queryForObject("INSERT INTO customers(name,phone,address) VALUES('synthetic identity','09000001234','synthetic registered address') RETURNING id", Long.class);
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,doc_type,mime,byte_size,sha256,image_bytes,source,doc_no,ocr_status,created_at) "
                + "VALUES(?,'FRONT','DRIVER_LICENSE','image/png',1,?,?, 'UPLOAD','synthetic-doc-number','DONE',TIMESTAMP '2026-10-04 12:00:00')", customer, "e".repeat(64), new byte[]{1});
        jdbc.update("INSERT INTO slip_legal_ledger(slip_no,origin,transacted_on,total_amount,customer_id,counterparty_name,counterparty_address,created_at,updated_at) "
                + "VALUES(199136,'WEB',DATE '2026-10-04',4321,?,'synthetic ledger name','synthetic ledger address',TIMESTAMP '2026-10-04 12:00:00',TIMESTAMP '2026-10-04 12:00:00')", customer);
        var identityTables = List.of("customers", "customer_id_documents", "slip_legal_ledger");
        Map<String, List<Map<String,Object>>> identitySnapshots = new java.util.LinkedHashMap<>();
        for (String table : identityTables) {
            var snapshot = jdbc.queryForList("SELECT to_jsonb(t)::text AS snapshot FROM " + table + " t ORDER BY id");
            assertThat(snapshot).as("nonempty synthetic history: " + table).isNotEmpty();
            identitySnapshots.put(table, snapshot);
        }
        var history = jdbc.queryForList("SELECT installed_rank,version,script,checksum,success FROM flyway_schema_history ORDER BY installed_rank");
        var slips = jdbc.queryForList("SELECT to_jsonb(s)::text AS snapshot FROM slips s ORDER BY id");
        var shifts = jdbc.queryForList("SELECT to_jsonb(s)::text AS snapshot FROM counter_shifts s ORDER BY id");
        migrateFieldSchema(ds);
        assertThat(jdbc.queryForObject("SELECT purpose FROM counter_shifts WHERE id=?", String.class, shift)).isEqualTo("OCR");
        assertThat(jdbc.queryForList("SELECT (to_jsonb(s)-'purpose')::text AS snapshot FROM counter_shifts s ORDER BY id")).isEqualTo(shifts);
        assertThat(jdbc.queryForList("SELECT to_jsonb(s)::text AS snapshot FROM slips s ORDER BY id")).isEqualTo(slips);
        assertThat(jdbc.queryForList("SELECT tablename FROM pg_tables WHERE schemaname='public' "
                + "AND (tablename LIKE 'shared_work%' OR tablename IN ('field_terminals','sw_principals','sw_device_bindings')) ORDER BY tablename", String.class))
                .containsExactlyInAnyOrder("field_terminals", "sw_principals", "sw_device_bindings", "shared_work_call_counters",
                        "shared_works", "shared_work_lines", "shared_work_readings", "shared_work_requests", "shared_work_recorded_sources",
                        "shared_work_field_part", "shared_work_core_bindings", "shared_work_binding_heads", "shared_work_core_targets",
                        "shared_work_adoptions", "shared_work_adoption_sources", "shared_work_pending_revisions", "shared_work_mutations", "shared_work_events");
        assertThat(jdbc.queryForList("SELECT installed_rank,version,script,checksum,success FROM flyway_schema_history WHERE version::int<=133 ORDER BY installed_rank")).isEqualTo(history);
        for (String table : identityTables) {
            assertThat(jdbc.queryForList("SELECT to_jsonb(t)::text AS snapshot FROM " + table + " t ORDER BY id"))
                    .as("preserve synthetic identity history: " + table).isEqualTo(identitySnapshots.get(table));
        }
        var upgradedHistory = jdbc.queryForList("SELECT installed_rank,version,script,checksum,success FROM flyway_schema_history ORDER BY installed_rank");
        for (int restart = 0; restart < 2; restart++) {
            // 目標を V134 に固定: null（最新）だと classpath に後続の移行（V135〜）が在る日に validate が
            // 「resolved but not applied: 135」で落ち、FIELD の便とは無関係に赤くなる
            var freshFlyway = flyway(ds, "134");
            freshFlyway.validate();
            assertThat(freshFlyway.migrate().migrationsExecuted).isZero();
            assertThat(currentVersion(jdbc)).isEqualTo(134);
            assertThat(jdbc.queryForList("SELECT installed_rank,version,script,checksum,success FROM flyway_schema_history ORDER BY installed_rank")).isEqualTo(upgradedHistory);
            assertThat(jdbc.queryForList("SELECT to_jsonb(s)::text AS snapshot FROM slips s ORDER BY id")).isEqualTo(slips);
        }
        // V134 が V133 の直後に在ることだけを固定する。「V135 以降が無い」は FIELD の便の性質ではなく
        // その時点の classpath のスナップショットなので断言しない（次の移行を書く人を赤にしない）
        assertThat(versionsOnClasspath()).contains(133, 134);
        assertThat(versionsOnClasspath().stream().filter(v -> v > 133).min(Integer::compare)).contains(134);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM flyway_schema_history WHERE version='134' AND success", Integer.class)).isEqualTo(1);
        for (String table : identityTables) {
            assertThat(jdbc.queryForList("SELECT to_jsonb(t)::text AS snapshot FROM " + table + " t ORDER BY id")).isEqualTo(identitySnapshots.get(table));
        }
    }

    @Test
    @DisplayName("FIELD V134: separate purposes but keep global active code uniqueness and terminal FK")
    void fieldSchemaEnforcesPurposeAndTerminalIdentity() throws Exception {
        var ds = dataSourceFor("fieldcandidatepurpose");
        flyway(ds, "133").migrate();
        var jdbc = new JdbcTemplate(ds);
        migrateFieldSchema(ds);
        var ocr = insertCandidateShift(jdbc, "700011", "LIVE", null);
        var field = insertCandidateShift(jdbc, "700012", "LIVE", "FIELD");
        insertCandidateShift(jdbc, "700013", "TEST", "OCR");
        insertCandidateShift(jdbc, "700014", "TEST", "FIELD");
        assertThat(jdbc.queryForObject("SELECT purpose FROM counter_shifts WHERE id=?", String.class, ocr)).isEqualTo("OCR");
        assertThatThrownBy(() -> insertCandidateShift(jdbc, "700015", "LIVE", "FIELD"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insertCandidateShift(jdbc, "700016", "TEST", "OCR"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insertCandidateShift(jdbc, "700017", "TEST", "UNKNOWN"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        jdbc.update("UPDATE counter_shifts SET closed_at=opened_at,closed_by=opened_by WHERE id=?", field);
        // FIELD has no open LIVE shift now: only the global code index can reject this duplicate OCR code.
        assertThatThrownBy(() -> insertCandidateShift(jdbc, "700011", "LIVE", "FIELD"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        String terminalSql = "INSERT INTO field_terminals(id,shift_id,qualification_id,device_key,credential_revision,"
                + "credential_lookup,credential_salt,credential_verifier,terminal_label,status,issued_at_ms) "
                + "VALUES(?,?,?,'synthetic-terminal',1,?,? ,?,'synthetic','ACTIVE',1)";
        var terminal = java.util.UUID.randomUUID();
        var qualification = java.util.UUID.randomUUID();
        assertThatThrownBy(() -> jdbc.update(terminalSql, terminal, ocr, qualification, "a".repeat(64), new byte[32], "b".repeat(64)))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        jdbc.update(terminalSql, terminal, field, qualification, "a".repeat(64), new byte[32], "b".repeat(64));
        assertThatThrownBy(() -> jdbc.update("UPDATE field_terminals SET credential_revision=0 WHERE id=?", terminal))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE field_terminals SET credential_salt=? WHERE id=?", new byte[31], terminal))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @Test
    @DisplayName("FIELD V134: request receipt uniqueness, server namespace and actual transaction rollback")
    void fieldSchemaReceiptRollbackAndNamespace() throws Exception {
        var ds = dataSourceFor("fieldcandidatereceipts");
        flyway(ds, "133").migrate();
        var jdbc = new JdbcTemplate(ds);
        migrateFieldSchema(ds);
        var shift = insertCandidateShift(jdbc, "700021", "LIVE", "FIELD");
        jdbc.update("INSERT INTO sw_principals(actor_kind,actor_id_text,staff_id_snapshot) VALUES('STAFF','7001',7001)");
        jdbc.update("INSERT INTO sw_device_bindings(actor_kind,actor_id_text,device_key,shift_id,created_at_ms) VALUES('STAFF','7001','synthetic-device',?,1)", shift);
        String requestSql = "INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,"
                + "sequence_claimed,digest_version,digest,outcome,reason_code,reply_utf8,originating_client_session,created_at_ms) "
                + "VALUES('STAFF','7001','synthetic-device',?,'sw-wire/1','createWork','create',FALSE,'sw-digest/1',?,'rejected','synthetic-rejection',?,'synthetic-session',1)";
        byte[] originalReply = "{\"outcome\":\"rejected\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        jdbc.update(requestSql, "synthetic-request", "c".repeat(64), originalReply);
        var transaction = new org.springframework.transaction.support.TransactionTemplate(
                new org.springframework.jdbc.datasource.DataSourceTransactionManager(ds));
        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO shared_work_call_counters(call_date,last_number) VALUES(DATE '2026-10-04',1)");
            jdbc.update(requestSql, "synthetic-request", "d".repeat(64), "changed".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        })).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_call_counters", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT reply_utf8 FROM shared_work_requests WHERE request_id='synthetic-request'", byte[].class)).isEqualTo(originalReply);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_requests", Integer.class)).isEqualTo(1);
        assertThatThrownBy(() -> jdbc.update("UPDATE shared_work_requests SET action='terminalLeaveRevoke' WHERE request_id='synthetic-request'"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE shared_work_requests SET reply_utf8=? WHERE request_id='synthetic-request'", new byte[0]))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }


    @Test
    @DisplayName("FIELD V134: formal classpath and schema reference preserve the reviewed DDL body")
    void fieldSchemaUsesReviewedBodyAndExactClasspath() throws Exception {
        String proposal = java.nio.file.Files.readString(java.nio.file.Path.of("../docs/schema-candidates/V133__field_current_input_candidate.sql"));
        String formal = new String(new org.springframework.core.io.ClassPathResource(
                "db/migration/V134__field_shared_work_candidate.sql").getContentAsByteArray(), java.nio.charset.StandardCharsets.UTF_8);
        String body = proposal.substring(proposal.indexOf("ALTER TABLE counter_shifts"));
        assertThat(formal.substring(formal.indexOf("ALTER TABLE counter_shifts"))).isEqualTo(body);
        // schema.sql の末尾は V60 の鏡と決まっている（V60CashClosingSqlContractTest.schemaTailExactlyMirrorsV60）ので、
        // V134 は「末尾」ではなく「V60 の前に、本文が 1 文字も違わず入っている」ことを固定する。
        assertThat(java.nio.file.Files.readString(java.nio.file.Path.of("src/main/resources/schema.sql")))
                .contains(body);
        // V134 が V133 の直後に在ることだけを固定する。「V135 以降が無い」はその時点の classpath のスナップショットで
        // FIELD の便の性質ではない（次の移行を書く人を赤にしない）
        assertThat(versionsOnClasspath()).contains(133, 134);
        assertThat(versionsOnClasspath().stream().filter(v -> v > 133).min(Integer::compare)).contains(134);
    }

    private void assertFieldUpdateBlocked(DataSource ds, String sql, java.util.UUID id) throws SQLException {
        try (var other = ds.getConnection()) {
            other.setAutoCommit(false);
            try (var settings = other.createStatement()) {
                settings.execute("SET LOCAL lock_timeout='100ms'");
                settings.execute("SET LOCAL statement_timeout='2s'");
            }
            try (var update = other.prepareStatement(sql)) {
                update.setObject(1, id);
                assertThatThrownBy(update::executeUpdate).isInstanceOf(SQLException.class)
                        .satisfies(error -> assertThat(((SQLException) error).getSQLState()).isEqualTo("55P03"));
            } finally {
                other.rollback();
            }
        }
    }

    @Test
    @DisplayName("FIELD V134: actual terminal join/credentials, qualification uniqueness and write locks")
    void fieldSchemaTerminalQualificationAndLocks() throws Exception {
        var ds = dataSourceFor("fieldschematerminallocks");
        flyway(ds, "133").migrate();
        var jdbc = new JdbcTemplate(ds);
        migrateFieldSchema(ds);
        // 下の join／verify は今の FieldTerminalService を通す。今の SQL は V166 の registered_terminal_id を読むので、
        // V134 の制約（資格の一意・書き込み鎖）を確かめる前に最新まで上げる（V134 の約束は後の移行でも残っている）
        flyway(ds, null).migrate();
        var ocr = insertCandidateShift(jdbc, "700031", "LIVE", "OCR");
        var field = insertCandidateShift(jdbc, "700032", "LIVE", "FIELD");
        var credentials = new com.scrapmetalrecycling.service.FieldCredentialService("synthetic-only-field-test-key");
        // Revocation is not invoked by join/verify; use the actual services and SQL for those paths.
        var revocations = org.mockito.Mockito.mock(com.scrapmetalrecycling.service.FieldRevocationService.class);
        var shifts = new com.scrapmetalrecycling.service.FieldShiftService(jdbc, credentials, revocations);
        var terminals = new com.scrapmetalrecycling.service.FieldTerminalService(jdbc, credentials, shifts, revocations);
        var transaction = new org.springframework.transaction.support.TransactionTemplate(
                new org.springframework.jdbc.datasource.DataSourceTransactionManager(ds));
        assertThatThrownBy(() -> transaction.execute(status -> terminals.join("700031")))
                .isInstanceOf(com.scrapmetalrecycling.service.FieldProtocolException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM field_terminals", Integer.class)).isZero();
        var first = transaction.execute(status -> terminals.join("700032"));
        var second = transaction.execute(status -> terminals.join("700032"));
        String firstCredential = (String)first.get("credential");
        var firstId = java.util.UUID.fromString((String)first.get("terminalId"));
        var secondId = java.util.UUID.fromString((String)second.get("terminalId"));
        var verified = terminals.verify(firstCredential);
        assertThat(verified.principal().shiftId()).isEqualTo(field);
        assertThat(verified.principal().id()).isEqualTo(firstId.toString());
        assertThat(verified.principal().qualificationId()).isNotEqualTo(terminals.verify((String)second.get("credential")).principal().qualificationId());
        assertThatThrownBy(() -> jdbc.update("UPDATE field_terminals SET qualification_id=? WHERE id=?",
                verified.principal().qualificationId(), secondId)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> terminals.verify(credentials.issue())).isInstanceOf(com.scrapmetalrecycling.service.FieldProtocolException.class);
        jdbc.update("UPDATE field_terminals SET credential_verifier=? WHERE id=?", "a".repeat(64), firstId);
        assertThatThrownBy(() -> terminals.verify(firstCredential)).isInstanceOf(com.scrapmetalrecycling.service.FieldProtocolException.class);
        byte[] salt = jdbc.queryForObject("SELECT credential_salt FROM field_terminals WHERE id=?", byte[].class, firstId);
        jdbc.update("UPDATE field_terminals SET credential_verifier=? WHERE id=?", credentials.verifier(firstCredential, salt), firstId);
        transaction.executeWithoutResult(status -> {
            assertThat(terminals.lockVerified(firstCredential).principal().id()).isEqualTo(firstId.toString());
            try {
                assertFieldUpdateBlocked(ds, "UPDATE field_terminals SET credential_revision=credential_revision+1 WHERE id=?", firstId);
                assertFieldUpdateBlocked(ds, "UPDATE counter_shifts SET opened_by='synthetic competing actor' WHERE id=?", field);
            } catch (SQLException e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(jdbc.update("UPDATE field_terminals SET credential_revision=credential_revision+1 WHERE id=?", firstId)).isEqualTo(1);
        assertThat(terminals.verify(firstCredential).revision()).isEqualTo(2);
        jdbc.update("UPDATE field_terminals SET status='REVOKED',revoked_at_ms=issued_at_ms,revoked_reason='synthetic' WHERE id=?", firstId);
        assertThatThrownBy(() -> terminals.verify(firstCredential)).isInstanceOf(com.scrapmetalrecycling.service.FieldProtocolException.class);
        jdbc.update("UPDATE counter_shifts SET closed_at=opened_at,closed_by=opened_by WHERE id=?", field);
        assertThatThrownBy(() -> terminals.verify((String)second.get("credential"))).isInstanceOf(com.scrapmetalrecycling.service.FieldProtocolException.class);
        assertThat(jdbc.queryForObject("SELECT purpose FROM counter_shifts WHERE id=?", String.class, ocr)).isEqualTo("OCR");
        org.mockito.Mockito.verifyNoInteractions(revocations);
    }

    @Test
    @DisplayName("FIELD five values: real upgrade preserves legacy source/receipt and enforces combined deductions")
    void fieldFiveUpgradePreservesOriginalsAndChecksCombinedDeductions() throws Exception {
        var ds=dataSourceFor("fieldfiveupgrade");flyway(ds,"145").migrate();var jdbc=new JdbcTemplate(ds);
        var shift=insertCandidateShift(jdbc,"700031","LIVE","FIELD");var work=java.util.UUID.randomUUID();
        jdbc.update("INSERT INTO sw_principals(actor_kind,actor_id_text,staff_id_snapshot) VALUES('STAFF','7001',7001)");
        jdbc.update("INSERT INTO sw_device_bindings(actor_kind,actor_id_text,device_key,shift_id,created_at_ms) VALUES('STAFF','7001','five-test',?,1)",shift);
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,sequence_claimed,digest_version,digest,outcome,reply_utf8,originating_client_session,created_at_ms) VALUES('STAFF','7001','five-test','create','sw-wire/1','createWork','create',FALSE,'sw-digest/1',?,'accepted',?,'test',1)","c".repeat(64),"{\"outcome\":\"accepted\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,events_retained_from_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES(?,?,DATE '2026-10-11',1,1,1,'open','{}',0,'STAFF','7001','five-test','create',1,1)",work,shift);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,version,fence,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES(?,'line',1,1,1,'STAFF','7001','five-test','create',1,1)",work);
        String raw="{\"itemId\":\"7\",\"unitCode\":\"kg\",\"weight\":\"55.001\",\"deductionWeight\":\"2.000\"}";
        byte[] reply="{ \"legacy\": true }".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        jdbc.update("INSERT INTO shared_work_readings(work_id,reading_id,line_id,inputs_json_text,source,recorded_value,recorded_unit_code,recorded_source,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES(?,'reading','line',?,'small',53.001,'kg','small',1,'STAFF','7001','five-test','create',1,1)",work,raw);
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,sequence_claimed,digest_version,digest,outcome,reply_utf8,originating_client_session,created_at_ms) VALUES('STAFF','7001','five-test','record','field-producer/1','producer','completeReading',?,FALSE,'sw-digest/2',?,'accepted',?,'test',1)",work,"a".repeat(64),reply);
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES(?,1,1,'checkpointRequired','line','reading','{}','null','STAFF','7001','five-test','record',1)",work);
        jdbc.update("INSERT INTO shared_work_recorded_sources(work_id,reading_id,source_version,line_id_snapshot,epoch,line_version_snapshot,product_id_snapshot,unit_code,master_revision,source,raw_inputs_json_text,gross,deduction,original_actor_kind,original_actor_id_text,original_device_key,committed_actor_kind,committed_actor_id_text,committed_device_key,committed_request_id,committed_at_ms) VALUES(?,'reading',1,'line',1,1,7,'kg',?,'small',?,55.001,2.000,'STAFF','7001','five-test','STAFF','7001','five-test','record',1)",work,"b".repeat(64),raw);
        assertThat(flyway(ds,"146").migrate().migrationsExecuted).isEqualTo(1);
        var legacy=jdbc.queryForMap("SELECT raw_inputs_json_text,gross,deduction,tare,dust_rate,measurement_version FROM shared_work_recorded_sources WHERE work_id=?",work);
        assertThat(legacy.get("raw_inputs_json_text")).isEqualTo(raw);assertThat((BigDecimal)legacy.get("gross")).isEqualByComparingTo("55.001");
        assertThat((BigDecimal)legacy.get("deduction")).isEqualByComparingTo("2.000");assertThat((BigDecimal)legacy.get("tare")).isEqualByComparingTo("0");assertThat((BigDecimal)legacy.get("dust_rate")).isEqualByComparingTo("0");assertThat(((Number)legacy.get("measurement_version")).intValue()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT recorded_value FROM shared_work_readings WHERE work_id=?",Double.class,work)).isEqualTo(53.001);
        assertThat(jdbc.queryForObject("SELECT reply_utf8 FROM shared_work_requests WHERE work_id=?",byte[].class,work)).isEqualTo(reply);
        jdbc.update("UPDATE shared_work_recorded_sources SET measurement_version=2,gross=100,tare=20,dust_rate=5,deduction=1 WHERE work_id=?",work);
        assertThat(jdbc.queryForObject("SELECT round(gross-tare-round((gross-tare)*dust_rate/100,2)-deduction,2) FROM shared_work_recorded_sources WHERE work_id=?",BigDecimal.class,work)).isEqualByComparingTo("75");
        for(String change:List.of("deduction=77","tare=101","dust_rate=100.0001","dust_rate=-1","unit_code='本'","measurement_version=1"))
            assertThatThrownBy(()->jdbc.update("UPDATE shared_work_recorded_sources SET "+change+" WHERE work_id=?",work)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        flyway(ds,"146").validate();assertThat(flyway(ds,"146").migrate().migrationsExecuted).isZero();
    }

    @Test
    @DisplayName("FIELD discard: real 146→147 upgrade preserves raw/source/request bytes and extends only producer action check")
    void fieldDiscardUpgradePreservesOriginalsAndOldProducerActions() throws Exception {
        var ds=dataSourceFor("fielddiscardupgrade");flyway(ds,"146").migrate();var jdbc=new JdbcTemplate(ds);
        var shift=insertCandidateShift(jdbc,"700032","LIVE","FIELD");var work=java.util.UUID.randomUUID();
        jdbc.update("INSERT INTO sw_principals(actor_kind,actor_id_text,staff_id_snapshot) VALUES('STAFF','7001',7001)");
        jdbc.update("INSERT INTO sw_device_bindings(actor_kind,actor_id_text,device_key,shift_id,created_at_ms) VALUES('STAFF','7001','discard-upgrade',?,1)",shift);
        byte[] creation="{ \"legacy\": true }".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,sequence_claimed,digest_version,digest,outcome,reply_utf8,originating_client_session,created_at_ms) VALUES('STAFF','7001','discard-upgrade','create','sw-wire/1','createWork','create',FALSE,'sw-digest/1',?,'accepted',?,'test',1)","c".repeat(64),creation);
        jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,events_retained_from_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES(?,?,DATE '2026-10-11',1,1,1,'open','{}',0,'STAFF','7001','discard-upgrade','create',1,1)",work,shift);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,version,fence,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES(?,'line',1,1,1,'STAFF','7001','discard-upgrade','create',1,1)",work);
        String raw="{\"itemId\":\"7\",\"unitCode\":\"kg\",\"weight\":\"85.00\",\"deductionWeight\":\"2.00\",\"tareWeight\":\"5.00\",\"dustRate\":\"10.0000\"}";
        jdbc.update("INSERT INTO shared_work_readings(work_id,reading_id,line_id,inputs_json_text,source,recorded_value,recorded_unit_code,recorded_source,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES(?,'reading','line',?,'small',70,'kg','small',1,'STAFF','7001','discard-upgrade','create',1,1)",work,raw);
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,sequence_claimed,digest_version,digest,outcome,reply_utf8,originating_client_session,created_at_ms) VALUES('STAFF','7001','discard-upgrade','record','field-producer/1','producer','completeReading',?,FALSE,'sw-digest/2',?,'accepted',?,'test',1)",work,"a".repeat(64),creation);
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES(?,1,1,'checkpointRequired','line','reading','{}','null','STAFF','7001','discard-upgrade','record',1)",work);
        jdbc.update("INSERT INTO shared_work_recorded_sources(work_id,reading_id,source_version,line_id_snapshot,epoch,line_version_snapshot,product_id_snapshot,unit_code,master_revision,source,raw_inputs_json_text,gross,deduction,tare,dust_rate,measurement_version,original_actor_kind,original_actor_id_text,original_device_key,committed_actor_kind,committed_actor_id_text,committed_device_key,committed_request_id,committed_at_ms) VALUES(?,'reading',1,'line',1,1,7,'kg',?,'small',?,85,2,5,10,2,'STAFF','7001','discard-upgrade','STAFF','7001','discard-upgrade','record',1)",work,"b".repeat(64),raw);
        var sourceBefore=jdbc.queryForMap("SELECT * FROM shared_work_recorded_sources WHERE work_id=?",work);
        var readingBefore=jdbc.queryForMap("SELECT * FROM shared_work_readings WHERE work_id=?",work);
        assertThatThrownBy(()->jdbc.update("UPDATE shared_work_requests SET action='discardWork' WHERE request_id='record'")) .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(flyway(ds,"147").migrate().migrationsExecuted).isEqualTo(1);assertThat(currentVersion(jdbc)).isEqualTo(147);  // 147 を明示（V148 以降が増えても 146→147 の 1 本だけを測る）
        assertThat(jdbc.queryForObject("SELECT discard_protocol_version FROM shared_works WHERE id=?",Integer.class,work)).isNull();
        var newWork=java.util.UUID.randomUUID();
        jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,events_retained_from_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) SELECT ?,scope_shift_id,call_date,2,epoch,seq,lifecycle,metadata_json_text,events_retained_from_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms FROM shared_works WHERE id=?",newWork,work);
        assertThat(jdbc.queryForObject("SELECT discard_protocol_version FROM shared_works WHERE id=?",Integer.class,newWork)).isEqualTo(1);
        assertThatThrownBy(()->jdbc.update("UPDATE shared_works SET discard_protocol_version=2 WHERE id=?",newWork)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(jdbc.queryForMap("SELECT * FROM shared_work_recorded_sources WHERE work_id=?",work)).isEqualTo(sourceBefore);
        assertThat(jdbc.queryForMap("SELECT * FROM shared_work_readings WHERE work_id=?",work)).isEqualTo(readingBefore);
        assertThat(jdbc.queryForObject("SELECT reply_utf8 FROM shared_work_requests WHERE request_id='record'",byte[].class)).isEqualTo(creation);
        for(String action:List.of("completeReading","correctReading","removeReading","removeLine","markFieldPartCompleted","reopenFieldPartOnNewGoods","discardWork","amendPlate"))
            assertThat(jdbc.update("UPDATE shared_work_requests SET action=? WHERE request_id='record'",action)).isEqualTo(1);
        assertThatThrownBy(()->jdbc.update("UPDATE shared_work_requests SET action='unapprovedAction' WHERE request_id='record'")) .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(()->jdbc.update("UPDATE shared_work_requests SET digest_version='sw-digest/1' WHERE request_id='record'")) .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(()->jdbc.update("UPDATE shared_work_recorded_sources SET tare=101 WHERE work_id=?",work)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        flyway(ds,"147").validate();assertThat(flyway(ds,"147").migrate().migrationsExecuted).isZero();
    }
}
