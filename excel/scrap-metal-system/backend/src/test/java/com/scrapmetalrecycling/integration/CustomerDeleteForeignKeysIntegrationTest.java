package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.util.CustomerDeletionAudit;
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
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * 顧客の物理削除を<b>実 DB の外部キー</b>で通す（2026-10-22 04:50 本番 customerId=37438 が 500）。
 *
 * <p>本番の原因は {@code customer_identity_exclusions_excluded_customer_id_fkey}（V144・ON DELETE なし）。
 * 単体テストは jdbcTemplate を mock するので外部キーには届かない —— だから実 DB で消してみる。</p>
 *
 * <p>🔴 最初のテストは<b>今後足される表</b>のための網: {@code customers} を ON DELETE なし（NO ACTION / RESTRICT）で
 * 参照する列を全部数え、{@code delete()} が扱っている列の一覧と突き合わせる。新しい表がここに載らないまま
 * 外部キーを張れば、同じ 500 が戻る前にこのテストが赤くなる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("顧客の物理削除: ON DELETE なしの外部キーで 500 にしない")
class CustomerDeleteForeignKeysIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("customer_delete_fk_test").withUsername("test").withPassword("test");

    /** {@code CustomerService.delete()} が自分で始末する（消す／外す）列 */
    private static final Set<String> HANDLED = Set.of(
            "counter_visit_verifications.customer_id",          // 来店時の本人確認 → 参照を外して消す（2026-11-02〜止めない）
            "customer_identity_exclusions.excluded_customer_id", // 除外の目印 → 消す
            "customer_identity_exclusions.chosen_customer_id");  // 選んだ側 → 参照だけ外す

    private static final CustomerDeletionAudit.Actor DELETER =
            new CustomerDeletionAudit.Actor(3L, "合成管理者", "192.0.2.10");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private JdbcTemplate jdbc;
    private CustomerService service;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("customer-delete-fk-test", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void openRollbackOnlySession() {
        session = factory.openSession(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        service = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class),
                new CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    private long customer(String name) {
        return jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, created_at, updated_at) VALUES ('削除試験', ?, ?, ?, ?) RETURNING id",
                Long.class, String.valueOf(System.nanoTime() % 9000), name, LocalDateTime.now(), LocalDateTime.now());
    }

    private long exclusion(long excluded, Long chosen) {
        return jdbc.queryForObject(
                "INSERT INTO customer_identity_exclusions (excluded_customer_id, chosen_customer_id, birth_date, name_key, created_at) "
                        + "VALUES (?, ?, ?, '合成 除外', ?) RETURNING id",
                Long.class, excluded, chosen, LocalDate.of(1990, 1, 2), LocalDateTime.now());
    }

    private boolean exists(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM customers WHERE id = ?", Integer.class, id) == 1;
    }

    @Test
    @DisplayName("🔴 customers を ON DELETE なしで参照する列は、全部 delete() が扱っている（新しい表で 500 を戻さない網）")
    void everyNoActionForeignKeyIsHandled() {
        List<String> columns = jdbc.queryForList(
                "SELECT c.conrelid::regclass::text || '.' || a.attname FROM pg_constraint c "
                        + "JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) "
                        + "WHERE c.contype = 'f' AND c.confrelid = 'customers'::regclass AND c.confdeltype IN ('a', 'r')",
                String.class);
        assertThat(columns).as("網が空振りしていない（本番 2026-10-22 で 3 列あった）").isNotEmpty();
        assertThat(new TreeSet<>(columns)).as("delete() が扱っていない列 → 消すと外部キーで 500")
                .isSubsetOf(HANDLED);
    }

    @Test
    @DisplayName("🔴 除外された側の顧客を消せる（本番 37438 の形）。除外の行も一緒に消え、控えは残る")
    void deletesACustomerThatWasExcluded() {
        long old = customer("合成 姓だけ");
        long chosen = customer("合成 新しい方");
        long row = exclusion(old, chosen);

        service.delete(old, DELETER);

        assertThat(exists(old)).isFalse();
        assertThat(exists(chosen)).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_identity_exclusions WHERE id = ?", Integer.class, row)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_deletion_audit WHERE customer_id = ?", Integer.class, old)).isOne();
    }

    @Test
    @DisplayName("選んだ側を消すと、除外の行は残り（他の顧客について生きている）参照だけ外れる")
    void deletingTheChosenSideKeepsTheExclusion() {
        long old = customer("合成 姓だけ");
        long chosen = customer("合成 新しい方");
        long row = exclusion(old, chosen);

        service.delete(chosen, DELETER);

        assertThat(exists(chosen)).isFalse();
        assertThat(jdbc.queryForObject("SELECT excluded_customer_id FROM customer_identity_exclusions WHERE id = ?", Long.class, row))
                .isEqualTo(old);
        assertThat(jdbc.queryForObject("SELECT chosen_customer_id FROM customer_identity_exclusions WHERE id = ?", Long.class, row))
                .isNull();
    }

    @Test
    @DisplayName("🔴 法人快速の本人確認の記録がある顧客も消せる（2026-11-02〜）。記録は消え、控えは残る")
    void deletesWhenAVisitVerificationExists() {
        long corp = customer("合成株式会社");
        UUID visit = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_visit_verifications (id, customer_id, pc_tab_key, plate_no, facts_json, recorded_at, recorded_by, recorded_by_name) "
                        + "VALUES (?, ?, 'tab-1', '1234', '{}'::jsonb, ?, 3, '合成管理者')",
                visit, corp, LocalDateTime.now());
        jdbc.update("INSERT INTO slip_visit_verifications (slip_id, session_id, verification_id, snapshot_json, recorded_at) "
                + "VALUES (?, ?, ?, '{\"plate\":\"1234\"}'::jsonb, ?)", 970_123_456L, UUID.randomUUID(), visit, LocalDateTime.now());

        service.delete(corp, DELETER);

        assertThat(exists(corp)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_visit_verifications WHERE id = ?", Integer.class, visit)).isZero();
        assertThat(jdbc.queryForObject("SELECT verification_id IS NULL FROM slip_visit_verifications WHERE slip_id = ?", Boolean.class, 970_123_456L))
                .as("伝票側の控え（snapshot）は残り、参照だけ外れる").isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_deletion_audit WHERE customer_id = ?", Integer.class, corp)).isOne();
    }

    @Test
    @DisplayName("🔴 証件の預かりを付けた顧客を消しても ck_cid_intake_attached_pair で落ちない。伝票が使っていない預かりは一緒に消える")
    void deletesWhenAnIdIntakeIsAttached() {
        long person = customer("合成 預かり");
        long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, image_bytes, source, "
                        + "attached_customer_id, attached_at, created_at) VALUES ('1234', 'FRONT', 'image/png', 1, ?, ?, 'UPLOAD', ?, ?, ?) RETURNING id",
                Long.class, "0".repeat(64), new byte[]{1}, person, LocalDateTime.now(), LocalDateTime.now());

        service.delete(person, DELETER);

        assertThat(exists(person)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id = ?", Integer.class, intake)).isZero();
    }
}
