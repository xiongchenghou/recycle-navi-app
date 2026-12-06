package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.dto.CustomerDefaultPaymentMethodRequest;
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

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

/**
 * 「以後ずっと現金／月結」（Q-20261008-15・大王 2026-10-08）を<b>実 DB で</b>通す。
 *
 * <p>提醒（C04）が出る原因は、主档の {@code default_payment_method} が実態とずれていること。
 * 操作員が明示的に押したときだけ主档を直し、誰が・いつ・何から何へを {@code customer_events} に残す。
 * 金額・税には触れない（この列と updated_at 以外は書かない）。⚠️ 固定データは「いまの値」と「新しい値」を必ず違えてある。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("主档の既定支払方法を、操作員の明示操作で直す（現金／月結）")
class CustomerDefaultPaymentMethodIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("default_payment_test").withUsername("test").withPassword("test");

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
        configuration.setEnvironment(new Environment("default-payment-test", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void open() {
        session = factory.openSession(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        service = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class),
                new CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
    }

    @AfterEach
    void rollback() {
        if (session != null) { session.rollback(true); session.close(); }
    }

    private long company(String method, Integer closingDay) {
        return jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, default_payment_method, closing_day, created_at, updated_at) "
                        + "VALUES ('支払試験', ?, '合成商事株式会社', ?, ?, ?, ?) RETURNING id",
                Long.class, String.valueOf(System.nanoTime() % 9000), method, closingDay, LocalDateTime.now(), LocalDateTime.now());
    }

    private static CustomerDefaultPaymentMethodRequest req(String method, String expected) {
        CustomerDefaultPaymentMethodRequest r = new CustomerDefaultPaymentMethodRequest();
        r.setMethod(method);
        r.setExpected(expected);
        return r;
    }

    private String column(long id, String name) {
        return jdbc.queryForObject("SELECT " + name + " FROM customers WHERE id = ?", String.class, id);
    }

    @Test
    @DisplayName("月結 → 現金: 列が現金になり、誰が・何から何へが事件に残る。締日など他の列は動かない")
    void monthlyToCashLeavesATrace() {
        long id = company("MONTHLY", 25);
        var result = service.changeDefaultPaymentMethod(id, req("CASH", "MONTHLY"), "合成操作員");
        assertThat(result.isChanged()).isTrue();
        assertThat(column(id, "default_payment_method")).isEqualTo("CASH");
        assertThat(column(id, "closing_day")).isEqualTo("25");
        String content = jdbc.queryForObject("SELECT event_content FROM customer_events WHERE customer_id = ? AND event_type = 'PAYMENT_DEFAULT'", String.class, id);
        assertThat(content).contains("MONTHLY").contains("CASH");
        assertThat(jdbc.queryForObject("SELECT operator_name FROM customer_events WHERE customer_id = ? AND event_type = 'PAYMENT_DEFAULT'", String.class, id)).isEqualTo("合成操作員");
    }

    @Test
    @DisplayName("画面が見ていた値と違えば（他の人が先に直した）409 相当で断り、何も書かない")
    void staleExpectationIsRefused() {
        long id = company("CASH", null);
        assertThatThrownBy(() -> service.changeDefaultPaymentMethod(id, req("MONTHLY", "MONTHLY"), "合成操作員"))
                .isInstanceOf(CustomerService.CustomerPaymentMethodConflictException.class);
        assertThat(column(id, "default_payment_method")).isEqualTo("CASH");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_events WHERE customer_id = ?", Integer.class, id)).isZero();
    }

    @Test
    @DisplayName("🔴 判断が主档と同じ値でも「判断した」記録は残る（列は動かない）。以後 paymentDefaultConfirmed が true になり、二度と聞かない")
    void judgingTheSameValueStillRecordsTheDecision() {
        long id = company("MONTHLY", 25);
        assertThat(service.getById(id).getPaymentDefaultConfirmed()).isFalse();
        var result = service.changeDefaultPaymentMethod(id, req("MONTHLY", "MONTHLY"), "合成操作員");
        assertThat(result.isChanged()).isFalse();
        assertThat(column(id, "default_payment_method")).isEqualTo("MONTHLY");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_events WHERE customer_id = ? AND event_type = 'PAYMENT_DEFAULT'", Integer.class, id)).isEqualTo(1);
        assertThat(service.getById(id).getPaymentDefaultConfirmed()).isTrue();
    }

    @Test
    @DisplayName("現金・月結以外と存在しない客は断る。断った場合は何も書かない")
    void validation() {
        long id = company("CASH", null);
        assertThatThrownBy(() -> service.changeDefaultPaymentMethod(id, req("TRANSFER", "CASH"), "合成操作員"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.changeDefaultPaymentMethod(id + 99999, req("CASH", null), "合成操作員"))
                .isInstanceOf(com.scrapmetalrecycling.config.ResourceNotFoundException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_events WHERE customer_id = ?", Integer.class, id)).isZero();
    }

    @Test
    @DisplayName("判断していない客は paymentDefaultConfirmed=false。他の客の判断では true にならない")
    void confirmedFlagIsPerCustomer() {
        long judged = company("MONTHLY", null);
        long other = company("MONTHLY", null);
        service.changeDefaultPaymentMethod(judged, req("CASH", "MONTHLY"), "合成操作員");
        assertThat(service.getById(judged).getPaymentDefaultConfirmed()).isTrue();
        assertThat(service.getById(other).getPaymentDefaultConfirmed()).isFalse();
    }

    @Test
    @DisplayName("🔴 他の種類の customer_events しか無い客は「判断済み」にならない（PAYMENT_DEFAULT だけが根拠）")
    void otherEventTypesDoNotCountAsJudged() {
        long id = company("MONTHLY", null);
        for (String type : new String[]{"PLATE_DETAILS_CHANGE", "IDENTITY_CHANGE", "DECLARED_FIELDS_FILL"}) {
            jdbc.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) VALUES (?, ?, '{}', '合成', ?)",
                    id, type, LocalDateTime.now());
        }
        assertThat(service.getById(id).getPaymentDefaultConfirmed()).isFalse();
        service.changeDefaultPaymentMethod(id, req("MONTHLY", "MONTHLY"), "合成操作員");
        assertThat(service.getById(id).getPaymentDefaultConfirmed()).isTrue();   // 陽性対照: 本物の判断では true になる
    }

    @Test
    @DisplayName("主档が未設定（null）の客も、expected=null で現金へ直せる")
    void unsetMasterCanBeSet() {
        long id = company(null, null);
        assertThat(service.changeDefaultPaymentMethod(id, req("CASH", null), "合成操作員").isChanged()).isTrue();
        assertThat(column(id, "default_payment_method")).isEqualTo("CASH");
    }
}
