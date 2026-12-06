package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.ScrapMetalApplication;
import com.scrapmetalrecycling.config.DataInitializer;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.dto.CustomerDetailDTO;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CustomerService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.beans.factory.support.BeanDefinitionRegistry;
import org.springframework.boot.Banner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.type.classreading.MetadataReader;
import org.springframework.core.type.classreading.MetadataReaderFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V77 -> V79 followed by two real SpringApplication lifecycles against the same
 * disposable database. Closing the first context is essential: transaction
 * rollback alone cannot reveal a DataInitializer overwrite on the next startup.
 * No business reset, production connection or existing local database is used.
 */
@Testcontainers(disabledWithoutDocker = true)
public class ArchiveBaselineStartupIntegrationTest {
    private static final String ARCHIVE = "archive_29991230";
    private static final String SCHEDULER_BEAN = "org.springframework.context.annotation.internalScheduledAnnotationProcessor";
    private static final String ISOLATION_MARKER = "archiveBaselineStartupIsolation";

    @Test
    void populatedArchiveBaselineSurvivesMigrationCustomerBackfillAndASecondRealStartup() throws Exception {
        verifyTwoStartups(true);
    }

    @Test
    void emptyArchiveRemainsZeroWhilePublicStatisticsSurviveASecondRealStartup() throws Exception {
        verifyTwoStartups(false);
    }

    private void verifyTwoStartups(boolean populatedArchive) throws Exception {
        // Each scenario owns a fresh container. Inside a scenario, all inserts
        // commit and both contexts use the exact same DB; there is no rollback.
        try (PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine")
                .withDatabaseName("archive_startup_test").withUsername("test").withPassword("test")) {
            postgres.start();
            DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                    postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
            JdbcTemplate jdbc = new JdbcTemplate(source);
            // V78 is reserved on the vehicle-plate branch and is absent here.
            Flyway.configure().dataSource(source).locations("classpath:db/migration").target("77").load().migrate();
            assertThat(flywayVersion(jdbc)).isEqualTo(77);
            Fixture fixture = seed(jdbc, populatedArchive);
            String financialBefore = financialState(jdbc);
            int versionAfterFirstStartup;

            ConfigurableApplicationContext first = start(postgres);
            CustomerService firstService;
            String customerStateAfterFirst;
            try (first) {
                assertIsolationAndAuthentication(first, postgres.getJdbcUrl());
                versionAfterFirstStartup = flywayVersion(jdbc);
                assertThat(versionAfterFirstStartup).isGreaterThanOrEqualTo(79);
                assertCustomerBackfillRan(jdbc, fixture);
                assertBaselineAndStatistics(first, jdbc, fixture, populatedArchive);
                firstService = first.getBean(CustomerService.class);
                assertThat(financialState(jdbc)).isEqualTo(financialBefore);
                customerStateAfterFirst = customerStatisticsState(jdbc, fixture);
            }
            assertThat(first.isActive()).as("the first application context really closed").isFalse();

            // Trigger the ordinary customer backfill on the second startup too.
            // Only synthetic pinyin is cleared; neither baseline nor counters
            // are changed, so startup itself must preserve the correct totals.
            for (long customer : fixture.customers()) jdbc.update("UPDATE customers SET pinyin=NULL WHERE id=?", customer);

            try (ConfigurableApplicationContext second = start(postgres)) {
                assertThat(second).isNotSameAs(first);
                assertThat(second.getBean(CustomerService.class)).isNotSameAs(firstService);
                assertIsolationAndAuthentication(second, postgres.getJdbcUrl());
                assertThat(flywayVersion(jdbc)).isEqualTo(versionAfterFirstStartup);
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM flyway_schema_history WHERE version='79' AND success", Integer.class))
                        .as("V79 is applied once; the second startup validates rather than re-applies it").isEqualTo(1);
                assertCustomerBackfillRan(jdbc, fixture);
                assertBaselineAndStatistics(second, jdbc, fixture, populatedArchive);
                assertThat(customerStatisticsState(jdbc, fixture)).isEqualTo(customerStateAfterFirst);
                assertThat(financialState(jdbc)).as("public and archived amounts, weights and ledger rows are unchanged")
                        .isEqualTo(financialBefore);
            }
        }
    }

    private ConfigurableApplicationContext start(PostgreSQLContainer<?> postgres) {
        SpringApplication application = new SpringApplication(ScrapMetalApplication.class);
        application.setWebApplicationType(WebApplicationType.NONE);
        application.setRegisterShutdownHook(false);
        application.setBannerMode(Banner.Mode.OFF);
        application.addInitializers(new IsolatedStartupInitializer());
        application.addInitializers(context -> context.getBeanFactory().registerSingleton(
                "archiveStartupTestConfigurationExclusion", new TestConfigurationExclusion()));
        // Command-line properties win over host DB environment variables.
        // NONE creates all real application beans and runs CommandLineRunner,
        // but never opens an HTTP listening port.
        return application.run(
                "--spring.datasource.url=" + postgres.getJdbcUrl(),
                "--spring.datasource.username=" + postgres.getUsername(),
                "--spring.datasource.password=" + postgres.getPassword(),
                "--spring.datasource.hikari.maximum-pool-size=3",
                "--spring.datasource.hikari.minimum-idle=0",
                "--spring.flyway.enabled=true",
                "--spring.flyway.baseline-on-migrate=false",
                "--spring.sql.init.mode=never",
                "--spring.main.web-application-type=none",
                "--spring.main.lazy-initialization=false",
                "--logging.level.root=WARN");
    }

    private void assertIsolationAndAuthentication(ConfigurableApplicationContext context, String jdbcUrl) throws Exception {
        assertThat(context.containsBean(SCHEDULER_BEAN)).isFalse();
        assertThat(context.getBeanNamesForType(ScheduledAnnotationBeanPostProcessor.class)).isEmpty();
        AtomicBoolean observedInitializer = context.getBean(ISOLATION_MARKER, AtomicBoolean.class);
        assertThat(observedInitializer.get()).as("scheduler removal was checked before DataInitializer bean initialization").isTrue();
        assertThat(context.getBean(DataInitializer.class)).isNotNull();
        for (String key : IsolatedStartupInitializer.DISABLED_KEYS) {
            assertThat(context.getEnvironment().getProperty(key, Boolean.class)).as(key).isFalse();
        }
        assertThat(context.getEnvironment().getProperty("app.auth.enabled", Boolean.class)).isTrue();
        assertThat(context.getEnvironment().getProperty("app.public-price.excel-grant.require-pepper", Boolean.class)).isTrue();
        assertThat(context.getBean(JdbcTemplate.class).queryForObject("SELECT COUNT(*) FROM notification_settings "
                        + "WHERE email_enabled OR line_enabled OR slack_enabled OR auto_notify_on_create", Integer.class))
                .as("database notification settings also keep every channel disabled").isZero();
        try (Connection connection = context.getBean(DataSource.class).getConnection()) {
            assertThat(connection.getMetaData().getURL()).isEqualTo(jdbcUrl);
            assertThat(connection.getCatalog()).isEqualTo("archive_startup_test");
        }

        // Authentication remains the real guard, with a dummy test signing key.
        JwtAuthFilter guard = context.getBean(JwtAuthFilter.class);
        MockHttpServletRequest anonymous = customerRequest();
        MockHttpServletResponse denied = new MockHttpServletResponse();
        assertThat(guard.preHandle(anonymous, denied, new Object())).isFalse();
        assertThat(denied.getStatus()).isEqualTo(401);
        AuthService auth = context.getBean(AuthService.class);
        long epoch = context.getBean(AuthTokenEpochService.class).currentFresh();
        // 人ごとの世代（V222〔仮番〕）は毎リクエスト operators を読む。実在しない id の
        // トークンは「停止・削除された人」として 401 になるので、合成の管理者を 1 行置く
        JdbcTemplate authJdbc = context.getBean(JdbcTemplate.class);
        Long actorId = authJdbc.queryForObject(
                "INSERT INTO operators(name,login_code,role,active) VALUES ('合成試験',?,'ADMIN',true) "
                        + "ON CONFLICT (login_code) DO UPDATE SET active=true RETURNING id",
                Long.class, "zz-archive-startup");
        String token = auth.getJwtUtil().generateToken(actorId, "合成試験", "ADMIN", epoch);
        MockHttpServletRequest signed = customerRequest();
        signed.addHeader("Authorization", "Bearer " + token);
        assertThat(guard.preHandle(signed, new MockHttpServletResponse(), new Object())).isTrue();
        assertThat(signed.getAttribute("role")).isEqualTo("ADMIN");
    }

    private MockHttpServletRequest customerRequest() {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/customers");
        request.setContextPath("/api");
        return request;
    }

    private void assertBaselineAndStatistics(ConfigurableApplicationContext context, JdbcTemplate jdbc,
                                             Fixture fixture, boolean populated) {
        CustomerMapper mapper = context.getBean(CustomerMapper.class);
        CustomerService service = context.getBean(CustomerService.class);
        int archivedCount = populated ? 4 : 0;
        String archivedAmount = populated ? "1700" : "0";
        String archivedWeight = populated ? "17" : "0";
        LocalDateTime archivedFirst = populated ? date("2025-01-01T09:00:00") : null;
        LocalDateTime archivedLast = populated ? date("2025-03-01T09:00:00") : null;
        assertCustomerRow(jdbc, fixture.returningCustomer(), archivedCount, archivedAmount, archivedWeight,
                archivedFirst, archivedLast, archivedCount + 2, populated ? "2300" : "600", date("2026-09-05T09:00:00"));
        assertCustomerRow(jdbc, fixture.archiveOnlyCustomer(), populated ? 2 : 0, populated ? "900" : "0", populated ? "9" : "0",
                populated ? date("2024-12-10T09:00:00") : null, populated ? date("2026-02-01T09:00:00") : null,
                populated ? 2 : 0, populated ? "900" : "0", populated ? date("2026-02-01T09:00:00") : null);
        assertCustomerRow(jdbc, fixture.mergedCustomer(), 0, "0", "0", null, null, 0, "0", null);
        assertCustomerRow(jdbc, fixture.noTransactionsCustomer(), 0, "0", "0", null, null, 0, "0", null);
        assertCustomerRow(jdbc, fixture.publicOnlyCustomer(), 0, "0", "0", null, null, 2, "600", date("2026-09-03T09:00:00"));

        CustomerDetailDTO detail = service.getCustomerDetail(fixture.returningCustomer());
        assertThat(detail.getArchivedTransactions()).isEqualTo(archivedCount);
        assertThat(detail.getTotalTransactions()).isEqualTo(archivedCount + 2);
        assertThat(detail.getTotalAmount()).isEqualByComparingTo(populated ? "2300" : "600");
        assertThat(detail.getTotalWeight()).isEqualByComparingTo(populated ? "23" : "6");
        assertThat(detail.getFirstTransactionDate()).isEqualTo(populated ? archivedFirst : date("2026-09-04T09:00:00"));
        assertThat(detail.getLastTransactionDate()).isEqualTo(date("2026-09-05T09:00:00"));
        assertThat(detail.getLastTransactionAt()).isEqualTo(date("2026-09-05T09:00:00"));
        CustomerDetailDTO oldOnly = service.getCustomerDetail(fixture.archiveOnlyCustomer());
        assertThat(oldOnly.getTotalTransactions()).isEqualTo(populated ? 2 : 0);
        assertThat(oldOnly.getTotalAmount()).isEqualByComparingTo(populated ? "900" : "0");
        assertThat(oldOnly.getTotalWeight()).isEqualByComparingTo(populated ? "9" : "0");
        assertThat(oldOnly.getFirstTransactionDate()).isEqualTo(populated ? date("2024-12-10T09:00:00") : null);
        assertThat(oldOnly.getLastTransactionDate()).isEqualTo(populated ? date("2026-02-01T09:00:00") : null);
        CustomerDetailDTO none = service.getCustomerDetail(fixture.noTransactionsCustomer());
        assertThat(none.getTotalTransactions()).isZero();
        assertThat(none.getTotalAmount()).isZero();
        assertThat(none.getTotalWeight()).isZero();
        assertThat(none.getFirstTransactionDate()).isNull();
        assertThat(none.getLastTransactionDate()).isNull();

        // Preserve the upstream distinction: settled statistics count SALE and
        // exclude SAVED/NULL/VOID; public sequence also counts SAVED and NULL.
        Map<Long, Long> sequences = new LinkedHashMap<>();
        for (Map<String, Object> row : context.getBean(SlipMapper.class)
                .findCustomerSequences(List.of(fixture.returningCustomer(), fixture.archiveOnlyCustomer()))) {
            sequences.put(((Number) row.get("id")).longValue(), ((Number) row.get("seq")).longValue());
        }
        assertThat(sequences.get(fixture.purchaseSlip())).isEqualTo((long) archivedCount + 1);
        assertThat(sequences.get(fixture.saleSlip())).isEqualTo((long) archivedCount + 2);
        assertThat(sequences.get(fixture.draftSlip())).isEqualTo((long) archivedCount + 3);
        assertThat(sequences.get(fixture.nullStatusSlip())).isEqualTo((long) archivedCount + 4);
        assertThat(sequences).doesNotContainKey(fixture.voidSlip());
        assertThat(sequences.get(fixture.archiveOnlyDraft())).isEqualTo(populated ? 3L : 1L);
        assertThat(sequences).hasSize(5);

        // Exercise the real service pair, including customers without any
        // settled public slips. An old zero-reset would destroy oldOnly here.
        String before = customerStatisticsState(jdbc, fixture);
        assertThat(mapper.recomputeArchivedBaseline()).as("absolute recompute after migration/startup is idempotent").isZero();
        assertThat(service.syncTransactionStats()).as("public aggregate plus baseline already agrees").isZero();
        assertThat(service.syncTransactionStats()).as("a second sync must not accumulate again").isZero();
        assertThat(customerStatisticsState(jdbc, fixture)).isEqualTo(before);
    }

    private void assertCustomerRow(JdbcTemplate jdbc, long id, int archivedCount, String archivedAmount, String archivedWeight,
                                   LocalDateTime archivedFirst, LocalDateTime archivedLast, int totalCount, String totalAmount,
                                   LocalDateTime last) {
        Map<String, Object> row = jdbc.queryForMap("SELECT archived_transactions,archived_amount,archived_net_weight,"
                + "archived_first_transaction_at,archived_last_transaction_at,total_transactions,total_amount,last_transaction_at "
                + "FROM customers WHERE id=?", id);
        assertThat(((Number) row.get("archived_transactions")).intValue()).isEqualTo(archivedCount);
        assertThat((BigDecimal) row.get("archived_amount")).isEqualByComparingTo(archivedAmount);
        assertThat((BigDecimal) row.get("archived_net_weight")).isEqualByComparingTo(archivedWeight);
        assertThat(timestamp(row.get("archived_first_transaction_at"))).isEqualTo(archivedFirst);
        assertThat(timestamp(row.get("archived_last_transaction_at"))).isEqualTo(archivedLast);
        assertThat(((Number) row.get("total_transactions")).intValue()).isEqualTo(totalCount);
        assertThat((BigDecimal) row.get("total_amount")).isEqualByComparingTo(totalAmount);
        assertThat(timestamp(row.get("last_transaction_at"))).isEqualTo(last);
    }

    private void assertCustomerBackfillRan(JdbcTemplate jdbc, Fixture fixture) {
        for (long id : fixture.customers()) {
            assertThat(jdbc.queryForObject("SELECT pinyin FROM customers WHERE id=?", String.class, id)).isNotBlank();
        }
        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, fixture.nullStatusSlip()))
                .as("the real DataInitializer status backfill executed").isEqualTo("SAVED");
    }

    private Fixture seed(JdbcTemplate jdbc, boolean populated) {
        long returning = customer(jdbc, "再起動検証老客");
        long merged = customer(jdbc, "再起動検証統合元");
        long oldOnly = customer(jdbc, "再起動検証退避のみ");
        long none = customer(jdbc, "再起動検証取引なし");
        long currentOnly = customer(jdbc, "再起動検証新客");
        jdbc.update("UPDATE customers SET merged_into_customer_id=?,merged_at='2025-04-01' WHERE id=?", returning, merged);
        jdbc.execute("CREATE SCHEMA " + ARCHIVE);
        // A minimal historical snapshot: V79 only depends on these old columns.
        jdbc.execute("CREATE TABLE " + ARCHIVE + ".slips (id BIGSERIAL PRIMARY KEY, customer_id BIGINT, status VARCHAR(30), "
                + "slip_type VARCHAR(20), total_amount NUMERIC(14,0), total_net_weight NUMERIC(12,2), transaction_date TIMESTAMP)");
        if (populated) {
            archived(jdbc, returning, "PRINTED", "PURCHASE", "1000", "10", "2025-01-10T09:00:00");
            archived(jdbc, returning, "LEDGER_CONFIRMED", "SALE", "500", "5", "2025-02-20T09:00:00");
            archived(jdbc, returning, "PRINTED", "PURCHASE", "-100", "-1", "2025-03-01T09:00:00");
            archived(jdbc, merged, "PRINTED", "PURCHASE", "300", "3", "2025-01-01T09:00:00");
            archived(jdbc, oldOnly, "PRINTED", "PURCHASE", "700", "7", "2024-12-10T09:00:00");
            archived(jdbc, oldOnly, "LEDGER_CONFIRMED", null, "200", "2", "2026-02-01T09:00:00");
            for (String state : new String[]{"SAVED", "VOID", null}) {
                archived(jdbc, returning, state, "PURCHASE", "99999", "999", "2024-01-01T09:00:00");
            }
            archived(jdbc, null, "PRINTED", "PURCHASE", "55555", "555", "2024-01-01T09:00:00");
            archived(jdbc, Long.MAX_VALUE, "PRINTED", "PURCHASE", "44444", "444", "2024-01-01T09:00:00");
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM " + ARCHIVE + ".slips", Integer.class)).isEqualTo(populated ? 11 : 0);

        long purchase = publicSlip(jdbc, 930_001, returning, "PRINTED", "PURCHASE", "200", "2", "2026-09-04T09:00:00");
        long sale = publicSlip(jdbc, 930_002, returning, "LEDGER_CONFIRMED", "SALE", "400", "4", "2026-09-05T09:00:00");
        long draft = publicSlip(jdbc, 930_003, returning, "SAVED", "PURCHASE", "10000", "100", "2026-01-01T09:00:00");
        long voided = publicSlip(jdbc, 930_004, returning, "VOID", "PURCHASE", "10000", "100", "2026-01-01T09:00:00");
        long nullState = publicSlip(jdbc, 930_005, returning, null, "PURCHASE", "10000", "100", "2026-01-01T09:00:00");
        long oldOnlyDraft = publicSlip(jdbc, 930_006, oldOnly, "SAVED", "PURCHASE", "10000", "100", "2026-09-01T09:00:00");
        publicSlip(jdbc, 930_007, currentOnly, "PRINTED", "PURCHASE", "400", "4", "2026-09-02T09:00:00");
        publicSlip(jdbc, 930_008, currentOnly, "PRINTED", "SALE", "200", "2", "2026-09-03T09:00:00");
        jdbc.update("INSERT INTO cash_ledger_entries(entry_date,slip_id,slip_no,amount,payment_method) "
                + "VALUES ('2026-09-04',?,930001,200,'CASH')", purchase);
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_name,unit,gross_weight,net_weight,amount) "
                + "VALUES (?,1,'再起動検証品目','kg',0,2,200)", purchase);
        // Notification DB settings override environment settings. Seed only this
        // disposable DB with explicitly disabled channels before either boot.
        jdbc.update("INSERT INTO notification_settings(email_enabled,line_enabled,slack_enabled,auto_notify_on_create) "
                + "VALUES (FALSE,FALSE,FALSE,FALSE)");
        return new Fixture(returning, merged, oldOnly, none, currentOnly, purchase, sale, draft, voided, nullState, oldOnlyDraft);
    }

    private long customer(JdbcTemplate jdbc, String name) {
        // Wrong public counters must be corrected by V79, while pinyin=NULL
        // makes DataInitializer write this same entity after migration.
        return jdbc.queryForObject("INSERT INTO customers(name,pinyin,total_transactions,total_amount,last_transaction_at) "
                + "VALUES (?,NULL,777,77777,'2030-01-01') RETURNING id", Long.class, name);
    }

    private void archived(JdbcTemplate jdbc, Long customer, String state, String type, String amount, String weight, String at) {
        jdbc.update("INSERT INTO " + ARCHIVE + ".slips(customer_id,status,slip_type,total_amount,total_net_weight,transaction_date) "
                + "VALUES (?,?,?,?,?,?)", customer, state, type, new BigDecimal(amount), new BigDecimal(weight), date(at));
    }

    private long publicSlip(JdbcTemplate jdbc, int no, long customer, String state, String type, String amount, String weight, String at) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,customer_id,customer_name,status,slip_type,total_amount,tax_amount,total_net_weight,transaction_date) "
                        + "VALUES (?,?,'合成試験',?,?,?,17,?,?) RETURNING id", Long.class, no, customer, state, type,
                new BigDecimal(amount), new BigDecimal(weight), date(at));
    }

    private String financialState(JdbcTemplate jdbc) {
        // Status NULL -> SAVED is an intentional startup migration. Compare the
        // actual amount/weight fields independently from that status backfill.
        return jdbc.queryForObject("SELECT jsonb_build_object("
                + "'public',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "
                + "(SELECT id,slip_no,customer_id,total_amount,tax_amount,total_net_weight FROM slips) x),"
                + "'items',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "
                + "(SELECT id,slip_id,line_no,product_id,product_name,category,gross_weight,empty_weight,"
                + "dust_rate,dust_deduction,weight_deduction,net_weight,unit_price,amount,unit FROM slip_items) x),"
                + "'ledger',(SELECT jsonb_agg((to_jsonb(cle) - 'version' - 'amount_edited_at' - 'amount_edited_by' - 'checked_at' - 'checked_by') ORDER BY id) FROM cash_ledger_entries cle),"
                + "'archive',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM " + ARCHIVE + ".slips a))::text", String.class);
    }

    private String customerStatisticsState(JdbcTemplate jdbc, Fixture fixture) {
        return jdbc.queryForObject("SELECT jsonb_agg(to_jsonb(x) ORDER BY id)::text FROM "
                        + "(SELECT id,archived_transactions,archived_amount,archived_net_weight,archived_first_transaction_at,"
                        + "archived_last_transaction_at,total_transactions,total_amount,last_transaction_at FROM customers "
                        + "WHERE id IN (?,?,?,?,?)) x", String.class, fixture.returningCustomer(), fixture.mergedCustomer(),
                fixture.archiveOnlyCustomer(), fixture.noTransactionsCustomer(), fixture.publicOnlyCustomer());
    }

    private int flywayVersion(JdbcTemplate jdbc) {
        return jdbc.queryForObject("SELECT MAX(version::integer) FROM flyway_schema_history WHERE success", Integer.class);
    }

    private LocalDateTime date(String value) {
        return LocalDateTime.parse(value);
    }

    private LocalDateTime timestamp(Object value) {
        return value == null ? null : ((Timestamp) value).toLocalDateTime();
    }

    private record Fixture(long returningCustomer, long mergedCustomer, long archiveOnlyCustomer,
                           long noTransactionsCustomer, long publicOnlyCustomer, long purchaseSlip, long saleSlip,
                           long draftSlip, long voidSlip, long nullStatusSlip, long archiveOnlyDraft) {
        List<Long> customers() {
            return List.of(returningCustomer, mergedCustomer, archiveOnlyCustomer, noTransactionsCustomer, publicOnlyCustomer);
        }
    }

    /** Direct SpringApplication startup has no SpringBootTest context customizer
     * to exclude unrelated test-only @Configuration classes on the test classpath. */
    private static final class TestConfigurationExclusion extends TypeExcludeFilter {
        @Override
        public boolean match(MetadataReader metadata, MetadataReaderFactory factory) {
            return metadata.getAnnotationMetadata().isAnnotated("org.springframework.boot.test.context.TestConfiguration");
        }

        @Override
        public boolean equals(Object other) {
            return other != null && getClass() == other.getClass();
        }

        @Override
        public int hashCode() {
            return getClass().hashCode();
        }
    }

    /**
     * Reusable with existing full-context tests without editing them:
     * {@code -Dcontext.initializer.classes=com.scrapmetalrecycling.integration.ArchiveBaselineStartupIntegrationTest$IsolatedStartupInitializer}
     * Quote that complete argument in a shell so '$' is literal. This public
     * static initializer has a public no-arg constructor and never rewrites DB
     * configuration: the calling test must provide its own disposable datasource.
     */
    public static final class IsolatedStartupInitializer implements ApplicationContextInitializer<ConfigurableApplicationContext> {
        private static final String PROPERTY_SOURCE = "archive-baseline-isolated-startup";
        private static final List<String> DISABLED_KEYS = List.of(
                "app.notification.email.enabled", "app.notification.line.enabled", "app.notification.slack.enabled",
                "app.backup.enabled", "app.sync-health.scheduled.enabled", "app.sync-health.alert-poll.enabled",
                "app.sync-health.vba-enabled", "app.vba-heartbeat.enabled", "app.receivable-reminder.enabled",
                "app.id-document.scan-jobs.sweep.enabled", "app.id-document.ocr.enabled", "app.id-document.ocr.sweep.enabled",
                "app.public-price.scheduler.enabled", "app.public-price.publisher.enabled", "app.product-feed.scheduler.enabled",
                "app.price-center.product-public-control.enabled", "app.excel-emergency.reminder-scheduler.enabled");

        public IsolatedStartupInitializer() { }

        @Override
        public void initialize(ConfigurableApplicationContext context) {
            // The same initializer may arrive both through Spring's system
            // property and this test's explicit registration; apply it once.
            if (context.getEnvironment().getPropertySources().contains(PROPERTY_SOURCE)) return;
            Map<String, Object> isolation = new LinkedHashMap<>();
            DISABLED_KEYS.forEach(key -> isolation.put(key, false));
            isolation.put("app.auth.enabled", true);
            isolation.put("app.auth.jwt-secret", "archive-startup-test-only-signing-key-0123456789abcdef");
            isolation.put("app.public-price.excel-grant.require-pepper", true);
            isolation.put("app.public-price.excel-grant.pepper", "archive-startup-test-only-pepper-0123456789abcdef");
            for (String key : List.of("app.notification.email.to", "app.notification.line.bot-token",
                    "app.notification.line.group-id", "app.notification.slack.webhook-url", "spring.mail.username",
                    "spring.mail.password", "app.auth.vba-api-key", "app.auth.scanner-agent-key", "app.id-document.ocr.api-key",
                    "app.nta.app-id", "metals.api.key", "app.public-price.publisher.base-url", "app.public-price.publisher.key-id",
                    "app.public-price.publisher.secret", "app.backup.s3-bucket")) isolation.put(key, "");
            isolation.put("spring.mail.host", "127.0.0.1");
            isolation.put("spring.mail.port", 1);
            isolation.put("management.health.mail.enabled", false);
            context.getEnvironment().getPropertySources().addFirst(new MapPropertySource(PROPERTY_SOURCE, isolation));

            // Programmatic BFPP runs after configuration-class registration but
            // before BeanPostProcessors/singletons initialize. A plain false
            // scheduling property cannot disable this app's @EnableScheduling.
            context.addBeanFactoryPostProcessor(factory -> {
                BeanDefinitionRegistry registry = (BeanDefinitionRegistry) factory;
                if (!registry.containsBeanDefinition(SCHEDULER_BEAN)) {
                    throw new IllegalStateException("Expected @Scheduled processor definition missing; review startup isolation");
                }
                registry.removeBeanDefinition(SCHEDULER_BEAN);
                if (factory.containsSingleton(SCHEDULER_BEAN)) {
                    throw new IllegalStateException("@Scheduled processor was instantiated before isolation");
                }
                AtomicBoolean initializerObserved = new AtomicBoolean();
                factory.registerSingleton(ISOLATION_MARKER, initializerObserved);
                factory.addBeanPostProcessor(new BeanPostProcessor() {
                    @Override
                    public Object postProcessBeforeInitialization(Object bean, String beanName) {
                        if (bean instanceof DataInitializer) {
                            if (factory.containsBean(SCHEDULER_BEAN)) {
                                throw new IllegalStateException("@Scheduled processor returned before DataInitializer initialization");
                            }
                            initializerObserved.set(true);
                        }
                        return bean;
                    }
                });
                System.out.println("ISOLATION VERIFIED: @Scheduled processor removed before bean initialization");
            });
        }
    }
}
