package com.scrapmetalrecycling.controller;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.util.JwtUtil;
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
import org.mockito.MockedStatic;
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
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Real controller/service/MyBatis + disposable PostgreSQL/Flyway, no Spring schedulers.
 * JWT signatures and both production interceptors run normally; only identity service
 * dependencies are mocked. Every product/history fixture is rolled back. */
@Testcontainers(disabledWithoutDocker = true)
class ProductChangeHistoryIntegrationTest {
    private static final String AUDIT = "/api/products/change-history/recent";
    private static final String PRICES = "/api/products/price-history/recent";
    private static final LocalDateTime NOW = LocalDateTime.of(2026, 9, 6, 15, 30);
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final JwtUtil JWT = new JwtUtil("product-history-test-secret-0123456789abcdef", 3_600_000L);
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("product_change_history_test").withUsername("test").withPassword("test");
    private static SqlSessionFactory factory;
    private SqlSession session;
    private PriceHistoryMapper history;
    private MockMvc mvc;
    private long productId;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration config = new MybatisConfiguration();
        config.setMapUnderscoreToCamelCase(true);
        config.setEnvironment(new Environment("product-change-history", new JdbcTransactionFactory(), source));
        config.addMapper(PriceHistoryMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(config);
    }

    @BeforeEach
    void prepareRollbackFixture() throws Exception {
        session = factory.openSession(false);
        history = session.getMapper(PriceHistoryMapper.class);
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "INSERT INTO products(name,unit_price,category) VALUES ('履歴検証・現在名',100,'現在分類') RETURNING id")) {
            try (ResultSet result = statement.executeQuery()) { result.next(); productId = result.getLong(1); }
        }
        ProductService service = new ProductService(mock(ProductMapper.class), mock(ProductCategoryMapper.class),
                history, mock(MarketPriceMapper.class), mock(FavoriteProductMapper.class),
                mock(ControlledProductMapper.class), mock(PriceWriteGateService.class),
                mock(org.springframework.jdbc.core.JdbcTemplate.class));
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(new ProductController(service,
                        mock(CurrentActorService.class), mock(PriceChangeReportService.class)))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @AfterEach
    void rollback() {
        if (session != null) { session.rollback(true); session.close(); }
    }

    @Test
    void allAuditTypesAreReturnedWhileOriginalPriceOnlyAndIndividualHistoryStayUnchanged() throws Exception {
        for (String type : List.of("MANUAL", "BATCH", "IMPORT", "RENAME", "CATEGORY", "FUTURE_EVENT")) {
            insert(type, NOW.minusHours(1), "記録時の商品名", "記録時の説明");
        }
        assertThat(values(read(authorized(AUDIT, "OPERATOR")), "changeType"))
                .containsExactly("FUTURE_EVENT", "CATEGORY", "RENAME", "IMPORT", "BATCH", "MANUAL");
        assertThat(values(read(authorized(PRICES, "OPERATOR")), "changeType"))
                .containsExactlyInAnyOrder("MANUAL", "BATCH", "IMPORT", "FUTURE_EVENT");
        assertThat(read(authorized("/api/products/" + productId + "/price-history", "OPERATOR")).size()).isEqualTo(6);
        assertThat(read(authorized("/api/products/" + productId + "/price-history", "OPERATOR").param("limit", "2")).size()).isEqualTo(2);
        assertThat(history.findChangesBetween(NOW.minusDays(1), NOW))
                .extracting(row -> row.getChangeType()).containsExactly("MANUAL", "BATCH", "IMPORT", "FUTURE_EVENT");
    }

    @Test
    void deactivateAndActivateAuditRowsStayOutOfPriceReadsButAppearInAuditAndIndividualHistory() throws Exception {
        // 裁定 201 第 2 期 ⑥: 外す／戻すの行は old=new の単価。値動きの一覧・看板の価格変更表に混ざると偽の値動きになる
        for (String type : List.of("MANUAL", "DEACTIVATE", "ACTIVATE")) {
            insert(type, NOW.minusHours(1), "記録時の商品名", "記録時の説明");
        }
        assertThat(values(read(authorized(AUDIT, "OPERATOR")), "changeType"))
                .containsExactlyInAnyOrder("MANUAL", "DEACTIVATE", "ACTIVATE");
        assertThat(values(read(authorized(PRICES, "OPERATOR")), "changeType")).containsExactly("MANUAL");
        assertThat(history.findChangesBetween(NOW.minusDays(1), NOW))
                .extracting(row -> row.getChangeType()).containsExactly("MANUAL");
        assertThat(read(authorized("/api/products/" + productId + "/price-history", "OPERATOR")).size()).isEqualTo(3);
    }

    @Test
    void defaultsToRollingSevenDaysWithInclusiveLowerBoundaryRatherThanMidnight() throws Exception {
        long before = insert("RENAME", NOW.minusDays(7).minusNanos(1000), "境界前", "old");
        long boundary = insert("RENAME", NOW.minusDays(7), "境界上", "included");
        long after = insert("CATEGORY", NOW.minusDays(7).plusNanos(1000), "境界後", "included");
        assertThat(ids(read(authorized(AUDIT, "ADMIN")))).containsExactly(after, boundary).doesNotContain(before);
    }

    @ParameterizedTest
    @ValueSource(ints = {1, 7, 30, 90})
    void validIntervalsUseTheRequestedRollingLowerBoundary(int days) throws Exception {
        long before = insert("MANUAL", NOW.minusDays(days).minusSeconds(1), "境界前", "old");
        long boundary = insert("CATEGORY", NOW.minusDays(days), "境界上", "included");
        assertThat(ids(read(authorized(AUDIT, "ADMIN").param("days", String.valueOf(days)))))
                .containsExactly(boundary).doesNotContain(before);
    }

    @Test
    void allRowsAreOrderedBeforeReturningWithoutAnImplicitThirtyRowLimit() throws Exception {
        List<Long> expected = new ArrayList<>();
        for (int i = 0; i < 121; i++) expected.add(0, insert("CATEGORY", NOW.minusMinutes(5), "同時刻" + i, "classification"));
        long olderWithLargerId = insert("RENAME", NOW.minusDays(1), "前日", "rename");
        expected.add(olderWithLargerId);
        assertThat(ids(read(authorized(AUDIT, "OPERATOR")))).containsExactlyElementsOf(expected).doesNotHaveDuplicates();
    }

    @ParameterizedTest
    @ValueSource(ints = {5, 10})
    void individualHistoryKeepsTheNewestIdsWithinSameTimestampAndNeverIncludesAnotherProduct(int limit) throws Exception {
        List<Long> expected = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            expected.add(0, insert(i % 2 == 0 ? "CATEGORY" : "RENAME", NOW.minusMinutes(5), "同時刻" + i, "audit"));
        }
        long otherProductId;
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "INSERT INTO products(name,unit_price) VALUES ('履歴検証・別商品',100) RETURNING id")) {
            try (ResultSet result = statement.executeQuery()) { result.next(); otherProductId = result.getLong(1); }
        }
        long foreignId = insertForProduct(otherProductId, "MANUAL", NOW.minusMinutes(5), "別商品", "newest ID but different product");
        JsonNode response = read(authorized("/api/products/" + productId + "/price-history", "OPERATOR")
                .param("limit", String.valueOf(limit)));
        assertThat(ids(response)).containsExactlyElementsOf(expected.subList(0, limit)).doesNotContain(foreignId);
        response.forEach(row -> assertThat(row.path("productId").asLong()).isEqualTo(productId));
    }

    @Test
    void historyNamesReasonsAndActorAreReturnedAsStoredWithoutJoiningCurrentMasterOrViewer() throws Exception {
        insert("RENAME", NOW.minusHours(1), "新名称（当時）", "名称変更: 旧名称 → 新名称（当時）");
        insert("CATEGORY", NOW.minusMinutes(30), "新名称（当時）", "分類変更: 鉄類 → 未分類");
        JsonNode response = read(authorized(AUDIT, "OPERATOR"));
        assertThat(response.get(0).path("productId").asLong()).isEqualTo(productId);
        assertThat(response.get(0).path("productName").asText()).isEqualTo("新名称（当時）");
        assertThat(response.get(0).path("changeReason").asText()).isEqualTo("分類変更: 鉄類 → 未分類");
        assertThat(response.get(1).path("changeReason").asText()).isEqualTo("名称変更: 旧名称 → 新名称（当時）");
        assertThat(response.get(0).path("operatorName").asText()).isEqualTo("記録した操作員");
        assertThat(response.get(0).path("oldPrice").decimalValue()).isEqualByComparingTo(response.get(0).path("newPrice").decimalValue());
    }

    @Test
    void individualHistoryWithDatesIsCutByJstDayBoundsInclusiveAndIgnoresLimit() throws Exception {
        // 商品管理の調価履歴（2026-11-20）: from／to は JST の日付・両端含む。期間を切ったら件数では切らない
        long before = insert("MANUAL", LocalDateTime.of(2026, 9, 1, 23, 59, 59), "前日", "x");
        List<Long> inside = new ArrayList<>();
        inside.add(insert("MANUAL", LocalDateTime.of(2026, 9, 2, 0, 0), "初日 0 時", "x"));
        for (int i = 0; i < 35; i++) inside.add(insert("MANUAL", LocalDateTime.of(2026, 9, 3, 10, i), "中", "x"));
        inside.add(insert("SALE_PRICE", LocalDateTime.of(2026, 9, 4, 23, 59, 59), "末日の終わり", "x"));
        long after = insert("MANUAL", LocalDateTime.of(2026, 9, 5, 0, 0), "翌日 0 時", "x");
        JsonNode response = read(authorized("/api/products/" + productId + "/price-history", "OPERATOR")
                .param("from", "2026-09-02").param("to", "2026-09-04").param("limit", "5"));
        assertThat(ids(response)).containsExactlyInAnyOrderElementsOf(inside).doesNotContain(before, after);
        assertThat(response.size()).as("limit=5 でも 37 件全部").isEqualTo(37);
        assertThat(ids(read(authorized("/api/products/" + productId + "/price-history", "OPERATOR").param("from", "2026-09-05"))))
                .as("to を省くと端なし").containsExactly(after);
        assertThat(ids(read(authorized("/api/products/" + productId + "/price-history", "OPERATOR").param("to", "2026-09-01"))))
                .as("from を省くと端なし").containsExactly(before);
    }

    @Test
    void allChangesBetweenReturnSalePriceRelationAndAuditRowsOfEveryProduct() throws Exception {
        long otherProductId;
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "INSERT INTO products(name,unit_price) VALUES ('履歴検証・別商品2',100) RETURNING id")) {
            try (ResultSet result = statement.executeQuery()) { result.next(); otherProductId = result.getLong(1); }
        }
        LocalDateTime day = LocalDateTime.of(2026, 9, 3, 12, 0);
        for (String type : List.of("MANUAL", "RELATION", "SALE_PRICE", "RENAME", "CATEGORY", "MERGE")) insert(type, day, "当時", "x");
        long foreign = insertForProduct(otherProductId, "BATCH", day.plusMinutes(1), "別商品", "x");
        long outside = insert("MANUAL", day.plusDays(1), "期間外", "x");
        JsonNode response = read(authorized("/api/products/change-history", "OPERATOR")
                .param("from", "2026-09-03").param("to", "2026-09-03"));
        assertThat(values(response, "changeType"))
                .containsExactlyInAnyOrder("MANUAL", "RELATION", "SALE_PRICE", "RENAME", "CATEGORY", "MERGE", "BATCH");
        assertThat(ids(response)).contains(foreign).doesNotContain(outside);
        assertThat(ids(response).get(0)).as("新しい順").isEqualTo(foreign);
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/products/change-history", "/api/products/%d/price-history"})
    void reversedOrMalformedDatesAreAnExplicitBadRequest(String path) throws Exception {
        String url = path.contains("%d") ? String.format(path, productId) : path;
        mvc.perform(authorized(url, "ADMIN").param("from", "2026-09-05").param("to", "2026-09-04")).andExpect(status().isBadRequest());
        mvc.perform(authorized(url, "ADMIN").param("from", "2026/09/05")).andExpect(status().isBadRequest());
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "-1", "91", "2147483647", "2147483648", "NaN", "1.5"})
    void invalidIntervalIsAnExplicitBadRequest(String days) throws Exception {
        mvc.perform(authorized(AUDIT, "ADMIN").param("days", days)).andExpect(status().isBadRequest());
    }

    @ParameterizedTest
    @ValueSource(strings = {"ADMIN", "OPERATOR"})
    void normalSignedJwtForBothRolesCanRead(String role) throws Exception {
        assertThat(read(authorized(AUDIT, role))).isEmpty();
    }

    @Test
    void anonymousForgedAndStaleEpochTokensAreRejectedBeforeReading() throws Exception {
        mvc.perform(get(AUDIT).contextPath("/api")).andExpect(status().isUnauthorized());
        mvc.perform(get(AUDIT).contextPath("/api").header("Authorization", "Bearer forged-token"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get(AUDIT).contextPath("/api").header("Authorization", "Bearer " + JWT.generateToken(7L, "閲覧者", "ADMIN", 2L)))
                .andExpect(status().isUnauthorized());
    }

    private MockHttpServletRequestBuilder authorized(String path, String role) {
        return get(path).contextPath("/api").header("Authorization", "Bearer " + JWT.generateToken(7L, "閲覧者", role, 1L));
    }

    private JsonNode read(MockHttpServletRequestBuilder request) throws Exception {
        // Production keeps its existing wall-clock semantics; freeze only the test's
        // clock so equality at a microsecond PostgreSQL boundary is deterministic.
        try (MockedStatic<LocalDateTime> time = mockStatic(LocalDateTime.class, CALLS_REAL_METHODS)) {
            time.when(LocalDateTime::now).thenReturn(NOW);
            return JSON.readTree(mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        }
    }

    private long insert(String type, LocalDateTime at, String name, String reason) throws Exception {
        return insertForProduct(productId, type, at, name, reason);
    }

    private long insertForProduct(long targetProductId, String type, LocalDateTime at, String name, String reason) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "INSERT INTO price_history(product_id,product_name,old_price,new_price,old_dust_rate,new_dust_rate,change_type,change_reason,operator_name,created_at) "
                        + "VALUES (?,?,100,100,0,0,?,?,?,?) RETURNING id")) {
            statement.setLong(1, targetProductId); statement.setString(2, name); statement.setString(3, type);
            statement.setString(4, reason); statement.setString(5, "記録した操作員"); statement.setObject(6, at);
            try (ResultSet result = statement.executeQuery()) { result.next(); return result.getLong(1); }
        }
    }

    private List<Long> ids(JsonNode response) {
        List<Long> result = new ArrayList<>(); response.forEach(row -> result.add(row.path("id").asLong())); return result;
    }

    private List<String> values(JsonNode response, String field) {
        List<String> result = new ArrayList<>(); response.forEach(row -> result.add(row.path(field).asText())); return result;
    }
}
