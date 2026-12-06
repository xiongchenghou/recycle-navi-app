package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterCodeHasher;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterShiftService;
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
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 受付端末の恒久登録をやめ、その日の「回」で動かす（大王 2026-09-21 裁定・09-27 01:0x 草稿 G の 3 問）。
 *
 * <ul>
 *   <li>朝「営業開始」で 6 桁の今日のコード。打った iPad だけがその回で動く（名前は聞かない・「1 台目」「2 台目」）</li>
 *   <li>「営業終了」で回が閉じ、その回の iPad は止まる。忘れても 0 時に自動で閉じる（Q2）</li>
 *   <li>同じコードで何台でも入れる（Q3）</li>
 *   <li>「テスト開始」は押した人の回。その人の「iPad へ渡す」だけがテストの iPad へ届き、受付に印が付く</li>
 *   <li>今までの恒久登録の端末（回に属さない）は動かない</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("受付の回（今日のコード・テストの回）（実 DB）")
class CounterShiftIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("counter_shift_test").withUsername("test").withPassword("test");

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static JdbcTemplate jdbc;
    private CounterDeviceService devices;
    private CounterShiftService shifts;
    private CounterSessionService sessions;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM counter_signatures");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_device_audit");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM counter_shifts");
        CounterCodeHasher hasher = new CounterCodeHasher("test-pepper-0123456789abcdef");
        devices = new CounterDeviceService(jdbc, hasher);
        shifts = new CounterShiftService(jdbc, devices, new com.scrapmetalrecycling.service.RegisteredTerminalService(
                jdbc, hasher, java.util.List.of(new com.scrapmetalrecycling.service.OcrTerminalPurpose(jdbc, 40))));
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    @Test
    @DisplayName("🔴 営業開始で 6 桁のコード。もう一度押しても同じ回（コードを増やさない）")
    void openingGivesASixDigitCode() {
        var live = shifts.open("LIVE", 1L, "架空 太郎");
        assertThat(live.code()).matches("\\d{6}");
        assertThat(shifts.open("LIVE", 2L, "架空 次郎").id()).as("営業中は同じ回").isEqualTo(live.id());
    }

    @Test
    @DisplayName("🔴 2 人が同時に営業開始を押しても、両方とも同じ回を受け取る（片方が 500 にならない・A の査読 #361）")
    void simultaneousOpenReturnsTheSameShift() throws Exception {
        for (int round = 0; round < 8; round++) {
            jdbc.update("DELETE FROM counter_devices");
            jdbc.update("DELETE FROM counter_shifts");
            var start = new java.util.concurrent.CountDownLatch(1);
            var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
            var tx = new org.springframework.transaction.support.TransactionTemplate(
                    new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource()));
            java.util.concurrent.Callable<UUID> press = () -> {
                start.await();
                return tx.execute(st -> shifts.open("LIVE", 1L, "架空 太郎").id());
            };
            var a = pool.submit(press);
            var b = pool.submit(press);
            start.countDown();
            assertThat(a.get()).isEqualTo(b.get());
            pool.shutdown();
        }
    }

    @Test
    @DisplayName("🔴 コードを打った iPad だけが動く。名前は聞かず「1 台目」「2 台目」。同じコードで何台でも（Q3）")
    void joiningWithTheCodeMakesTheIpadWork() {
        var live = shifts.open("LIVE", 1L, "架空 太郎");
        var first = shifts.join(live.code()).orElseThrow();
        var second = shifts.join(live.code()).orElseThrow();
        assertThat(first.device().deviceName()).isEqualTo("1 台目");
        assertThat(second.device().deviceName()).isEqualTo("2 台目");
        assertThat(devices.verify(first.plainCode())).isPresent();
        assertThat(devices.verify(second.plainCode())).isPresent();
    }

    @Test
    @DisplayName("違うコードでは入れない")
    void wrongCodeIsRefused() {
        shifts.open("LIVE", 1L, "架空 太郎");
        assertThat(shifts.join("000000")).isEmpty();
        assertThat(shifts.join("abc")).isEmpty();
    }

    @Test
    @DisplayName("🔴 営業終了でその回の iPad は止まり、コードも使えなくなる")
    void closingStopsTheIpads() {
        var live = shifts.open("LIVE", 1L, "架空 太郎");
        var ipad = shifts.join(live.code()).orElseThrow();
        shifts.close(live.id(), "架空 太郎");
        assertThat(devices.verify(ipad.plainCode())).isEmpty();
        assertThat(shifts.join(live.code())).isEmpty();
    }

    @Test
    @DisplayName("🔴 0 時の自動終了で、営業もテストも閉じる（Q2）")
    void midnightClosesEveryOpenShift() {
        var live = shifts.open("LIVE", 1L, "架空 太郎");
        var test = shifts.open("TEST", 9L, "架空 大王");
        var a = shifts.join(live.code()).orElseThrow();
        var b = shifts.join(test.code()).orElseThrow();
        assertThat(shifts.closeAllOpen()).isEqualTo(2);
        assertThat(devices.verify(a.plainCode())).isEmpty();
        assertThat(devices.verify(b.plainCode())).isEmpty();
    }

    @Test
    @DisplayName("🔴 今までの恒久登録の端末（回に属さない）は動かない")
    void legacyDevicesNoLongerWork() {
        var legacy = devices.issue("受付①", "PRIMARY", "架空 管理者");
        assertThat(devices.verify(legacy.plainCode())).isEmpty();
    }

    @Test
    @DisplayName("🔴 テストの回は押した人だけ。その人の受付には印が付き、他の人はテストの iPad へ送れない")
    void testShiftBelongsToWhoOpenedIt() {
        var test = shifts.open("TEST", 9L, "架空 大王");
        var live = shifts.open("LIVE", 1L, "架空 太郎");
        assertThat(test.code()).isNotEqualTo(live.code());
        UUID testIpad = shifts.join(test.code()).orElseThrow().device().id();
        UUID liveIpad = shifts.join(live.code()).orElseThrow().device().id();
        seen(testIpad);
        seen(liveIpad);

        // ⚠️ 先に他人を試す —— 持ち主の受付が先に立つと、iPad が接客中という<b>別の理由</b>で断られて素通りする
        //    （変異で実際に踏んだ）。理由の文言まで見る
        assertThatThrownBy(() -> sessions.request(testIpad, 1L, "架空 太郎", "tab-2", "7777", null, null, null, null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("テスト用");
        UUID mine = sessions.request(testIpad, 9L, "架空 大王", "tab-1", "8888", null, null, null, null);
        assertThat(jdbc.queryForObject("SELECT test_mode FROM counter_sessions WHERE id = ?", Boolean.class, mine))
                .isTrue();

        UUID real = sessions.request(liveIpad, 1L, "架空 太郎", "tab-3", "6666", null, null, null, null);
        assertThat(jdbc.queryForObject("SELECT test_mode FROM counter_sessions WHERE id = ?", Boolean.class, real))
                .isFalse();
    }

    @Test
    @DisplayName("PC に見せる回: 営業の回と、自分が開いたテストの回だけ")
    void operatorSeesLiveAndOwnTest() {
        shifts.open("LIVE", 1L, "架空 太郎");
        shifts.open("TEST", 9L, "架空 大王");
        assertThat(shifts.openShiftsFor(9L)).extracting(CounterShiftService.Shift::mode)
                .containsExactlyInAnyOrder("LIVE", "TEST");
        assertThat(shifts.openShiftsFor(1L)).extracting(CounterShiftService.Shift::mode)
                .containsExactly("LIVE");
    }

    // ================================================================
    // テストの印が、その受付で作った物へ移る（草稿 G Q1 の前提）
    // ================================================================

    @Test
    @DisplayName("🔴 テストの回の受付に結んだ伝票と、受付の後で作った顧客に「テスト」の印が付く")
    void testSessionMarksItsSlipAndNewCustomer() {
        UUID session = collectedSession(true, LocalDateTime.now(JST).minusMinutes(5));
        long newCustomer = customer(LocalDateTime.now(JST));
        long slip = slip(newCustomer);
        sessions.attachSlip(session, slip);
        assertThat(isTest("slips", slip)).isTrue();
        assertThat(isTest("customers", newCustomer)).isTrue();
    }

    @Test
    @DisplayName("🔴 テストの回でも、前から居た顧客（受付より前に作られた）には印を付けない")
    void testSessionLeavesExistingCustomerAlone() {
        long existing = customer(LocalDateTime.now(JST).minusDays(30));
        UUID session = collectedSession(true, LocalDateTime.now(JST).minusMinutes(5));
        long slip = slip(existing);
        sessions.attachSlip(session, slip);
        assertThat(isTest("slips", slip)).isTrue();
        assertThat(isTest("customers", existing)).as("本物の客をテスト扱いにしない").isFalse();
    }

    @Test
    @DisplayName("営業の回の受付では、伝票にも顧客にも印を付けない")
    void liveSessionMarksNothing() {
        UUID session = collectedSession(false, LocalDateTime.now(JST).minusMinutes(5));
        long newCustomer = customer(LocalDateTime.now(JST));
        long slip = slip(newCustomer);
        sessions.attachSlip(session, slip);
        assertThat(isTest("slips", slip)).isFalse();
        assertThat(isTest("customers", newCustomer)).isFalse();
    }

    @Test
    @DisplayName("🔴 テストの回で iPad が預けた証明書の写しに印が付く（営業の回は付かない）")
    void testSessionMarksItsIdIntake() {
        UUID testSession = collectedSession(true, LocalDateTime.now(JST));
        long testIntake = intakeRow();
        sessions.markIntakeIfTest(testSession, testIntake);
        assertThat(isTest("customer_id_document_intake", testIntake)).isTrue();

        UUID liveSession = collectedSession(false, LocalDateTime.now(JST));
        long liveIntake = intakeRow();
        sessions.markIntakeIfTest(liveSession, liveIntake);
        assertThat(isTest("customer_id_document_intake", liveIntake)).isFalse();
    }

    @Test
    @DisplayName("🔴 印の付いた写しを顧客へ移すと、顧客側の写しにも印が移る（営業の写しは付かない）")
    void markTravelsWithTheDocument() {
        var intakeService = new com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService(jdbc,
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.CustomerIdDocumentAuditService.class),
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.IdDocumentOcrService.class));
        long testIntake = intakeRow();
        jdbc.update("UPDATE customer_id_document_intake SET is_test = TRUE WHERE id = ?", testIntake);
        long doc = intakeService.attach(customer(LocalDateTime.now(JST)), null, testIntake, null);
        assertThat(isTest("customer_id_documents", doc)).isTrue();

        long liveDoc = intakeService.attach(customer(LocalDateTime.now(JST)), null, intakeRow(), null);
        assertThat(isTest("customer_id_documents", liveDoc)).isFalse();
    }

    private UUID collectedSession(boolean testMode, LocalDateTime createdAt) {
        var shift = shifts.open(testMode ? "TEST" : "LIVE", 9L, "架空 大王");
        UUID device = shifts.join(shift.code()).orElseThrow().device().id();
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, plate_no, "
                        + "step, status, collected_at, created_at, updated_at, expires_at, shift_id, test_mode) "
                        + "VALUES (?, ?, 9, '架空 大王', '8888', 'DONE', 'IN_PROGRESS', ?, ?, ?, ?, ?, ?)",
                id, device, now, createdAt, now, now.plusMinutes(10), shift.id(), testMode);
        return id;
    }

    private long customer(LocalDateTime createdAt) {
        return jdbc.queryForObject("INSERT INTO customers (name, plate_no, customer_kind, created_at, updated_at) "
                + "VALUES ('架空 次郎', '8888', 'INDIVIDUAL', ?, ?) RETURNING id", Long.class, createdAt, createdAt);
    }

    private long slip(long customerId) {
        LocalDateTime now = LocalDateTime.now(JST);
        return jdbc.queryForObject("INSERT INTO slips (slip_no, slip_type, customer_id, transaction_date, "
                + "total_amount, status, created_at) "
                + "VALUES (nextval('slips_id_seq')::int + 900000, 'PURCHASE', ?, ?, 1000, 'ACTIVE', ?) RETURNING id",
                Long.class, customerId, now, now);
    }

    private long intakeRow() {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake "
                + "(plate_no, side, mime, byte_size, sha256, image_bytes, source, ocr_status, created_at) "
                + "VALUES ('8888', 'FRONT', 'image/jpeg', 3, ?, ?, 'COUNTER', 'PENDING', ?) RETURNING id",
                Long.class, "sha-" + UUID.randomUUID(), new byte[]{1, 2, 3}, LocalDateTime.now(JST));
    }

    private boolean isTest(String table, long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT is_test FROM " + table + " WHERE id = ?",
                Boolean.class, id));
    }

    private void seen(UUID deviceId) {
        jdbc.update("UPDATE counter_devices SET last_seen_at = ? WHERE id = ?", LocalDateTime.now(JST), deviceId);
    }
}
