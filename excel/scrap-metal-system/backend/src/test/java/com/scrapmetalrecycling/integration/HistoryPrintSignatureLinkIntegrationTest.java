package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterSignatureService.SaveCommand;
import com.scrapmetalrecycling.service.HistoryPrintSignatureLinkService;
import com.scrapmetalrecycling.service.HistoryPrintSignatureLinkService.Result;
import com.scrapmetalrecycling.service.SlipContinuationService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 取引履歴の印刷前に署名を結ぶ（大王 2026-11-10「A」・裁定 252〔仮番〕）を本物の PostgreSQL で確かめる。
 * 「同じ客＋同じ車号＋同じ日＋署名済みで未結び付け」がちょうど 1 件のときだけ結ぶ。
 */
@Testcontainers(disabledWithoutDocker = true)
class HistoryPrintSignatureLinkIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("history_print_signature_link")
            .withUsername("test")
            .withPassword("test");

    private static final String PNG = Base64.getEncoder().encodeToString(new byte[]{
            (byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 'I', 'H', 'D', 'R',
            0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, (byte) 0xC4, (byte) 0x89});
    private static final String PLATE = "8888";

    private static JdbcTemplate jdbc;

    private CounterSessionService sessions;
    private CounterSignatureService signatures;
    private HistoryPrintSignatureLinkService link;
    private Long customer;
    private Long otherCustomer;
    private UUID deviceId;
    private int nextSlipNo;
    private LocalDateTime now;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM counter_session_slips");
        jdbc.update("DELETE FROM counter_signatures");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        customer = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('架空 履歴太郎') RETURNING id", Long.class);
        otherCustomer = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('架空 別人次郎') RETURNING id", Long.class);
        nextSlipNo = 195001;
        deviceId = device();
        now = LocalDateTime.now().withHour(12).withMinute(0).withSecond(0).withNano(0);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        signatures = new CounterSignatureService(jdbc);
        link = new HistoryPrintSignatureLinkService(jdbc, sessions, signatures, new SlipContinuationService(jdbc),
                new DataSourceTransactionManager(jdbc.getDataSource()));
    }

    // ── ちょうど 1 件 ──

    @Test
    @DisplayName("署名済みで未結び付けの受付がちょうど 1 件なら結んで、伝票から署名が引ける")
    void exactlyOneIsLinked() {
        UUID session = signedSession(customer, PLATE, true);
        Long slip = slip(customer, 3000, null);
        assertThat(signatures.signatureForSlip(slip)).isEmpty();

        Result r = link.linkBeforePrint(slip);

        assertThat(r.linked()).isTrue();
        assertThat(r.reason()).isEqualTo("LINKED");
        assertThat(r.sessionId()).isEqualTo(session);
        assertThat(r.slipIds()).containsExactly(slip);
        assertThat(signatures.signatureForSlip(slip)).isPresent();
        assertThat(sessions.sessionForSlip(slip)).contains(session);
    }

    @Test
    @DisplayName("PC がまだ受け取っていない受付は、受け取ってから結ぶ")
    void uncollectedIsCollectedThenLinked() {
        UUID session = signedSession(customer, PLATE, false);
        Long slip = slip(customer, 3000, null);

        Result r = link.linkBeforePrint(slip);

        assertThat(r.reason()).isEqualTo("LINKED");
        assertThat(jdbc.queryForObject("SELECT collected_at IS NOT NULL FROM counter_sessions WHERE id = ?",
                Boolean.class, session)).isTrue();
        assertThat(signatures.signatureForSlip(slip)).isPresent();
    }

    @Test
    @DisplayName("続き伝票の束は、まだ結ばれていない枚をまとめて同じ受付へ結ぶ")
    void continuationGroupIsLinkedTogether() {
        UUID session = signedSession(customer, PLATE, true);
        Long first = slip(customer, 3000, null);
        Long second = slip(customer, 2000, first);

        Result r = link.linkBeforePrint(second);

        assertThat(r.linked()).isTrue();
        assertThat(r.slipIds()).containsExactlyInAnyOrder(first, second);
        assertThat(sessions.sessionForSlip(first)).contains(session);
        assertThat(sessions.sessionForSlip(second)).contains(session);
    }

    @Test
    @DisplayName("束の中の強制印刷（署名なし）の枚には結ばず、残りの枚だけを結ぶ")
    void forcedPrintSiblingIsLeftAlone() {
        UUID session = signedSession(customer, PLATE, true);
        Long first = slip(customer, 3000, null);
        Long second = slip(customer, 2000, first);
        jdbc.update("UPDATE slips SET transaction_profile_choice = '{\"generatedBy\":\"FORCED_PRINT\"}' WHERE id = ?", first);

        Result r = link.linkBeforePrint(second);

        assertThat(r.linked()).isTrue();
        assertThat(r.slipIds()).containsExactly(second);
        assertThat(sessions.sessionForSlip(second)).contains(session);
        assertThat(sessions.sessionForSlip(first)).isEmpty();
    }

    // ── 0 件・2 件以上 ──

    @Test
    @DisplayName("0 件なら結ばず NO_CANDIDATE")
    void noneIsNoCandidate() {
        Long slip = slip(customer, 3000, null);

        Result r = link.linkBeforePrint(slip);

        assertThat(r.linked()).isFalse();
        assertThat(r.reason()).isEqualTo("NO_CANDIDATE");
        assertThat(r.count()).isZero();
    }

    @Test
    @DisplayName("2 件あれば結ばず AMBIGUOUS と件数を返す")
    void twoIsAmbiguous() {
        signedSession(customer, PLATE, true);
        signedSession(customer, PLATE, true);
        Long slip = slip(customer, 3000, null);

        Result r = link.linkBeforePrint(slip);

        assertThat(r.linked()).isFalse();
        assertThat(r.reason()).isEqualTo("AMBIGUOUS");
        assertThat(r.count()).isEqualTo(2);
        assertThat(signatures.signatureForSlip(slip)).isEmpty();
        assertThat(sessions.sessionForSlip(slip)).isEmpty();
    }

    // ── 「同じ客＋同じ車号＋同じ日」から外れる受付は数えない ──

    @Test
    @DisplayName("別の客・別の車号・別の日・取消の受付は候補にならない")
    void othersAreNotCandidates() {
        signedSession(otherCustomer, PLATE, true);
        signedSession(customer, "7777", true);
        UUID yesterday = signedSession(customer, PLATE, true);
        jdbc.update("UPDATE counter_signatures SET captured_at = ? WHERE session_id = ?", now.minusDays(1), yesterday);
        UUID cancelled = signedSession(customer, PLATE, true);
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE id = ?", cancelled);
        Long slip = slip(customer, 3000, null);

        Result r = link.linkBeforePrint(slip);

        assertThat(r.reason()).isEqualTo("NO_CANDIDATE");
        assertThat(sessions.sessionForSlip(slip)).isEmpty();
    }

    @Test
    @DisplayName("既に別の伝票へ結ばれた受付は数えない（残りが 1 件ならそれを結ぶ）")
    void sessionLinkedElsewhereIsNotCounted() {
        UUID used = signedSession(customer, PLATE, true);
        Long earlier = slip(customer, 1000, null);
        assertThat(link.linkBeforePrint(earlier).sessionId()).isEqualTo(used);
        Long slip = slip(customer, 3000, null);
        assertThat(link.linkBeforePrint(slip).reason()).isEqualTo("NO_CANDIDATE");

        UUID fresh = signedSession(customer, PLATE, true);
        Result r = link.linkBeforePrint(slip);

        assertThat(r.linked()).isTrue();
        assertThat(r.sessionId()).isEqualTo(fresh);
        assertThat(sessions.sessionForSlip(earlier)).contains(used);
    }

    @Test
    @DisplayName("束の中で既に結ばれている枚は結び直さず、残りの枚だけを同じ受付へ結ぶ")
    void alreadyLinkedSiblingIsLeftAlone() {
        UUID session = signedSession(customer, PLATE, true);
        Long first = slip(customer, 3000, null);
        assertThat(link.linkBeforePrint(first).slipIds()).containsExactly(first);
        Long second = slip(customer, 2000, first);

        Result r = link.linkBeforePrint(second);

        assertThat(r.linked()).isTrue();
        assertThat(r.sessionId()).isEqualTo(session);
        assertThat(r.slipIds()).containsExactly(second);
        assertThat(sessions.sessionForSlip(first)).contains(session);
        assertThat(sessions.sessionForSlip(second)).contains(session);
    }

    @Test
    @DisplayName("テストの回の受付は、本番の伝票の候補にならない")
    void testModeSessionIsNotACandidateForRealSlip() {
        UUID session = signedSession(customer, PLATE, true);
        jdbc.update("UPDATE counter_sessions SET test_mode = TRUE WHERE id = ?", session);
        Long slip = slip(customer, 3000, null);

        Result r = link.linkBeforePrint(slip);

        assertThat(r.linked()).isFalse();
        assertThat(r.reason()).isEqualTo("NO_CANDIDATE");
        assertThat(sessions.sessionForSlip(slip)).isEmpty();
    }

    // ── 伝票側の止め ──

    @Test
    @DisplayName("作廃・強制印刷・既に結ばれた伝票・販売伝票・無い伝票には結ばない")
    void slipSideStops() {
        signedSession(customer, PLATE, true);

        Long voided = slip(customer, 3000, null);
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided);
        assertThat(link.linkBeforePrint(voided).reason()).isEqualTo("VOIDED");

        Long forced = slip(customer, 3000, null);
        jdbc.update("UPDATE slips SET transaction_profile_choice = '{\"generatedBy\":\"FORCED_PRINT\"}' WHERE id = ?", forced);
        assertThat(link.linkBeforePrint(forced).reason()).isEqualTo("FORCED_PRINT");

        Long sale = slip(customer, 3000, null);
        jdbc.update("UPDATE slips SET slip_type = 'SALE' WHERE id = ?", sale);
        assertThat(link.linkBeforePrint(sale).reason()).isEqualTo("SALE");

        assertThat(link.linkBeforePrint(999_999_999L).reason()).isEqualTo("NO_SLIP");
        assertThat(link.linkBeforePrint(null).reason()).isEqualTo("NO_SLIP");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_session_slips", Integer.class)).isZero();

        Long linked = slip(customer, 3000, null);
        assertThat(link.linkBeforePrint(linked).linked()).isTrue();
        assertThat(link.linkBeforePrint(linked).reason()).isEqualTo("ALREADY_LINKED");
    }

    // ── 断られたら投げずに巻き戻す ──

    @Test
    @DisplayName("期限切れで受け取っていない受付は断られる —— 投げずに REFUSED・何も結ばない")
    void expiredUncollectedIsRefusedWithoutThrowing() {
        UUID session = signedSession(customer, PLATE, false);
        jdbc.update("UPDATE counter_sessions SET status = 'IN_PROGRESS', expires_at = ? WHERE id = ?",
                LocalDateTime.now().minusHours(1), session);
        Long slip = slip(customer, 3000, null);

        Result r = link.linkBeforePrint(slip);

        assertThat(r.linked()).isFalse();
        assertThat(r.reason()).isEqualTo("REFUSED");
        assertThat(sessions.sessionForSlip(slip)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT collected_at IS NULL FROM counter_sessions WHERE id = ?",
                Boolean.class, session)).isTrue();
    }

    @Test
    @DisplayName("束の途中で断られたら、受け取りも先に結んだ枚も巻き戻る")
    void refusalInsideGroupRollsBackEverything() {
        UUID session = signedSession(customer, PLATE, false);
        Long first = slip(customer, 3000, null);
        Long second = slip(otherCustomer, 2000, first);

        Result r = link.linkBeforePrint(first);

        assertThat(r.linked()).isFalse();
        assertThat(r.reason()).isEqualTo("REFUSED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_session_slips", Integer.class)).isZero();
        assertThat(sessions.sessionForSlip(first)).isEmpty();
        assertThat(sessions.sessionForSlip(second)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT collected_at IS NULL FROM counter_sessions WHERE id = ?",
                Boolean.class, session)).isTrue();
    }

    // ── 準備 ──

    /** 客が署名し終えた受付。collected=false は PC がまだ受け取っていない状態。 */
    private UUID signedSession(Long customerId, String plate, boolean collected) {
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE device_id = ? AND status IN ('PENDING','IN_PROGRESS')",
                deviceId);
        UUID id = UUID.randomUUID();
        LocalDateTime real = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, plate_no, customer_id, step, status,
                                              created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', ?, ?, 'SIGNATURE', 'IN_PROGRESS', ?, ?, ?)
                """, id, deviceId, plate, customerId, real, real, real.plusMinutes(10));
        signatures.save(new SaveCommand(id, deviceId, PNG, "[[1,2,3]]", 10, 10, 30, 1, 500, false, "TOUCH", 1000L, null, null));
        jdbc.update("UPDATE counter_signatures SET captured_at = ? WHERE session_id = ?", now, id);
        jdbc.update("UPDATE counter_sessions SET status = 'COMPLETED', submitted_json = '{}', submitted_at = ?, signed_at = ?, "
                + "collected_at = ? WHERE id = ?", real, real, collected ? real : null, id);
        return id;
    }

    private Long slip(Long customerId, int total, Long continuationOf) {
        Long id = jdbc.queryForObject("""
                INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name,
                                   total_net_weight, total_amount, tax_amount, slip_type, status, payment_method,
                                   created_at, continuation_of_slip_id)
                VALUES (?, ?, ?, '架空 履歴太郎', ?, '受付 花子', 10, ?, 0, 'PURCHASE', 'SAVED', 'CASH', ?, ?)
                RETURNING id
                """, Long.class, nextSlipNo++, now, customerId, PLATE, total, now, continuationOf);
        jdbc.update("INSERT INTO slip_items(slip_id, line_no, product_name, unit, gross_weight, net_weight, amount) "
                + "VALUES (?, 1, '架空 品目', 'kg', 0, 1, ?)", id, total);
        return id;
    }

    private UUID device() {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, code_lookup, status, issued_at, issued_by)
                VALUES (?, '受付①', 'PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')
                """, id, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        return id;
    }
}
