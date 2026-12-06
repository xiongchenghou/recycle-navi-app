package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterSignatureService.SaveCommand;
import com.scrapmetalrecycling.service.SlipContinuationService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 <b>7 行を超えた取引は、1 回の受付・1 回の署名で伝票が何枚にもなる</b>（V124・BOARD #34・2026-09-26）。
 *
 * <p>それまで「受付 ↔ 伝票」は {@code counter_sessions.slip_id}／{@code counter_signatures.slip_id} の 1 列だけで、
 * 2 枚目を結ぶと 1 枚目が<b>上書きで外れた</b> —— 1 枚目を再印刷すると署名欄が空、しかも例外は出ない。
 * ここでは束の表（{@code counter_session_slips}）と、そこを引く 2 つの入口
 * （{@code sessionForSlip}・{@code signatureForSlip}）を本物の PostgreSQL で確かめる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("続き伝票: 1 つの受付に伝票を何枚でも結ぶ・どの 1 枚にも同じ署名が刷られる（実 DB）")
class ContinuationSlipCounterIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("continuation_test").withUsername("test").withPassword("test");

    private static final String PNG = Base64.getEncoder().encodeToString(new byte[]{
            (byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 'I', 'H', 'D', 'R',
            0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, (byte) 0xC4, (byte) 0x89});

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private CounterSignatureService signatures;
    private SlipContinuationService continuations;
    private UUID deviceId;
    private long customer;
    private long otherCustomer;
    private int nextSlipNo;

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
        customer = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('架空 続き太郎') RETURNING id", Long.class);
        otherCustomer = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('架空 別人花子') RETURNING id", Long.class);
        nextSlipNo = 190001;
        deviceId = device();
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        signatures = new CounterSignatureService(jdbc);
        continuations = new SlipContinuationService(jdbc);
    }

    /* ───────── 受付 ↔ 伝票 ───────── */

    @Test
    @DisplayName("🔴 2 枚目を結んでも 1 枚目は外れない —— どちらの伝票にも同じ受付・同じ署名")
    void secondSlipDoesNotUnlinkTheFirst() {
        UUID s = signedAndCollected(3);
        long first = slip(customer, 1000, null);
        long second = slip(customer, 500, first);

        attach(s, first);
        attach(s, second);

        assertThat(sessions.sessionForSlip(first)).contains(s);
        assertThat(sessions.sessionForSlip(second)).contains(s);
        assertThat(signatures.signatureForSlip(first)).as("1 枚目の再印刷にも署名").isPresent();
        assertThat(signatures.signatureForSlip(second)).as("続きの 1 枚にも署名").isPresent();
        assertThat(seqs(s)).containsExactly(1, 2);
        // 1 列の旧い持ち方は 1 枚目のまま（署名の書き直し禁止の印・既存の読み手のため）
        assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_sessions WHERE id = ?", Long.class, s))
                .isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_signatures WHERE session_id = ?", Long.class, s))
                .isEqualTo(first);
    }

    @Test
    @DisplayName("同じ伝票をもう一度結んでも束は増えない（前端の再送・保存のたびの結び直し）")
    void reattachingTheSameSlipIsIdempotent() {
        UUID s = signedAndCollected(3);
        long first = slip(customer, 1000, null);
        long second = slip(customer, 500, first);
        attach(s, first);
        attach(s, second);
        attach(s, first);
        attach(s, second);

        assertThat(seqs(s)).containsExactly(1, 2);
        assertThat(jdbc.queryForObject("SELECT seq FROM counter_session_slips WHERE slip_id = ?", Integer.class, second))
                .isEqualTo(2);
    }

    @Test
    @DisplayName("🔴 別のお客様の伝票を 2 枚目として結ばない（1 回の署名は 1 人の客のもの）")
    void refusesAnotherCustomersSlipInTheSameReception() {
        UUID s = signedAndCollected(3);
        long first = slip(customer, 1000, null);
        long strangers = slip(otherCustomer, 500, null);
        long noCustomer = slip(null, 500, null);
        attach(s, first);

        assertThatThrownBy(() -> attach(s, strangers)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> attach(s, noCustomer)).isInstanceOf(IllegalStateException.class);

        assertThat(seqs(s)).containsExactly(1);
        assertThat(sessions.sessionForSlip(strangers)).isEmpty();
        assertThat(signatures.signatureForSlip(strangers)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id = ?", Long.class, s))
                .as("受付の客も書き換わらない").isEqualTo(customer);
    }

    @Test
    @DisplayName("陽性対照: 1 枚目なら顧客の無い伝票でも結べる（従来どおり）")
    void firstSlipWithoutCustomerStillAttaches() {
        UUID s = signedAndCollected(3);
        long walkIn = slip(null, 1000, null);
        attach(s, walkIn);
        assertThat(signatures.signatureForSlip(walkIn)).isPresent();
    }

    @Test
    @DisplayName("別受付への証拠差替は拒否が既定。明示確認と実操作員を監査に残したときだけ最後の署名へ移る")
    void laterReceptionTakesOverTheSlip() {
        UUID a = signedAndCollected(3);
        UUID b = signedAndCollected(7);
        long x = slip(customer, 1000, null);
        attach(a, x);
        assertThatThrownBy(() -> attach(b,x))
                .isInstanceOf(com.scrapmetalrecycling.service.CounterQuickVisitService.VisitVerificationReplacementRequiredException.class);
        assertThat(sessions.sessionForSlip(x)).contains(a);
        assertThat(signatures.signatureForSlip(x)).get()
                .isEqualTo(jdbc.queryForObject("SELECT image_png FROM counter_signatures WHERE session_id=?",byte[].class,a));
        new org.springframework.transaction.support.TransactionTemplate(new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource()))
                .executeWithoutResult(status -> {
                    sessions.attachSlip(b,x,true,new com.scrapmetalrecycling.dto.CurrentActor(1L,null,"架空差替操作員",null,java.util.Set.of()));
                    signatures.attachToSlip(b,x);
                });
        assertThat(jdbc.queryForObject("SELECT previous_session_id FROM slip_visit_verification_audit WHERE slip_id=?",UUID.class,x)).isEqualTo(a);
        assertThat(jdbc.queryForObject("SELECT recorded_by_name FROM slip_visit_verification_audit WHERE slip_id=?",String.class,x)).isEqualTo("架空差替操作員");

        assertThat(sessions.sessionForSlip(x)).contains(b);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_session_slips WHERE slip_id = ?", Integer.class, x))
                .isEqualTo(1);
        assertThat(signatures.signatureForSlip(x)).get()
                .isEqualTo(jdbc.queryForObject("SELECT image_png FROM counter_signatures WHERE session_id = ?",
                        byte[].class, b));
    }

    @Test
    @DisplayName("受付を通さない伝票（署名なし）は署名なしのまま —— 紙は出る")
    void slipWithoutReceptionHasNoSignature() {
        long alone = slip(customer, 1000, null);
        assertThat(sessions.sessionForSlip(alone)).isEmpty();
        assertThat(signatures.signatureForSlip(alone)).isEmpty();
    }

    /* ───────── 担当者（伝票 PDF の「担当」と本人確認書の「法人来店者」が同じ答えを読む） ───────── */

    @Test
    @DisplayName("担当者: 申告の氏名と生年月日・続きの 2 枚目でも同じ人")
    void contactFromDeclarationForEverySlipInTheGroup() {
        UUID s = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET submitted_json = ?, intake_id = ? WHERE id = ?",
                "{\"declared\":{\"contact\":{\"id\":5,\"name\":\"架空 担当花子\",\"birthDate\":\"1980-01-02\"}}}",
                intake("{\"name\":\"OCR 読み違い\"}"), s);
        long first = slip(customer, 1000, null);
        long second = slip(customer, 500, first);
        attach(s, first);
        attach(s, second);

        for (long id : new long[]{first, second}) {
            assertThat(sessions.contactForSlip(id)).get()
                    .isEqualTo(new CounterSessionService.SlipContact("架空 担当花子", "1980-01-02"));
        }
    }

    @Test
    @DisplayName("担当者: 申告に氏名が無ければ証明書の OCR の氏名（生年月日は申告からだけ）")
    void contactFallsBackToOcrName() {
        UUID s = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET intake_id = ? WHERE id = ?", intake("{\"name\":\"架空 読取太郎\"}"), s);
        long first = slip(customer, 1000, null);
        attach(s, first);
        assertThat(sessions.contactForSlip(first)).get()
                .isEqualTo(new CounterSessionService.SlipContact("架空 読取太郎", null));
    }

    @Test
    @DisplayName("担当者: 受付の無い伝票・氏名がどこにも無い受付は空")
    void noContactWithoutReceptionOrName() {
        long alone = slip(customer, 1000, null);
        assertThat(sessions.contactForSlip(alone)).isEmpty();
        UUID s = signedAndCollected(3);
        long first = slip(customer, 1000, null);
        attach(s, first);
        assertThat(sessions.contactForSlip(first)).isEmpty();
    }

    @Test
    @DisplayName("🔴 法定台帳: 続きの 2 枚目にも受付の申告（職業）が載る —— 1 列の slip_id では 2 枚目は申告なしになっていた")
    void ledgerOfTheSecondSheetReadsTheReceptionDeclaration() {
        UUID s = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET submitted_json = ? WHERE id = ?",
                "{\"declared\":{\"name\":\"架空 続き太郎\",\"occupation\":\"解体業\"}}", s);
        long first = slip(customer, 1000, null);
        long second = slip(customer, 500, first);
        attach(s, first);
        attach(s, second);

        var ledger = new com.scrapmetalrecycling.service.SlipLegalLedgerService(jdbc);
        ledger.upsertFor(first, com.scrapmetalrecycling.service.SlipLegalLedgerService.Origin.WEB);
        ledger.upsertFor(second, com.scrapmetalrecycling.service.SlipLegalLedgerService.Origin.WEB);
        for (long id : new long[]{first, second}) {
            assertThat(jdbc.queryForObject("SELECT counterparty_occupation FROM slip_legal_ledger WHERE slip_id = ?",
                    String.class, id)).as("伝票 %d", id).isEqualTo("解体業");
        }
    }

    /* ───────── 束（slips.continuation_of_slip_id） ───────── */

    @Test
    @DisplayName("束は 1 枚目が先頭・作廃を数えない・合計は後端の各枚の合計を足すだけ")
    void groupListsLiveSlipsRootFirst() {
        long first = slip(customer, 1000, null);
        long second = slip(customer, 501, first);
        long voided = slip(customer, 99_999, first);
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided);
        long third = slip(customer, 250, first);

        SlipContinuationService.Group g = continuations.groupOf(third);
        assertThat(g.rootSlipId()).isEqualTo(first);
        assertThat(g.slips()).extracting(SlipContinuationService.GroupSlip::id).containsExactly(first, second, third);
        assertThat(g.slips()).extracting(SlipContinuationService.GroupSlip::seq).containsExactly(1, 2, 3);
        assertThat(g.slips()).extracting(SlipContinuationService.GroupSlip::itemCount).containsExactly(1, 1, 1);
        assertThat(g.groupTotal()).isEqualByComparingTo(new BigDecimal("1751"));
        assertThat(continuations.groupOf(first).slips()).hasSize(3);
    }

    @Test
    @DisplayName("続きの無い伝票は 1 枚だけの束")
    void loneSlipIsAGroupOfOne() {
        long alone = slip(customer, 1000, null);
        slip(customer, 500, null);
        assertThat(continuations.groupOf(alone).slips()).extracting(SlipContinuationService.GroupSlip::id)
                .containsExactly(alone);
    }

    @Test
    @DisplayName("🔴 続きの元の検証: 作廃・別の客・顧客未定・別の種別は断る／2 枚目を指されたら 1 枚目へ寄せる")
    void resolveRootRules() {
        long first = slip(customer, 1000, null);
        long second = slip(customer, 500, first);
        assertThat(continuations.resolveRoot(first, customer, "PURCHASE")).isEqualTo(first);
        assertThat(continuations.resolveRoot(second, customer, "PURCHASE")).as("常に 1 枚目を指す").isEqualTo(first);

        assertThatThrownBy(() -> continuations.resolveRoot(first, otherCustomer, "PURCHASE"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> continuations.resolveRoot(first, null, "PURCHASE"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> continuations.resolveRoot(first, customer, "SALE"))
                .isInstanceOf(IllegalArgumentException.class);
        long walkIn = slip(null, 1000, null);
        assertThatThrownBy(() -> continuations.resolveRoot(walkIn, null, "PURCHASE"))
                .as("顧客未定の伝票に続きは作らない").isInstanceOf(IllegalArgumentException.class);
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", first);
        assertThatThrownBy(() -> continuations.resolveRoot(second, customer, "PURCHASE"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> continuations.resolveRoot(Long.MAX_VALUE, customer, "PURCHASE"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("分け方の問い合わせは 1〜200 行だけ受ける")
    void planBounds() {
        assertThat(continuations.plan(8)).containsExactly(5, 3);
        assertThatThrownBy(() -> continuations.plan(0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> continuations.plan(201)).isInstanceOf(IllegalArgumentException.class);
    }

    /* ───────── 下ごしらえ ───────── */

    /** 本番の順: 受付が伝票を得る → 署名を伝票へ（CounterController.attachSlip と同じ） */
    private void attach(UUID session, long slipId) {
        new org.springframework.transaction.support.TransactionTemplate(new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource()))
                .executeWithoutResult(status -> {
                    sessions.attachSlip(session, slipId);
                    signatures.attachToSlip(session, slipId);
                });
    }

    private UUID signedAndCollected(int points) {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE device_id=? AND status IN ('PENDING','IN_PROGRESS')",
                deviceId);
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, step, status,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', '8888', 'SIGNATURE', 'IN_PROGRESS', ?, ?, ?)
                """, id, deviceId, now, now, now.plusMinutes(10));
        signatures.save(new SaveCommand(id, deviceId, PNG, "[[1,2,3]]", 10, 10, points, 1, 500,
                false, "TOUCH", 1000L, null, null));
        jdbc.update("UPDATE counter_sessions SET status = 'COMPLETED', submitted_json = '{}', submitted_at = ?, signed_at = ?, collected_at = ? WHERE id = ?", now, now, now, id);
        return id;
    }

    private long slip(Long customerId, long total, Long continuationOf) {
        LocalDateTime now = LocalDateTime.now();
        long id = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, "
                        + " operator_name, total_net_weight, total_amount, tax_amount, slip_type, status, "
                        + " payment_method, created_at, continuation_of_slip_id) "
                        + "VALUES (?, ?, ?, '架空 続き太郎', '8888', '受付 花子', 10, ?, 0, "
                        + " 'PURCHASE','SAVED','CASH', ?, ?) RETURNING id",
                Long.class, nextSlipNo++, now, customerId, total, now, continuationOf);
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_name,unit,gross_weight,net_weight,amount) "
                + "VALUES (?,1,'架空 品目','kg',0,1,?)", id, total);
        return id;
    }

    private long intake(String ocrJson) {
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, "
                        + " image_bytes, source, ocr_status, ocr_json, created_at) "
                        + "VALUES ('8888','FRONT','image/jpeg',3,?,decode('000102','hex'),"
                        + " 'COUNTER','DONE', ?, ?) RETURNING id",
                Long.class, "sha" + System.nanoTime(), ocrJson, LocalDateTime.now());
    }

    private UUID device() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,?,'PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                id, "受付①", "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        return id;
    }

    private List<Integer> seqs(UUID session) {
        return jdbc.queryForList("SELECT seq FROM counter_session_slips WHERE session_id = ? ORDER BY seq",
                Integer.class, session);
    }
}
