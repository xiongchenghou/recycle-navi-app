package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.util.CorporateContactDecision.Action;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 法人の取引で「今日は誰が来たか」が<b>本当に名簿へ入るか</b>を実 DB で見る（便5）。
 *
 * <h2>なぜ実 DB でなければ意味が無いか</h2>
 *
 * <h2>⚠️ ここで守れていない物 —— 先に書いておく</h2>
 *
 * <p>このテストは {@code new CounterSessionService(...)} と {@code new CorporateContactRecorder(...)}
 * を<b>手で組み立てている</b>ので、<b>Spring の代理が挟まらず {@code @Transactional} が効かない</b>。
 * 実測（2026-09-20）: {@code REQUIRES_NEW} を {@code REQUIRED} へ戻す変異を入れても
 * <b>7 例すべて緑のまま</b>だった。つまり伝播の正しさはここでは守れていない。</p>
 *
 * <p>本番（Spring が組み立てる側）では話が違う: {@code REQUIRED} だと recorder の例外が
 * 呼び出し元と同じトランザクションを rollback-only にし、catch しても
 * 外側の commit で {@code UnexpectedRollbackException} が飛んで<b>伝票の結び付けごと巻き戻る</b>。
 * だから注釈は {@code REQUIRES_NEW} でなければならない —— それを釘で留めるのは
 * {@code CorporateContactTransactionGuardTest}（字面のガード）で、
 * <b>字面しか見ていないことを承知のうえ</b>で置いてある。</p>
 *
 * <p>この機能で落ちていたのは判断でもSQLでもなく<b>「隣へ渡す 1 ホップ」</b>だった。
 * 純関数のテストは全部緑、表も画面も在る、それでも本番の名簿は 0 行 ——
 * 呼ぶ人が居ないだけで、例外もテスト失敗も出ない。
 * だから「実際に attachSlip を通したら行が増えるか」を数えるしかない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("便5: 法人の担当者が名簿へ残る（実 DB）")
class CorporateContactRecordedIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("corp_contact_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource ds = new SimpleDriverDataSource(
                new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        jdbc.update("DELETE FROM customer_contacts");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM slips");
        jdbc.update("DELETE FROM customers");
        jdbc.update("DELETE FROM counter_devices");
        // 受付は端末にぶら下がる（FK）。既存の集成テストと同じ作法で 1 台だけ作る
        deviceId = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
    }

    private UUID deviceId;

    @Test
    @DisplayName("🔴 法人の運転手が名簿へ入る —— 0 行から 1 行になる")
    void 法人の担当者が残る() {
        long customer = corporateCustomer("高橋金属株式会社");
        idDocument(customer, "張 三", LocalDate.of(1985, 4, 12));
        UUID session = collectedSession(customer);
        long slip = slip(customer);

        assertThat(contactCount()).as("最初は 0 行（本番と同じ状態）").isZero();

        sessions.attachSlip(session, slip);

        assertThat(contactCount()).as("1 行になる").isEqualTo(1);
        var row = jdbc.queryForMap("SELECT name, birth_date, is_primary FROM customer_contacts");
        assertThat(row.get("name")).isEqualTo("張 三");
        assertThat(row.get("birth_date")).hasToString("1985-04-12");
        assertThat(row.get("is_primary")).as("主担当にはしない（複数の運転手が居る）").isEqualTo(false);
    }

    @Test
    @DisplayName("同じ運転手が 2 回来ても増えない（毎回来るので、増え続けたら名簿が使い物にならない）")
    void 同じ人は二重に入らない() {
        long customer = corporateCustomer("高橋金属株式会社");
        idDocument(customer, "張 三", LocalDate.of(1985, 4, 12));

        sessions.attachSlip(collectedSession(customer), slip(customer));
        sessions.attachSlip(collectedSession(customer), slip(customer));

        assertThat(contactCount()).isEqualTo(1);
    }

    @Test
    @DisplayName("2 人目の運転手は別の行になる（1 社に複数）")
    void 別の運転手は別の行() {
        long customer = corporateCustomer("高橋金属株式会社");
        idDocument(customer, "張 三", LocalDate.of(1985, 4, 12));
        sessions.attachSlip(collectedSession(customer), slip(customer));

        jdbc.update("DELETE FROM customer_id_documents");
        idDocument(customer, "李 四", LocalDate.of(1990, 1, 1));
        sessions.attachSlip(collectedSession(customer), slip(customer));

        assertThat(contactCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("🔴 個人客では名簿に入らない —— 証明書は本人の物で、担当者ではない")
    void 個人客は入らない() {
        long customer = individualCustomer("駒場 誠");
        idDocument(customer, "駒場 誠", LocalDate.of(1970, 2, 2));

        sessions.attachSlip(collectedSession(customer), slip(customer));

        assertThat(contactCount()).isZero();
    }

    @Test
    @DisplayName("証明書から名前が読めていなければ入らない（名無しの担当者を作らない）")
    void 氏名が無ければ入らない() {
        long customer = corporateCustomer("高橋金属株式会社");
        idDocument(customer, null, null);

        sessions.attachSlip(collectedSession(customer), slip(customer));

        assertThat(contactCount()).isZero();
    }

    @Test
    @DisplayName("⚠️ 名簿への記録が失敗しても伝票は通る（合規の記録が商売を止めない）")
    void 記録が失敗しても伝票は止まらない() {
        long customer = corporateCustomer("高橋金属株式会社");
        idDocument(customer, "張 三", LocalDate.of(1985, 4, 12));
        UUID session = collectedSession(customer);
        long slip = slip(customer);
        // 名簿の表を一時的に退避する（無い表への INSERT は必ず落ちる）
        jdbc.update("ALTER TABLE customer_contacts RENAME TO customer_contacts_hidden");
        try {
            sessions.attachSlip(session, slip);   // 例外が漏れないこと
            Long attached = jdbc.queryForObject(
                    "SELECT slip_id FROM counter_sessions WHERE id = ?", Long.class, session);
            assertThat(attached).as("伝票は結び付いている").isEqualTo(slip);
        } finally {
            jdbc.update("ALTER TABLE customer_contacts_hidden RENAME TO customer_contacts");
        }
    }

    @Test
    @DisplayName("判断そのものも返る —— PC に「なぜそう決めたか」を出すため")
    void 判断が返る() {
        long customer = corporateCustomer("高橋金属株式会社");
        idDocument(customer, "張 三", LocalDate.of(1985, 4, 12));
        var d = new CorporateContactRecorder(jdbc).recordIfCorporate(collectedSession(customer));
        assertThat(d.action()).isEqualTo(Action.CREATE);
        assertThat(d.reason()).isNotBlank();
    }

    /* ───────── 下ごしらえ ───────── */

    private int contactCount() {
        Long n = jdbc.queryForObject("SELECT COUNT(*) FROM customer_contacts", Long.class);
        return n == null ? 0 : n.intValue();
    }

    private long corporateCustomer(String name) {
        return insertCustomer(name, "CORPORATE");
    }

    private long individualCustomer(String name) {
        return insertCustomer(name, "INDIVIDUAL");
    }

    private long insertCustomer(String name, String kind) {
        LocalDateTime now = LocalDateTime.now();
        return jdbc.queryForObject("""
                INSERT INTO customers (name, plate_no, customer_kind, created_at, updated_at)
                VALUES (?, '8888', ?, ?, ?) RETURNING id
                """, Long.class, name, kind, now, now);
    }

    private void idDocument(long customerId, String idName, LocalDate birth) {
        jdbc.update("""
                INSERT INTO customer_id_documents
                  (customer_id, side, doc_type, mime, byte_size, sha256, image_bytes,
                   source, id_name, id_birth_date, created_at)
                VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/jpeg', 3, ?, ?, 'UPLOAD', ?, ?, ?)
                """, customerId, "sha-" + customerId + "-" + idName, new byte[]{1, 2, 3},
                idName, birth, LocalDateTime.now());
    }

    private UUID collectedSession(long customerId) {
        // 🔴 1 台の端末に生きた受付は 1 つだけ（uk_counter_session_live_per_device）。
        //    2 人目・2 回目の場面では、前の接客を終わらせてから次を立てる ―― 現場と同じ順序。
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE device_id = ? AND status = 'IN_PROGRESS'",
                deviceId);
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, customer_id,
                   step, status, collected_at, created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', '8888', ?, 'DONE', 'IN_PROGRESS', ?, ?, ?, ?)
                """, id, deviceId, customerId, now, now, now, now.plusMinutes(10));
        return id;
    }

    private long slip(long customerId) {
        LocalDateTime now = LocalDateTime.now();
        return jdbc.queryForObject("""
                INSERT INTO slips (slip_no, slip_type, customer_id, transaction_date,
                                   total_amount, status, created_at)
                VALUES (nextval('slips_id_seq')::int + 900000, 'PURCHASE', ?, ?, 1000, 'ACTIVE', ?)
                RETURNING id
                """, Long.class, customerId, now, now);
    }
}
