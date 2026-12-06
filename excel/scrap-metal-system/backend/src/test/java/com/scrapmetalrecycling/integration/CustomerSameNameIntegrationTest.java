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
import com.scrapmetalrecycling.util.SameNameKey;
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
 * 🔴 裁定 227〔仮番〕: 開単の同名確認の材料を実 DB で読み戻す。正規化は SQL（normalize NFKC）と Java の 2 か所なので、
 * ここで両方が同じ答えを出すことを固定する。探すだけ —— 合併・差し替えはしない。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("開単の同名確認の材料（実 DB）")
class CustomerSameNameIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("same_name_test").withUsername("test").withPassword("test");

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
        configuration.setEnvironment(new Environment("same-name", new JdbcTransactionFactory(), source));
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

    private long customer(String name, String kind, boolean salesPartner, boolean test, Long mergedInto, LocalDateTime last) {
        LocalDateTime now = LocalDateTime.now();
        return jdbc.queryForObject("INSERT INTO customers (plate_no, name, customer_kind, is_sales_partner, is_test, "
                        + " merged_into_customer_id, last_transaction_at, created_at, updated_at) "
                        + "VALUES (?,?,?,?,?,?,?,?,?) RETURNING id",
                Long.class, "1111", name, kind, salesPartner, test, mergedInto, last, now, now);
    }

    private long seller(String name) {
        return customer(name, null, true, false, null, null);
    }

    @Test
    @DisplayName("🔴 空白・全半角・法人格の違いは同名。売り先も法人も返す")
    void sameNameIgnoresSpacesWidthAndCompanyForm() {
        long a = seller("(株)見本金属");
        long b = customer("見本金属株式会社", "CORPORATE", false, false, null, null);
        long c = seller("㈱ 見本金属");
        long d = seller("有限会社　見本金属");
        long e = seller("（有）見本金属");
        seller("見本金属商店");

        assertThat(service.findSameName("見本 金属")).extracting(CustomerDTO::getId)
                .containsExactlyInAnyOrder(a, b, c, d, e);
    }

    @Test
    @DisplayName("🔴 同名でも普通の個人は返さない・販売の伝票がある個人は返す")
    void plainIndividualsAreNotAsked() {
        customer("見本太郎", "INDIVIDUAL", false, false, null, null);
        assertThat(service.findSameName("見本太郎")).isEmpty();

        long withSale = customer("見本次郎", "INDIVIDUAL", false, false, null, null);
        jdbc.update("INSERT INTO shipments (shipment_no, shipment_date, customer_id, customer_name, status) "
                + "VALUES (?, CURRENT_TIMESTAMP, ?, ?, ?)", "S-SAME-1", withSale, "見本次郎", "awaiting_payment");
        assertThat(service.findSameName("見本次郎")).extracting(CustomerDTO::getId).containsExactly(withSale);
    }

    @Test
    @DisplayName("🔴 統合済み・テスト・【廃止】は出さない。統合で残った旧名では統合先を返す")
    void skipsDeadCustomersAndResolvesFormerNames() {
        long live = seller("見本金属");
        customer("見本金属", null, true, false, live, null);
        customer("見本金属", null, true, true, null, null);
        seller("【廃止】見本金属");
        assertThat(service.findSameName("見本金属")).extracting(CustomerDTO::getId).containsExactly(live);

        jdbc.update("INSERT INTO customer_former_identities (customer_id, former_name, former_plate_no, source_customer_id) "
                + "VALUES (?, ?, ?, ?)", live, "試作工業", "9", live + 100000);
        assertThat(service.findSameName("(株)試作工業")).extracting(CustomerDTO::getId).containsExactly(live);
    }

    @Test
    @DisplayName("🔴 旧名も全半角・㈱・空白を揃えて比べる（旧名の側の SQL にも NFKC が要る）")
    void formerNamesAreNormalizedToo() {
        long live = seller("見本金属");
        jdbc.update("INSERT INTO customer_former_identities (customer_id, former_name, former_plate_no, source_customer_id) "
                + "VALUES (?, ?, ?, ?)", live, "㈱ ＡＢＣ工業", "9", live + 100000);

        assertThat(service.findSameName("ABC工業")).extracting(CustomerDTO::getId).containsExactly(live);
    }

    @Test
    @DisplayName("🔴 合同会社・合資会社・合名会社とその略称も同名")
    void partnershipFormsAreSameName() {
        long a = seller("合同会社見本金属");
        long b = seller("(同)見本金属");
        long c = seller("合資会社見本金属");
        long d = seller("㈾見本金属");
        long e = seller("見本金属 合名会社");
        long f = seller("㈴見本金属");
        seller("合同見本金属");

        assertThat(service.findSameName("見本金属")).extracting(CustomerDTO::getId)
                .containsExactlyInAnyOrder(a, b, c, d, e, f);
    }

    @Test
    @DisplayName("最近来た順。空の名前・法人格だけの名前は探さない")
    void newestFirstAndBlankKeyFindsNothing() {
        long old = customer("見本金属", null, true, false, null, LocalDateTime.of(2026, 1, 1, 9, 0));
        long recent = customer("見本金属", null, true, false, null, LocalDateTime.of(2026, 11, 1, 9, 0));
        long never = customer("見本金属", null, true, false, null, null);
        assertThat(service.findSameName("見本金属")).extracting(CustomerDTO::getId).containsExactly(recent, old, never);

        seller("株式会社");
        assertThat(service.findSameName("  ")).isEmpty();
        assertThat(service.findSameName("(株)")).isEmpty();
    }

    @Test
    @DisplayName("🔴 Java の鍵と SQL の鍵が同じ答えを出す（片方だけ直すと探せなくなる）")
    void javaAndSqlKeysAgree() {
        for (String name : List.of("(株)見本金属", "㈱見本金属", "（株）見本　金属", "見本金属 株式会社", "ＡＢＣ商事", "有限会社ｶﾀｶﾅ", "(有) 見本",
                "合同会社見本", "（同）見本", "合資会社 見本", "㈾見本", "見本合名会社", "㈴見本")) {
            String sql = jdbc.queryForObject("SELECT " + SameNameKey.SQL_NAME + " FROM (SELECT ?::text AS name) c",
                    String.class, name);
            assertThat(sql).as(name).isEqualTo(SameNameKey.of(name));
        }
    }
}
