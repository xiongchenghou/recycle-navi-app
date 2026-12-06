package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerContactUpsertRequest;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergePreviewDTO;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeResultDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.CustomerMergeMapper;
import com.scrapmetalrecycling.service.CustomerContactService;
import com.scrapmetalrecycling.service.CustomerMergeService;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.lang.reflect.Method;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 顧客統合と連絡先（V85）を<b>本物の PostgreSQL 15 + 実 Flyway</b> で通す。
 *
 * <h2>なぜ実 DB でなければならないか</h2>
 * {@code MergeSqlScopeTest} は SQL を<b>文字列として</b>読むだけで、1 度も実行しない。
 * ところがこの機能の肝は
 * {@code uk_customer_contacts_one_primary (customer_id) WHERE is_primary}
 * という<b>部分 UNIQUE 索引</b>で、これは実行して初めて効く。
 * 主担当を降ろす順序を間違えた実装は、文字列ガードでは全部緑のまま本番で
 * 「統合ボタンが制約違反で落ちる」になる（このリポジトリで実際に起きた形 —
 * CLAUDE.md「SQL 口径ガードは SQL を実行しない」）。
 *
 * <h2>守るもの</h2>
 * <ol>
 *   <li>連絡先と監査が統合先へ<b>実際に移る</b>（統合元に 1 行も残らない）</li>
 *   <li>主担当は統合後も<b>ちょうど 1 人</b>。残るのは<b>統合先の</b>主担当
 *       （統合先に既に値があれば上書きしない、という既存の統合の規律）</li>
 *   <li>統合先に主担当が居なければ、統合元の主担当が<b>主担当のまま</b>移る（空欄を埋める）</li>
 *   <li>降ろした事実を件数で見せる（黙って降ろすと画面が嘘になる）</li>
 *   <li><b>母数ガード</b>: customer_id 列を持つ実在のテーブルが、付け替え対象か
 *       理由つきの除外表のどちらかに必ず入っている（この穴が空いた原因そのものを塞ぐ）</li>
 * </ol>
 *
 * <p>Docker が無い環境では丸ごとスキップされる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 顧客統合は連絡先（V85）を統合先へ移し、主担当を 1 人に保つ（実 DB）")
class CustomerMergeContactsIntegrationTest {

    @Container
    @SuppressWarnings("resource") // コンテナのライフサイクルは Testcontainers 拡張が持つ
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired CustomerMergeService mergeService;
    @Autowired CustomerContactService contactService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private final CurrentActor actor =
            new CurrentActor(7L, "operator", "架空担当", "OPERATOR", Set.of());

    private Customer newCustomer(String label) {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("連絡先統合" + label + n);
        c.setPlateNo(String.format("%04d", 7000 + n));
        c.setCreatedAt(LocalDateTime.now());
        c.setUpdatedAt(LocalDateTime.now());
        customerMapper.insert(c);
        assertThat(c.getId()).as("顧客が採番されること").isNotNull();
        return c;
    }

    private List<String> contactsOf(long customerId) {
        return jdbc.query("SELECT name, is_primary FROM customer_contacts "
                        + "WHERE customer_id = ? ORDER BY is_primary DESC, id",
                (rs, row) -> rs.getString("name") + ":" + rs.getBoolean("is_primary"), customerId);
    }

    private int countOn(String table, long customerId) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM " + table + " WHERE customer_id = ?", Integer.class, customerId);
    }

    // ================================================================
    // 累計: 統合先に成立伝票が無くても、基線が増えたら累計も追いつく
    // ================================================================

    /**
     * 🔴 本番実測 108 人: 退避分の基線は統合先へ移るのに、{@code syncAllTransactionStats} は
     * 成立伝票のある顧客しか触らないので、統合先の累計だけが古いまま残った。
     */
    @Test
    @DisplayName("統合先に成立伝票が無くても、統合で増えた基線まで累計が追いつく")
    void targetWithoutSettledSlipsCatchesUpWithTheMovedBaseline() {
        Customer target = newCustomer("基線先");
        Customer source = newCustomer("基線元");
        String archive = "archive_20990101";
        jdbc.execute("CREATE SCHEMA " + archive);
        try {
            jdbc.execute("CREATE TABLE " + archive + ".slips AS TABLE public.slips WITH NO DATA");
            jdbc.update("INSERT INTO " + archive + ".slips(slip_no, customer_id, status, total_amount, total_net_weight, transaction_date) "
                    + "VALUES (990101, ?, 'PRINTED', 5000, 10, TIMESTAMP '2026-01-15 10:00:00')", source.getId());
            customerMapper.recomputeArchivedBaseline();
            customerMapper.resetCustomersWithoutSettledSlipsToBaseline();
            // 事前条件: 基線と累計は統合元にあり、統合先は 0
            assertThat(statsOf(source.getId())).containsEntry("total_transactions", 1);
            assertThat(statsOf(target.getId())).containsEntry("total_transactions", 0);

            mergeService.merge(target.getId(), source.getId(), "基線の検証", "架空担当");

            assertThat(statsOf(target.getId()))
                    .containsEntry("archived_transactions", 1)
                    .containsEntry("total_transactions", 1)
                    .containsEntry("total_amount", 5000L);
            assertThat(jdbc.queryForObject("SELECT last_transaction_at FROM customers WHERE id = ?",
                    LocalDateTime.class, target.getId())).isEqualTo(LocalDateTime.of(2026, 1, 15, 10, 0));
            assertThat(statsOf(source.getId())).containsEntry("total_transactions", 0);
        } finally {
            // 基線を先に 0 へ戻してから消す（基線が在るまま退避を消すと関数が止める）
            jdbc.update("DELETE FROM " + archive + ".slips");
            customerMapper.recomputeArchivedBaseline();
            jdbc.execute("DROP SCHEMA " + archive + " CASCADE");
        }
    }

    private Map<String, Object> statsOf(long customerId) {
        return jdbc.queryForMap("SELECT COALESCE(total_transactions, 0) AS total_transactions, COALESCE(archived_transactions, 0) AS archived_transactions, "
                + "COALESCE(total_amount, 0)::bigint AS total_amount FROM customers WHERE id = ?", customerId);
    }

    @Test
    @DisplayName("V216 顔照合: 統合先に顔が無ければ運び、在れば統合先の顔を残す。どちらかが断っていれば統合先も断り、顔は持たない")
    void faceAndOptOutFollowTheMerge() {
        String face = "INSERT INTO customer_faces(customer_id, photo_jpeg, captured_at, last_seen_at) VALUES (?, ?, now(), now())";
        Customer t1 = newCustomer("顔先1"), s1 = newCustomer("顔元1");
        jdbc.update(face, s1.getId(), "src".getBytes());
        mergeService.merge(t1.getId(), s1.getId(), "顔の付け替え確認", "統合テスト");
        assertThat(new String(jdbc.queryForObject("SELECT photo_jpeg FROM customer_faces WHERE customer_id = ?", byte[].class, t1.getId())))
                .as("統合先に顔が無いので運ぶ").isEqualTo("src");
        assertThat(countOn("customer_faces", s1.getId())).isZero();

        Customer t2 = newCustomer("顔先2"), s2 = newCustomer("顔元2");
        jdbc.update(face, t2.getId(), "tgt".getBytes());
        jdbc.update(face, s2.getId(), "src".getBytes());
        mergeService.merge(t2.getId(), s2.getId(), "顔の付け替え確認", "統合テスト");
        assertThat(new String(jdbc.queryForObject("SELECT photo_jpeg FROM customer_faces WHERE customer_id = ?", byte[].class, t2.getId())))
                .as("統合先の顔を残す").isEqualTo("tgt");
        assertThat(countOn("customer_faces", s2.getId())).as("統合済みの客の顔を残さない").isZero();

        Customer t3 = newCustomer("顔先3"), s3 = newCustomer("顔元3");
        jdbc.update(face, t3.getId(), "tgt".getBytes());
        jdbc.update("INSERT INTO customer_face_opt_outs(customer_id, opted_out_at) VALUES (?, now())", s3.getId());
        mergeService.merge(t3.getId(), s3.getId(), "顔の付け替え確認", "統合テスト");
        assertThat(countOn("customer_face_opt_outs", t3.getId())).as("断った人は統合先でも断ったまま").isEqualTo(1);
        assertThat(countOn("customer_face_opt_outs", s3.getId())).isZero();
        assertThat(countOn("customer_faces", t3.getId())).as("断った人の顔は持たない").isZero();
    }

    @Test
    @DisplayName("V228〔仮番〕価格のお知らせ: 統合先に無ければ運ぶ・両方に在れば断りが勝つ・受け取りは統合元から写す・記録は全部運ぶ")
    void priceNotifyConsentFollowsTheMerge() {
        String on = "INSERT INTO price_notify_consents(customer_id, status, phone, text_version, consented_at, last_asked_at, updated_at) "
                + "VALUES (?, 'ON', '090-0000-0001', 'price-notify-v1', now(), ?, now())";
        String off = "INSERT INTO price_notify_consents(customer_id, status, stopped_at, stopped_source, stopped_by, updated_at) "
                + "VALUES (?, 'OFF', now(), 'PC', '合成担当', now())";
        String ev = "INSERT INTO price_notify_consent_events(customer_id, kind, source, created_at) VALUES (?, 'ON', 'IPAD', now())";
        java.time.LocalDateTime early = java.time.LocalDateTime.of(2026, 10, 1, 9, 0);
        java.time.LocalDateTime late = java.time.LocalDateTime.of(2026, 11, 20, 9, 0);

        Customer t1 = newCustomer("知先1"), s1 = newCustomer("知元1");
        jdbc.update(on, s1.getId(), late);
        jdbc.update(ev, s1.getId());
        mergeService.merge(t1.getId(), s1.getId(), "お知らせの付け替え確認", "統合テスト");
        assertThat(jdbc.queryForObject("SELECT status FROM price_notify_consents WHERE customer_id = ?", String.class, t1.getId()))
                .as("統合先に行が無いので運ぶ").isEqualTo("ON");
        assertThat(countOn("price_notify_consents", s1.getId())).isZero();
        assertThat(countOn("price_notify_consent_events", t1.getId())).as("記録も運ぶ").isEqualTo(1);
        assertThat(countOn("price_notify_consent_events", s1.getId())).isZero();

        Customer t2 = newCustomer("知先2"), s2 = newCustomer("知元2");
        jdbc.update(on, t2.getId(), early);
        jdbc.update(off, s2.getId());
        mergeService.merge(t2.getId(), s2.getId(), "お知らせの付け替え確認", "統合テスト");
        assertThat(jdbc.queryForObject("SELECT status FROM price_notify_consents WHERE customer_id = ?", String.class, t2.getId()))
                .as("🔴 どちらかが断っていれば統合先も断ったまま（送らない側へ倒す）").isEqualTo("OFF");
        assertThat(jdbc.queryForObject("SELECT stopped_by FROM price_notify_consents WHERE customer_id = ?", String.class, t2.getId()))
                .as("止めた記録は統合元から写す").isEqualTo("合成担当");
        assertThat(countOn("price_notify_consents", s2.getId())).as("統合済みの客の行を残さない").isZero();

        Customer t3 = newCustomer("知先3"), s3 = newCustomer("知元3");
        jdbc.update("INSERT INTO price_notify_consents(customer_id, status, last_asked_at, updated_at) VALUES (?, 'NONE', ?, now())",
                t3.getId(), early);
        jdbc.update(on, s3.getId(), late);
        mergeService.merge(t3.getId(), s3.getId(), "お知らせの付け替え確認", "統合テスト");
        var row = jdbc.queryForMap("SELECT status, phone, last_asked_at FROM price_notify_consents WHERE customer_id = ?", t3.getId());
        assertThat(row.get("status")).as("受け取りは統合元から写す").isEqualTo("ON");
        assertThat(row.get("phone")).isEqualTo("090-0000-0001");
        assertThat(((java.sql.Timestamp) row.get("last_asked_at")).toLocalDateTime()).as("聞いた時刻は遅いほう").isEqualTo(late);
    }

    // ================================================================
    // 1) 両方に主担当が居る — 制約違反にならず、主担当は統合先が残る
    // ================================================================

    @Test
    @DisplayName("両方に主担当が居ても統合は通り、連絡先は全部移って主担当は統合先の 1 人だけになる")
    void contactsMoveAndOnlyTheTargetsPrimarySurvives() {
        Customer target = newCustomer("先");
        Customer source = newCustomer("元");

        contactService.create(target.getId(),
                new CustomerContactUpsertRequest("統合先の主担当", "011-0001", null, null, true), actor);
        contactService.create(source.getId(),
                new CustomerContactUpsertRequest("統合元の主担当", "022-0001", null, null, true), actor);
        contactService.create(source.getId(),
                new CustomerContactUpsertRequest("統合元の担当その2", "022-0002", null, null, false), actor);

        // 事前条件（アサートしておかないと「元から空だった」を成功と読み違える）
        assertThat(contactsOf(source.getId())).hasSize(2);
        assertThat(contactsOf(target.getId())).containsExactly("統合先の主担当:true");
        int sourceAuditBefore = countOn("customer_contact_audit", source.getId());
        assertThat(sourceAuditBefore).as("監査が実際に書かれていること").isEqualTo(2);

        MergeResultDTO result = mergeService.merge(target.getId(), source.getId(),
                "連絡先の付け替え確認", "統合テスト");

        // 統合元には 1 行も残らない
        assertThat(contactsOf(source.getId())).isEmpty();
        assertThat(countOn("customer_contact_audit", source.getId())).isZero();

        // 統合先に全部居る。主担当はちょうど 1 人＝統合先の人
        assertThat(contactsOf(target.getId())).containsExactlyInAnyOrder(
                "統合先の主担当:true", "統合元の主担当:false", "統合元の担当その2:false");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_contacts "
                        + "WHERE customer_id = ? AND is_primary", Integer.class, target.getId()))
                .as("主担当は統合後もちょうど 1 人").isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT name FROM customer_contacts "
                        + "WHERE customer_id = ? AND is_primary", String.class, target.getId()))
                .as("残るのは統合先の主担当（統合先の値は上書きしない）").isEqualTo("統合先の主担当");

        // 監査も一緒に来ている（連絡先の履歴が開けない側に取り残されない）
        assertThat(countOn("customer_contact_audit", target.getId()))
                .as("統合先 1 件 + 統合元 2 件").isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_contact_audit a "
                        + "JOIN customer_contacts c ON c.id = a.contact_id "
                        + "WHERE a.customer_id <> c.customer_id", Integer.class))
                .as("監査と連絡先の持ち主が食い違っていないこと").isZero();

        // 降ろした事実を件数で見せる（黙って降ろさない）
        Map<String, Integer> moved = result.getMovedCounts();
        assertThat(moved).containsEntry("customer_contacts", 2)
                .containsEntry("customer_contact_audit", 2)
                .containsEntry("customer_contacts_primary_demoted", 1);
    }

    // ================================================================
    // 2) 統合先に主担当が居ない — 統合元の主担当が主担当のまま移る
    // ================================================================

    @Test
    @DisplayName("統合先に主担当が居なければ、統合元の主担当は主担当のまま移る（空欄を埋める）")
    void theSourcesPrimaryStaysPrimaryWhenTheTargetHasNone() {
        Customer target = newCustomer("先空");
        Customer source = newCustomer("元主");

        contactService.create(target.getId(),
                new CustomerContactUpsertRequest("統合先の担当（主ではない）", "011-1001", null, null, false), actor);
        contactService.create(source.getId(),
                new CustomerContactUpsertRequest("統合元の主担当", "022-1001", null, null, true), actor);

        MergeResultDTO result = mergeService.merge(target.getId(), source.getId(),
                "主担当の空欄を埋める確認", "統合テスト");

        assertThat(contactsOf(target.getId())).containsExactly(
                "統合元の主担当:true", "統合先の担当（主ではない）:false");
        assertThat(result.getMovedCounts())
                .as("降ろす必要が無かったので 0 件")
                .containsEntry("customer_contacts_primary_demoted", 0)
                .containsEntry("customer_contacts", 1);
    }

    // ================================================================
    // 口コミのお願いの回数（大王 11-14 卡答: 次数相加・最後の時刻は遅いほう）
    // ================================================================

    private Map<String, Object> reviewOf(long customerId) {
        return jdbc.queryForMap("SELECT google_review_full_count AS cnt, google_review_last_full_at AS last_at "
                + "FROM customers WHERE id = ?", customerId);
    }

    @Test
    @DisplayName("🔴 統合すると口コミのお願いの回数は足され、最後の時刻は遅いほう・統合元は 0 に戻る（同じ人に何度も頼まない）")
    void reviewAskCountsAreAddedOnMerge() {
        Customer target = newCustomer("口コミ先");
        Customer source = newCustomer("口コミ元");
        LocalDateTime early = LocalDateTime.of(2026, 10, 1, 10, 0);
        LocalDateTime late = LocalDateTime.of(2026, 11, 10, 15, 30);
        jdbc.update("UPDATE customers SET google_review_full_count = 1, google_review_last_full_at = ? WHERE id = ?", early, target.getId());
        jdbc.update("UPDATE customers SET google_review_full_count = 2, google_review_last_full_at = ? WHERE id = ?", late, source.getId());

        mergeService.merge(target.getId(), source.getId(), "口コミ回数の確認", "統合テスト");

        Map<String, Object> t = reviewOf(target.getId());
        assertThat(((Number) t.get("cnt")).intValue()).as("1 + 2").isEqualTo(3);
        assertThat(((java.sql.Timestamp) t.get("last_at")).toLocalDateTime()).as("遅いほう").isEqualTo(late);
        Map<String, Object> s = reviewOf(source.getId());
        assertThat(((Number) s.get("cnt")).intValue()).as("統合元は 0（二重に数えない）").isZero();
        assertThat(s.get("last_at")).isNull();
    }

    @Test
    @DisplayName("口コミの時刻が片方にしか無くても残る（統合先が空・統合元が空の両方）")
    void reviewAskTimeSurvivesWhenOnlyOneSideHasIt() {
        LocalDateTime when = LocalDateTime.of(2026, 11, 1, 9, 0);
        Customer t1 = newCustomer("口コミ先空");
        Customer s1 = newCustomer("口コミ元有");
        jdbc.update("UPDATE customers SET google_review_full_count = 1, google_review_last_full_at = ? WHERE id = ?", when, s1.getId());
        mergeService.merge(t1.getId(), s1.getId(), "口コミ時刻 先が空", "統合テスト");
        assertThat(((java.sql.Timestamp) reviewOf(t1.getId()).get("last_at")).toLocalDateTime()).isEqualTo(when);

        Customer t2 = newCustomer("口コミ先有");
        Customer s2 = newCustomer("口コミ元空");
        jdbc.update("UPDATE customers SET google_review_full_count = 1, google_review_last_full_at = ? WHERE id = ?", when, t2.getId());
        mergeService.merge(t2.getId(), s2.getId(), "口コミ時刻 元が空", "統合テスト");
        Map<String, Object> r = reviewOf(t2.getId());
        assertThat(((Number) r.get("cnt")).intValue()).isEqualTo(1);
        assertThat(((java.sql.Timestamp) r.get("last_at")).toLocalDateTime()).isEqualTo(when);
    }

    // ================================================================
    // 3) 押す前に知らせる（統合は取り消せない）
    // ================================================================

    @Test
    @DisplayName("統合プレビューは『何件移るか』と『主担当が入れ替わること』を先に言う")
    void thePreviewWarnsBeforeTheIrreversibleMerge() {
        Customer target = newCustomer("先予");
        Customer source = newCustomer("元予");
        contactService.create(target.getId(),
                new CustomerContactUpsertRequest("統合先の主担当", "011-2001", null, null, true), actor);
        contactService.create(source.getId(),
                new CustomerContactUpsertRequest("統合元の主担当", "022-2001", null, null, true), actor);

        MergePreviewDTO preview = mergeService.preview(target.getId(), source.getId());

        assertThat(preview.getConflicts())
                .anySatisfy(c -> assertThat(c).contains("連絡先 1件"))
                .anySatisfy(c -> assertThat(c).contains("主担当が両方に居ます"));

        // 主担当が片方にしか居なければ、入れ替わりの警告は出さない（出すと狼少年になる）
        Customer lonely = newCustomer("元単");
        contactService.create(lonely.getId(),
                new CustomerContactUpsertRequest("片方だけの担当", "033-2001", null, null, true), actor);
        Customer empty = newCustomer("先無");
        assertThat(mergeService.preview(empty.getId(), lonely.getId()).getConflicts())
                .noneSatisfy(c -> assertThat(c).contains("主担当が両方に居ます"));
    }

    // ================================================================
    // 4) 母数ガード — この穴が空いた原因そのものを塞ぐ
    // ================================================================

    /**
     * 付け替えないと決めたテーブルと、その理由。
     *
     * <p><b>ここに足すのは「移さないと決めた」ときだけ</b>。新しく customer_id を持つ表が
     * 増えたのに何もしないと、このテストが赤くなって決断を強制する ——
     * {@code customer_contacts}（V85）が 1 週間気づかれなかったのは、
     * 付け替え対象の一覧が<b>人の書いた固定リスト</b>だけで、
     * 実在のスキーマと突き合わせる者が居なかったから。</p>
     */
    private static final Map<String, String> NOT_REPOINTED = Map.of(
            "counter_face_checks",
            "V216 窓口の顔照合の結果（受付 1 件 1 行・1 日で消える）。その受付で照合した時点の記録なので付け替えない"
                    + "（suggested_customer_id も同じ：その時の候補）",
            "customer_face_index",
            "V217 C の顔庫に預けた顔の帳簿（AWS の face_id と対）。付け替えず、CounterFaceIndexService の 2 分ごとの突き合わせが"
                    + "統合元（merged_into あり）の顔を AWS から消してから行を消す。統合先は自分の顔で引き続き探せる",
            "customer_prepaid_balances",
            "金銭。付け替え（UPDATE customer_id）ではなく統合先へ足して統合元の行を消す"
                    + "（CustomerMergeService#mergePrepaidBalance）",
            "yard_vehicle_events",
            "V80 の ephemeral 側。数時間で消える待合の観測行で FK も張らない。"
                    + "残す表が消える表を参照しない設計なので、統合の対象にも入れない",
            "counter_visit_verifications",
            "V129 本次核验の対象会社・車・操作員・確認時刻を固定した証拠。顧客統合で customer_id を変えると、"
                    + "別の法人を今日確認した事実を捏造する。統合元を残し、過去の核验帰属は付け替えない",
            "company_name_reviews",
            "V125 社名点検の控え（読むだけ・国税庁から取り直せる）。統合元の名前で調べた結果なので統合先へは移さない"
                    + "（customer_id が主キーで、統合先に控えがあれば衝突もする）。統合された顧客は点検の対象からも"
                    + "一覧からも外れ、統合先は名前が変われば点検し直される",
            "customer_deletion_audit",
            "V148 顧客を消した控え（誰が・いつ・誰を消したか）。customer_id は<b>もう存在しない顧客</b>の番号で外部キーも無い。"
                    + "消した顧客は統合元にも統合先にもならないので付け替える行が無く、付け替えれば消した事実の記録を書き換えることになる",
            "sale_statements",
            "V204 売鉄記録の検収で打った買主の仕切書の合計（日 × 買主）。画面の合計と並べるだけの参考の数字で金の経路に入らない。"
                    + "統合すると統合先の組に入る伝票が変わるので、統合元の組で打った合計を移すと「一致／差」を偽って出す"
                    + "（同じ日に両方の控えがあれば主キーで衝突もする）。統合元の行は残し、統合先の組で打ち直してもらう",
            "sale_statement_documents",
            "売鉄記録の売上明細書の版（買主へ出した紙の写し・UPDATE と DELETE は trigger で止めてある）。customer_id は"
                    + "<b>出した時点の買主</b>の番号で外部キーも無い。版は伝票の結び（sale_statement_document_slips）から引くので、"
                    + "統合しても版は伝票に付いたまま見える。付け替えれば「誰宛てに出した紙か」の記録を書き換えることになる");

    @Test
    @DisplayName("customer_id 列を持つ実在のテーブルは、付け替え対象か理由つきの除外表のどちらかに必ず入っている")
    void everyTableWithACustomerIdColumnIsEitherRepointedOrExplicitlyExcluded() {
        List<String> tables = jdbc.queryForList(
                "SELECT c.table_name FROM information_schema.columns c "
                        + "JOIN information_schema.tables t "
                        + "  ON t.table_schema = c.table_schema AND t.table_name = c.table_name "
                        + "WHERE c.table_schema = 'public' AND c.column_name = 'customer_id' "
                        + "  AND t.table_type = 'BASE TABLE' ORDER BY 1", String.class);

        // 陽性対照: 検索手法が本当にテーブルを拾えていることを先に証明する。
        // ここを飛ばすと、クエリが壊れて 0 件でもこのテストは緑になる。
        assertThat(tables).as("母数（customer_id を持つ実在のテーブル）")
                .contains("slips", "customer_contacts", "customer_id_documents")
                .hasSizeGreaterThan(10);

        String allSql = Arrays.stream(CustomerMergeMapper.class.getDeclaredMethods())
                .map(CustomerMergeContactsIntegrationTest::sqlOf)
                .filter(sql -> sql != null)
                .reduce("", (a, b) -> a + " " + b);

        for (String table : tables) {
            if (NOT_REPOINTED.containsKey(table)) continue;
            // 「表の名前がどこかに出てくる」では弱い —— 主担当を降ろす UPDATE のように
            // <b>付け替え以外</b>で名前が出る文があるので、それを覆いと誤読する。
            // 要求するのは<b>実際に customer_id を統合先へ書き換える文</b>があること。
            assertThat(Pattern.compile("UPDATE\\s+" + Pattern.quote(table)
                    + "\\s+SET customer_id = #\\{targetId\\}").matcher(allSql).find())
                    .as(table + ": 統合で付け替えられていない。移すなら CustomerMergeMapper へ、"
                            + "移さないなら NOT_REPOINTED に理由を添えて登録すること")
                    .isTrue();
        }
    }

    /**
     * 顧客を指すのに <b>{@code customer_id} という名前ではない</b>列と、付け替えない理由。
     *
     * <p>上の母数は「列名がちょうど {@code customer_id}」しか見ない。名前が違えば
     * 目にも機械にも映らないので、<b>顧客を指す列は名前が何であれ一度ここへ通す</b>。
     * 鍵は {@code テーブル.列}。</p>
     *
     * <p>いま在る 4 つはすべて<b>「その時こうした」という過去の行為の記録</b>で、
     * 「今どの顧客のものか」ではない —— だから統合で書き換えない。書き換えると
     * 「A へ付けた」という記録が「B へ付けた」に化け、<b>起きていないことを記録が言う</b>。
     * 現在値のほうは別の列が持っていて、そちらは付け替えている
     * （例: 預かりの画像本体は {@code customer_id_documents.customer_id}）。</p>
     */
    private static final Map<String, String> NOT_REPOINTED_COLUMNS = Map.of(
            "customer_merges.source_customer_id",
            "統合ログ。「その時どちらからどちらへ統合したか」の記録",
            "customer_merges.target_customer_id",
            "統合ログ。同上（CustomerMergeMapper の Javadoc に既出）",
            "customer_former_identities.source_customer_id",
            "旧識別子が<b>どの顧客から来たか</b>の出どころ。現在の所属は同じ表の customer_id 側で、"
                    + "そちらは付け替える",
            "customer_id_document_intake.attached_customer_id",
            "V77 預かりの足跡（attached_at・attached_by_name と 1 組の CHECK 付き）。"
                    + "「誰へ・いつ・誰が紐付けたか」という行為の記録で、写しの現物は紐付けの時点で"
                    + "customer_id_documents へ複写済み＝そちらが統合で移る。"
                    + "顧客ごとの閲覧記録も customer_id_document_audit が引き継ぐので、"
                    + "この列を書き換えないことで失われる現用データは無い",
            "counter_face_checks.suggested_customer_id",
            "V216 照合したときに出した候補（1 日で消える）。その時の記録なので付け替えない",
            "customers.merged_into_customer_id",
            "統合の印そのもの。統合がここを立てる（連鎖統合は印を辿って追随する）",
            "customer_identity_exclusions.excluded_customer_id",
            "P0 B「別の方」の記録（V144 仮番号）。統合された客は候補に出ない（証拠の SQL が merged を除く）ので、"
                    + "統合元を指したまま履歴として残す。統合先へ移すと、統合先（＝同じ方だった）を誤って外すことになる",
            "customer_identity_exclusions.chosen_customer_id",
            "同上の記録の「その時新しく作った客」。照合には使わない控え（誰を作ったかの履歴）");

    /** 名前は customer_id でないが、統合で<b>付け替える</b>列（CustomerMergeMapper の repoint*）。多人多車 V160 */
    private static final java.util.Set<String> REPOINTED_NON_STANDARD_COLUMNS = java.util.Set.of(
            "slips.visitor_customer_id");

    @Test
    @DisplayName("customer_id という名前でない顧客参照列も、一度は「移す/移さない」の判断を通っている")
    void customerReferencesThatAreNotNamedCustomerIdAreAlsoAccountedFor() {
        List<String> columns = jdbc.queryForList(
                "SELECT c.table_name || '.' || c.column_name FROM information_schema.columns c "
                        + "JOIN information_schema.tables t "
                        + "  ON t.table_schema = c.table_schema AND t.table_name = c.table_name "
                        + "WHERE c.table_schema = 'public' AND c.column_name LIKE '%customer_id' "
                        + "  AND c.column_name <> 'customer_id' "
                        + "  AND t.table_type = 'BASE TABLE' ORDER BY 1", String.class);

        // 陽性対照: 実在すると分かっている 2 本が母数に入っていること。
        // これが無いと、クエリが壊れて 0 件でもこのテストは緑のまま通る。
        assertThat(columns).as("母数（customer_id 以外の顧客参照列）")
                .contains("customer_merges.target_customer_id",
                        "customer_id_document_intake.attached_customer_id");

        assertThat(columns).allSatisfy(column -> assertThat(
                REPOINTED_NON_STANDARD_COLUMNS.contains(column) || NOT_REPOINTED_COLUMNS.containsKey(column))
                .as(column + ": 顧客を指す列が増えている。統合で移すなら CustomerMergeMapper へ（名前が customer_id でない列は"
                        + " REPOINTED_NON_STANDARD_COLUMNS にも登録）、移さないなら NOT_REPOINTED_COLUMNS に理由を添えて登録すること")
                .isTrue());
        // 陽性対照: 登録した「移す」列が実在の列として母数に入っている
        assertThat(columns).contains("slips.visitor_customer_id");
    }

    private static String sqlOf(Method method) {
        Update update = method.getAnnotation(Update.class);
        if (update != null) return String.join(" ", update.value());
        Select select = method.getAnnotation(Select.class);
        if (select != null) return String.join(" ", select.value());
        org.apache.ibatis.annotations.Delete delete =
                method.getAnnotation(org.apache.ibatis.annotations.Delete.class);
        if (delete != null) return String.join(" ", delete.value());
        return null;
    }
}
