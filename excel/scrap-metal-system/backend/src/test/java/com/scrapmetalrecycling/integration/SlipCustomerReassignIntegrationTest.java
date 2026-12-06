package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.exception.SlipConflictException;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipAuditLogMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.IdDocumentOcrService;
import com.scrapmetalrecycling.service.SlipAuditService;
import com.scrapmetalrecycling.service.SlipCustomerReassignService;
import com.scrapmetalrecycling.service.SlipCustomerReassignTestWiring;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import com.scrapmetalrecycling.service.SlipPrintService;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 伝票の「お客様を付け替える」（大王 2026-10-15 草稿 v2・総司令の指示「測試要釘住三点：原档不删、留履歴、出納帳金額不変」）を
 * <b>実 DB で</b>通す。列名・トリガー（V119 の台帳履歴）・顧客統計の SQL は文字列の護りでは分からない。
 *
 * <p>⚠️ 元の客と先の客は<b>名前も車号も違う値</b>にしてある。同じにすると「動いた」の断言が反証できない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("お客様を付け替える: 原档を消さない・履歴を残す・出納帳の金額を動かさない")
class SlipCustomerReassignIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("reassign_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private JdbcTemplate jdbc;
    private SlipCustomerReassignService service;
    private SlipPrintService print;

    private long wrongCustomer;   // 打ち間違いで付いた客（開単で「a」と入れた）
    private long realCustomer;    // 本当のお客様（車号 5000 の档案）

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("reassign-test", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(SlipMapper.class);
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(SlipAuditLogMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void setUp() throws Exception {
        session = factory.openSession(false);
        SingleConnectionDataSource shared = new SingleConnectionDataSource(session.getConnection(), true);
        jdbc = new JdbcTemplate(shared);
        ObjectMapper json = new ObjectMapper().registerModule(new JavaTimeModule());
        service = new SlipCustomerReassignService(jdbc, session.getMapper(SlipMapper.class),
                session.getMapper(CustomerMapper.class), new SlipLegalLedgerService(jdbc),
                new SlipAuditService(session.getMapper(SlipAuditLogMapper.class), json,
                        new DataSourceTransactionManager(shared)), json);
        print = Mockito.mock(SlipPrintService.class);
        SlipCustomerReassignTestWiring.wire(service, new CustomerIdDocumentIntakeService(jdbc,
                Mockito.mock(CustomerIdDocumentAuditService.class), Mockito.mock(IdDocumentOcrService.class)), print);

        LocalDateTime now = LocalDateTime.now();
        wrongCustomer = jdbc.queryForObject("INSERT INTO customers (name, total_transactions, total_amount, created_at, updated_at) "
                + "VALUES ('付替試験 a', 1, 12345, ?, ?) RETURNING id", Long.class, now, now);
        realCustomer = jdbc.queryForObject("INSERT INTO customers (name, plate_no, plate_region, total_transactions, total_amount, "
                + "created_at, updated_at) VALUES ('付替試験 山田', '5000', '架空', 3, 90000, ?, ?) RETURNING id", Long.class, now, now);
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    private long slip(long customerId, String name, String plate, String type, String status, String method) {
        return jdbc.queryForObject("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, "
                        + "operator_name, total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, version) "
                        + "VALUES (nextval('slip_no_seq'), ?, ?, ?, ?, '架空 操作員', 10, 12345, 1122, ?, ?, ?, 0) RETURNING id",
                Long.class, LocalDateTime.now(), customerId, name, plate, type, status, method);
    }

    private void cashLedger(long slipId) {
        jdbc.update("INSERT INTO cash_ledger_entries (entry_date, slip_id, slip_no, customer_name, plate_no, amount, operator_name) "
                + "SELECT CURRENT_DATE, id, slip_no, customer_name, plate_no, total_amount, '架空 操作員' FROM slips WHERE id = ?", slipId);
    }

    private CurrentActor operator() {
        return new CurrentActor(7L, "op07", "架空 操作員", "OPERATOR", Set.of());
    }

    private Map<String, Object> row(String sql, Object... args) {
        return jdbc.queryForMap(sql, args);
    }

    @Test
    @DisplayName("🔴 三点: 元の客は残る・伝票と台帳に履歴が残る・出納帳の金額は 1 円も動かない")
    void reassignKeepsOriginalRecordLeavesTrailAndKeepsCashAmount() {
        long slipId = slip(wrongCustomer, "付替試験 a", "6000", "PURCHASE", "LEDGER_CONFIRMED", "CASH");
        cashLedger(slipId);
        new SlipLegalLedgerService(jdbc).upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        int trailBefore = jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger_changes", Integer.class);

        var result = service.reassign(slipId, realCustomer, 0, operator());

        // ① 原档不删
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers WHERE id = ?", Integer.class, wrongCustomer)).isEqualTo(1);
        // 伝票は先の客へ・車号は先の档案に揃う・金額と状態はそのまま
        Map<String, Object> s = row("SELECT customer_id, customer_name, plate_no, total_amount, status, version FROM slips WHERE id = ?", slipId);
        assertThat(((Number) s.get("customer_id")).longValue()).isEqualTo(realCustomer);
        assertThat(s.get("customer_name")).isEqualTo("付替試験 山田");
        assertThat(s.get("plate_no")).isEqualTo("5000");
        assertThat((BigDecimal) s.get("total_amount")).isEqualByComparingTo("12345");
        assertThat(s.get("status")).isEqualTo("LEDGER_CONFIRMED");
        assertThat(s.get("version")).isEqualTo(1);
        // ② 留履歴: 伝票の監査（前の客が控えに残る）＋法定台帳の追記（誰が）
        Map<String, Object> audit = row("SELECT operator_name, old_data, new_data FROM slip_audit_log WHERE slip_id = ? AND action = 'REASSIGN_CUSTOMER'", slipId);
        assertThat(audit.get("operator_name")).isEqualTo("架空 操作員");
        assertThat((String) audit.get("old_data")).contains("\"customerId\":" + wrongCustomer).contains("付替試験 a");
        assertThat((String) audit.get("new_data")).contains("\"customerId\":" + realCustomer);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger_changes", Integer.class)).isEqualTo(trailBefore + 1);
        Map<String, Object> trail = row("SELECT changed_by, changes::text AS changes FROM slip_legal_ledger_changes ORDER BY id DESC LIMIT 1");
        assertThat(trail.get("changed_by")).isEqualTo("架空 操作員");
        assertThat((String) trail.get("changes")).contains("付替試験 a").contains("付替試験 山田");
        assertThat(((Number) row("SELECT customer_id FROM slip_legal_ledger WHERE slip_id = ?", slipId).get("customer_id")).longValue())
                .isEqualTo(realCustomer);
        // ③ 出納帳の金額不変（名前と車号だけ）
        Map<String, Object> cash = row("SELECT amount, customer_name, plate_no FROM cash_ledger_entries WHERE slip_id = ?", slipId);
        assertThat((BigDecimal) cash.get("amount")).isEqualByComparingTo("12345");
        assertThat(cash.get("customer_name")).isEqualTo("付替試験 山田");
        assertThat(cash.get("plate_no")).isEqualTo("5000");
        // 顧客統計は元から引いて先へ足す
        assertThat((BigDecimal) row("SELECT total_amount FROM customers WHERE id = ?", wrongCustomer).get("total_amount")).isEqualByComparingTo("0");
        assertThat((BigDecimal) row("SELECT total_amount FROM customers WHERE id = ?", realCustomer).get("total_amount")).isEqualByComparingTo("102345");
        assertThat(result.fromCustomerId()).isEqualTo(wrongCustomer);
        Mockito.verify(print).snapshotAfterCustomerReassign(slipId, "架空 操作員");
    }

    @Test
    @DisplayName("区分の控えは先の客で取り直す —— 種別が空の法人へ付け替えたら個人の控えを残さない")
    void categoryIsRecomputedFromTarget() {
        long corp = jdbc.queryForObject("INSERT INTO customers (name, created_at, updated_at) VALUES ('株式会社付替試験', now(), now()) RETURNING id", Long.class);
        long slipId = slip(wrongCustomer, "付替試験 a", "6000", "PURCHASE", "PRINTED", "CASH");
        jdbc.update("UPDATE slips SET customer_category = 'INDIVIDUAL' WHERE id = ?", slipId);

        service.reassign(slipId, corp, null, operator());

        assertThat(row("SELECT customer_category FROM slips WHERE id = ?", slipId).get("customer_category")).isEqualTo("CORPORATE");
    }

    @Test
    @DisplayName("先の档案に車号が無ければ伝票の車号のまま・档案へ打ち間違いの車号を書かない")
    void targetWithoutPlateKeepsSlipPlateAndDoesNotWriteIt() {
        long noPlate = jdbc.queryForObject("INSERT INTO customers (name, created_at, updated_at) VALUES ('付替試験 車なし', now(), now()) RETURNING id", Long.class);
        long slipId = slip(wrongCustomer, "付替試験 a", "6000", "PURCHASE", "PRINTED", "CASH");

        service.reassign(slipId, noPlate, null, operator());

        assertThat(row("SELECT plate_no FROM slips WHERE id = ?", slipId).get("plate_no")).isEqualTo("6000");
        assertThat(row("SELECT plate_no FROM customers WHERE id = ?", noPlate).get("plate_no")).isNull();
    }

    @Test
    @DisplayName("後払いの買掛金は客だけ移る（金額・支払済み額はそのまま）")
    void payableMovesCustomerOnly() {
        long slipId = slip(wrongCustomer, "付替試験 a", "6000", "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY");
        jdbc.update("INSERT INTO purchase_payables (slip_id, customer_id, customer_name, due_date, amount, paid_amount, status) "
                + "VALUES (?, ?, '付替試験 a', CURRENT_DATE, 12345, 0, 'UNPAID')", slipId, wrongCustomer);

        service.reassign(slipId, realCustomer, 0, operator());

        Map<String, Object> p = row("SELECT customer_id, customer_name, amount, paid_amount FROM purchase_payables WHERE slip_id = ?", slipId);
        assertThat(((Number) p.get("customer_id")).longValue()).isEqualTo(realCustomer);
        assertThat(p.get("customer_name")).isEqualTo("付替試験 山田");
        assertThat((BigDecimal) p.get("amount")).isEqualByComparingTo("12345");
        assertThat((BigDecimal) p.get("paid_amount")).isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("今回の受付: 受付・署名は先の客へ・まだ誰にも付いていない証明書だけ先へ付ける")
    void counterSessionAndUnattachedDocumentFollow() {
        long slipId = slip(wrongCustomer, "付替試験 a", "6000", "PURCHASE", "PRINTED", "CASH");
        long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, "
                + "image_bytes, source, ocr_status, ocr_json, created_at) VALUES ('6000','FRONT','image/jpeg',3,?,decode('000102','hex'),"
                + "'COUNTER','DONE','{\"name\":\"付替試験　山田\"}', now()) RETURNING id", Long.class, "sha" + System.nanoTime());
        UUID sessionId = counterSession(slipId, intake);
        jdbc.update("INSERT INTO counter_signatures (id, session_id, slip_id, customer_id, stroke_json, image_png, image_width, "
                + "image_height, point_count, stroke_count, duration_ms, has_pressure, input_kind, captured_at, created_at) "
                + "VALUES (?, ?, ?, ?, '[]', ?, 300, 100, 5, 1, 900, TRUE, 'PEN', now(), now())",
                UUID.randomUUID(), sessionId, slipId, wrongCustomer, new byte[]{1});

        var context = service.context(slipId);
        assertThat(context.visitorName()).isEqualTo("付替試験　山田");
        assertThat(context.sameNameCandidates()).extracting(SlipCustomerReassignService.Candidate::id).containsExactly(realCustomer);
        assertThat(context.blockedReason()).isNull();

        var result = service.reassign(slipId, realCustomer, 0, operator());

        assertThat(result.documentAttached()).isTrue();
        assertThat(((Number) row("SELECT attached_customer_id FROM customer_id_document_intake WHERE id = ?", intake)
                .get("attached_customer_id")).longValue()).isEqualTo(realCustomer);
        assertThat(((Number) row("SELECT customer_id FROM counter_sessions WHERE id = ?", sessionId).get("customer_id")).longValue())
                .isEqualTo(realCustomer);
        assertThat(((Number) row("SELECT customer_id FROM counter_signatures WHERE session_id = ?", sessionId).get("customer_id")).longValue())
                .isEqualTo(realCustomer);
    }

    @Test
    @DisplayName("🔴 止める: 販売・拆単の束・支払いの消込あり・同じ客・版数違い —— どれも 1 行も書かない")
    void blockedCasesWriteNothing() {
        long sale = slip(wrongCustomer, "付替試験 a", "6000", "SALE", "PRINTED", "CASH");
        assertThatThrownBy(() -> service.reassign(sale, realCustomer, 0, operator()))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("販売伝票");

        long split = slip(wrongCustomer, "付替試験 a", "6000", "PURCHASE", "PRINTED", "CASH");
        jdbc.update("UPDATE slips SET split_group_key = gen_random_uuid() WHERE id = ?", split);
        assertThatThrownBy(() -> service.reassign(split, realCustomer, 0, operator()))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("分けた伝票");

        long paid = slip(wrongCustomer, "付替試験 a", "6000", "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY");
        long payable = jdbc.queryForObject("INSERT INTO purchase_payables (slip_id, customer_id, customer_name, due_date, amount, paid_amount, status) "
                + "VALUES (?, ?, '付替試験 a', CURRENT_DATE, 12345, 1000, 'PARTIAL') RETURNING id", Long.class, paid, wrongCustomer);
        long payment = jdbc.queryForObject("INSERT INTO purchase_payments (customer_id, customer_name, payment_date, method, amount, "
                + "operator_name, status, created_at) VALUES (?, '付替試験 a', CURRENT_DATE, 'CASH', 1000, '架空', 'ACTIVE', now()) RETURNING id",
                Long.class, wrongCustomer);
        jdbc.update("INSERT INTO purchase_payment_allocations (payment_id, payable_id, amount) VALUES (?, ?, 1000)", payment, payable);
        assertThatThrownBy(() -> service.reassign(paid, realCustomer, 0, operator()))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("消込");

        long plain = slip(wrongCustomer, "付替試験 a", "6000", "PURCHASE", "PRINTED", "CASH");
        assertThatThrownBy(() -> service.reassign(plain, wrongCustomer, 0, operator()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.reassign(plain, realCustomer, 5, operator()))
                .isInstanceOf(SlipConflictException.class);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, realCustomer)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE action = 'REASSIGN_CUSTOMER'", Integer.class)).isZero();
    }

    private UUID counterSession(long slipId, long intakeId) {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by) "
                        + "VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64), deviceId.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id, customer_id, step, status, "
                        + "submitted_json, submitted_at, signed_at, collected_at, intake_id, created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, ?, 'DONE', 'COMPLETED', '{\"declared\":{}}', ?, ?, ?, ?, ?, ?, ?)",
                sessionId, deviceId, slipId, wrongCustomer, now, now, now, intakeId, now, now, now.plusHours(1));
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) VALUES (?, ?, 1, ?)", sessionId, slipId, now);
        return sessionId;
    }
}
