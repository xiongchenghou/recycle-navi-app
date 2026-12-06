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
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Real HTTP binding, CustomerService, MyBatis pagination and Flyway PostgreSQL schema.
 * Every fixture and profile edit rolls back in this class's disposable database. */
@Testcontainers(disabledWithoutDocker = true)
class CustomerAddressMissingSearchIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("customer_address_search_test").withUsername("test").withPassword("test");

    private static final String REGION = "住所欠落検索試験";
    private static final LocalDateTime RECENT = LocalDateTime.of(2026, 9, 6, 10, 0);
    private static SqlSessionFactory factory;
    private static final ObjectMapper JSON = new ObjectMapper();
    private SqlSession session;
    private MockMvc mvc;

    @BeforeAll
    static void migrateAndConfigureRealMappers() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("address-search-test", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void startRollbackOnlyFixture() {
        session = factory.openSession(false);
        CustomerService service = new CustomerService(session.getMapper(CustomerMapper.class),
                mock(SlipMapper.class), session.getMapper(CustomerFormerIdentityMapper.class), new com.scrapmetalrecycling.mapper.CustomerHistoryMapper(new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.SingleConnectionDataSource(session.getConnection(), true)), "archive_20260901"), null);
        mvc = MockMvcBuilders.standaloneSetup(new CustomerController(service, mock(CustomerMergeService.class),
                mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class)))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @Test
    void pagesBeyondOneHundredHaveNoDuplicatesAndNullDatesComeLast() throws Exception {
        List<Long> dated = new ArrayList<>();
        List<Long> undated = new ArrayList<>();
        for (int i = 0; i < 127; i++) {
            long id = customer("試験客" + i, i % 2 == 0 ? null : "", i < 105 ? RECENT : null, null);
            (i < 105 ? dated : undated).addFirst(id);
        }
        customer("住所あり", "横浜市", RECENT.plusDays(1), null);
        customer("統合済", null, RECENT.plusDays(1), dated.getFirst());
        List<Long> expected = new ArrayList<>(dated);
        expected.addAll(undated);
        List<Long> actual = new ArrayList<>();
        for (int page = 1; page <= 7; page++) {
            JsonNode response = search(page, 20, true);
            assertThat(response.path("total").asInt()).isEqualTo(127);
            assertThat(response.path("totalPages").asInt()).isEqualTo(7);
            assertThat(response.path("page").asInt()).isEqualTo(page);
            actual.addAll(ids(response));
        }
        assertThat(actual).containsExactlyElementsOf(expected).doesNotHaveDuplicates();
        assertThat(ids(search(8, 20, true))).isEmpty();
    }

    @Test
    void onlyNullAndEmptyAddressCountAsMissing() throws Exception {
        long nullAddress = customer("NULL", null, RECENT, null);
        long emptyAddress = customer("空", "", RECENT, null);
        for (String address : List.of(" ", "　", "\t", "横浜市")) {
            customer("住所境界", address, RECENT, null);
        }
        customer("統合", null, RECENT, nullAddress);
        assertThat(ids(search(1, 20, true))).containsExactly(emptyAddress, nullAddress);
    }

    @Test
    void falseAndOmittedFlagKeepExistingUnfilteredResponse() throws Exception {
        customer("住所なし", null, RECENT, null);
        customer("住所あり", "東京都", RECENT.minusDays(1), null);
        JsonNode omitted = search(1, 20, null);
        assertThat(omitted.path("total").asInt()).isEqualTo(2);
        assertThat(search(1, 20, false)).isEqualTo(omitted);
    }

    @Test
    void formerNameMustPassCurrentTargetAddressAndOtherFilters() throws Exception {
        long missing = customer("統合先甲", null, RECENT, null);
        long complete = customer("統合先乙", "川崎市", RECENT, null);
        long merged = customer("再統合済", null, RECENT, complete);
        for (long id : List.of(missing, complete, merged)) former(id, "旧名称", "1234");
        JsonNode response = perform(base(1, 20).param("addressMissing", "true").param("name", "旧名称"));
        assertThat(ids(response)).containsExactly(missing);
        assertThat(response.path("list").get(0).path("matchedFormerIdentity").asBoolean()).isTrue();
        assertThat(response.path("total").asInt()).isEqualTo(1);
        assertThat(ids(perform(base(1, 20).param("addressMissing", "true").param("name", "旧名称")
                .param("dateFrom", "2026-09-07T00:00:00")))).isEmpty();
        try (PreparedStatement update = session.getConnection().prepareStatement("UPDATE customers SET address=? WHERE id=?")) {
            update.setString(1, "横浜市");
            update.setLong(2, missing);
            update.executeUpdate();
        }
        session.clearCache();
        assertThat(ids(perform(base(1, 20).param("addressMissing", "true").param("name", "旧名称")))).isEmpty();
    }

    @Test
    void formerPlateMustAlsoPassCurrentTargetAddress() throws Exception {
        long missing = customer("現行名甲", "", RECENT, null);
        long complete = customer("現行名乙", "東京都", RECENT, null);
        former(missing, "旧名甲", "6789");
        former(complete, "旧名乙", "6789");
        JsonNode response = perform(base(1, 20).param("addressMissing", "true").param("plateNo", "6789"));
        assertThat(ids(response)).containsExactly(missing);
        assertThat(response.path("total").asInt()).isEqualTo(1);
    }

    @Test
    void directAndFormerHitsRemainUniqueAcrossPageBoundary() throws Exception {
        long direct1 = customer("検索名甲", null, RECENT, null);
        long direct2 = customer("検索名乙", "", RECENT, null);
        long aliasOnly = customer("現行名", null, RECENT, null);
        former(direct1, "検索名の旧名", "1111");
        former(aliasOnly, "検索名の旧名", "2222");
        former(aliasOnly, "検索名の別名", "3333");
        JsonNode first = perform(base(1, 2).param("addressMissing", "true").param("name", "検索名"));
        JsonNode second = perform(base(2, 2).param("addressMissing", "true").param("name", "検索名"));
        assertThat(ids(first)).containsExactly(direct2, direct1);
        assertThat(ids(second)).containsExactly(aliasOnly);
        assertThat(first.path("total").asInt()).isEqualTo(3);
        assertThat(second.path("totalPages").asInt()).isEqualTo(2);
    }

    @ParameterizedTest
    @ValueSource(strings = {"lastTransactionAt", "unknown-sort"})
    void explicitDefaultAndUnknownSortFallbackRemainStable(String sort) throws Exception {
        long older = customer("甲", null, RECENT, null);
        long newerId = customer("乙", "", RECENT, null);
        long undated = customer("丙", null, null, null);
        assertThat(ids(perform(base(1, 20).param("addressMissing", "true").param("sortBy", sort))))
                .containsExactly(newerId, older, undated);
    }

    @ParameterizedTest
    @ValueSource(strings = {"?addressMissing=true", "?addressMissing=true&q=旧名&page=1",
            "?addressMissing=true&page=0", "?addressMissing=true&page=-1",
            "?addressMissing=true&page=1&size=0", "?addressMissing=true&page=1&size=-1"})
    void invalidCombinationsCannotSilentlyIgnoreTheFilter(String query) throws Exception {
        mvc.perform(get("/customers/search" + query)).andExpect(status().isBadRequest());
    }

    @Test
    void falseFlagDoesNotRejectTheLegacyKeywordOrUnpagedRoutes() throws Exception {
        mvc.perform(get("/customers/search").param("addressMissing", "false")).andExpect(status().isOk());
        mvc.perform(get("/customers/search").param("addressMissing", "false").param("q", "不存在"))
                .andExpect(status().isOk());
    }

    private JsonNode search(int page, int size, Boolean missing) throws Exception {
        MockHttpServletRequestBuilder request = base(page, size);
        if (missing != null) request.param("addressMissing", missing.toString());
        return perform(request);
    }

    @ParameterizedTest
    @ValueSource(strings = {"UTC", "Asia/Tokyo"})
    void recentWindowMatchesReminderAtDatabaseBoundary(String zone) throws Exception {
        LocalDateTime cutoff;
        try (var statement = session.getConnection().createStatement()) {
            statement.execute("SET LOCAL TIME ZONE '" + zone + "'");
            try (ResultSet result = statement.executeQuery("SELECT (now() - INTERVAL '365 days')::timestamp")) {
                result.next();
                cutoff = result.getObject(1, LocalDateTime.class);
            }
        }
        long before = customer("期間外", null, cutoff.minusNanos(1000), null);
        long boundary = customer("境界", "", cutoff, null);
        long after = customer("期間内", null, cutoff.plusDays(1), null);
        customer("取引なし", null, null, null);
        customer("住所あり", "東京都", cutoff.plusDays(1), null);
        customer("統合済み", null, cutoff.plusDays(1), after);
        JsonNode recent = perform(base(1, 20).param("addressMissing", "true")
                .param("addressMissingRecent", "true"));
        assertThat(ids(recent)).containsExactly(after, boundary).doesNotContain(before);
        var source = new org.springframework.jdbc.datasource.SingleConnectionDataSource(session.getConnection(), true);
        var gaps = new CustomerProfileGapService(new org.springframework.jdbc.core.JdbcTemplate(source))
                .list(CustomerProfileGapService.Kind.ADDRESS_MISSING);
        assertThat(gaps.addressMissingCount()).isEqualTo(recent.path("total").asInt());
        assertThat(search(1, 20, true).path("total").asInt()).isEqualTo(4);
        assertThat(perform(base(1, 20).param("addressMissing", "true")
                .param("addressMissingRecent", "false"))).isEqualTo(search(1, 20, true));
    }

    @Test
    void recentFormerIdentityUsesLiveTargetsDateAndStillDeduplicates() throws Exception {
        LocalDateTime now;
        try (var statement = session.getConnection().createStatement();
             var result = statement.executeQuery("SELECT now()::timestamp")) {
            result.next();
            now = result.getObject(1, LocalDateTime.class);
        }
        long direct = customer("共通検索甲", null, now, null);
        long aliasOnly = customer("現行名乙", "", now, null);
        long old = customer("現行名丙", null, now.minusDays(366), null);
        for (long id : List.of(direct, aliasOnly, old)) former(id, "共通検索旧名", "8899");
        JsonNode first = perform(base(1, 1).param("addressMissing", "true")
                .param("addressMissingRecent", "true").param("name", "共通検索"));
        JsonNode second = perform(base(2, 1).param("addressMissing", "true")
                .param("addressMissingRecent", "true").param("name", "共通検索"));
        assertThat(first.path("total").asInt()).isEqualTo(2);
        assertThat(ids(first)).containsExactly(direct);
        assertThat(ids(second)).containsExactly(aliasOnly);
        try (var statement = session.getConnection().prepareStatement("UPDATE customers SET address='横浜市' WHERE id=?")) {
            statement.setLong(1, aliasOnly);
            statement.executeUpdate();
        }
        session.clearCache();
        assertThat(perform(base(1, 20).param("addressMissing", "true")
                .param("addressMissingRecent", "true").param("name", "共通検索"))
                .path("total").asInt()).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"?addressMissingRecent=true&page=1",
            "?addressMissingRecent=true&addressMissing=false&page=1",
            "?addressMissingRecent=true&addressMissing=true"})
    void recentFlagCannotBeSilentlyIgnored(String query) throws Exception {
        mvc.perform(get("/customers/search" + query)).andExpect(status().isBadRequest());
    }

    private MockHttpServletRequestBuilder base(int page, int size) {
        return get("/customers/search").param("page", String.valueOf(page))
                .param("size", String.valueOf(size)).param("region", REGION);
    }

    private JsonNode perform(MockHttpServletRequestBuilder request) throws Exception {
        return JSON.readTree(mvc.perform(request).andExpect(status().isOk()).andReturn()
                .getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
    }

    private List<Long> ids(JsonNode response) {
        List<Long> ids = new ArrayList<>();
        response.path("list").forEach(row -> ids.add(row.path("id").asLong()));
        return ids;
    }

    private long customer(String name, String address, LocalDateTime lastTransaction, Long mergedInto) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "INSERT INTO customers(name,address,region,last_transaction_at,merged_into_customer_id) VALUES(?,?,?,?,?) RETURNING id")) {
            statement.setString(1, name);
            statement.setString(2, address);
            statement.setString(3, REGION);
            statement.setObject(4, lastTransaction);
            statement.setObject(5, mergedInto);
            try (ResultSet rows = statement.executeQuery()) {
                rows.next();
                return rows.getLong(1);
            }
        }
    }

    private void former(long customerId, String name, String plate) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "INSERT INTO customer_former_identities(customer_id,former_name,former_plate_no) VALUES(?,?,?)")) {
            statement.setLong(1, customerId);
            statement.setString(2, name);
            statement.setString(3, plate);
            statement.executeUpdate();
        }
    }
}
