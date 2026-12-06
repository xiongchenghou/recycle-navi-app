package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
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
 * 付款方式の既定値の根拠 {@code hasMonthlyHistory}（Q-20261008-18・大王 2026-10-08）を<b>実 DB で</b>通す。
 *
 * <p>「その客の収購伝票（全期間・作廃を除く）に月結が 1 枚でもあれば true」。販売・銀行振込・日後払いは数えない。
 * 退避スキーマ（9/1 リセットで移した古い伝票）も数える。客の主档の {@code default_payment_method} は読まない
 * （⚠️ 固定データは主档＝CASH なのに履歴に月結がある客と、主档＝MONTHLY なのに履歴に月結が無い客を作ってある）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("客の収購履歴に月結があるか（付款方式の既定値の根拠）")
class CustomerMonthlyHistoryIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("monthly_history_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private JdbcTemplate jdbc;
    private CustomerService service;
    private CustomerHistoryMapper history;
    private int slipNo = 880000;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("monthly-history-test", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void open() {
        session = factory.openSession(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        history = new CustomerHistoryMapper(jdbc, "archive_20260901");
        service = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class), history, jdbc);
    }

    @AfterEach
    void rollback() {
        if (session != null) { session.rollback(true); session.close(); }
    }

    private long customer(String masterMethod) {
        return jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, default_payment_method, created_at, updated_at) "
                        + "VALUES ('月結試験', ?, '合成商事', ?, ?, ?) RETURNING id",
                Long.class, String.valueOf(System.nanoTime() % 9000), masterMethod, LocalDateTime.now(), LocalDateTime.now());
    }

    private void slip(long customerId, String slipType, String payment, String status) {
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status,slip_type,payment_method,is_test) "
                + "VALUES (?,CURRENT_TIMESTAMP,?,'合成商事','0001',?,?,?,false)", ++slipNo, customerId, status, slipType, payment);
    }

    private boolean flag(long id) {
        return history.monthlyPurchaseCustomerIds(List.of(id)).contains(id);
    }

    @Test
    @DisplayName("収購に月結が 1 枚でもあれば true。主档が現金でも関係なく true")
    void anyMonthlyPurchaseCounts() {
        long id = customer("CASH");
        slip(id, "PURCHASE", "CASH", "PRINTED");
        slip(id, "PURCHASE", "MONTHLY", "PRINTED");
        assertThat(flag(id)).isTrue();
    }

    @Test
    @DisplayName("月結が無ければ false。主档が月結でも関係なく false（現金だけ・振込・日後払いは数えない）")
    void noMonthlyMeansFalseRegardlessOfMaster() {
        long id = customer("MONTHLY");
        slip(id, "PURCHASE", "CASH", "PRINTED");
        slip(id, "PURCHASE", "TRANSFER", "PRINTED");
        slip(id, "PURCHASE", "PAY_LATER", "PRINTED");
        assertThat(flag(id)).isFalse();
    }

    @Test
    @DisplayName("作廃した月結・販売の月結・伝票なしの客は数えない（新客は false）")
    void voidedSaleAndEmptyAreNotCounted() {
        long voided = customer(null);
        slip(voided, "PURCHASE", "MONTHLY", "VOID");
        long sale = customer(null);
        slip(sale, "SALE", "MONTHLY", "PRINTED");
        long fresh = customer(null);
        assertThat(flag(voided)).isFalse();
        assertThat(flag(sale)).isFalse();
        assertThat(flag(fresh)).isFalse();
    }

    @Test
    @DisplayName("退避スキーマ（9/1 リセットの古い伝票）の月結も数える")
    void archivedMonthlyCounts() {
        jdbc.execute("CREATE SCHEMA IF NOT EXISTS archive_20260901");
        jdbc.execute("CREATE TABLE IF NOT EXISTS archive_20260901.slips (LIKE public.slips INCLUDING DEFAULTS)");
        long id = customer("CASH");
        jdbc.update("INSERT INTO archive_20260901.slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status,slip_type,payment_method,is_test) "
                + "VALUES (?,CURRENT_TIMESTAMP,?,'合成商事','0001','PRINTED','PURCHASE','MONTHLY',false)", ++slipNo, id);
        var fresh = new CustomerHistoryMapper(jdbc, "archive_20260901");
        assertThat(fresh.monthlyPurchaseCustomerIds(List.of(id))).contains(id);
    }

    @Test
    @DisplayName("候補・詳細の DTO に載る（getById で hasMonthlyHistory が埋まる）")
    void dtoCarriesTheFlag() {
        long monthly = customer("CASH");
        slip(monthly, "PURCHASE", "MONTHLY", "PRINTED");
        long cash = customer("MONTHLY");
        slip(cash, "PURCHASE", "CASH", "PRINTED");
        assertThat(service.getById(monthly).getHasMonthlyHistory()).isTrue();
        assertThat(service.getById(cash).getHasMonthlyHistory()).isFalse();
    }

    @Test
    @DisplayName("登録番号から候補を引く経路（重複弾窓の「使う」）でも hasMonthlyHistory が埋まる")
    void invoiceRegistrationLookupCarriesTheFlag() {
        long monthly = customer("CASH");
        slip(monthly, "PURCHASE", "MONTHLY", "PRINTED");
        jdbc.update("UPDATE customers SET invoice_registration = 'T3000000000011' WHERE id = ?", monthly);
        long cash = customer("MONTHLY");
        slip(cash, "PURCHASE", "CASH", "PRINTED");
        jdbc.update("UPDATE customers SET invoice_registration = 'T3000000000029' WHERE id = ?", cash);
        assertThat(service.findByInvoiceRegistration("T3000000000011").get(0).getHasMonthlyHistory()).isTrue();
        assertThat(service.findByInvoiceRegistration("T3000000000029").get(0).getHasMonthlyHistory()).isFalse();
    }
}
