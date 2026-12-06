package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.controller.CustomerController;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CustomerHistoryService;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.service.CustomerPhotoThumbService;
import com.scrapmetalrecycling.service.CustomerService;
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
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Real PG15/Flyway, Customer/Slip mappers, CustomerService, HTTP and signed JWT.
 * MyBatis and the JDBC archive reader share one rollback-only fixture connection.
 * Synthetic archives and their DDL also roll back; no Spring context or scheduler,
 * existing database, baseline migration edit, or external service is involved. */
@Testcontainers(disabledWithoutDocker = true)
class CustomerQuantityAnalysisIntegrationTest {
    private static final String PATH = "/api/customers";
    private static final String PRODUCT = "顧客数量試験・銅";
    private static final String ARCHIVE = "archive_20260901";
    private static final String OLDER = "archive_20260801";
    private static final LocalDateTime NOW = LocalDateTime.of(2026, 9, 6, 10, 0);
    private static final LocalDateTime OLD = LocalDateTime.of(2026, 8, 15, 10, 0);
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .setSerializationInclusion(JsonInclude.Include.NON_NULL);
    private static final JwtUtil JWT = new JwtUtil("customer-quantity-test-only-0123456789abcdef", 3_600_000L);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("customer_quantity_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private MockMvc mvc;
    private long owner;
    private int slipNumber;
    private long itemNumber;
    private Map<String, Integer> lineNumbers;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("customer-quantity", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        configuration.addMapper(SlipMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void beginRollbackFixture() throws Exception {
        session = factory.openSession(false);
        // Only this class's disposable migrated database. Archive DDL from each test rolls back.
        execute("DELETE FROM slips");
        slipNumber = 970_000;
        itemNumber = 1_900_000;
        lineNumbers = new LinkedHashMap<>();
        owner = customer("顧客数量試験・本人");
        JdbcTemplate jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        CustomerService service = new CustomerService(session.getMapper(CustomerMapper.class),
                session.getMapper(SlipMapper.class), session.getMapper(CustomerFormerIdentityMapper.class), new com.scrapmetalrecycling.mapper.CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(new CustomerController(service, mock(CustomerMergeService.class),
                mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class)))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(JSON))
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
    void emptyCustomerReturnsExplicitEmptyQuantityWithoutInventingArchiveOrTransactions() throws Exception {
        JsonNode detail = detail();
        quantities(detail, 0, 0);
        coverage(detail, 0, 0, "0", true);
        number(detail, "totalTransactions", "0");
        number(detail, "totalAmount", "0");
        number(detail, "totalWeight", "0");
        assertThat(detail.path("monthlyTrend").isEmpty()).isTrue();
        assertThat(detail.path("productComposition").isEmpty()).isTrue();
        assertThat(detail.path("topProducts").isEmpty()).isTrue();
        JsonNode transactions = transactions(0, 20);
        number(transactions, "total", "0");
        assertThat(transactions.path("list").isEmpty()).isTrue();
    }

    @Test
    void snapshotUnitsNetWeightAndLineNumeratorsPreserveLegacyHeaderMoneyAndReadOnlyState() throws Exception {
        long master = insertId("INSERT INTO products(name,unit_price,unit,category) VALUES (?,999,'台','現在分類') RETURNING id", PRODUCT);
        long slip = slip(NOW, owner, "PURCHASE", "PRINTED", false, "10", "999", "7777");
        item(slip, PRODUCT, "kg", "10", "1000");
        item(slip, PRODUCT, " kg ", "-2", "-100");
        item(slip, PRODUCT, "本", "3", "1000");
        item(slip, PRODUCT, "kg", "0", "500");
        item(slip, PRODUCT, null, "5", "200");
        item(slip, PRODUCT, "　", "0", "70");
        item(slip, PRODUCT, "kg", null, "30");
        execute("UPDATE slip_items SET product_id=? WHERE slip_id=?", master, slip);
        execute("INSERT INTO cash_ledger_entries(entry_date,slip_id,slip_no,amount,payment_method) "
                + "SELECT '2026-09-06',id,slip_no,7777,'CASH' FROM slips WHERE id=?", slip);
        String before = financialState();
        JsonNode detail = detail();
        JsonNode month = month(detail, "2026-09");
        JsonNode product = product(detail, PRODUCT);
        for (JsonNode row : List.of(detail, month, product, detail.path("topProducts").get(0),
                transactions(0, 20).path("list").get(0))) {
            quantities(row, 0, 0, "kg", "13", "本", "3");
        }
        number(detail, "totalTransactions", "1");
        number(detail, "totalWeight", "999");
        number(detail, "totalAmount", "7777");
        number(month, "txCount", "1");
        number(month, "totalWeight", "999");
        number(month, "totalAmount", "7777");
        number(product, "txCount", "7");
        number(product, "totalWeight", "16");
        number(product, "totalAmount", "2700");
        groups(product, "INCLUSIVE");
        average(product, "INCLUSIVE", "kg", "13", "1100", "84.62");
        average(product, "INCLUSIVE", "本", "3", "1000", "333.33");
        excluded(product, "INCLUSIVE", "600", "0");
        assertThat(financialState()).as("all customer reads leave money, cached statistics and ledger unchanged").isEqualTo(before);
    }

    @Test
    void theSameUnitKeepsPurchaseInclusiveSaleExclusiveAndLegacySaleInclusiveSeparate() throws Exception {
        long purchase = slip(NOW, owner, "PURCHASE", "PRINTED", false, "10", "1", "110");
        long sale = slip(NOW.plusHours(1), owner, "SALE", "PRINTED", false, "10", "2", "220");
        long oldSale = slip(OLD, owner, "SALE", "PRINTED", false, null, "3", "330");
        item(purchase, PRODUCT, "kg", "1", "110");
        item(sale, PRODUCT, "kg", "2", "200");
        item(oldSale, PRODUCT, "kg", "3", "330");
        JsonNode detail = detail();
        quantities(detail, 0, 0, "kg", "6");
        number(detail, "totalAmount", "660");
        number(detail, "totalTransactions", "3");
        JsonNode product = product(detail, PRODUCT);
        number(product, "totalAmount", "640");
        groups(product, "INCLUSIVE", "EXCLUSIVE");
        average(product, "INCLUSIVE", "kg", "4", "440", "110");
        average(product, "EXCLUSIVE", "kg", "2", "200", "100");
    }

    @Test
    void zeroFeesAndUnknownAmountsRemainDisjointInsideEachTaxBasis() throws Exception {
        long purchase = slip(NOW, owner, "PURCHASE", "PRINTED", false, "10", "5", "999");
        item(purchase, PRODUCT, "kg", "3", "330");
        item(purchase, PRODUCT, "kg", "0", "70");
        item(purchase, PRODUCT, null, "2", "40");
        long sale = slip(NOW, owner, "SALE", "PRINTED", true, "0", "4", "888");
        item(sale, PRODUCT, "kg", "2", "200");
        item(sale, PRODUCT, null, "0", "50");
        item(sale, PRODUCT, "　", null, "20");
        item(sale, PRODUCT, " ", "2", "30");
        JsonNode product = product(detail(), PRODUCT);
        quantities(product, 0, 0, "kg", "9");
        average(product, "INCLUSIVE", "kg", "5", "370", "74");
        average(product, "EXCLUSIVE", "kg", "4", "230", "57.5");
        excluded(product, "INCLUSIVE", "70", "0");
        excluded(product, "EXCLUSIVE", "70", "0");
    }

    @Test
    void negativeAndCancelledQuantityUnitsStayPresentButNeverProduceAPositiveAverage() throws Exception {
        long slip = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "-2", "1234");
        item(slip, PRODUCT, "kg", "1", "100");
        item(slip, PRODUCT, "kg", "-3", "-210");
        item(slip, PRODUCT, "本", "2", "100");
        item(slip, PRODUCT, "本", "-2", "-80");
        item(slip, PRODUCT, "台", "0", "999");
        JsonNode product = product(detail(), PRODUCT);
        quantities(product, 0, 0, "kg", "-2", "本", "0", "台", "0");
        average(product, "INCLUSIVE", "kg", "-2", "-110", null);
        average(product, "INCLUSIVE", "本", "0", "20", null);
        average(product, "INCLUSIVE", "台", "0", "0", null);
        excluded(product, "INCLUSIVE", "999", "0");
    }

    @Test
    void averageRoundsHalfUpToTwoDecimalsAndDoesNotAverageIndividualLinePrices() throws Exception {
        long slip = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "203", "9999");
        item(slip, PRODUCT, "kg", "1", "1");
        item(slip, PRODUCT, "kg", "199", "200");
        item(slip, PRODUCT, "本", "3", "1000");
        JsonNode product = product(detail(), PRODUCT);
        average(product, "INCLUSIVE", "kg", "200", "201", "1.01");
        average(product, "INCLUSIVE", "本", "3", "1000", "333.33");
    }

    @Test
    void allApprovedWhitespaceTrimsButUnknownRowsDoNotCancelEachOther() throws Exception {
        long slip = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "7", "1");
        for (String whitespace : List.of(" ", "\t", "\n", "\r", "\f", "\u000b", "　")) {
            item(slip, PRODUCT, whitespace + "kg" + whitespace, "1", "1");
            item(slip, PRODUCT, whitespace, "2", "1");
            item(slip, PRODUCT, whitespace, "-2", "-1");
            item(slip, PRODUCT, whitespace, "0", "3");
        }
        JsonNode detail = detail();
        quantities(detail, 0, 0, "kg", "7");
        quantities(product(detail, PRODUCT), 0, 0, "kg", "7");
        excluded(product(detail, PRODUCT), "INCLUSIVE", "21", "0");
    }

    @Test
    void onlyNonzeroHeadersWithoutAnyDetailCountAsMissing() throws Exception {
        long missing = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "9", "900");
        slip(NOW.plusMinutes(1), owner, "PURCHASE", "PRINTED", false, null, "0", "50");
        long existingZero = slip(NOW.plusMinutes(2), owner, "PURCHASE", "PRINTED", false, null, "8", "80");
        item(existingZero, PRODUCT, null, "0", "80");
        JsonNode detail = detail();
        quantities(detail, 0, 1, "kg", "0");
        quantities(month(detail, "2026-09"), 0, 1, "kg", "0");
        quantities(product(detail, PRODUCT), 0, 0, "kg", "0");
        quantities(idRow(transactions(0, 20).path("list"), missing), 0, 1);
        quantities(idRow(transactions(0, 20).path("list"), existingZero), 0, 0, "kg", "0");
        number(detail, "totalWeight", "17");
        number(detail, "totalTransactions", "3");
    }

    @Test
    void monthlyRowsStayPublicOnlyInCalendarOrderWhileDetailIncludesArchive() throws Exception {
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, owner, OLD, "PURCHASE", "PRINTED", false, "10", "50", "500");
        archivedItem(ARCHIVE, 1, PRODUCT, "本", "7", "500");
        baseline(owner, 1, "500", "50");
        long december = slip(LocalDateTime.of(2025, 12, 31, 23, 59), owner, "PURCHASE", "PRINTED", false, null, "1", "10");
        long january = slip(LocalDateTime.of(2026, 1, 1, 0, 0), owner, "PURCHASE", "PRINTED", false, null, "2", "20");
        long september = slip(NOW, owner, "SALE", "PRINTED", false, "10", "3", "33");
        item(december, PRODUCT, "kg", "1", "10");
        item(january, PRODUCT, "本", "2", "20");
        item(september, PRODUCT, "kg", "3", "30");
        JsonNode detail = detail();
        assertThat(texts(detail.path("monthlyTrend"), "month")).containsExactly("2025-12", "2026-01", "2026-09");
        quantities(month(detail, "2025-12"), 0, 0, "kg", "1");
        quantities(month(detail, "2026-01"), 0, 0, "本", "2");
        quantities(month(detail, "2026-09"), 0, 0, "kg", "3");
        quantities(detail, 0, 0, "kg", "4", "本", "9");
        quantities(product(detail, PRODUCT), 0, 0, "kg", "4", "本", "2");
        number(detail, "totalTransactions", "4");
        number(detail, "totalWeight", "56");
        number(detail, "totalAmount", "563");
        number(transactions(0, 20), "total", "3");
    }

    @Test
    void legacyProductAmountRankingTopFiveAndLineCountsRemainUnchanged() throws Exception {
        long slip = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "100", "9999");
        for (int i = 1; i <= 6; i++) item(slip, "品目" + i, "kg", "1", Integer.toString(i * 100));
        item(slip, "品目6", "本", "2", "50");
        JsonNode detail = detail();
        assertThat(texts(detail.path("productComposition"), "productName")).containsExactly("品目6", "品目5", "品目4", "品目3", "品目2", "品目1");
        assertThat(texts(detail.path("topProducts"), "productName")).containsExactly("品目6", "品目5", "品目4", "品目3", "品目2");
        JsonNode first = detail.path("productComposition").get(0);
        number(first, "txCount", "2");
        number(first, "totalAmount", "650");
        number(first, "totalWeight", "3");
        quantities(first, 0, 0, "kg", "1", "本", "2");
        assertThat(detail.path("topProducts").get(0)).isEqualTo(first);
        number(detail, "totalTransactions", "1");
    }

    @Test
    void nullProductAndLiteralNullNameKeepSeparateRawGroupsDespiteLegacyDisplayCollision() throws Exception {
        long slip = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "5", "500");
        item(slip, null, "kg", "2", "300");
        item(slip, "null", "本", "3", "200");
        JsonNode detail = detail();
        JsonNode products = detail.path("productComposition");
        assertThat(products.size()).isEqualTo(2);
        // The old DTO stringifies SQL NULL; attachment must happen before that lossy conversion.
        assertThat(texts(products, "productName")).containsExactly("null", "null");
        number(products.get(0), "totalAmount", "300");
        quantities(products.get(0), 0, 0, "kg", "2");
        quantities(products.get(1), 0, 0, "本", "3");
        average(products.get(0), "INCLUSIVE", "kg", "2", "300", "150");
        average(products.get(1), "INCLUSIVE", "本", "3", "200", "66.67");
        quantities(detail, 0, 0, "kg", "2", "本", "3");
    }

    static Stream<Arguments> states() {
        return Stream.of(
                Arguments.of("PURCHASE", "PRINTED", false, true),
                Arguments.of("SALE", "PRINTED", false, true),
                Arguments.of("SALE", "SAVED", true, false),
                Arguments.of("PURCHASE", "SAVED", false, false),
                Arguments.of("PURCHASE", "VOID", false, false),
                Arguments.of("SALE", "VOID", true, false),
                Arguments.of(null, null, false, false),
                Arguments.of(null, "PRINTED", false, true));
    }

    @ParameterizedTest(name = "public/archive stats {0}/{1}/confirmed={2}, history always includes public")
    @MethodSource("states")
    void statisticsUseEstablishedStatusPredicateWhileHistoryKeepsEveryPublicStatus(
            String type, String state, boolean confirmed, boolean included) throws Exception {
        long current = slip(NOW, owner, type, state, confirmed, "10", "2", "200");
        item(current, PRODUCT, "kg", "2", "180");
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, owner, OLD, type, state, confirmed, "10", "3", "300");
        archivedItem(ARCHIVE, 1, PRODUCT, "本", "3", "270");
        baseline(owner, included ? 1 : 0, included ? "300" : "0", included ? "3" : "0");
        JsonNode detail = detail();
        number(detail, "totalTransactions", included ? "2" : "0");
        number(detail, "totalAmount", included ? "500" : "0");
        number(detail, "totalWeight", included ? "5" : "0");
        coverage(detail, included ? 1 : 0, included ? 1 : 0, included ? "3" : "0", true);
        if (included) {
            quantities(detail, 0, 0, "kg", "2", "本", "3");
            quantities(month(detail, "2026-09"), 0, 0, "kg", "2");
            quantities(product(detail, PRODUCT), 0, 0, "kg", "2");
            groups(product(detail, PRODUCT), "SALE".equals(type) ? "EXCLUSIVE" : "INCLUSIVE");
        } else {
            quantities(detail, 0, 0);
            assertThat(detail.path("monthlyTrend").isEmpty()).isTrue();
            assertThat(detail.path("productComposition").isEmpty()).isTrue();
        }
        JsonNode history = transactions(0, 20);
        number(history, "total", "1");
        quantities(history.path("list").get(0), 0, 0, "kg", "2");
    }

    @Test
    void historyUsesOnlyItsCurrentPageAndPreservesLegacyFieldsAndDateOrder() throws Exception {
        long oldest = slip(NOW.minusDays(2), owner, "PURCHASE", "PRINTED", false, null, "91", "901");
        long middle = slip(NOW.minusDays(1), owner, "PURCHASE", "VOID", false, null, "92", "902");
        long newest = slip(NOW, owner, "SALE", "SAVED", true, "10", "93", "903");
        item(oldest, PRODUCT, "kg", "1", "100");
        item(middle, PRODUCT, "本", "2", "200");
        item(newest, PRODUCT, null, "3", "300");
        execute("UPDATE slips SET customer_name='伝票時点名',plate_no='1234',operator_name='記録者',remarks='旧摘要' WHERE id=?", newest);
        JsonNode first = transactions(0, 2);
        number(first, "total", "3");
        assertThat(ids(first.path("list"))).containsExactly(newest, middle);
        JsonNode row = first.path("list").get(0);
        quantities(row, 0, 0, "kg", "3");
        number(row, "totalNetWeight", "93");
        number(row, "totalAmount", "903");
        assertThat(row.path("transactionDate").asText()).startsWith("2026-09-06T10:00");
        assertThat(row.path("customerName").asText()).isEqualTo("伝票時点名");
        assertThat(row.path("plateNo").asText()).isEqualTo("1234");
        assertThat(row.path("operatorName").asText()).isEqualTo("記録者");
        assertThat(row.path("remarks").asText()).isEqualTo("旧摘要");
        quantities(first.path("list").get(1), 0, 0, "本", "2");
        JsonNode second = transactions(1, 2);
        assertThat(ids(second.path("list"))).containsExactly(oldest);
        quantities(second.path("list").get(0), 0, 0, "kg", "1");
        JsonNode afterLast = transactions(2, 2);
        number(afterLast, "total", "3");
        assertThat(afterLast.path("list").isEmpty()).isTrue();
    }

    @Test
    void exactCustomerIdentityPreventsSameNameAndAnonymousPublicRowsFromLeaking() throws Exception {
        long other = customer("顧客数量試験・本人");
        long mine = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "1", "100");
        long theirs = slip(NOW, other, "PURCHASE", "PRINTED", false, null, "9", "900");
        long anonymous = slip(NOW, null, "PURCHASE", "PRINTED", false, null, "8", "800");
        item(mine, PRODUCT, "kg", "1", "100");
        item(theirs, PRODUCT, "本", "9", "900");
        item(anonymous, PRODUCT, "台", "8", "800");
        execute("UPDATE slips SET customer_name='同じ控え名'");
        quantities(detail(), 0, 0, "kg", "1");
        assertThat(ids(transactions(0, 20).path("list"))).containsExactly(mine);
        quantities(detail(other), 0, 0, "本", "9");
    }

    @Test
    void customerRenamingDoesNotBreakPublicOrArchiveIdentity() throws Exception {
        long slip = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "1", "100");
        item(slip, PRODUCT, "kg", "1", "100");
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, owner, OLD, "PURCHASE", "PRINTED", false, null, "2", "200");
        archivedItem(ARCHIVE, 1, PRODUCT, "本", "2", "200");
        baseline(owner, 1, "200", "2");
        execute("UPDATE customers SET name='現在の新名称' WHERE id=?", owner);
        JsonNode detail = detail();
        assertThat(detail.path("name").asText()).isEqualTo("現在の新名称");
        quantities(detail, 0, 0, "kg", "1", "本", "2");
        coverage(detail, 1, 1, "2", true);
    }

    @Test
    void archiveDetailsAddOnlyTheirRecordedUnitsNotLegacyHeaderWeightOrCurrentMaster() throws Exception {
        long master = insertId("INSERT INTO products(name,unit_price,unit) VALUES (?,999,'台') RETURNING id", PRODUCT);
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, owner, OLD, "PURCHASE", "PRINTED", false, null, "999", "9999");
        archivedItem(ARCHIVE, 1, PRODUCT, "kg", "10", "1000");
        archivedItem(ARCHIVE, 1, PRODUCT, "本", "2", "200");
        archivedItem(ARCHIVE, 1, null, null, "3", "300");
        archivedItem(ARCHIVE, 1, PRODUCT, "　", "0", "40");
        execute("UPDATE " + ARCHIVE + ".slip_items SET product_id=?", master);
        baseline(owner, 1, "9999", "999");
        String before = financialState();
        JsonNode detail = detail();
        quantities(detail, 0, 0, "kg", "13", "本", "2");
        coverage(detail, 1, 1, "999", true);
        number(detail, "totalWeight", "999");
        number(detail, "totalAmount", "9999");
        number(detail, "archivedTransactions", "1");
        assertThat(detail.path("monthlyTrend").isEmpty()).isTrue();
        assertThat(detail.path("productComposition").isEmpty()).isTrue();
        assertThat(transactions(0, 20).path("list").isEmpty()).isTrue();
        assertThat(financialState()).isEqualTo(before);
    }

    @Test
    void matchingSlipAndItemIdsInTwoArchivesAndPublicNeverCrossJoin() throws Exception {
        long current = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "1", "100");
        item(current, PRODUCT, "kg", "1", "100");
        for (String schema : List.of(ARCHIVE, OLDER)) archive(schema, true);
        archivedSlip(ARCHIVE, current, owner, OLD, "PURCHASE", "PRINTED", false, null, "2", "200");
        archivedSlip(OLDER, current, owner, OLD.minusMonths(1), "SALE", "PRINTED", false, "10", "3", "330");
        archivedItem(ARCHIVE, current, PRODUCT, "本", "2", "200");
        archivedItem(OLDER, current, PRODUCT, "台", "3", "300");
        execute("UPDATE " + ARCHIVE + ".slip_items SET id=42");
        execute("UPDATE " + OLDER + ".slip_items SET id=42");
        baseline(owner, 2, "530", "5");
        JsonNode detail = detail();
        quantities(detail, 0, 0, "kg", "1", "本", "2", "台", "3");
        coverage(detail, 2, 2, "5", true);
        number(detail, "totalTransactions", "3");
        number(detail, "totalAmount", "630");
        quantities(product(detail, PRODUCT), 0, 0, "kg", "1");
    }

    @Test
    void archiveMergeChainResolvesToTheSameSurvivorAsV79WithoutNameFallback() throws Exception {
        long source = customer("古い本人");
        long intermediate = customer("途中の本人");
        long sameNameStranger = customer("古い本人");
        execute("UPDATE customers SET merged_into_customer_id=? WHERE id=?", intermediate, source);
        execute("UPDATE customers SET merged_into_customer_id=? WHERE id=?", owner, intermediate);
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, source, OLD, "PURCHASE", "PRINTED", false, null, "2", "200");
        archivedSlip(ARCHIVE, 2, intermediate, OLD, "SALE", "PRINTED", false, "10", "3", "330");
        archivedSlip(ARCHIVE, 3, sameNameStranger, OLD, "PURCHASE", "PRINTED", false, null, "99", "9900");
        archivedItem(ARCHIVE, 1, PRODUCT, "kg", "2", "200");
        archivedItem(ARCHIVE, 2, PRODUCT, "本", "3", "300");
        archivedItem(ARCHIVE, 3, PRODUCT, "台", "99", "9900");
        // Fixture-only baseline setup uses the real migration function as the existing identity oracle.
        queryText("SELECT recompute_customer_archived_baseline()::text");
        session.clearCache();
        String before = financialState();
        quantities(detail(), 0, 0, "kg", "2", "本", "3");
        coverage(detail(), 2, 2, "5", true);
        quantities(detail(source), 0, 0);
        coverage(detail(source), 0, 0, "0", true);
        quantities(detail(sameNameStranger), 0, 0, "台", "99");
        assertThat(financialState()).as("reader does not rerun or mutate baseline recomputation").isEqualTo(before);
    }

    @Test
    void archiveResolutionUsesTheSameDepthTenCutoffAsTheBaselineFunction() throws Exception {
        List<Long> chain = new ArrayList<>();
        for (int i = 0; i < 13; i++) chain.add(customer("連鎖" + i));
        for (int i = 0; i < chain.size() - 1; i++) execute("UPDATE customers SET merged_into_customer_id=? WHERE id=?", chain.get(i + 1), chain.get(i));
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, chain.get(0), OLD, "PURCHASE", "PRINTED", false, null, "2", "200");
        archivedItem(ARCHIVE, 1, PRODUCT, "本", "2", "200");
        queryText("SELECT recompute_customer_archived_baseline()::text");
        session.clearCache();
        // V79 seeds the first hop at depth 0, then recurses ten times: index 11, not terminal 12.
        coverage(detail(chain.get(11)), 1, 1, "2", true);
        quantities(detail(chain.get(11)), 0, 0, "本", "2");
        coverage(detail(chain.get(12)), 0, 0, "0", true);
        quantities(detail(chain.get(12)), 0, 0);
    }

    @Test
    void orphanAndNullArchiveCustomerIdsDoNotEnterNamedCustomersEvenWithMatchingSnapshots() throws Exception {
        archive(ARCHIVE, true);
        for (long id : List.of(1L, 2L, 3L)) {
            Long customer = id == 1 ? Long.valueOf(owner) : id == 2 ? null : Long.valueOf(8_888_888_888L);
            archivedSlip(ARCHIVE, id, customer, OLD, "PURCHASE", "PRINTED", false, null, "1", "100");
            archivedItem(ARCHIVE, id, PRODUCT, id == 1 ? "kg" : "台", "1", "100");
        }
        execute("UPDATE " + ARCHIVE + ".slips SET customer_name='顧客数量試験・本人'");
        baseline(owner, 1, "100", "1");
        quantities(detail(), 0, 0, "kg", "1");
        coverage(detail(), 1, 1, "1", true);
    }

    @Test
    void onlyDateNamedArchiveSchemasBelongToTheBaselineScope() throws Exception {
        for (String schema : List.of("archive_backup", "archive_2026091", "archive_20260901_extra")) {
            archive(schema, true);
            archivedSlip(schema, 1, owner, OLD, "PURCHASE", "PRINTED", false, null, "9", "900");
            archivedItem(schema, 1, PRODUCT, "台", "9", "900");
        }
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, owner, OLD, "PURCHASE", "PRINTED", false, null, "1", "100");
        archivedItem(ARCHIVE, 1, PRODUCT, "kg", "1", "100");
        baseline(owner, 1, "100", "1");
        quantities(detail(), 0, 0, "kg", "1");
        coverage(detail(), 1, 1, "1", true);
    }

    @Test
    void archiveWithoutItemsTableCountsOnlyNonzeroHeadersAsMissingButMatchesBothHeaders() throws Exception {
        archive(ARCHIVE, false);
        archivedSlip(ARCHIVE, 1, owner, OLD, "PURCHASE", "PRINTED", false, null, "7", "700");
        archivedSlip(ARCHIVE, 2, owner, OLD, "PURCHASE", "PRINTED", false, null, "0", "50");
        baseline(owner, 2, "750", "7");
        JsonNode detail = detail();
        quantities(detail, 0, 1);
        coverage(detail, 2, 2, "7", true);
        number(detail, "totalWeight", "7");
        number(detail, "totalAmount", "750");
    }

    @Test
    void archiveWithoutUnitColumnCountsDetailsByTheKgOrHonRule() throws Exception {
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, owner, OLD, "PURCHASE", "PRINTED", false, null, "9", "999");
        archivedItem(ARCHIVE, 1, PRODUCT, "kg", "2", "200");
        archivedItem(ARCHIVE, 1, PRODUCT, "本", "-1", "-100");
        archivedItem(ARCHIVE, 1, PRODUCT, null, "0", "30");
        archivedItem(ARCHIVE, 1, null, null, null, "40");
        execute("ALTER TABLE " + ARCHIVE + ".slip_items DROP COLUMN unit");
        baseline(owner, 1, "999", "9");
        quantities(detail(), 0, 0, "kg", "1");
        coverage(detail(), 1, 1, "9", true);
    }

    @Test
    void missingArchiveCannotReinterpretAStoredBaselineAsKilogramsOrInventMissingRowCounts() throws Exception {
        long current = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "5", "500");
        item(current, PRODUCT, "本", "2", "200");
        baseline(owner, 4, "12345", "6789");
        String before = financialState();
        JsonNode detail = detail();
        quantities(detail, 0, 0, "本", "2");
        coverage(detail, 4, 0, "6789", false);
        number(detail, "totalWeight", "6794");
        number(detail, "totalAmount", "12845");
        number(detail, "totalTransactions", "5");
        assertThat(financialState()).isEqualTo(before);
    }

    @Test
    void schemaWithoutSlipsDoesNotClaimCoverageFromItsUnattachedItems() throws Exception {
        archive(ARCHIVE, true);
        archivedItem(ARCHIVE, 42, PRODUCT, "kg", "99", "9900");
        execute("DROP TABLE " + ARCHIVE + ".slips");
        baseline(owner, 1, "123", "456");
        quantities(detail(), 0, 0);
        coverage(detail(), 1, 0, "456", false);
    }

    @Test
    void fewerMatchedArchiveHeadersProducePartialCoverageWithoutScalingKnownQuantities() throws Exception {
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, owner, OLD, "PURCHASE", "PRINTED", false, null, "10", "1000");
        archivedItem(ARCHIVE, 1, PRODUCT, "本", "2", "200");
        baseline(owner, 3, "3000", "30");
        JsonNode detail = detail();
        coverage(detail, 3, 1, "30", false);
        quantities(detail, 0, 0, "本", "2");
        number(detail, "totalTransactions", "3");
        number(detail, "totalAmount", "3000");
        number(detail, "totalWeight", "30");
    }

    @Test
    void moreRawArchiveHeadersThanTheBaselineAlsoRemainExplicitlyIncomplete() throws Exception {
        archive(ARCHIVE, true);
        archivedSlip(ARCHIVE, 1, owner, OLD, "PURCHASE", "PRINTED", false, null, "2", "200");
        archivedSlip(ARCHIVE, 2, owner, OLD, "PURCHASE", "PRINTED", false, null, "3", "300");
        archivedItem(ARCHIVE, 1, PRODUCT, "kg", "2", "200");
        archivedItem(ARCHIVE, 2, PRODUCT, "本", "3", "300");
        baseline(owner, 1, "200", "2");
        JsonNode detail = detail();
        coverage(detail, 1, 2, "2", false);
        quantities(detail, 0, 0, "kg", "2", "本", "3");
        number(detail, "totalTransactions", "1");
        number(detail, "totalAmount", "200");
    }

    @Test
    void basicCustomerDtoKeepsItsExistingCachedAmountAndCountRatherThanUsingDetailLineTotals() throws Exception {
        execute("UPDATE customers SET total_transactions=44,total_amount=12345 WHERE id=?", owner);
        long slip = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "9", "900");
        item(slip, PRODUCT, "本", "2", "200");
        JsonNode basic = response(request("/" + owner, "OPERATOR"));
        number(basic, "totalTransactions", "44");
        number(basic, "totalAmount", "12345");
        JsonNode detail = detail();
        number(detail, "totalTransactions", "1");
        number(detail, "totalAmount", "900");
        quantities(detail, 0, 0, "本", "2");
        assertThat(response(request("/" + owner, "OPERATOR"))).isEqualTo(basic);
    }

    @ParameterizedTest(name = "real JWT ADMIN/OPERATOR/anonymous for customer {0}")
    @ValueSource(strings = {"detail", "transactions"})
    void quantityEndpointsRemainAccessibleToBothRolesAndRequireValidJwt(String endpoint) throws Exception {
        long slip = slip(NOW, owner, "PURCHASE", "PRINTED", false, null, "1", "100");
        item(slip, PRODUCT, "本", "1", "100");
        String suffix = "/" + owner + "/" + endpoint;
        JsonNode admin = response(request(suffix, "ADMIN"));
        JsonNode operator = response(request(suffix, "OPERATOR"));
        assertThat(operator).isEqualTo(admin);
        quantities(endpoint.equals("detail") ? operator : operator.path("list").get(0), 0, 0, "本", "1");
        mvc.perform(request(suffix, null)).andExpect(status().isUnauthorized());
        mvc.perform(request(suffix, null).header("Authorization", "Bearer forged")).andExpect(status().isUnauthorized());
        mvc.perform(request(suffix, null).header("Authorization", "Bearer " + JWT.generateToken(7L, "旧epoch", "ADMIN", 0L)))
                .andExpect(status().isUnauthorized());
    }

    private JsonNode detail() throws Exception { return detail(owner); }

    private JsonNode detail(long id) throws Exception {
        return response(request("/" + id + "/detail", "ADMIN"));
    }

    private JsonNode transactions(int page, int size) throws Exception {
        return response(request("/" + owner + "/transactions", "ADMIN")
                .param("page", Integer.toString(page)).param("size", Integer.toString(size)));
    }

    private MockHttpServletRequestBuilder request(String suffix, String role) {
        var request = get(PATH + suffix).contextPath("/api");
        if (role != null) request.header("Authorization", "Bearer " + JWT.generateToken(7L, "顧客数量試験", role, 1L));
        return request;
    }

    private JsonNode response(MockHttpServletRequestBuilder request) throws Exception {
        return JSON.readTree(mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
    }

    private JsonNode product(JsonNode detail, String product) { return named(detail.path("productComposition"), "productName", product); }
    private JsonNode month(JsonNode detail, String month) { return named(detail.path("monthlyTrend"), "month", month); }

    private JsonNode named(JsonNode rows, String field, String value) {
        assertThat(rows.isArray()).as(field + " rows").isTrue();
        for (JsonNode row : rows) if (Objects.equals(row.path(field).isTextual() ? row.path(field).asText() : null, value)) return row;
        throw new AssertionError("Missing " + field + "=" + value + " in " + rows);
    }

    private List<String> texts(JsonNode rows, String field) {
        List<String> values = new ArrayList<>();
        rows.forEach(row -> values.add(row.path(field).asText()));
        return values;
    }

    private List<Long> ids(JsonNode rows) {
        List<Long> ids = new ArrayList<>();
        rows.forEach(row -> ids.add(row.path("id").asLong()));
        return ids;
    }

    private JsonNode idRow(JsonNode rows, long id) {
        for (JsonNode row : rows) if (row.path("id").asLong() == id) return row;
        throw new AssertionError("Missing slip " + id);
    }

    private void quantities(JsonNode owner, long unknown, long missing, String... units) {
        JsonNode breakdown = owner.path("quantityBreakdown");
        assertThat(breakdown.isObject()).as("quantityBreakdown on %s", owner).isTrue();
        number(breakdown, "unknownUnitRows", Long.toString(unknown));
        number(breakdown, "missingDetailSlips", Long.toString(missing));
        JsonNode rows = breakdown.path("quantities");
        assertThat(rows.isArray()).isTrue();
        assertThat(rows.size()).as("unit count").isEqualTo(units.length / 2);
        for (int i = 0; i < units.length; i += 2) number(named(rows, "unit", units[i]), "quantity", units[i + 1]);
    }

    private void coverage(JsonNode detail, long baseline, long matched, String legacy, boolean complete) {
        JsonNode coverage = detail.path("archivedQuantityCoverage");
        assertThat(coverage.isObject()).isTrue();
        number(coverage, "baselineTransactions", Long.toString(baseline));
        number(coverage, "matchedTransactions", Long.toString(matched));
        number(coverage, "legacyTotalQuantity", legacy);
        assertThat(coverage.path("complete").isBoolean()).isTrue();
        assertThat(coverage.path("complete").asBoolean()).isEqualTo(complete);
    }

    private void groups(JsonNode product, String... bases) {
        assertThat(product.path("taxBasisGroups").isArray()).isTrue();
        assertThat(texts(product.path("taxBasisGroups"), "taxBasis")).containsExactlyInAnyOrder(bases);
    }

    private void average(JsonNode product, String basis, String unit, String quantity, String amount, String avg) {
        JsonNode group = named(product.path("taxBasisGroups"), "taxBasis", basis);
        JsonNode row = named(group.path("unitAverages"), "unit", unit);
        number(row, "quantity", quantity);
        number(row, "amountWithQuantity", amount);
        if (avg == null) assertThat(row.path("avgUnitPrice").isNull() || row.path("avgUnitPrice").isMissingNode()).isTrue();
        else number(row, "avgUnitPrice", avg);
    }

    private void excluded(JsonNode product, String basis, String zero, String unknown) {
        JsonNode values = named(product.path("taxBasisGroups"), "taxBasis", basis).path("excludedAmounts");
        number(values, "zeroQuantityAmount", zero);
        number(values, "unknownUnitAmount", unknown);
    }

    private void number(JsonNode row, String field, String value) {
        assertThat(row.path(field).isNumber()).as("%s is numeric on %s", field, row).isTrue();
        assertThat(row.path(field).decimalValue()).as(field).isEqualByComparingTo(value);
    }

    private long customer(String name) throws Exception {
        return insertId("INSERT INTO customers(name,region) VALUES (?,'顧客数量試験') RETURNING id", name);
    }

    private long slip(LocalDateTime at, Long customer, String type, String state, boolean confirmed,
                      String rate, String weight, String amount) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,slip_type,status,"
                        + "sale_confirmed_at,tax_rate,total_net_weight,total_amount,tax_amount) VALUES (?,?,?,?,?,?,?,?,?,?,0) RETURNING id",
                ++slipNumber, at, customer, "伝票時点名", type, state, confirmed ? at : null,
                decimal(rate), decimal(weight), decimal(amount));
    }

    private void item(long slip, String product, String unit, String net, String amount) throws Exception {
        archivedItem("public", slip, product, unit, net, amount);
    }

    private void archive(String schema, boolean withItems) throws Exception {
        execute("CREATE SCHEMA " + schema);
        execute("CREATE TABLE " + schema + ".slips AS TABLE public.slips WITH NO DATA");
        if (withItems) execute("CREATE TABLE " + schema + ".slip_items AS TABLE public.slip_items WITH NO DATA");
    }

    private void archivedSlip(String schema, long id, Long customer, LocalDateTime at, String type, String state,
                              boolean confirmed, String rate, String weight, String amount) throws Exception {
        execute("INSERT INTO " + schema + ".slips(id,slip_no,transaction_date,customer_id,customer_name,slip_type,status,"
                        + "sale_confirmed_at,tax_rate,total_net_weight,total_amount,tax_amount) VALUES (?,?,?,?,?,?,?,?,?,?,?,0)",
                id, ++slipNumber, at, customer, "帰属確認用の控え名", type, state, confirmed ? at : null,
                decimal(rate), decimal(weight), decimal(amount));
    }

    private void archivedItem(String schema, long slip, String product, String unit, String net, String amount) throws Exception {
        execute("INSERT INTO " + schema + ".slip_items(id,slip_id,line_no,product_name,category,unit,gross_weight,net_weight,unit_price,amount) "
                        + "VALUES (?,?,?,?,?,?,0,?,123,?)", ++itemNumber, slip,
                lineNumbers.merge(schema + "/" + slip, 1, Integer::sum), product, "記録時分類", unit, decimal(net), decimal(amount));
    }

    private void baseline(long customer, int count, String amount, String weight) throws Exception {
        execute("UPDATE customers SET archived_transactions=?,archived_amount=?,archived_net_weight=?,"
                        + "archived_first_transaction_at=?,archived_last_transaction_at=? WHERE id=?",
                count, decimal(amount), decimal(weight), count > 0 ? OLD : null, count > 0 ? OLD : null, customer);
    }

    private BigDecimal decimal(String value) { return value == null ? null : new BigDecimal(value); }

    private String financialState() throws Exception {
        return queryText("SELECT jsonb_build_object("
                + "'customers',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM customers c),"
                + "'slips',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM slips s),"
                + "'items',(SELECT jsonb_agg(to_jsonb(si) ORDER BY id) FROM slip_items si),"
                + "'ledger',(SELECT jsonb_agg(to_jsonb(cle) ORDER BY id) FROM cash_ledger_entries cle))::text");
    }

    private String queryText(String sql) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(sql);
             ResultSet rows = statement.executeQuery()) {
            rows.next();
            return rows.getString(1);
        }
    }

    private long insertId(String sql, Object... values) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) statement.setObject(i + 1, values[i]);
            try (ResultSet rows = statement.executeQuery()) {
                rows.next();
                session.clearCache();
                return rows.getLong(1);
            }
        }
    }

    private void execute(String sql, Object... values) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) statement.setObject(i + 1, values[i]);
            statement.executeUpdate();
            session.clearCache();
        }
    }
}
