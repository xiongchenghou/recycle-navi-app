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
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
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
import java.math.BigDecimal;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Both real controller routes, real MyBatis pagination and PostgreSQL/Flyway.
 * All fictitious masters/aliases are rolled back; no Spring schedulers are started. */
@Testcontainers(disabledWithoutDocker = true)
class CustomerSortingIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("customer_sorting_test").withUsername("test").withPassword("test");
    private static final List<String> KEYS = List.of("plateNo", "name", "region", "invoiceRegistration",
            "createdAt", "lastTransactionAt", "totalTransactions", "totalAmount", "features");
    private static final Map<String, String> COLUMNS = Map.of("plateNo", "plate_no", "name", "name",
            "region", "region", "invoiceRegistration", "invoice_registration", "createdAt", "created_at",
            "lastTransactionAt", "last_transaction_at", "totalTransactions", "total_transactions",
            "totalAmount", "total_amount", "features", "features");
    private static final List<String> PATHS = List.of("/customers", "/customers/search");
    private static final LocalDateTime DATE = LocalDateTime.of(2026, 9, 6, 10, 0);
    private static final ObjectMapper JSON = new ObjectMapper();
    private static SqlSessionFactory factory;
    private SqlSession session;
    private CustomerService service;
    private MockMvc mvc;
    private int sequence;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration config = new MybatisConfiguration();
        config.setMapUnderscoreToCamelCase(true);
        config.setEnvironment(new Environment("sorting-test", new JdbcTransactionFactory(), source));
        config.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        config.addMapper(CustomerMapper.class);
        config.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(config);
    }

    @BeforeEach
    void beginRollbackFixture() {
        session = factory.openSession(false);
        service = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class), new com.scrapmetalrecycling.mapper.CustomerHistoryMapper(new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.SingleConnectionDataSource(session.getConnection(), true)), "archive_20260901"), null);
        mvc = MockMvcBuilders.standaloneSetup(new CustomerController(service, mock(CustomerMergeService.class),
                mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class)))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        sequence = 0;
    }

    @AfterEach
    void rollback() {
        if (session != null) { session.rollback(true); session.close(); }
    }

    static Stream<Arguments> sorts() {
        return PATHS.stream().flatMap(path -> KEYS.stream().flatMap(key ->
                Stream.of("asc", "desc").map(dir -> Arguments.of(path, key, dir))));
    }

    static Stream<Arguments> defaults() {
        return PATHS.stream().flatMap(path -> KEYS.stream().map(key -> Arguments.of(path, key)));
    }

    @ParameterizedTest(name = "{0}: {1} {2} orders before pagination")
    @MethodSource("sorts")
    void allNineKeysSortAcrossPagesWithStableTiesAndNullsLast(String path, String key, String dir) throws Exception {
        Object low = value(key, false);
        Object high = value(key, true);
        long low1 = customer(); set(low1, key, low);
        long highId = customer(); set(highId, key, high);
        long low2 = customer(); set(low2, key, low);
        long nullId = customer(); set(nullId, key, key.equals("name") ? "ZZZ" : null);
        long merged = customer(); set(merged, key, low);
        update("UPDATE customers SET merged_into_customer_id=? WHERE id=?", low1, merged);
        List<Long> expected = "asc".equals(dir) ? List.of(low2, low1, highId, nullId)
                : key.equals("name") ? List.of(nullId, highId, low2, low1) : List.of(highId, low2, low1, nullId);
        List<Long> actual = new ArrayList<>();
        for (int page = 1; page <= 4; page++) {
            JsonNode body = perform(request(path, page, 1).param("sortBy", key).param("sortDir", dir));
            assertThat(body.path("total").asInt()).isEqualTo(4);
            assertThat(body.path("totalPages").asInt()).isEqualTo(4);
            actual.addAll(ids(body));
        }
        assertThat(actual).containsExactlyElementsOf(expected).doesNotHaveDuplicates();
        assertThat(ids(perform(request(path, 5, 1).param("sortBy", key).param("sortDir", dir)))).isEmpty();
    }

    @ParameterizedTest(name = "{0}: omitted direction for {1}")
    @MethodSource("defaults")
    void eachKeyHasItsDocumentedDefaultDirection(String path, String key) throws Exception {
        long low = customer(); set(low, key, value(key, false));
        long high = customer(); set(high, key, value(key, true));
        boolean asc = List.of("plateNo", "name", "region", "invoiceRegistration", "features").contains(key);
        assertThat(ids(perform(request(path, 1, 20).param("sortBy", key))))
                .containsExactlyElementsOf(asc ? List.of(low, high) : List.of(high, low));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/customers", "/customers/search"})
    void numericPlatesDoNotOverflowAndLeadingZerosAreNumericTies(String path) throws Exception {
        long two = customer(); set(two, "plateNo", "2");
        long ten = customer(); set(ten, "plateNo", "10");
        long zeroTwo = customer(); set(zeroTwo, "plateNo", "0002");
        long huge = customer(); set(huge, "plateNo", "99999999999999999999");
        long mixed = customer(); set(mixed, "plateNo", "A-2");
        long nullId = customer();
        assertThat(ids(perform(request(path, 1, 20).param("sortBy", "plateNo").param("sortDir", "asc"))))
                .containsExactly(zeroTwo, two, ten, huge, mixed, nullId);
        assertThat(ids(perform(request(path, 1, 20).param("sortBy", "plateNo").param("sortDir", "desc"))))
                .containsExactly(huge, ten, zeroTwo, two, mixed, nullId);
    }

    @ParameterizedTest
    @ValueSource(strings = {"/customers", "/customers/search"})
    void unknownKeyFallsBackAndCannotInjectSql(String path) throws Exception {
        long old = customer(); set(old, "lastTransactionAt", DATE.minusDays(1));
        long recent = customer(); set(recent, "lastTransactionAt", DATE);
        long undated = customer();
        String maliciousKey = "name DESC; DROP TABLE customers; --";
        assertThat(ids(perform(request(path, 1, 20).param("sortBy", maliciousKey))))
                .containsExactly(recent, old, undated);
        assertThat(ids(perform(request(path, 1, 20).param("sortBy", maliciousKey).param("sortDir", " ASC "))))
                .containsExactly(old, recent, undated);
    }

    static Stream<Arguments> invalidDirections() {
        return PATHS.stream().flatMap(path -> Stream.of("", "sideways", "asc; DROP TABLE customers", "DESC NULLS FIRST")
                .map(dir -> Arguments.of(path, dir)));
    }

    @ParameterizedTest
    @MethodSource("invalidDirections")
    void invalidDirectionIsRejectedByBothApis(String path, String dir) throws Exception {
        mvc.perform(request(path, 1, 20).param("sortDir", dir)).andExpect(status().isBadRequest());
    }

    @Test
    void directionCannotBeSilentlyIgnoredByUnpagedOrLegacyKeywordBranches() throws Exception {
        mvc.perform(get("/customers").param("sortDir", "asc")).andExpect(status().isBadRequest());
        mvc.perform(get("/customers/search").param("sortDir", "asc")).andExpect(status().isBadRequest());
        mvc.perform(request("/customers/search", 1, 20).param("q", "test").param("sortDir", "asc"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void missingAddressUsesUnifiedSortAndRetainsNullsLastDefault() throws Exception {
        long old = customer(); set(old, "lastTransactionAt", DATE.minusDays(1));
        long recent = customer(); set(recent, "lastTransactionAt", DATE);
        long undated = customer();
        long filled = customer(); set(filled, "lastTransactionAt", DATE.plusDays(1));
        update("UPDATE customers SET address='横浜市' WHERE id=?", filled);
        assertThat(ids(perform(request("/customers/search", 1, 20).param("addressMissing", "true"))))
                .containsExactly(recent, old, undated);
        assertThat(ids(perform(request("/customers/search", 1, 20).param("addressMissing", "true")
                .param("sortBy", "lastTransactionAt").param("sortDir", "asc"))))
                .containsExactly(old, recent, undated);
    }

    @Test
    void formerHitsStillAppendAfterDirectHitsAndRespectMissingAddress() throws Exception {
        long direct = customer(); set(direct, "name", "検索直接");
        long formerOnly = customer(); set(formerOnly, "name", "ZZZ現行名");
        long complete = customer(); update("UPDATE customers SET address='東京都' WHERE id=?", complete);
        alias(direct, "検索旧名"); alias(formerOnly, "検索旧名"); alias(formerOnly, "検索別名"); alias(complete, "検索旧名");
        JsonNode first = perform(request("/customers/search", 1, 1).param("name", "検索")
                .param("addressMissing", "true").param("sortBy", "name").param("sortDir", "desc"));
        JsonNode second = perform(request("/customers/search", 2, 1).param("name", "検索")
                .param("addressMissing", "true").param("sortBy", "name").param("sortDir", "desc"));
        assertThat(ids(first)).containsExactly(direct);
        assertThat(ids(second)).containsExactly(formerOnly);
        assertThat(second.path("list").get(0).path("matchedFormerIdentity").asBoolean()).isTrue();
        assertThat(first.path("total").asInt()).isEqualTo(2);
    }

    @Test
    void monthlyPaymentFilterUsesLiveCustomerTermsForDirectAndFormerNameHits() throws Exception {
        long direct = customer();
        update("UPDATE customers SET name='月結直接', default_payment_method='MONTHLY', closing_day=31, payment_day=1 WHERE id=?", direct);
        long formerOnly = customer();
        update("UPDATE customers SET name='現行社名', default_payment_method='MONTHLY', closing_day=20, payment_day=5 WHERE id=?", formerOnly);
        alias(formerOnly, "月結旧名");
        long cash = customer();
        update("UPDATE customers SET name='月結現金', default_payment_method='CASH' WHERE id=?", cash);

        JsonNode response = perform(request("/customers/search", 1, 20)
                .param("name", "月結").param("defaultPaymentMethod", "monthly"));

        assertThat(ids(response)).containsExactly(direct, formerOnly).doesNotContain(cash);
        assertThat(response.path("total").asInt()).isEqualTo(2);
        assertThat(response.path("list").get(1).path("matchedFormerIdentity").asBoolean()).isTrue();
    }

    @Test
    void paymentFilterCannotBeIgnoredOrAcceptUnknownValues() throws Exception {
        mvc.perform(get("/customers/search").param("defaultPaymentMethod", "MONTHLY"))
                .andExpect(status().isBadRequest());
        mvc.perform(request("/customers/search", 1, 20).param("q", "test")
                        .param("defaultPaymentMethod", "MONTHLY"))
                .andExpect(status().isBadRequest());
        mvc.perform(request("/customers/search", 1, 20).param("defaultPaymentMethod", "LATER"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void formerIdentityCandidateLimitAndNewestAliasOrderAreUnchanged() throws Exception {
        List<Long> newestFirst = new ArrayList<>();
        for (int i = 0; i < 52; i++) {
            long id = customer();
            alias(id, "有限別名");
            newestFirst.addFirst(id);
        }
        List<Long> actual = new ArrayList<>();
        for (int page = 1; page <= 3; page++) {
            JsonNode result = perform(request("/customers/search", page, 20).param("name", "有限別名")
                    .param("sortBy", "name").param("sortDir", "asc"));
            assertThat(result.path("total").asInt()).isEqualTo(50);
            actual.addAll(ids(result));
        }
        assertThat(actual).containsExactlyElementsOf(newestFirst.subList(0, 50));
    }

    @Test
    void transactionCountRetainsExistingRecentTransactionTieBreaker() throws Exception {
        long recent = customer(); set(recent, "lastTransactionAt", DATE);
        long older = customer(); set(older, "lastTransactionAt", DATE.minusDays(1));
        long undated = customer();
        for (long id : List.of(recent, older, undated)) set(id, "totalTransactions", 3);
        assertThat(ids(perform(request("/customers", 1, 20).param("sortBy", "totalTransactions").param("sortDir", "asc"))))
                .containsExactly(recent, older, undated);
    }

    @Test
    void oldServiceOverloadsStillWork() throws Exception {
        long recent = customer(); set(recent, "lastTransactionAt", DATE);
        long undated = customer();
        List<Long> expected = List.of(recent, undated);
        assertThat(serviceIds(service.getAllPaged(1, 20, null))).containsExactlyElementsOf(expected);
        assertThat(serviceIds(service.advancedSearchPaged(null,null,null,null,null,null,null,null,null,null,1,20,null)))
                .containsExactlyElementsOf(expected);
        assertThat(serviceIds(service.advancedSearchPaged(null,null,null,null,null,null,null,null,null,null,true,1,20,null)))
                .containsExactlyElementsOf(expected);
    }

    private List<Long> serviceIds(Map<String,Object> body) {
        @SuppressWarnings("unchecked")
        List<com.scrapmetalrecycling.dto.CustomerDTO> rows = (List<com.scrapmetalrecycling.dto.CustomerDTO>) body.get("list");
        return rows.stream().map(com.scrapmetalrecycling.dto.CustomerDTO::getId).toList();
    }

    private Object value(String key, boolean high) {
        return switch (key) {
            case "plateNo" -> high ? "10" : "2";
            case "createdAt", "lastTransactionAt" -> high ? DATE : DATE.minusDays(1);
            case "totalTransactions" -> high ? 10 : 2;
            case "totalAmount" -> new BigDecimal(high ? "10" : "2");
            case "invoiceRegistration" -> high ? "T1000000000002" : "T1000000000001";
            default -> high ? "BBB" : "AAA";
        };
    }

    private MockHttpServletRequestBuilder request(String path, int page, int size) {
        return get(path).param("page",String.valueOf(page)).param("size",String.valueOf(size));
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

    private long customer() throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "INSERT INTO customers(name,address,last_transaction_at) VALUES(?,'',NULL) RETURNING id")) {
            statement.setString(1,"Fixture-"+(++sequence));
            try (ResultSet rows=statement.executeQuery()) { rows.next(); return rows.getLong(1); }
        }
    }

    private void set(long id, String key, Object value) throws Exception {
        // Test-owned column whitelist; never accept request text into fixture SQL.
        String column = COLUMNS.get(key);
        if (column == null) throw new IllegalArgumentException(key);
        update("UPDATE customers SET "+column+"=? WHERE id=?",value,id);
    }

    private void alias(long id, String name) throws Exception {
        update("INSERT INTO customer_former_identities(customer_id,former_name) VALUES(?,?)",id,name);
    }

    private void update(String sql,Object...args) throws Exception {
        try (PreparedStatement statement=session.getConnection().prepareStatement(sql)) {
            for(int i=0;i<args.length;i++) statement.setObject(i+1,args[i]);
            statement.executeUpdate();
        }
        session.clearCache();
    }
}
