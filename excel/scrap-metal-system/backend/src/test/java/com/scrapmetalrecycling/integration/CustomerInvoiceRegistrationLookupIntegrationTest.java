package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CustomerService;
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
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * 🔴 BOARD #98 ⑤（大王 2026-09-26「同じ登録番号の Cools が 11 条」）: 新しい会社を作る前に、同じ登録番号の既存客を探す。
 * 実 DB で読み戻す。探すだけ —— 合併・削除・自動の差し替えはしない（指揮官の境界 2026-10-04）。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("登録番号で既存の客を探す（実 DB）")
class CustomerInvoiceRegistrationLookupIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("reg_lookup_test").withUsername("test").withPassword("test");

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
        configuration.setEnvironment(new Environment("reg-lookup", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void fixture() {
        session = factory.openSession(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        service = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class),
                new CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
    }

    @AfterEach
    void rollback() {
        session.rollback(true);
        session.close();
    }

    private long customer(String name, String plateNo, String registration, boolean test, Long mergedInto) {
        LocalDateTime now = LocalDateTime.now();
        return jdbc.queryForObject("INSERT INTO customers (plate_no, name, invoice_registration, is_test, "
                        + " merged_into_customer_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?) RETURNING id",
                Long.class, plateNo, name, registration, test, mergedInto, now, now);
    }

    @Test
    @DisplayName("🔴 同じ登録番号の既存客を返す。別の番号・未登録の客は返さない（車号が違っても返す＝番号が会社の鍵）")
    void findsEveryLiveCustomerWithTheSameRegistration() {
        long a = customer("架空工業 株式会社", "1111", "T1234567890123", false, null);
        long b = customer("架空工業", "2222", "T1234567890123", false, null);
        customer("別会社", "3333", "T9999999999999", false, null);
        customer("番号なし", "4444", null, false, null);

        List<CustomerDTO> found = service.findByInvoiceRegistration("T1234567890123");

        assertThat(found).extracting(CustomerDTO::getId).containsExactlyInAnyOrder(a, b);
        // 車号は客ごとのまま返る（同登録番号＝同車号ではない。呼び出し側が今回の車号を保つ）
        assertThat(found).extracting(CustomerDTO::getPlateNo).containsExactlyInAnyOrder("1111", "2222");
    }

    @Test
    @DisplayName("🔴 合併済み・テストの客は返さない（選ばせても使えない／本物の取引に混ぜない）")
    void skipsMergedAndTestCustomers() {
        long live = customer("生きている会社", "1111", "T1234567890123", false, null);
        customer("合併元", "2222", "T1234567890123", false, live);
        customer("テスト会社", "3333", "T1234567890123", true, null);

        assertThat(service.findByInvoiceRegistration("T1234567890123"))
                .extracting(CustomerDTO::getId).containsExactly(live);
    }

    @Test
    @DisplayName("全角・小文字・ハイフン混じりの入力でも同じ番号として探す（既存の正規化を使う）")
    void normalizesTheInput() {
        long a = customer("架空工業", "1111", "T1234567890123", false, null);

        assertThat(service.findByInvoiceRegistration("ｔ１２３４－５６７８９０１２３"))
                .extracting(CustomerDTO::getId).containsExactly(a);
    }

    @Test
    @DisplayName("空・形の違う番号では何も探さない（全件を返さない・例外にもしない）")
    void blankOrMalformedReturnsNothing() {
        customer("架空工業", "1111", "T1234567890123", false, null);

        assertThat(service.findByInvoiceRegistration(null)).isEmpty();
        assertThat(service.findByInvoiceRegistration("  ")).isEmpty();
        assertThat(service.findByInvoiceRegistration("T12345")).isEmpty();
    }

    @Test
    @DisplayName("候補は 20 件まで（同じ番号が何十件もある日に画面と DB を重くしない）")
    void capsTheCandidates() {
        for (int i = 0; i < 25; i++) customer("重複会社" + i, String.format("%04d", i), "T1234567890123", false, null);

        assertThat(service.findByInvoiceRegistration("T1234567890123")).hasSize(20);
    }

    @Test
    @DisplayName("🔴 候補に全期間の最終来店日時（lastVisitAt）と件数（totalTransactions）が付く。伝票の無い客は null。並びは id 順のまま")
    void candidatesCarryTheLastVisitAndKeepIdOrder() {
        long a = customer("来た会社", "1111", "T1234567890123", false, null);
        long b = customer("来ていない会社", "2222", "T1234567890123", false, null);
        jdbc.update("UPDATE customers SET total_transactions = 42 WHERE id = ?", a);
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status,slip_type,is_test) "
                + "VALUES (990001, TIMESTAMP '2026-09-30 10:00:00', ?, '来た会社', '1111', 'SAVED', 'PURCHASE', false)", a);

        List<CustomerDTO> found = service.findByInvoiceRegistration("T1234567890123");

        assertThat(found).extracting(CustomerDTO::getId).containsExactly(a, b);   // id 順・先頭を選ばない
        assertThat(found.get(0).getLastVisitAt()).isEqualTo(LocalDateTime.of(2026, 9, 30, 10, 0));
        assertThat(found.get(0).getTotalTransactions()).isEqualTo(42);
        assertThat(found.get(1).getLastVisitAt()).isNull();
    }
}
