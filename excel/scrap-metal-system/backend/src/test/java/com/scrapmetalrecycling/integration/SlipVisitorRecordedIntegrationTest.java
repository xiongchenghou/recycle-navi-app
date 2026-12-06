package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterSignatureService.SaveCommand;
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
 * 🔴 <b>伝票に「本次来た人」を残す</b>（多人多車 PR1・V160）。名義（customer_id）とは別の列。
 * 個人は証件で一意に確かめた人だけ、法人は確かめた司机の担当者 ID、SEPARATE_VISITOR・証件なしは NULL のまま。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("伝票の来店者列: 証明書で確かめた人だけ書く・司机は担当者・別の方来店と不明は NULL（実 DB）")
class SlipVisitorRecordedIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("visitor_test").withUsername("test").withPassword("test");

    private static final String PNG = Base64.getEncoder().encodeToString(new byte[]{
            (byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 'I', 'H', 'D', 'R',
            0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, (byte) 0xC4, (byte) 0x89});

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private CounterSignatureService signatures;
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
    }

    @Test
    @DisplayName("個人: 証明書で一意に確かめた人（ONE）は visitor_customer_id に入る")
    void verifiedIndividualIsRecorded() {
        UUID s = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET identity_resolution = ?::jsonb WHERE id = ?",
                "{\"outcome\":\"ONE\",\"customerId\":" + customer + "}", s);
        long slip = slip(customer, 1000, null);
        attach(s, slip);
        assertThat(visitor(slip)).containsExactly(customer, null);
    }

    @Test
    @DisplayName("個人: 手選びだけ・証明書なし（ONE でない）は書かない —— 推測で人を確定しない")
    void unverifiedIndividualIsNotRecorded() {
        UUID s = signedAndCollected(3);
        long slip = slip(customer, 1000, null);
        attach(s, slip);
        assertThat(visitor(slip)).containsExactly(null, null);
    }

    @Test
    @DisplayName("🔴 別の方が来店（SEPARATE_VISITOR・10-03）は A の車に数えない = 両方 NULL")
    void separateVisitorIsNotRecorded() throws Exception {
        UUID s = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET identity_resolution = ?::jsonb WHERE id = ?",
                "{\"outcome\":\"ONE\",\"customerId\":" + customer + "}", s);
        jdbc.update("UPDATE counter_sessions SET display_json = ?::jsonb WHERE id = ?",
                "{\"currentTransactionVisitor\":{\"name\":\"架空 佐藤\"}}", s);
        long slip = slip(customer, 1000, null);
        var m = CounterSessionService.class.getDeclaredMethod("recordSlipVisitor", UUID.class, Long.class);
        m.setAccessible(true);
        m.invoke(sessions, s, slip);
        assertThat(visitor(slip)).containsExactly(null, null);
    }

    @Test
    @DisplayName("法人: 確かめた司机は visitor_contact_id（担当者）に入る・個人档案列は NULL")
    void corporateDriverIsRecordedAsContact() {
        long company = jdbc.queryForObject(
                "INSERT INTO customers(name, customer_kind) VALUES ('架空商事株式会社','CORPORATE') RETURNING id", Long.class);
        long contact = jdbc.queryForObject(
                "INSERT INTO customer_contacts(customer_id, name, is_primary, created_at, updated_at) "
                        + "VALUES (?, '架空 運転手', false, now(), now()) RETURNING id", Long.class, company);
        UUID s = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET submitted_json = ?::jsonb WHERE id = ?",
                "{\"declared\":{\"party\":\"CORPORATE\",\"contact\":{\"id\":" + contact + ",\"name\":\"架空 運転手\"}}}", s);
        long slip = slip(company, 1000, null);
        attach(s, slip);
        assertThat(visitor(slip)).containsExactly(null, contact);
    }

    @Test
    @DisplayName("🔴 受付の途中で司機が合併された: 受付に残った吸収側の id ではなく、残した方へ書く（裁定 168〔仮番〕）")
    void mergedDriverIsRecordedAsKeeper() {
        long company = jdbc.queryForObject(
                "INSERT INTO customers(name, customer_kind) VALUES ('架空商事株式会社','CORPORATE') RETURNING id", Long.class);
        long keeper = jdbc.queryForObject(
                "INSERT INTO customer_contacts(customer_id, name, is_primary, created_at, updated_at) "
                        + "VALUES (?, '架空 運転手', false, now(), now()) RETURNING id", Long.class, company);
        long absorbed = jdbc.queryForObject(
                "INSERT INTO customer_contacts(customer_id, name, is_primary, created_at, updated_at, "
                        + "merged_into_contact_id, merged_at) VALUES (?, '架空 運転手', false, now(), now(), ?, now()) RETURNING id",
                Long.class, company, keeper);
        UUID s = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET submitted_json = ?::jsonb, display_json = ?::jsonb WHERE id = ?",
                "{\"declared\":{\"party\":\"CORPORATE\",\"contact\":{\"id\":" + absorbed + ",\"name\":\"架空 運転手\"}}}",
                "{\"contact\":{\"id\":" + absorbed + "}}", s);
        long slip = slip(company, 1000, null);
        attach(s, slip);
        assertThat(visitor(slip)).containsExactly(null, keeper);
        assertThat(sessions.resolveHandoverContact(s, null)).as("写しの引き渡しも残した方へ").isEqualTo(keeper);
    }

    @Test
    @DisplayName("法人: 司机をスキャンしていない（担当者が決まらない）単は両方 NULL・止めない")
    void corporateWithoutDriverStaysNull() {
        long company = jdbc.queryForObject(
                "INSERT INTO customers(name, customer_kind) VALUES ('架空商事株式会社','CORPORATE') RETURNING id", Long.class);
        UUID s = signedAndCollected(3);
        long slip = slip(company, 1000, null);
        attach(s, slip);
        assertThat(visitor(slip)).containsExactly(null, null);
    }

    @Test
    @DisplayName("🔴 法人: 担当者が食い違う（申告と画面で別の司机）単は例外を握って両方 NULL・伝票は結ばれる（止めない）")
    void corporateContactMismatchIsSwallowed() {
        long company = jdbc.queryForObject(
                "INSERT INTO customers(name, customer_kind) VALUES ('架空商事株式会社','CORPORATE') RETURNING id", Long.class);
        long contactA = jdbc.queryForObject(
                "INSERT INTO customer_contacts(customer_id, name, is_primary, created_at, updated_at) "
                        + "VALUES (?, '架空 運転手', false, now(), now()) RETURNING id", Long.class, company);
        long contactB = jdbc.queryForObject(
                "INSERT INTO customer_contacts(customer_id, name, is_primary, created_at, updated_at) "
                        + "VALUES (?, '架空 別運転手', false, now(), now()) RETURNING id", Long.class, company);
        UUID s = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET submitted_json = ?::jsonb, display_json = ?::jsonb WHERE id = ?",
                "{\"declared\":{\"party\":\"CORPORATE\",\"contact\":{\"id\":" + contactA + ",\"name\":\"架空 運転手\"}}}",
                "{\"contact\":{\"id\":" + contactB + "}}", s);
        // 前提: この受付は本当に担当者を決められない（resolveHandoverContact が投げる）
        assertThatThrownBy(() -> sessions.resolveHandoverContact(s, null)).isInstanceOf(IllegalStateException.class);
        long slip = slip(company, 1000, null);
        attach(s, slip);
        assertThat(visitor(slip)).containsExactly(null, null);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE session_id = ? AND slip_id = ?",
                Integer.class, s, slip)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 販売の受付は来店者を書かない（証明書で確かめた人が居ても両方 NULL）")
    void saleSessionDoesNotRecordVisitor() {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE device_id=? AND status IN ('PENDING','IN_PROGRESS')",
                deviceId);
        UUID s = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, step, status,
                   created_at, updated_at, expires_at, display_json, identity_resolution)
                VALUES (?, ?, 1, '架空 操作員', '8888', 'DETAILS', 'IN_PROGRESS', ?, ?, ?, '{"mode":"SALE"}'::jsonb, ?::jsonb)
                """, s, deviceId, now, now, now.plusMinutes(10),
                "{\"outcome\":\"ONE\",\"customerId\":" + customer + "}");
        long slip = slip(customer, 1000, null, "SALE");
        new org.springframework.transaction.support.TransactionTemplate(
                new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource()))
                .executeWithoutResult(status -> sessions.attachSlip(s, slip));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE session_id = ? AND slip_id = ?",
                Integer.class, s, slip)).isEqualTo(1);
        assertThat(visitor(slip)).containsExactly(null, null);
    }

    @Test
    @DisplayName("🔴 後勝ち: A の受付で書いた来店者は、別の方が来店した受付へ結び直すと消える")
    void reattachToSeparateVisitorClearsPrevious() throws Exception {
        UUID first = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET identity_resolution = ?::jsonb WHERE id = ?",
                "{\"outcome\":\"ONE\",\"customerId\":" + customer + "}", first);
        long slip = slip(customer, 1000, null);
        attach(first, slip);
        assertThat(visitor(slip)).containsExactly(customer, null);

        UUID second = signedAndCollected(3);
        jdbc.update("UPDATE counter_sessions SET identity_resolution = ?::jsonb, display_json = ?::jsonb WHERE id = ?",
                "{\"outcome\":\"ONE\",\"customerId\":" + customer + "}",
                "{\"currentTransactionVisitor\":{\"name\":\"架空 佐藤\"}}", second);
        var m = CounterSessionService.class.getDeclaredMethod("recordSlipVisitor", UUID.class, Long.class);
        m.setAccessible(true);
        m.invoke(sessions, second, slip);
        assertThat(visitor(slip)).containsExactly(null, null);
    }

    @Test
    @DisplayName("DB の CHECK: 個人と司机の両方は入れられない")
    void bothColumnsAreRejected() {
        long slip = slip(customer, 1000, null);
        assertThatThrownBy(() -> jdbc.update(
                "UPDATE slips SET visitor_customer_id = 1, visitor_contact_id = 1 WHERE id = ?", slip))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    private java.util.List<Long> visitor(long slipId) {
        return jdbc.query("SELECT visitor_customer_id, visitor_contact_id FROM slips WHERE id = ?",
                (rs, n) -> java.util.Arrays.asList((Long) rs.getObject(1), (Long) rs.getObject(2)), slipId).getFirst();
    }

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
        return slip(customerId, total, continuationOf, "PURCHASE");
    }

    private long slip(Long customerId, long total, Long continuationOf, String type) {
        LocalDateTime now = LocalDateTime.now();
        long id = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, "
                        + " operator_name, total_net_weight, total_amount, tax_amount, slip_type, status, "
                        + " payment_method, created_at, continuation_of_slip_id) "
                        + "VALUES (?, ?, ?, '架空 続き太郎', '8888', '受付 花子', 10, ?, 0, "
                        + " ?,'SAVED','CASH', ?, ?) RETURNING id",
                Long.class, nextSlipNo++, now, customerId, total, type, now, continuationOf);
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
}
