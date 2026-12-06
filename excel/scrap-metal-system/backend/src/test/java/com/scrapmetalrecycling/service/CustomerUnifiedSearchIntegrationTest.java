package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.controller.CustomerController;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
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
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 顧客一覧の検索欄 1 つ（裁定 170〔仮番〕③・大王 2026-11-01）。画面は数字 4 桁までを車号（完全一致）で送り、
 * それ以外は {@code name} で送る。{@code name} は氏名・ふりがな（ひらがなで打ってもカタカナに当たる）・
 * 登録番号・電話（数字 5 桁以上・本人か担当者・ハイフンや全角は捨てて比べる）に当たる。誕生日・証件番号では探さない。
 * 架空の顧客だけを作り、終わったら巻き戻す。
 */
@Testcontainers(disabledWithoutDocker = true)
class CustomerUnifiedSearchIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("customer_unified_search_test").withUsername("test").withPassword("test");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static SqlSessionFactory factory;
    private SqlSession session;
    private MockMvc mvc;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration config = new MybatisConfiguration();
        config.setMapUnderscoreToCamelCase(true);
        config.setEnvironment(new Environment("unified-search-test", new JdbcTransactionFactory(), source));
        config.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        config.addMapper(CustomerMapper.class);
        config.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(config);
    }

    @BeforeEach
    void begin() {
        session = factory.openSession(false);
        CustomerService service = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class), new com.scrapmetalrecycling.mapper.CustomerHistoryMapper(new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.SingleConnectionDataSource(session.getConnection(), true)), "archive_20260901"), null);
        mvc = MockMvcBuilders.standaloneSetup(new CustomerController(service, mock(CustomerMergeService.class),
                mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class)))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @AfterEach
    void rollback() {
        if (session != null) { session.rollback(true); session.close(); }
    }

    @Test
    @DisplayName("電話で探せる: 本人の電話（ハイフン・全角を捨てて比べる）と担当者の電話の両方に当たる")
    void phoneDigitsMatchCustomerAndContactPhones() throws Exception {
        long own = customer("架空 電話本人", null, null);
        update("UPDATE customers SET phone=? WHERE id=?", "０９０-１２３４-５６７８", own);
        long viaContact = customer("架空 法人", null, null);
        update("INSERT INTO customer_contacts(customer_id,name,phone,created_at,updated_at) VALUES(?,?,?,now(),now())",
                viaContact, "架空 担当", "03 9876 5432");
        long other = customer("架空 他人", null, null);
        update("UPDATE customers SET phone=? WHERE id=?", "090-0000-0000", other);

        assertThat(search("090-1234-5678")).containsExactly(own);
        assertThat(search("09012345678")).containsExactly(own);
        assertThat(search("0398765432")).containsExactly(viaContact);
    }

    @Test
    @DisplayName("電話の一部では当たらない（完全一致）・4 桁以下の数字は電話として見ない")
    void phoneIsExactAndShortDigitsAreNotPhone() throws Exception {
        long own = customer("架空 短い", null, null);
        update("UPDATE customers SET phone=? WHERE id=?", "090-1234-5678", own);
        assertThat(search("12345678")).isEmpty();
        assertThat(search("5678")).isEmpty();
    }

    @Test
    @DisplayName("ふりがなはひらがなで打ってもカタカナに当たる")
    void hiraganaMatchesKatakanaFurigana() throws Exception {
        long id = customer("架空 見本", "ミホン タロウ", null);
        customer("架空 別人", "ベツジン", null);
        assertThat(search("みほん")).containsExactly(id);
        assertThat(search("ミホン")).containsExactly(id);
    }

    @Test
    @DisplayName("自動で付いたひらがなのふりがな（FuriganaUtil）にも、ひらがな・カタカナどちらで打っても当たる")
    void hiraganaStoredFuriganaMatchesBothScripts() throws Exception {
        long id = customer("架空 平仮名", "やまだたろう", null);
        customer("架空 別人", "べつじん", null);
        assertThat(search("やまだ")).containsExactly(id);
        assertThat(search("ヤマダ")).containsExactly(id);
    }

    @Test
    @DisplayName("登録番号で探せる（T つき・一部でも）")
    void invoiceRegistrationMatches() throws Exception {
        long id = customer("架空 株式会社", null, "T1234567890123");
        customer("架空 別会社", null, "T9999999999999");
        assertThat(search("T1234567890123")).containsExactly(id);
        assertThat(search("t1234567")).containsExactly(id);
    }

    @Test
    @DisplayName("誕生日・証件番号では探さない")
    void birthDateAndIdDocumentNumberAreNotSearched() throws Exception {
        long id = customer("架空 守秘", null, null);
        update("UPDATE customers SET birth_date=?::date, id_document_no=? WHERE id=?", "1980-04-01", "123456789012", id);
        assertThat(search("1980-04-01")).isEmpty();
        assertThat(search("19800401")).isEmpty();
        assertThat(search("123456789012")).isEmpty();
    }

    private List<Long> search(String name) throws Exception {
        JsonNode body = JSON.readTree(mvc.perform(get("/customers/search").param("name", name)
                        .param("page", "1").param("size", "50"))
                .andExpect(status().isOk()).andReturn().getResponse()
                .getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        List<Long> ids = new ArrayList<>();
        body.path("list").forEach(row -> ids.add(row.path("id").asLong()));
        return ids;
    }

    private long customer(String name, String kana, String invoice) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "INSERT INTO customers(name,name_kana,invoice_registration,address) VALUES(?,?,?,'') RETURNING id")) {
            statement.setString(1, name);
            statement.setString(2, kana);
            statement.setString(3, invoice);
            try (ResultSet rows = statement.executeQuery()) { rows.next(); return rows.getLong(1); }
        }
    }

    private void update(String sql, Object... args) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) statement.setObject(i + 1, args[i]);
            statement.executeUpdate();
        }
        session.clearCache();
    }
}
